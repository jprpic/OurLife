## Problem Statement

Completing a todo gives almost no feedback today: there is no completion sound or visual celebration, the todo lingers in the active list for five minutes after completion even though the user expects it to settle into the Done archive much sooner, and reopening a todo that had crossed into Done silently strips its favorite status. In addition, todos have no optional due date, so the user has no way to record when a task should be done or to spot overdue tasks at a glance.

## Solution

Give todo completion immediate, satisfying feedback and tighten the completion window:

- Completing a todo plays a single modest confetti burst, and the todo moves into the Done archive after 10 seconds instead of five minutes.
- Favorite becomes a property of the todo item that is never cleared by completing, archiving, or reopening it.

Add an optional due date to todo items:

- A due date is a calendar date (not a date-time), set only in the todo detail view after creation. Todo creation stays simple and never asks for a due date.
- The due date is entered with the platform's native date picker. Where the app renders the date as text, it uses the DD-MM-YYYY format.
- The due date is saved with "Save changes" together with title and description, and it appears as a compact label on active list rows. Overdue todos get distinct styling. Active list sorting does not change.
- The due date is fully synchronized for Household todos, including a server schema and sync protocol update.

## User Stories

1. As a todo owner, I want a short confetti burst when I complete a todo, so that finishing a task feels rewarding.
2. As a todo owner, I want the confetti to play only after the completion has actually been saved, so that a failed save does not celebrate a todo that remains active.
3. As a todo owner, I want confetti when I complete a todo from either the overview list or the detail view, so that both completion controls give the same feedback.
4. As a todo owner, I want reopening a completed todo to play no confetti, so that the celebration is reserved for completing work.
5. As a todo owner, I want completing a todo step to play no confetti, so that only completing a full todo is celebrated.
6. As a user who prefers reduced motion, I want confetti to be suppressed automatically, so that the celebration respects my accessibility preference.
7. As a todo owner, I want the confetti to be a single, modest burst from the center of the screen, so that it is cheerful without obscuring the list.
8. As a todo owner, I want a completed todo to remain in the active list for only 10 seconds, so that the active list quickly reflects what is still open.
9. As a todo owner, I want the active list to notice the 10-second boundary promptly, so that a completed todo does not linger for up to a minute.
10. As a todo owner, I want the detail view to notice the 10-second boundary too, so that the favorite star is hidden as soon as the todo is done there as well.
11. As a todo owner, I want a todo completed just now to count as active and a todo completed more than 10 seconds ago to count as done, so that the window boundary is predictable.
12. As a todo owner, I want reopening a todo within the recent-completion window to return it to active without changing its favorite status, so that an accidental completion is safe to undo.
13. As a todo owner, I want reopening a todo from the Done archive to preserve its favorite status, so that the item keeps the importance I assigned to it.
14. As a todo owner, I want a favorite todo to stay a favorite through completion, archiving, and reopening, so that favorite is a stable property of the item.
15. As a todo owner, I want the favorite star hidden while a done todo is shown in the archive, so that archived items read as completed history entries.
16. As a todo owner, I want the Done archive's empty-state text to match the new settling time, so that the app does not describe outdated behavior.
17. As a todo owner, I want an optional due date field in the todo detail view, so that I can record when a task should be done.
18. As a todo owner, I want to pick the due date with a date picker that contains no time component, so that I do not have to think about hours or minutes.
19. As a todo owner, I want todo creation to stay simple and not ask for a due date, so that quickly adding a task remains one input and one submission.
20. As a todo owner, I want the due date saved only when I press "Save changes", so that a half-edited todo does not partially commit.
21. As a todo owner, I want the due date to persist alongside title and description on save, so that all editable todo fields follow one saving model in the detail view.
22. As a todo owner, I want to clear a due date that I no longer need, so that the due date remains optional after it has been set.
23. As a todo owner, I want the due date to survive completion, so that completing a task does not erase when it was due.
24. As a todo owner, I want to keep editing the due date of a completed or archived todo, so that its details remain fully editable like title and description.
25. As a todo owner, I want a compact due-date label on active list rows when a due date is set, so that I can see timing without opening the todo.
26. As a todo owner, I want active rows without a due date to show no extra label, so that undated tasks stay uncluttered.
27. As a todo owner, I want the due date rendered as DD-MM-YYYY wherever the app writes the date as text, so that it matches the European date convention I expect.
28. As a European-locale user, I want the date picker to follow my device locale, so that date entry feels native and familiar.
29. As a todo owner, I want a due date before today to mark the todo as overdue, so that I can recognize overdue work quickly.
30. As a todo owner, I want overdue styling on the active list and in the detail view, so that the warning is consistent wherever I see the date.
31. As a todo owner, I want a due date of today or in the future to display as a normal due date, so that only genuinely late items are emphasized.
32. As a todo owner, I want due dates not to change the active list order, so that favorites and newest-first ordering remain predictable.
33. As a todo owner, I want archive rows to remain unchanged, so that completed history stays focused on titles and completion dates.
34. As a Household member, I want a todo's due date created in one context to synchronize to my other devices, so that the date is available everywhere the todo is.
35. As a Household member, I want a due date change to synchronize as a field patch, so that only what changed is sent.
36. As a Household member, I want an unclear or unchanged due date not to send a patch, so that saving unrelated edits creates no unnecessary sync traffic.
37. As a Household member, I want a due date pulled from the server to appear in my local household data, so that dates set by other members are visible to me.
38. As a Household member, I want a todo without a due date on the server to map to no due date locally, so that existing todos remain valid after the update.
39. As a Household member, I want due dates to keep the same calendar day across timezones, so that a date chosen on one device never shifts by a day on another.
40. As a Household member, I want the Household sync server to accept and return due dates on create, patch, delta, and snapshot pulls, so that the feature works consistently across every sync path.
41. As a Household member, I want the sync server to reject unknown fields as before, so that adding the due date does not loosen the sync protocol.
42. As a Household member, I want the due date included in idempotent create responses, so that retried creates return the same complete todo representation.
43. As a developer, I want a single exported completion-window definition, so that the active-to-Done boundary and any related behavior can never drift apart.
44. As a developer, I want the due date stored as a plain calendar-date value with no timezone conversion, so that timezone bugs cannot creep into storage or display.
45. As a developer, I want one place to format due dates as DD-MM-YYYY and detect overdue state, so that all surfaces stay consistent.
46. As a developer, I want one injectable completion celebration service, so that pages do not depend directly on a confetti library and tests can assert behavior at the service boundary.

