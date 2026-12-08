begin;

select plan(27);

insert into auth.users (id, email) values
  ('63000000-0000-0000-0000-000000000001', 'pruner@example.test');

insert into public.households (id, name) values
  ('64000000-0000-0000-0000-000000000001', 'Prune Household'),
  ('64000000-0000-0000-0000-000000000002', 'Untouched Household');

insert into public.household_members (household_id, slot_key, display_name, user_id) values
  ('64000000-0000-0000-0000-000000000001', 'slot-1', 'Pat',
   '63000000-0000-0000-0000-000000000001'),
  ('64000000-0000-0000-0000-000000000002', 'slot-1', 'Sam',
   '63000000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '63000000-0000-0000-0000-000000000001',
                  true);

-- Prune Household: a deleted todo with a step, a todo whose step is deleted
-- individually, and a deleted shopping item.
select set_config('pruning.todo_a', (
  select public.sync_create_entity(
    '64000000-0000-0000-0000-000000000001',
    'todo',
    '65000000-0000-0000-0000-000000000101',
    '{"title":"Todo A","description":null,"favorite":false,"completed":false}'::jsonb
  )->>'entity_id'
), true);

select public.sync_create_entity(
  '64000000-0000-0000-0000-000000000001',
  'todo_step',
  '65000000-0000-0000-0000-000000000102',
  jsonb_build_object(
    'todo_id', current_setting('pruning.todo_a')::uuid,
    'title', 'Step A1',
    'completed', false,
    'position', 0
  )
);

select set_config('pruning.todo_b', (
  select public.sync_create_entity(
    '64000000-0000-0000-0000-000000000001',
    'todo',
    '65000000-0000-0000-0000-000000000103',
    '{"title":"Todo B","description":null,"favorite":false,"completed":false}'::jsonb
  )->>'entity_id'
), true);

select set_config('pruning.step_b1', (
  select public.sync_create_entity(
    '64000000-0000-0000-0000-000000000001',
    'todo_step',
    '65000000-0000-0000-0000-000000000104',
    jsonb_build_object(
      'todo_id', current_setting('pruning.todo_b')::uuid,
      'title', 'Step B1',
      'completed', false,
      'position', 0
    )
  )->>'entity_id'
), true);

select set_config('pruning.shopping_s1', (
  select public.sync_create_entity(
    '64000000-0000-0000-0000-000000000001',
    'shopping_item',
    '65000000-0000-0000-0000-000000000105',
    '{"title":"Shopping S1","category_id":"groceries","position":0,"checked":false}'::jsonb
  )->>'entity_id'
), true);

select public.sync_delete_entity(
  '64000000-0000-0000-0000-000000000001',
  'todo',
  current_setting('pruning.todo_a')::uuid
);

select public.sync_delete_entity(
  '64000000-0000-0000-0000-000000000001',
  'todo_step',
  current_setting('pruning.step_b1')::uuid
);

select public.sync_delete_entity(
  '64000000-0000-0000-0000-000000000001',
  'shopping_item',
  current_setting('pruning.shopping_s1')::uuid
);

-- Untouched Household: a fresh tombstone that must survive pruning.
select set_config('pruning.todo_c', (
  select public.sync_create_entity(
    '64000000-0000-0000-0000-000000000002',
    'todo',
    '65000000-0000-0000-0000-000000000201',
    '{"title":"Todo C","description":null,"favorite":false,"completed":false}'::jsonb
  )->>'entity_id'
), true);

select public.sync_delete_entity(
  '64000000-0000-0000-0000-000000000002',
  'todo',
  current_setting('pruning.todo_c')::uuid
);

-- 1. Fresh tombstones are not old enough to prune.
set local role service_role;
select is(
  (select public.sync_prune_tombstones('todo', interval '1 hour')),
  0::bigint,
  'fresh tombstones are not pruned'
);

-- 2. A prune that removes nothing does not advance the minimum.
reset role;
select is(
  (select minimum_valid_revision
   from public.sync_streams
   where household_id = '64000000-0000-0000-0000-000000000001'
     and entity_type = 'todo'),
  0::bigint,
  'a no-op prune leaves the todo minimum unchanged'
);

