# Smoke-test Seeded Household Access and Invitation Joining: Implementation Design

## Context

The ticket needs a repeatable manual browser path proving that local Auth sessions, seeded Household membership, invitation joining, shared Todo and shopping actions, database authorization, and visible local-service failures work end to end.

The current reset seeds Household membership and invitation data but no Todo or shopping rows. The smoke run will create representative rows through the app and verify that both members can read them. The current documented fixture token, `ourlife-local-invitation-2026`, cannot pass the join page's 43-character base64url validation. Keep that validation and replace the fixture token with a deterministic 43-character URL-safe local token; update the seed, seed-contract test, and local instructions to use the same value.

## Module interface

The external interface is a manual runbook:

1. From the OurLife repository root, start and reset local Supabase, then run its database tests.
2. From `ClientApp`, start the Angular development build.
3. Use Account, the context chooser, the invitation join page, Todo, and To-Buy to exercise the two local accounts.

Inputs are the documented local member and invitee credentials plus the valid fixture invitation token. Success is established by visible Household state and data that persists across reloads and account switching. Errors must remain visible and must not imply a successful operation.

## Outcomes

| Situation | Result |
|---|---|
| Local reset or database tests fail | Stop the run and report the command failure; do not treat the environment as ready. |
| Seeded member signs in | Account shows the member and the context chooser lists `Local Test Household`. |
| Member creates a Todo and shopping item | Both are real local Household rows and remain visible after reload. |
| Invitee resolves the fixture invitation | Only unclaimed named slots are offered. |
| Invitee claims Bea | The claim succeeds once, and the Household becomes active for the invitee. |
| Both members access Household data | The member-created rows are visible to the invitee; a real edit persists after reload. |
| Invitee opens the invitation after joining | The page reports existing membership and offers no additional slot to claim. |
| Cross-Household access is attempted | Existing SQL authorization tests prove another Household is unreadable and unrelated users cannot read or write its rows. |
| Local Supabase is stopped during a write | The app reports the failed Household action and does not claim success or fall back to hosted Supabase. |

## Main path

1. Start Docker and local Supabase. Reset the database and run `supabase test db`; stop if either command fails.
2. Start the development app. Sign in as `member@ourlife.test`, confirm `Local Test Household` is available, and select it.
3. Create a uniquely named Todo and shopping item through their normal pages. Reload and verify both still appear.
4. Sign out through Account and sign in as `invitee@ourlife.test`. Open the fixture invitation URL. Confirm only Bea and Casey are offered, then claim Bea.
5. Confirm the Household is active for the invitee and the member-created Todo and shopping item are visible. Edit one item, reload, and confirm the change persisted.
6. Reopen the invitation URL. Confirm the page reports that the invitee is already a member and does not offer another slot.
7. Rely on the database suite for cross-Household RLS denial; in the browser confirm the account's context list contains only its actual membership.
8. Stop local Supabase and attempt a new Household write. Confirm a visible failure and no successful-looking update. Restart and reset the stack if continuing local work.

## Side-effect order and invariants

- Reset precedes browser writes and replaces local database state. Browser-created sample rows are disposable and are removed by the next reset.
- The fixed fixture token is local test data, must satisfy the join route's token format, and is stored in the database only as its digest.
- All app operations use the development build's local Supabase client and the current real Auth session.
- Shared-data evidence comes from normal app interactions, not mocked sessions or direct database inserts.
- Existing SQL tests remain the proof of cross-Household authorization. The browser smoke path does not need a second reset fixture Household.
- A stopped local service must never cause the app to use hosted Supabase.

## Internal seams

No new runtime module is needed. The runbook exercises the existing Account menu and `AuthService` for sessions, `HouseholdContextService` for membership and scope, `HouseholdJoiningService` and the join page for invitation resolution and claiming, and `TodoService` / `ToBuyService` for shared data. Keep the procedure in local test documentation rather than the app shell.

## Test seam and matrix

The highest useful seam is the manual browser path against local Supabase, preceded by `supabase test db` and the existing development/production build-configuration checks.

- Assert the fixture token documented for the browser is 43 URL-safe characters and matches the digest seeded and checked by `seed_contract.test.sql`.
- Sign in as the member and verify Household membership.
- Create Todo and shopping rows through the UI; reload and verify persistence.
- Sign out, sign in as the invitee, resolve the invitation, and claim one unclaimed named slot.
- Verify shared rows and a persisted edit as the invitee.
- Reopen the invitation and verify an existing member cannot claim another slot.
- Run the existing SQL checks for unrelated-account and cross-Household read/write denial.
- Stop local Supabase and verify a new Household write fails visibly without a hosted fallback.

Do not add browser E2E infrastructure.

## Open decisions

None. The fixture token remains strictly validated and is corrected to the join route's required format; sample list data is created during the smoke run; existing SQL tests cover cross-Household RLS denial. No canonical domain term or business rule changes.
