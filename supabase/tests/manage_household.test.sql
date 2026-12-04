begin;

select plan(11);

insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'member-one@example.test'),
  ('a0000000-0000-0000-0000-000000000002', 'member-two@example.test');

insert into public.households (id, name) values
  ('b0000000-0000-0000-0000-000000000001', 'Manage Family'),
  ('b0000000-0000-0000-0000-000000000002', 'Final Family');

insert into public.household_members (household_id, slot_key, display_name, user_id) values
  ('b0000000-0000-0000-0000-000000000001', 'slot-1', 'Alex', 'a0000000-0000-0000-0000-000000000001'),
  ('b0000000-0000-0000-0000-000000000001', 'slot-2', 'Bea', 'a0000000-0000-0000-0000-000000000002'),
  ('b0000000-0000-0000-0000-000000000001', 'slot-3', 'Casey', null),
  ('b0000000-0000-0000-0000-000000000002', 'slot-1', 'Only', 'a0000000-0000-0000-0000-000000000001');

insert into public.household_invitation_tokens (household_id, token_digest) values
  ('b0000000-0000-0000-0000-000000000001', 'c00000000000000000000000000000000000000000000000000000000000000'),
  ('b0000000-0000-0000-0000-000000000002', 'd00000000000000000000000000000000000000000000000000000000000000');

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  'a0000000-0000-0000-0000-000000000001',
                  true);

select is(
  (select status
   from public.rotate_household_invitation(
     'b0000000-0000-0000-0000-000000000001',
     'e00000000000000000000000000000000000000000000000000000000000000')),
  'rotated',
  'any claimed member can rotate the invitation'
);

select is(
  (select count(*)::integer
   from public.household_invitation_tokens
   where household_id = 'b0000000-0000-0000-0000-000000000001'
     and active),
  1,
  'rotation leaves exactly one active token'
);

select is(
  (select token_digest
   from public.household_invitation_tokens
   where household_id = 'b0000000-0000-0000-0000-000000000001'
     and active),
  'e00000000000000000000000000000000000000000000000000000000000000',
  'rotation activates the replacement digest'
);

select is(
  (select status
   from public.leave_household('b0000000-0000-0000-0000-000000000001')),
  'left',
  'a non-final member can leave'
);

select is(
  (select user_id
   from public.household_members
   where household_id = 'b0000000-0000-0000-0000-000000000001'
     and slot_key = 'slot-1'),
  null,
  'leave clears exactly the caller slot'
);

select is(
  (select count(*)::integer
   from public.household_invitation_tokens
   where household_id = 'b0000000-0000-0000-0000-000000000001'
     and active),
  1,
  'leaving a non-final member preserves the invitation'
);

select is(
  (select count(*)::integer
   from public.household_members
   where household_id = 'b0000000-0000-0000-0000-000000000001'
     and user_id is not null),
  1,
  'other membership remains after leave'
);

select is(
  (select count(*)::integer
   from public.households
   where id = 'b0000000-0000-0000-0000-000000000001'),
  0,
  'former member immediately loses Household reads'
);

select is(
  (select status
   from public.leave_household('b0000000-0000-0000-0000-000000000002')),
  'left',
  'the final member can leave'
);

select is(
  (select count(*)::integer
   from public.household_invitation_tokens
   where household_id = 'b0000000-0000-0000-0000-000000000002'
     and active),
  0,
  'final leave revokes the active invitation'
);

reset role;
select is(
  (select count(*)::integer
   from public.households
   where id = 'b0000000-0000-0000-0000-000000000002'),
  1,
  'final leave retains the Household row'
);

select * from finish();
rollback;
