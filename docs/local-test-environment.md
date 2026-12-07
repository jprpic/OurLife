# Local Test Environment

## Prerequisites

- Docker Desktop or Docker Engine running
- Supabase CLI installed
- Local port `4200` available for the Angular app

## Start and reset

From the `OurLife` repository root:

```bash
supabase start
supabase db reset
supabase test db
```

Stop the local services with:

```bash
supabase stop
```

`supabase db reset` is the repeatable starting point. It applies every migration and then runs `supabase/seed.sql`. Reset failures return an unsuccessful CLI command and database error.

## Local credentials

These accounts exist only in the local Supabase stack:

| Account | Email | Password |
|---|---|---|
| Claimed member | `member@ourlife.test` | `LocalMember123!` |
| Invitee | `invitee@ourlife.test` | `LocalInvitee123!` |

Public sign-up is disabled for local Auth. Both credentials use the local-only email/password provider.

## Seeded Household

The reset creates `Local Test Household` with:

- Alex, claimed by `member@ourlife.test`
- Bea, named and unclaimed
- Casey, named and unclaimed
- One active invitation

The fixture invitation raw token is:

```text
ourlife-local-invitation-2026
```

The token is local test data. The database stores only its SHA-256 digest.

## Password smoke check

After `supabase start`, obtain the local Auth URL and anon publishable key from `supabase status`. Use the local Auth endpoint with the password grant for both accounts:

Use PowerShell's `Invoke-RestMethod` for both password-grant smoke checks:

```powershell
Invoke-RestMethod -Method Post `
  -Uri "<local-auth-url>/auth/v1/token?grant_type=password" `
  -Headers @{ apikey = "<local-publishable-key>" } `
  -ContentType "application/json" `
  -Body '{"email":"member@ourlife.test","password":"LocalMember123!"}'

Invoke-RestMethod -Method Post `
  -Uri "<local-auth-url>/auth/v1/token?grant_type=password" `
  -Headers @{ apikey = "<local-publishable-key>" } `
  -ContentType "application/json" `
  -Body '{"email":"invitee@ourlife.test","password":"LocalInvitee123!"}'
```

Both requests should return a distinct user ID and a real access token. Do not add the service-role key or publishable key to documentation or browser source.
