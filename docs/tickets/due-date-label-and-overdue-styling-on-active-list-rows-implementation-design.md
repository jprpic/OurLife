# Implementation Design: Due-date label and overdue styling on active list rows

Source ticket: [Due-date label and overdue styling on active list rows](./tickets.md#due-date-label-and-overdue-styling-on-active-list-rows)

## Context

The due-date model and shared helpers already exist:

- `TodoItem.dueDate: string | null` (`src/app/models/todo.model.ts`) stores a canonical calendar date (`YYYY-MM-DD`).
- `src/app/utils/todo-due-date.utils.ts` owns `formatTodoDueDate` (DD-MM-YYYY) and `isTodoDueDateOverdue(dueDate, now)` (strictly before today's local calendar date).
- `TodoPageComponent` already projects active rows with `sortActiveTodos(todos, now)` and refreshes `now` every second; archive rows live in `TodoArchiveComponent` and stay untouched.

The active list rows are rendered by `TodoListComponent` (`todo-list.ts/html/css`), which currently receives only `todos` and has no notion of "now". This ticket adds a compact DD-MM-YYYY due label and overdue styling to active rows only.

## Module interface

**`TodoListComponent`** (`src/app/components/todo-list/todo-list.ts`):

- New input: `readonly now = input.required<number>()` — the current timestamp in ms, bound from the page's existing one-second `now` signal so active-row classification uses the same clock as active-list membership.
- Presenters:
  - `protected formatDueDate(dueDate: string): string` → delegates to `formatTodoDueDate`.
  - `protected isDueDateOverdue(todo: TodoItem): boolean` → delegates to `isTodoDueDateOverdue(todo.dueDate, this.now())`.

**`TodoPageComponent` template** (`todo-page.html`):

- Pass `[now]="now()"` to `<app-todo-list>`.

**Template** (`todo-list.html`) — a span placed between `.todo-title` and `<app-sync-status>`, rendered only when the todo has a due date:

```html
@if (todo.dueDate) {
<span class="todo-due-date" [class.overdue]="isDueDateOverdue(todo)">{{ formatDueDate(todo.dueDate) }}</span>
}
```

**Styles** (`todo-list.css`):

- `.todo-due-date`: compact, muted (`var(--text-muted)`), small Arial label, `white-space: nowrap`, non-shrinking (`flex: 0 0 auto`).
- `.todo-due-date.overdue`: `var(--danger)` and bold, matching the detail view's overdue treatment.
- Narrow the existing `.is-complete > span` strike-through rule to `.is-complete .todo-title` so a recently completed todo still shown in the active list keeps its title struck through and its due label unstruck.

No new services, ports, utility functions, DI registrations, or persistence paths. `TodoArchiveComponent`, `sortActiveTodos`, and `TodoService` are unchanged.

## Outcomes

| Situation | Result |
| --- | --- |
| Active row with a due date strictly before today's local date | Renders `.todo-due-date` with DD-MM-YYYY text and the `.overdue` class. |
| Active row with a due date equal to today | Renders `.todo-due-date` with DD-MM-YYYY text, no `.overdue`. |
| Active row with a future due date | Renders `.todo-due-date` with DD-MM-YYYY text, no `.overdue`. |
| Active row with `dueDate: null` (or missing) | Renders no due-date element at all. |
| Recently completed todo still in the active list window | Treated as an active row: due label renders with the same rules; title remains struck through, due label does not. |
| Todo moves into Done archive | Archive rendering is unchanged; no due date is shown there. |
| Local midnight passes while the overview is open | The page's one-second `now` tick updates the input; overdue styling re-evaluates without reload. |
| Row interactions (open, complete/reopen, favorite) | Unchanged; the label is non-interactive and adds no handlers. |
| Active list ordering | Unchanged: favorites first, then newest creation time (`sortActiveTodos` untouched). |

## Main path

```text
overview page:
    now ticker updates now every second
    render TodoListComponent(todos = activeTodos, now = now)

TodoListComponent row render:
    title, sync status, favorite as before
    if todo.dueDate is set:
        label text = formatTodoDueDate(todo.dueDate)        // DD-MM-YYYY
        overdue = isTodoDueDateOverdue(todo.dueDate, now)   // strictly before local today
        render <span class="todo-due-date" [class.overdue]="overdue">label text</span>
    else:
        render nothing extra
```

## Side-effect order and invariants

- Purely presentational: no persistence, sync, or service calls are introduced.
- The shared helpers remain the sole authority for DD-MM-YYYY formatting and overdue semantics; no dates go through timezone-shifting conversions.
- `TodoListComponent` uses the parent-supplied `now` (not its own clock), so active-list membership and overdue styling cannot disagree at midnight.
- `sortActiveTodos` and `TodoArchiveComponent` are untouched; archive rows show no due dates.
- The due label is appended inside the existing row without altering click, keyboard, complete, or favorite behavior.

## Internal seams

- `src/app/utils/todo-due-date.utils.ts` — owns formatting and overdue semantics (already implemented and tested).
- `TodoListComponent` — owns row presentation wrappers (`formatDueDate`, `isDueDateOverdue`), label markup, and label CSS.
- `TodoPageComponent` — owns the one-second `now` clock; only binds it to the list.
- Archive and sorting modules remain unchanged.

## Test seam and matrix

Highest existing seam: rendered `TodoListComponent` in `src/app/components/todo-list/todo-list.spec.ts`. Its `render` helper gains `fixture.componentRef.setInput('now', ...)` with an explicit local timestamp (no fake timers needed), covering:

| Scenario | Assertion |
| --- | --- |
| Due date on active row | With `dueDate: '2026-12-31'` and `now` on 2026-12-15 local, `.todo-due-date` text is `31-12-2026` and has no `.overdue`. |
| Overdue due date | With `dueDate: '2026-12-14'` and `now` on 2026-12-15 local, `.todo-due-date` has `.overdue`. |
| Today is not overdue | With `dueDate: '2026-12-15'` and `now` on 2026-12-15 local, `.todo-due-date` has no `.overdue`. |
| Future is not overdue | With `dueDate: '2026-12-16'` and `now` on 2026-12-15 local, `.todo-due-date` has no `.overdue`. |
| No due date | With `dueDate: null`, no `.todo-due-date` element is rendered. |
| Clock rollover | Re-rendering with a `now` on the next local day turns a previously-today date's label overdue. |

Existing `TodoListComponent` tests are updated to supply `now`. Existing `TodoPageComponent` and `TodoArchiveComponent` tests continue to pass; archive tests already assert no favorite/due extras and require no new expectations.

## Resolved decisions

- `now` is a required input on `TodoListComponent` bound from `TodoPageComponent`'s one-second signal, rather than the child reading `Date.now()` itself. This keeps one shared clock per projection and makes overdue tests deterministic with an explicit time, matching the existing helper pattern.
- Formatting/overdue call the shared `todo-due-date.utils.ts` helpers; no additional combined view-model helper or DI port is introduced.
- The existing `.is-complete > span` rule is narrowed to `.todo-title` so recently completed active rows do not strike through the due label.
