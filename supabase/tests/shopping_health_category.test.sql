begin;

select plan(4);

insert into auth.users (id, email) values
  ('60000000-0000-0000-0000-000000000001', 'health-category-member@example.test');

insert into public.households (id, name) values
  ('70000000-0000-0000-0000-000000000001', 'Health Household');

insert into public.household_members (household_id, slot_key, display_name, user_id) values
  ('70000000-0000-0000-0000-000000000001', 'member-a', 'Alex', '60000000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '60000000-0000-0000-0000-000000000001',
                  true);

select is(
  (select public.sync_create_entity(
    '70000000-0000-0000-0000-000000000001',
    'shopping_item',
    '62000000-0000-0000-0000-000000000001',
    '{"title":"Vitamin D","category_id":"health","position":0,"checked":false}'::jsonb
  )->>'status'),
  'created',
  'health shopping items can be created through sync'
);

select is(
  (select public.sync_patch_entity(
    '70000000-0000-0000-0000-000000000001',
    'shopping_item',
    (select (public.sync_create_entity(
      '70000000-0000-0000-0000-000000000001',
      'shopping_item',
      '62000000-0000-0000-0000-000000000002',
      '{"title":"Bandages","category_id":"groceries","position":0,"checked":false}'::jsonb
    )->>'entity_id')::uuid),
    'category_id',
    '"health"'::jsonb
  )->>'status'),
  'patched',
  'shopping items can be patched to the health category'
);

select lives_ok(
  $$ select public.reorder_household_shopping_items(
       '70000000-0000-0000-0000-000000000001',
       'health',
       (select array_agg(id order by id)
        from public.shopping_items
        where household_id = '70000000-0000-0000-0000-000000000001'
          and category_id = 'health')) $$,
  'health category items can be reordered'
);

select is(
  (select count(*)
   from public.shopping_items
   where household_id = '70000000-0000-0000-0000-000000000001'
     and category_id = 'health')::int,
  2,
  'health category stores both items'
);

select * from finish();
rollback;
