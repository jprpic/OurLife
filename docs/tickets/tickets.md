# Tickets: Household Sharing

Add a Household context for sharing Todo, Todo step, and Shopping item data while keeping Personal data local and private. These tickets implement the behavior in `docs/features/household.md`.

Work the frontier: any ticket whose blockers are all done. For this linear sequence, work top to bottom.

## Establish the Household Data Foundation

**Why:** Household Todo, Todo step, and Shopping item sharing cannot be safe or usable until the cloud data model and authorization rules exist.

**What to build:** A Household data foundation that creates fixed member slots, supports opaque invitations, preserves separate Personal storage, and rejects unauthorized household access.

**Blocked by:** None - can start immediately.

**Implementation design:** [Establish the Household Data Foundation](./establish-the-household-data-foundation-implementation-design.md)

- [x] The database defines households, fixed named member slots, household membership, shared Todo, Todo step, and Shopping item records, and invitation tokens.
- [x] Database constraints enforce unique member slots, one-slot-per-account membership, valid foreign keys, active invitation-token behavior, and Todo step ownership.
- [x] Deleting a household Todo removes its household Todo steps.
- [x] Row-level security allows reads and mutations only to current claimed members of the target household.
- [x] Unauthenticated users and unrelated accounts receive no household row access.
- [x] Integration tests cover constraints, delete cascading, and household isolation.

## Add Personal and Household Context Switching

**Why:** Users need an obvious active context before any Household data or setup can be introduced.

**What to build:** The compact context control beside the app title and a bottom sheet that lets a user stay in Personal or switch among valid Household memberships, with no startup gate or extra bottom-navigation destination.

**Blocked by:** Establish the Household Data Foundation.

**Implementation design:** [Add Personal and Household Context Switching](./add-personal-and-household-context-switching-implementation-design.md)

- [x] A new or signed-out user opens directly to Personal To-Do behavior without a setup prompt.
- [x] Personal remains the active and clearly identified context for local IndexedDB Todo, Todo step, and Shopping item actions.
- [x] The header shows a compact current-context control beside the `OurLife` title.
- [x] The control opens a mobile-safe bottom sheet containing Personal and available Household choices.
- [x] Switching contexts changes only the active data scope and does not copy or merge records.
- [x] A persisted Household selection is restored after reload only while its membership remains valid; otherwise Personal is used.
- [x] The app shell keeps only the To-Do, To-Buy, and Account bottom-navigation destinations.
- [x] Tests cover Personal default, active context labels, switching, persisted selection, and sheet accessibility.

## Create a Household

**Why:** A creator needs a complete, sign-in-protected setup path that establishes a named Household and its fixed member slots.

**What to build:** Household creation in the bottom sheet, with Google sign-in only at creation time, a Household name, a fixed number of named slots, creator slot claiming, OAuth continuation, and an opaque shareable invitation.

**Blocked by:** Add Personal and Household Context Switching.

**Implementation design:** [Create a Household](./create-a-household-implementation-design.md)

- [x] Starting Household creation does not trigger a startup prompt or change Personal data.
- [x] The sheet asks for the Household name and fixed number of named slots before setup completes.
- [x] Every slot requires a named display name; the creator is prompted to claim one slot for the current account.
- [x] After setup, the creator belongs to the Household and the active context opens in the new Household.
- [x] Google sign-in is used when needed and the create action resumes correctly after OAuth completion.
- [x] Setup provides an opaque, high-entropy shareable invitation; the original link is usable after setup.
- [x] Authentication or setup failures remain recoverable and visibly report an error.
- [x] Tests cover setup validation, creator slot claim, OAuth continuation, and successful Household activation.

## Join a Household from an Invitation

**Why:** A recipient needs a direct, safe way to join one Household and claim exactly one fixed slot.

**What to build:** Invitation-link resolution that opens a join view, requires Google sign-in before slot selection, shows only unclaimed named slots, and atomically claims one available slot.

**Blocked by:** Create a Household.

**Implementation design:** [Join a Household from an Invitation](./join-a-household-from-an-invitation-implementation-design.md)

- [x] Opening an invitation shows the join flow for that Household rather than a general application screen.
- [x] Signed-out recipients complete Google sign-in before any slot choice is shown.
- [x] OAuth completion resumes the preserved join action and opens the claimed Household on success.
- [x] The join view shows only unclaimed named slots.
- [x] Claiming a slot is atomic and prevents another account or repeated action from claiming it twice.
- [x] A stale, revoked, already-claimed, or full-invitations link reports the failure clearly.
- [x] An account cannot claim more than one slot in the same Household.
- [x] Tests cover sign-in continuation, unclaimed-only choices, duplicate prevention, stale links, and full invitations.

## Manage Household Membership and Invitations

**Why:** Members need to keep Household identity and access current without changing fixed slot structure or personal accounts.

