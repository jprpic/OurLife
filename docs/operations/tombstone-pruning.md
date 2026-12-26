# Household sync maintenance

Household sync has two server-side retention concerns: tombstones and
create-operation receipts. Both are `service_role`-only, both are idempotent,
and both are opt-in to schedule. This page documents the retention rules and the
opt-in schedule for each.

## Tombstone pruning

Household sync keeps a tombstone (`deleted_at` plus a `server_revision`) for every
deleted row so an offline device can learn what changed while it was away.
Tombstones are only safe to remove once no device is expected to still be
catching up from before the deletion.

Each Household and entity type has a stream row in `public.sync_streams`:

- `high_water_revision` is the last revision issued for that stream.
- `minimum_valid_revision` is the oldest cursor a delta pull may still use.

Pruning advances `minimum_valid_revision` to `high_water_revision` for the
Households and streams it affects. A device whose cursor is below the new
minimum receives `cursor_expired` on its next delta pull and falls back to a
full snapshot. A device at or above it keeps receiving normal deltas. Revision
numbering and `high_water_revision` never change during pruning.

### Retention

Retention must be longer than the longest period a device is expected to stay
offline. Devices offline longer than the retention window are still correct;
they just take the full-snapshot path instead of a delta.

A conservative starting point is 30 days. The value is an operator decision, not
a schema setting.

### Running tombstone pruning

Tombstone pruning is a `service_role`-only function and is idempotent. Run it
once per entity type:

```sql
select public.sync_prune_tombstones('todo', interval '30 days');
select public.sync_prune_tombstones('todo_step', interval '30 days');
select public.sync_prune_tombstones('shopping_item', interval '30 days');
```

`todo` pruning removes the expired todo tombstones and cascades their step rows,
so it also invalidates the `todo_step` stream for the affected Households.
Run the `todo_step` call too, because step tombstones deleted individually
(without their parent todo) have no other cleanup path.

The function returns the number of tombstones it purged. A second run with the
same arguments returns `0` and changes nothing.

## Create-operation receipts

Every create stores a receipt in `public.sync_create_operations` keyed by
Household, user, entity type, and operation ID. The receipt makes an uncertain
retry return the original entity instead of creating a duplicate. Receipts are
kept indefinitely, so `sync_prune_create_operations` removes the ones older than
the retention window.

Retention must be longer than the longest period a client may retry an
uncertain create. A retried create whose receipt has been pruned creates a new
entity, so use the same conservative window as tombstones (30 days is a good
starting point).

### Running create-operation pruning

Create-operation pruning is also `service_role`-only and idempotent. Run it once
per entity type:

```sql
select public.sync_prune_create_operations('todo', interval '30 days');
select public.sync_prune_create_operations('todo_step', interval '30 days');
select public.sync_prune_create_operations('shopping_item', interval '30 days');
```

The function returns the number of receipts it purged. A second run with the
same arguments returns `0`. Unlike tombstone pruning it does not touch
`sync_streams`, so a cursor remains valid.

## Opt-in scheduling

Scheduling is deliberately not part of the schema: local and test databases
must not depend on `pg_cron` being available. Operators who want a recurring
job can install `pg_cron` and schedule one, for example:

```sql
select cron.schedule(
    'maintain-household-sync',
    '0 3 * * *',
    $$
    select public.sync_prune_tombstones('todo', interval '30 days');
    select public.sync_prune_tombstones('todo_step', interval '30 days');
    select public.sync_prune_tombstones('shopping_item', interval '30 days');
    select public.sync_prune_create_operations('todo', interval '30 days');
    select public.sync_prune_create_operations('todo_step', interval '30 days');
    select public.sync_prune_create_operations('shopping_item', interval '30 days');
    $$
);
```

`pg_cron` runs the job as the role that scheduled it; schedule it from a role
that is allowed to execute the function (`service_role` or a superuser). Check
the result with:

```sql
select jobname, schedule, command from cron.job;
select * from cron.job_run_details order by start_time desc limit 10;
```

## Safety properties

- Both maintenance functions take the same advisory lock as the sync RPCs for
  each affected Household and entity type. Todo tombstone pruning also takes the
  `todo_step` lock before deleting, because the delete cascades step rows.
- Tombstone pruning removes only expired tombstones
  (`deleted_at < now() - retention`); live rows are never touched. Create
  operation pruning removes only expired receipts
  (`created_at < now() - retention`).
- Households with nothing expired keep their rows. Tombstone pruning also keeps
  their `minimum_valid_revision`.
- Each Household is an independent unit of work inside one transaction, so both
  functions are safe to retry after a failure.
