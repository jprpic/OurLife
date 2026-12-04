begin;

select plan(9);

insert into auth.users (id, email) values
  ('80000000-0000-0000-0000-000000000001', 'join-one@example.test'),
  ('80000000-0000-0000-0000-000000000002', 'join-two@example.test');

insert into public.households (id, name) values
  ('90000000-0000-0000-0000-000000000001', 'Join Family');

insert into public.household_members (household_id, slot_key, display_name, user_id) values
  ('90000000-0000-0000-0000-000000000001', 'slot-1', 'Alex', '80000000-0000-0000-0000-000000000001'),
  ('90000000-0000-0000-0000-000000000001', 'slot-2', 'Bea', null),
  ('90000000-0000-0000-0000-000000000001', 'slot-3', 'Casey', null);

insert into public.household_invitation_tokens (household_id, token_digest)
values (
  '90000000-0000-0000-0000-000000000001',
  'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd'
);

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '80000000-0000-0000-0000-000000000002',
                  true);

select is(
  (select count(*)::integer
   from public.resolve_household_invitation(
     'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd')
   where status = 'ready'
     and slot_key = 'slot-1'),
  0,
  'claimed slots are not returned'
);

select is(
  (select count(*)::integer
   from public.resolve_household_invitation(
     'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd')
   where status = 'ready'
     and slot_key in ('slot-2', 'slot-3')),
  2,
  'only unclaimed named slots are returned'
);

select is(
  (select status
   from public.claim_household_slot(
     'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
     'slot-2')),
  'joined',
  'an available slot can be claimed'
);

select is(
  (select user_id
   from public.household_members
   where household_id = '90000000-0000-0000-0000-000000000001'
     and slot_key = 'slot-2'),
  '80000000-0000-0000-0000-000000000002',
  'claim writes the authenticated account to exactly one slot'
);

select is(
  (select status
   from public.claim_household_slot(
     'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
     'slot-3')),
  'already_member',
  'the same account cannot claim a second slot'
);

select is(
  (select status
   from public.claim_household_slot(
     'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
     'slot-2')),
  'already_member',
  'repeated claim is idempotently reported as already-member'
);

select throws_ok(
  $$ insert into public.household_members (
       household_id, slot_key, display_name, user_id
     ) values (
       '90000000-0000-0000-0000-000000000001',
       'slot-4',
       'Dana',
       '80000000-0000-0000-0000-000000000002'
     ) $$,
  '42501',
  null,
  'clients cannot directly mutate Household slots'
);

update public.household_members
set user_id = null
where household_id = '90000000-0000-0000-0000-000000000001'
  and slot_key = 'slot-2';

reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '80000000-0000-0000-0000-000000000001',
                  true);

select is(
  (select status
   from public.resolve_household_invitation(
     'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee')),
  'invalid_invitation',
  'unknown or stale digest is not resolved'
);

select is(
  (select count(*)::integer
   from public.claim_household_slot(
     'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
     'slot-2')
   where status = 'already_member'),
  1,
  'a full existing membership resolves safely'
);

reset role;

select * from finish();
rollback;
