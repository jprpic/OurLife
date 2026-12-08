# Make tombstone pruning safe - implementation design

## Context

Tombstones (`deleted_at` plus a new `server_revision`) are how an offline device learns that a row disappeared while it was away. They can only be removed once it is safe for every device to stop seeing them, which is what `sync_streams.minimum_valid_revision` expresses: a delta pull whose cursor is below that value returns `cursor_expired`, and the client falls back to a full snapshot.

`public.sync_prune_tombstones(p_entity_type, p_retention)` exists and is restricted to `service_role`, but it is never called, and its current body has three defects that would corrupt convergence the moment it is used:

1. **No advisory lock.** Every mutating and pulling RPC takes `pg_advisory_xact_lock(hashtextextended(household || ':' || entity_type, 0))`. Pruning takes nothing, so it can commit between a device's delta read and that device's cursor write. The device would then advance past a deletion it never received and would never be told to snapshot, because its cursor is now at or above the new minimum.
2. **Cascaded step tombstones are not invalidated.** Deleting a `todos` row cascades its `todo_steps` rows through `todo_steps_todo_household_fk ... on delete cascade`, removing step tombstones without touching the `todo_step` stream. A stale device receives an empty delta for steps, advances its cursor, and keeps those steps locally as permanent orphans.
3. **Over-broad invalidation.** Setting `minimum_valid_revision = high_water_revision` for the whole entity type forces a snapshot for every Household, including ones with nothing pruned.

Leaving pruning disabled is not a correctness bug: `sync_pull_delta` only returns rows above the cursor, so old tombstones cost storage, not network. The problem is that enabling it today is unsafe.

Decision: make the function lock-safe and household-scoped, and keep execution opt-in. No cron job is added to a migration - the local and test databases must not depend on `pg_cron` being available, and scheduling a background deletion job is an operator decision, not a schema invariant.

## Module interface

`public.sync_prune_tombstones(p_entity_type text, p_retention interval) returns bigint` keeps its signature, its `service_role`-only grant, and its validation (known entity type, non-negative retention).

Behaviour changes:

- The function resolves the affected Households first (Households with at least one tombstone older than `p_retention` for that entity type).
- For each affected Household it takes the same advisory lock used by the RPCs, deletes that Household's expired tombstones, and records the purged count.
- It advances `minimum_valid_revision` to `high_water_revision` only for the affected Households: the pruned stream, plus `todo_step` for the same Households when `p_entity_type = 'todo'` because those step rows cascade.
- Unaffected Households keep both their rows and their cursor validity.
- `high_water_revision` and revision numbering never change.

Operational surface: a short `docs/operations/tombstone-pruning.md` page that documents the retention expectation and shows the opt-in `pg_cron` snippet, including that pruning must run for each entity type and that `todo_step` tombstones deleted individually need their own run.

## Outcomes

| Situation | Result |
|---|---|
| Nothing older than retention | Returns `0`; no stream changes |
| Todo tombstones pruned | Rows deleted; the `todo` and `todo_step` streams advance `minimum_valid_revision` to their own high water for affected Households only |
| Step tombstones pruned | The `todo_step` stream advances for affected Households only |
| Shopping tombstones pruned | The `shopping_item` stream advances for affected Households only |
| Stale device (cursor below the new minimum) pulls next | `cursor_expired`; it pushes pending intent, then a full snapshot removes the absent identities |
| Current device (cursor at or above the new minimum) pulls next | Normal `ok` delta; no snapshot, no visible change |
| Prune runs while a pull is in flight for the same Household and type | Serialized by the advisory lock; the pull either sees pre-prune state and the prune commits after, or the reverse; no cursor can pass a pruned deletion unseen |
| Prune runs twice | Second run returns `0`; streams unchanged |
| Non-`service_role` caller | Permission denied |
| Unknown entity type or negative retention | Rejected before any lock or delete |

## Main path

```text
sync_prune_tombstones(entity_type, retention):
  validate entity_type, retention

  households = distinct household_id with deleted_at is not null and deleted_at < now() - retention
  purged = 0

  for each household in households:
      advisory_lock(household + ':' + entity_type)
      delete expired tombstones of entity_type for household
      purged += row_count
      advance_minimum_valid(entity_type, household)        # = that stream's high water
      if entity_type = 'todo':
          advisory_lock(household + ':' + 'todo_step')
          # the cascade removed step tombstones with the todo tombstones
          advance_minimum_valid('todo_step', household)

  return purged
```

## Side-effect order and invariants

1. `minimum_valid_revision` is advanced only to the stream's current `high_water_revision`; it is never advanced above it and never changes `high_water_revision`.
2. A Household's rows are deleted only while its advisory lock is held, and the lock key matches the RPC key exactly.
3. Advancing the step stream is unconditional when pruning todos for a Household that had purged todos, because the cascade may have removed step tombstones even if no step tombstone was individually expired.
4. Unaffected Households are never invalidated; a current cursor stays valid.
5. The function is idempotent and safe to retry after a failure; each Household is an independent unit of work inside one transaction.
6. Purging only removes rows already hidden from every client by `deleted_at`; no live row is ever removed.
7. Client behaviour is unchanged: `cursor_expired` already routes to snapshot reconcile with pending-intent preservation and absence removal.

## Internal seams

- `public.sync_prune_tombstones` - owns per-Household locking, deletion, and invalidation.
- `public.sync_next_revision` and the RPC lock keys - unchanged; pruning reuses the same key expression.
- The client stale-device path (`processStream` → `pullSnapshot` → `reconcile(replaceSnapshot = true)`) - unchanged and already tested.
- `docs/operations/tombstone-pruning.md` - the only new file; documents retention and the opt-in schedule.

## Test seam and matrix

**Seam:** pgTAP in a new `supabase/tests/household_sync_pruning.test.sql`. Seed two Households with members, create and delete rows through the RPCs, then backdate `deleted_at` with `update` (the test runs with owner privileges) and call `sync_prune_tombstones` as `service_role`.

1. Pruning with no expired tombstone returns `0` and leaves both streams unchanged.
2. Pruning shopping items deletes only expired shopping rows and advances only that Household's `shopping_item` minimum.
3. Pruning todos removes the expired todo row and its cascaded step rows, and advances both the `todo` and `todo_step` minima for that Household.
4. A second Household with no expired tombstones keeps its `minimum_valid_revision` after either prune.
5. After pruning, `sync_pull_delta` with an old cursor returns `cursor_expired`; with the current high-water cursor it returns `ok` with no rows.
6. Pruning is idempotent: the second call returns `0`, and a subsequent pull with the current cursor still returns `ok`.
7. Calling the function as `authenticated` raises a permission error; an unknown entity type and a negative retention are rejected.

No client test changes.
