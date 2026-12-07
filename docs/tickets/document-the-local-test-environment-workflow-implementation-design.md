# Document the Local Test Environment Workflow: Implementation Design

## Context

This is a documentation-only ticket: provide a clean-machine path to run the Docker-backed local Supabase stack, reset and test its seeded database, start the Angular development app on local Supabase, and manually verify member and invitee Household behavior. Keep the local-only credentials and invitation token, as well as the production Google-only configuration distinction, explicit.

## Module interface

The workflow's external interface is the documented command-and-browser sequence from the OurLife repository root and `ClientApp` directory:

```text
npx --yes supabase start
npx --yes supabase db reset
npx --yes supabase test db
npm start                 # from ClientApp
npx --yes supabase stop   # from repository root
```

The guide must state Docker Desktop and Node/npm prerequisites, explain that reset recreates disposable local data and runs migrations plus `supabase/seed.sql`, and make command failures observable. Do not require hosted credentials or introduce a new setup script or tool.

## Outcomes

| Situation | Documented result |
|---|---|
| Prerequisites missing | The developer knows Docker Desktop must be running and Node/npm must be available; the Supabase CLI can be invoked via `npx`. |
| Local stack and reset succeed | The CLI runs migrations and recreates the two local Auth accounts and seeded Household/invitation fixtures. |
| Migration, seed, or SQL test fails | The failure remains explicit; the guide directs the reader to the failing CLI/database output rather than implying a usable reset. |
| Browser verification succeeds | The member signs in and verifies Household access, then signs out; the invitee signs in, opens the local fixture invitation, claims an unclaimed named slot, and verifies resulting membership/data. |
| Local stack is stopped | An attempted local Household action visibly fails and does not fall back to hosted Supabase. |
| Production boundary is checked | Password credentials and invitation token are labeled local-only; production remains hosted and Google-only. |

## Main path

1. Start Docker Desktop and run `supabase start` through `npx` from the repository root.
2. Run `db reset`, then `test db`; diagnose any nonzero result before browser testing.
3. From `ClientApp`, run `npm start`; use the fixture member credentials and verify the seeded Household.
4. Sign out, authenticate as the fixture invitee, use the documented fixture URL, and claim one named open slot; verify the joined Household state.
5. Stop local Supabase and verify an attempted local action fails visibly without a hosted fallback; leave the stack stopped when finished (restart and reset before another clean run).

## Side-effect order and invariants

- Reset is destructive to disposable local database state and applies migrations before the seed.
- Complete SQL tests before manual browser actions.
- All credentials, invitation data, and mutations stay in the local Docker stack.
- Never publish or depend on service-role/secret keys, and never imply local failures can switch to production.
- Keep production authentication and configuration behavior unchanged.

## Internal seams

Keep this as a small documentation update: `docs/local-test-environment.md` owns the operational steps and safety notes; `ClientApp/README.md` links to it and describes local development commands; the ticket links to this design handoff. Reuse the current guide and package scripts. No production code, new scripts, or E2E framework are in scope.

## Test seam and matrix

The highest useful verification seam is the documented local CLI/browser workflow, cross-checked against `supabase/config.toml`, `supabase/seed.sql`, existing `supabase/tests/*.test.sql`, and `ClientApp/package.json`.

Verify that the guide accurately covers:

- Prerequisites and local start/stop commands.
- Reset behavior, fixtures, SQL authorization tests, and visible failure handling.
- Both local-only credential pairs and the local-only invitation token.
- Local Angular startup and the member sign-in, sign-out, invitee, and slot-claim flow.
- Stopped-stack failure behavior and the production Google-only boundary.

No automated test is needed for a documentation-only change.

## Open decisions

None. The existing `npx --yes supabase` convention and current local fixtures are sufficient.
