# Local Test Environment

## Problem Statement

OurLife currently relies on a hosted Supabase project for Household data and Google OAuth for authentication. That makes authenticated Household development dependent on Google sign-in and risks using production data during local testing. Agents and developers need a repeatable, isolated environment where they can exercise real authentication and Household authorization without connecting to production.

## Solution

Provide a local Supabase environment managed by the Supabase CLI and Docker. The local stack uses the project's migrations and deterministic seed data, including two disposable email/password accounts, a Household, and an invitation that can be claimed by the second account.

The local Angular development build connects only to local Supabase and exposes email/password sign-in for those pre-provisioned accounts. Production builds continue to connect to the hosted Supabase project and use Google sign-in only. Developers and agents can manually sign in through the app and exercise authenticated Household flows against the local database.

## User Stories

1. As an OurLife developer, I want to run the complete Supabase service stack locally, so that I can develop without using the production database.
2. As an OurLife developer, I want the Supabase CLI to manage the local Docker services, so that the local stack matches the project's supported Supabase setup.
3. As an OurLife developer, I want local setup instructions that identify the required tools and startup steps, so that I can reproduce the environment on another machine.
4. As an OurLife developer, I want the local application build to connect only to local Supabase, so that local activity cannot read or modify production data.
5. As an OurLife developer, I want production builds to retain the hosted Supabase configuration, so that local development changes do not alter the deployed service.
6. As a Personal user, I want to keep using Personal lists without signing in, so that local authentication setup does not add a startup gate.
7. As a local Household tester, I want to sign in with a documented, disposable email address and password, so that I can test authenticated flows without Google OAuth.
8. As a local Household tester, I want local account creation to be disabled, so that the environment remains predictable and uses only its test accounts.
9. As a local Household tester, I want the test accounts to be recreated after a database reset, so that I can return to a known starting state.
10. As a local Household member, I want one test account to belong to a seeded Household, so that I can immediately test member-only views and actions.
11. As an invited tester, I want a second test account and a seeded invitation with an unclaimed named slot, so that I can exercise the join flow locally.
12. As a local Household tester, I want the fixture invitation to contain only a usable local test token, so that invitation tests do not depend on production data or secrets.
13. As a local Household tester, I want to sign out and switch between the seeded accounts, so that I can test both member and invitee behavior.
14. As a local Household tester, I want actions to use real local Supabase sessions, so that authorization checks use authenticated user identities rather than a frontend-only mock.
15. As a local Household tester, I want Household reads and writes to pass through the local database's row-level security policies, so that local tests exercise the same authorization rules as production.
16. As a local Household tester, I want migration and seed failures to be reported clearly, so that I do not mistake an incomplete environment for a working one.
17. As a local Household tester, I want the app to report authentication or local-service errors, so that failures are not presented as successful Household actions.
18. As an OurLife maintainer, I want existing migrations to build the local database from an empty state, so that local schema stays aligned with the deployed schema.
19. As an OurLife maintainer, I want the existing SQL authorization tests to run against the local database, so that Household data isolation can be checked without production access.
20. As an OurLife maintainer, I want production authentication to remain Google-only, so that the local password option is not a production sign-in method.
21. As an OurLife maintainer, I want local-only Supabase administrative credentials to stay out of browser code and source control, so that they cannot grant elevated access to users or deployments.
22. As an OurLife maintainer, I want local dummy account credentials clearly identified as local-only, so that they are not reused as real account credentials.
23. As an OurLife agent, I want to start from a documented and deterministic local Household state, so that I can manually exercise authenticated screens and actions without depending on a human's production account.

## Implementation Decisions

