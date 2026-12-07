# Local Test Environment

## Prerequisites

- Docker Desktop installed and running
- Node.js and npm (the repository's existing ClientApp prerequisite; `npx` downloads the Supabase CLI when needed)
- Local port `4200` available for the Angular app

On Windows, install Docker Desktop with:

```powershell
winget install --id Docker.DockerDesktop --exact
```

Docker Desktop uses WSL 2. If prompted, enable the Windows **Virtual Machine Platform** feature from an administrator PowerShell, install or update WSL with `wsl --update`, and restart Windows.

## Start and reset

From the `OurLife` repository root:

```bash
npx --yes supabase start
npx --yes supabase db reset
npx --yes supabase test db
```

Stop the local services with:

```bash
npx --yes supabase stop
```

`npx --yes supabase db reset` is the repeatable starting point. It applies every migration and then runs `supabase/seed.sql`. Reset failures return an unsuccessful CLI command and database error.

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

After `npx --yes supabase start`, obtain the local Auth URL and anon publishable key from `npx --yes supabase status`. Use the local Auth endpoint with the password grant for both accounts:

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

Both requests should return a distinct user ID and a real access token. The local publishable key is public configuration included only in the Angular development build. Never add the local service-role key or any Supabase secret key to browser source or documentation.
