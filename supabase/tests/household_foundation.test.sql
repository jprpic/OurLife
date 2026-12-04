begin;

select plan(17);

create extension if not exists pgcrypto;

insert into auth.users (id, email) values
  ('10000000-0000-0000-0000-000000000001', 'member-one@example.test'),
  ('10000000-0000-0000-0000-000000000002', 'member-two@example.test');

insert into public.households (id, name) values
  ('20000000-0000-0000-0000-000000000001', 'Alpha Household'),
  ('20000000-0000-0000-0000-000000000002', 'Beta Household');

insert into public.household_members (household_id, slot_key, display_name, user_id) values
  ('20000000-0000-0000-0000-000000000001', 'member-a', 'Alex', '10000000-0000-0000-0000-000000000001'),
  ('20000000-0000-0000-0000-000000000001', 'member-b', 'Bea', null),
  ('20000000-0000-0000-0000-000000000002', 'member-a', 'Chris', '10000000-0000-0000-0000-000000000002');

select lives_ok(
  $$ insert into public.household_members (household_id, slot_key, display_name, user_id)
     values ('20000000-0000-0000-0000-000000000002', 'member-b', 'Alex',
             '10000000-0000-0000-0000-000000000001') $$,
  'one account can belong to multiple households'
);

select throws_ok(
  $$ insert into public.household_members (household_id, slot_key, display_name, user_id)
     values ('20000000-0000-0000-0000-000000000001', 'member-a', 'Duplicate',
             '10000000-0000-0000-0000-000000000002') $$,
  '23505',
  null,
  'duplicate slot key is rejected'
);

select throws_ok(
  $$ insert into public.household_members (household_id, slot_key, display_name, user_id)
     values ('20000000-0000-0000-0000-000000000001', 'member-c', 'Duplicate Account',
             '10000000-0000-0000-0000-000000000001') $$,
  '23505',
  null,
  'one account cannot claim two slots in the same household'
);

select throws_ok(
  $$ insert into public.todos (household_id, title)
     values ('20000000-0000-0000-0000-000000000001', '   ') $$,
  '23514',
  null,
  'todo title cannot be blank'
);

insert into public.todos (id, household_id, title)
values ('30000000-0000-0000-0000-000000000001',
        '20000000-0000-0000-0000-000000000001', 'Shared Todo');

insert into public.todo_steps (id, household_id, todo_id, title, position)
values ('40000000-0000-0000-0000-000000000001',
        '20000000-0000-0000-0000-000000000001',
        '30000000-0000-0000-0000-000000000001',
        'First step', 0);

select throws_ok(
  $$ insert into public.todo_steps (household_id, todo_id, title, position)
     values ('20000000-0000-0000-0000-000000000002',
             '30000000-0000-0000-0000-000000000001',
             'Cross-household step', 0) $$,
  '23503',
  null,
  'todo step cannot reference a todo from another household'
);

select lives_ok(
  $$ delete from public.todos
     where id = '30000000-0000-0000-0000-000000000001' $$,
  'household todo can be deleted'
);

select is_empty(
  $$ select * from public.todo_steps
     where todo_id = '30000000-0000-0000-0000-000000000001' $$,
  'deleting a todo cascades to its steps'
);

insert into public.todos (id, household_id, title)
values ('30000000-0000-0000-0000-000000000002',
        '20000000-0000-0000-0000-000000000001', 'Rotation Todo');

insert into public.household_invitation_tokens
  (household_id, token_digest)
values
  ('20000000-0000-0000-0000-000000000001',
   'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');

select throws_ok(
  $$ insert into public.household_invitation_tokens (household_id, token_digest)
     values ('20000000-0000-0000-0000-000000000001',
             'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb') $$,
  '23505',
  null,
  'only one invitation token can be active per household'
);

update public.household_invitation_tokens
set active = false,
    revoked_at = now()
where household_id = '20000000-0000-0000-0000-000000000001'
  and active;

select lives_ok(
  $$ insert into public.household_invitation_tokens (household_id, token_digest)
     values ('20000000-0000-0000-0000-000000000001',
             'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc') $$,
  'rotating an invitation invalidates the old token and allows a replacement'
);

select is(
  (select count(*)::integer
   from public.household_invitation_tokens
   where household_id = '20000000-0000-0000-0000-000000000001'
     and active),
  1,
  'exactly one replacement invitation remains active'
);

insert into public.todos (id, household_id, title)
values ('30000000-0000-0000-0000-000000000003',
        '20000000-0000-0000-0000-000000000001', 'Member-visible Todo');

insert into public.shopping_items (id, household_id, title, category_id)
values ('50000000-0000-0000-0000-000000000001',
        '20000000-0000-0000-0000-000000000001', 'Milk', 'groceries');

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '10000000-0000-0000-0000-000000000001',
                  true);

select isnt(
  (select count(*)::integer
   from public.todos
   where household_id = '20000000-0000-0000-0000-000000000001'),
  0,
  'current household member can read household todos'
);

select is(
  (select count(*)::integer
   from public.todos
   where household_id = '20000000-0000-0000-0000-000000000002'),
  0,
  'member cannot read another household'
);

update public.todos
set favorite = true
where household_id = '20000000-0000-0000-0000-000000000001'
  and id = '30000000-0000-0000-0000-000000000003';

select is(
  (select favorite
   from public.todos
   where household_id = '20000000-0000-0000-0000-000000000001'
     and id = '30000000-0000-0000-0000-000000000003'),
  true,
  'current household member can mutate household rows'
);

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '10000000-0000-0000-0000-000000000003',
                  true);

select is(
  (select count(*)::integer
   from public.shopping_items
   where household_id = '20000000-0000-0000-0000-000000000001'),
  0,
  'unrelated account receives no household shopping rows'
);

select throws_ok(
  $$ insert into public.todos (household_id, title)
     values ('20000000-0000-0000-0000-000000000001', 'Unauthorized Todo') $$,
  '42501',
  null,
  'unrelated account cannot insert household todos'
);

reset role;
set local role anon;

select throws_ok(
  $$ select * from public.households $$,
  '42501',
  null,
  'anonymous user cannot read household rows'
);

select throws_ok(
  $$ insert into public.shopping_items (household_id, title, category_id)
     values ('20000000-0000-0000-0000-000000000001', 'Unauthorized Milk', 'groceries') $$,
  '42501',
  null,
  'anonymous user cannot insert household shopping items'
);

reset role;

select * from finish();
rollback;
