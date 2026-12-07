# Household Lists

## Problem Statement

OurLife currently provides local todo and shopping lists, with Google OAuth and Supabase available for future cloud features. Users need a simple way to share a todo list and shopping list with another person without seeing login prompts or setup screens during ordinary use.

## Solution

Add a compact Household/Personal context control beside the `OurLife` title. Personal remains the default local mode. Household creation and joining require Google sign-in, open through a mobile sheet, and do not introduce a startup screen or an extra bottom-navigation destination.

A household has a fixed set of named member slots. The creator names and claims a slot during setup, receives an opaque rotatable invite link, and another signed-in user claims an unclaimed slot through that link. Household data is stored in Supabase; Personal data remains in IndexedDB.

## User Stories

1. As a new user, I want to open directly to my local todo list, so that I am not forced through account setup.
2. As a local user, I want Personal identified as the active context, so that I know the data is private and local.
3. As a local user, I want to create and manage todo items without signing in.
4. As a local user, I want todo steps to remain local and independent of parent completion.
5. As a local user, I want shopping items to remain usable without account setup.
6. As a mobile user, I want the active context beside `OurLife`, so that I know which lists I am editing.
7. As a user, I want household setup and switching in a compact sheet, so that I keep the existing bottom navigation.
8. As a signed-out user, I want Google sign-in only when creating or joining a household.
9. As a creator, I want to enter a household name.
10. As a creator, I want to define a fixed number of named member slots.
11. As a creator, I want to name every slot before sharing the household.
12. As a creator, I want to claim my own named slot during setup.
13. As a creator, I want a shareable invitation link after setup.
14. As a member, I want an invite to open a join flow rather than a general application screen.
15. As an invited user, I want Google sign-in to happen before slot selection.
16. As an invited user, I want to see only unclaimed named slots.
17. As an invited user, I want slot claiming to be atomic, so that nobody can claim the same slot twice.
18. As an invited user, I want stale or already-claimed slots to be reported clearly.
19. As a signed-in user, I want to belong to multiple households.
20. As a signed-in user, I want to switch households from the header.
21. As a household member, I want to edit and rename the household name.
22. As a household member, I want member slot names to remain locked after creation.
23. As a household member, I want all members to have equal todo and shopping permissions.
24. As a household member, I want to leave the household.
25. As a leaving member, I want my slot to become unclaimed and remain available for the invite link.
26. As a leaving member, I want household records to remain for the other members.
27. As a household member, I want all existing todo behavior available in the household context.
28. As a household member, I want separate todo steps, with ordering and completion behavior matching Personal mode.
29. As a household member, I want a shared shopping list with existing category behavior.
30. As a household member, I want unauthorized access to another household rejected.
31. As a household member, I want to rotate the invite link.
32. As a household member, I want a rotated link to invalidate the previous link immediately.
Household members may rename a Household, inspect immutable slot names and claimed/unclaimed status, rotate the active invitation, and leave. Any claimed member has equal management rights. Leaving releases only their slot; leaving the final slot revokes the invitation while retaining the Household and its data.
33. As a household member, I want a link with every slot claimed to show no joinable slots.
34. As a household member, I want to see claimed and unclaimed slot status.
35. As an offline user, I want Personal actions to remain available.
36. As an offline user, I want household writes to fail visibly instead of appearing saved.
37. As an offline user, I want recently cached household reads kept secondary to live data.
38. As a mobile user, I want the sheet to fit small screens and safe-area spacing.
39. As a keyboard or assistive-technology user, I want named controls and clear loading/error states.
40. As a privacy-conscious user, I want Personal data to stay out of the Supabase household model.
41. As a privacy-conscious user, I want household rows readable only by claimed members of that household.
42. As a privacy-conscious user, I want opaque, high-entropy invite tokens rather than guessable identifiers.
43. As a former member, I want database-enforced removal of household read and write access.
44. As a user, I want deleting a todo to remove its household todo steps.
45. As a returning user, I want OAuth completion to resume the preserved create or join action.
46. As a returning member, I want a persisted valid household selection restored after reload.
47. As a signed-out account holder, I want signing out not to delete household records.
48. As a product maintainer, I want tests based on visible behavior and context changes rather than database internals.

## Implementation Decisions

