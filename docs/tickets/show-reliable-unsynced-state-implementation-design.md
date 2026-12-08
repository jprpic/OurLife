# Show reliable unsynced state - implementation design

## Context

`HouseholdSyncEngine` already derives item sync state from persisted outbox operations on every local read: `synced`, `pending`, or `failed`, plus `pendingFields`. The todo, todo step, and shopping adapters pass `syncStatus` into the UI models, and templates currently render an unstyled `Unsynced` label whenever `syncStatus === 'failed'` - beside the todo title, beside step titles, and in compact list and drawer rows.

Four gaps remain against the ticket:

1. `pending` on a confirmed-offline device is not treated as unsynced.
2. Feedback is rendered once at mutation time; after a background retry acknowledges, no page re-reads, so a `failed` marker can stay stale and a pending state never clears.
3. There is no calm item-level presentation and no consolidated sync details.
4. None of this has tests.

Product decisions resolved while designing this ticket:

- Shopping items have no detail surface and will not get one. Shopping gets item-level feedback only - no field-level detail and no deferred ticket.
- Compact rows keep an item-level marker (calm, not intrusive); field-level detail is confined to todo details.
- Connectivity stays listener-free. The authoritative confirmation is a persisted failed operation (an actual RPC failure). `navigator.onLine` is only read lazily as a "confirmed offline" hint - no polling, timers, or reconnect listeners.

This design follows `docs/features/mobile-first.md` and builds on the [local sync foundation design](./create-local-sync-foundation-implementation-design.md) and the two offline-first adapter designs.

## Module interface

`models/sync.model.ts` (new shared vocabulary):

- `SyncEntityType` - `'todo' | 'todo_step' | 'shopping_item'`, moved from the engine; the engine re-exports it so existing imports keep working.
- `SyncState` - `'synced' | 'pending' | 'failed'`.

`utils/sync-feedback.utils.ts` (new pure module):

- `isConfirmedOffline(): boolean` - returns `navigator.onLine === false`; returns `false` when the API is unavailable.
- `describeSyncState({ state, pendingFields, entityType, offline })` - returns `{ unsynced: boolean; message: string; pendingLabels: string[] }`.
  - `unsynced = state === 'failed' || (state === 'pending' && offline)`.
  - `synced` and `undefined` (Personal records) produce no feedback.
  - Message precedence: offline - `Offline. Changes are saved on this device.`; failed - `Not synced yet. Changes are saved on this device and will retry the next time the app syncs.`
  - `pendingLabels` maps internal field names to human labels: `title` - Title, `note` - Description, `completedAt`/`completed` - Completion, `favorite` - Favorite, `categoryId` - Category, `position` - Order, `checked` - Checked. Unknown fields are ignored.
- `mergeSyncState(current, fresh)` - updates only `syncStatus` and `pendingFields` by `id`. It never replaces other fields, item order, list membership, drafts, or open editors, and returns the current array unchanged when nothing differs.

`HouseholdSyncEngine.syncVersion: Signal<number>` - increments once each time a `processHousehold` attempt settles, whether it succeeds or fails.

`TodoService.syncVersion` and `ToBuyService.syncVersion: Signal<number>` - expose the engine version (`0` for Personal). Pages observe services, not the engine.

Models - `TodoItem` and `TodoStep` gain optional `pendingFields?: string[]`. `ShoppingItem` keeps only `syncStatus` because it has no detail surface.

`SyncStatusComponent` (standalone, `components/sync-status/`):

- Inputs: `state`, `pendingFields?`, `entityType`, `mode: 'marker' | 'detail'` (default `marker`).
- `marker` renders a small, muted, non-interactive `Unsynced` caption with an accessible label.
- `detail` renders the calm sentence and the pending labels.
- Visibility is decided through `describeSyncState`; Personal items never render feedback.

## Outcomes

