alter table public.todos
    add column server_revision bigint not null default 0,
    add column deleted_at timestamptz,
    add constraint todos_server_revision_not_negative check (server_revision >= 0);

alter table public.todo_steps
    add column server_revision bigint not null default 0,
    add column deleted_at timestamptz,
    add constraint todo_steps_server_revision_not_negative check (server_revision >= 0);

alter table public.shopping_items
    add column server_revision bigint not null default 0,
    add column deleted_at timestamptz,
    add constraint shopping_items_server_revision_not_negative check (server_revision >= 0);

create table public.sync_streams (
    household_id uuid not null references public.households(id) on delete cascade,
    entity_type text not null,
    high_water_revision bigint not null default 0,
    minimum_valid_revision bigint not null default 0,
    constraint sync_streams_entity_type_valid
        check (entity_type in ('todo', 'todo_step', 'shopping_item')),
    constraint sync_streams_revisions_not_negative
        check (high_water_revision >= 0 and minimum_valid_revision >= 0),
    primary key (household_id, entity_type)
);

create table public.sync_create_operations (
    household_id uuid not null references public.households(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    entity_type text not null,
    operation_id uuid not null,
    payload_hash text not null,
    entity_id uuid not null,
    created_at timestamptz not null default now(),
    constraint sync_create_operations_entity_type_valid
        check (entity_type in ('todo', 'todo_step', 'shopping_item')),
    primary key (household_id, user_id, entity_type, operation_id)
);

alter table public.sync_streams enable row level security;
alter table public.sync_create_operations enable row level security;

revoke all on table public.sync_streams from anon, authenticated;
revoke all on table public.sync_create_operations from anon, authenticated;

insert into public.sync_streams (household_id, entity_type)
select household.id, entity_type.entity_type
from public.households as household
cross join (values ('todo'), ('todo_step'), ('shopping_item')) as entity_type(entity_type);

update public.todos
set server_revision = 1
where server_revision = 0;

update public.todo_steps
set server_revision = 1
where server_revision = 0;

update public.shopping_items
set server_revision = 1
where server_revision = 0;

update public.sync_streams as stream
set high_water_revision = greatest(
    stream.high_water_revision,
    coalesce((
        select max(todo.server_revision)
        from public.todos as todo
        where todo.household_id = stream.household_id
    ), 0)
)
where stream.entity_type = 'todo';

update public.sync_streams as stream
set high_water_revision = greatest(
    stream.high_water_revision,
    coalesce((
        select max(step.server_revision)
        from public.todo_steps as step
        where step.household_id = stream.household_id
    ), 0)
)
where stream.entity_type = 'todo_step';

update public.sync_streams as stream
set high_water_revision = greatest(
    stream.high_water_revision,
    coalesce((
        select max(item.server_revision)
        from public.shopping_items as item
        where item.household_id = stream.household_id
    ), 0)
)
where stream.entity_type = 'shopping_item';

create or replace function public.sync_require_member(p_household_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
    if auth.uid() is null then
        raise exception 'authentication required' using errcode = 'P0001';
    end if;
    if p_household_id is null
        or not exists (
            select 1
            from public.household_members as membership
            where membership.household_id = p_household_id
              and membership.user_id = auth.uid()
        ) then
        raise exception 'household unavailable' using errcode = 'P0001';
    end if;

    insert into public.sync_streams (household_id, entity_type)
    values
        (p_household_id, 'todo'),
        (p_household_id, 'todo_step'),
        (p_household_id, 'shopping_item')
    on conflict (household_id, entity_type) do nothing;
end;
$$;

revoke execute on function public.sync_require_member(uuid) from public, anon, authenticated;

create or replace function public.sync_next_revision(
    p_household_id uuid,
    p_entity_type text
)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_revision bigint;
begin
    perform pg_advisory_xact_lock(
        hashtextextended(p_household_id::text || ':' || p_entity_type, 0)
    );

    update public.sync_streams
    set high_water_revision = high_water_revision + 1
    where household_id = p_household_id
      and entity_type = p_entity_type
    returning high_water_revision into v_revision;

    if v_revision is null then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;

    return v_revision;
end;
$$;

revoke execute on function public.sync_next_revision(uuid, text) from public, anon, authenticated;

create or replace function public.sync_create_entity(
    p_household_id uuid,
    p_entity_type text,
    p_operation_id uuid,
    p_fields jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, extensions, pg_temp
as $$
declare
    v_user_id uuid := auth.uid();
    v_payload_hash text;
    v_existing_entity_id uuid;
    v_existing_payload_hash text;
    v_entity_id uuid;
    v_revision bigint;
    v_title text;
    v_description text;
    v_favorite boolean;
    v_completed boolean;
    v_todo_id uuid;
    v_position integer;
    v_category_id text;
    v_checked boolean;
begin
    perform public.sync_require_member(p_household_id);

    if p_entity_type not in ('todo', 'todo_step', 'shopping_item') then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;
    if p_operation_id is null then
        raise exception 'operation id required' using errcode = 'P0001';
    end if;
    if p_fields is null or jsonb_typeof(p_fields) <> 'object' then
        raise exception 'fields must be a JSON object' using errcode = 'P0001';
    end if;

    v_payload_hash := encode(
        digest(p_household_id::text || ':' || p_entity_type || ':' || p_fields::text, 'sha256'),
        'hex'
    );

    select operation.entity_id, operation.payload_hash
    into v_existing_entity_id, v_existing_payload_hash
    from public.sync_create_operations as operation
    where operation.household_id = p_household_id
      and operation.user_id = v_user_id
      and operation.entity_type = p_entity_type
      and operation.operation_id = p_operation_id;

    if v_existing_entity_id is not null then
        if v_existing_payload_hash <> v_payload_hash then
            raise exception 'operation id reused with changed payload' using errcode = 'P0001';
        end if;

        if p_entity_type = 'todo' then
            return (
                select jsonb_build_object(
                    'status', 'idempotent',
                    'entity_type', 'todo',
                    'entity_id', todo.id,
                    'household_id', todo.household_id,
                    'server_revision', todo.server_revision,
                    'deleted_at', todo.deleted_at,
                    'fields', jsonb_build_object(
                        'title', todo.title,
                        'description', todo.description,
                        'favorite', todo.favorite,
                        'completed', (todo.completed_at is not null)
                    )
                )
                from public.todos as todo
                where todo.household_id = p_household_id
                  and todo.id = v_existing_entity_id
            );
        elsif p_entity_type = 'todo_step' then
            return (
                select jsonb_build_object(
                    'status', 'idempotent',
                    'entity_type', 'todo_step',
                    'entity_id', step.id,
                    'household_id', step.household_id,
                    'server_revision', step.server_revision,
                    'deleted_at', step.deleted_at,
                    'fields', jsonb_build_object(
                        'todo_id', step.todo_id,
                        'title', step.title,
                        'completed', step.completed,
                        'position', step.position
                    )
                )
                from public.todo_steps as step
                where step.household_id = p_household_id
                  and step.id = v_existing_entity_id
            );
        else
            return (
                select jsonb_build_object(
                    'status', 'idempotent',
                    'entity_type', 'shopping_item',
                    'entity_id', item.id,
                    'household_id', item.household_id,
                    'server_revision', item.server_revision,
                    'deleted_at', item.deleted_at,
                    'fields', jsonb_build_object(
                        'title', item.title,
                        'category_id', item.category_id,
                        'position', item.position,
                        'checked', item.checked
                    )
                )
                from public.shopping_items as item
                where item.household_id = p_household_id
                  and item.id = v_existing_entity_id
            );
        end if;
    end if;

    perform pg_advisory_xact_lock(
        hashtextextended(p_household_id::text || ':' || p_entity_type, 0)
    );

    if p_entity_type = 'todo' then
        if exists (
            select 1
            from jsonb_object_keys(p_fields) as field_name(field_name)
            where field_name not in ('title', 'description', 'favorite', 'completed')
        ) then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        v_title := p_fields->>'title';
        if v_title is null or btrim(v_title) = '' then
            raise exception 'todo title required' using errcode = 'P0001';
        end if;
        v_description := p_fields->>'description';
        v_favorite := coalesce((p_fields->>'favorite')::boolean, false);
        v_completed := coalesce((p_fields->>'completed')::boolean, false);
        v_revision := public.sync_next_revision(p_household_id, 'todo');
        v_entity_id := gen_random_uuid();
        insert into public.todos (
            id, household_id, title, description, favorite, completed_at, server_revision
        )
        values (
            v_entity_id,
            p_household_id,
            btrim(v_title),
            v_description,
            v_favorite,
            case when v_completed then now() else null end,
            v_revision
        );
    elsif p_entity_type = 'todo_step' then
        if exists (
            select 1
            from jsonb_object_keys(p_fields) as field_name(field_name)
            where field_name not in ('todo_id', 'title', 'completed', 'position')
        ) then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        begin
            v_todo_id := (p_fields->>'todo_id')::uuid;
            v_position := (p_fields->>'position')::integer;
        exception when invalid_text_representation or invalid_parameter_value then
            raise exception 'invalid todo step fields' using errcode = 'P0001';
        end;
        v_title := p_fields->>'title';
        if v_todo_id is null or v_title is null or btrim(v_title) = ''
            or v_position is null or v_position < 0 then
            raise exception 'invalid todo step fields' using errcode = 'P0001';
        end if;
        if not exists (
            select 1
            from public.todos as todo
            where todo.household_id = p_household_id
              and todo.id = v_todo_id
              and todo.deleted_at is null
        ) then
            raise exception 'todo parent unavailable' using errcode = 'P0001';
        end if;
        v_completed := coalesce((p_fields->>'completed')::boolean, false);
        v_revision := public.sync_next_revision(p_household_id, 'todo_step');
        v_entity_id := gen_random_uuid();
        insert into public.todo_steps (
            id, household_id, todo_id, title, completed, position, server_revision
        )
        values (
            v_entity_id,
            p_household_id,
            v_todo_id,
            btrim(v_title),
            v_completed,
            v_position,
            v_revision
        );
    else
        if exists (
            select 1
            from jsonb_object_keys(p_fields) as field_name(field_name)
            where field_name not in ('title', 'category_id', 'position', 'checked')
        ) then
            raise exception 'invalid create fields' using errcode = 'P0001';
        end if;
        v_title := p_fields->>'title';
        v_category_id := p_fields->>'category_id';
        begin
            v_position := (p_fields->>'position')::integer;
        exception when invalid_text_representation or invalid_parameter_value then
            raise exception 'invalid shopping item fields' using errcode = 'P0001';
        end;
        if v_title is null or btrim(v_title) = ''
            or v_category_id not in ('groceries', 'hygiene', 'hardware', 'household', 'car', 'online')
            or v_position is null or v_position < 0 then
            raise exception 'invalid shopping item fields' using errcode = 'P0001';
        end if;
        v_checked := coalesce((p_fields->>'checked')::boolean, false);
        v_revision := public.sync_next_revision(p_household_id, 'shopping_item');
        v_entity_id := gen_random_uuid();
        insert into public.shopping_items (
            id, household_id, title, category_id, position, checked, server_revision
        )
        values (
            v_entity_id,
            p_household_id,
            btrim(v_title),
            v_category_id,
            v_position,
            v_checked,
            v_revision
        );
    end if;

    insert into public.sync_create_operations (
        household_id, user_id, entity_type, operation_id, payload_hash, entity_id
    )
    values (
        p_household_id, v_user_id, p_entity_type, p_operation_id, v_payload_hash, v_entity_id
    );

    if p_entity_type = 'todo' then
        return (
            select jsonb_build_object(
                'status', 'created',
                'entity_type', 'todo',
                'entity_id', todo.id,
                'household_id', todo.household_id,
                'server_revision', todo.server_revision,
                'deleted_at', todo.deleted_at,
                'fields', jsonb_build_object(
                    'title', todo.title,
                    'description', todo.description,
                    'favorite', todo.favorite,
                    'completed', (todo.completed_at is not null)
                )
            )
            from public.todos as todo
            where todo.id = v_entity_id
        );
    elsif p_entity_type = 'todo_step' then
        return (
            select jsonb_build_object(
                'status', 'created',
                'entity_type', 'todo_step',
                'entity_id', step.id,
                'household_id', step.household_id,
                'server_revision', step.server_revision,
                'deleted_at', step.deleted_at,
                'fields', jsonb_build_object(
                    'todo_id', step.todo_id,
                    'title', step.title,
                    'completed', step.completed,
                    'position', step.position
                )
            )
            from public.todo_steps as step
            where step.id = v_entity_id
        );
    else
        return (
            select jsonb_build_object(
                'status', 'created',
                'entity_type', 'shopping_item',
                'entity_id', item.id,
                'household_id', item.household_id,
                'server_revision', item.server_revision,
                'deleted_at', item.deleted_at,
                'fields', jsonb_build_object(
                    'title', item.title,
                    'category_id', item.category_id,
                    'position', item.position,
                    'checked', item.checked
                )
            )
            from public.shopping_items as item
            where item.id = v_entity_id
        );
    end if;
end;
$$;

revoke execute on function public.sync_create_entity(uuid, text, uuid, jsonb) from public, anon;
grant execute on function public.sync_create_entity(uuid, text, uuid, jsonb) to authenticated;

create or replace function public.sync_patch_entity(
    p_household_id uuid,
    p_entity_type text,
    p_entity_id uuid,
    p_field_name text,
    p_field_value jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_revision bigint;
begin
    perform public.sync_require_member(p_household_id);

    if p_entity_type not in ('todo', 'todo_step', 'shopping_item') then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;
    if p_entity_id is null then
        raise exception 'entity unavailable' using errcode = 'P0001';
    end if;

    perform pg_advisory_xact_lock(
        hashtextextended(p_household_id::text || ':' || p_entity_type, 0)
    );

    if p_entity_type = 'todo' then
        if p_field_name not in ('title', 'description', 'completed', 'favorite') then
            raise exception 'invalid field' using errcode = 'P0001';
        end if;
        if not exists (
            select 1
            from public.todos as todo
            where todo.household_id = p_household_id
              and todo.id = p_entity_id
              and todo.deleted_at is null
        ) then
            raise exception 'entity unavailable' using errcode = 'P0001';
        end if;
        if p_field_name = 'title' then
            if jsonb_typeof(p_field_value) <> 'string'
                or btrim(p_field_value->>0) = '' then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
            v_revision := public.sync_next_revision(p_household_id, 'todo');
            update public.todos
            set title = btrim(p_field_value->>0),
                server_revision = v_revision
            where household_id = p_household_id
              and id = p_entity_id
              and deleted_at is null;
        elsif p_field_name = 'description' then
            if p_field_value is not null
                and jsonb_typeof(p_field_value) not in ('string', 'null') then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
            v_revision := public.sync_next_revision(p_household_id, 'todo');
            update public.todos
            set description = case when p_field_value = 'null'::jsonb then null else p_field_value->>0 end,
                server_revision = v_revision
            where household_id = p_household_id
              and id = p_entity_id
              and deleted_at is null;
        elsif p_field_name = 'favorite' then
            if jsonb_typeof(p_field_value) <> 'boolean' then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
            v_revision := public.sync_next_revision(p_household_id, 'todo');
            update public.todos
            set favorite = (p_field_value->>0)::boolean,
                server_revision = v_revision
            where household_id = p_household_id
              and id = p_entity_id
              and deleted_at is null;
        else
            if jsonb_typeof(p_field_value) <> 'boolean' then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
            v_revision := public.sync_next_revision(p_household_id, 'todo');
            update public.todos
            set completed_at = case
                    when (p_field_value->>0)::boolean then coalesce(completed_at, now())
                    else null
                end,
                server_revision = v_revision
            where household_id = p_household_id
              and id = p_entity_id
              and deleted_at is null;
        end if;
        return (
            select jsonb_build_object(
                'status', 'patched',
                'entity_type', 'todo',
                'entity_id', todo.id,
                'household_id', todo.household_id,
                'server_revision', todo.server_revision,
                'deleted_at', todo.deleted_at,
                'fields', jsonb_build_object(
                    'title', todo.title,
                    'description', todo.description,
                    'favorite', todo.favorite,
                    'completed', (todo.completed_at is not null)
                )
            )
            from public.todos as todo
            where todo.household_id = p_household_id
              and todo.id = p_entity_id
              and todo.deleted_at is null
        );
    elsif p_entity_type = 'todo_step' then
        if p_field_name not in ('title', 'completed', 'position') then
            raise exception 'invalid field' using errcode = 'P0001';
        end if;
        if not exists (
            select 1
            from public.todo_steps as step
            where step.household_id = p_household_id
              and step.id = p_entity_id
              and step.deleted_at is null
        ) then
            raise exception 'entity unavailable' using errcode = 'P0001';
        end if;
        if p_field_name = 'title' then
            if jsonb_typeof(p_field_value) <> 'string'
                or btrim(p_field_value->>0) = '' then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
            v_revision := public.sync_next_revision(p_household_id, 'todo_step');
            update public.todo_steps
            set title = btrim(p_field_value->>0), server_revision = v_revision
            where household_id = p_household_id and id = p_entity_id and deleted_at is null;
        elsif p_field_name = 'completed' then
            if jsonb_typeof(p_field_value) <> 'boolean' then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
            v_revision := public.sync_next_revision(p_household_id, 'todo_step');
            update public.todo_steps
            set completed = (p_field_value->>0)::boolean, server_revision = v_revision
            where household_id = p_household_id and id = p_entity_id and deleted_at is null;
        else
            if jsonb_typeof(p_field_value) <> 'number'
                or (p_field_value->>0)::numeric < 0
                or (p_field_value->>0)::numeric != trunc((p_field_value->>0)::numeric) then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
            v_revision := public.sync_next_revision(p_household_id, 'todo_step');
            update public.todo_steps
            set position = (p_field_value->>0)::integer, server_revision = v_revision
            where household_id = p_household_id and id = p_entity_id and deleted_at is null;
        end if;
        return (
            select jsonb_build_object(
                'status', 'patched',
                'entity_type', 'todo_step',
                'entity_id', step.id,
                'household_id', step.household_id,
                'server_revision', step.server_revision,
                'deleted_at', step.deleted_at,
                'fields', jsonb_build_object(
                    'todo_id', step.todo_id,
                    'title', step.title,
                    'completed', step.completed,
                    'position', step.position
                )
            )
            from public.todo_steps as step
            where step.household_id = p_household_id
              and step.id = p_entity_id
              and step.deleted_at is null
        );
    else
        if p_field_name not in ('title', 'category_id', 'position', 'checked') then
            raise exception 'invalid field' using errcode = 'P0001';
        end if;
        if not exists (
            select 1
            from public.shopping_items as item
            where item.household_id = p_household_id
              and item.id = p_entity_id
              and item.deleted_at is null
        ) then
            raise exception 'entity unavailable' using errcode = 'P0001';
        end if;
        if p_field_name = 'title' then
            if jsonb_typeof(p_field_value) <> 'string'
                or btrim(p_field_value->>0) = '' then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
            v_revision := public.sync_next_revision(p_household_id, 'shopping_item');
            update public.shopping_items
            set title = btrim(p_field_value->>0), server_revision = v_revision
            where household_id = p_household_id and id = p_entity_id and deleted_at is null;
        elsif p_field_name = 'category_id' then
            if jsonb_typeof(p_field_value) <> 'string'
                or p_field_value->>0 not in ('groceries', 'hygiene', 'hardware', 'household', 'car', 'online') then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
            v_revision := public.sync_next_revision(p_household_id, 'shopping_item');
            update public.shopping_items
            set category_id = p_field_value->>0, server_revision = v_revision
            where household_id = p_household_id and id = p_entity_id and deleted_at is null;
        elsif p_field_name = 'position' then
            if jsonb_typeof(p_field_value) <> 'number'
                or (p_field_value->>0)::numeric < 0
                or (p_field_value->>0)::numeric != trunc((p_field_value->>0)::numeric) then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
            v_revision := public.sync_next_revision(p_household_id, 'shopping_item');
            update public.shopping_items
            set position = (p_field_value->>0)::integer, server_revision = v_revision
            where household_id = p_household_id and id = p_entity_id and deleted_at is null;
        else
            if jsonb_typeof(p_field_value) <> 'boolean' then
                raise exception 'invalid field value' using errcode = 'P0001';
            end if;
            v_revision := public.sync_next_revision(p_household_id, 'shopping_item');
            update public.shopping_items
            set checked = (p_field_value->>0)::boolean, server_revision = v_revision
            where household_id = p_household_id and id = p_entity_id and deleted_at is null;
        end if;
        return (
            select jsonb_build_object(
                'status', 'patched',
                'entity_type', 'shopping_item',
                'entity_id', item.id,
                'household_id', item.household_id,
                'server_revision', item.server_revision,
                'deleted_at', item.deleted_at,
                'fields', jsonb_build_object(
                    'title', item.title,
                    'category_id', item.category_id,
                    'position', item.position,
                    'checked', item.checked
                )
            )
            from public.shopping_items as item
            where item.household_id = p_household_id
              and item.id = p_entity_id
              and item.deleted_at is null
        );
    end if;
end;
$$;

revoke execute on function public.sync_patch_entity(uuid, text, uuid, text, jsonb) from public, anon;
grant execute on function public.sync_patch_entity(uuid, text, uuid, text, jsonb) to authenticated;

create or replace function public.sync_delete_entity(
    p_household_id uuid,
    p_entity_type text,
    p_entity_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_revision bigint;
    v_deleted_at timestamptz;
    v_step_id uuid;
begin
    perform public.sync_require_member(p_household_id);

    if p_entity_type not in ('todo', 'todo_step', 'shopping_item') then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;
    if p_entity_id is null then
        raise exception 'entity unavailable' using errcode = 'P0001';
    end if;

    perform pg_advisory_xact_lock(
        hashtextextended(p_household_id::text || ':' || p_entity_type, 0)
    );

    if p_entity_type = 'todo' then
        select todo.deleted_at
        into v_deleted_at
        from public.todos as todo
        where todo.household_id = p_household_id
          and todo.id = p_entity_id
        for update;

        if v_deleted_at is not null then
            return (
                select jsonb_build_object(
                    'status', 'already_deleted',
                    'entity_type', 'todo',
                    'entity_id', todo.id,
                    'household_id', todo.household_id,
                    'server_revision', todo.server_revision,
                    'deleted_at', todo.deleted_at
                )
                from public.todos as todo
                where todo.household_id = p_household_id
                  and todo.id = p_entity_id
            );
        elsif v_deleted_at is null
            and not exists (
                select 1
                from public.todos as todo
                where todo.household_id = p_household_id
                  and todo.id = p_entity_id
            ) then
            raise exception 'entity unavailable' using errcode = 'P0001';
        end if;

        v_revision := public.sync_next_revision(p_household_id, 'todo');
        v_deleted_at := now();

        update public.todos
        set deleted_at = v_deleted_at,
            server_revision = v_revision
        where household_id = p_household_id
          and id = p_entity_id
          and deleted_at is null;

        perform pg_advisory_xact_lock(
            hashtextextended(p_household_id::text || ':todo_step', 0)
        );

        for v_step_id in
            select step.id
            from public.todo_steps as step
            where step.household_id = p_household_id
              and step.todo_id = p_entity_id
              and step.deleted_at is null
        loop
            v_revision := public.sync_next_revision(p_household_id, 'todo_step');
            update public.todo_steps
            set deleted_at = v_deleted_at,
                server_revision = v_revision
            where household_id = p_household_id
              and id = v_step_id
              and deleted_at is null;
        end loop;

        return (
            select jsonb_build_object(
                'status', 'deleted',
                'entity_type', 'todo',
                'entity_id', todo.id,
                'household_id', todo.household_id,
                'server_revision', todo.server_revision,
                'deleted_at', todo.deleted_at
            )
            from public.todos as todo
            where todo.household_id = p_household_id
              and todo.id = p_entity_id
        );
    elsif p_entity_type = 'todo_step' then
        select step.deleted_at
        into v_deleted_at
        from public.todo_steps as step
        where step.household_id = p_household_id
          and step.id = p_entity_id
        for update;

        if v_deleted_at is not null then
            return (
                select jsonb_build_object(
                    'status', 'already_deleted',
                    'entity_type', 'todo_step',
                    'entity_id', step.id,
                    'household_id', step.household_id,
                    'server_revision', step.server_revision,
                    'deleted_at', step.deleted_at
                )
                from public.todo_steps as step
                where step.household_id = p_household_id
                  and step.id = p_entity_id
            );
        elsif v_deleted_at is null
            and not exists (
                select 1
                from public.todo_steps as step
                where step.household_id = p_household_id
                  and step.id = p_entity_id
            ) then
            raise exception 'entity unavailable' using errcode = 'P0001';
        end if;

        v_revision := public.sync_next_revision(p_household_id, 'todo_step');
        v_deleted_at := now();
        update public.todo_steps
        set deleted_at = v_deleted_at,
            server_revision = v_revision
        where household_id = p_household_id
          and id = p_entity_id
          and deleted_at is null;

        return (
            select jsonb_build_object(
                'status', 'deleted',
                'entity_type', 'todo_step',
                'entity_id', step.id,
                'household_id', step.household_id,
                'server_revision', step.server_revision,
                'deleted_at', step.deleted_at
            )
            from public.todo_steps as step
            where step.household_id = p_household_id
              and step.id = p_entity_id
        );
    else
        select item.deleted_at
        into v_deleted_at
        from public.shopping_items as item
        where item.household_id = p_household_id
          and item.id = p_entity_id
        for update;

        if v_deleted_at is not null then
            return (
                select jsonb_build_object(
                    'status', 'already_deleted',
                    'entity_type', 'shopping_item',
                    'entity_id', item.id,
                    'household_id', item.household_id,
                    'server_revision', item.server_revision,
                    'deleted_at', item.deleted_at
                )
                from public.shopping_items as item
                where item.household_id = p_household_id
                  and item.id = p_entity_id
            );
        elsif v_deleted_at is null
            and not exists (
                select 1
                from public.shopping_items as item
                where item.household_id = p_household_id
                  and item.id = p_entity_id
            ) then
            raise exception 'entity unavailable' using errcode = 'P0001';
        end if;

        v_revision := public.sync_next_revision(p_household_id, 'shopping_item');
        v_deleted_at := now();
        update public.shopping_items
        set deleted_at = v_deleted_at,
            server_revision = v_revision
        where household_id = p_household_id
          and id = p_entity_id
          and deleted_at is null;

        return (
            select jsonb_build_object(
                'status', 'deleted',
                'entity_type', 'shopping_item',
                'entity_id', item.id,
                'household_id', item.household_id,
                'server_revision', item.server_revision,
                'deleted_at', item.deleted_at
            )
            from public.shopping_items as item
            where item.household_id = p_household_id
              and item.id = p_entity_id
        );
    end if;
end;
$$;

revoke execute on function public.sync_delete_entity(uuid, text, uuid) from public, anon;
grant execute on function public.sync_delete_entity(uuid, text, uuid) to authenticated;

create or replace function public.sync_pull_delta(
    p_household_id uuid,
    p_entity_type text,
    p_after_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_high_water bigint;
    v_minimum_valid bigint;
    v_entities jsonb;
begin
    perform public.sync_require_member(p_household_id);

    if p_entity_type not in ('todo', 'todo_step', 'shopping_item') then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;
    if p_after_revision is null or p_after_revision < 0 then
        raise exception 'invalid revision cursor' using errcode = 'P0001';
    end if;

    perform pg_advisory_xact_lock(
        hashtextextended(p_household_id::text || ':' || p_entity_type, 0)
    );

    select stream.high_water_revision, stream.minimum_valid_revision
    into v_high_water, v_minimum_valid
    from public.sync_streams as stream
    where stream.household_id = p_household_id
      and stream.entity_type = p_entity_type
    for update;

    if v_high_water is null then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;
    if p_after_revision > v_high_water
        or p_after_revision < v_minimum_valid then
        return jsonb_build_object(
            'status', 'cursor_expired',
            'entity_type', p_entity_type,
            'entities', '[]'::jsonb,
            'high_water_revision', v_high_water
        );
    end if;

    if p_entity_type = 'todo' then
        select coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'entity_type', 'todo',
                    'entity_id', todo.id,
                    'household_id', todo.household_id,
                    'server_revision', todo.server_revision,
                    'deleted_at', todo.deleted_at,
                    'fields', case
                        when todo.deleted_at is not null then null
                        else jsonb_build_object(
                            'title', todo.title,
                            'description', todo.description,
                            'favorite', todo.favorite,
                            'completed', (todo.completed_at is not null)
                        )
                    end
                )
                order by todo.server_revision, todo.id
            ),
            '[]'::jsonb
        )
        into v_entities
        from public.todos as todo
        where todo.household_id = p_household_id
          and todo.server_revision > p_after_revision;
    elsif p_entity_type = 'todo_step' then
        select coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'entity_type', 'todo_step',
                    'entity_id', step.id,
                    'household_id', step.household_id,
                    'server_revision', step.server_revision,
                    'deleted_at', step.deleted_at,
                    'fields', case
                        when step.deleted_at is not null then null
                        else jsonb_build_object(
                            'todo_id', step.todo_id,
                            'title', step.title,
                            'completed', step.completed,
                            'position', step.position
                        )
                    end
                )
                order by step.server_revision, step.id
            ),
            '[]'::jsonb
        )
        into v_entities
        from public.todo_steps as step
        where step.household_id = p_household_id
          and step.server_revision > p_after_revision;
    else
        select coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'entity_type', 'shopping_item',
                    'entity_id', item.id,
                    'household_id', item.household_id,
                    'server_revision', item.server_revision,
                    'deleted_at', item.deleted_at,
                    'fields', case
                        when item.deleted_at is not null then null
                        else jsonb_build_object(
                            'title', item.title,
                            'category_id', item.category_id,
                            'position', item.position,
                            'checked', item.checked
                        )
                    end
                )
                order by item.server_revision, item.id
            ),
            '[]'::jsonb
        )
        into v_entities
        from public.shopping_items as item
        where item.household_id = p_household_id
          and item.server_revision > p_after_revision;
    end if;

    return jsonb_build_object(
        'status', 'ok',
        'entity_type', p_entity_type,
        'entities', v_entities,
        'high_water_revision', v_high_water
    );
