begin;

select plan(15);

insert into auth.users (id, email) values
  ('60000000-0000-0000-0000-000000000001', 'due-date-member@example.test');

insert into public.households (id, name) values
  ('70000000-0000-0000-0000-000000000001', 'Due Date Household');

insert into public.household_members (household_id, slot_key, display_name, user_id) values
  ('70000000-0000-0000-0000-000000000001', 'member-a', 'Alex', '60000000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '60000000-0000-0000-0000-000000000001',
                  true);

select is(
  (select public.sync_create_entity(
    '70000000-0000-0000-0000-000000000001',
    'todo',
    '62000000-0000-0000-0000-000000000001',
    '{"title":"Dated Todo","description":null,"favorite":false,"completed":false,"due_date":"2026-12-31"}'::jsonb
  )->>'status'),
  'created',
  'todo can be created with a due date'
);

select is(
  (select public.sync_create_entity(
    '70000000-0000-0000-0000-000000000001',
    'todo',
    '62000000-0000-0000-0000-000000000001',
    '{"title":"Dated Todo","description":null,"favorite":false,"completed":false,"due_date":"2026-12-31"}'::jsonb
  )->>'status'),
  'idempotent',
  'same create operation with due date is idempotent'
);

select is(
  (select public.sync_create_entity(
    '70000000-0000-0000-0000-000000000001',
    'todo',
    '62000000-0000-0000-0000-000000000001',
    '{"title":"Dated Todo","description":null,"favorite":false,"completed":false,"due_date":"2026-12-31"}'::jsonb
  )->'fields'->>'due_date'),
  '2026-12-31',
  'idempotent create response includes the stored due date'
);

select is(
  (select public.sync_create_entity(
    '70000000-0000-0000-0000-000000000001',
    'todo',
    '62000000-0000-0000-0000-000000000002',
    '{"title":"Undated Todo","description":null,"favorite":false,"completed":false}'::jsonb
  )->'fields'->'due_date'),
  'null'::jsonb,
  'create without due_date returns a null due_date field'
);

select is(
  (select public.sync_patch_entity(
    '70000000-0000-0000-0000-000000000001',
    'todo',
    (select (public.sync_create_entity(
      '70000000-0000-0000-0000-000000000001',
      'todo',
      '62000000-0000-0000-0000-000000000001',
      '{"title":"Dated Todo","description":null,"favorite":false,"completed":false,"due_date":"2026-12-31"}'::jsonb
    )->>'entity_id')::uuid),
    'due_date',
    '"2027-01-15"'::jsonb
  )->>'status'),
  'patched',
  'todo due date can be set through patch'
);

select is(
  (select public.sync_patch_entity(
    '70000000-0000-0000-0000-000000000001',
    'todo',
    (select (public.sync_create_entity(
      '70000000-0000-0000-0000-000000000001',
      'todo',
      '62000000-0000-0000-0000-000000000001',
      '{"title":"Dated Todo","description":null,"favorite":false,"completed":false,"due_date":"2026-12-31"}'::jsonb
    )->>'entity_id')::uuid),
    'due_date',
    '"2027-01-15"'::jsonb
  )->'fields'->>'due_date'),
  '2027-01-15',
  'patch response includes the updated due date'
);

select is(
  (select public.sync_patch_entity(
    '70000000-0000-0000-0000-000000000001',
    'todo',
    (select (public.sync_create_entity(
      '70000000-0000-0000-0000-000000000001',
      'todo',
      '62000000-0000-0000-0000-000000000001',
      '{"title":"Dated Todo","description":null,"favorite":false,"completed":false,"due_date":"2026-12-31"}'::jsonb
    )->>'entity_id')::uuid),
    'due_date',
    'null'::jsonb
  )->>'status'),
  'patched',
  'todo due date can be cleared through patch'
);

