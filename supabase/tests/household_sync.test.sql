begin;

select plan(33);

insert into auth.users (id, email) values
  ('60000000-0000-0000-0000-000000000001', 'sync-member-one@example.test'),
  ('60000000-0000-0000-0000-000000000002', 'sync-member-two@example.test'),
  ('60000000-0000-0000-0000-000000000003', 'sync-outsider@example.test');

insert into public.households (id, name) values
  ('61000000-0000-0000-0000-000000000001', 'Sync Household'),
  ('61000000-0000-0000-0000-000000000002', 'Other Household');

insert into public.household_members (household_id, slot_key, display_name, user_id) values
  ('61000000-0000-0000-0000-000000000001', 'slot-1', 'Alex', '60000000-0000-0000-0000-000000000001'),
  ('61000000-0000-0000-0000-000000000001', 'slot-2', 'Bea', '60000000-0000-0000-0000-000000000002'),
  ('61000000-0000-0000-0000-000000000002', 'slot-1', 'Chris', '60000000-0000-0000-0000-000000000003');

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '60000000-0000-0000-0000-000000000001',
                  true);

select is(
  (select public.sync_create_entity(
    '61000000-0000-0000-0000-000000000001',
    'todo',
    '62000000-0000-0000-0000-000000000001',
    '{"title":"Sync Todo","description":"Initial note","favorite":false,"completed":false}'::jsonb
  )->>'status'),
  'created',
  'a Household member can create a todo'
);

select throws_ok(
  $$ select public.sync_create_entity(
       '61000000-0000-0000-0000-000000000001',
       'todo_step',
       '62000000-0000-0000-0000-000000000010',
       '{"todo_id":"30000000-0000-0000-0000-000000000099","title":"Missing Parent","completed":false,"position":0}'::jsonb
     ) $$,
  'P0001',
  'todo parent unavailable',
  'todo step cannot reference a missing todo'
);

select is(
  (select public.sync_create_entity(
    '61000000-0000-0000-0000-000000000001',
    'todo_step',
    '62000000-0000-0000-0000-000000000011',
    jsonb_build_object(
      'todo_id',
      (select (public.sync_create_entity(
        '61000000-0000-0000-0000-000000000001',
        'todo',
        '62000000-0000-0000-0000-000000000001',
        '{"title":"Sync Todo","description":"Initial note","favorite":false,"completed":false}'::jsonb
      )->>'entity_id')::uuid),
      'title', 'First Step',
      'completed', false,
      'position', 0
    )
  )->>'status'),
  'created',
  'todo step creates under an active same-Household todo'
);

select is(
  (select public.sync_patch_entity(
    '61000000-0000-0000-0000-000000000001',
    'todo_step',
    (select (public.sync_create_entity(
      '61000000-0000-0000-0000-000000000001',
      'todo_step',
      '62000000-0000-0000-0000-000000000011',
      jsonb_build_object(
        'todo_id',
        (select (public.sync_create_entity(
          '61000000-0000-0000-0000-000000000001',
          'todo',
          '62000000-0000-0000-0000-000000000001',
          '{"title":"Sync Todo","description":"Initial note","favorite":false,"completed":false}'::jsonb
        )->>'entity_id')::uuid),
        'title', 'First Step',
        'completed', false,
        'position', 0
      )
    )->>'entity_id')::uuid),
    'title',
    '"Patched Step"'::jsonb
  )->>'status'),
  'patched',
  'todo step title can be patched'
);

select is(
  (select public.sync_create_entity(
    '61000000-0000-0000-0000-000000000001',
    'shopping_item',
    '62000000-0000-0000-0000-000000000020',
    '{"title":"Milk","category_id":"groceries","position":0,"checked":false}'::jsonb
  )->>'status'),
  'created',
  'shopping item can be created'
);