end;
$$;

revoke execute on function public.sync_pull_delta(uuid, text, bigint) from public, anon;
grant execute on function public.sync_pull_delta(uuid, text, bigint) to authenticated;

create or replace function public.sync_pull_snapshot(
    p_household_id uuid,
    p_entity_type text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
    v_high_water bigint;
    v_entities jsonb;
begin
    perform public.sync_require_member(p_household_id);

    if p_entity_type not in ('todo', 'todo_step', 'shopping_item') then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;

    perform pg_advisory_xact_lock(
        hashtextextended(p_household_id::text || ':' || p_entity_type, 0)
    );

    select stream.high_water_revision
    into v_high_water
    from public.sync_streams as stream
    where stream.household_id = p_household_id
      and stream.entity_type = p_entity_type
    for update;

    if v_high_water is null then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;

    if p_entity_type = 'todo' then
        select coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'entity_type', 'todo',
                    'entity_id', todo.id,
                    'household_id', todo.household_id,
                    'server_revision', todo.server_revision,
                    'deleted_at', null,
                    'fields', jsonb_build_object(
                        'title', todo.title,
                        'description', todo.description,
                        'favorite', todo.favorite,
                        'completed', (todo.completed_at is not null)
                    )
                )
                order by todo.id
            ),
            '[]'::jsonb
        )
        into v_entities
        from public.todos as todo
        where todo.household_id = p_household_id
          and todo.deleted_at is null;
    elsif p_entity_type = 'todo_step' then
        select coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'entity_type', 'todo_step',
                    'entity_id', step.id,
                    'household_id', step.household_id,
                    'server_revision', step.server_revision,
                    'deleted_at', null,
                    'fields', jsonb_build_object(
                        'todo_id', step.todo_id,
                        'title', step.title,
                        'completed', step.completed,
                        'position', step.position
                    )
                )
                order by step.id
            ),
            '[]'::jsonb
        )
        into v_entities
        from public.todo_steps as step
        where step.household_id = p_household_id
          and step.deleted_at is null;
    else
        select coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'entity_type', 'shopping_item',
                    'entity_id', item.id,
                    'household_id', item.household_id,
                    'server_revision', item.server_revision,
                    'deleted_at', null,
                    'fields', jsonb_build_object(
                        'title', item.title,
                        'category_id', item.category_id,
                        'position', item.position,
                        'checked', item.checked
                    )
                )
                order by item.id
            ),
            '[]'::jsonb
        )
        into v_entities
        from public.shopping_items as item
        where item.household_id = p_household_id
          and item.deleted_at is null;
    end if;

    return jsonb_build_object(
        'status', 'ok',
        'entity_type', p_entity_type,
        'entities', v_entities,
        'high_water_revision', v_high_water
    );
