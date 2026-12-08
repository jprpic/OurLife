# Complete stale-device reconciliation - implementation design

## Context

The local sync foundation, server protocol, both offline-first adapters, and cross-context synchronization are done. The engine already pushes a scope's outbox before pulling, and `HouseholdSyncEngine.processStream` already converts a `cursor_expired` delta into a `pullSnapshot` plus `reconcile(..., replaceSnapshot: true)`. `HouseholdSyncRepository.reconcile` already preserves creates without external identity, skips fields with a pending patch, removes confirmed entities absent from a full snapshot together with their outbox operations, and applies remote tombstones regardless of pending edits. The server treats tombstone expiry as `cursor_expired` and snapshot absence as authoritative.

Two things are missing. First, only one expired-cursor scenario is tested, so the full snapshot fallback and its invariants are unproven. Second, an unresolved submitted create whose row already appears in a full snapshot is imported as a second local entity; when the create receipt finally arrives, both entities carry the same external identity permanently.

This ticket closes that identity hazard and proves the six acceptance criteria through the central engine seam. It is the last ticket of the mobile-first plan, so the duplicate-identity merge is included here rather than deferred.

This design follows `docs/features/mobile-first.md` and builds on the [local sync foundation design](./create-local-sync-foundation-implementation-design.md) and the [cross-context synchronization design](./synchronize-all-household-contexts-implementation-design.md).

## Module interface

No caller-facing surface changes. `TodoService`, `ToBuyService`, `HouseholdContextService`, and the RPC adapter keep their contracts.

- `HouseholdSyncEngine.processHousehold(scope)` - unchanged; stale-cursor recovery stays internal to one scope attempt.
- `HouseholdSyncRpcAdapter.pullDelta` / `pullSnapshot` - unchanged.
- `HouseholdSyncRepository.acknowledgeCreate` - internal semantic change: inside its existing transaction it must guarantee that one external identity maps to at most one local entity in a scope and entity type.

Resolved rules:

- Absence from a full snapshot is authoritative only for entities that have an external identity. Unsent creates are never removed by absence.
- Pending field values survive snapshot reconciliation; confirmed values replace everything else for the same record.
- A create receipt merges any snapshot-imported duplicate into the acknowledged local entity and removes the duplicate; the surviving entity keeps its local identity.
- No periodic timer, listener, or new trigger is added.

## Outcomes

| Situation | Result |
|---|---|
| Delta pull returns `cursor_expired` for a stream | Same attempt already attempted scoped outbox delivery; then snapshot pull, full reconcile, and cursor commit with that reconciliation |
| Pending create without external identity | Retained by snapshot reconcile; never removed by absence; remains `pending` in reads |
| Pending field patch exists locally | Snapshot values apply only to fields without a pending patch; the pending value stays visible |
| Confirmed record still present remotely | Confirmed fields, `serverRevision`, and parent linkage are replaced by snapshot values |
| Confirmed record absent from snapshot | Removed locally with its outbox operations (absence is authoritative) |
| Remote tombstone in a valid delta | Entity removed with its pending field operations (existing behavior, retained) |
| Snapshot reconcile fails or is invalid | Cursor unchanged, pending intent untouched, other streams of the same Household still complete |
| Submitted create unresolved while the snapshot already contains its row | The snapshot row is imported provisionally; when the receipt arrives it is merged into the acknowledged entity and removed |
| Snapshot-imported duplicate carries pending patches | Patches move to the surviving entity; when both edit one field, the later edit wins |
| Snapshot-imported duplicate was locally deleted | Deletion intent survives: the surviving entity is hidden and its delete is queued |
| Reconciliation of the same snapshot runs again | Local view is unchanged (idempotent) |
| Reconciliation runs for a scope | No entity, outbox operation, or cursor of another account, Household, or entity type is read or written for mutation |

## Main path

```text
processHousehold(scope):
  processOutbox(scope)                        // every pending operation attempted first
  for each entityType in (todo, todo_step, shopping_item):
    processStream(scope, entityType):
      cursor = stored cursor
      delta = pullDelta(cursor)
      if delta.status == cursor_expired:
        snapshot = pullSnapshot()
        reconcile(snapshot, replaceSnapshot = true, cursor = snapshot.highWater)
      else:
        reject a delta older than the stored cursor
        reconcile(delta, replaceSnapshot = false, cursor = delta.highWater)

reconcile(snapshot):
  one transaction over entity, outbox, and cursor stores:
    if replacing the snapshot:
      for each confirmed entity of this scope+type whose externalId is absent from live snapshot rows:
        delete the entity and all of its outbox operations
    for each snapshot row:
      existing = local entity with that externalId
      if row is a tombstone:
        delete existing and all of its outbox operations; continue
      pendingPatchFields = outbox patch fields for the matched local entity
      copy row fields whose name is not in pendingPatchFields
      replace serverRevision; resolve parent linkage; keep deletedLocally
    commit cursor = high-water revision

acknowledgeCreate(receipt):
  one transaction:
    adopt externalId and max(serverRevision) on the acknowledged local entity
    for each other local entity in scope+type with that externalId:
      copy its fields where the acknowledged entity has no pending patch
      re-key its pending patches onto the acknowledged entity, keeping the later edit per field
      if it has a pending delete: hide the acknowledged entity and queue its delete
      delete the duplicate entity and any remaining operations
```

