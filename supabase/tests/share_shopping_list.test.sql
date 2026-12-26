begin;

select plan(4);

insert into auth.users (id, email) values
  ('60000000-0000-0000-0000-000000000001', 'shopping-member@example.test'),
  ('60000000-0000-0000-0000-000000000002', 'shopping-outsider@example.test');

insert into public.households (id, name) values
  ('70000000-0000-0000-0000-000000000001', 'Shopping Household'),
  ('70000000-0000-0000-0000-000000000002', 'Other Household');

insert into public.household_members (household_id, slot_key, display_name, user_id) values
  ('70000000-0000-0000-0000-000000000001', 'member-a', 'Alex', '60000000-0000-0000-0000-000000000001'),
  ('70000000-0000-0000-0000-000000000002', 'member-a', 'Chris', '60000000-0000-0000-0000-000000000002');

insert into public.shopping_items (id, household_id, title, category_id, position) values
  ('80000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', 'Milk', 'groceries', 0),
  ('80000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-000000000001', 'Bread', 'groceries', 1),
  ('80000000-0000-0000-0000-000000000003', '70000000-0000-0000-0000-000000000001', 'Soap', 'hygiene', 0),
  ('80000000-0000-0000-0000-000000000004', '70000000-0000-0000-0000-000000000002', 'Coffee', 'groceries', 0);

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '60000000-0000-0000-0000-000000000001',
                  true);

select lives_ok(
  $$ select public.reorder_household_shopping_items(
       '70000000-0000-0000-0000-000000000001',
       'groceries',
       array[
         '80000000-0000-0000-0000-000000000002'::uuid,
         '80000000-0000-0000-0000-000000000001'::uuid
       ]) $$,
  'member can reorder the complete category set atomically'
);

select is(
  (select array_agg(id order by position)
   from public.shopping_items
   where household_id = '70000000-0000-0000-0000-000000000001'
     and category_id = 'groceries'),
  array[
    '80000000-0000-0000-0000-000000000002'::uuid,
    '80000000-0000-0000-0000-000000000001'::uuid
  ],
  'reorder updates only category positions'
);

select throws_ok(
  $$ select public.reorder_household_shopping_items(
       '70000000-0000-0000-0000-000000000001',
       'groceries',
       array[
         '80000000-0000-0000-0000-000000000001'::uuid
       ]) $$,
  'P0001',
  null,
  'incomplete category sets are rejected'
);

select throws_ok(
  $$ select public.reorder_household_shopping_items(
       '70000000-0000-0000-0000-000000000001',
       'groceries',
       array[
         '80000000-0000-0000-0000-000000000002'::uuid,
         '80000000-0000-0000-0000-000000000003'::uuid
       ]) $$,
  'P0001',
  null,
  'cross-category and cross-household ids are rejected'
);

select * from finish();
rollback;
