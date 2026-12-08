# Synchronize all Household contexts - implementation design

## Context

The local-first foundation, server protocol, and both offline-first adapters are done. `HouseholdSyncEngine.processHousehold(scope)` already performs the whole per-context unit: it pushes the scoped outbox first, then pulls and reconciles each of the three entity streams, committing each cursor only with its reconciliation. Local mutations already schedule `processHousehold` for their own account+Household scope.

The cross-context trigger already exists but is incidental and untested: `HouseholdContextService.refreshMemberships()` fires a private `synchronizeMemberships(accountId, memberships)` after membership verification (startup) or retries the saved Household after a network verification failure. It currently awaits every Household in series. This ticket makes the trigger semantics explicit, guarantees active-first background processing and cross-scope isolation, and proves startup/manual-refresh behavior with tests. `refreshMemberships` is also the manual-refresh/retry entry point (context-sheet open, Retry button, membership changes); a reload is a fresh startup through the auth effect.

No new public API, module, or DI port is needed.

This design follows `docs/features/mobile-first.md` and builds on the [local sync foundation design](./create-local-sync-foundation-implementation-design.md), the [restored context design](./restore-cached-household-context-implementation-design.md), and the two offline-first adapter designs.

## Module interface

Existing surface, with clarified contract:

- `HouseholdContextService.refreshMemberships(): Promise<void>` - the single startup, manual refresh, reload, and retry trigger. It verifies memberships, then starts background synchronization for every verified membership. It resolves **without waiting** for synchronization.
- `HouseholdSyncEngine.processHousehold(scope): Promise<void>` - unchanged per-account+Household unit; per-scope serialization through the existing active/queued process maps.
- Engine mutation methods (`create`/`patch`/`delete`) - unchanged; they commit locally and schedule processing for the mutated scope only.
- `HouseholdSyncEngine.read` - unchanged; local reads never depend on a trigger.

Resolved rules:

- A later local mutation synchronizes only its own account+Household scope. Pulling every Household is startup/manual-refresh work, not mutation work.
- The active Household (at trigger time) must finish before any inactive Household starts; inactive Households then run independently in the background.
- No periodic timer, visibility listener, or network-reconnect listener is introduced.

## Outcomes

| Situation | Result |
|---|---|
| Startup: auth resolves with verified memberships | Membership list published; background sync starts for every membership (outbox push, then delta pull per stream) |
| Active context is a verified Household | That Household is processed to completion before any inactive Household starts |
| Active context is Personal, or the active Household is stale/absent from memberships | No priority Household; every verified membership syncs independently |
| Manual refresh / Retry with verified memberships | The same orchestration runs again: unsent outbox operations retry, every Household pulls its changes |
| Membership verification fails with a network error and a saved Household exists | Only the saved Household is processed; context stays unverified; no other context is touched |
| Membership verification fails for a non-network reason | No synchronization; context resets to Personal (unchanged) |
| One Household's processing fails | Failure is contained to that scope; unsent intent stays persisted; later Households still process |
| Local Household mutation | Local commit and visible result first; engine schedules that scope only |
| Local Personal mutation | Local-only; no outbox, no RPC, no Household processing |
| User switches context while background sync is running | In-flight work continues only inside its own account+Household keys; reads and writes follow the new scope; no cross-scope mutation |
| Stale membership data is present | Sync is limited to verified memberships; stale selection is cleared by existing context resolution |
| One entity stream fails during a Household's processing | Other streams of that Household still run; each cursor advances only with its own reconciliation |
| No trigger occurs during the app lifetime | No synchronization happens (no timers/listeners) |

## Main path

```text
auth effect (startup / reload):
  restore saved Household or Personal   // existing synchronous restoration
  refreshMemberships()                  // fire-and-forget

refreshMemberships:
  query household_members for the account          // verification
  if superseded by auth change -> return
  if network error and saved Household exists:
    keep unverified Household
    background processHousehold(saved account+Household)
    return
  if other error:
    reset to Personal
    return
  publish memberships; clear error; loading = false
  start synchronizeVerifiedHouseholds(account, memberships)   // do NOT await
  resolve saved selection (match -> verified Household, else Personal + clear keys)

synchronizeVerifiedHouseholds(account, memberships):
  activeId = activeContext household id at trigger time
  active = memberships.find(id == activeId)
  if active exists:
    await processHousehold(active)                  // completion before others; failures swallowed
  for each remaining membership:
    start processHousehold(membership) independently and do not await  // background
  // every call is wrapped so a failure never escapes

processHousehold(scope):                             // existing engine behavior
  list scoped outbox in dependency order
  deliver create -> patch -> delete, acknowledging only the sent version
  for each entity stream: pull delta (snapshot on cursor_expired) and reconcile, committing its cursor
```

