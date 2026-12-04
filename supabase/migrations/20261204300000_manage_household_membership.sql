create or replace function public.rotate_household_invitation(
    p_household_id uuid,
    p_token_digest text
)
returns table (status text)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_user_id uuid := auth.uid();
begin
    if v_user_id is null then
        raise exception 'authentication required';
    end if;
    if p_household_id is null then
        raise exception 'household id required';
    end if;
    if p_token_digest is null
        or length(p_token_digest) <> 64
        or p_token_digest !~ '^[0-9a-fA-F]+$' then
        raise exception 'invalid invitation token digest';
    end if;
    if not exists (
        select 1
        from public.household_members as membership
        where membership.household_id = p_household_id
          and membership.user_id = v_user_id
    ) then
        return query select 'unavailable_membership'::text;
        return;
    end if;

    perform pg_advisory_xact_lock(hashtextextended(p_household_id::text, 0));

    if not exists (
        select 1
        from public.household_members as membership
        where membership.household_id = p_household_id
          and membership.user_id = v_user_id
    ) then
        return query select 'unavailable_membership'::text;
        return;
    end if;

    update public.household_invitation_tokens
    set active = false,
        revoked_at = coalesce(revoked_at, now())
    where household_id = p_household_id
      and active;

    if exists (
        select 1
        from public.household_invitation_tokens
        where household_id = p_household_id
          and token_digest = lower(p_token_digest)
    ) then
        update public.household_invitation_tokens
        set active = true,
            revoked_at = null
        where household_id = p_household_id
          and token_digest = lower(p_token_digest);
    else
        insert into public.household_invitation_tokens (
            household_id,
            token_digest
        )
        values (
            p_household_id,
            lower(p_token_digest)
        );
    end if;

    return query select 'rotated'::text;
end;
$$;

revoke execute on function public.rotate_household_invitation(uuid, text) from public, anon;
grant execute on function public.rotate_household_invitation(uuid, text) to authenticated;

create or replace function public.leave_household(
    p_household_id uuid
)
returns table (status text)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_user_id uuid := auth.uid();
begin
    if v_user_id is null then
        raise exception 'authentication required';
    end if;
    if p_household_id is null then
        raise exception 'household id required';
    end if;

    perform pg_advisory_xact_lock(hashtextextended(p_household_id::text, 0));

    if not exists (
        select 1
        from public.household_members as membership
        where membership.household_id = p_household_id
          and membership.user_id = v_user_id
    ) then
        return query select 'unavailable_membership'::text;
        return;
    end if;

    update public.household_members
    set user_id = null
    where household_id = p_household_id
      and user_id = v_user_id;

    if not exists (
        select 1
        from public.household_members as membership
        where membership.household_id = p_household_id
          and membership.user_id is not null
    ) then
        update public.household_invitation_tokens
        set active = false,
            revoked_at = coalesce(revoked_at, now())
        where household_id = p_household_id
          and active;
    end if;

    return query select 'left'::text;
end;
$$;

revoke execute on function public.leave_household(uuid) from public, anon;
grant execute on function public.leave_household(uuid) to authenticated;
