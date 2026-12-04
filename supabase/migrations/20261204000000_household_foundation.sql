create extension if not exists pgcrypto;

create table public.households (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint households_name_not_blank check (btrim(name) <> '')
);

create table public.household_members (
    household_id uuid not null references public.households(id) on delete cascade,
    slot_key text not null,
    display_name text not null,
    user_id uuid references auth.users(id) on delete set null,
    created_at timestamptz not null default now(),
    primary key (household_id, slot_key),
    constraint household_members_slot_key_not_blank check (btrim(slot_key) <> ''),
    constraint household_members_display_name_not_blank check (btrim(display_name) <> '')
);

create unique index household_members_unique_claim
    on public.household_members (household_id, user_id)
    where user_id is not null;

create table public.todos (
    id uuid primary key default gen_random_uuid(),
    household_id uuid not null references public.households(id) on delete cascade,
    title text not null,
    description text,
    created_at timestamptz not null default now(),
    completed_at timestamptz,
    favorite boolean not null default false,
    constraint todos_title_not_blank check (btrim(title) <> '')
);

create unique index todos_household_id_id
    on public.todos (household_id, id);

create table public.todo_steps (
    id uuid primary key default gen_random_uuid(),
    household_id uuid not null,
    todo_id uuid not null,
    title text not null,
    completed boolean not null default false,
    position integer not null,
    created_at timestamptz not null default now(),
    constraint todo_steps_title_not_blank check (btrim(title) <> ''),
    constraint todo_steps_position_not_negative check (position >= 0),
    constraint todo_steps_todo_household_fk
        foreign key (household_id, todo_id)
        references public.todos(household_id, id)
        on delete cascade
);

create index todo_steps_todo_position_idx
    on public.todo_steps (household_id, todo_id, position);

create table public.shopping_items (
    id uuid primary key default gen_random_uuid(),
    household_id uuid not null references public.households(id) on delete cascade,
    title text not null,
    category_id text not null,
    position integer not null default 0,
    checked boolean not null default false,
    created_at timestamptz not null default now(),
    constraint shopping_items_title_not_blank check (btrim(title) <> ''),
    constraint shopping_items_position_not_negative check (position >= 0),
    constraint shopping_items_category_valid check (
        category_id in ('groceries', 'hygiene', 'hardware', 'household', 'car', 'online')
    )
);

create table public.household_invitation_tokens (
    id uuid primary key default gen_random_uuid(),
    household_id uuid not null references public.households(id) on delete cascade,
    token_digest text not null,
    active boolean not null default true,
    created_at timestamptz not null default now(),
    revoked_at timestamptz,
    constraint invitation_token_digest_format check (
        length(token_digest) = 64
        and token_digest ~ '^[0-9a-fA-F]+$'
    ),
    constraint invitation_token_active_state check (
        (active and revoked_at is null)
        or (not active and revoked_at is not null)
    )
);

create unique index household_invitation_tokens_one_active
    on public.household_invitation_tokens (household_id)
    where active;

create or replace function public.is_household_member(p_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
    select exists (
        select 1
        from public.household_members
        where household_id = p_household_id
          and user_id = auth.uid()
    );
$$;

revoke execute on function public.is_household_member(uuid) from public, anon;
grant execute on function public.is_household_member(uuid) to authenticated;

create or replace function public.prevent_household_slot_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
    if (
        new.household_id is distinct from old.household_id
        or new.slot_key is distinct from old.slot_key
        or new.display_name is distinct from old.display_name
    ) then
        raise exception 'household slot identity and display name are immutable';
    end if;
    return new;
end;
$$;

create trigger household_members_slots_immutable
before update on public.household_members
for each row execute function public.prevent_household_slot_mutation();

alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.todos enable row level security;
alter table public.todo_steps enable row level security;
alter table public.shopping_items enable row level security;
alter table public.household_invitation_tokens enable row level security;

create policy households_member_select
on public.households
for select
to authenticated
using (public.is_household_member(id));

create policy households_member_update
on public.households
for update
to authenticated
using (public.is_household_member(id))
with check (public.is_household_member(id));

create policy household_members_member_select
on public.household_members
for select
to authenticated
using (public.is_household_member(household_id));

create policy todos_member_select
on public.todos
for select
to authenticated
using (public.is_household_member(household_id));

create policy todos_member_insert
on public.todos
for insert
to authenticated
with check (public.is_household_member(household_id));

create policy todos_member_update
on public.todos
for update
to authenticated
using (public.is_household_member(household_id))
with check (public.is_household_member(household_id));

create policy todos_member_delete
on public.todos
for delete
to authenticated
using (public.is_household_member(household_id));

create policy todo_steps_member_select
on public.todo_steps
for select
to authenticated
using (public.is_household_member(household_id));

create policy todo_steps_member_insert
on public.todo_steps
for insert
to authenticated
with check (public.is_household_member(household_id));

create policy todo_steps_member_update
on public.todo_steps
for update
to authenticated
using (public.is_household_member(household_id))
with check (public.is_household_member(household_id));

create policy todo_steps_member_delete
on public.todo_steps
for delete
to authenticated
using (public.is_household_member(household_id));

create policy shopping_items_member_select
on public.shopping_items
for select
to authenticated
using (public.is_household_member(household_id));

create policy shopping_items_member_insert
on public.shopping_items
for insert
to authenticated
with check (public.is_household_member(household_id));

create policy shopping_items_member_update
on public.shopping_items
for update
to authenticated
using (public.is_household_member(household_id))
with check (public.is_household_member(household_id));

create policy shopping_items_member_delete
on public.shopping_items
for delete
to authenticated
using (public.is_household_member(household_id));

revoke all on table public.households from anon, authenticated;
revoke all on table public.household_members from anon, authenticated;
revoke all on table public.todos from anon, authenticated;
revoke all on table public.todo_steps from anon, authenticated;
revoke all on table public.shopping_items from anon, authenticated;
revoke all on table public.household_invitation_tokens from anon, authenticated;

grant select, update on table public.households to authenticated;
grant select on table public.household_members to authenticated;
grant select, insert, update, delete on table public.todos to authenticated;
grant select, insert, update, delete on table public.todo_steps to authenticated;
grant select, insert, update, delete on table public.shopping_items to authenticated;
