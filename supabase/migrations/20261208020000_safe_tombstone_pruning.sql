-- Make tombstone pruning safe to enable.
--
-- The original implementation deleted tombstones without any of the advisory
-- locks used by the sync RPCs, left the cascaded todo_step stream valid after a
-- todo cascade, and invalidated every Household instead of only the affected
-- ones. This replacement serialises pruning per Household, scopes stream
-- invalidation to the Households that actually lost rows, and invalidates the
-- step stream when a todo cascade removes step tombstones.
--
-- Pruning stays opt-in: no scheduling is added here. See
-- docs/operations/tombstone-pruning.md for the operator path.

create or replace function public.sync_prune_tombstones(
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
        select distinct tombstone.household_id
        from (
            select household_id, deleted_at
            from public.todos
            where p_entity_type = 'todo'
            union all
            select household_id, deleted_at
            from public.todo_steps
            where p_entity_type = 'todo_step'
            union all
            select household_id, deleted_at
            from public.shopping_items
            where p_entity_type = 'shopping_item'
        ) as tombstone
        where tombstone.deleted_at is not null
          and tombstone.deleted_at < v_cutoff
    loop
        -- Match the sync RPC lock key exactly. For todos we also take the
        -- step lock before deleting because the delete cascades step rows;
        -- taking it afterwards would let a concurrent step pull read the
        -- post-cascade state with a still-valid cursor and miss the removal.
        perform pg_advisory_xact_lock(
            hashtextextended(v_household_id::text || ':' || p_entity_type, 0)
        );
        if p_entity_type = 'todo' then
            perform pg_advisory_xact_lock(
                hashtextextended(v_household_id::text || ':todo_step', 0)
            );
        end if;

        if p_entity_type = 'todo' then
            delete from public.todos
            where household_id = v_household_id
              and deleted_at is not null
              and deleted_at < v_cutoff;
        elsif p_entity_type = 'todo_step' then
            delete from public.todo_steps
            where household_id = v_household_id
              and deleted_at is not null
              and deleted_at < v_cutoff;
        else
            delete from public.shopping_items
            where household_id = v_household_id
              and deleted_at is not null
              and deleted_at < v_cutoff;
        end if;
        get diagnostics v_household_purged = row_count;
        v_purged := v_purged + v_household_purged;

        if v_household_purged > 0 then
            -- Advance only this Household's stream, and only to its current
            -- high water. Revision numbering never changes.
            update public.sync_streams
            set minimum_valid_revision = high_water_revision
            where household_id = v_household_id
              and entity_type = p_entity_type;

            if p_entity_type = 'todo' then
                -- The cascade may have removed step tombstones even when no
                -- step tombstone was individually expired.
                update public.sync_streams
                set minimum_valid_revision = high_water_revision
                where household_id = v_household_id
                  and entity_type = 'todo_step';
            end if;
        end if;
    end loop;

    return v_purged;
end;
$$;

revoke execute on function public.sync_prune_tombstones(text, interval)
    from public, anon, authenticated;
grant execute on function public.sync_prune_tombstones(text, interval)
    to service_role;