**What to build:** Household rename and leave actions, claimed and unclaimed slot status, invite rotation, and equal-member management behavior from the context sheet.

**Blocked by:** Join a Household from an Invitation.

- **Implementation design:** [Manage Household Membership and Invitations](./manage-household-membership-and-invitations-implementation-design.md)

- [x] Every claimed member can rename the Household and sees a clear success or needs-connection error.
- [x] Slot display names remain locked after creation; the sheet shows claimed and unclaimed status.
- [x] Any member can rotate the invitation.
- [x] A rotated link invalidates the previous link immediately.
- [x] Leaving a Household clears the member account from that slot and makes the slot available through the active invitation.
- [x] Household records remain for the other members after someone leaves.
- [x] A former member loses database read and write access immediately.
- [x] A member can belong to multiple Households and switch among them.
- [x] Tests cover rename, leave, slot status, invitation rotation, and former-member access removal.

## Share Todo and Todo Steps in a Household

**Implementation design:** [Share Todo and Todo Steps in a Household](./share-todo-and-todo-steps-in-a-household-implementation-design.md)

**Why:** Household members need all existing Todo behavior in a shared context, including independent Todo steps.

**What to build:** Todo and Todo step parity for Household mode, with the active context selecting the Personal IndexedDB or live Household data source, existing completion and Favorite behavior, and deletion cascading.

**Blocked by:** Manage Household Membership and Invitations.

- [x] In Household mode, members can add, edit, describe, Favorite, complete, reopen, archive, and delete Todo items.
- [x] The active context selects the Todo and Todo step data source: Personal uses IndexedDB and Household uses live Household storage; switching shows and mutates only the selected scope, without copying or merging records.
- [x] Household members can add, edit, reorder, complete, reopen, and remove Todo steps independently of parent completion.
- [x] Completing or reopening a parent Todo does not alter Todo step completion states.
- [x] Adding a step places it at the end, while completed steps keep their position.
- [x] Deleting a Household Todo removes its separate Todo steps.
- [x] Household writes fail visibly offline and do not appear to save successfully.
- [x] Tests cover visible Todo behavior, context isolation, Todo step independence, and delete cascading.

## Share the Shopping List in a Household

**Why:** Household members need the existing Shopping category workflow as a shared list.

**What to build:** Shared Household Shopping items with the active context selecting the Personal IndexedDB or live Household data source, existing category entry, stable category assignment, reorder, check, and clear-checked behavior.

**Blocked by:** Manage Household Membership and Invitations.

**Implementation design:** [Share the Shopping List in a Household](./share-the-shopping-list-in-a-household-implementation-design.md)

- [x] In Household mode, members can add a Shopping item with a selected Shopping category through the existing global entry pattern.
- [x] A saved Shopping item keeps its assigned category and the category drawer remains a view rather than a creation surface.
- [x] Household members can reorder items within a category, check items, and clear checked items.
- [x] The active context selects the Shopping item data source: Personal uses IndexedDB and Household uses live Household storage; switching shows and mutates only the selected scope, without copying or merging records.
- [x] Household writes fail visibly offline and do not appear to save successfully.
- [x] Tests cover category assignment, reorder, check, clear checked, and context isolation.

## Harden Household Continuity and Offline Behavior

**Why:** The final experience must distinguish live Household data from cached reads and keep Personal available while connectivity is unavailable.

**What to build:** Cross-scope recovery for cached reads, live-data precedence, offline Household write errors, OAuth recovery, and clear loading and error states.

**Blocked by:** Share Todo and Todo Steps in a Household; Share the Shopping List in a Household.

**Implementation design:** [Harden Household Continuity and Offline Behavior](./harden-household-continuity-and-offline-behavior-implementation-design.md)

- [x] Personal IndexedDB Todo, Todo step, and Shopping item actions remain available offline.
- [x] Household reads may use recent cached data only as continuity while clearly remaining secondary to live data.
- [x] Cached Household reads are read-only during an outage and are never presented as successful Household mutations.
- [x] Household writes show a needs-connection error and make no optimistic success claim.
- [ ] Loading, success, and error states are named, visible, keyboard usable, and accessible in the sheet and content screens.
- [ ] Google OAuth failure leaves the user signed in with a recoverable create or join error.
- [ ] The sheet and app shell fit small screens with safe-area spacing and remain usable with keyboard and assistive technology.
- [ ] Tests cover Personal offline actions, cached-read precedence, Household write failures, OAuth recovery, and app-shell accessibility.

# Tickets: Local Test Environment

Create a repeatable, isolated local Household test environment for developers and agents. These tickets implement the behavior in [Local Test Environment](../features/local-test-env.md).

Work the frontier: any ticket whose blockers are all done. For this linear sequence, work top to bottom.