select is(
  (select public.sync_patch_entity(
    '61000000-0000-0000-0000-000000000001',
    'shopping_item',
    (select (public.sync_create_entity(
      '61000000-0000-0000-0000-000000000001',
      'shopping_item',
      '62000000-0000-0000-0000-000000000020',
      '{"title":"Milk","category_id":"groceries","position":0,"checked":false}'::jsonb
    )->>'entity_id')::uuid),
    'checked',
    'true'::jsonb
  )->>'status'),
  'patched',
  'shopping item checked state can be patched'
);

select is(
  (select public.sync_create_entity(
    '61000000-0000-0000-0000-000000000001',
    'todo',
    '62000000-0000-0000-0000-000000000001',
    '{"title":"Sync Todo","description":"Initial note","favorite":false,"completed":false}'::jsonb
  )->>'status'),
  'idempotent',
  'same create operation and payload is idempotent'
);

select throws_ok(
  $$ select public.sync_create_entity(
       '61000000-0000-0000-0000-000000000001',
       'todo',
       '62000000-0000-0000-0000-000000000001',
       '{"title":"Changed retry","favorite":false}'::jsonb
     ) $$,
  'P0001',
  'operation id reused with changed payload',
  'create operation reuse with changed payload is rejected'
);

select is(
  ((select public.sync_patch_entity(
      '61000000-0000-0000-0000-000000000001',
      'todo',
      (select (public.sync_create_entity(
        '61000000-0000-0000-0000-000000000001',
        'todo',
        '62000000-0000-0000-0000-000000000002',
        '{"title":"Second Todo","favorite":false,"completed":false}'::jsonb
      )->>'entity_id')::uuid),
      'title',
      '"Patched Title"'::jsonb
    )->'fields')->>'title'),
  'Patched Title',
  'patch changes one allowed todo field'
);

select is(
  ((select public.sync_create_entity(
      '61000000-0000-0000-0000-000000000001',
      'todo',
      '62000000-0000-0000-0000-000000000001',
      '{"title":"Sync Todo","description":"Initial note","favorite":false,"completed":false}'::jsonb
    )->'fields')->>'description'),
  'Initial note',
  'create retry returns the original canonical state'
);

select is(
  (select public.sync_patch_entity(
    '61000000-0000-0000-0000-000000000001',
    'todo',
    (select (public.sync_create_entity(
      '61000000-0000-0000-0000-000000000001',
      'todo',
      '62000000-0000-0000-0000-000000000001',
      '{"title":"Sync Todo","description":"Initial note","favorite":false,"completed":false}'::jsonb
    )->>'entity_id')::uuid),
    'favorite',
    'true'::jsonb
  )->>'status'),
  'patched',
  'Household member can patch favorite'
);

select is(
  (select public.sync_pull_delta(
    '61000000-0000-0000-0000-000000000001',
    'todo',
    0
  )->>'status'),
  'ok',
  'delta pull accepts a valid cursor'
);

select ok(
  ((select public.sync_pull_delta(
    '61000000-0000-0000-0000-000000000001',
    'todo',
    0
  )->'entities'->0->>'server_revision')::bigint >= 1),
  'delta includes server revisions'
);

select is(
  (select public.sync_delete_entity(
    '61000000-0000-0000-0000-000000000001',
    'todo',
    (select (public.sync_create_entity(
      '61000000-0000-0000-0000-000000000001',
      'todo',
      '62000000-0000-0000-0000-000000000001',
      '{"title":"Sync Todo","description":"Initial note","favorite":false,"completed":false}'::jsonb
    )->>'entity_id')::uuid)
  )->>'status'),
  'deleted',
  'Household member can delete a todo'
);

select is(
  (select public.sync_delete_entity(
    '61000000-0000-0000-0000-000000000001',
    'todo',
    (select (public.sync_create_entity(
      '61000000-0000-0000-0000-000000000001',
      'todo',
      '62000000-0000-0000-0000-000000000001',
      '{"title":"Sync Todo","description":"Initial note","favorite":false,"completed":false}'::jsonb
    )->>'entity_id')::uuid)
  )->>'status'),
  'already_deleted',
  'repeated todo delete is stable'
);