select is(
  (select public.sync_patch_entity(
    '70000000-0000-0000-0000-000000000001',
    'todo',
    (select (public.sync_create_entity(
      '70000000-0000-0000-0000-000000000001',
      'todo',
      '62000000-0000-0000-0000-000000000001',
      '{"title":"Dated Todo","description":null,"favorite":false,"completed":false,"due_date":"2026-12-31"}'::jsonb
    )->>'entity_id')::uuid),
    'due_date',
    'null'::jsonb
  )->'fields'->'due_date'),
  'null'::jsonb,
  'patch response returns a null due date after clearing'
);

select public.sync_create_entity(
  '70000000-0000-0000-0000-000000000001',
  'todo',
  '62000000-0000-0000-0000-000000000003',
  '{"title":"Delta Dated Todo","description":null,"favorite":false,"completed":false,"due_date":"2027-02-01"}'::jsonb
);

select ok(
  exists (
    select 1
    from jsonb_array_elements(
      public.sync_pull_delta(
        '70000000-0000-0000-0000-000000000001',
        'todo',
        0
      )->'entities'
    ) as entity
    where entity->'fields'->>'title' = 'Delta Dated Todo'
      and entity->'fields'->>'due_date' = '2027-02-01'
  ),
  'delta includes due_date for todo fields'
);

select ok(
  exists (
    select 1
    from jsonb_array_elements(
      public.sync_pull_snapshot(
        '70000000-0000-0000-0000-000000000001',
        'todo'
      )->'entities'
    ) as entity
    where entity->'fields'->>'title' = 'Delta Dated Todo'
      and entity->'fields'->>'due_date' = '2027-02-01'
  ),
  'snapshot includes due_date for todo fields'
);

select throws_ok(
  $$ select public.sync_create_entity(
       '70000000-0000-0000-0000-000000000001',
       'todo',
       '62000000-0000-0000-0000-000000000010',
       '{"title":"Unknown Field Todo","favorite":false,"completed":false,"priority":1}'::jsonb
     ) $$,
  'P0001',
  'invalid create fields',
  'todo create still rejects unknown fields'
);

select throws_ok(
  $$ select public.sync_create_entity(
       '70000000-0000-0000-0000-000000000001',
       'todo',
       '62000000-0000-0000-0000-000000000011',
       '{"title":"Malformed Due Date","favorite":false,"completed":false,"due_date":"31-12-2026"}'::jsonb
     ) $$,
  'P0001',
  'invalid due date',
  'todo create rejects a malformed due date format'
);

select throws_ok(
  $$ select public.sync_create_entity(
       '70000000-0000-0000-0000-000000000001',
       'todo',
       '62000000-0000-0000-0000-000000000012',
       '{"title":"Out Of Range Due Date","favorite":false,"completed":false,"due_date":"2026-02-30"}'::jsonb
     ) $$,
  'P0001',
  'invalid due date',
  'todo create rejects an out-of-range calendar date'
);

select throws_ok(
  $$ select public.sync_patch_entity(
       '70000000-0000-0000-0000-000000000001',
       'todo',
       (select (public.sync_create_entity(
         '70000000-0000-0000-0000-000000000001',
         'todo',
         '62000000-0000-0000-0000-000000000001',
         '{"title":"Dated Todo","description":null,"favorite":false,"completed":false,"due_date":"2026-12-31"}'::jsonb
       )->>'entity_id')::uuid),
       'priority',
       '1'::jsonb
     ) $$,
  'P0001',
  'invalid field',
  'todo patch still rejects unknown fields'
);

select throws_ok(
  $$ select public.sync_patch_entity(
       '70000000-0000-0000-0000-000000000001',
       'todo',
       (select (public.sync_create_entity(
         '70000000-0000-0000-0000-000000000001',
         'todo',
         '62000000-0000-0000-0000-000000000001',
         '{"title":"Dated Todo","description":null,"favorite":false,"completed":false,"due_date":"2026-12-31"}'::jsonb
       )->>'entity_id')::uuid),
       'due_date',
       '"not-a-date"'::jsonb
     ) $$,
  'P0001',
  'invalid field value',
  'todo patch rejects a malformed due date value'
);

select * from finish();
rollback;