- **Terminology:** Use the project glossary: Household, Personal, Todo, Todo step, Todo description, Shopping category, and Favorite.
- **Highest context seam:** A Household Context service is the preferred integration seam. It owns active scope, available households, active membership, loading, and errors. It persists the active selection locally and exposes one behavior surface to the Todo, To-Buy, and header UI.
- **Header placement:** `OurLife` remains the app title. Add a compact current-context control beside it. Opening it presents a scrollable bottom sheet with Personal, available households, household creation, joining status, and management actions.
- **No startup gate:** The app opens directly to Todo for a new or Personal user. Account prompts occur only for explicit household create or join actions, or unrelated account actions from the existing Account page.
- **Personal scope:** Personal is an explicit persisted local scope backed by existing IndexedDB services. Personal and household records use separate storage/data ownership and do not share a selected-scope migration.
- **Household scope:** A household is a named cloud context containing shared todo, todo-step, and shopping-item records.
- **Membership:** Fixed slots are created with the household. Each slot has an immutable display name and a nullable authenticated-user identifier. A household has at most one record per slot and at most one slot claimed by a given account.
- **Roles:** The v1 model has no owner role. Every claimed member can edit household name and shared lists, leave, and rotate the invite.
- **Joining:** An opaque, high-entropy active token resolves to the household join view. A signed-in account atomically claims one unclaimed slot. Leaving clears the account identifier and releases the slot.
- **Invite rotation:** Any member can invalidate the current token and generate a replacement. A revoked token immediately stops resolving to unclaimed slots.
- **Data model:** Add Household, Household Member, and Invitation Token records. Todo, Todo Step, and Shopping Item records gain a required household identifier in the shared model. Todo Step remains a separate 1:N record, matching the existing domain decision.
- **Constraints:** Database constraints enforce unique household slots, unique account membership per household, active/current token behavior, valid household foreign keys, and todo-step parent ownership. Deleting a todo removes its steps.
- **Authorization:** Row-level security is enabled on every exposed household table. Reads and mutations require a current Household Member record for `auth.uid()` and the target household. Unauthenticated and unrelated accounts receive no household row access.
- **Multiple households:** One account may hold memberships in multiple households. Switching changes UI scope only; it does not copy or merge records.
- **Household writes:** Todo and shopping mutations in Household mode write directly to Supabase. v1 has no offline mutation queue or automatic retry.
- **Household reads:** The app may cache recent household reads locally for continuity. Cache is secondary, read-only during an outage, and never presented as a successful cloud mutation.
- **Connectivity:** Offline Personal writes continue. Offline Household writes show a needs-connection error and do not optimistically claim success.
- **OAuth continuity:** Preserve a create or join continuation across Google OAuth redirect. Successful completion opens the household; failure remains signed in with a recoverable error.
- **UI integration:** Existing Todo and To-Buy screens keep their structure and primary interactions. They source local services in Personal and household services in Household. Bottom navigation remains To-Do, To-Buy, and Account.
- **Selection persistence:** Personal is the fallback when no valid household selection exists. A persisted household selection is restored only if its membership is valid.
- **Supabase migration:** Schema and row-level security changes require a migration before household features are usable. Issue/tracker publication details are unavailable and are not invented.

## Testing Decisions

- Use Vitest and Angular TestBed following existing app and service test patterns.
- Test external behavior rather than implementation details. The Household Context service is the primary state seam.
- Cover the app shell: Personal default, no startup prompt, active household title, switching, and no extra bottom-nav item.
- Cover the sheet: Personal selection, household creation entry, join entry, leave, rename, status, and invite rotation.
- Cover create and join: fixed slot setup, own-slot claim, unclaimed-only join choices, stale-slot failure, duplicate-account prevention, and invite rotation.
- Cover todo behavior in household scope: add, edit, description, favorite, complete/reopen, archive, step order, step completion independence, and delete cascade.
- Cover shopping behavior in household scope: category entry, stable category assignment, reorder, check, and clear checked.
- Cover isolation: switching to Personal hides household items; unrelated accounts cannot read or mutate a household; leaving removes future database access.
- Cover connectivity: Personal IndexedDB operations succeed offline; household writes fail clearly; cached reads remain visibly secondary.
- Include database integration checks for slot uniqueness, account membership uniqueness, foreign keys, active token behavior, and todo-step cascade deletion.

## Out of Scope

- Syncing Personal todo, todo-step, or shopping data to Supabase.
- Offline write queues, retries, conflict resolution, or reconciliation.
- Live collaboration channels and real-time push updates.
- Owner/admin roles, email invitations, and invite approval workflows.
- Editing, removing, adding, or resizing slots after creation.
- Household deletion and account-deletion cleanup.
- QR or alternate invite formats.
- Household discovery, export, chat, attachments, comments, or item history.
- Push notifications and item-level authorship.
- A setup landing page or additional startup navigation.

## Further Notes

- The named-slot join model keeps a leaked link limited to the fixed set of unclaimed slots.
- The model can support multiple households per account without duplicating todo or shopping UI.
- Cached household reads are read continuity, not an offline synchronization implementation.
- UI restrictions alone are insufficient: database constraints and row-level security enforce household isolation.
- Personal remains local even if the account is signed in for another feature.
- Publishing this spec to an issue tracker requires the tracker provider, work-item details, and labels, none of which are available.