begin;

select plan(12);

select is(
  (select count(*)::integer
   from auth.users
   where email in ('member@ourlife.test', 'invitee@ourlife.test')
     and email_confirmed_at is not null),
  2,
  'the local reset provides two confirmed Auth users'
);

select is(
  (select count(*)::integer
   from public.households
   where id = '51000000-0000-0000-0000-000000000001'
     and name = 'Local Test Household'),
  1,
  'the local reset provides the deterministic Household'
);

select is(
  (select count(*)::integer
   from public.household_members
   where household_id = '51000000-0000-0000-0000-000000000001'),
  3,
  'the local Household provides three named slots'
);

select is(
  (select count(*)::integer
   from public.household_members
   where household_id = '51000000-0000-0000-0000-000000000001'
     and user_id = '50000000-0000-0000-0000-000000000001'
     and slot_key = 'slot-1'
     and display_name = 'Alex'),
  1,
  'Alex is the claimed member slot'
);

select is(
  (select count(*)::integer
   from public.household_members
   where household_id = '51000000-0000-0000-0000-000000000001'
     and user_id is null),
  2,
  'the local Household has two named unclaimed slots'
);

select is(
  (select count(*)::integer
   from public.household_invitation_tokens
   where household_id = '51000000-0000-0000-0000-000000000001'
     and active
     and revoked_at is null),
  1,
  'the local Household has one active invitation'
);

select is(
  (select token_digest
   from public.household_invitation_tokens
   where household_id = '51000000-0000-0000-0000-000000000001'
     and active),
  encode(digest('ourlife-local-invitation-fixture-2026-ABCDE', 'sha256'), 'hex'),
  'only the deterministic invitation digest is stored'
);

select is(
  length('ourlife-local-invitation-fixture-2026-ABCDE'),
  43,
  'the fixture invitation token is exactly 43 characters'
);

select is(
  'ourlife-local-invitation-fixture-2026-ABCDE' ~ '^[A-Za-z0-9_-]{43}$',
  true,
  'the fixture invitation token uses the join route URL-safe format'
);

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '50000000-0000-0000-0000-000000000002',
                  true);

select is(
  (select count(*)::integer
   from public.resolve_household_invitation(
     encode(digest('ourlife-local-invitation-fixture-2026-ABCDE', 'sha256'), 'hex')
   )
   where status = 'ready'
     and slot_key in ('slot-2', 'slot-3')),
  2,
  'the invitee can resolve both named unclaimed slots'
);

select is(
  (select status
   from public.claim_household_slot(
     encode(digest('ourlife-local-invitation-fixture-2026-ABCDE', 'sha256'), 'hex'),
     'slot-2')),
  'joined',
  'the invitee can claim an unclaimed slot with the fixture invitation'
);

reset role;

select is(
  (select count(*)::integer
   from public.household_invitation_tokens
   where token_digest = 'ourlife-local-invitation-fixture-2026-ABCDE'),
  0,
  'the raw invitation token is not stored'
);

select * from finish();
rollback;
