# Tickets: Todo Steps

Add lightweight, ordered checklist steps to todo detail views while keeping parent todo completion independent. This implements the todo steps feature specification and the accepted separate-record storage decision.

Work the frontier: any ticket whose blockers are all done. For this linear sequence, work from top to bottom.

## Add Todo Step Model and Persistence Contract

**Why:** A clear step record and persistence contract are required before the detail UI can safely manage checklist progress.

**What to build:** The end-to-end data foundation for steps that belong to exactly one todo, with stable positions and the same title conventions as todo titles.

**Blocked by:** None — can start immediately.

- [x] A step is represented as a distinct record with an identifier, parent todo identifier, non-empty title, completed state, and integer position scoped to that parent.
- [x] Steps can be loaded for one parent todo and ordered by their stored positions.
- [x] A step can be added at the end with a capitalized title; blank or whitespace-only titles are rejected.
- [x] A step title can be explicitly updated and saved with first-letter capitalization.
- [x] Step completion can be toggled independently of parent todo completion.
- [x] Step positions can be changed and persisted without changing completion state.
- [x] A single step can be deleted.
- [x] Mutations are saved immediately, while title edits remain unsaved until an explicit save.
- [x] Persisted step data remains correct after reload.

## Add Todo Step Management to the Detail View

**Why:** Todo owners need to see and update checklist progress directly in the existing todo detail view.

**What to build:** A detail-view checklist that supports adding steps, toggling each step, and viewing progress without changing parent todo completion.

**Blocked by:** Add Todo Step Model and Persistence Contract.

- [x] The existing todo detail route renders the step checklist in the parent detail view without a separate step route.
- [x] The add-step field appears at the bottom of the checklist and submits a non-empty title.
- [x] Successful additions append the step, capitalize its title, clear the field, and dismiss the mobile keyboard.
- [x] Blank submissions are ignored and leave the checklist unchanged.
- [x] Each row has a dedicated completion control on the left.
- [x] Checking or reopening a step updates only that step and persists immediately.
- [x] Completing a step never completes or reopens the parent todo.
- [x] Completing or reopening the parent todo never changes any step completion state.
- [x] A completed/total count appears in the detail view only when the todo has at least one step.
- [x] The overview list and todos with no steps show no step progress indicator.

## Add Inline Step Editing and Deletion

**Why:** Todo owners need to correct, cancel, and remove steps while retaining completed and parent-complete checklist behavior.

**What to build:** Inline title editing and inline step deletion confirmation in the existing detail checklist.

**Blocked by:** Add Todo Step Management to the Detail View.

- [x] Tapping a step title enters inline edit mode for that step.
- [x] Edit mode replaces the right-side row actions with Save and Cancel.
- [x] Save is disabled for empty or whitespace-only drafts.
- [x] Saving persists the edited title and applies first-letter capitalization.
- [x] Keyboard Done saves the title edit; Cancel discards the unsaved draft.
- [x] Completion and edit controls do not reorder completed steps.
- [x] Completed steps remain editable and removable.
- [x] Steps remain editable and removable when the parent todo is complete.
- [x] Deleting a step opens inline confirmation rather than a modal.
- [x] Confirming deletion removes only that step and updates the checklist and progress immediately.
- [x] Cancelling deletion leaves the step unchanged.

## Add Accessible Step Reordering

**Why:** Todo owners need to control checklist order independently from completion, including without a pointer.

**What to build:** Pointer and keyboard reordering with immediate persistence and screen-reader announcements.

**Blocked by:** Add Todo Step Management to the Detail View.

- [x] Each normal step row exposes a dedicated drag handle separate from completion and deletion actions.
- [x] Pointer dragging from the handle reorders the checklist and persists the new positions immediately.
- [x] Keyboard users can pick up a step with Space, move it with the arrow keys, drop it with Space, and cancel with Escape.
- [x] Completion and title editing do not reorder steps.
- [x] Moving a step keeps it at the chosen position in the stored integer position order.
- [x] Position changes are announced to screen readers.
- [x] Reordering remains available for completed steps and when the parent todo is complete.

## Add Parent Cascade Deletion and Inline Confirmation

**Why:** Deleting a todo must not unexpectedly leave its checklist records behind and must warn only when a warning is useful.

**What to build:** A complete parent-delete flow that removes linked steps when present and preserves the existing direct-delete flow for todos without steps.

**Blocked by:** Add Todo Step Model and Persistence Contract.

- [x] Deleting a todo removes every step linked to that todo.
- [x] Cascade deletion is verified through persisted reload data and leaves no orphaned steps.
- [x] A todo without steps retains the current direct delete flow.
- [x] A todo with steps shows inline parent-delete confirmation explaining that its steps will also be removed.
- [x] Confirming parent deletion removes the todo and all of its steps.
- [x] Cancelling parent deletion leaves the todo and all of its steps unchanged.

## Add Todo Step UI and Persistence Tests

**Why:** Focused tests must prove the externally visible behavior and persistence contract across reloads and parent cascade deletion.

**What to build:** A focused test suite at the todo detail UI seam and an isolated persistence seam for the completed feature.

**Blocked by:** Add Todo Step Management to the Detail View, Add Inline Step Editing and Deletion, Add Accessible Step Reordering, and Add Parent Cascade Deletion and Inline Confirmation.

- [ ] Detail UI tests observe rendered interactions for adding, completing, reordering, editing, inline step deletion, parent-delete confirmation, and progress visibility.
- [ ] Detail UI tests verify calls across the service boundary rather than private component methods or signal implementation.
- [ ] Persistence tests use an isolated test database and verify immediate saves and data after reload.
- [ ] Persistence tests verify stable position ordering and independent step completion states.
- [ ] Persistence tests verify title Save persistence and cascade deletion when a parent todo is removed.
- [ ] The existing todo completion, sorting, favorite, and archive behavior remains passing.
