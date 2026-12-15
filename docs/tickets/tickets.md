# Tickets: Todo Completion and Due Dates

Improve todo completion feedback and add an optional calendar due date, per `docs/features/todo-completion-and-due-dates.md`.

Work the **frontier**: any ticket whose blockers are all done. Tickets 1 and 4 have no blockers and can proceed in parallel; the rest form two independent chains.

## 10-second completion window with live refresh

**Why:** Completed todos should settle into Done quickly and predictably instead of lingering in the active list for five minutes.

**What to build:** One exported 10-second completion-window definition is the sole authority for when a completed todo counts as done. The overview list, the detail view, and both Personal and Household completion paths use it (the duplicated five-minute checks are removed). The overview's "now" refreshes every second instead of once a minute, and the detail view gains an equivalent one-second "now" refresh so the favorite star hides as soon as a todo is done there too. A todo completed just now counts as active; a todo completed more than 10 seconds ago counts as done. The Done archive's empty-state text describes the new settling time.

**Blocked by:** None — can start immediately

Design: [10-second completion window with live refresh — implementation design](./10-second-completion-window-with-live-refresh-implementation-design.md)

- [x] A single exported completion-window definition drives the active-to-Done boundary everywhere; no duplicated five-minute threshold remains in the Personal or Household completion paths.
- [x] A todo completed within the last 10 seconds is treated as active and shown in the active list; one completed more than 10 seconds ago is treated as done and moves to the Done archive.
- [x] The overview notices the 10-second boundary promptly via a one-second refresh.
- [x] The detail view notices the 10-second boundary promptly and hides the favorite star as soon as the todo is done there.
- [x] Pure-helper tests cover the 10-second threshold with an explicit "now".
- [x] Rendered component tests for overview and detail view show the refresh moving a completed todo into Done at the boundary.
- [x] The Done archive empty-state text matches the 10-second settling behavior.

## Favorite survives completion, archiving, and reopening

**Why:** Assigning a favorite is an important signal the user should not lose silently when a task is completed or reopened.

**What to build:** Favorite becomes a stable property of the todo item. Completing, archiving, or reopening a todo never changes its favorite status, in both Personal and Household paths and in the pure completion helper. Reopening a todo within the recent-completion window or from the Done archive preserves its favorite status. The favorite star remains hidden for done items in the archive and disabled in the detail view for done items, and can be toggled back on for an active item.

**Blocked by:** 10-second completion window with live refresh

Design: [Favorite survives completion, archiving, and reopening — implementation design](./favorite-survives-completion-archiving-reopening-implementation-design.md)

- [x] Completing a todo never changes its favorite status.
- [x] Reopening a todo, either within the recent-completion window or from the Done archive, preserves its favorite status in Personal and Household paths.
- [x] The previous rule that cleared favorite on reopening from Done is removed from the pure helper and both service paths.
- [x] The favorite star stays hidden in the Done archive and disabled in the detail view for done items.
- [x] Pure-helper and service tests assert favorite preservation across completion, archiving, and reopening; stale expectations that reopen clears favorite are replaced.

## Confetti celebration on successful completion

**Why:** Finishing a task should feel rewarding without distracting from the active list.

**What to build:** Completing a full todo plays a single modest centered confetti burst after the completion write resolves successfully, from both the overview list and the detail view. Reopening a todo, failed completion writes, and completing a todo step never play confetti. Users with reduced motion get no animation. The effect lives behind one injectable completion-celebration service with a `play()` operation, using an offline- and service-worker-safe canvas library added for this feature, with the underlying canvas created lazily. The burst is roughly 60–80 particles, narrow spread around the center, gentle gravity, and an under-1.2-second lifetime.

**Blocked by:** 10-second completion window with live refresh

Design: [Confetti celebration on successful completion — implementation design](./confetti-celebration-on-successful-completion-implementation-design.md)

- [x] Completing an active todo from the overview list plays one confetti burst only after the completion write succeeds.
- [x] Completing an active todo from the detail view plays one confetti burst only after the completion write succeeds.
- [x] A failed completion write plays no confetti.
- [x] Reopening a completed todo plays no confetti.
- [x] Completing a todo step plays no confetti.
- [x] Reduced-motion users get no confetti animation.
- [x] The confetti library and its tuning parameters are accessed only through a single injectable completion-celebration service.
- [x] Component tests provide a spy celebration service and assert call counts at that boundary; the third-party library itself is not unit-tested.

## Due-date model, helpers, and Household sync protocol

**Why:** A todo needs one optional calendar date that stays stable across timezones and synchronizes between Household devices.

