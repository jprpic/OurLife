begin;

select plan(8);

insert into auth.users (id, email) values
  ('60000000-0000-0000-0000-000000000001', 'creator@example.test');

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '60000000-0000-0000-0000-000000000001',
                  true);

select lives_ok(
  $$ select public.create_household(
       'Family',
       array['Alex', 'Bea', 'Casey'],
       1,
       '70000000-0000-0000-0000-000000000001',
       'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
     ) $$,
  'creator can create a Household transactionally'
);

select is(
  (select count(*)::integer
   from public.households
   where name = 'Family'),
  1,
  'one Household is committed'
);

select is(
  (select count(*)::integer
   from public.household_members
   where household_id = (
     select id from public.households where name = 'Family'
   )),
  3,
  'all fixed slots are created'
);

select is(
  (select count(*)::integer
   from public.household_members
   where household_id = (
     select id from public.households where name = 'Family'
   )
   and user_id = '60000000-0000-0000-0000-000000000001'),
  1,
  'exactly one creator claim is created'
);

reset role;

select is(
  (select count(*)::integer
   from public.household_invitation_tokens
   where household_id = (
     select id from public.households where name = 'Family'
   )
   and active
   and token_digest = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
  1,
  'only the digest is stored for the active invitation'
);

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '60000000-0000-0000-0000-000000000001',
                  true);

select is(
  (select household_id
   from public.create_household(
     'Family',
     array['Alex', 'Bea', 'Casey'],
     1,
     '70000000-0000-0000-0000-000000000001',
     'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')),
  (select id from public.households where name = 'Family'),
  'the same operation returns the original Household'
);

select throws_ok(
  $$ select public.create_household(
       'Changed Family',
       array['Alex', 'Bea', 'Casey'],
       1,
       '70000000-0000-0000-0000-000000000001',
       'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
     ) $$,
  'P0001',
  'operation id reused with changed payload',
  'changed payload reuse is rejected'
);

select is(
  (select count(*)::integer
   from public.households
   where name = 'Changed Family'),
  0,
  'invalid retry creates no partial Household'
);

reset role;

select * from finish();
rollback;