## Implementation Decisions

- **Completion window**: Use one exported 10-second threshold as the sole definition of when a completed todo is done. The active-to-Done boundary, the "recent completion" staging, and the favorite behavior all use this threshold. The duplicated five-minute check in the todo service is removed.
- **Favorite preservation**: Completing, archiving, or reopening a todo never changes its favorite status. The previous rule that cleared favorite when reopening an item from Done is deleted from both Personal and Household paths. The favorite star remains hidden in the archive and disabled in the detail view for done items.
- **Continuous time refresh**: The todo overview and the todo detail view each maintain a ticking "now" value refreshed every second, replacing the current 60-second poll on the overview and adding an equivalent refresh to the detail view. This is accepted coarse polling; revisit if list size makes it a performance concern.
- **Completion celebration**:
  - Add a small third-party confetti library (canvas-based, no asset, works offline and with the service worker) and its type package.
  - Wrap it in a single injectable completion-celebration service with a `play()` operation. The service uses `disableForReducedMotion` so users with reduced motion get no animation, and creates its underlying canvas lazily.
  - The burst is a single modest centered burst: roughly 60–80 particles, narrow spread around the center, gentle gravity, and an under-1.2-second lifetime.
  - Pages call the service only after a completion write resolves successfully and only when the todo transitioned from active to complete. Reopening, failed writes, and step completion never call it.
- **Due date model and storage**:
  - Add an optional due date to the todo item: `dueDate: string | null`. The canonical value is a calendar date string in `YYYY-MM-DD` form, with no time or timezone component. Saving and reading never passes the value through a timezone-shifting date conversion.
  - For Personal todos, the due date is stored with the todo item in local persistence.
  - Todo creation always sets the due date to empty; the quick-add flow is unchanged.