## Side-effect order and invariants

1. Notification of verified memberships happens before synchronization starts; synchronization never gates membership loading, verification status, or the `refreshMemberships` result.
2. Only verified memberships are synchronized on the success path. The unverified restored Household is synced only on the network-failure branch, matching the restored-context rule.
3. The active Household at trigger time is fully processed before inactive Households begin; this ordering is captured before selection resolution so a restored Household keeps priority.
4. Inactive Households are independent: one inactive context's failure or delay must not block another, and `synchronizeHousehold` swallows failures so no rejection escapes.
5. `processHousehold` ordering is unchanged: scoped outbox delivery before pulls, creates before patches and deletes, then per-stream pull and reconcile.
6. Each cursor is keyed by account, Household, and entity type and is written in the same transaction as its reconciliation. A failed stream leaves its own cursor unchanged and does not affect other streams.
7. Entity, outbox, and cursor keys always include account and Household. No operation started for one scope may read or write another scope, including after a context switch or with stale membership data.
8. Local mutations commit entity and outbox atomically, return the local result, then schedule only that scope.
9. Failure is never turned into a context or verification-state change. Later startup/manual-refresh/local-mutation triggers are the only retry path.
10. Triggers are exactly: startup/reload (auth effect -> `refreshMemberships`), explicit refresh/retry (`refreshMemberships`), and later local mutation (`scheduleProcess`). Nothing else schedules sync.

## Internal seams

- `synchronizeVerifiedHouseholds(accountId, memberships)` - active selection by context, priority ordering, independent background launch, failure containment. Replaces the private `synchronizeMemberships`; no external caller.
- `synchronizeHousehold(accountId, householdId)` - one scope attempt with swallowed failure (existing, reused).
- `HouseholdSyncEngine.processHousehold` - existing per-scope serialization (`activeProcesses`/`queuedProcesses`).
- `HouseholdSyncRepository` - existing scope/cursor key construction and transactional reconcile.
- Engine `scheduleProcess` - existing local-mutation trigger.
- No new ports, DI registrations, or components.

## Test seam and matrix

**Seam A - `HouseholdContextService`** with a fake auth client (deferred `eq`) and a fake `HouseholdSyncEngine` recording `processHousehold` calls. This proves trigger and priority behavior.

1. Startup with three verified memberships calls `processHousehold` for all three.
2. When the active context is the second membership, it is called first and the inactive ones start only after it resolves.
3. Inactive households start independently: a pending/failed inactive call does not prevent the others.
4. A manual refresh (`refreshMemberships` again) re-runs sync for every membership (retry path).
5. A network verification failure with a saved Household calls `processHousehold` only for that Household and leaves the context unverified.
6. A non-network verification failure performs no synchronization.
7. A rejecting `processHousehold` for the active Household still allows the inactive ones to run, and the rejection does not surface from `refreshMemberships`.
8. Sign-out/account change during verification performs no synchronization for the stale account.
9. Stale saved Household absent from memberships: no call for the stale id; verified memberships still sync.

**Seam B - `HouseholdSyncEngine`** with isolated fake IndexedDB and a fake RPC adapter. This proves scope isolation, ordering, and cursor independence.

10. `processHousehold(scopeA)` sends no outbox operation, pull, or delete for `scopeB`, and leaves `scopeB` cursors unchanged (existing account/Household read isolation retained).
11. Startup-style processing pushes a scoped outbox operation before the first pull for that scope (call-order assertion).
12. A failing `todo` stream leaves the `todo` cursor unchanged while `todo_step` and `shopping_item` cursors advance to their own high-water revisions.
13. Cursors for two Households and one account remain independent; processing one Household does not advance another's cursor.
14. A local `create`/`patch`/`delete` schedules processing for its own scope only (no cross-scope pulls or RPCs).
15. Two concurrent `processHousehold` calls for one scope serialize through the existing queue; processing two different scopes proceeds independently.

No test asserts on internal timers or listeners; the absence of extra triggers is an invariant of the implementation (no such code is added).

## Open decisions

None. Two rules are recorded above:

- Inactive Households are started independently after the active Household completes.
- A later local mutation syncs only its own scope, with all-Household pulls reserved for startup/manual refresh.
