# Remove shopping items by swipe with undo — implementation design

Source ticket: [Remove shopping items by swipe with undo](./tickets.md#remove-shopping-items-by-swipe-with-undo)

## Context

`ToBuyService.deleteItem(id)` already implements removal for both scopes — Household queues a sync-engine delete, Personal rewrites IndexedDB — but no UI calls it. The only removal surface on the to-buy page is the bulk `Clear Checked Items` button.

The to-buy page owns three things removal must not disturb:

- **Reorder.** `PointerReorderDirective` sits on each drawer's `ul`, engages on mouse `pointerdown` from `.reorder-handle` and on a 400 ms touch hold, and emits a drop that `persistItemOrder` turns into `reorderItems(categoryId, orderedIds)`. That call **rejects any id list that does not contain every stored item of the category exactly once**.
- **Keyboard reorder.** Space/arrow keys with preview and an assertive live region (`reorderAnnouncement`).
- **Sync state.** `refreshSyncState` merges only `syncStatus`/`pendingFields` by id via `mergeSyncState`; it never changes membership.

Shopping items have no detail surface (`CONTEXT.md`), so removal must be reachable without a gesture. A custom horizontal swipe is also the gesture phone screen readers consume for their own navigation, so swipe cannot be the only path.

The design problem: hide a row immediately for a short undo window without writing anything, then apply removal through the existing service — while keeping reorder, clear-checked, keyboard reorder, sync refresh, and context switching correct.

## Decisions (resolved with the user)

1. **Deferred delete.** Hiding is view state; `deleteItem` runs when the window closes. Undo is therefore never a re-create, and position, checked state, `createdAt`, and sync identity survive by construction. Trade-off accepted: an app force-closed mid-window leaves the item in place.
2. **Undo window is 3 seconds**, one pending removal at a time.
3. **One Remove control on every device**, always in the DOM with the accessible name `Remove {title}`, driving the same window as the swipe. It is *visually* shown only under `@media (hover: hover) and (pointer: fine)`; on touch/coarse-pointer devices it is clipped with the `sr-only` treatment inside the row so the three-part phone row layout is unchanged while the control stays in the accessibility tree and reachable by keyboard. Not a desktop-only code path.
4. **Context change discards the window** without deleting, because `ToBuyService` resolves the active scope at call time — a deferred delete across a context switch would target the wrong scope.
5. **`Clear Checked Items` stays non-undoable**, but commits a pending single removal first.

## Module interface

### `SwipeToDeleteDirective` — `appSwipeToDelete`

New standalone directive in `src/app/directives/swipe-to-delete.directive.ts`, host element = one shopping row.

- **No inputs.** Output: `swipe = output<void>()` — no payload; the template binds it per item, so the caller already knows the item.
- **Interface facts a caller must know:**
  - Only `touch` and `pen` pointer types engage. Mouse drags are ignored, so the mouse path never competes with the reorder handle.
  - A touch beginning inside `.reorder-handle`, or on a `button` or `input` descendant, is ignored — the handle, the checkbox, and the Remove control keep their own behaviour.
  - The row translates left only. Rightward movement, or vertical movement beyond the horizontal-dominance check, abandons the gesture and never commits.
  - Released before the commit distance: the row snaps back synchronously and emits nothing.
  - Released at or past the commit distance: the row settles off-screen, then the output emits **exactly once** for that pointer sequence.
  - Host styling must include `touch-action: pan-y`.
- Engage distance and commit distance are module constants (mirroring `touchHoldDelay`/`touchMoveThreshold` in `PointerReorderDirective`), not inputs — no caller varies them.

### `ToBuyPageComponent` (template-facing surface)

- `visibleItems(): ShoppingItem[]` — the single projection the template uses for rows, category counts, and visible drawers. Excludes ids inside the open undo window.
- `requestRemoval(item: ShoppingItem): void` — the one entry point for both the swipe output and the per-row Remove button. Opens the undo window.
- `undoRemoval(): void` — cancels the window; no service call.
- `pendingRemoval(): { id: string; title: string } | null` — drives the undo bar; at most one.
- `itemsForCategory`, `uncheckedCount`, and `visibleCategories` keep their current signatures but read `visibleItems()`.

### `ToBuyService`

Unchanged. `deleteItem(id)` remains the only removal entry point and is called only when a window closes.

## Outcomes

| Situation | Result |
| --- | --- |
| Swipe released under the commit distance | Row snaps back; nothing hidden; `deleteItem` not called |
| Swipe past the commit distance, or Remove pressed | Row hides immediately; undo bar shows `{title} removed` with Undo; `deleteItem` not called yet |
| Undo pressed | Row reappears in its category, original position, and checked state; bar hides; `deleteItem` never called |
| 3 s elapses | `deleteItem(id)` called once; bar hides; list replaced by the store result |
| Second removal while a window is open | Previous id deleted first (awaited), then the new window opens |
| Reorder drop or keyboard reorder completes during a window | Pending removal committed first (awaited), then the intended order is persisted |
| Clear Checked Items during a window | Pending removal committed first, then the clear runs |
| `deleteItem` rejects | Row is visible again (it was only filtered); bar hides; existing error line shows `Could not connect to Household data.` |
| Active context changes during a window | Window and timer discarded, nothing deleted; `loadItems` resets window state |
| Page destroyed during a window | Pending id deleted fire-and-forget |
| Refresh surfaces the pending id as gone | Window closes without a second delete |
| Personal context | Identical outcomes; the service removes from IndexedDB |
| Vertical scroll, rightward drag, or touch starting on handle / checkbox / Remove | No hide, no removal |

## Main path

```text
requestRemoval(item):
    if window open: await commitRemoval(window)      // one window at a time
    window = { id: item.id, title: item.title }
    hidden.add(item.id)                              // view state only
    timer = start(3s, () => commitRemoval(window))
    show undo bar, role="status"

undoRemoval():
    cancel(timer); hidden.remove(window.id)
    announce("Restored " + window.title)             // existing assertive live region
    window = null; hide bar

commitRemoval(window):
    cancel(timer); hidden.remove(window.id); window = null; hide bar
    try:   setItems(await deleteItem(window.id))
    catch: setError(error)                           // row is visible again automatically

persistItemOrder(categoryId, orderedIds):
    await commitRemovalIfOpen()                      // store must already lack the hidden row
    setItems(await reorderItems(categoryId, orderedIds))

clearChecked():
    await commitRemovalIfOpen()
    setItems(await clearChecked())                   // existing call, unchanged

loadItems():                                         // existing effect on activeContext
    discardWindow()                                  // cancel timer, clear hidden + bar, no delete
    ...existing read...
```

## Side-effect order and invariants

- **Nothing is written before the window closes.** Hiding is view state only, so undo restores exactly what was there and no re-create is needed.
- **At most one window exists.** `requestRemoval` commits the previous window before opening a new one; there is never a queue of timers or a stale bar.
- **`deleteItem` runs at most once per removal.** Every path cancels the timer and clears the window before calling, and `commitRemoval` is a no-op when no window is open.
- **The hidden id is invisible to category-content logic.** Counts, drawer visibility, drag previews, and keyboard previews all read `visibleItems()`, so the hidden row can be neither counted nor used as a reorder target.
- **Commit before reasoning about the store.** `reorderItems` requires every stored item of the category exactly once; committing first keeps that contract intact without weakening it.
- **`persistItemOrder` receives the intended order as a parameter** instead of reading it back from `items()`. After a commit replaces `items()` with the store result, reading it back would persist the pre-drag order.
- **`loadItems` discards the window** so a removal can never be applied to a scope the user has already left.
- **The pending id never enters `mergeSyncState`.** `refreshSyncState` maps existing ids only; a background sync neither resurrects nor drops the hidden row.
- **Announcement timing.** The bar appears in the same frame the row disappears; the undo window is the only delay.

## Internal seams

| Phase | Owner |
| --- | --- |
| Gesture recognition, row follow, snap-back, single emission | `SwipeToDeleteDirective` (private pointer/touch handlers, blocked-origin check, translation and settle) |
| Undo window lifecycle and the one-pending rule | `ToBuyPageComponent.requestRemoval` / `undoRemoval` / `commitRemovalIfOpen` |
| Render filtering, one place | `visibleItems()` |
| Commit-before-mutate rule | `persistItemOrder` and `clearChecked` |
| Dismissal policy (destroy vs context change vs refresh) | `ngOnDestroy`, the `activeContext` effect, `refreshSyncState` |
| Visual scoping of the Remove control | component CSS media query — no capability branching in code |

No new DI registrations, ports, or service methods. The existing assertive live region is reused and renamed `reorderAnnouncement` → `announcement` (mechanical: template plus three call sites).

## Test seam and matrix

Highest existing seam: the rendered `ToBuyPageComponent` spec with the fake `ToBuyService` — the same place the reorder gesture is already covered. The fake gains `deleteItem`; gesture tests dispatch touch/pointer events on the row host. No separate directive spec.

1. Left swipe past the commit distance hides the row, drops the category count, and shows the undo bar — `deleteItem` not called.
2. Undo restores the row in its original place with its checked state — `deleteItem` never called.
3. With fake timers, 3 s elapses → `deleteItem` called exactly once with that id, bar hidden.
4. A short swipe snaps back: row rendered, no bar, no call.
5. The per-row Remove button (queried by accessible name) opens the same window as a swipe.
6. A second removal deletes the first id, then opens a new window; no delete outstanding for the second.
7. Reorder during a window awaits `deleteItem` before `reorderItems` and persists the dragged order.
8. Clear Checked Items during a window commits the pending removal first.
9. Rejected `deleteItem` leaves the row visible and shows the existing error line.
10. Changing the active context discards the window with no `deleteItem` call.
11. Vertical movement, rightward drag, and a touch starting on the reorder handle remove nothing.

CSS-only visual scoping is not asserted in component tests (no real media queries under vitest); tests assert the control exists, is named, and drives the same window in both the reorder fixture and the swipe tests.
