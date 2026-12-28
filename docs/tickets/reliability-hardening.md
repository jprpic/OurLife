# Tickets: Reliability hardening

Follow-ups from a high-level architecture review of the app (2026-12-28). The review looked at consistency and reliability across context readiness, the Personal/Household data seam, and sync storage. It found three serious gaps that the earlier readiness/refresh work did not cover:

1. Membership-verification failures are classified with a message heuristic, so offline/flaky mobile verification falls back to empty Personal instead of keeping the saved Household. Token refreshes also re-enter the same restore path.
2. A failed or closed IndexedDB connection for sync storage is cached forever, so Household data stays unusable until the app is reloaded.
3. The Personal/Household scope seam and the list-page read lifecycle are duplicated between services and pages, and the copies have already drifted.

**Read this first if you are picking up one ticket in a fresh session.** This file carries the background, the shared working agreements, and the ticket list. Each ticket repeats its own context by design - you should not need any other conversation to work it.

Work the **frontier**: any ticket whose blockers are all done. Work one ticket per fresh session (design handoff, then implementation), tick the acceptance criteria here as they land, and note any deliberate deviation inline.

## Background

### How the relevant parts work today

- **Membership verification** - `HouseholdContextService` watches `AuthService.initialized()`/`user()` in an effect. `verifyMemberships()` queries `household_members` and, on error, keeps the saved Household as `unverified` only when the private `isNetworkError(error)` matches (`navigator.onLine === false`, `error.status === 0`, or message substrings `offline`/`network`/`fetch`/`connection`) and the saved selection belongs to the signed-in account. Any other error calls `resetToPersonal('Could not load Household memberships.')`, clearing `memberships` and switching the active context to Personal.
- **Auth state** - `AuthService.user` is a `signal<User | null>` written from `onAuthStateChange`. Supabase emits `TOKEN_REFRESHED` with a new `User` object for the same account; signal equality is `Object.is`, so the context effect re-runs on every token refresh.
- **Sync storage** - `HouseholdSyncRepository` (in `household-sync-engine.ts`) lazily opens IndexedDB `our-life-household-sync-db` and memoizes the opening promise in `databasePromise` for the service lifetime. `readOne`, `readAll`, and `write` each call `database.transaction(...)` directly.
- **Scoped data services** - `TodoService` and `ToBuyService` each resolve the active scope (`activeHousehold()` membership guard with a `reconcileRemovedMembership()` side effect, `syncEngineOrThrow()`, `syncScope()` from `auth.user()?.id`), define an identical error class with reason `'needs-connection' | 'unavailable-membership'`, and compute `syncVersion` the same way.
- **Pages** - `todo-page`, `calendar-page`, `todo-detail-page`, and `to-buy-page` each build a `LoadState` over `activeContextKey(activeContext())`, keep a `loadedContextKey`, register effects for context enter, `syncVersion` (status-only `mergeSyncState`), and `refreshVersion` (silent reload), report `loading` to `StartupLoadingService`, and map write errors to the same two messages in a private `setError`.
- **Pending-field labels** - `pendingFieldLabels` in `sync-feedback.utils.ts` is a hand-maintained map per entity type; the todo map has no `dueDate` entry.

### What is intentional - do not re-litigate

- Keeping the saved Household usable as `unverified` while confirmation fails is the documented **Unverified Household context** rule in `CONTEXT.md`. This ticket set makes the implementation match it; it does not change the rule.
- `LoadState` latest-read-wins semantics, the status-only `syncVersion` merge, and the silent `refreshVersion` reload are correct and tested. Ticket 3 moves their call sites, not the rules.
- `HouseholdSyncRepository`'s public methods and `household-sync-engine.spec.ts`'s fake-indexeddb seam are the contract; ticket 2 changes implementation only.
- `TodoService`/`ToBuyService` public interfaces and behaviour stay the same in ticket 3. Deliberately preserved differences: `ToBuyService`'s `typeof indexedDB` guard, `ToBuyService.addItem` trimming titles, and invalid reorder returning (todo) vs throwing (to-buy).