-- Backdate the Prune Household tombstones. The test runs as the owning role.
update public.todos
set deleted_at = now() - interval '2 hours'
where household_id = '64000000-0000-0000-0000-000000000001'
  and title = 'Todo A';

update public.todo_steps
set deleted_at = now() - interval '2 hours'
where household_id = '64000000-0000-0000-0000-000000000001'
  and title in ('Step A1', 'Step B1');

update public.shopping_items
set deleted_at = now() - interval '2 hours'
where household_id = '64000000-0000-0000-0000-000000000001'
  and title = 'Shopping S1';

-- Give the untouched Household a non-zero minimum so the isolation check is real.
update public.sync_streams
set minimum_valid_revision = 1
where household_id = '64000000-0000-0000-0000-000000000002'
  and entity_type = 'todo';

-- 3. Shopping tombstones are pruned.
set local role service_role;
select is(
  (select public.sync_prune_tombstones('shopping_item', interval '1 hour')),
  1::bigint,
  'expired shopping item tombstones are pruned'
);

reset role;

-- 4. The expired shopping row is gone.
select is(
  (select count(*)::integer
   from public.shopping_items
   where title = 'Shopping S1'),
  0,
  'the pruned shopping row is removed'
);

-- 5. Only that Household's shopping stream advances.
select is(
  (select minimum_valid_revision
   from public.sync_streams
   where household_id = '64000000-0000-0000-0000-000000000001'
     and entity_type = 'shopping_item'),
  (select high_water_revision
   from public.sync_streams
   where household_id = '64000000-0000-0000-0000-000000000001'
     and entity_type = 'shopping_item'),
  'shopping prune advances the shopping minimum to its high water'
);

-- 6. Other entity streams are untouched.
select is(
  (select minimum_valid_revision
   from public.sync_streams
   where household_id = '64000000-0000-0000-0000-000000000001'
     and entity_type = 'todo'),
  0::bigint,
  'shopping prune leaves the todo stream valid'
);

-- 7. The untouched Household keeps its shopping minimum.
select is(
  (select minimum_valid_revision
   from public.sync_streams
   where household_id = '64000000-0000-0000-0000-000000000002'
     and entity_type = 'shopping_item'),
  0::bigint,
  'an unaffected Household keeps its shopping minimum'
);

-- 8. Todo tombstones are pruned.
set local role service_role;
select is(
  (select public.sync_prune_tombstones('todo', interval '1 hour')),
  1::bigint,
  'expired todo tombstones are pruned'
);

reset role;

-- 9. The pruned todo is gone.
select is(
  (select count(*)::integer
   from public.todos
   where title = 'Todo A'),
  0,
  'the pruned todo row is removed'
);

-- 10. Its step rows are removed by the foreign-key cascade.
select is(
  (select count(*)::integer
   from public.todo_steps
   where title = 'Step A1'),
  0,
  'cascaded step tombstones are removed with their todo'
);

-- 11. An individually deleted step of a live todo is not cascaded.
select is(
  (select count(*)::integer
   from public.todo_steps
   where title = 'Step B1'),
  1,
  'a step tombstone under a live todo is retained by a todo prune'
);

-- 12. The todo stream advances for the affected Household.
select is(
  (select minimum_valid_revision
   from public.sync_streams
   where household_id = '64000000-0000-0000-0000-000000000001'
     and entity_type = 'todo'),
  (select high_water_revision
   from public.sync_streams
   where household_id = '64000000-0000-0000-0000-000000000001'
     and entity_type = 'todo'),
  'todo prune advances the todo minimum to its high water'
);

-- 13. The cascaded step stream is invalidated too.
select is(
  (select minimum_valid_revision
   from public.sync_streams
   where household_id = '64000000-0000-0000-0000-000000000001'
     and entity_type = 'todo_step'),
  (select high_water_revision
   from public.sync_streams
   where household_id = '64000000-0000-0000-0000-000000000001'
     and entity_type = 'todo_step'),
  'todo prune invalidates the cascaded todo_step stream'
);