| Situation | Result |
|---|---|
| Item has no pending or failed work (`synced`/`undefined`) | No marker, no details |
| Edit queued or RPC in flight, connectivity not confirmed offline | No marker, so fast saves do not flash |
| Pending item while `navigator.onLine === false` | Marker immediately; detail message explains offline |
| RPC failure recorded on the item | Marker; detail message explains retry |
| Retry acknowledges successfully | Operation removed; `syncVersion` bump makes pages re-read; marker clears without a full reload |
| Retry fails again | Marker stays |
| Local create pending, then acknowledged | Pending marker (if offline) clears to synced |
| Item deleted locally | Item is hidden; no marker |
| Todo detail open during acknowledgment | Detail block clears; title, note, and step drafts are untouched |
| Shopping item unsynced | Marker only, with no detail region by design |
| Personal todo or shopping item | No marker or detail ever |
| Background sync of an inactive Household | `syncVersion` bumps; pages merge statuses only, with no list reorder or loading flash |

## Main path

```text
engine.processHousehold(scope):
  try:    deliver outbox; pull/reconcile streams
  finally: syncVersion.update(v => v + 1)     // one settled attempt = one bump

service.read (existing):
  entities = engine.read(...)                  // statuses recomputed from outbox
  map entities to UI items (syncStatus; pendingFields for todo and step)

page effect (active context + service.syncVersion):
  current = items signal
  fresh   = await service.read()
  items.set(mergeSyncState(current, fresh))    // status fields only

template:
  list/archive rows + shopping rows  -> marker mode
  todo detail item + step rows       -> detail mode
```

## Side-effect order and invariants

1. Feedback is derived only from persisted outbox state plus a lazy `navigator.onLine` read - never from a transient UI flag.
2. Acknowledgment removes only the acknowledged operation (existing engine rule); the next read recomputes status, and the version bump is what makes pages re-read.
3. The page merge writes only `syncStatus` and `pendingFields`. It must never replace titles, notes, positions, item membership, or in-progress drafts; the todo detail page stages edits until Save.
4. `syncVersion` increments exactly once per settled `processHousehold` attempt, after all outbox and pull work finishes or fails.
5. No timer, polling, reconnect listener, or extra network read is added. `navigator.onLine` is a hint; a failed operation is the confirmed unsynced state.
6. Marker visibility is `failed` always, `pending` only while confirmed offline, and `synced`/`undefined` never.
7. Personal items never render feedback.
8. Detail mode may name pending fields; marker mode never does. Compact rows carry a single item-level marker.
9. The existing inline badges beside the todo title and step titles are removed so no field-adjacent indicator remains.

## Internal seams

- `HouseholdSyncEngine.runHousehold` - `syncVersion` bump in a `finally` block.
- `TodoService` and `ToBuyService` mapping - expose `pendingFields` (todo and step) and `syncVersion`; no new RPC or engine behavior.
- `utils/sync-feedback.utils.ts` - visibility rule, field labels, and the status-only merge; the single place these rules live.
- `SyncStatusComponent` - marker and detail rendering; both reuse the same pure descriptor.
- Page effects - merge-only refresh on `syncVersion`; no full reload path.

## Test seam and matrix

**Pure module** (`sync-feedback.utils.spec.ts`): no feedback for `synced`/`undefined`; no marker for `pending` online; marker plus offline message for `pending` offline; marker plus retry message for `failed` online; offline message wins when failed and offline; label mapping per entity type; merge updates statuses by id without touching titles or identity; `isConfirmedOffline` honors a stubbed `navigator.onLine`.

**Engine** (`household-sync-engine.spec.ts`): `syncVersion` increments after a successful `processHousehold`; it still increments after a failing RPC attempt.

**Services** (`todo.service.spec.ts`, `to-buy.service.spec.ts`): todo and step mapping carries `pendingFields`; re-reading after a deferred acknowledgment yields `synced` so the UI can clear; shopping mapping carries `syncStatus` only.

**Components** (mocked services, status-driven, no timing assertions): the todo list shows the marker for `failed` and for `pending` with `navigator.onLine === false`, and not for `pending` online; shopping rows behave the same and have no detail region; the todo detail shows the detail block with pending labels, per-step detail, and clears both when the service reports synced plus a `syncVersion` bump while leaving title and note drafts intact; archive rows show the marker for a failed completed item; Personal items show nothing. Fast successful sync is proven by rendering the post-acknowledgment read, not by asserting that a marker was never briefly shown.

## Open decisions

None. Resolved: shopping gets item-level feedback only; connectivity is a lazy `navigator.onLine` hint with failed operations as confirmation; compact rows keep one calm marker.