**What to build:** Todo items gain an optional `dueDate` stored as a plain calendar date (`YYYY-MM-DD`, with no time or timezone conversion). New todos always start with no due date, leaving creation and quick-add unchanged. One shared place formats due dates as DD-MM-YYYY and detects overdue (a due date strictly before today's local calendar date). Personal todos persist the field in local storage. The Household server schema adds a nullable `due_date` column to todos, and the create, patch, delta, and snapshot sync paths accept and return it—including idempotent create responses—while still rejecting unknown fields. The client Household sync adapter maps create payloads from `dueDate`, normalizes `due_date` back to `dueDate` on pulls and creates, treats missing or null server values as no due date, and sends a due-date patch only when the stored value differs. The same calendar day is preserved across timezones.

**Blocked by:** None — can start immediately

Design: [Due-date model, helpers, and Household sync protocol — implementation design](./due-date-model-helpers-and-household-sync-protocol-implementation-design.md)

- [x] Todo items carry an optional calendar-date due date; creating a todo always sets no due date.
- [x] One shared helper formats due dates as DD-MM-YYYY and one shared helper detects overdue against an explicit "now".
- [x] Personal todos persist the due date locally without timezone shifting.
- [x] The Household schema has a nullable `due_date` date column, and create, patch, delta, and snapshot sync functions accept and return it in every todo field object.
- [x] The Household create-entity function returns `due_date` in created and idempotent responses and still rejects unknown fields.
- [x] The Household patch-entity function sets or clears `due_date` and still rejects unknown fields.
- [x] The client Household sync adapter sends `due_date` on create, normalizes `due_date` (including missing or null) on pull and create, and patches the due date only when it changes.
- [x] SQL tests cover todo creation with a due date, patching it on and clearing it, delta/snapshot inclusion, idempotent create response, and unknown-field rejection.
- [x] Service tests cover due date on create and update, due-date patch only on change, and pull normalization of `due_date` including missing values.
- [x] The migration is applied to the hosted Supabase project preserving existing data, with local migration filenames and hosted registry versions aligned; the local database is reset and the SQL test suite passes.

## Due date in the todo detail view

**Why:** Users need a place to record when a task should be done without complicating quick creation.

**What to build:** The todo detail view adds an optional due-date field using the platform's native date picker bound directly to the calendar-date value, so it follows the device locale and contains no time component. The field is available for active, recently completed, done, and archived todos, can be cleared, and survives completion. The date is held in a draft alongside title and description and is persisted only by "Save changes", following the same change-detection and update flow; saving unrelated edits creates no due-date sync patch. Overdue due dates receive distinct styling in the detail view, and dates rendered as text use DD-MM-YYYY. Due date remains editable on completed and archived todos.

**Blocked by:** Due-date model, helpers, and Household sync protocol

Design: [Due date in the todo detail view — implementation design](./due-date-in-the-todo-detail-view-implementation-design.md)

- [x] The detail view has an optional due-date field using the native date picker with no time component, bound directly to the `YYYY-MM-DD` value.
- [x] The due date is saved only when "Save changes" is pressed, together with title and description.
- [x] A due date can be cleared and remains optional after being set.
- [x] The due date survives completion and remains editable for active, recently completed, done, and archived todos.
- [x] Dated text in the detail view renders as DD-MM-YYYY; overdue due dates receive distinct styling; today or future dates display as normal due dates.
- [x] Rendered detail-view tests cover saving a due date through "Save changes", clearing it, and overdue styling.

## Due-date label and overdue styling on active list rows

**Why:** Seeing timing and overdue work at a glance helps users prioritize without opening each todo.

**What to build:** Active list rows show a compact due-date label in DD-MM-YYYY when a due date is set, with distinct styling when the date is before today; rows without a due date show no extra label. Archive rows remain unchanged and show no due dates. Active list ordering is untouched: favorites first, then newest creation time.

**Blocked by:** Due-date model, helpers, and Household sync protocol

Design: [Due-date label and overdue styling on active list rows — implementation design](./due-date-label-and-overdue-styling-on-active-list-rows-implementation-design.md)

- [x] Active list rows render a compact DD-MM-YYYY due label when a due date is set.
- [x] Active list rows with an overdue due date receive distinct styling; today or future dates display as normal due dates.
- [x] Active list rows without a due date render no extra label.
- [x] Done archive rows are unchanged and show no due dates.
- [x] Active list sorting is unchanged: favorites first, then newest creation time.
- [x] Rendered list tests cover due-label rendering, overdue styling, and the no-label case.
- [x] The remaining due-date feedback item is ticked once this ticket lands.
