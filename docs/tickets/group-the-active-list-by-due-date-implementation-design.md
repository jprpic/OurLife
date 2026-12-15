# Implementation Design: Group the active list by due date

Source ticket: [Group the active list by due date](./tickets.md#group-the-active-list-by-due-date)

## Context

`TodoPageComponent` already projects `activeTodos` with `sortActiveTodos(todos, now)` (favorites first, newest created, including the 10-second recent-completion window) and refreshes `now` every second. `TodoListComponent` renders that list flat with DD-MM-YYYY due labels and overdue styling from `todo-due-date.utils.ts`. `TodoArchiveComponent` is separate and stays untouched.

This ticket adds a pure grouping helper, a `Group by due date` toggle in the active heading row, grouped rendering, and an in-memory grouping preference owned by the page. Device persistence is a following ticket and is not part of this design.

## Module interface

### 1. Existing due-date helpers (`src/app/utils/todo-due-date.utils.ts`)

Small addition:

- `localCalendarDate(now: number): string` — returns the local `YYYY-MM-DD` date from `getFullYear/getMonth/getDate`. `isTodoDueDateOverdue` and the new grouping helper both call it so local-date semantics have one source. Existing behavior is unchanged.

### 2. New pure helper (`src/app/utils/todo-due-date-groups.utils.ts`)

No Angular dependencies.

```ts
export type TodoDueDateGroupKind = 'overdue' | 'day' | 'none';

export interface TodoDueDateGroup {
    key: string;        // 'overdue' | 'YYYY-MM-DD' | 'no-due-date'
    kind: TodoDueDateGroupKind;
    label: string;
    todos: TodoItem[];
}

export function groupTodosByDueDate(
    todos: readonly TodoItem[],
    now: number,
): TodoDueDateGroup[];
```

Interface contract:

- Caller passes the already-sorted active todos; the helper never filters, sorts, or mutates them, and preserves input order within every group.
- Each input todo appears in exactly one group; only non-empty groups are returned.
- Output order: `overdue` group (if any), then one `day` group per distinct due date in ascending calendar order, then `none` group only if at least one undated todo exists. Empty input returns `[]`.
- Membership uses the local calendar date of `now`: due date strictly before local today → `overdue`; today or later → its `day` group; `null`/missing → `none`.
- Labels:
  - overdue → `Overdue`
  - day offset 0 → `Today`
  - offset 1 → `Tomorrow`
  - offsets 2–6 → full English weekday of the due date (`Sunday`…`Saturday`)
  - offsets 7–13 → `Next <weekday>`
  - offset 14 and beyond → `formatTodoDueDate(dueDate)` (DD-MM-YYYY)
  - none → `No due date`
- Day offset uses UTC arithmetic on the parsed canonical `YYYY-MM-DD` strings (no local `Date` parsing or `toISOString`); weekday comes from a fixed English name list indexed by UTC day, so device locale never affects labels.

### 3. `TodoListComponent` (`todo-list.ts/html/css`)

- New input: `readonly grouped = input(false)` — defaults off, so existing flat behavior and tests remain valid.
- New output: `readonly groupingToggled = output<boolean>()` — emits the desired next state; never mutates preference itself.
- `protected readonly groups = computed(() => groupTodosByDueDate(this.todos(), this.now()))`.
- `protected toggleGrouping(): void` — emits `!this.grouped()`.
- Markup:
  - Section label text switches between `Today` and `By due date` based on `grouped()`; the `On the list` `<h2>` and `.count` are unchanged.
  - Heading row right cluster `.section-actions` renders the toggle button immediately before `.count`:

    ```html
    <button class="group-toggle" type="button"
        [attr.aria-pressed]="grouped()" (click)="toggleGrouping()">Group by due date</button>
    ```

    The button is native/keyboard operable and visible even when `todos()` is empty; a layout gap between toggle and count is reserved for the future calendar button (no calendar button is rendered).
  - Empty list (`todos().length === 0`): existing `.empty-state` renders in both modes; no group sections.
  - Flat mode: existing single `<ul class="todo-list">` with existing due-label rule.
  - Grouped mode: for each group, a `<section class="due-date-group" [attr.aria-labelledby]="'group-heading-' + group.key">` containing `<h3 [id]="'group-heading-' + group.key">{{ group.label }}</h3>` and one `<ul class="todo-list">`. Headings are normal flow (not sticky); no per-group counts.
  - Row rendering is extracted into one shared `<ng-template #todoRow>` used by both flat and grouped lists, with a `showDueDate` context flag: flat mode `!!todo.dueDate` (unchanged); grouped mode `group.kind === 'overdue' && !!todo.dueDate`. This keeps row semantics, controls, and handlers identical in both modes.
- CSS: styles for `.section-actions`, `.group-toggle` (with `[aria-pressed='true']` accent styling and focus-visible ring), and `.due-date-group` spacing; `.todo-list` styles are reused.

### 4. `TodoPageComponent` (`todo-page.ts/html`)

- New in-memory state: `protected readonly groupByDate = signal(false)`.
- New handler: `protected setGroupByDate(grouped: boolean): void { this.groupByDate.set(grouped); }`.
- Template binds `[grouped]="groupByDate()" (groupingToggled)="setGroupByDate($event)"` on `<app-todo-list>`.
- No storage, service, sync, model, or context changes in this ticket. The signal and handler are the seam the next ticket extends with guarded device-local persistence.

## Outcomes

| Situation | Result |
| --- | --- |
| Initial load | `groupByDate` is `false`; flat list unchanged; section label `Today`; toggle unpressed. |
| Toggle clicked / activated by keyboard while off | Emits `true`; page updates preference; grouped view renders immediately with no reload or loading state. |
| Toggle clicked / activated by keyboard while on | Emits `false`; flat view returns immediately. |
| Active list empty | Toggle still visible in heading row; existing empty-state block shown; no group sections in either mode. |
| Grouped, overdue todos across several past dates | One `Overdue` group first containing all of them in existing active order; each row shows its DD-MM-YYYY label with overdue styling. |
| Grouped, dated todos due today or later | One day group per date present, ascending; labels follow the offset scheme; rows omit due labels. |
| Grouped, no future date present | No empty day groups emitted. |
| Grouped, at least one undated todo exists | Trailing `No due date` group with undated todos in existing order; no due labels. |
| Grouped, all todos dated | No `No due date` group. |
| Grouped row interactions | Complete/reopen, favorite, and open emit exactly as in flat mode. |
| Local midnight passes while grouped | One-second `now` input updates; todos move between groups and labels re-label without reload. |
| Todo completed within recent-completion window | Remains active so stays in its due-date group; once settled into Done it leaves the grouped view. |
| Done archive | Never grouped; no group headings; unchanged. |
| Personal vs Household context | Identical rendering and behaviour; no context branching. |
| Flat mode row due labels | Unchanged for all dated active rows. |
| Accessibility of grouped mode | Each group is a `<section>` labelled by its `<h3>` (one level below the `<h2>` list heading); toggle exposes `aria-pressed`; rows remain lists of actionable buttons. |

## Main path

```text
TodoPageComponent:
    groupByDate = false
    render TodoListComponent(todos = activeTodos(), now = now(), grouped = groupByDate())
    on groupingToggled(value): groupByDate = value

TodoListComponent:
    toggleGrouping():
        emit groupingToggled(!grouped())

    render heading row:
        section label = grouped() ? 'By due date' : 'Today'
        h2 = 'On the list'
        actions = [Group by due date toggle (aria-pressed = grouped())] [count]

    if todos empty:
        render existing empty state

    else if grouped():
        for group in groupTodosByDueDate(todos, now):
            render <section aria-labelledby=group-heading-{key}>
                <h3 id=group-heading-{key}>{label}</h3>
                <ul> rows ... showDueDate = (group.kind == 'overdue') </ul>
    else:
        render <ul> rows ... showDueDate = (todo.dueDate is set)

groupTodosByDueDate(todos, now):
    if todos empty: return []
    localToday = localCalendarDate(now)
    overdue = [], daysByDate = {}, undated = []
    for todo in todos (input order):
        if no dueDate: append todo to undated
        else if dueDate < localToday: append todo to overdue
        else: append todo to daysByDate[dueDate]
    groups = []
    if overdue non-empty:
        push { key: 'overdue', kind: 'overdue', label: 'Overdue', todos: overdue }
    for date in sorted(daysByDate keys):
        offset = UTC day difference(localToday, date)
        push { key: date, kind: 'day', label: labelFor(date, offset), todos: daysByDate[date] }
    if undated non-empty:
        push { key: 'no-due-date', kind: 'none', label: 'No due date', todos: undated }
    return groups
```

## Side-effect order and invariants

- Purely presentational: no persistence, storage, sync, or service calls; the grouping preference lives only in memory and resets on reload/navigation until the next ticket.
- Helper is pure and deterministic from its `todos` and explicit `now`; it does not mutate input, preserves input order, and places every todo in exactly one group.
- Classification compares local calendar dates; UTC arithmetic touches only canonical date strings for offset/weekday calculation.
- Toggling is synchronous; the same one-second `now` signal drives grouping, labels, overdue styling, and active-list membership, so they cannot disagree at midnight.
- The Done archive stays untouched and never grouped.
- Row template is shared, so grouped rows cannot diverge from flat rows in handlers or semantics.
- Existing active sorting remains the sole sort authority; grouping only partitions the already-sorted list.

## Internal seams

- `src/app/utils/todo-due-date-groups.utils.ts` — exported `groupTodosByDueDate` plus types; private date-offset, weekday, and label helpers.
- `src/app/utils/todo-due-date.utils.ts` — `localCalendarDate` shared with `isTodoDueDateOverdue`.
- `TodoListComponent` — `groups` computed, `toggleGrouping`, shared `#todoRow` template, grouped section markup, toggle styles.
- `TodoPageComponent` — `groupByDate` signal and `setGroupByDate` handler; the extension point for the next ticket's guarded device-local storage.

## Test seam and matrix

### 1. Pure helper — new `src/app/utils/todo-due-date-groups.utils.spec.ts`

- overdue group collects multiple past dates and is emitted first;
- label boundaries at offsets 0, 1, 2, 5, 6, 7, 13, 14 with local noon `now`;
- English weekday labels regardless of locale;
- ordering: overdue → ascending day dates → no due date;
- empty groups omitted for gaps in dates;
- trailing `No due date` only when undated todos exist;
- input order preserved within groups;
- local calendar date comparison near timezone boundary;
- re-labelling/regrouping when `now` advances to the next local day;
- empty input returns `[]`.

### 2. Rendered list — extend `src/app/components/todo-list/todo-list.spec.ts` render helper with `grouped` input

- toggle in heading row immediately before count, label `Group by due date`, `aria-pressed` false/true, visible with empty list;
- clicking toggle emits the next boolean;
- section label swaps `Today` ↔ `By due date`; `On the list` heading and count unchanged;
- grouped headings text/order, one `<ul>` per group, sections labelled by `<h3>` one level below `<h2>`, non-sticky headings, no per-group counts;
- due labels and `.overdue` only in the overdue group; omitted in day and no-due-date groups;
- flat mode due labels unchanged;
- grouped empty list renders the existing `.empty-state` and no group sections;
- row interactions inside groups emit the same outputs;
- changing `now` across midnight re-groups and re-labels.

### 3. Rendered page — extend `src/app/components/todo-page/todo-page.spec.ts`

- grouping defaults off; toggle switches view immediately and back;
- section label swap and heading/count unchanged;
- recent-completion todo stays in its group during the window and moves to Done after settling; Done archive is never grouped;
- fake timers and the one-second clock crossing local midnight move a todo between groups and update headings;
- grouping preference remains on when the active context switches between Personal and Household.

## Resolved decisions

- The helper returns groups carrying `key`, `kind`, `label`, and `todos`, so the list component does not re-derive labels or overdue status.
- `TodoListComponent.grouped` defaults to `false` and the toggle emits the next boolean, keeping the list presentational and the preference owned by the page.
- Row markup is shared through one template so flat and grouped modes cannot diverge.
- No calendar button, storage code, schema, sync, or service changes are introduced in this ticket.
- No blocking decision remains.
