# Implementation Design: Show Household changes after a refresh

Source ticket: [Show Household changes after a refresh](./readiness-refresh-and-updates.md#1-show-household-changes-after-a-refresh)

## Context

`HouseholdSyncEngine.processHousehold()` flushes the outbox and pulls remote deltas/snapshots into IndexedDB, then increments `syncVersion` in `finally`. Pages react to `syncVersion` through `refreshSyncState()`, which uses `mergeSyncState` to merge only `syncStatus` and `pendingFields`. That status-only path must stay intact for a local write's own sync settlement: a background acknowledgment must never reorder, clear, or overwrite what the user is editing.

A refresh triggered by returning to the app, regaining connectivity, or the manual action is different: it may have pulled partner changes into the device store, and the visible surface must re-read and render them in place. Today nothing distinguishes a refresh pass from a local write's settlement, so those changes stay invisible until navigation or a full reload.

This ticket adds the smallest seam that separates the two: a refresh generation on `HouseholdContextService` that increments when a refresh pass finishes synchronizing the currently active Household. Pages keep their existing status-only `syncVersion` effect and add a separate silent re-read on the refresh generation. No sync-engine, repository, service-query, schema, or model change is needed.

## Module interface

### 1. Refresh generation on `HouseholdContextService` (`src/app/services/household-context.service.ts`)

New public signal:

```ts
readonly refreshVersion = signal(0);
```

Contract:

- Incremented once per refresh pass, after `refreshData()` has awaited synchronization of the Household that is active at settle time.
- Never incremented for a local write, activation/selection (`selectContext`, `registerAndActivateMembership`), or `refreshMemberships()` (context-sheet verification). Those paths still settle through `HouseholdSyncEngine.syncVersion` and the status-only merge.
- If the active context is Personal, or the active Household is not among the synchronized Households, nothing is incremented: no Household surface is showing that data.
- A failed active-Household sync still settles (errors are contained by `synchronizeHousehold`), so the generation still increments and pages re-read: a failing refresh keeps the visible data.
- If the active context changed while the active Household was syncing, the generation is not incremented for the former Household.

Implementation shape:

- `refreshData()` resolves the active Household id (when the active context is a Household and present in `memberships()`), and passes an `onActiveSettled` callback to `synchronizeMemberships()`. The callback runs immediately after the active Household's `synchronizeHousehold()` settles, before inactive Households finish, so the visible surface does not wait on unrelated scopes.
- The unverified saved-Household branch calls `synchronizeHousehold()` and then bumps only when the still-active Household matches the saved Household.
- `synchronizeMemberships()` gains the optional callback; its existing active-first ordering and error containment are unchanged.
- A private `incrementRefreshVersionFor(householdId)` checks the current active context before updating the signal.

### 2. Page contract (shared shape)

Each page (`todo-page`, `calendar-page`, `todo-detail-page`, `to-buy-page`) gains:

- An effect that reads `context.refreshVersion()`, ignores `0`, and calls an `untracked` silent re-read so the effect does not also subscribe to `activeContext` or page state.
- A monotonic read token shared by initial/context loads, local writes, and silent refreshes (latest operation wins). A stale read result is discarded; a local write that lands while a read is pending is never overwritten by the older snapshot.
- A silent re-read that never sets the loading placeholder, never clears the visible list, and on failure keeps the visible data and selection with no error banner (matching today's sync-refresh failure behaviour).

### 3. `TodoPageComponent` (`todo-page.ts`)

- Replace `loadRevision` with a `readRevision` token incremented at the start of `loadTodos()` and `reloadTodosAfterRefresh()`, and after applying any local write result (`addTodo`, `toggleTodo`, `toggleTodoFavorite`).
- `loadTodos()` captures the context key (`personal` / `household:<id>`) and token. On success it applies only when still current; on failure it applies only when still current. A read superseded by a local write is discarded, and the local write already set `loading(false)`, so the new todo stays visible.
- `addTodo()` sets `loading(false)` on success so a todo added while the first read is pending is visible immediately and stays visible after the older read resolves.
- `reloadTodosAfterRefresh()` re-reads `getTodos()`, replaces `todos`, clears `error`, and leaves `loading` false. The `draft`, `groupByDate`, `archivePageSize`, and `now` state are untouched; active order, Done archive, and grouping recompute from the new list. On failure it keeps the visible list; if a first read is still pending it re-runs `loadTodos()` so the loading state can resolve.
- `refreshSyncState()` is unchanged.

### 4. `CalendarPageComponent` (`calendar-page.ts`)

- Same `readRevision` token and context-key guard; `loadTodos()` uses them.
- `reloadTodosAfterRefresh()` replaces `todos` without touching `loading` or `selectedDate`; grid dots, month, and agenda recompute while the selected day remains selected. On failure it keeps the visible grid and selection; if loading is still pending it re-runs `loadTodos()`.

### 5. `TodoDetailPageComponent` (`todo-detail-page.ts`)

- Adds draft-dirty flags (`titleDraftDirty`, `noteDraftDirty`, `dueDateDraftDirty`), set by `updateTitle`, `updateNote`, `updateDueDate`, and `clearDueDate`; reset by a full `loadTodo()`.
- Adds `localWriteRevision`, incremented whenever a local mutation applies to `todo` or `steps` (`addStep`, `toggleStep`, `saveStepTitle`, `deleteStep`, `persistStepOrder`, `toggleComplete`, `toggleFavorite`, `save`).
- `reloadTodoAfterRefresh()` uses `routeLoadSequence`, the context key, route id, and `localWriteRevision` as guards:
  - After the todo read, a missing todo clears the detail state and shows the existing not-found state (`loadingTodo` false, `error` null, steps/drafts reset).
  - After the steps read, `applyRefreshedTodo` spreads the fresh todo and steps, preserving the local title, note, due date, add-step text, and open step edit draft (`editingStepId`/`stepEditDraft`) when still present in the fresh steps; a step edit whose step disappeared is cancelled. `completedAt`, `favorite`, `createdAt`, and other remote fields update; step additions, renames, completion, reordering, and deletions render. `error` clears and `loadingTodo` becomes false on success.
  - On failure, visible fields, steps, and drafts are kept with no error banner; if the first read is still pending, `loadTodo()` is re-run with a new sequence so the loading state resolves.
- `refreshSyncState()` is unchanged.

### 6. `ToBuyPageComponent` (`to-buy-page.ts`)

- Replace `loadRevision` with a `readRevision` token incremented at the start of `loadItems()` and `reloadItemsAfterRefresh()`, and after applying local write results (`onGlobalAdd`, `toggleItem`, `commitRemovalIfOpen`, `clearChecked`, `persistItemOrder`).
- `loadItems()` keeps its existing context-switch behaviour (discard removal window, show loading, clear items) and applies only when its token/context is still current.
- `onGlobalAdd()` sets `loading(false)` on success so an item added during the first read is not lost.
- `reloadItemsAfterRefresh()` replaces `items` without clearing or toggling loading, clears the error, and calls `discardResolvedRemoval()` so an open removal window survives as long as the saved item is still present (and its undo still restores it) and closes if the item is gone. `draft`, `categoryDraft`, `openDrawers`, `hiddenItemIds`, `pendingRemoval`, reorder preview state, and the rest of the UI state are untouched. On failure it keeps the visible items; if loading is still pending it re-runs `loadItems()`.

## Outcomes

| Situation | Result |
| --- | --- |
| Refresh completes with a new, renamed, completed, or deleted Household todo | To-Do list and Done archive re-render with the changes without navigation, reload, or loading placeholder; grouping, add-bar draft, and archive page size preserved. |
| Refresh completes with added, renamed, completed, reordered, or deleted steps | Detail page re-renders fields and ordered steps in place; no loading state. |
| Refresh completes with a new, renamed, checked, or deleted shopping item | To-buy drawers/rows/counts re-render in place; open drawers, draft, and removal window preserved. |
| Refresh completes with no changes | Visible list, order, selected day, grouping, and drafts are untouched; no loading placeholder or empty state. |
| Refresh completes while a first read is still pending | The refresh result is shown, loading clears, and the older read cannot overwrite it. |
| Refresh is in flight when the user edits (detail title/note/due date/step edit, todo add-bar, to-buy add-bar/removal window) | Drafts and the open removal window (with undo) survive; remote changes to non-drafted data still render. |
| Refresh is in flight when the user persists a local write | The local write result wins; its own sync settlement still only merges sync status via `syncVersion`. |
| Refresh read fails | Visible data, drafts, removal window, grouping, and selection are kept; no error banner appears (same as today's sync refresh failure). |
| Refresh triggered from Personal, signed out, or for another Household | `refreshVersion` does not change; no page re-read occurs. |
| Household activation/selection or context-sheet `refreshMemberships()` | No refresh generation; existing context-switch loading and sync-marker behaviour unchanged. |
| Refresh of the active Household while other Households sync slowly | The active surface re-reads as soon as the active Household settles, without waiting for inactive Households. |
| Refresh removes the todo open in the detail view | Detail shows the existing `Todo not found.` state; no loading state remains. |

## Main path

```text
HouseholdContextService.refreshData():
    resolve active Household id (active kind == household and present in memberships)
    await synchronizeMemberships(account, memberships, onActiveSettled)
        await sync active Household
        onActiveSettled():
            if active context still matches that Household id:
                refreshVersion++            # notifies visible surfaces
        await Promise.all(inactive Household syncs)
    (unverified saved Household branch: sync saved, then same check + refreshVersion++)

Page effect:
    version = context.refreshVersion()
    if version == 0: return
    untracked: void reloadAfterRefresh()

Page reloadAfterRefresh():
    capture contextKey, token = ++readRevision (or routeLoadSequence on detail)
    read Household data through its service
    if token/context/route/write revision no longer current: discard
    apply fresh data (preserving drafts, selection, grouping, drawers, removal window)
    loading = false, error = null (silent)
    on failure: keep visible data; if first load pending, re-run the load
```

## Side-effect order and invariants

- `refreshVersion` only increments after synchronization for the active Household has settled, so the data a page re-reads includes the pulled changes.
- Local write settlement (`TodoService`/`ToBuyService` mutations → `syncEngine.create/patch/delete` → `scheduleProcess`) never increments `refreshVersion`; the `syncVersion` effect and `mergeSyncState` remain the only response to a local write's settlement.
- The refresh generation is global to the active-context surface; the settle-time check prevents a stale Household's callback from notifying a different active context.
- Pages read at request time from the active-context service; the captured context key prevents a read that started under one context from applying under another.
- Read/write tokens ensure the latest local state wins: an initial read cannot overwrite a todo or item added while it was pending, and a local write cannot be reverted by an earlier refresh read.
- Silent refreshes never call `loading.set(true)`, never clear the list, and never call `discardRemovalWindow()`; only full loads (first read, context switch) do.
- Draft preservation is explicit on the detail page (draft-dirty flags) and implicit elsewhere (separate signals never touched by refresh).
- On the to-buy page, a refresh closes the removal window only when the refreshed list no longer contains the pending item (`discardResolvedRemoval`), and the undo path still restores the item when it is present.

## Internal seams

- `HouseholdContextService.refreshVersion` — the generation pages observe; also the seam rendered page specs bump to simulate a completed refresh without IndexedDB.
- `HouseholdContextService.synchronizeMemberships(..., onActiveSettled)` — existing active-first orchestration, unchanged externally; the optional callback fires once.
- Per-page `readRevision` / `routeLoadSequence`, draft-dirty flags, and `localWriteRevision` — private state; no new public page API.
- No sync-engine, repository, `TodoService`, or `ToBuyService` changes; their existing test seams and payloads are unchanged.

## Test seam and matrix

Highest seam: rendered page components in the four page specs (mock services expose `syncVersion` and the mocked `HouseholdContextService` exposes `refreshVersion`), plus `HouseholdContextService` public-interface specs.

| Spec | Scenario | Assertion |
| --- | --- | --- |
| `todo-page.spec.ts` | Refresh with new, renamed, completed, deleted todos | Rendered list/archive update in place; router not called; no loading placeholder (also checked while refresh read is pending). |
| `todo-page.spec.ts` | Refresh with no changes | Order, grouping, and add-bar draft untouched; no loading/empty state; no service write calls. |
| `todo-page.spec.ts` | Refresh during editing | Add-bar draft stays; grouping stays. |
| `todo-page.spec.ts` | Refresh read fails | Visible list and draft kept; no error banner. |
| `todo-page.spec.ts` | Add todo while first read is pending | Add resolves, older read resolves stale → added todo remains visible, loading gone. |
| `todo-page.spec.ts` | Sync version changes (existing) | Status-only merge tests remain green. |
| `calendar-page.spec.ts` | Refresh with new, renamed, completed, deleted dated todos | Grid dots/agenda update; selected day and month unchanged; no loading state while pending. |
| `calendar-page.spec.ts` | Refresh with no changes / failed refresh | Selection, order, and grid untouched; failed refresh keeps data and selection with no error banner. |
| `calendar-page.spec.ts` | Existing sync-version tests | `refreshVersion` not bumped → status-only merge unchanged. |
| `todo-detail-page.spec.ts` | Refresh changes todo fields and steps | Title/note/due date/completion and added/renamed/completed/reordered/deleted steps render in place; no loading state. |
| `todo-detail-page.spec.ts` | Refresh removes the todo | `Todo not found.` shown; no loading state. |
| `todo-detail-page.spec.ts` | Refresh during editing | Title, note, due-date, add-step, and open step-edit drafts preserved; remote changes still apply to untouched fields/steps. |
| `todo-detail-page.spec.ts` | Failed refresh | Visible fields, steps, and drafts kept; no error banner. |
| `todo-detail-page.spec.ts` | Existing sync-version tests | Title/note drafts and status-only merge remain green. |
| `to-buy-page.spec.ts` | Refresh with new, renamed, checked, deleted items | Rows, checked state, counts, and drawers update; no loading state while pending. |
| `to-buy-page.spec.ts` | Refresh during editing | Add-bar draft, open drawers, and open removal window with working undo preserved. |
| `to-buy-page.spec.ts` | Refresh with no changes / failed refresh | Order, draft, drawers, and items untouched; no error banner. |
| `to-buy-page.spec.ts` | Existing sync-marker tests | Status-only merge remains green (sync version does not trigger silent refresh). |
| `household-context.service.spec.ts` | `refreshData()` active Household sync settles | `refreshVersion` increments once after the active Household's sync settles (before inactive Households finish). |
| `household-context.service.spec.ts` | Personal context, signed out, activation/selection, `refreshMemberships()` | `refreshVersion` stays unchanged. |
| `household-context.service.spec.ts` | Unverified saved Household refresh; active Household sync failure | Generation increments after the sync attempt settles. |

## Resolved decisions

- Seam choice: a refresh generation on `HouseholdContextService` rather than a sync-engine pull-changed flag. It is the smallest seam, leaves the `syncVersion`/`mergeSyncState` status-only path untouched, and maps directly to the three refresh triggers.
- Generation timing: increment when the active Household's sync settles (after `processHousehold` resolves or rejects), not after every inactive Household.
- Draft conflict rule on detail: an unsaved local draft wins per field (title, note, due date, step-edit); remote changes to untouched fields and steps apply.
- Deleted todo on detail: show the existing `Todo not found.` state rather than keeping a stale editor.
- No blocking decision remains (ticket 1 has no open product decision).
