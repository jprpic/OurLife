# Make Household shopping offline-first - implementation design

## Context

Household shopping reads already resolve from IndexedDB through `HouseholdSyncEngine`, and creation, checked toggles, reorders, and checked-item clearing already go through the engine. This ticket closes the adapter contract for the remaining Household shopping mutations - title edits, category changes, and record deletes - and proves immediate and offline behavior with service-level tests. Personal shopping stays in the existing `idb-keyval` to-buy store.

The current to-buy UI has no inline edit or per-item delete controls, and existing component tests explicitly assert that inline add, cancel, and save controls are absent. This ticket therefore targets the public `ToBuyService` contract and adds no UI. The engine and server protocol already synchronize `category_id`, `position`, `title`, and `checked`; no engine or SQL change is needed.

The design follows `docs/features/mobile-first.md` and builds on the [local sync foundation design](./create-local-sync-foundation-implementation-design.md) and the [restored context design](./restore-cached-household-context-implementation-design.md).

## Module interface

`ToBuyService` keeps its existing surface. Add two adapter methods:

- `updateItem(id: string, changes: { title?: string; categoryId?: ShoppingCategoryId }): Promise<ShoppingItem[]>` - applies the changed fields locally and returns the refreshed list.
- `deleteItem(id: string): Promise<ShoppingItem[]>` - removes the record locally and returns the refreshed list. No current UI caller; the method is the thin record-delete adapter used by the acceptance tests.

Existing methods keep their signatures: `addItem`, `reorderItems`, `toggleChecked`, and `clearChecked`. Clearing checked items continues to delete every checked item through the engine.

Household path rules:

- `updateItem` reads the current local entity, capitalizes a provided non-blank title with `capitalizeTodoTitle`, and patches only fields that differ from the local snapshot.
- A category change patches `categoryId` and also `position` equal to the highest current position in the target category plus one; an empty target category uses `0`. The moved item is appended at the end of its new category.
- `deleteItem` delegates to `engine.delete(scope, 'shopping_item', id)`.
- Every mutation resolves after its IndexedDB transaction commits and the refreshed local read returns. Supabase delivery is scheduled, never awaited.
- A missing local item, a blank title, or a change set with no differing field returns the current list with no write.
- `ShoppingDataError('needs-connection')` when a Household scope exists but the engine or signed-in account is unavailable.
- `ShoppingDataError('unavailable-membership')` when the context is verified and the active Household is no longer a membership; the service reconciles the removed membership and rejects instead of writing.
- An `unverified` restored Household context allows local reads and writes without a membership check.

Personal path rules:

- `updateItem` mutates the stored array only. A title edit capitalizes the new title. A category change removes the item and appends it at the end of the stored array, so it appears last in the new category.
- `deleteItem` removes the item from the stored array.
- Personal records never receive an external ID, sync status, or outbox operation.

## Outcomes

| Situation | Result |
|---|---|
| Household create | Local item is visible with pending state before the create RPC resolves; create intent persisted |
| Household title edit | Capitalized title is visible locally before the patch resolves; one `title` patch |
| Household category change | New category is visible locally before the patch resolves; `categoryId` patch plus `position` patch at the end of the target category |
| Category change into an empty category | `position` patch value is `0` |
| Title or category unchanged | No patch for that field |
| Blank title | No write; current list returned |
| Missing local item | No write; current list returned |
| Repeated edit to one field | Engine keeps only the latest value for that field; one operation per entity and field |
| Household reorder | Local order changes before position patches resolve; one position patch per item |
| Checked toggle | Local checked state flips before the patch resolves; one `checked` patch |
| Clear checked | Every checked item hides immediately and each delete intent is enqueued; unchecked items are untouched |
| Delete an item | Item hides immediately; deletes an unsent create with no RPC, or completes the submitted create before deleting |
| Failed RPC | Item stays visible as `failed`; the operation remains retryable and later clears to `synced` |
| Remote tombstone | Item is removed locally regardless of pending fields (engine behavior) |
| Verified context whose membership disappeared | Rejected as `unavailable-membership`; membership reconciled; no write |
| Mutation while the context is `unverified` | Allowed from the local store; no membership check and no live read |
| Household engine or account unavailable | Rejected as `needs-connection`; no partial local result |
| Personal create/edit/category/reorder/check/clear/delete | Stored locally only; no external identity, outbox operation, or RPC |

## Main path

