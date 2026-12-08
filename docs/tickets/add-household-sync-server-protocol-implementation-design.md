# Add Household sync server protocol - implementation design

## Context

The current Household tables have member RLS and direct client DML, but no external revision stream, tombstones, or cursor protocol. The mobile-first spec requires one server-owned mutation protocol for todos, todo steps, and shopping items so that a future local sync engine can safely retry writes, pull deltas, and recover with snapshots.

The selected rollout is RPC-only enforcement in this ticket; the current direct-write client will be unable to mutate Household data until the dependent client migration.

## Module interface

Expose a compact SQL RPC module, called by the future sync adapter:

- `sync_create_entity(household_id, entity_type, operation_id, fields)` returns the canonical entity envelope with server-assigned external UUID and revision.
- `sync_patch_entity(household_id, entity_type, entity_id, field_name, field_value)` returns the updated envelope and revision. One allowed field per call, matching independently acknowledged field operations.
- `sync_delete_entity(household_id, entity_type, entity_id)` returns a tombstone envelope; repeated delete is an idempotent `already_deleted` outcome.
- `sync_pull_delta(household_id, entity_type, after_revision)` returns either ordered changed current rows/tombstones plus `high_water_revision`, or `cursor_expired` with no partial result.
- `sync_pull_snapshot(household_id, entity_type)` returns all non-deleted rows for that stream plus an exact `high_water_revision`; snapshot absence means deletion.

`entity_type` is restricted to `todo`, `todo_step`, or `shopping_item`. Create fields are limited by type; todo steps must reference an active todo in the same Household. Patch allowlists exclude identity, parent, Household, and creation fields. Membership is checked inside every `SECURITY DEFINER` RPC before entity lookup; RPCs are unavailable to anonymous and unrelated accounts. Revoke authenticated direct `INSERT`/`UPDATE`/`DELETE` on the three entity tables while retaining member-RLS `SELECT`.

## Outcomes

| Situation | Result |
|---|---|
| Authenticated Household member sends valid create | Insert once; return assigned external UUID and server revision |
| Same create operation is retried with same payload | Return the original created identity/state; do not duplicate |
| Operation ID is reused with changed payload, field is invalid, parent is missing, or entity is absent/deleted | Explicit rejection / not-found outcome; no mutation |
| Member patches a live entity | Only that field changes; server revision advances |
| Member deletes a live entity | Set `deleted_at`; return tombstone and revision. Todo deletion also tombstones its live steps |
| Member deletes an already-deleted entity | `already_deleted`; do not allocate another revision |
| Cursor is valid | Return current entity states changed after it (including tombstones) and a safe high-water cursor |
| Cursor predates purged tombstone history | Return `cursor_expired`; caller must request a snapshot |
| Member requests snapshot | Return active server state and the matching high-water revision; no tombstones needed because absence is authoritative |
| Unauthenticated/non-member/cross-Household request | Reject without exposing whether the target entity exists |
| Maintenance retention elapsed | Purge eligible tombstones and advance the stream's minimum-valid cursor watermark |

## Main path

1. A create validates auth, Household membership, entity type/field shape, and (for steps) the live same-Household parent. Within one transaction, check the create operation receipt, serialize the target Household/entity stream, allocate a revision, insert with server identity, and save the idempotency receipt.
2. A patch validates exactly one allowlisted field, checks membership before entity lookup, locks the live entity, allocates the next stream revision, updates only that field and the row's `server_revision`, then returns the envelope.
3. A delete follows the same checks and stream ordering, setting server-time `deleted_at` and a new revision. Todo deletion tombstones its live steps in the same transaction, each in the todo-step revision stream.
4. Delta/snapshot reads serialize against mutations for their stream while capturing rows and the high-water revision. Delta returns latest row state per changed external ID; it does not retain intermediate field history. Expired history produces `cursor_expired`, never a partial success.
5. A privileged scheduled maintenance routine purges tombstones only after a configurable retention interval and updates the minimum-valid cursor watermark before removing history. Snapshot remains the recovery path for cursors below that watermark.

## Side-effect order and invariants

- Each `(Household, entity_type)` has a transactional revision counter and retention watermark. A stream lock is held through mutation commit and delta/snapshot capture, so revisions reflect commit order and a returned cursor cannot skip an in-flight write.
- Each current entity row stores its latest `server_revision` and nullable `deleted_at`; delta returns rows whose latest revision exceeds the cursor. Every entity type has an independent revision stream.
- Create operation receipts make uncertain create retries idempotent; same operation ID with a changed payload fails. Patches are safe to retry as field replacement; delete is idempotent.
- Tombstoning is logical deletion. Todo-step tombstones are generated on parent deletion despite the existing FK cascade; physical cleanup happens only after retention. Personal data is never represented in these tables.
- RPC-only table permissions prevent bypassing revision/tombstone logic. Existing direct-write callers are intentionally incompatible until the follow-on client migration.
- Shared mutation RPCs grant equal capabilities to every current Household member; the existing RLS read isolation remains in force.

## Internal seams

Keep a small public RPC interface. Use private SQL helpers for entity/field validation, member authorization, stream revision allocation, canonical envelope construction, and tombstone pruning. Use static per-entity SQL branches rather than dynamic identifiers. No new Angular DI port is needed: the client RPC adapter belongs to the later sync-foundation ticket.

## Test seam and matrix

Use the existing Supabase pgTAP integration suite as the highest seam (`supabase test db`), adding focused tests alongside current Household/RLS tests:

- All three entity create/patch/delete paths; field allowlists and unchanged unrequested fields.
- Create retry returns the same external identity; changed-payload operation reuse is rejected.
- Both members have equal mutation rights; outsider, anonymous, cross-Household, and direct table writes are denied.
- Step parent scope validation; todo deletion emits step tombstones; repeated delete is stable.
- Independent Household/entity-type cursors; monotonically ordered revisions; delta includes tombstones and returns a safe high-water mark.
- Snapshot contains only confirmed live rows and has a cursor consistent with its contents.
- Expired cursor triggers snapshot fallback; retention cleanup advances the stale-cursor watermark and is not callable by clients.
- Concurrent stream writes cannot make a returned cursor skip a committed mutation.

## Open decisions

None. The RPC-only rollout and its temporary incompatibility with the current direct-write client are confirmed.