-- 14. The untouched Household keeps its minimum.
select is(
  (select minimum_valid_revision
   from public.sync_streams
   where household_id = '64000000-0000-0000-0000-000000000002'
     and entity_type = 'todo'),
  1::bigint,
  'an unaffected Household keeps its todo minimum'
);

-- 15. The untouched Household keeps its tombstone.
select is(
  (select count(*)::integer
   from public.todos
   where title = 'Todo C'),
  1,
  'an unaffected Household keeps its tombstone'
);

-- 16. Individually expired step tombstones are pruned.
set local role service_role;
select is(
  (select public.sync_prune_tombstones('todo_step', interval '1 hour')),
  1::bigint,
  'expired todo step tombstones are pruned'
);

reset role;

-- 17. The individually deleted step is gone.
select is(
  (select count(*)::integer
   from public.todo_steps
   where title = 'Step B1'),
  0,
  'the pruned todo step row is removed'
);

-- 18. The step stream stays at its high water.
select is(
  (select minimum_valid_revision
   from public.sync_streams
   where household_id = '64000000-0000-0000-0000-000000000001'
     and entity_type = 'todo_step'),
  (select high_water_revision
   from public.sync_streams
   where household_id = '64000000-0000-0000-0000-000000000001'
     and entity_type = 'todo_step'),
  'step prune keeps the todo_step minimum at its high water'
);

-- 19. The untouched Household keeps its step minimum.
select is(
  (select minimum_valid_revision
   from public.sync_streams
   where household_id = '64000000-0000-0000-0000-000000000002'
     and entity_type = 'todo_step'),
  0::bigint,
  'an unaffected Household keeps its todo_step minimum'
);

select set_config('pruning.h1_todo_high_water', (
  select high_water_revision::text
  from public.sync_streams
  where household_id = '64000000-0000-0000-0000-000000000001'
    and entity_type = 'todo'
), true);

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '63000000-0000-0000-0000-000000000001',
                  true);

-- 20. A stale cursor must be told to snapshot.
select is(
  (select public.sync_pull_delta(
    '64000000-0000-0000-0000-000000000001',
    'todo',
    0
  )->>'status'),
  'cursor_expired',
  'a stale cursor receives cursor_expired after pruning'
);

-- 21. A current cursor still pulls.
select is(
  (select public.sync_pull_delta(
    '64000000-0000-0000-0000-000000000001',
    'todo',
    current_setting('pruning.h1_todo_high_water')::bigint
  )->>'status'),
  'ok',
  'a current cursor still receives ok after pruning'
);

-- 22. And it sees no rows below its cursor.
select is(
  (select jsonb_array_length(
    public.sync_pull_delta(
      '64000000-0000-0000-0000-000000000001',
      'todo',
      current_setting('pruning.h1_todo_high_water')::bigint
    )->'entities'
  )),
  0,
  'a current cursor receives no pruned rows'
);

-- 23. Pruning is idempotent.
set local role service_role;
select is(
  (select public.sync_prune_tombstones('todo', interval '1 hour')),
  0::bigint,
  'a second prune is idempotent'
);

-- 24. The current cursor is still valid after the repeat.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '63000000-0000-0000-0000-000000000001',
                  true);
select is(
  (select public.sync_pull_delta(
    '64000000-0000-0000-0000-000000000001',
    'todo',
    current_setting('pruning.h1_todo_high_water')::bigint
  )->>'status'),
  'ok',
  'a repeat prune does not invalidate a current cursor'
);

-- 25. Authenticated callers cannot prune.
select throws_ok(
  $$ select public.sync_prune_tombstones('todo', interval '1 hour') $$,
  '42501',
  null,
  'authenticated callers cannot execute pruning'
);

-- 26. Unknown entity types are rejected.
reset role;
set local role service_role;
select throws_ok(
  $$ select public.sync_prune_tombstones('unknown', interval '1 hour') $$,
  'P0001',
  'invalid entity type',
  'unknown entity types are rejected'
);

-- 27. Negative retention is rejected.
select throws_ok(
  $$ select public.sync_prune_tombstones('todo', interval '-1 hour') $$,
  'P0001',
  'invalid retention interval',
  'negative retention is rejected'
);

reset role;

select * from finish();
rollback;
