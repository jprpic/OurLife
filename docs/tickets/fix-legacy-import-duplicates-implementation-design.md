# Fix legacy import duplicates - implementation design

## Context

`HouseholdSyncEngine.ensureLegacyImport` imports the pre-feature account-scoped Household cache (`household:<account>:<household>:todos`, `household-shopping:<account>:<household>:shopping-items`, and the per-todo step snapshots) into the sync entity store on the first read of each entity type. That import runs lazily from `read`, `create`, `patch`, and `delete`, while the first delta pull runs from `processHousehold` after membership verification.

Both paths insert rows for the same server identity:

- A pull reaching a stream first makes `reconcile` create a local entity with a fresh `localId` and the server `externalId`.
- The later import then writes the legacy entity, whose `localId` is the old server UUID and whose `externalId` is that same UUID (see `legacyEntity`).

The result is two visible rows for one identity. Worse, `reconcile` resolves an existing entity with `find(entity => entity.externalId === remote.entityId)`, so which row is updated or deleted becomes dependent on store iteration order; deleting one duplicate can leave the other as a local ghost and can send a delete for a shared identity.

A second, narrower defect sits in the same seam. Legacy snapshots were written only after a successful live read, so every legacy row was server-confirmed *at snapshot time*. Deletes before this feature were physical, so a row that another device hard-deleted after the snapshot has no tombstone and will never appear in a delta pull; once imported it stays forever. A full snapshot pull is the only thing that removes it.

Only the todo and shopping-item legacy snapshots participate; Personal records stay in their local-only stores and are untouched.

## Module interface

No public method changes. `HouseholdSyncEngine.read/create/patch/delete/processHousehold` keep their signatures.

`HouseholdSyncRepository` keeps its existing methods and gains two narrow behaviours:

- `importLegacy(scope, entityType, entities)` becomes a guarded import executed in its existing single transaction:
  - if the stream's cursor is already greater than zero, or the legacy-import flag is set, write nothing and keep the flag set;
  - otherwise write only the legacy entities whose key is absent and whose `externalId` is absent from the already-present entities of the same account, Household, and entity type;
  - when at least one entity is written, also mark the stream as requiring one snapshot reconcile.
- a new internal marker, `snapshotRequired(scope, entityType): Promise<boolean>` with `clearSnapshotRequired(scope, entityType)`, stored beside the cursor records under its own key (the `importKey` pattern already used for the import flag).

Error and ordering rules:

- `importLegacy` never deletes or rewrites an existing entity; confirmed state always wins over imported state.
- The snapshot requirement is only ever set by the import and only ever cleared after a successful snapshot reconcile.

## Outcomes

| Situation | Result |
|---|---|
| Fresh store, no pull yet, legacy snapshot present | All legacy rows are imported as confirmed records with unknown revisions |
| Pull completed (`cursor > 0`) before the first read of that entity type | Nothing is imported; the flag is set; server state stays authoritative |
| A pull commits a row with external id X while the import is writing | The legacy row with X is dropped; the remaining legacy rows still import |
| Legacy row key already exists in the store | The existing entity is kept and the legacy row is dropped |
| Legacy row absent from a later server snapshot (hard-deleted before the feature) | Removed by the import-triggered snapshot reconcile |
| Import runs again for the same scope and type | No-op |
| Import for one account, Household, or entity type | Other scopes and types are untouched |
| Todo import | Steps are imported through their own guarded import; a dropped todo does not strand its steps |

## Main path

```text
ensureLegacyImport(scope, type):
  if imported(scope, type): return
  legacyRows = read pre-feature snapshot for scope and type
  importLegacy(scope, type, legacyRows):
      one transaction:
        if imported(scope, type): commit; return
        if cursor(scope, type) > 0:              # a completed pull supersedes every legacy row
            mark imported; commit; return
        existing = entities of scope and type
        keep = legacyRows where key absent and externalId absent from existing
        write keep
        mark imported
        if keep is not empty: mark snapshot-required
        commit

processStream(scope, type):
  if snapshotRequired(scope, type):
      snapshot = pullSnapshot(scope, type)
      reconcile(snapshot, replaceSnapshot = true)
      clearSnapshotRequired(scope, type)
      return
  ... existing delta path
```

## Side-effect order and invariants

1. The import decision and the writes happen in one IndexedDB transaction, so a concurrent reconcile cannot produce a half-imported state.
2. A confirmed entity is never replaced by an imported one. Import is additive only, filtered by key and by external identity.
3. The snapshot requirement is persisted before the transaction commits and cleared only after `reconcile(replaceSnapshot = true)` succeeds, so a failed snapshot is retried on the next processing attempt.
4. Cursor advancement keeps its existing rule: only with a completed reconcile.
5. Nothing runs on a timer; the import still happens on first read of the type, and the corrective snapshot happens on the next `processHousehold` (startup verification, manual refresh, or the next local mutation).
6. Imported entities keep their existing shape (`externalId` set, `serverRevision: null`), so the existing stale-device and duplicate-merge behaviour continues to apply.

## Internal seams

- `HouseholdSyncRepository.importLegacy` - owns the cursor check, the identity filter, and the snapshot-required marker inside its single transaction.
- `HouseholdSyncRepository.getCursor` - unchanged; the cursor read happens inside the import transaction, not through a second transaction.
- `HouseholdSyncEngine.ensureLegacyImport` - unchanged public behaviour; it still guards repeat calls through the import flag.
- `HouseholdSyncEngine.processStream` - owns the existing snapshot-versus-delta decision and now also honours the persisted snapshot requirement.

No new services, DI tokens, or components.

## Test seam and matrix

**Seam:** `HouseholdSyncEngine` with an isolated `HouseholdSyncRepository` (`fake-indexeddb`, unique database name) and a fake `HouseholdSyncRpcAdapter`, reusing the existing `createRpc`, `seedConfirmed`, and legacy-store helpers.

1. Legacy rows imported on a fresh store are readable once and marked confirmed.
2. A confirmed row seeded for external id X with `cursor > 0` suppresses the import for the rest of that stream; the read returns exactly one row.
3. A pull-created row with external id X already present while the legacy snapshot holds X and Y: the import keeps X's existing entity and still imports Y; a read returns two rows, not three.
4. After an import that wrote rows, the next `processHousehold` calls `pullSnapshot` for that stream instead of `pullDelta`, and a legacy row absent from the snapshot is removed together with its outbox operations.
5. A failing `pullSnapshot` leaves the snapshot requirement set, and the following attempt retries the snapshot rather than falling back to a delta.
6. Import for account or Household B, or for another entity type, never changes the scope under test.
7. The todo-step import drops a step whose identity already exists and keeps its sibling.

No component or service tests change; the import is engine-internal.
