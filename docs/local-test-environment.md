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
ourlife-local-invitation-fixture-2026-ABCDE
```

The token is local test data and satisfies the 43-character URL-safe join-link format.
The database stores only its SHA-256 digest.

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

## Household browser smoke test

The reset replaces disposable local Household and list state. Finish the database test suite before starting browser verification.

1. Start the local app from `ClientApp`:

   ```bash
   npm start
   ```

2. Open `http://127.0.0.1:4200` and sign in as `member@ourlife.test` with `LocalMember123!` through Account.
3. Open the context chooser and confirm `Local Test Household` is available. Select it.
4. Create one uniquely named Todo and one uniquely named shopping item through the normal Todo and To-Buy pages.
5. Reload both pages and confirm the rows persist.
6. Sign out through Account, then sign in as `invitee@ourlife.test` with `LocalInvitee123!`.
7. Open:

   ```text
   http://127.0.0.1:4200/join?token=ourlife-local-invitation-fixture-2026-ABCDE
   ```

   Confirm that only the named unclaimed slots Bea and Casey are offered.
8. Claim Bea. Confirm the Household is active and the member-created Todo and shopping item are visible.
9. Edit one of those shared items and reload. Confirm the edit persists.
10. Reopen the fixture invitation URL. Confirm the invitee is already a member and no additional slot is offered.
11. Confirm the context chooser contains only households the account is actually a member of. Do not treat direct database inserts or mock sessions as evidence.
12. From the `OurLife` repository root, stop local Supabase with `npx --yes supabase stop`. Attempt a new Household write. The app must show a visible failure and must not look successful or redirect to hosted Supabase.
13. Restart and reset the local stack before another clean smoke run:

   ```bash
   npx --yes supabase start
   npx --yes supabase db reset
   npx --yes supabase test db
   ```

The existing SQL test suite is the authorization proof for cross-Household and unrelated-account denial. The browser smoke run only needs to confirm normal shared data behavior and visible local-service failures.

## Production boundary

The password credentials and fixture invitation token in this guide are for local Docker data only. They must not be added to hosted Supabase or reused as production account credentials.

The production Angular build remains connected to hosted Supabase and Google-only for sign-in. It does not contain the local password form or the local fixture credentials. If a local action fails, stop and diagnose the local CLI or application output; do not switch the browser back to hosted Supabase.
