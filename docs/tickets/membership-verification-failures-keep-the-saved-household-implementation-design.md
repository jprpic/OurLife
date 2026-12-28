# Implementation Design: Membership verification failures keep the saved Household

Source ticket: [Membership verification failures keep the saved Household](./reliability-hardening.md#1-membership-verification-failures-keep-the-saved-household)

## Context

`HouseholdContextService.verifyMemberships()` queries `household_members` and decides what an error means. Today:

- When the request errors, the service keeps the saved Household as `unverified` only if `isNetworkError(error)` is true **and** the saved selection belongs to the signed-in account. Otherwise it calls `resetToPersonal('Could not load Household memberships.')`, which clears `memberships` and switches the active context to Personal.
- `isNetworkError()` checks `navigator.onLine === false`, `error.status === 0`, and whether `error.message` contains `offline`, `network`, `fetch`, or `connection`.

That heuristic does not match what Supabase actually returns here:

- PostgREST returns `{ data, error, status }`; `error` is a `PostgrestError` with `message`/`details`/`hint`/`code` and **no** `status` property, so the `status === 0` branch never matches.
- Transport failures are wrapped with a message like `TypeError: Load failed` on WebKit (iOS Safari and the installed home-screen app) or `Internal server error` for HTTP 5xx - none of those match the substring list.
- On iOS, `navigator.onLine` can remain `true` while the network is unavailable.

So on the primary target platform, an offline or flaky verification falls into `resetToPersonal('Could not load Household memberships.')`: the saved Household is replaced by empty Personal lists, open pages see an active-context change and reload (losing drafts), and the local Household data stays unreachable until a later refresh succeeds. `CONTEXT.md` already defines the intended rule: an **Unverified Household context** "remains usable from local data while confirmation is pending or fails, and is replaced by Personal when confirmation succeeds without that Household". Rejection is proved by an error-free response, not by an error.

A second trigger re-enters the same restore path. `AuthService.user` is `signal<User | null>(null)` written in the `onAuthStateChange` callback for every auth event, including `TOKEN_REFRESHED` - Supabase emits that event with a new `User` object for the same account. Signal equality is `Object.is`, so `HouseholdContextService`'s effect re-runs on every token refresh. The effect bumps `revision` (which supersedes any in-flight verification), calls `restoreSavedHousehold(user.id)` - setting `memberships` to `[]` and `selectionStatus` to `unverified` - and starts a fresh verification, causing the membership list to flash empty and an unnecessary network query on each refresh.

Every current reader of `auth.user()` (`HouseholdContextService`, `HouseholdCreationService`, `HouseholdJoiningService`, `TodoService`, `ToBuyService`) uses only `.id` or truthiness.

## Resolved decisions (2026-12-28)

- **Classification rule:** an error from the membership query never proves the Household is gone. If the signed-in account has a saved Household selection, any verification error keeps that Household active as `unverified` with the existing message. Only an error-free response whose membership list lacks the saved Household falls back to Personal (existing `resolveVerifiedSelection`).
- **Remove `isNetworkError()`** rather than extending its patterns; no message or `navigator.onLine` heuristics remain.
- **Account identity is the account id.** `AuthService.user` compares by `a?.id === b?.id` so same-account session updates do not emit. The guard lives at the signal producer, not inside `HouseholdContextService`.

## Module interface

### `HouseholdContextService` (`src/app/services/household-context.service.ts`)

Public surface unchanged: `activeContext`, `activeContextLabel`, `memberships`, `selectionStatus`, `ready`, `startupRecovery`, `loading`, `error`, `refreshVersion`, `refreshData()`, `refreshMemberships()`, `retryStartup()`, `continueWithSavedContext()`, `selectContext()`, `registerAndActivateMembership()`, `reconcileRenamedHousehold()`, `reconcileRemovedMembership()`.

Internal `verifyMemberships()` error branch:

- If a saved selection exists **and** `saved.accountId === user.id`:
  - `memberships.set([])`
  - `setActiveHousehold(saved.householdId, saved.name)`
  - `selectionStatus.set('unverified')`
  - `loading.set(false)`
  - `error.set('Could not verify Household membership. Showing saved data only.')`
  - return `{ kind: 'unverified', accountId: user.id, householdId: saved.householdId }`
- Otherwise:
  - `resetToPersonal('Could not load Household memberships.')`
  - return `{ kind: 'failed' }`

The private `isNetworkError()` method is deleted. The error-free path (`parseMemberships` + `resolveVerifiedSelection`) and the `superseded`/`signed-out` guards are unchanged.

### `AuthService` (`src/app/services/auth.service.ts`)

```ts
readonly user = signal<User | null>(null, {
    equal: (left, right) => left?.id === right?.id,
});
```

`initialized` stays a plain boolean signal (it flips once per session). `restoreSession()`, `signInWithGoogle()`, `signInWithPassword()`, `signOut()` are unchanged; the `onAuthStateChange` callback still writes `user` and `initialized` on every event, and the new equality suppresses emission for the same account.

## Outcomes

| Situation | Result |
| --- | --- |
| Verification resolves without error and includes the saved Household | Verified; name refreshed; existing behavior. |
| Verification resolves without error and lacks the saved Household | Saved selection cleared; Personal; existing rejection path. |
| Verification fails (offline, `TypeError: Load failed`, `Failed to fetch`, HTTP 5xx, auth error such as an expired JWT, timeout/abort, thrown error) and the account has a saved Household selection | Saved Household stays active as `unverified`, local data stays usable and is synced, error reads "Could not verify Household membership. Showing saved data only." |
| Verification fails and the account has no saved selection | Personal with "Could not load Household memberships." (unchanged). |
| Verification fails and the saved selection belongs to another account | Personal with "Could not load Household memberships."; the other account's selection is not restored. |
| Same account, session updated (`TOKEN_REFRESHED`, `USER_UPDATED`, a repeated `SIGNED_IN`) | `auth.user()` does not emit; no re-verification, no `memberships` reset, no `selectionStatus` change, no `revision` bump. |
| Different account signs in, or the user signs out | `auth.user()` emits; the effect resets or restores context as today. |
| Sign-out during an in-flight verification | `superseded`/`signed-out` as today. |
| Startup verification fails offline with a cached Household | Ready with the saved Household `unverified` (existing behavior; now reached for every error shape). |
| Refresh verification fails offline | Saved Household `unverified`; refresh syncs it locally (existing behavior; now reached for every error shape). |

## Main path

```text
verifyMemberships():
    if auth is not initialized or no user:
        reset to Personal
        return signed-out

    requestRevision = ++revision
    loading = true; error = null
    response = await query household_members for the user (catch thrown -> treat as error)

    if requestRevision is not the latest revision: return superseded
    if auth is no longer this user: reset to Personal; return signed-out

    if response has an error:
        saved = read saved Household selection (accountId, householdId, name)
        if saved exists for this account:
            memberships = []
            active Household = saved
            selectionStatus = unverified
            loading = false
            error = "Could not verify Household membership. Showing saved data only."
            return unverified(saved)
        reset to Personal with "Could not load Household memberships."
        return failed

    memberships = parse(response.data)
    memberships = every row whose household id/name are strings
    loading = false; error = null
    resolveVerifiedSelection(accountId, memberships)
        - no saved Household in the list -> clear saved selection, Personal
        - saved Household in the list -> persist refreshed selection, verified
    return verified
```

`AuthService` emission path:

```text
on auth event (initial session, token refreshed, user updated, signed in/out):
    nextUser = session?.user ?? null
    user.set(nextUser)        // emits only when account id or nullness changes
    initialized.set(true)
```

## Side-effect order and invariants

- Verification remains latest-request-wins via `revision`; a superseded or signed-out response still never applies.
- An error never clears `HOUSEHOLD_CONTEXT_STORAGE_KEY` or `HOUSEHOLD_SELECTION_STATUS_STORAGE_KEY`; the saved selection survives for the next retry.
- An error-free response is the only rejection evidence: `resolveVerifiedSelection` clears the saved selection and returns to Personal when the membership list lacks it.
- `unverified` always pairs with `memberships() === []`, the saved Household as the active context, `selectionStatus === 'unverified'`, and the existing error message - same as today.
- `AuthService.user` emits only when the account id changes or null/non-null changes; `initialized` still emits on first resolution.
- No change to `refreshData()` / `refreshMemberships()` orchestration, timeouts, dedupe, `refreshVersion`, or startup recovery.

## Internal seams

- `HouseholdContextService.verifyMemberships()` - private; exercised through the public service methods and the existing `auth.client.from().select().eq()` stub in `household-context.service.spec.ts`.
- `AuthService` - the `onAuthStateChange` callback is the seam; `auth.service.spec.ts` mocks `@supabase/supabase-js`'s `createClient` to capture the callback (same pattern as the existing `vi.hoisted` + `vi.mock` used for `canvas-confetti`).

## Test seam and matrix

`src/app/services/household-context.service.spec.ts`:

| Scenario | Assertion |
| --- | --- |
| Non-network verification error with a saved selection (updates the existing "falls back to Personal without synchronization on a non-network verification failure" test) | Saved Household stays active `unverified`, message shown, sync called, saved selection kept. |
| Verification error `{ message: 'TypeError: Load failed' }` with `navigator.onLine` true (WebKit offline) | Saved Household kept `unverified`. |
| Verification error `{ message: 'Internal server error' }` (HTTP 5xx shape) | Saved Household kept `unverified`. |
| Verification error `{ message: 'JWT expired' }` (auth error) | Saved Household kept `unverified`. |
| Verification query throws (catch path) with a saved selection | Saved Household kept `unverified`. |
| Verification error with no saved selection | Personal, error "Could not load Household memberships." (existing test remains green). |
| Verification error with a saved selection owned by another account | Personal with the membership error; the other account's selection is not restored. |
| Successful verification still keeps/rejects the saved Household | Existing tests remain green. |
| Existing `{ message: 'offline' }` scenarios | Remain green without relying on the message text. |

`src/app/services/auth.service.spec.ts` (new):

| Scenario | Assertion |
| --- | --- |
| `INITIAL_SESSION` with a user | `user()` reports the user; `initialized()` true. |
| `TOKEN_REFRESHED` with a new object for the same account id | `user()` does not emit (a `computed`/effect counter does not re-run); `initialized()` stays true. |
| `USER_UPDATED` for the same account | No emission. |
| `SIGNED_OUT` then `SIGNED_IN` for a different account | `user()` emits `null` then the new user. |
| `SIGNED_OUT` then `SIGNED_IN` for the same account | `user()` emits `null` then the user. |

## Open decisions

None.
