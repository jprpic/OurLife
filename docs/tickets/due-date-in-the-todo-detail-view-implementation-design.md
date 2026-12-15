# Implementation Design: Due date in the todo detail view

Source ticket: [Due date in the todo detail view](./tickets.md#due-date-in-the-todo-detail-view)

## Context

The due-date model, shared helpers, Personal persistence, Household sync, and patch-on-change detection already exist:

- `TodoItem.dueDate: string | null` (`src/app/models/todo.model.ts`) holds a canonical calendar date (`YYYY-MM-DD`) or `null`.
- `src/app/utils/todo-due-date.utils.ts` provides `formatTodoDueDate` (DD-MM-YYYY) and `isTodoDueDateOverdue(dueDate, now)` (strictly before today's local calendar date, never using `toISOString`).
- `TodoService.updateTodo` already persists `dueDate` for Personal todos and emits a Household `dueDate` patch only when it differs in `changedTodoFields`.

The detail view (`TodoDetailPageComponent`) currently edits only title and note, holding them as local draft state and persisting them only through "Save changes". This ticket adds an optional due-date field to that same draft/save model, with native date input and DD-MM-YYYY text with overdue styling.

## Module interface

**`TodoDetailPageComponent`** (`src/app/components/todo-detail-page/todo-detail-page.ts`):

- Draft state: `protected readonly dueDateDraft = signal<string | null>(null)` — canonical `YYYY-MM-DD` or `null`. Loaded from the todo in `loadTodo` (`item?.dueDate ?? null`). Kept separate from the `todo` signal, matching `note`, so unsaved edits never leak into `toggleComplete`/`toggleFavorite`.
- Presenters:
  - `protected readonly dueDateText = computed(() => { const due = this.dueDateDraft(); return due ? formatTodoDueDate(due) : null; })`
  - `protected readonly dueDateOverdue = computed(() => isTodoDueDateOverdue(this.dueDateDraft(), this.now()))`
- Handlers:
  - `protected updateDueDate(value: string): void` — sets draft to `value || null` (a native date input emits `''` when cleared).
  - `protected clearDueDate(): void` — sets draft to `null`.
- `save()` — builds the saved todo as today plus `dueDate: this.dueDateDraft()`, then calls the existing `TodoService.updateTodo(saved)` flow (change detection and patch minimization stay owned by `TodoService`). On success navigates to `/todo`; on failure restores the todo and keeps drafts.

**Template** (`todo-detail-page.html`) — a `.field-group` placed after the note field group and before the steps section:

- `<label for="todo-due-date">Due date</label>`
- `<input id="todo-due-date" type="date" [value]="dueDateDraft() ?? ''" (input)="updateDueDate($any($event.target).value)" />`
- A `Clear` button (e.g. `class="due-date-clear"`) rendered only when `dueDateDraft()` is non-null, calling `clearDueDate()`.
- Companion text `<span class="due-date-text" [class.overdue]="dueDateOverdue()">{{ dueDateText() }}</span>` rendered only when `dueDateDraft()` is set.

The field group is rendered unconditionally inside the `@if (todo(); as currentTodo)` block, so it is available for active, recently completed, done, and archived todos.

**Styles** (`todo-detail-page.css`):

- Native date input reuses the existing `#todo-detail-title, #todo-note, ...` input styling selector (`#todo-due-date`) and its focus-visible outline.
- `.due-date-text` uses muted text (`var(--text-muted)`); `.due-date-text.overdue` uses `var(--danger)` with bold weight for distinct styling.

No new services, ports, utility functions, or DI registrations. `formatTodoDueDate`, `isTodoDueDateOverdue`, and the existing one-second `now` signal are reused.

## Outcomes

| Situation | Result |
| --- | --- |
| Detail opens for a todo with a due date | Date input shows the exact stored `YYYY-MM-DD` value; companion text shows `DD-MM-YYYY`; Clear button is visible. |
| Detail opens for a todo without a due date | Date input is empty; no companion text; no Clear button; no overdue styling. |
| User picks or edits a date | Draft and companion text update immediately; no service call and no persistence until "Save changes". |
| User clears the date input or presses Clear | Draft becomes `null`; companion text and Clear button disappear; no service call until "Save changes". |
| Save with a changed due date | One `TodoService.updateTodo` call containing the draft `dueDate`; navigate to `/todo` on success. |
| Save editing only title/note | `updateTodo` receives the unchanged stored `dueDate`; Household sync emits no `dueDate` patch (existing service behavior). |
| Save fails | Todo state restored, error shown, draft due date retained for retry. |
| Complete or favorite toggle with an unsaved due-date draft | `updateTodo` receives the stored due date, never the draft. |
| Todo is active, recently completed, done, or archived | Due-date field is enabled and editable; completion never clears the stored due date. |
| Draft is before today's local calendar date | Companion text receives `.overdue` styling. |
| Draft is today or later | Companion text renders as a normal due date (no `.overdue`). |
| Local midnight passes while the detail view is open | The one-second `now` refresh re-evaluates overdue styling. |
| Route changes, context switches, or todo not found | Draft resets from the loaded todo (or `null` when not found). |

## Main path

```text
loadTodo(id):
    todo = fetch todo
    dueDateDraft = todo?.dueDate ?? null

updateDueDate(value):
    dueDateDraft = value === '' ? null : value

clearDueDate():
    dueDateDraft = null

render:
    input.value = dueDateDraft ?? ''
    if dueDateDraft is set:
        show formatTodoDueDate(dueDateDraft) as text
        mark overdue when isTodoDueDateOverdue(dueDateDraft, now())
        show Clear button

save():
    saved = { ...currentTodo,
              title: trimmedTitle,
              note: trimmed note or null,
              dueDate: dueDateDraft }
    await TodoService.updateTodo(saved)
    on success: set confirmed todo, navigate to /todo
    on failure: restore current todo, keep dueDateDraft, show error
```

## Side-effect order and invariants

- The draft due date is client-only state; no persistence or sync occurs until "Save changes".
- Because the draft is separate from `todo`, `toggleComplete` and `toggleFavorite` continue sending the stored `dueDate`; unsaved draft changes never leak through those actions.
- Completion preserves the stored due date automatically (existing paths copy the todo unchanged); the due-date field renders unconditionally so done and archived todos remain editable.
- Clearing sends `null`, matching the model and Household patch contract; no `Date` parsing or timezone conversion is applied to a due-date value anywhere.
- Overdue evaluation uses the existing one-second `now` signal and the shared local-calendar helper, so styling reflects the draft and rolls over at local midnight.
- Save failure leaves the draft intact; success navigates away, matching existing title/note behavior.

## Internal seams

- `TodoDetailPageComponent` — owns the draft signal, handlers, computed presenters, and template/CSS bindings.
- `src/app/utils/todo-due-date.utils.ts` — owns formatting and overdue semantics (already implemented and tested).
- `TodoService.changedTodoFields` — owns change detection and patch emission (already implemented and tested); the component only passes the merged todo.

## Test seam and matrix

Highest seam: rendered `TodoDetailPageComponent` in `src/app/components/todo-detail-page/todo-detail-page.spec.ts` using the existing fake `TodoService` (and fake timers with an explicit system time for overdue cases).

| Scenario | Assertion |
| --- | --- |
| Save a due date through "Save changes" | Set the `#todo-due-date` input to `2026-12-31` and click Save → `updateTodo` called once with `dueDate: '2026-12-31'` plus current title/note; navigates to `/todo`. |
| Clear a due date and save | Todo starts with `dueDate: '2026-12-31'`; clear the input (or press Clear) and save → `updateTodo` called with `dueDate: null`. |
| Unrelated edit keeps stored due date | Todo has a stored due date; edit title only and save → `updateTodo` receives the stored due date unchanged. |
| Draft not persisted by completion or favorite | Change the date draft without saving, click complete or favorite → `updateTodo` receives the stored due date, not the draft. |
| Date input binding | Input has `type="date"` and `value` equal to the stored `YYYY-MM-DD`; companion text renders `DD-MM-YYYY`. |
| Overdue styling | With fake timers set to a date after the draft due date, companion text has `.overdue`; with today or future dates it does not. |
| Available on completed todo | A completed todo (including one past the recent-completion window) still renders an enabled date input; saving a new date calls `updateTodo`. |
| Clearing UI | Companion text and Clear button disappear when the draft is cleared. |
| No due date | Input is empty, companion text and Clear button are absent. |

## Resolved decisions

- The draft is held in a separate signal (not mutated onto `todo`) so "Save changes" is the sole persistence path, matching the ticket and existing note draft behavior.
- DD-MM-YYYY text is a companion label beside the native date input, since the native input itself displays per device locale.
- Clearing is supported both by emptying the native input and by an explicit Clear button shown when a date is set.
- No pending blocker or open decision remains.
