begin;

select plan(15);

insert into auth.users (id, email) values
  ('66000000-0000-0000-0000-000000000001', 'create-pruner@example.test');

insert into public.households (id, name) values
  ('67000000-0000-0000-0000-000000000001', 'Create Prune Household'),
  ('67000000-0000-0000-0000-000000000002', 'Create Prune Untouched Household');

insert into public.household_members (household_id, slot_key, display_name, user_id) values
  ('67000000-0000-0000-0000-000000000001', 'slot-1', 'Pat',
   '66000000-0000-0000-0000-000000000001'),
  ('67000000-0000-0000-0000-000000000002', 'slot-1', 'Sam',
   '66000000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '66000000-0000-0000-0000-000000000001',
                  true);

-- Prune Household: one todo, one step, one shopping item.
select set_config('create_pruning.todo_a', (
  select public.sync_create_entity(
    '67000000-0000-0000-0000-000000000001',
    'todo',
    '68000000-0000-0000-0000-000000000101',
    '{"title":"Create Todo A","description":null,"favorite":false,"completed":false}'::jsonb
  )->>'entity_id'
), true);

select public.sync_create_entity(
  '67000000-0000-0000-0000-000000000001',
  'todo_step',
  '68000000-0000-0000-0000-000000000102',
  jsonb_build_object(
    'todo_id', current_setting('create_pruning.todo_a')::uuid,
    'title', 'Create Step A1',
    'completed', false,
    'position', 0
  )
);

select public.sync_create_entity(
  '67000000-0000-0000-0000-000000000001',
  'shopping_item',
  '68000000-0000-0000-0000-000000000103',
  '{"title":"Create Shopping S1","category_id":"groceries","position":0,"checked":false}'::jsonb
);

-- Untouched Household: a todo receipt that must survive a Household-scoped prune.
select public.sync_create_entity(
  '67000000-0000-0000-0000-000000000002',
  'todo',
  '68000000-0000-0000-0000-000000000201',
  '{"title":"Create Todo B","description":null,"favorite":false,"completed":false}'::jsonb
);

-- 1. Fresh receipts are not old enough to prune.
set local role service_role;
select is(
  (select public.sync_prune_create_operations('todo', interval '1 hour')),
  0::bigint,
  'fresh create operations are not pruned'
);

-- 2. A no-op prune keeps the receipt.
reset role;
select is(
  (select count(*)::integer
   from public.sync_create_operations
   where household_id = '67000000-0000-0000-0000-000000000001'
     and entity_type = 'todo'),
  1,
  'a no-op prune keeps the create operation receipt'
);

-- Backdate only the Prune Household todo receipt.
update public.sync_create_operations
set created_at = now() - interval '2 hours'
where household_id = '67000000-0000-0000-0000-000000000001'
  and entity_type = 'todo';

-- 3. Expired todo receipts are pruned.
set local role service_role;
select is(
  (select public.sync_prune_create_operations('todo', interval '1 hour')),
  1::bigint,
  'expired todo create operations are pruned'
);

-- 4. The expired receipt is gone.
reset role;
select is(
  (select count(*)::integer
   from public.sync_create_operations
   where household_id = '67000000-0000-0000-0000-000000000001'
     and entity_type = 'todo'),
  0,
  'the pruned todo create operation is removed'
);

-- 5. Receipts for other entity types in the same Household are kept.
select is(
  (select count(*)::integer
   from public.sync_create_operations
   where household_id = '67000000-0000-0000-0000-000000000001'
     and entity_type = 'shopping_item'),
  1,
  'a todo prune keeps shopping create operations'
);

-- 6. Receipts in other Households are kept.
select is(
  (select count(*)::integer
   from public.sync_create_operations
   where household_id = '67000000-0000-0000-0000-000000000002'
     and entity_type = 'todo'),
  1,
  'an unaffected Household keeps its create operations'
);

-- 7. Create-operation pruning does not invalidate sync cursors.
set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '66000000-0000-0000-0000-000000000001',
                  true);
select is(
  (select public.sync_pull_delta(
    '67000000-0000-0000-0000-000000000001',
    'todo',
    0
  )->>'status'),
  'ok',
  'create operation pruning leaves the todo stream valid'
);

-- 8. A retained receipt still makes a retried create idempotent.
select is(
  (select public.sync_create_entity(
    '67000000-0000-0000-0000-000000000001',
    'shopping_item',
    '68000000-0000-0000-0000-000000000103',
    '{"title":"Create Shopping S1","category_id":"groceries","position":0,"checked":false}'::jsonb
  )->>'status'),
  'idempotent',
  'a retained create operation still returns the original entity'
);

-- 9. The retry did not duplicate the shopping item.
reset role;
select is(
  (select count(*)::integer
   from public.shopping_items
   where household_id = '67000000-0000-0000-0000-000000000001'
     and title = 'Create Shopping S1'),
  1,
  'the retained receipt prevents a duplicate create'
);

-- 10. Pruning is idempotent.
set local role service_role;
select is(
  (select public.sync_prune_create_operations('todo', interval '1 hour')),
  0::bigint,
  'a second create operation prune is idempotent'
);

-- 11. Repeating the prune removes nothing else.
reset role;
select is(
  (select count(*)::integer
   from public.sync_create_operations
   where household_id = '67000000-0000-0000-0000-000000000001'
     and entity_type = 'shopping_item'),
  1,
  'a repeat prune keeps unexpired receipts'
);

-- 12. Authenticated callers cannot prune.
set local role authenticated;
select throws_ok(
  $$ select public.sync_prune_create_operations('todo', interval '1 hour') $$,
  '42501',
  null,
  'authenticated callers cannot execute create operation pruning'
);

-- 13. Unknown entity types are rejected.
reset role;
set local role service_role;
select throws_ok(
  $$ select public.sync_prune_create_operations('unknown', interval '1 hour') $$,
  'P0001',
  'invalid entity type',
  'unknown entity types are rejected'
);

-- 14. A null retention is rejected.
select throws_ok(
  $$ select public.sync_prune_create_operations('todo', null::interval) $$,
  'P0001',
  'invalid retention interval',
  'a null retention is rejected'
);

-- 15. Negative retention is rejected.
select throws_ok(
  $$ select public.sync_prune_create_operations('todo', interval '-1 hour') $$,
  'P0001',
  'invalid retention interval',
  'negative retention is rejected'
);

reset role;

select * from finish();
rollback;
