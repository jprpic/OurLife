create or replace function public.reorder_household_shopping_items(
    p_household_id uuid,
    p_category_id text,
    p_ordered_item_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_user_id uuid := auth.uid();
    v_category_count integer;
    v_unique_count integer;
    v_position integer;
begin
    if v_user_id is null then
        raise exception 'authentication required';
    end if;
    if p_household_id is null then
        raise exception 'household id required';
    end if;
    if p_category_id not in ('groceries', 'hygiene', 'hardware', 'household', 'car', 'online') then
        raise exception 'invalid shopping category';
    end if;
    if p_ordered_item_ids is null then
        raise exception 'ordered item ids required';
    end if;

    perform pg_advisory_xact_lock(hashtextextended(p_household_id::text, 0));

    if not exists (
        select 1
        from public.household_members
        where household_id = p_household_id
          and user_id = v_user_id
    ) then
        raise exception 'unavailable household membership';
    end if;

    select count(*)
    into v_category_count
    from public.shopping_items
    where household_id = p_household_id
      and category_id = p_category_id;

    select count(distinct item_id)
    into v_unique_count
    from unnest(p_ordered_item_ids) as submitted(item_id);

    if coalesce(v_unique_count, 0) <> cardinality(p_ordered_item_ids)
        or cardinality(p_ordered_item_ids) <> v_category_count
        or exists (
            select 1
            from unnest(p_ordered_item_ids) as submitted(item_id)
            where not exists (
                select 1
                from public.shopping_items
                where household_id = p_household_id
                  and category_id = p_category_id
                  and id = submitted.item_id
            )
        ) then
        raise exception 'ordered ids must contain the complete category item set exactly once';
    end if;

    for v_position in 0..cardinality(p_ordered_item_ids) - 1 loop
        update public.shopping_items
        set position = v_position
        where household_id = p_household_id
          and category_id = p_category_id
          and id = p_ordered_item_ids[v_position + 1];
    end loop;
end;
$$;

revoke execute on function public.reorder_household_shopping_items(uuid, text, uuid[]) from public, anon;
grant execute on function public.reorder_household_shopping_items(uuid, text, uuid[]) to authenticated;
