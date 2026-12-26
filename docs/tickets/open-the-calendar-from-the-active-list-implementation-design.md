# Implementation Design: Open the calendar from the active list

Source ticket: [Open the calendar from the active list](./tickets.md#open-the-calendar-from-the-active-list)

## Context

The standalone `/calendar` screen and pure calendar helper already exist. This ticket adds the discoverable entry point from the active todo list: a circular, icon-only calendar button immediately right of the `On the list` heading. The list stays presentational and only emits an output; the todo page owns routing and navigates to `/calendar`.

No service, model, persistence, sync, routing-table, or grouping-preference changes are needed.

## Module interface

**`TodoListComponent`** (`src/app/components/todo-list/todo-list.ts|.html|.css`)

- Add output: `readonly calendarOpened = output<void>();`
- Add handler: `protected openCalendar(): void { this.calendarOpened.emit(); }`
- No new inputs. The button's presence does not depend on `grouped()` or `todos()`.

**Heading markup** (`todo-list.html`)

- Restructure the heading block so the calendar button is the immediate next DOM sibling of `#active-heading` and sits on the same line, visually right of the heading:

```html
<div class="section-heading">
    <div class="section-title">
        <p class="section-label">{{ grouped() ? 'By due date' : 'Today' }}</p>
        <div class="heading-row">
            <h2 id="active-heading">On the list</h2>
            <button class="calendar-button" type="button" aria-label="Open calendar"
                (click)="openCalendar()">
                <svg class="calendar-icon" viewBox="0 0 24 24" aria-hidden="true"
                    focusable="false">…</svg>
            </button>
        </div>
    </div>
    <div class="section-actions">…</div>
</div>
```

- Button contract:
  - `<button type="button" class="calendar-button">`, circular, icon-only (no visible text).
  - Accessible name from `aria-label="Open calendar"`; inline calendar SVG is `aria-hidden="true" focusable="false"`.
  - No `aria-pressed`, no `role`, no toggle semantics.
  - Rendered unconditionally (outside the `@if (todos().length)` / `@if (grouped())` branches), so it appears in flat mode, grouped mode, and with an empty list.
  - Inline SVG rather than extending `TodoControlIconComponent` (that component is scoped to todo completion/favorite controls).

**Styling** (`todo-list.css`)

- Add `.heading-row { display: flex; align-items: center; gap: 10px; }`; keep existing `.section-label`/`h2` styling unchanged.
- `.calendar-button`: circular (`border-radius: 50%`), ~40px diameter, `display: grid; place-items: center`, `padding: 0`, `border: 1px solid var(--border)`, `background: var(--surface)`, `color: var(--text)`, `cursor: pointer`; hover uses `--surface-raised`; `:focus-visible` uses `3px solid var(--focus-ring)` matching existing controls.
- `.calendar-icon`: ~18px, `stroke="currentColor"` calendar glyph.

**`TodoPageComponent`** (`todo-page.ts|.html`)

- Bind `(calendarOpened)="openCalendar()"` on `<app-todo-list>`.
- Handler: `protected openCalendar(): void { this.router.navigateByUrl('/calendar'); }`
- Normal push navigation (no `replaceUrl`): the calendar's own Back already replaces history back to `/todo`.

## Outcomes

| Situation | Result |
| --- | --- |
| List rendered with todos, flat mode | Calendar button rendered immediately right of `#active-heading`; accessible name `Open calendar`; no pressed state. |
| List rendered with todos, grouped mode | Same button rendered in the heading row; grouping output and rendered groups unchanged. |
| Empty list (flat or grouped) | Button still rendered in the heading row alongside the existing empty state. |
| Button focused via keyboard / activated | Native `<button>` activation fires click → `calendarOpened` emitted once. |
| `calendarOpened` emitted in list test | `groupingToggled` not emitted; `grouped` input unchanged; no storage or service call. |
| Todo page receives `calendarOpened` | `router.navigateByUrl('/calendar')` called with no options. |
| Button attributes inspected | `type="button"`, `aria-label="Open calendar"`, no `aria-pressed`; SVG `aria-hidden`. |

## Main path

```text
render todo list:
    section heading = label + heading row
    heading row = h2 "On the list" + calendar button (aria-label "Open calendar")
    section actions = group toggle + count

activate calendar button:
    list.openCalendar() -> calendarOpened.emit()

todo page receives calendarOpened:
    router.navigateByUrl('/calendar')          // normal push, no replaceUrl
```

## Side-effect order and invariants

- `TodoListComponent` stays presentational: no `Router`, no `TodoService`, no storage access. Its only side effect is emitting `calendarOpened`.
- Activating the calendar button never emits `groupingToggled` and never reads/writes the grouping preference; the button has no pressed/toggle state.
- The button is rendered regardless of `todos().length` and `grouped()`, in both modes and with an empty list.
- Visibility and placement are independent of the group toggle; the heading `h2` element and its text remain unchanged.
- Todo page navigation is a push to `/calendar`; the calendar Back remains the history-replacing return to `/todo`.
- No add bar, no changes to bottom navigation, no new service/model/DI token/persistence.

## Internal seams

- `TodoListComponent` owns only the button presentation and `openCalendar()` → `calendarOpened` emission.
- `TodoPageComponent.openCalendar()` owns the routing action.
- Heading wrapper structure (`.section-title` / `.heading-row`) is a private template/CSS seam in the list component.
- No new child component, service, or helper.

## Test seam and matrix

**Primary seam:** extend the rendered `src/app/components/todo-list/todo-list.spec.ts`; add a rendered navigation test in `src/app/components/todo-page/todo-page.spec.ts`.

Scenarios for `todo-list.spec.ts`:

- button is a `<button type="button" class="calendar-button">` and is the immediate next element sibling of `#active-heading`;
- button has accessible name `Open calendar` (via `aria-label`), has no visible text, and its inner SVG is `aria-hidden="true"`;
- button has no `aria-pressed` attribute (non-toggle semantics);
- button renders in flat mode, grouped mode, and with an empty list;
- clicking the button emits `calendarOpened` once, does not emit `groupingToggled`, and leaves grouping output/state unchanged.

Scenario for `todo-page.spec.ts`:

- clicking the rendered `.calendar-button` on the todo page calls `router.navigateByUrl` with `'/calendar'` and no options.

No helper, service, or calendar-page changes are tested because nothing there changes.

## Resolved decisions

- Output name: `calendarOpened` (`output<void>()`), matching existing event-style outputs (`todoSelected`, `groupingToggled`).
- Icon: inline SVG inside the button, keeping `TodoControlIconComponent` scoped to todo controls.
- Placement: `#active-heading` and the button share a `.heading-row` flex row so the button is the heading's immediate next sibling and visually right.
- Navigation: `router.navigateByUrl('/calendar')` with no `replaceUrl`.
- No blocking decision remains.