select is(
  (select jsonb_array_length(
    public.sync_pull_snapshot(
      '61000000-0000-0000-0000-000000000001',
      'todo_step'
    )->'entities'
  )),
  0,
  'todo deletion tombstones its live todo steps'
);

select is(
  (select public.sync_delete_entity(
    '61000000-0000-0000-0000-000000000001',
    'shopping_item',
    (select (public.sync_create_entity(
      '61000000-0000-0000-0000-000000000001',
      'shopping_item',
      '62000000-0000-0000-0000-000000000020',
      '{"title":"Milk","category_id":"groceries","position":0,"checked":false}'::jsonb
    )->>'entity_id')::uuid)
  )->>'status'),
  'deleted',
  'shopping item can be deleted'
);

select is(
  (select public.sync_delete_entity(
    '61000000-0000-0000-0000-000000000001',
    'shopping_item',
    (select (public.sync_create_entity(
      '61000000-0000-0000-0000-000000000001',
      'shopping_item',
      '62000000-0000-0000-0000-000000000020',
      '{"title":"Milk","category_id":"groceries","position":0,"checked":false}'::jsonb
    )->>'entity_id')::uuid)
  )->>'status'),
  'already_deleted',
  'repeated shopping item delete is stable'
);

select is(
  (select jsonb_array_length(
    public.sync_pull_snapshot(
      '61000000-0000-0000-0000-000000000001',
      'shopping_item'
    )->'entities'
  )),
  0,
  'shopping snapshot excludes deleted items'
);

select is(
  (select jsonb_array_length(
    public.sync_pull_snapshot(
      '61000000-0000-0000-0000-000000000001',
      'todo'
    )->'entities'
  )),
  1,
  'snapshot contains only live todo rows'
);

select is(
  (select jsonb_array_length(
    public.sync_pull_delta(
      '61000000-0000-0000-0000-000000000001',
      'todo',
      0
    )->'entities'
  )),
  2,
  'delta includes changed live and tombstone rows'
);

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '60000000-0000-0000-0000-000000000002',
                  true);

select is(
  (select public.sync_patch_entity(
    '61000000-0000-0000-0000-000000000001',
    'todo',
    (select (public.sync_create_entity(
      '61000000-0000-0000-0000-000000000001',
      'todo',
      '62000000-0000-0000-0000-000000000002',
      '{"title":"Second Todo","favorite":false,"completed":false}'::jsonb
    )->>'entity_id')::uuid),
    'title',
    '"Member Two Edit"'::jsonb
  )->>'status'),
  'patched',
  'every Household member has equal mutation rights'
);

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '60000000-0000-0000-0000-000000000001',
                  true);

select is(
  (select (public.sync_create_entity(
    '61000000-0000-0000-0000-000000000001',
    'todo',
    '62000000-0000-0000-0000-000000000030',
    '{"title":"Timestamp Todo","description":null,"favorite":false,"completed":false,"created_at":"2026-12-01T08:30:00.000Z"}'::jsonb
  )->'fields'->>'created_at')::timestamptz),
  '2026-12-01T08:30:00.000Z'::timestamptz,
  'create stores and returns the todo created_at'
);

select is(
  (select (public.sync_create_entity(
    '61000000-0000-0000-0000-000000000001',
    'shopping_item',
    '62000000-0000-0000-0000-000000000031',
    '{"title":"Timestamp Milk","category_id":"groceries","position":0,"checked":false,"created_at":"2026-11-15T09:00:00.000Z"}'::jsonb
  )->'fields'->>'created_at')::timestamptz),
  '2026-11-15T09:00:00.000Z'::timestamptz,
  'create stores and returns the shopping item created_at'
);

select ok(
  (select (public.sync_create_entity(
    '61000000-0000-0000-0000-000000000001',
    'todo',
    '62000000-0000-0000-0000-000000000032',
    jsonb_build_object(
      'title', 'Future Todo',
      'favorite', false,
      'completed', false,
      'created_at', (now() + interval '1 day')::text
    )
  )->'fields'->>'created_at')::timestamptz <= now()),
  'future created_at is clamped to server now'
);