- **Due date UI and persistence**:
  - The detail view adds an optional due-date field using a native date input bound directly to the `YYYY-MM-DD` value, so the picker uses the platform locale. The field is available for active, recently completed, done, and archived todos and can be cleared.
  - The date is held in a draft alongside title and description and is persisted only by "Save changes". Saving compares the draft against the stored todo and includes the due date in the same change-detection and update flow as title, description, completion, and favorite.
  - On active list rows (not archive rows), when a due date is set, render a compact due label using DD-MM-YYYY. When no due date is set, render nothing extra.
  - Overdue means the due date is strictly before today's local calendar date. Overdue labels receive distinct styling in the active list and in the detail view. Sorting is untouched: favorites first, then newest creation time.
- **Server schema and sync protocol**:
  - Add a new migration that adds a nullable `due_date` column of database date type to the todos table and replaces the create-entity and patch-entity sync functions with versions that include the due date.
  - The replaced create function accepts `due_date` in the todo field whitelist, inserts it, returns it in created and idempotent responses, and rejects any other unknown field exactly as before.
  - The replaced patch function accepts `due_date` as a patchable todo field and updates the column with the supplied date or null.
  - The delta and snapshot responses include `due_date` in every todo field object.
  - The client Household sync adapter maps the local `dueDate` field to `due_date` in create payloads, normalizes `due_date` back to `dueDate` in pulled and created entities, and treats a missing or null server value as no due date. A due-date change is sent as a patch only when the stored value differs.
  - Deliver the migration to the hosted Supabase project as part of this feature, preserving existing hosted data. Reset the local database and run the database test suite as part of verification.
- **Docs**: Update the done-todo glossary entry to state that favorite is never cleared by completion or reopening (already applied). Add a due-date glossary entry defining it as an optional calendar date set in the detail view that does not affect sorting and marks the todo overdue when earlier than today (already applied). Tick the three feedback items when implemented.

## Testing Decisions

- Tests should assert externally observable behavior and service contracts, not private component methods, internal signal wiring, or library internals.
- **Rendered page components**: Extend the rendered component tests for the todo overview, todo list, and todo detail view. Cover the 1-second refresh moving a completed todo into Done, favorite preservation across completion and reopening, confetti firing only after a successful active-to-complete transition from both the overview and detail completion controls, no confetti on reopen or failure or step completion, due-label rendering and overdue styling on active rows, and saving a due date through "Save changes".
- **Pure todo helpers**: Use the existing pure-logic test suite for the new 10-second threshold and for due-date formatting (DD-MM-YYYY) and overdue detection. Follow the existing pattern of passing an explicit "now" value.
- **Todo service and Household sync adapter**: Use the existing service test harness with an isolated IndexedDB database and a fake sync RPC adapter. Verify due date on create and update, due-date patch only on change, favorite preservation on reopen, and pull normalization of `due_date`, including missing values.
- **Confetti boundary**: Provide a spy confetti-celebration service in component tests and assert call counts at that boundary. Do not unit-test the third-party library.
- **Database SQL tests**: Add a new SQL test file following the existing sync and shopping-category test style. Cover todo create with a due date, patch setting and clearing it, delta/snapshot inclusion, idempotent create response, and rejection of an unknown field.
- Prior art: existing Vitest pure-logic tests for todo completion and sorting, rendered component tests for todo steps and todo list, the TodoService Household adapter harness with a fake RPC, and pgTAP-style SQL tests for sync functions and categories.

## Out of Scope

- A completion sound of any kind; the requested "TING" sound was replaced by confetti.
- A due date time component, reminders, notifications, or recurring due dates.
- Due dates in todo creation, quick-add, or any creation surface beyond the detail view.
- Due-date sorting, filtering, grouping, or calendar views.
- Showing due dates in the Done archive rows.
- Per-user or per-device celebration preferences beyond honoring reduced motion.
- Changing the active-list ordering rules, favorites-first behavior, or todo step behavior.

## Further Notes

- No issue tracker or triage labels are available in the workspace; this spec is written locally and is not published anywhere. Publishing requires those details.
- The confetti library call and its tuning parameters live behind the celebration service so the effect can be adjusted without touching page logic.
- The due-date column is nullable and defaults to null for all existing Personal and Household todos; no backfill is required.
- The hosted migration must follow the existing practice of keeping local migration filenames and the hosted migration registry versions aligned so future pushes work.