```text
updateItem(id, changes):
  household?
    entity = findSyncEntity(scope, 'shopping_item', id)     // local snapshot
    if missing -> return current list
    ops = []
    if changes.title is defined:
      title = capitalize(trim(changes.title))
      if title != '' and title != entity.title -> ops += patch('title', title)
    if changes.categoryId is defined and != entity.categoryId:
      position = nextCategoryPosition(scope, changes.categoryId)
      ops += patch('categoryId', changes.categoryId)
      ops += patch('position', position)
    if ops is empty -> return current list
    await Promise.all(ops)                                   // IndexedDB only
    return getItems()
  personal:
    apply title and/or category change to the stored array
    category change moves the item to the end of the array
    return saved items

deleteItem(id):
  household -> engine.delete(scope, 'shopping_item', id); return getItems()
  personal  -> remove from the stored array; return saved items

nextCategoryPosition(scope, categoryId):
  entities = engine.read(scope, 'shopping_item')             // raw sync entities
  return max(position of entities in categoryId, default -1) + 1
```

`nextCategoryPosition` reads raw sync entities because the UI `ShoppingItem` model intentionally omits position; positions remain a synchronized field value in the engine.

## Side-effect order and invariants

1. A Household entity change and its outbox row commit in one `HouseholdSyncRepository` transaction; the returned view is read back from IndexedDB, never from Supabase.
2. `ToBuyService` performs no `auth.client` calls for shopping data; create, patch, delete, and delta pulls belong to `HouseholdSyncEngine`.
3. The outbox holds one operation per entity and field; repeated edits replace the latest value. Creates sort before patches, and patches before deletes.
4. `updateItem` computes the changed-field set and the target position from the same local snapshot, so unchanged fields never create outbox work and the position reflects the pre-move category state.
5. Position gaps created by deletes are allowed and are not repacked; the server only requires a non-negative position, and a reorder rewrites explicit positions.
6. `deleteItem` and `clearChecked` hide records immediately. Deleting an unsent create cancels it with no RPC; an already-submitted create completes before its delete (engine lifecycle).
7. The membership guard runs before reads and writes and reuses `reconcileRemovedMembership`. An `unverified` context bypasses membership verification but never bypasses authentication.
8. Personal records are never given an external ID, never enter the outbox, and never trigger Household processing.
9. No UI controls are added; the service is the adapter surface used by tests and future presentation callers.

## Internal seams

- `activeHousehold()` - context selection, unverified tolerance, and stale-membership reconciliation.
- `syncScope(householdId)` and `syncEngineOrThrow()` - scope/account and dependency guards.
- `findSyncEntity(householdId, localId)` - local existence and current-value lookup.
- `changedItemFields(entity, changes)` - title normalization and category diff in one place.
- `nextCategoryPosition(householdId, categoryId)` - raw sync-entity position lookup for the target category.
- `mapSyncItem(entity)` - field mapping and local identity to the UI model, including `syncStatus`.
- Per-method Household/Personal branch split - the only place feature behavior differs; ordering, retry, and reconciliation stay inside the engine.

## Test seam and matrix

**Seam:** the `ToBuyService` public methods with a real `HouseholdSyncEngine` over an isolated fake IndexedDB database and a deferred `HouseholdSyncRpcAdapter` whose create, patch, delete, and pull methods return controllable promises. This mirrors `todo.service.spec.ts` and proves the public contract without a live Supabase round trip; the engine spec continues to cover ordering and reconciliation mechanics, and the Supabase pgtap suite covers the protocol. Personal cases construct `new ToBuyService()` and reset the fixed to-buy store.

1. `addItem` returns the item from `getItems` with `pending` status while the create RPC is still pending; a create outbox entry exists; acknowledgment clears it to `synced`.
2. `updateItem` exposes a capitalized title locally before the patch RPC resolves and enqueues one `title` patch.
3. `updateItem` with an identical title and category sends no patch; a blank title sends no write.
4. A category change moves the item locally before the RPC resolves and enqueues `categoryId` plus a `position` at the end of the target category; an empty target uses `0`.
5. `reorderItems` produces the new local order before the position patches resolve.
6. `toggleChecked` flips the local checked state before the checked patch resolves.
7. `clearChecked` hides only the checked items immediately and enqueues a delete for each.
8. `deleteItem` hides the item immediately; deleting an unsent create sends no RPC; deleting a submitted create delivers create then delete.
9. A rejected patch simulates offline: the item stays visible with `failed` status and the operation retries to `synced`.
10. A verified context missing the membership rejects as `unavailable-membership`; an unverified context allows local reads and writes without a membership check.
11. Personal create, title edit, category change, reorder, checked toggle, clear, and delete stay in the to-buy store with no external ID, sync status, outbox entry, or RPC.
12. Service-level `syncStatus` is `pending` before acknowledgment and clears to `synced` when the deferred RPC resolves. Component-level unsynced indicators belong to the later "Show reliable unsynced state" ticket.

## Open decisions

None. The category change appends to the end of the target category, and the ticket scope is service methods plus tests with no UI changes.
