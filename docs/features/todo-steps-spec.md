## Problem Statement

Some todos describe a larger piece of work that is easier to act on as a short sequence of concrete steps. Today, a todo has a title and a description, but no way to track progress through those actions without making each action a separate todo.

## Solution

Add lightweight todo steps that are managed inside the parent todo detail view. Steps provide an ordered, checkable progress list while remaining subordinate to the parent todo: they have titles only, no separate detail pages, and completing them never completes the parent automatically.

## User Stories

1. As a todo owner, I want to add steps to a todo's detail view, so that I can break larger work into concrete actions without cluttering the main todo list.
2. As a todo owner, I want each step to have only a title, so that the parent todo description remains the place for context and details.
3. As a mobile user, I want an add-step input at the end of the steps, so that adding a step feels familiar and keeps the new action in sequence.
4. As a todo owner, I want a blank or whitespace-only step to be rejected, so that my list cannot contain empty actions.
5. As a todo owner, I want a new step's first letter capitalized while its remaining text is preserved, so that step titles follow the app's title convention.
6. As a mobile user, I want the add field cleared and the keyboard dismissed after adding a step, so that I can return to reviewing the list after the common single-step entry.
7. As a todo owner, I want new steps appended to the end, so that adding a step does not unexpectedly disturb my existing order.
8. As a todo owner, I want a dedicated completion control on the left of each step, so that completion is explicit and easy to tap.
9. As a todo owner, I want to complete steps in any order, so that the list does not impose dependencies I did not intend.
10. As a todo owner, I want completing a step to update only that step, so that progress does not silently change the parent todo's completion state.
11. As a todo owner, I want completing every step to leave the parent todo active until I complete it myself, so that step progress and todo completion remain distinct.
12. As a todo owner, I want completing or reopening the parent todo to leave step completion unchanged, so that the two levels of completion remain independent.
13. As a todo owner, I want completed steps to stay in their chosen positions, so that checking an action does not reorder my plan.
14. As a todo owner, I want a completed/total progress count when a todo has steps, so that I can see progress at a glance in its detail view.
15. As a todo owner, I want no progress indicator when a todo has no steps, so that an unstarted checklist does not show a meaningless 0/0 count.
16. As a todo owner, I want step progress shown only in the detail view, so that the overview list remains focused on the parent todos.
17. As a todo owner, I want to tap a step title to edit it inline, so that I can correct an action without opening another page or using an edit icon.
18. As a todo owner, I want an explicit Save action for a title edit, so that the result is clear even when I do not use the keyboard's Done action.
19. As a todo owner, I want Cancel to discard an unsaved title edit, so that I can leave the step unchanged when I change my mind.
20. As a todo owner, I want an empty title edit to remain unsaved with Save disabled, so that editing cannot turn a valid step into a blank one.
21. As a todo owner, I want the first letter capitalized when saving a title edit, so that edited titles follow the same convention as newly added steps.
22. As a todo owner, I want completed steps to remain editable and removable, so that completion does not lock the checklist.
23. As a todo owner, I want steps to remain editable and removable when the parent todo is complete, so that completing the parent does not freeze its details.
24. As a mobile user, I want a dedicated drag handle to reorder steps, so that reordering is distinct from completing a step or scrolling the list.
25. As a keyboard user, I want to pick up a step with Space, move it with the arrow keys, drop it with Space, or cancel with Escape, so that reordering does not require a pointer.
26. As a screen-reader user, I want step position changes announced, so that I know where a reordered step moved.
27. As a todo owner, I want step additions, completion changes, and reordering saved immediately, so that I do not lose progress by leaving the detail view.
28. As a todo owner, I want a saved title edit persisted when I choose Save, so that the displayed title remains after reopening the todo.
29. As a todo owner, I want deleting a step to ask for inline confirmation, so that an accidental tap does not immediately remove it without a modal dialog.
30. As a todo owner, I want deleting a parent todo with steps to explain inline that its steps will also be removed, so that the cascade is not surprising.
31. As a todo owner, I want deletion of a todo without steps to retain its current flow, so that adding steps does not add confirmation friction to unrelated todos.
32. As a todo owner, I want steps stored as distinct records linked to one parent todo, so that the 1:N relationship remains clear and can map to a future relational database.

## Implementation Decisions

- Add step management to the existing todo detail experience; steps have no independent route or detail view.
- Use the domain terms **todo**, **todo description**, and **step**. A step is not a standalone todo and has no separate description.
- Represent each step as a distinct record linked to exactly one parent todo. Include an identifier, parent todo identifier, non-empty title, boolean completion state, and integer position scoped to that parent.
- Keep step records in local-first IndexedDB and persist mutations immediately, except title edits, which persist when explicitly saved. Deleting a parent todo also deletes its steps.
- Keep parent todo completion independent from step completion in both directions. Steps remain editable and removable regardless of their own completion or the parent's completion.
- Append new steps and maintain user-controlled order with the stored integer position. Completion does not affect order.
- Show completed/total only when one or more steps exist, and only in the detail view.
- Use an add-step input at the bottom of the list. Ignore blank submissions, capitalize the first letter using the existing todo-title convention, clear the field, and dismiss the keyboard after a successful add.
- In a normal row, place completion on the left and the drag handle and delete action on the right. Tapping the title enters inline editing. Keep completion visible but disabled while a row is being edited or its deletion is being confirmed.
- In edit mode, replace the right-side actions with Save and Cancel. Save applies the existing title capitalization convention; keyboard Done also saves. Cancel discards the draft, and Save is disabled for an empty or whitespace-only title.
- Use inline confirmation, not a modal, to delete a step. For parent todo deletion, show inline confirmation only when steps exist and explain that they will be removed; preserve the current flow when none exist.
- Support pointer dragging from a dedicated handle and keyboard reordering with Space to pick up/drop, arrow keys to move, and Escape to cancel. Announce position changes to assistive technology.
- Supabase implementation and migration are out of scope; the separate-record relationship is chosen to map naturally to a future relational schema.

## Testing Decisions

- Tests should verify externally observable behavior and service contracts, not private component methods, Angular signal implementation, or IndexedDB internals.
- At the todo detail UI seam, test rendered interactions for adding, completing, reordering, editing, inline deletion confirmation, parent-delete confirmation, and progress visibility. Observe the UI and calls across the service boundary.
- At the persistence-service seam, use an isolated IndexedDB test database to verify immediate saves, data after reload, stable ordering, and cascade deletion.
- Prior art includes existing Vitest coverage for todo completion/sorting behavior and component event contracts in the todo list and archive. There are not currently detail-page or persistence-service tests, so these two focused seams extend the current suite.

## Out of Scope

- A separate step detail page or per-step description.
- Automatic parent completion when all steps are complete, or automatic step changes when the parent is completed or reopened.
- Step progress in the main todo overview or a 0/0 indicator.
- A Supabase schema, migration, or network-backed persistence.
- To-Buy item drag reordering; it remains deferred until after To-Do steps.

## Further Notes

- The separate-record relationship, boolean completion, and integer position are recorded in the accepted storage ADR.
- To-Buy first-letter capitalization is a separate shopping behavior already recorded in the To-Buy feature spec.