select ok(
  (
    with created as (
      select public.sync_create_entity(
        '61000000-0000-0000-0000-000000000001',
        'todo',
        '62000000-0000-0000-0000-000000000033',
        '{"title":"Invalid Timestamp","favorite":false,"completed":false,"created_at":"not-a-timestamp"}'::jsonb
      ) as result
    )
    select (result->>'status') = 'created'
       and (result->'fields'->>'created_at') is not null
    from created
  ),
  'invalid created_at falls back to now without blocking the create'
);

select ok(
  exists (
    select 1
    from jsonb_array_elements(
      public.sync_pull_delta(
        '61000000-0000-0000-0000-000000000001',
        'todo',
        0
      )->'entities'
    ) as entity
    where entity->'fields'->>'title' = 'Timestamp Todo'
      and (entity->'fields'->>'created_at')::timestamptz = '2026-12-01T08:30:00.000Z'::timestamptz
  ),
  'delta payload includes the todo created_at'
);

select ok(
  exists (
    select 1
    from jsonb_array_elements(
      public.sync_pull_snapshot(
        '61000000-0000-0000-0000-000000000001',
        'shopping_item'
      )->'entities'
    ) as entity
    where entity->'fields'->>'title' = 'Timestamp Milk'
      and (entity->'fields'->>'created_at')::timestamptz = '2026-11-15T09:00:00.000Z'::timestamptz
  ),
  'snapshot payload includes the shopping item created_at'
);

select throws_ok(
  $$ select public.sync_patch_entity(
       '61000000-0000-0000-0000-000000000001',
       'todo',
       (select (public.sync_create_entity(
         '61000000-0000-0000-0000-000000000001',
         'todo',
         '62000000-0000-0000-0000-000000000030',
         '{"title":"Timestamp Todo","description":null,"favorite":false,"completed":false,"created_at":"2026-12-01T08:30:00.000Z"}'::jsonb
       )->>'entity_id')::uuid),
       'created_at',
       '"2020-01-01T00:00:00Z"'::jsonb
     ) $$,
  'P0001',
  'invalid field',
  'created_at is immutable outside create'
);

select throws_ok(
  $$ select public.sync_create_entity(
       '61000000-0000-0000-0000-000000000001',
       'todo_step',
       '62000000-0000-0000-0000-000000000035',
       jsonb_build_object(
         'todo_id',
         (select (public.sync_create_entity(
           '61000000-0000-0000-0000-000000000001',
           'todo',
           '62000000-0000-0000-0000-000000000002',
           '{"title":"Second Todo","favorite":false,"completed":false}'::jsonb
         )->>'entity_id')::uuid),
         'title', 'Timestamp Step',
         'completed', false,
         'position', 0,
         'created_at', '2026-12-01T08:30:00.000Z'
       )
     ) $$,
  'P0001',
  'invalid create fields',
  'todo step create rejects a created_at field'
);

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '60000000-0000-0000-0000-000000000003',
                  true);

select throws_ok(
  $$ select public.sync_create_entity(
       '61000000-0000-0000-0000-000000000001',
       'todo',
       '62000000-0000-0000-0000-000000000003',
       '{"title":"Outsider Todo","favorite":false,"completed":false}'::jsonb
     ) $$,
  'P0001',
  'household unavailable',
  'outsider cannot create a Household todo'
);

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '60000000-0000-0000-0000-000000000001',
                  true);

select throws_ok(
  $$ insert into public.todos (household_id, title)
     values ('61000000-0000-0000-0000-000000000001', 'Direct Todo') $$,
  '42501',
  null,
  'authenticated direct todo inserts are denied'
);

reset role;
set local role anon;

select throws_ok(
  $$ select public.sync_create_entity(
       '61000000-0000-0000-0000-000000000001',
       'todo',
       '62000000-0000-0000-0000-000000000004',
       '{"title":"Anonymous Todo","favorite":false,"completed":false}'::jsonb
     ) $$,
  '42501',
  null,
  'anonymous callers cannot execute sync create'
);

reset role;

select * from finish();
rollback;
