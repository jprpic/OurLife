# Make Household todo items and steps offline-first - implementation design

## Context

Household todo and todo-step reads already resolve from IndexedDB through `HouseholdSyncEngine`, and the server RPC protocol, the engine, and the thin todo/step adapter wiring landed with the earlier tickets. This ticket completes the adapter contract so every Household todo and step mutation (create, title/description edit, completion, favorite, delete, and step position change) commits locally and returns before Supabase, while Personal todos and steps stay in IndexedDB with no external identity or outbox.

"Reorder" in this ticket means todo-step `position` changes. Todo items are not user-reordered; active todo ordering is computed from favorite and creation time.

The design follows `docs/features/mobile-first.md` and builds on the [local sync foundation design](./create-local-sync-foundation-implementation-design.md) and the [restored context design](./restore-cached-household-context-implementation-design.md).

## Module interface

`TodoService` keeps its existing surface. The active context selects the implementation path; no new public API is added.

Reads:

- `getTodos(): Promise<TodoReadResult>` — Household: `engine.read(scope, 'todo')`, sorted newest-created first. Personal: raw list from `TODO_STORE`.
- `getTodoSteps(todoId): Promise<TodoStepReadResult>` — Household: `engine.read(scope, 'todo_step', todoId)`, sorted by `position`. Personal: filtered raw step records.

Writes, Household path delegating to one engine call, Personal path writing `TODO_STORE`:

- `addTodo(title)` → `engine.create(scope, 'todo', { title, note, createdAt, completedAt, favorite })`.
- `updateTodo(todo)` → `engine.patch` for each editable field that changed from the local snapshot (`title`, `note`, `completedAt`, `favorite`).
- `toggleTodo(id)` → `engine.patch` the latest `completedAt`, plus `favorite` when the done-window rule clears it.
- `toggleTodoFavorite(id)` → `engine.patch('favorite', !current)`.
- `deleteTodo(id)` → `engine.delete(scope, 'todo', id)`.
- `addTodoStep(todoId, title)` → `engine.create(scope, 'todo_step', { title, completed, position }, todoId)`.
- `updateTodoStepTitle(id, title)`, `toggleTodoStep(id)`, `reorderTodoSteps(todoId, ids)`, `deleteTodoStep(id)` → `engine.patch` on `title` / `completed` / `position` and `engine.delete(scope, 'todo_step', id)`.

Ordering and error rules:

- A mutation resolves after its IndexedDB transaction commits and the resulting local read returns. Supabase delivery is scheduled, never awaited.
- `TodoWriteError('needs-connection')` when a Household scope exists but no engine or signed-in account is available.
- `TodoWriteError('unavailable-membership')` when the context is verified and the active Household is no longer a membership; the service reconciles the removed membership instead of writing.
- A step can only be created or changed for a todo present in the local snapshot; a missing parent returns `null` or the current state with no write.

**Resolved field-diff rule:** `updateTodo` compares each editable field against the current local entity and patches only the fields that differ. This keeps the pending-field set and outbox work proportional to the actual edit, while still relying on the engine's latest-value replacement for repeated edits.

## Outcomes

| Situation | Result |
|---|---|
| Household create/edit/delete/position mutation | Local entity and outbox commit atomically; updated local view returned before the RPC resolves |
| Repeated edit to one field | Latest value replaces the pending field value; one operation per entity and field |
| `updateTodo` where only some editable fields differ | Only the changed fields are patched; unchanged fields stay out of the outbox |
| Mutation on a verified context whose membership disappeared | Rejected as `unavailable-membership`; membership reconciled; no local write |
| Mutation while context is `unverified` (restored Household) | Allowed from the local store; no membership check and no live read |
| Household engine or account unavailable | Rejected as `needs-connection`; no partial local result |
| Create followed immediately by edit or delete | Engine orders create before patch and delete; create is submitted before dependent operations |
| Delete of an unsent create | Create and its operations are canceled locally; no RPC is sent |
| Delete of a submitted create | Create lifecycle completes, then delete is sent once the external ID is known |
| Local delete of a todo | Todo hides immediately and its local steps are removed; remote cascade tombstones the steps |
| Remote tombstone for a todo or step | Entity is removed locally regardless of pending fields |
| Personal todo or step mutation | Written to `TODO_STORE` only; no external identity, outbox, or RPC |

## Main path

```text
Household path (per public mutation):
  guard activeHousehold()          // unverified tolerated; verified checks membership
  scope = syncScope(householdId)   // accountId + householdId
  engine.create|patch|delete(...)  // awaits IndexedDB entity and outbox commit only
  engine schedules processHousehold() fire-and-forget
  return map(engine.read(...))     // local, already reflects the mutation

updateTodo (Household):
  current = findSyncEntity(scope, 'todo', todo.id)
  for field in (title, note, completedAt, favorite):
    if normalize(current[field]) != normalize(todo[field]): engine.patch(scope, 'todo', id, field, value)

Personal path:
  mutate TODO_STORE via idb-keyval  // todos list or todo-step:<id> record
  return local result
```