end;
$$;

revoke execute on function public.sync_pull_snapshot(uuid, text) from public, anon;
grant execute on function public.sync_pull_snapshot(uuid, text) to authenticated;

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
    v_purged bigint := 0;
begin
    if p_entity_type not in ('todo', 'todo_step', 'shopping_item') then
        raise exception 'invalid entity type' using errcode = 'P0001';
    end if;
    if p_retention is null or p_retention < interval '0 seconds' then
        raise exception 'invalid retention interval' using errcode = 'P0001';
    end if;

    if p_entity_type = 'todo' then
        get diagnostics v_purged = row_count;
        delete from public.todos
        where deleted_at is not null
          and deleted_at < now() - p_retention;
        get diagnostics v_purged = row_count;
    elsif p_entity_type = 'todo_step' then
        delete from public.todo_steps
        where deleted_at is not null
          and deleted_at < now() - p_retention;
        get diagnostics v_purged = row_count;
    else
        delete from public.shopping_items
        where deleted_at is not null
          and deleted_at < now() - p_retention;
        get diagnostics v_purged = row_count;
    end if;

    if v_purged > 0 then
        update public.sync_streams
        set minimum_valid_revision = high_water_revision
        where entity_type = p_entity_type;
    end if;

    return v_purged;
end;
$$;

revoke execute on function public.sync_prune_tombstones(text, interval) from public, anon, authenticated;
grant execute on function public.sync_prune_tombstones(text, interval) to service_role;

revoke insert, update, delete on table public.todos from authenticated;
revoke insert, update, delete on table public.todo_steps from authenticated;
revoke insert, update, delete on table public.shopping_items from authenticated;
