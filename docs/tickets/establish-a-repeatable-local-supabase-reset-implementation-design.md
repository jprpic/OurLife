# Establish a Repeatable Local Supabase Reset: Implementation Design

## Context

The repository already has Supabase CLI configuration, Household migrations, and pgTAP authorization tests, but no complete local reset workflow. The reset must build from those migrations, create usable local-only Auth users and deterministic Household/invitation fixtures, and never rely on hosted data.

This ticket does not change Angular configuration or application behavior; those belong to the dependent follow-up tickets.

## Module interface

Use the Supabase CLI from the OurLife repository root as the external interface, with Docker running:

```text
supabase start
supabase db reset
supabase test db
supabase stop
```

`supabase db reset` applies all committed migrations and the configured SQL seed. Success means the schema and fixtures were recreated; migration or seed failures must remain visible as command failures. The local Auth config uses `http://localhost:4200` and disables public sign-up. The local workflow requires no project login, hosted project link, custom container, or Compose stack.

## Outcomes

| Situation | Result |
|---|---|
| Stack starts | Supabase CLI-managed services run in Docker; local endpoints are available. |
| Clean reset succeeds | Migrations and seed recreate two confirmed email/password Auth users, one Household with one claimed and at least one named unclaimed slot, and one active invitation. |
| Migration or seed fails | Reset exits unsuccessfully with the CLI/database error; no success is claimed. |
| SQL authorization suite runs | Existing pgTAP tests execute against the local database and pass. |
| Local invitation is used | Only its digest is stored; the documented raw token is explicitly local test data. |
| Local services stop | Supabase CLI stops the stack; hosted configuration and data remain untouched. |

## Main path

1. Developer installs the Supabase CLI and Docker and starts Docker.
2. `supabase start` starts the configured local stack.
3. `supabase db reset` recreates the local database, applies existing migrations, then runs `supabase/seed.sql`.
4. The seed inserts two Auth-compatible, email-confirmed users with fixed local-only credentials, then inserts the Household, claimed/unclaimed slots, and active invitation digest using stable fixture IDs.
5. `supabase test db` runs the existing SQL authorization tests plus a focused assertion of the seeded fixture.
6. Documentation provides the local endpoint, both disposable credentials, the fixture invitation token, and the start/reset/test/stop commands. A password-grant smoke check against the local Auth endpoint verifies both accounts can obtain real sessions.

## Side-effect order and invariants

- Migrations always precede the seed. Auth users exist before Household membership rows reference them.
- Reset affects only the local Docker database; no hosted credentials or project link are required.
- The fixture's raw invitation token is local test data and only its SHA-256 digest is persisted.
- Keep the existing schema, production Auth settings, and production data unchanged.
- The local Auth configuration disables registration but permits password sign-in for the pre-provisioned users.
- Do not place service-role credentials in application code or documentation.

## Internal seams

Keep responsibilities local to the existing Supabase layout: `supabase/config.toml` configures the CLI/Auth stack; existing migration files remain schema source of truth; `supabase/seed.sql` owns deterministic fixtures; existing `supabase/tests/*.test.sql` remain the authorization test suite, with one focused seed-contract test if needed.

Add `docs/local-test-environment.md` for prerequisites, credentials, token, and commands, and link it from `ClientApp/README.md`. Do not add a custom reset executable, container definition, app-level adapter, or Angular changes.

## Test seam and matrix

The highest useful seam is the Supabase CLI workflow against its local Docker stack. Verify:

- From a clean local database, reset applies every migration and seeds both Auth users, the Household, exactly one claimed slot, a named unclaimed slot, and one active invitation digest.
- Both documented credentials succeed through the local Auth password endpoint and produce distinct user IDs/sessions.
- Reset reruns deterministically and does not create duplicate fixture records.
- Existing pgTAP authorization tests pass through `supabase test db`.
- A deliberately invalid migration/seed is surfaced as a non-zero failure rather than a successful reset.
- `supabase stop` stops the local services, and no production endpoint/key is needed for any step.

## Open decisions

None. This keeps fixture creation in the CLI-managed SQL seed and leaves app configuration/auth UI to their dependent tickets.