## Side-effect order and invariants

1. A Household entity mutation and its outbox row are written in one `HouseholdSyncRepository` transaction; the returned view is read back from IndexedDB, never from Supabase.
2. Supabase create, patch, delete, and delta pulls are owned solely by `HouseholdSyncEngine`; `TodoService` performs no `auth.client` calls for todo or step data.
3. The outbox holds one operation per entity and field; repeated edits replace the latest value. Creates sort before patches, and patches before deletes. Patches and deletes without an external ID are skipped until create acknowledgment.
4. A step create carries its parent's local and external identity and is only sent after the parent todo has an external ID. Personal steps have no parent external identity.
5. `deleteTodo` hides the todo and removes local child steps; remote step removal relies on the server's parent-delete cascade appearing in the step stream.
6. Remote reconciliation preserves pending local fields and lets remote tombstones win over pending field edits. This is engine behavior and is not re-implemented in the service.
7. The membership guard runs before both reads and writes in Household scope and reuses `reconcileRemovedMembership`. An `unverified` context bypasses verification but never bypasses authentication.
8. Personal records are never given an external ID, never enter the outbox, and never trigger `processHousehold`.
9. `updateTodo` computes the changed-field set from the local entity before patching, so an unchanged field never creates or refreshes outbox work.

## Internal seams

- `activeHousehold()` — context selection, unverified tolerance, and stale-membership reconciliation.
- `syncScope(householdId)` and `syncEngineOrThrow()` — scope/account and dependency guards.
- `findSyncEntity(householdId, type, localId)` — local existence and current-value lookup for toggles and change detection.
- `changedTodoFields(current, todo)` — the resolved diff used by `updateTodo`; keeps field-normalization rules (`note`, `completedAt`, `favorite`, `title`) in one place.
- `mapSyncTodo` / `mapSyncTodoStep` — field mapping (`note`↔`description`, `completedAt`↔`completed`) and local identity to the UI model.
- Per-method Household/Personal branch split — the only place feature behavior differs; ordering, retry, and reconciliation stay inside the engine.
- Position recomputation for step reorder and post-delete repacking.

## Test seam and matrix

**Seam:** the `TodoService` public methods with a real `HouseholdSyncEngine` over isolated fake IndexedDB and a fake `HouseholdSyncRpcAdapter` whose create, patch, delete, and pull methods return deferred or controllable promises. This proves the public contract quickly without a live Supabase round trip; the engine's own spec continues to cover ordering and reconciliation mechanics, and the Supabase pgtap suite covers the protocol. Personal cases construct `new TodoService(store)` without a context or engine.

1. `addTodo` returns the item from `getTodos` while the create RPC is still pending; a create outbox entry exists.
2. `updateTodo` changes each edited field locally and returns before the patch RPCs resolve.
3. `updateTodo` patches only the fields that changed; unchanged fields produce no patch.
4. `toggleTodo` completes and reopens locally; favorite is preserved or cleared per the done-window rule.
5. `toggleTodoFavorite` flips locally before the RPC resolves.
6. `deleteTodo` hides the todo and its local steps immediately; a later remote step tombstone yields the same absence.
7. `addTodoStep` shows the step immediately, records the parent, and its create is held until the parent external ID is acknowledged.
8. `updateTodoStepTitle`, `toggleTodoStep`, and `reorderTodoSteps` update locally and enqueue field patches.
9. `deleteTodoStep` removes the step and repacks the remaining positions locally.
10. Create-then-edit and create-then-delete produce create-before-patch/delete delivery; deleting an unsent create sends no RPC.
11. A rejected RPC simulates offline: the local mutation stays visible and `syncStatus` reports `failed` while the operation remains retryable.
12. Personal create/edit/complete/reorder/delete stay in `TODO_STORE` with no external ID or outbox and no RPC.
13. A verified context missing the membership rejects as `unavailable-membership`; an unverified context allows local reads and writes without a membership check.
14. Service-level `syncStatus` is `pending` before acknowledgment and clears to `synced` when the deferred RPC resolves. No component or unsynced-indicator tests are added here; those belong to the later "Show reliable unsynced state" ticket.

## Open decisions

None. The three former open questions are resolved:

- `updateTodo` patches only the fields that changed against the local snapshot.
- The service tests use a real engine with a deferred fake RPC adapter for immediacy and offline coverage without a live round trip.
- Service-level tests assert `pending`, `failed`, and `synced` sync status; component-level unsynced indicators are deferred to the dedicated ticket.