- **Supabase runtime:** Use the Supabase CLI to run the local Supabase services through Docker. Do not maintain a custom Dockerfile or custom Compose stack for Supabase.
- **Database source of truth:** Use the existing Supabase migrations to create the local schema. Local setup must not require copying production database contents.
- **Repeatable fixtures:** A local reset recreates two Auth users, a Household with one claimed member slot and at least one unclaimed named slot, and an active invitation usable by the second account.
- **Auth user provisioning:** Provision real users in local Supabase Auth using a local-only setup mechanism. Do not rely on synthetic rows that exist only in SQL test transactions for browser sign-in.
- **Local credentials:** Provide fixed, obviously fake email/password credentials for the disposable accounts in local-development documentation. These credentials are for the isolated local stack only.
- **Local sign-in:** Enable email/password sign-in for the local Auth configuration and disable public sign-up. The local app exposes password sign-in only in the local development build.
- **Production sign-in:** Production remains connected to the hosted Supabase project and offers Google OAuth only. Local password credentials and local administrative keys must not be included in the production browser bundle.
- **Environment separation:** Maintain separate local and production app configuration. Local development defaults to the local Supabase URL and publishable key; production builds explicitly use the hosted values. A failed local connection must not trigger a fallback to production.
- **Administrative credentials:** Any local service-role or Auth administration credential is used only by local setup tooling. It is never passed to the Angular application or committed as a production secret.
- **Local Auth URLs:** Configure local Auth redirects for the local app origin. Hosted production Auth settings remain specific to the deployed app and are managed independently of local configuration.
- **App integration:** Add the local sign-in interaction to the existing Account experience. Keep global application layout unchanged and keep UI logic in standalone components rather than the root application template.
- **Existing Household behavior:** Do not change Household schema, membership semantics, or production authorization policy as part of this environment setup.
- **Operational flow:** Document how to start and stop the local stack, reset the database and fixtures, run database tests, and start the Angular app against local Supabase.
- **Testing scope:** Use manual browser interaction for the first local authenticated UI milestone. Do not add a browser E2E framework as part of this feature.

## Testing Decisions

- A good test verifies observable behavior and environment isolation, not private implementation details such as component fields or Supabase client internals.
- Use the Supabase CLI as the primary integration seam: start the local services, reset to migrations and deterministic fixtures, and run the existing SQL authorization suite.
- Verify that a clean local reset creates both usable Auth accounts, the claimed Household membership, the unclaimed invitation slot, and a valid invitation flow for the second account.
- Verify through the browser that a tester can sign in, see the seeded Household, sign out, sign in as the invitee, and claim an available slot.
- Verify that stopping local Supabase causes local authenticated actions to fail visibly and does not redirect the app to the hosted database.
- Verify that the production build retains Google-only sign-in and the hosted Supabase configuration, with no local password form or local administrative credential exposed.
- Reuse the existing Supabase SQL tests for database constraints and RLS behavior. They already cover Household creation, membership, joining, and shared shopping authorization.
- Reuse the existing Angular Vitest and TestBed patterns for focused tests of the local sign-in experience and build-specific auth behavior.
- Do not add automated browser E2E tests in this milestone; manual browser smoke testing is sufficient for the agent-access goal.

## Out of Scope

- A custom Dockerfile or custom Docker Compose definition for Supabase services.
- Connecting local development or test accounts to production Supabase.
- Production email/password authentication or any change to production's Google-only sign-in behavior.
- Local Google OAuth provider setup or validation of Google's redirect flow.
- Public local account registration.
- Automated browser E2E infrastructure or a CI-hosted local Supabase environment.
- A shared staging Supabase project, Supabase branching, or production data snapshots.
- New Household product behavior, schema changes, or authorization-policy changes.
- Production test accounts, production Household fixtures, or production service-role credentials.
- Personal data migration or synchronization between local and hosted environments.

## Further Notes

- Local email/password authentication exercises real Supabase Auth sessions and Household RLS, but does not test the Google OAuth provider itself.
- The local fixture's invitation token is test data. Household invitation tokens remain opaque in normal product behavior; only the deterministic local fixture is documented for repeatable testing.
- The checked-in Supabase configuration currently uses the deployed site URL while also allowing localhost redirects. Local Auth configuration should use the local app origin. The deployed Supabase Auth configuration must be verified separately; local configuration must not be assumed to update hosted Auth settings.
- Publishing this spec to an issue tracker requires the tracker provider, work-item details, and labels, none of which are available.
