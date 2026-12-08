# Restore cached Household context - implementation design

## Context

`HouseholdContextService` starts in Personal context and only selects the saved Household after `refreshMemberships()` returns. Today the only unverified state is the network-error fallback inside that method, so a startup with a saved Household shows Personal until the membership query completes.

Household reads no longer query Supabase. `TodoService` and `ToBuyService` read IndexedDB through `HouseholdSyncEngine` whenever the active context is a Household, and they already skip the membership check while `selectionStatus === 'unverified'`. The missing piece is the context itself: the saved Household must become active from local storage **before** membership verification, so the first render reads the local snapshot.

This design follows `docs/features/mobile-first.md` and builds on the [local sync foundation design](./create-local-sync-foundation-implementation-design.md).

## Module interface

No new public API. Behavioural changes to the existing surface:

- `activeContext()` may be `household` while `selectionStatus()` is `'unverified'`, before any membership query completes.
- `memberships()` is empty during the restored-unverified window.
- `refreshMemberships()` remains the verification and manual-refresh entry point.
- The unverified state is no longer reachable only on network failure; it becomes the normal startup state when a saved selection exists.

`TodoService.getTodos` / `getTodoSteps` and `ToBuyService.getItems` need no signature change: with a Household context and `selectionStatus === 'unverified'`, they read IndexedDB (`source: 'local'`) without a live query or RPC. The restored snapshot is delivered by that existing local read path; no new snapshot-warming method is added to the sync engine.

**Resolved rule:** restoration is gated on the signed-in account being known (`auth.initialized() && auth.user()`), not on the auth session resolving. The app must not show the previous Household before it knows which account is signed in, and must never restore a selection whose stored `accountId` differs from the current account. This preserves the existing "Personal while authentication is unresolved" behaviour and its tests.

## Outcomes

| Situation | Result |
|---|---|
| Startup before auth resolves, or signed out | Personal, verified. Saved selection is not read. |
| Auth resolves; no saved selection for the account, or the stored selection belongs to another account | Personal, verified; verification proceeds. A previous account's selection is never shown. |
| Auth resolves; saved selection for the account | Household active synchronously from `localStorage`; `unverified`; empty memberships; no error; local snapshot readable immediately. |
| Verification succeeds and includes the saved Household | Household stays active, `verified`; memberships populated; refreshed name persisted; background sync starts. |
| Verification succeeds and excludes the saved Household | Personal, `verified`; both selection storage keys removed; membership list populated; no verification error. |
| Verification fails due to network or offline | Restored Household remains active, `unverified`; empty memberships; verification error message; selection retained; background `processHousehold` attempted. |
| Verification fails for a non-network reason | Personal, `verified`; membership error; saved keys untouched. |
| Auth user changes or signs out during verification | In-memory context resets to Personal; stale response ignored by the existing revision guard. |
| Local read while restored and unverified | IndexedDB result with `source: 'local'`; no Supabase call and no membership check. |

## Main path

```text
on auth state ready with an account (existing effect):
  revision++
  saved = saved selection for this account

  if saved:
    reconcile the legacy household-id key if it differs
    activeContext = household(saved)
    memberships = []
    selectionStatus = unverified
  else:
    activeContext = personal
    selectionStatus = verified

  start refreshMemberships() without awaiting it

refreshMemberships:
  guard: auth still initialized and same account
  loading = true; error = null
  response = query household_members for the account

  if superseded by an auth change -> return
  if error:
    if network error and saved selection matches the account:
      memberships = []; active = household(saved)
      unverified; loading = false
      error = "Could not verify Household membership. Showing saved data only."
      fire-and-forget processHousehold(saved scope)
    else:
      active = personal; memberships = []; verified; loading = false
      error = "Could not load Household memberships."
    return

  memberships = parsed; loading = false; error = null
  fire-and-forget synchronizeMemberships(account, memberships)   // active Household first

  saved = saved selection (account-scoped record, legacy id fallback)
  match = memberships.find(id == saved.id)
  if match:
    active = household(match); verified; persist id and selection record
  else:
    remove id and selection record; active = personal; verified
```

## Side-effect order and invariants

1. Restoration is a localStorage read plus signal assignment, performed synchronously inside the effect before `refreshMemberships()` is invoked. No `await` precedes the first Household render.
2. No membership query and no `processHousehold` runs before `refreshMemberships` is called. The only sync triggers in this ticket remain verification success and verification network failure.
3. Local snapshot reads stay read-only through `HouseholdSyncEngine.read`, which also performs the idempotent legacy import. Restoring context must not itself issue RPCs.
4. On a successful match, persist the refreshed account and name before exposing the verified context, keeping the existing persist-before-activate rule.
5. On successful verification without the saved Household, remove **both** storage keys before exposing Personal, so a reload cannot resurrect the selection.
6. Clearing selection must not delete IndexedDB entities, cursors, or outbox rows; unsent intent survives until stale-device reconciliation handles it.
7. Verification results apply only if `revision` and the authenticated user still match the request. An account change or sign-out discards the response.
8. `loading` covers verification only, not restoration. It becomes `true` when `refreshMemberships` starts and `false` on every terminal branch.
9. Background synchronization failures stay swallowed; they never change context or verification status.

## Internal seams

- `restoreSavedHousehold(accountId): boolean` — reads and validates the account-scoped selection record, assigns Household plus `unverified`, and reports whether a restore occurred.
- `resolveVerifiedSelection(accountId, memberships)` — match → persist and activate verified; absent → remove both keys and activate Personal.
- `resetToPersonal()` — one place for Personal plus empty memberships, status, and error semantics, reused by sign-out, no selection, stale removal, and non-network failure.
- `readSavedHouseholdSelection` / `writeSavedHouseholdSelection` / `removeSavedHouseholdSelection` — existing storage helpers; add a single guarded clear that removes the legacy ID key and the selection record together.
- Existing `isNetworkError`, `synchronizeMemberships`, and `synchronizeHousehold` are reused unchanged.

## Test seam and matrix

**Seam:** `HouseholdContextService` public signals and `refreshMemberships()` with a fake `AuthService` client (deferred `eq`) and a fake `HouseholdSyncEngine`. Read-path tests use `TodoService` and `ToBuyService` with the unverified context, reusing their existing fake-context setup.

Context service:

1. A saved selection matching the account is restored before verification resolves (never-resolving `eq`): Household active, `unverified`, empty memberships.
2. A saved selection for another account is ignored; Personal is shown and the foreign Household never flashes.
3. Successful verification including the Household keeps it active, sets `verified`, populates memberships, and persists a possibly renamed name.
4. Successful verification excluding the saved Household switches to Personal, clears both storage keys, and keeps memberships and error correct (success supersedes cached context).
5. A network failure retains the restored Household, marks `unverified`, retains the keys, exposes the verification message, and calls `processHousehold` for that scope.
6. A non-network failure falls back to Personal and calls no synchronization.
7. Sign-out or account change during verification drops the restored context and ignores the stale result.
8. No saved selection produces Personal with no Household flash.

Read path:

9. With the restored-unverified context, todo, todo-step, and shopping reads return `source: 'local'` from the sync engine and require neither memberships nor an RPC.
10. After a network verification failure, the same local reads stay available.

## Open decisions

None. The two judgement calls — gating restoration on a known account and reusing the existing local read path instead of adding a snapshot-warming engine method — are stated as rules above.
