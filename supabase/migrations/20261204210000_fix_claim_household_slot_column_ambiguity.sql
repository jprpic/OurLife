create or replace function public.claim_household_slot(
    p_token_digest text,
    p_slot_key text
)
returns table (
    status text,
    household_id uuid,
    household_name text,
    slot_key text,
    display_name text
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_user_id uuid := auth.uid();
    v_household_id uuid;
    v_household_name text;
    v_display_name text;
    v_lookup_household_id uuid;
begin
    if v_user_id is null then
        raise exception 'authentication required';
    end if;
    if p_token_digest is null
        or length(p_token_digest) <> 64
        or p_token_digest !~ '^[0-9a-fA-F]+$'
        or p_slot_key is null
        or btrim(p_slot_key) = '' then
        return query select 'invalid_invitation'::text, null::uuid, null::text, null::text, null::text;
        return;
    end if;

    select invitation.household_id
    into v_lookup_household_id
    from public.household_invitation_tokens as invitation
    where invitation.token_digest = lower(p_token_digest)
      and invitation.active
      and invitation.revoked_at is null;

    if v_lookup_household_id is null then
        return query select 'invalid_invitation'::text, null::uuid, null::text, null::text, null::text;
        return;
    end if;

    perform pg_advisory_xact_lock(hashtextextended(v_lookup_household_id::text, 0));

    select invitation.household_id
    into v_household_id
    from public.household_invitation_tokens as invitation
    where invitation.household_id = v_lookup_household_id
      and invitation.token_digest = lower(p_token_digest)
      and invitation.active
      and invitation.revoked_at is null;

    if v_household_id is null then
        return query select 'invalid_invitation'::text, null::uuid, null::text, null::text, null::text;
        return;
    end if;

    select household.name
    into v_household_name
    from public.households as household
    where household.id = v_household_id;

    if exists (
        select 1
        from public.household_members as membership
        where membership.household_id = v_household_id
          and membership.user_id = v_user_id
    ) then
        return query
        select 'already_member'::text,
               v_household_id,
               v_household_name,
               null::text,
               null::text;
        return;
    end if;

    if not exists (
        select 1
        from public.household_members as membership
        where membership.household_id = v_household_id
          and membership.user_id is null
    ) then
        return query
        select 'no_slots'::text,
               v_household_id,
               v_household_name,
               null::text,
               null::text;
        return;
    end if;

    select membership.display_name
    into v_display_name
    from public.household_members as membership
    where membership.household_id = v_household_id
      and membership.slot_key = p_slot_key
      and membership.user_id is null
    for update;

    if v_display_name is null then
        return query
        select 'slot_unavailable'::text,
               v_household_id,
               v_household_name,
               null::text,
               null::text;
        return;
    end if;

    update public.household_members as target
    set user_id = v_user_id
    where target.household_id = v_household_id
      and target.slot_key = p_slot_key
      and target.user_id is null;

    if not found then
        return query
        select 'slot_unavailable'::text,
               v_household_id,
               v_household_name,
               null::text,
               null::text;
        return;
    end if;

    return query
    select 'joined'::text,
           v_household_id,
           v_household_name,
           p_slot_key,
           v_display_name;
end;
$$;

revoke execute on function public.claim_household_slot(text, text) from public, anon;
grant execute on function public.claim_household_slot(text, text) to authenticated;
