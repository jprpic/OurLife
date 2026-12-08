# Sync on Household activation - implementation design

## Context

Household synchronization is triggered from three places: startup membership verification (`synchronizeVerifiedHouseholds`), later local mutations (`HouseholdSyncEngine.scheduleProcess` after create/patch/delete), and manual retry through the context switcher, which calls `refreshMemberships`.

Nothing fires when the active Household changes without a membership refresh. `selectContext` and `registerAndActivateMembership` switch `activeContext` directly and never ask the engine to process the newly activated scope. Because Household reads now come from IndexedDB only, a Household that this device has never synchronized renders empty - no live read is ever attempted to fill the gap.

Two paths make that visible:

- Joining an existing Household through an invitation (`HouseholdJoiningService` → `registerAndActivateMembership`) shows an empty todo and shopping list until the user creates something or reloads.
- Switching to a previously unsynchronized Household from the context switcher (`selectContext`) shows the same empty state.

Both self-heal on the next mutation, which is why this is a gap rather than a data-loss bug, but it reads as "my Household is empty".

## Module interface

`HouseholdContextService.selectContext` and `registerAndActivateMembership` keep their signatures and result unions. Their observable contract becomes: the context is active when they resolve, and synchronization of that Household is already scheduled in the background and is never awaited.

Private reuse only - `synchronizeHousehold(accountId, householdId)` already exists, already swallows failures, and already relies on `HouseholdSyncEngine.processHousehold` coalescing concurrent calls per scope.

Rules:

- Sync is scheduled only for the Household that becomes active, never for every membership.
- Sync is scheduled only after the context and selection status are committed in memory.
- A failed membership lookup (`unavailable`) or a persistence failure schedules nothing.

## Outcomes

| Situation | Result |
|---|---|
| Select a Household that already has local data | Returns `selected` immediately; rows stay visible; a background pull reconciles remote changes |
| Select a Household never synchronized on this device | Returns `selected`; the list fills from the background pull without a reload |
| Select a Household while offline | Returns `selected`; the scheduled attempt fails silently; local data stays usable and later triggers retry |
| `selectContext` finds no matching membership | Returns `unavailable`; nothing is scheduled |
| Selection persistence throws | Returns `persistence-failure`; nothing is scheduled |
| Create a Household | Activation succeeds; the new, empty Household is synchronized once |
| Join an existing Household | Activation succeeds; remote todos and shopping items appear without a reload |
| Activate the same Household twice in quick succession | The engine coalesces the second process into one follow-up run; no duplicate RPC fan-out |
| Select Personal | Existing behaviour; nothing is scheduled |

## Main path

```text
selectContext(household request):
  membership = memberships().find(id)
  if not found: return 'unavailable'
  persist account-scoped selection            # may fail -> 'persistence-failure'
  activeContext = household
  selectionStatus = 'verified'
  scheduleSync(accountId, householdId)        # not awaited
  return 'selected'

registerAndActivateMembership(membership):
  persist account-scoped selection            # may fail -> 'persistence-failure'
  add membership if missing
  activeContext = household
  selectionStatus = 'verified'
  scheduleSync(accountId, householdId)        # not awaited
  return 'activated'

scheduleSync(accountId, householdId):
  void synchronizeHousehold(accountId, householdId)   # existing private helper
```

## Side-effect order and invariants

1. Selection persistence happens before the context is committed, and the context is committed before sync is scheduled. A persistence failure leaves both memory and sync untouched.
2. Selection never awaits synchronization; callers keep their current latency and error behaviour.
3. Only the newly active Household is scheduled. Inactive Households continue to be handled by startup verification and manual refresh.
4. `HouseholdSyncEngine.processHousehold` remains the single coalescing point; the context service does not add its own queue, timer, or retry loop.
5. A scheduled sync failing offline is swallowed by the existing helper; unsent intent stays in the outbox and is retried by a later trigger.
6. No new trigger types are introduced: activation is an explicit user action, like startup and manual refresh.

## Internal seams

- `HouseholdContextService.selectContext` and `registerAndActivateMembership` - add one fire-and-forget call after the context commit.
- `HouseholdContextService.synchronizeHousehold` - unchanged; already provides the catch-and-forget boundary.
- `HouseholdSyncEngine.processHousehold` - unchanged; already serializes per scope.

No new services, DI tokens, or components.

## Test seam and matrix

**Seam:** `HouseholdContextService` with `HouseholdSyncEngine` overridden by a `processHousehold` spy, following the existing `synchronizeVerifiedHouseholds` tests (which already assert priority ordering through the same seam).

1. Selecting a known Household calls `processHousehold` with `{ accountId, householdId }` and resolves `'selected'` without waiting for the spy to settle.
2. Selecting an unknown Household resolves `'unavailable'` and calls nothing.
3. A persistence failure resolves `'persistence-failure'` and calls nothing.
4. `registerAndActivateMembership` for a joined Household calls `processHousehold` for that Household only.
5. `registerAndActivateMembership` for a newly created Household calls `processHousehold` once.
6. Selecting Personal calls nothing.
7. Selecting the same Household twice resolves twice and leaves exactly one in-flight and at most one queued engine run (assert through the engine's existing coalescing test, not by counting inside the context service).

No changes to `HouseholdJoiningService` or `HouseholdCreationService` tests: they assert activation results, which are unchanged.