### Working agreements (every ticket)

- **Test-first, at existing seams.** Write the failing test first (rendered component or public service interface), then the smallest change to pass. The suite is the guard-rail for this work: every ticket lists the scenarios it must add and the existing tests it must not break. No tests against private methods or internal collaborators, except where the ticket names them as the seam.
- **Commands** (from `ClientApp/`): `npm run typecheck`; `npx vitest run <spec path>` during the loop; `npm test` (full Vitest + `verify-build-config.mjs`, which builds both configurations) before finishing.
- **Test environment facts**: Vitest + jsdom + fake-indexeddb (`import 'fake-indexeddb/auto'`); `navigator.onLine` is spied with `vi.spyOn(navigator, 'onLine', 'get')`; settle signals and promises with `TestBed.tick()`, `fixture.whenStable()`, and `vi.waitFor(...)`; `AuthService` has no spec yet and is stubbed in `household-context.service.spec.ts` as `{ initialized, user, restoreSession, client: { from } }`.
- **Docs**: do not touch `CONTEXT.md` or write an ADR for these tickets - no domain term or rule changes, and ticket 3 is an implementation refactor with unchanged behaviour.
- **Done** means: acceptance criteria ticked here, full `npm test` green, and nothing in *What is intentional* undone.

### Ticket map

| # | Ticket | Priority | Blocked by |
| --- | --- | --- | --- |
| 1 | Membership verification failures keep the saved Household | P0 | None |
| 2 | Recover from a failed or closed sync database connection | P0 | None |
| 3 | One scope seam for Personal and Household data | P1 | None |

All three are independent (different files apart from the four pages in ticket 3), so they can be worked in any order. Tickets 1 and 2 are small and high-value; ticket 3 is the larger refactor and should land after or alongside them without conflict.

## 1. Membership verification failures keep the saved Household

Design: [Membership verification failures keep the saved Household](./membership-verification-failures-keep-the-saved-household-implementation-design.md)

