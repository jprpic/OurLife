# Implementation Design: Household renames update labels without resetting pages

Source ticket: [Household renames update labels without resetting pages](./readiness-refresh-and-updates.md#6-household-renames-update-labels-without-resetting-pages)

## Context

`HouseholdContextService.activeContext` is a signal whose custom equality compares the context kind, Household id, **and** Household name. A Household rename therefore looks like a context change:

- `resolveVerifiedSelection` (startup, context sheet, refresh/resume verification) and `reconcileRenamedHousehold` re-set `activeContext` with the new name, so the signal re-emits.
- Page effects keyed on `activeContext()` reload the To-Do list, calendar, and to-buy list with a loading state for a rename.
- `todo-detail-page` keys on the Household id only, so it does not reload; list and calendar pages disagree with it about what a context change is.

At the same time, the context switcher trigger label reads `activeContext().name`, while its Household list reads `memberships()`. If equality becomes identity-only, the stored `activeContext` value keeps its old name when a rename is suppressed, so the label must read the latest name from another reactive source. There is a second case to keep correct: after a verified rename, a later offline verification clears `memberships()` and shows the saved Household as `unverified`; the label must keep the renamed name rather than falling back to the stale `activeContext` name.

## Module interface

### 1. Identity-only `activeContext` equality (`src/app/services/household-context.service.ts`)

- `sameActiveContext` compares context kind and Household id only. `personal` still matches `personal`; a Household matches only a Household with the same id.
- Re-setting `activeContext` with the same id and a different name is suppressed: the signal does not emit and keeps its previous value. Known consumers either read the id (`contextKey()` in pages, `TodoService`/`ToBuyService` scope) or the label computed below.
- Switching to a different Household id, or between Personal and a Household, still emits as today.

### 2. Fresh active label (`HouseholdContextService.activeContextLabel`)

- Add a private `activeHouseholdNameSource = signal<string | null>(null)` holding the latest known name of the active Household.
- Add public `readonly activeContextLabel = computed<string>(...)`:
  - `personal` → `'Personal'`;
  - Household → the matching `memberships()` name when present, otherwise `activeHouseholdNameSource()`, otherwise `activeContext().name` (fallback for tests that set `activeContext` directly).
- Private helpers `setActiveHousehold(id, name)` and `setActivePersonal()` update `activeHouseholdNameSource` together with `activeContext.set(...)`. Every existing assignment to `activeContext` routes through them:
  - `verifyMemberships` offline/unverified branch (`saved.name`, so a renamed Household keeps the new name when connectivity fails later);
  - `selectContext` (Personal and Household), `registerAndActivateMembership`;
  - `reconcileRenamedHousehold` (updates the name source and saved selection; `activeContext.set` is a no-op for the same id);
  - `reconcileRemovedMembership`, `restoreSavedHousehold`, `resolveVerifiedSelection`, `resetToPersonal`.
- The saved-selection record keeps the latest name through the existing writes in `resolveVerifiedSelection` (verified name) and `reconcileRenamedHousehold` (reconciled name), so a restart restores the renamed label.

### 3. Context switcher (`src/app/components/context-switcher/context-switcher.ts`)

- `activeLabel()` returns `this.context.activeContextLabel()` instead of reading `activeContext().name`. The Household list already renders `memberships()`, so the trigger label and list update together on rename and verification.

### 4. Pages agree on context identity

- `todo-page`, `calendar-page`, and `to-buy-page` keep a `loadedContextKey` (the same `household:<id>` / `personal` key already used to guard stale reads and already used by `todo-detail-page`). The context effect skips the load when the key is unchanged, and runs the load inside `untracked`. A rename with the same id therefore never reloads or shows a loading state even if a test double's signal emits; a true context switch still loads and shows the page loading state as today.
- `todo-detail-page` already uses this pattern and is unchanged.

## Outcomes

| Situation | Result |
| --- | --- |
| Verified rename (`reconcileRenamedHousehold` or verification/refresh rename) of the active Household | `memberships()` updated, `activeContextLabel()` returns the new name, saved selection stores the new name, `activeContext` does not re-emit, pages do not reload or show a loading state. |
| Rename of a non-active Household | Membership list updates; active label unchanged. |
| True context switch (different Household id, or Personal ↔ Household) | `activeContext` emits; pages reload with their loading state as today. |
| Rename arrives through a refresh/resume verification | Label, membership list, and saved selection show the new name; refresh updates data in place as ticket 1 defines. |
| Verified rename then offline refresh (unverified fallback) | `memberships()` clears but `activeContextLabel()` keeps the renamed name from the name source. |
| Switcher trigger and Household list | Both render the renamed name. |

## Side-effect order and invariants

- `activeContext` identity is `(kind, id)`; name is display data only.
- `activeContextLabel` reads the latest name from memberships first, then the name source, then the `activeContext` fallback.
- Every code path that assigns the active Household also updates `activeHouseholdNameSource`; helpers are the only internal writers.
- Pages compare `contextKey()` (kind + id) before starting a context load; `todo-detail-page` and the list/calendar/to-buy pages use the same definition.
- No new constructor dependencies; existing `AuthService`, `HouseholdSyncEngine`, and localStorage seams are unchanged.

## Internal seams and test matrix

`src/app/services/household-context.service.spec.ts`:

| Scenario | Assertion |
| --- | --- |
| Rename reconciled on the active Household | Memberships update, `activeContextLabel()` is the new name, saved selection stores the new name, `activeContext()` is the same object reference (no re-emit). |
| Rename reconciled on a non-active Household | Membership changes; active label and context unchanged. |
| Verification restores a cached Household with a refreshed name | `activeContext` reference unchanged, label/memberships/saved selection show the verified name. |
| Resume/refresh renames the active Household | `activeContext` reference unchanged, label/memberships/saved selection update, sync still runs. |
| Offline fallback after a verified rename | `memberships()` clears, label keeps the renamed name as unverified. |
| True context switch to a different Household | `activeContext` emits the new context and label updates. |

`src/app/components/context-switcher/context-switcher.spec.ts`:

| Scenario | Assertion |
| --- | --- |
| Verified rename with the real context service | Trigger label and Household list render the new name after `reconcileRenamedHousehold`. |
| Existing Personal/membership selection scenarios | Unchanged, with the service mock providing `activeContextLabel`. |

`src/app/components/todo-page/todo-page.spec.ts` and `src/app/components/calendar-page/calendar-page.spec.ts`:

| Scenario | Assertion |
| --- | --- |
| Same-id rename notification | No `getTodos` reload, no loading text, visible items remain. |
| Context switch to a different Household | Reloads and shows the page loading state, then renders the new Household data. |
