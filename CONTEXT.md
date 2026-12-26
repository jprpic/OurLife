# OurLife Context

OurLife organizes everyday tasks and shopping into user-managed lists.

## Data Context

**Active context**:
The selected data scope for the user's lists: Personal or one Household. A Household is selectable only while the current account has a valid membership. Switching contexts changes the active scope; it never copies or merges records.

**Household rename**:
Changing a Household's name updates its displayed name everywhere but is not a context switch: the same Household stays active and open lists are not reloaded. _Avoid_: Context change on rename.

**Unverified Household context**:
A Household shown from the last saved selection before the current account's membership is confirmed. It is displayed only for the account that saved it, remains usable from local data while confirmation is pending or fails, and is replaced by Personal when confirmation succeeds without that Household. _Avoid_: Temporary context, offline household.

**Startup context**:
On launch, the app opens with the context resolved for the signed-in account: the verified Household, Personal when verification rejects the saved Household, or the saved Household as unverified when verification cannot reach the service. Opening waits only a bounded time for that first verification; if it cannot finish, the user can retry or continue with the saved context instead of waiting indefinitely. _Avoid_: Transient Personal default, splash context.

**Refresh**:
Re-checking Household membership and catching up on Household data when the app returns to the foreground, when connectivity returns, or on demand from the Refresh data action. A refresh updates open surfaces in place: it does not change the active context, reload the screen, or discard unsaved drafts. _Avoid_: Context reload, pull-to-refresh.

## Household Synchronization

**Unsynced item**:
A Household item whose latest local change has not been accepted by the server. It is shown at item level only after a synchronization attempt fails or while the device is confirmed offline; a normal fast save does not display it, and a successful acknowledgment clears it. Shopping items have no detail surface, so their unsynced state is communicated by the item-level indicator alone. _Avoid_: Pending item, offline item, failed item.

## Household Membership

**Household membership**:
A signed-in account occupies at most one fixed, named slot in a Household. Members have equal management rights, and slot display names cannot be changed after creation. Leaving clears the account from its slot. If other members remain, the slot is available through the active invitation. If the last member leaves, the invitation is revoked and the Household and its data remain.

## To-Buy Shopping

**Shopping category**:
A user-selected context for grouping an item on the to-buy list. Categories describe where or how the user intends to shop; the app does not infer a category from an item's name or store.

**Global item entry**:
The canonical way to create a shopping item is the top input bar at the top of the to-buy screen. It accepts the item title and the chosen category at creation time; the first letter of a newly added title is capitalized and the remaining text is preserved. A category drawer is a view of existing items, not a separate creation surface.

**Shopping item category reassignment**:
A shopping item's category may change after creation. Reassigning moves the item to the target category's drawer and places it at the end of that category. _Avoid_: Stable category assignment, automatic category inference.

**Shopping item removal window**:
A removed shopping item leaves the list immediately but stays restorable for a short window. Restoring returns it to its category, its original position, and its checked state, and the removal is never applied. A second removal, a completed reorder, or a checked-item clear applies the pending removal first, while leaving the to-buy screen keeps the item. Removal is reachable by swipe and by a per-item control, never by gesture alone. _Avoid_: Soft delete, trash, undo buffer.

**Household**:
The shopping category for household goods, with examples including Jysk, Ikea, and Tedi. It is distinct from Hardware, which covers home improvement and DIY supplies.

## To-Do Tasks

**Todo item**:
A single actionable task that can be active or completed. Its identity is the item itself, not the row or the form that edits it.

**Favorite**:
A user-selected status that marks a todo as personally important. The UI may present it as a star, but the canonical domain term is favorite. It is set or cleared from the overview list or the detail view, never during creation.

**Active todo sorting**:
Active todos are ordered with favorites first, regardless of the creation timestamp. Among favorites, newer items appear before older items; among non-favorites, the same creation-time ordering applies.

**Due date**:
An optional calendar date attached to a todo item, set only in the detail view after creation. It is not a deadline moment and it does not change active todo sorting; a due date before today marks the todo as overdue. _Avoid_: Due timestamp, deadline.

**Due-date group**:
A heading in the active todo list that collects the active todos due on the same calendar day. When active todos are grouped, overdue todos form the first group and active todos without a due date form a trailing group only when non-empty; the Done archive is never grouped. _Avoid_: Date bucket, section.

**Overdue group**:
The first due-date group, collecting every active todo whose due date is before today; unlike the single-day due-date groups, it spans multiple dates.

**No due date group**:
The trailing due-date group, present only when at least one active todo has no due date. _Avoid_: Undated group.

**Done todo behavior**:
A completed todo remains editable in full, including its title and note, and it can be reopened. Favorite is a property of the todo item that completion and reopening never clear: a favorite stays a favorite through the recent-completion window, the done archive, and reopening from done. When done items are shown in the archive, the star is hidden, and the item behaves as a completed history entry.

**Recent-completion window**:
The 10-second period after a todo is completed during which it still counts as active and remains in the active list. Once 10 seconds have elapsed since completion, the todo counts as done and moves to the Done archive. The same window is the sole boundary used by the overview, the detail view, and the completion paths.

**Todo description**:
Optional freeform text attached to a todo item to capture context, reminders, or details that are not part of the item title. It is the same concept currently referred to as the todo note. _Avoid_: Note.

**Todo step**:
A small actionable part of exactly one todo item that contributes to completing it; it has a non-empty title but no separate description and is not a standalone todo item. Steps appear in a user-defined order, new steps are added at the end, and completing a step does not change its position or constrain completion order. Removing a todo item also removes its steps. _Avoid_: Subtask.

**Todo step completion**:
Completing a step records progress within its parent todo; it does not complete the parent, even when every step is complete. Parent completion or reopening does not alter step completion states, and completed steps remain editable and removable while the parent todo is complete.

**Todo step progress**:
The number of completed steps out of the total steps in a todo.

**Todo detail view**:
A dedicated place to inspect and edit a todo item. Opening the detail view is separate from the completion action; the completion radio remains the direct way to mark a task done.

**Calendar view**:
A month overview of active todo items that have a due date, each placed on its due date, with the selected day's active todos listed beneath the month. Overdue todos stay on their actual due date and are visually marked as overdue; opening a todo from the calendar opens its detail view. _Avoid_: Schedule screen, planner, date picker.

**Selected day**:
The calendar day whose active due todos are listed beneath the month overview. Opening the calendar selects today unless the user is returning to a specific day. _Avoid_: Active day, focused day.
