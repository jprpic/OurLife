-- Add retention for create-operation idempotency receipts.
--
-- Every sync_create_entity call records a receipt in
-- public.sync_create_operations so an uncertain retry returns the original
-- entity instead of creating a duplicate. Those receipts were never removed,
-- so the table grew for the life of a Household. This adds a service_role-only
-- prune that mirrors sync_prune_tombstones: it validates the entity type and
-- retention, serialises on the same per-Household advisory lock as the sync
-- RPCs, removes only expired rows, and returns the purged count.
--
-- Retention must exceed the longest period a client may retry an uncertain
-- create. A retried create whose receipt has been pruned creates a new entity.
-- See docs/operations/tombstone-pruning.md for the operator path.

create or replace function public.sync_prune_create_operations(
    p_entity_type text,
    p_retention interval
)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_cutoff timestamptz;
    v_household_id uuid;
    v_purged bigint := 0;
    v_household_purged bigint;
begin
    if p_entity_type not in ('todo', 'todo_step', 'shopping_item') then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;
    if p_retention is null or p_retention < interval '0 seconds' then
        raise exception 'invalid retention interval' using errcode = 'P0001';
    end if;

    v_cutoff := now() - p_retention;

    for v_household_id in
        select distinct operation.household_id
        from public.sync_create_operations as operation
        where operation.entity_type = p_entity_type
          and operation.created_at < v_cutoff
    loop
        -- Match the sync RPC lock key so a create cannot observe a receipt
        -- being removed underneath it in the same Household stream.
        perform pg_advisory_xact_lock(
            hashtextextended(v_household_id::text || ':' || p_entity_type, 0)
        );

        delete from public.sync_create_operations
        where household_id = v_household_id
          and entity_type = p_entity_type
          and created_at < v_cutoff;
        get diagnostics v_household_purged = row_count;
        v_purged := v_purged + v_household_purged;
    end loop;

    return v_purged;
end;
$$;

revoke execute on function public.sync_prune_create_operations(text, interval)
    from public, anon, authenticated;
grant execute on function public.sync_prune_create_operations(text, interval)
    to service_role;
