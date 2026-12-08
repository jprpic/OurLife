# Tombstone pruning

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

## Retention

Retention must be longer than the longest period a device is expected to stay
offline. Devices offline longer than the retention window are still correct;
they just take the full-snapshot path instead of a delta.

A conservative starting point is 30 days. The value is an operator decision, not
a schema setting.

## Running pruning

Pruning is a `service_role`-only function and is idempotent. Run it once per
entity type:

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

## Opt-in scheduling

Scheduling is deliberately not part of the schema: local and test databases
must not depend on `pg_cron` being available. Operators who want a recurring
job can install `pg_cron` and schedule one, for example:

```sql
select cron.schedule(
    'prune-household-tombstones',
    '0 3 * * *',
    $$
    select public.sync_prune_tombstones('todo', interval '30 days');
    select public.sync_prune_tombstones('todo_step', interval '30 days');
    select public.sync_prune_tombstones('shopping_item', interval '30 days');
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

- Pruning takes the same advisory lock as the sync RPCs for each affected
  Household and entity type. For todos it also takes the `todo_step` lock
  before deleting, because the delete cascades step rows.
- Only expired tombstones (`deleted_at < now() - retention`) are removed; live
  rows are never touched.
- Households with no expired tombstone keep their rows and their
  `minimum_valid_revision`.
- Each Household is an independent unit of work inside one transaction, so the
  function is safe to retry after a failure.
