create extension if not exists pgcrypto;

insert into auth.users (
    instance_id,
    id,
    aud,
    role,
    email,
    encrypted_password,
    email_confirmed_at,
    raw_app_meta_data,
    raw_user_meta_data,
    created_at,
    updated_at,
    confirmation_token,
    email_change,
    email_change_token_new,
    recovery_token
)
values
    (
        '00000000-0000-0000-0000-000000000000',
        '50000000-0000-0000-0000-000000000001',
        'authenticated',
        'authenticated',
        'member@ourlife.test',
        crypt('LocalMember123!', gen_salt('bf')),
        now(),
        '{"provider":"email","providers":["email"]}',
        '{"name":"Local Member"}',
        now(),
        now(),
        '',
        '',
        '',
        ''
    ),
    (
        '00000000-0000-0000-0000-000000000000',
        '50000000-0000-0000-0000-000000000002',
        'authenticated',
        'authenticated',
        'invitee@ourlife.test',
        crypt('LocalInvitee123!', gen_salt('bf')),
        now(),
        '{"provider":"email","providers":["email"]}',
        '{"name":"Local Invitee"}',
        now(),
        now(),
        '',
        '',
        '',
        ''
    )
on conflict (id) do update
set
    email = excluded.email,
    encrypted_password = excluded.encrypted_password,
    email_confirmed_at = excluded.email_confirmed_at,
    raw_app_meta_data = excluded.raw_app_meta_data,
    raw_user_meta_data = excluded.raw_user_meta_data,
    updated_at = excluded.updated_at;

insert into auth.identities (
    id,
    user_id,
    identity_data,
    provider,
    provider_id,
    last_sign_in_at,
    created_at,
    updated_at
)
values
    (
        '50000000-0000-0000-0000-000000000001',
        '50000000-0000-0000-0000-000000000001',
        jsonb_build_object(
            'sub', '50000000-0000-0000-0000-000000000001',
            'email', 'member@ourlife.test',
            'email_verified', true,
            'phone_verified', false
        ),
        'email',
        '50000000-0000-0000-0000-000000000001',
        now(),
        now(),
        now()
    ),
    (
        '50000000-0000-0000-0000-000000000002',
        '50000000-0000-0000-0000-000000000002',
        jsonb_build_object(
            'sub', '50000000-0000-0000-0000-000000000002',
            'email', 'invitee@ourlife.test',
            'email_verified', true,
            'phone_verified', false
        ),
        'email',
        '50000000-0000-0000-0000-000000000002',
        now(),
        now(),
        now()
    )
on conflict (provider_id, provider) do update
set
    identity_data = excluded.identity_data,
    last_sign_in_at = excluded.last_sign_in_at,
    updated_at = excluded.updated_at;

insert into public.households (id, name)
values ('51000000-0000-0000-0000-000000000001', 'Local Test Household')
on conflict (id) do update
set name = excluded.name;

insert into public.household_members (
    household_id,
    slot_key,
    display_name,
    user_id
)
values
    (
        '51000000-0000-0000-0000-000000000001',
        'slot-1',
        'Alex',
        '50000000-0000-0000-0000-000000000001'
    ),
    (
        '51000000-0000-0000-0000-000000000001',
        'slot-2',
        'Bea',
        null
    ),
    (
        '51000000-0000-0000-0000-000000000001',
        'slot-3',
        'Casey',
        null
    )
on conflict (household_id, slot_key) do update
set
    display_name = excluded.display_name,
    user_id = excluded.user_id;

delete from public.household_invitation_tokens
where household_id = '51000000-0000-0000-0000-000000000001';

insert into public.household_invitation_tokens (
    household_id,
    token_digest
)
values (
    '51000000-0000-0000-0000-000000000001',
    encode(digest('ourlife-local-invitation-fixture-2026-ABCDE', 'sha256'), 'hex')
);