## Establish a Repeatable Local Supabase Reset

**Why:** Household development needs a real, deterministic database and authentication state that never depends on production data.

**What to build:** A local Supabase stack managed by the Supabase CLI and Docker, built from existing migrations and recreated on reset with two real disposable email/password accounts, a Household membership, an unclaimed named slot, and a usable invitation.

**Blocked by:** None - can start immediately.

**Implementation design:** [Establish a Repeatable Local Supabase Reset](./establish-a-repeatable-local-supabase-reset-implementation-design.md)

- [x] The local stack starts and stops through the Supabase CLI and Docker, and no custom Supabase container or Compose stack is required.
- [x] A clean reset builds the schema from the existing migrations and reports migration or seed failures clearly.
- [x] Reset recreates two real local Auth accounts with fixed dummy credentials documented for local use only.
- [x] The fixture contains one claimed Household member slot, at least one unclaimed named slot, and an active invitation with a valid local-only token.
- [x] The existing SQL authorization tests run against the reset local database and pass.

## Separate Local and Production App Configuration

**Why:** Local development must remain unable to read or modify hosted Household data, while deployed builds must keep their existing hosted configuration.

**What to build:** Separate Angular build configuration for local development and production, with local builds using only the local Supabase endpoint and production builds using only the hosted Supabase endpoint.

**Blocked by:** Establish a Repeatable Local Supabase Reset.

**Implementation design:** [Separate Local and Production App Configuration](./separate-local-and-production-app-configuration-implementation-design.md)

- [x] Development configuration defaults to the isolated local Supabase URL and publishable key.
- [x] Production configuration continues to use the hosted Supabase URL and publishable key.
- [x] A failed local connection does not fall back to the hosted environment.
- [x] Local Auth administration or service-role credentials are absent from browser code and the production build.
- [x] Tests verify build-specific configuration and the absence of a local-to-production fallback.

## Add Local Password Sign-in to Account

**Why:** Household testers need a documented way to exercise real local Auth sessions and RLS without Google OAuth.

**What to build:** A local-only email/password sign-in interaction in the existing Account experience, preserving Google sign-in for production and keeping Personal lists accessible without authentication.

**Blocked by:** Establish a Repeatable Local Supabase Reset; Separate Local and Production App Configuration.

**Implementation design:** [Add Local Password Sign-in to Account](./add-local-password-sign-in-to-account-implementation-design.md)

- [x] The development Account experience exposes email/password sign-in for the fixture accounts.
- [x] Local account registration is disabled and public sign-up is not offered.
- [x] The production Account experience remains Google-only and contains no password sign-in form.
- [x] Signing out clears the real local session, and signing in again switches the active account.
- [x] Authentication and local-service errors are visible and recoverable rather than presented as successful actions.
- [x] Focused Angular tests cover local sign-in behavior and verify that build-specific authentication remains separated.

## Smoke-test Seeded Household Access and Invitation Joining

**Why:** A successful reset must prove that a tester can exercise complete authenticated Household behavior with real sessions and database authorization.

**What to build:** A manual browser verification path through the seeded member account, invitation recipient account, unclaimed slot, and real local Household actions.

**Blocked by:** Add Local Password Sign-in to Account.

**Implementation design:** [Smoke-test Seeded Household Access and Invitation Joining](./smoke-test-seeded-household-access-and-invitation-joining-implementation-design.md)

- [x] The seeded member signs in and sees the seeded Household and its data.
- [x] The tester signs out, signs in as the invited account, resolves the fixture invitation, and claims the unclaimed named slot.
- [x] Subsequent Household reads and writes use the real local Supabase session and pass through row-level security.
- [x] The claimed invitee cannot access Household data outside the seeded Household or claim additional slots incorrectly.
- [x] Stopping local Supabase makes authenticated actions fail visibly and never redirects to the hosted database.

## Document the Local Test Environment Workflow

**Why:** Developers and agents need a repeatable setup and browser workflow from a clean machine.

**What to build:** Clear local environment instructions covering tools, startup, reset, database tests, app startup, fixture credentials, and manual Household verification.

**Blocked by:** Establish a Repeatable Local Supabase Reset.

**Implementation design:** [Document the Local Test Environment Workflow](./document-the-local-test-environment-workflow-implementation-design.md)

- [x] Instructions identify Docker and Supabase CLI prerequisites and local startup and shutdown commands.
- [x] Instructions explain database reset, fixture recreation, SQL authorization test execution, and how to recognize migration or seed failures.
- [x] Instructions document the dummy credential pair for each fixture account and clearly mark the credentials as local-only.
- [x] Instructions explain how to start the Angular development build against local Supabase and document the manual member, sign-out, invitee, and slot-claim flow.
- [x] Instructions describe the local-only invitation token and the production Google-only authentication boundary.