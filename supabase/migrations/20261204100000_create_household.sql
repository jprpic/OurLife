create table public.household_setup_operations (
    user_id uuid not null references auth.users(id) on delete cascade,
    operation_id uuid not null,
    payload_hash text not null,
    household_id uuid not null references public.households(id) on delete cascade,
    created_at timestamptz not null default now(),
    constraint household_setup_operations_pkey primary key (user_id, operation_id)
);

create or replace function public.create_household(
    p_name text,
    p_slot_names text[],
    p_creator_slot_index integer,
    p_operation_id uuid,
    p_invitation_token_digest text
)
returns table (household_id uuid, household_name text)
language plpgsql
security definer
set search_path = pg_catalog, extensions, pg_temp
as $$
declare
    v_user_id uuid := auth.uid();
    v_payload jsonb;
    v_payload_hash text;
    v_existing_household_id uuid;
    v_existing_payload_hash text;
    v_household_id uuid;
    v_slot_index integer;
    v_slot_name text;
begin
    if v_user_id is null then
        raise exception 'authentication required';
    end if;
    if p_operation_id is null then
        raise exception 'operation id required';
    end if;
    if p_name is null or btrim(p_name) = '' then
        raise exception 'household name required';
    end if;
    if p_slot_names is null or array_length(p_slot_names, 1) is null
        or array_length(p_slot_names, 1) < 2
        or array_length(p_slot_names, 1) > 10 then
        raise exception 'household requires 2 to 10 slots';
    end if;
    if p_creator_slot_index is null
        or p_creator_slot_index < 0
        or p_creator_slot_index >= array_length(p_slot_names, 1) then
        raise exception 'creator slot is invalid';
    end if;
    if p_invitation_token_digest is null
        or length(p_invitation_token_digest) <> 64
        or p_invitation_token_digest !~ '^[0-9a-fA-F]+$' then
        raise exception 'invalid invitation token digest';
    end if;

    foreach v_slot_name in array p_slot_names loop
        if btrim(v_slot_name) = '' then
            raise exception 'slot name required';
        end if;
    end loop;

    v_payload := jsonb_build_object(
        'name', btrim(p_name),
        'slotNames', p_slot_names,
        'creatorSlotIndex', p_creator_slot_index,
        'invitationTokenDigest', lower(p_invitation_token_digest)
    );
    v_payload_hash := encode(digest(v_payload::text, 'sha256'), 'hex');

    select operation.household_id, operation.payload_hash
    into v_existing_household_id, v_existing_payload_hash
    from public.household_setup_operations as operation
    where operation.user_id = v_user_id
      and operation.operation_id = p_operation_id;

    if v_existing_household_id is not null then
        if v_existing_payload_hash <> v_payload_hash then
            raise exception 'operation id reused with changed payload';
        end if;

        return query
        select household.id, household.name
        from public.households as household
        where household.id = v_existing_household_id;
        return;
    end if;

    insert into public.households (name)
    values (btrim(p_name))
    returning id into v_household_id;

    for v_slot_index in 1..array_length(p_slot_names, 1) loop
        insert into public.household_members (
            household_id,
            slot_key,
            display_name,
            user_id
        )
        values (
            v_household_id,
            'slot-' || v_slot_index,
            btrim(p_slot_names[v_slot_index]),
            case
                when v_slot_index - 1 = p_creator_slot_index then v_user_id
                else null
            end
        );
    end loop;

    insert into public.household_invitation_tokens (
        household_id,
        token_digest
    )
    values (
        v_household_id,
        lower(p_invitation_token_digest)
    );

    insert into public.household_setup_operations (
        user_id,
        operation_id,
        payload_hash,
        household_id
    )
    values (
        v_user_id,
        p_operation_id,
        v_payload_hash,
        v_household_id
    );

    return query
    select household.id, household.name
    from public.households as household
    where household.id = v_household_id;
end;
$$;

alter table public.household_setup_operations enable row level security;

revoke all on table public.household_setup_operations from anon, authenticated;
revoke execute on function public.create_household(text, text[], integer, uuid, text) from public, anon;
grant execute on function public.create_household(text, text[], integer, uuid, text) to authenticated;