## Side-effect order and invariants

1. Outbox delivery for the scope is attempted before any delta or snapshot pull, one operation at a time, with per-operation failure containment. Reconciliation never removes pending create or patch intent except through record-level deletion (tombstone or snapshot absence).
2. A full snapshot reconcile is a single IndexedDB transaction over entity, outbox, and cursor stores. The cursor advances only with a successful reconcile and never with a partial one.
3. Absence removal applies only to entities with an external identity, only within the reconciled account+Household and entity type. Unsent creates and other scopes or streams are never touched.
4. Remote field application is field-scoped: pending fields keep local values; all other fields take confirmed remote values. Record-level deletion wins over pending field edits.
5. After a create receipt is acknowledged, an external identity appears at most once locally. The merge happens in the receipt's transaction, so no visible state ever holds two acknowledged items for one identity.
6. The surviving entity of a duplicate merge keeps the local identity that the user has been interacting with; confirmed remote fields fill only fields with no pending local patch.
7. Re-running the same snapshot reconcile is idempotent.
8. Legacy-imported entities behave as confirmed records: they are matched by external identity, updated by the snapshot, and removed by absence.

## Internal seams

- `HouseholdSyncEngine.processStream` - owns the expired-cursor to snapshot decision (existing; no behavior change beyond what tests prove).
- `HouseholdSyncEngine.runHousehold` - owns push-before-pull ordering (existing).
- `HouseholdSyncRepository.reconcile` - owns full-versus-delta reconciliation, pending-field preservation, absence removal, tombstone precedence, and cursor commit (existing; no new public method).
- `HouseholdSyncRepository.acknowledgeCreate` - extended with a private identity-merge step executed inside the same transaction. Field copy, patch re-keying, latest-edit selection, and delete-intent transfer stay private to the repository.
- `HouseholdSyncRepository.read` - unchanged; it continues to derive `pendingFields` and `syncStatus` at read time.

No new DI tokens, ports, services, or components.

## Test seam and matrix

**Seam:** `HouseholdSyncEngine` with an isolated `HouseholdSyncRepository` (unique `fake-indexeddb` database name per test) and a fake `HouseholdSyncRpcAdapter`, following the existing spec helpers. Use `mock.invocationCallOrder` for ordering assertions, as the cross-scope push-before-pull test already does. Do not assert on IndexedDB key layout or private transaction shape.

1. Expired `todo` cursor after a failed create and a failed patch: both RPCs are invoked before `pullSnapshot`, and the snapshot still reconciles.
2. An unsent create without external identity survives an empty snapshot, is still readable as `pending`, and acknowledges normally afterwards.
3. A confirmed record with a pending title and a snapshot carrying another note and revision: the local title is kept, the remote note is applied, and the revision is replaced (extends the existing expired-cursor test).
4. A confirmed record absent from the snapshot with a failed patch: the entity and its outbox operation are removed, and a later processing attempt sends no patch for it.
5. A delta tombstone with a pending patch still removes the entity (existing record-level deletion witness retained).
6. The snapshot commits its high-water cursor: the next delta is requested from that revision; a failing `pullSnapshot` leaves the cursor unchanged while sibling streams advance to their own high-water revisions.
7. An unresolved submitted create, a snapshot already containing that row, and a later receipt: exactly one entity remains, its pending field is preserved, the remote non-pending field is applied, and the duplicate is gone.
8. A snapshot-imported duplicate carrying a pending patch: the edit moves onto the acknowledged entity, and the later edit wins when both edit one field.
9. A snapshot-imported duplicate carrying a pending delete: the survivor is hidden and a delete is sent after acknowledgment.
10. Snapshot absence and duplicate merging never touch another account or Household scope.
11. Re-running the same snapshot reconcile twice leaves the local view unchanged.

No service, component, or pgTAP test changes: server-side cursor expiry, snapshot contents, and tombstone pruning belong to the completed server protocol ticket.

## Open decisions

None. The duplicate-identity merge is included in this ticket because it is the final ticket of the mobile-first plan and no separate ticket will carry it.