**Why:** An **Unverified Household context** is meant to remain usable from local data while membership confirmation fails (`CONTEXT.md`). Today `HouseholdContextService.verifyMemberships()` keeps the saved Household only when `isNetworkError()` recognises the error. That helper checks `navigator.onLine`, `error.status === 0`, and English substrings in `error.message`. Supabase returns `PostgrestError` objects without a `status` field and reports transport failures with messages such as `TypeError: Load failed` on iOS Safari (the installed home-screen app's browser), and `navigator.onLine` can remain `true` while offline on iOS. On a flaky or offline connection the app therefore drops to empty Personal lists, reloading open pages and discarding drafts, instead of showing the saved Household from local data. A related trigger re-enters the same path: `AuthService.user` is written on every auth event including `TOKEN_REFRESHED` (a new `User` object for the same account), so every token refresh re-runs the context effect, empties `memberships`, marks the selection `unverified`, and re-queries membership.

**Context:** In `HouseholdContextService.verifyMemberships()`, the error branch is `if (this.isNetworkError(error) && saved?.accountId === user.id)` → keep `unverified`; otherwise `resetToPersonal('Could not load Household memberships.')`. `isNetworkError()` reads `navigator.onLine`, `error.status`, and `error.message`. Supabase's PostgREST client returns `{ data, error, status }` where `error` itself carries `message/details/hint/code`; transport failures are wrapped as `PostgrestError` with messages like `TypeError: Load failed` (WebKit), `FetchError: ...`, or server text such as `Internal server error`. `CONTEXT.md` already defines the **Unverified Household context** and **Startup context** rules; the offline path and startup recovery are covered by `household-context.service.spec.ts` with `{ message: 'offline' }`-style errors. The auth effect tracks `auth.user()` and re-runs on every `User` object identity change; it bumps `revision` (superseding in-flight verification), calls `restoreSavedHousehold(user.id)` (which sets `memberships` to `[]` and `selectionStatus` to `unverified`), and starts `refreshMemberships()`. All current readers of `auth.user()` only use `.id` or truthiness.

**What to build:** Treat any error from the membership query as "membership could not be confirmed", not as a rejection. When the signed-in account has a saved Household selection, keep that Household active as `unverified` with the existing message and sync it locally; only an error-free response whose membership list lacks the saved Household falls back to Personal (existing `resolveVerifiedSelection` rule). Delete `isNetworkError()` and its message matching. Make account identity the account id: a session update for the same account (token refresh, user metadata update) must not re-emit `AuthService.user`, re-run the context effect, empty `memberships`, or re-query membership; a different account or sign-out must still reset the context.

**Resolved decisions (2026-12-28):** An error never proves membership was removed - only an error-free response lacking the Household does. Remove `isNetworkError()` instead of extending its pattern list. Compare `AuthService.user` by `a?.id === b?.id` (the producer of the signal owns identity equality) rather than guarding inside `HouseholdContextService`.

**Blocked by:** None - can start immediately

- [ ] A verification error of any shape (offline with `navigator.onLine` true, `TypeError: Load failed`, HTTP 5xx, auth error such as an expired JWT, a thrown error) keeps a saved Household active as `unverified` with the existing message, and syncs it locally.
- [ ] A verification error with no saved selection for the signed-in account still lands on Personal with `Could not load Household memberships.`; a selection saved by a different account is never restored.
- [ ] Only an error-free membership response that lacks the saved Household clears the saved selection and returns to Personal.
- [ ] `isNetworkError` and its substring matching are gone.
- [ ] A same-account session refresh does not re-run membership verification, clear `memberships`, or change `selectionStatus`; a different account or sign-out still resets the context.
- [ ] `household-context.service.spec.ts` (updated non-network test plus new error shapes) and `auth.service.spec.ts` (same-account update does not emit `user`) cover the above; full `npm test` green.

## 2. Recover from a failed or closed sync database connection

Design: [Recover from a failed or closed sync database connection](./recover-from-a-failed-or-closed-sync-database-connection-implementation-design.md)

**Why:** `HouseholdSyncRepository` memoizes the first `indexedDB.open(...)` promise for the lifetime of the page. If that open rejects once (transient storage failure, blocked open), every later Household read or write rejects with the same stored error. If the open succeeds and the connection is later closed (browser storage eviction, another context closing it, or a closed handle), the cache still resolves to the closed `IDBDatabase`, so every later `database.transaction(...)` throws `InvalidStateError`. Household todos, steps, and shopping items stay unusable until the user reloads the app (Reload app), even though a fresh open would succeed.

**Context:** `HouseholdSyncRepository` keeps `databasePromise` and `openDatabase()` returns it forever once created. `readOne`, `readAll`, and `write` each call `database.transaction(...)` directly. `household-sync-engine.spec.ts` imports fake-indexeddb and constructs `new HouseholdSyncRepository(...)` with unique database names; transactions on a closed fake-indexeddb connection throw a `DOMException` with `name === 'InvalidStateError'`. Engine-level behaviour is tested through `HouseholdSyncEngine` with this repository.

**What to build:** Make the repository recover lazily on the next operation: forget a rejected open so the next call retries; when a transaction cannot be created because the cached connection is closed, forget that connection, open once, and retry the operation; keep sharing a single in-flight open between concurrent callers. A transaction that started and then aborted must still propagate its error without retrying. No timers, background retry, event listeners, or public API changes.

**Resolved decisions (2026-12-28):** Recover on the next operation instead of via connection event handlers or a background reopen. Retry at most once and only when the transaction could not be created (nothing was applied). Consolidate transaction creation/completion into one private helper so all three acquisition sites share the recovery path.

**Blocked by:** None - can start immediately

- [ ] After an `indexedDB.open` failure, the next repository operation opens again and succeeds when storage is available.
- [ ] After the opened connection is closed (programmatic `close()` or browser close), the next read and write reopen and succeed instead of rejecting with `InvalidStateError`.
- [ ] A failure during a started transaction (abort/quota) still propagates without retrying the transaction work.
- [ ] Concurrent first operations share one open request.
- [ ] Recovery tests cover the above through the `HouseholdSyncRepository` seam with fake-indexeddb; existing sync engine tests stay green.

## 3. One scope seam for Personal and Household data

Design: [One scope seam for Personal and Household data](./one-scope-seam-for-personal-and-household-data-implementation-design.md)

**Why:** The "which scope is active, is the membership still valid, how do I read/write, how does an error read" logic exists twice - once in `TodoService`, once in `ToBuyService` - and the page read lifecycle is copied across four pages. Every copy has to re-earn the membership-guard, unverified-context, latest-read-wins, and draft-preservation rules, and the copies have already drifted: pending due-date changes have no field label in the detail sync status (`pendingFieldLabels.todo` lacks `dueDate`); 16 leftover `Array.isArray(result) ? result : result.items` coercions remain in the four pages although every read returns `{ source, items }`; and personal-store guarding, title trimming, and invalid-reorder behaviour differ between the two services. Consolidating the seam gives one place that owns these rules and one place for future reliability fixes to land.

**Context:** `TodoService` and `ToBuyService` both have private `activeHousehold()`, `syncEngineOrThrow()`, `syncScope()`, and a structurally identical error class (`TodoWriteError`, `ShoppingDataError`) with reason `'needs-connection' | 'unavailable-membership'`, plus the same `syncVersion` computed. `todo-page`, `calendar-page`, and `to-buy-page` each repeat the same four effects (startup loading report, context-key load, `syncVersion` status merge, `refreshVersion` silent reload), the same `LoadState` wiring, the same first-read failure handling (`items.set([])` + error message), and a private `setError` mapping the service error classes to `'This Household membership is no longer available.'` or `'Could not connect to Household data.'`. `todo-detail-page` has the same error mapping but its own two-signal, draft-preserving, multi-await reads. `ScopedReadResult` shapes are already `{ source: 'personal' | 'local'; items: T[] }` in both services. `sync-feedback.utils.spec.ts` pins the current pending-field labels.

**What to build:** Extract the shared scope and error module (`ScopedDataError`, `resolveScopedAccess`, `describeScopedDataError`, `householdSyncVersion`) used by both services and all four pages, and extract the shared list-page collection controller (`ScopedCollection`) used by `todo-page`, `calendar-page`, and `to-buy-page`. `todo-detail-page` keeps its bespoke reads and only adopts the shared error type/message and removes the legacy coercions. Add the missing `Due date` pending-field label. Remove the dead `Array.isArray` coercions and update detail specs that still mock raw arrays. No user-visible behaviour changes other than the due-date label.

**Resolved decisions (2026-12-28):** Keep both domain services' public interfaces and behaviour; do not fix the trim or invalid-reorder differences in this ticket. Put the pure helpers in `src/app/utils/scoped-data.utils.ts` and the collection controller in `src/app/utils/scoped-collection.utils.ts`. Cover only the three list pages with `ScopedCollection`; keep the detail page explicit because of its draft-preservation and multi-await reads.

**Blocked by:** None - can start immediately

- [ ] Both services resolve Personal/Household access through one shared module; duplicate error classes and private scope helpers are removed.
- [ ] `todo-page`, `calendar-page`, and `to-buy-page` use one shared collection controller for context loads, refresh reloads, sync-status merges, loading/error state, and startup-loading reports; `to-buy-page` keeps its removal-window hooks.
- [ ] `todo-detail-page` keeps its existing draft-preserving refresh and multi-await reads, using the shared error type and message.
- [ ] Pending due-date changes are labelled `Due date` in the detail sync status.
- [ ] No `Array.isArray(...) ? ... : ...items` coercion remains in the four pages; specs that mocked raw array reads are updated to the typed result.
- [ ] Existing service and page specs stay green; new focused specs cover the shared module and collection controller.
