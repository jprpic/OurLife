# Create the local sync foundation - implementation design

## Context

Household reads currently query Supabase first, and Household todo and shopping writes still use direct table operations. The services also keep their own cache snapshots. This ticket makes IndexedDB the immediate source of Household reads and mutations, with one engine handling the shared synchronization rules.

The design follows `docs/features/mobile-first.md` and the existing [server protocol design](./add-household-sync-server-protocol-implementation-design.md).

## Module interface

`HouseholdSyncEngine` owns local Household snapshots, outbox operations, reconciliation, and per-stream cursors. Todo and step methods in `TodoService`, and shopping methods in `ToBuyService`, remain thin adapters.

- `read(household, entityType, parentLocalId?)` returns local entities without waiting for Supabase.
- `create(household, entityType, fields)` commits a local UUID entity and create intent.
- `patch(household, entityType, localId, field, value)` commits the latest field value and replaces that field's pending operation.
- `delete(household, entityType, localId)` hides the entity immediately and records or cancels intent as appropriate.
- `processHousehold(householdId)` attempts pending writes, then pulls and reconciles each entity stream independently.

Household reads return `source: 'local'`, distinct from the existing `cached` state, which means a stale snapshot was used after a failed live read. Entity IDs exposed to the UI remain local IDs. External IDs and server revisions live in sync metadata.

## Outcomes

| Situation | Result |
|---|---|
| Local create, field edit, or delete | IndexedDB transaction commits first; the updated local view is returned immediately |
| Repeated edit to a pending field | Its outbox value and version are replaced with the latest edit |
| Successful create | External ID and revision are stored; eligible field patches and deletes follow |
| Successful field patch | Acknowledges only the exact operation version sent; newer edits to that field remain pending |
| RPC failure | Intent remains persisted for retry; unrelated entities and streams may still proceed |
| Delete before create is submitted | Create and patches are canceled; no RPC is sent |
| Delete after create submission may have succeeded | Retry create with the same operation ID until its outcome is known, then delete |
| Remote field update | Apply fields without pending local edits; preserve locally pending fields |
| Remote tombstone | Remove the entity and its pending field operations, regardless of local edits |
| Delta cursor expired | Attempt pending writes, reconcile a full snapshot, then commit its high-water cursor |
| Local transaction failure | Reject the mutation; do not report an uncommitted local result |

## Main path

```text
Mutation adapter -> engine transaction:
  update local entity + outbox together
  return local result
  trigger background processing without awaiting it

Processor:
  select eligible operations in dependency order
  call sync_create_entity / sync_patch_entity / sync_delete_entity
  acknowledge only the operation version sent
  continue with unrelated work after a retryable failure
  pull delta for each stream
  if cursor_expired, reconcile full snapshot
  commit reconciled entities and cursor together
```

## Side-effect order and invariants

Use one IndexedDB database with entity, outbox, and cursor stores. A transaction includes both the local entity mutation and its outbox update; remote reconciliation and cursor advancement also commit together. This requires a transaction-capable IndexedDB repository, rather than separate `idb-keyval` writes.

Outbox identity is scoped by account, Household, entity type, local entity, and field. Each field operation carries a version so an acknowledgment cannot clear an edit made while the RPC was in flight. Create operations retain a stable operation ID for idempotent retries. Creates precede patches and deletes; a step create waits for its parent todo's external ID. Deleting a todo hides its steps locally and relies on the server's parent-delete cascade for remote step tombstones.

A cursor is scoped to account, Household, and entity type. Snapshot reconciliation preserves pending fields for entities still present remotely, preserves local creates without external IDs, and removes external identities absent from the snapshot. A remote tombstone always takes precedence over pending field edits.

On first use, import existing account-scoped Household cache snapshots into the new local store as confirmed records with unknown revisions and no cursor. Keep Personal records in their existing local-only stores.

## Internal seams

The IndexedDB repository owns atomic local transactions. The central engine owns operation eligibility, retry, acknowledgment, reconciliation, and cursor movement. A private RPC adapter maps engine operations to existing Supabase RPC payloads. Existing todo, step, and shopping services translate their domain fields; no new Angular-wide port or duplicate sync engine is needed.

## Test seam and matrix

Test through the central engine with fake IndexedDB and a fake RPC adapter. Retain focused service tests for local reads and adapter mapping. Cover:

- Create ordering and idempotent retry.
- Field coalescing and versioned independent acknowledgment.
- Delete cancellation and the uncertain-create lifecycle.
- Continuing unrelated work after an operation fails.
- Remote field merge and tombstone precedence.
- Per-Household and per-entity cursors, committed only after reconciliation.
- Expired-cursor snapshot fallback, including pending fields and absent records.
- Account and Household isolation.

## Open decisions

None. The storage transaction, legacy-cache import, and local read-result behavior are specified above.