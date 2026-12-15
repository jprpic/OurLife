# Implementation Design: Calendar screen

Source ticket: [Calendar screen](./tickets.md#calendar-screen)

## Context

The pure calendar helper (`src/app/utils/todo-calendar.utils.ts`) already provides month-grid shape, cell flags, fixed English labels, day bucketing, month navigation, date-parameter validation, and the `hasAnyDatedTodo` signal. This ticket adds the screen that consumes it: a top-level `/calendar` route and standalone `CalendarPageComponent` that owns data loading, the active-context and sync-version effects, the one-second clock, and the single selected-date signal.

Two later tickets depend on this one: the list entry button (not touched here) and the detail Back round trip (not touched here, only the navigation contract it will read). One small helper extension is required: `CalendarDayCell` has no per-cell full-date text, which the day buttons need for screen-reader names.

## Module interface

**Route**

- `GET /calendar` (optional `?date=YYYY-MM-DD`) → `CalendarPageComponent`, added to `src/app/app.routes.ts` as a sibling of `/todo` and `/todo/:id`. Bottom navigation is untouched.

**New page component** — `src/app/components/calendar-page/calendar-page.ts|.html|.css|.spec.ts`

- Selector `app-calendar-page`, standalone, no inputs/outputs (route-owned page).
- Injected: `TodoService`, `HouseholdContextService`, `Router`, `ActivatedRoute`, `DestroyRef`.
- State:
  - `todos: signal<TodoItem[]>([])`
  - `now: signal(Date.now())`
  - `error: signal<string | null>(null)`
  - `selectedDate: signal<string>` — initialized once from `route.snapshot.queryParamMap.get('date')` when `isValidCalendarDate` passes, otherwise `localCalendarDate(now())`.
- Derived:
  - `activeTodos = computed(() => sortActiveTodos(todos(), now()))` — filters to active (including the recent-completion window) and applies existing active sorting.
  - `calendar = computed(() => buildCalendarMonth(now(), selectedDate(), activeTodos()))`
  - `selectedCell = computed(() => calendar().weeks.flat().find(cell => cell.isSelected) ?? null)`
  - Agenda rows come from `selectedCell().todos` (already ordered).
- Handlers:
  - `selectDay(date)`: sets `selectedDate`
  - `showPreviousMonth()` / `showNextMonth()`: sets `selectedDate` to `calendar().previousMonthDate` / `nextMonthDate`
  - `goBack()`: `router.navigateByUrl('/todo', { replaceUrl: true })`
  - `openTodo(todo)`: `router.navigateByUrl('/todo/${todo.id}?from=calendar&date=${selectedDate()}')` (no replace)
  - `dayAriaLabel(cell)`: `${cell.fullDateLabel}, ${count} ${count === 1 ? 'todo' : 'todos'} due`
- Template contract (stable selectors for tests):
  - `.back-button` (accessible name `Back`; arrow glyph `aria-hidden`), matching the detail page's pill button styling.
  - `<nav class="month-navigation" aria-label="Month navigation">` with `.month-nav-button` buttons labelled `Previous month` / `Next month`, surrounding `<h2 id="calendar-month-title" class="month-title">`.
  - `<section class="calendar-grid-region" role="region" aria-labelledby="calendar-month-title">` with `.calendar-weekdays`, `.calendar-week`, `.calendar-day` buttons. Classes: `.is-outside-month`, `.is-today`, `.is-selected`; dots are `.day-dot`, getting `.overdue` when `cell.isBeforeToday`. Dot container and day number are `aria-hidden`.
  - Day buttons expose `aria-label="<full date>, <n> todo(s) due"`, `aria-current="date"` only for today, and `aria-pressed` for selected. Standard buttons, no roving tabindex.
  - `<section class="calendar-agenda" aria-labelledby="calendar-agenda-heading">` containing heading `#calendar-agenda-heading` (`.overdue` when selected cell `isBeforeToday`), `.calendar-agenda-list`, `.calendar-agenda-row` (`role="button"`, `tabindex="0"`, `aria-label="Open details for <title>"`, click/Enter/Space activate), and `.calendar-agenda-empty` with exact text `Nothing due this day.`
  - Agenda row content: `.calendar-agenda-title`, display-only `.calendar-favorite-indicator` (rendered only when favorite, wrapping `TodoControlIconComponent` with `name="star"`), and `<app-sync-status [state]="todo.syncStatus" [entityType]="'todo'" />`. No due-date label, no completion or favorite buttons.
  - Empty state when `hasAnyDatedTodo` is false: existing `.empty-state` visual language with `.empty-mark` and copy `No due dates yet.` / `Give a todo a due date to see it on the calendar.` Grid region and agenda are not rendered; Back and month navigation remain.
  - `.todo-error` alert when loading fails, matching existing pages.

**UI/UX conventions to match the app**

- Same `.page-shell` max-width 620px centered container, Arial type scale, uppercase `.section-label` accents, pill buttons with `1px solid var(--border)` and `999px` radius (matching `.back-button`/`.delete-button`), surface cards using `var(--surface)` / `var(--border)` / `var(--surface-shadow)` radii (13–18px) and existing spacing.
- Today uses the accent treatment (`--accent` border/text on `--accent-soft` pill); selected uses the filled action treatment (`--accent-action` background with `--text-on-action` text), visually distinct from today. Adjacent-month cells use `--text-subtle`. Overdue dots and agenda heading use `--danger`. All colors come from the existing CSS custom properties so light/dark themes work unchanged.
- Day cells and agenda rows have visible `:focus-visible` outlines using `--focus-ring`, matching existing rows; touch targets are at least 44px tall.
- Agenda rows reuse the existing todo-row look (surface card, 13px radius, full-row tap target) without the completion/favorite buttons.

**Helper extension** — `src/app/utils/todo-calendar.utils.ts`

- Add `fullDateLabel: string` to `CalendarDayCell`, e.g. `Tuesday, 15 December 2026`, computed with the same fixed-English weekday/month helpers already used for `selectedDateHeading`. No locale APIs, no behavior change elsewhere.

**Navigation contract for the later round-trip ticket**

- Calendar → detail: `/todo/:id?from=calendar&date=YYYY-MM-DD`.
- Calendar opens reading `date`; it never writes the URL while open.

**No new service, model, DI token, persistence, schema, or sync changes.**

## Outcomes

| Situation | Result |
| --- | --- |
| Open with no `date` parameter | Today selected in the current local month; month grid/agenda rendered if a dated active todo exists. |
| Open with valid `date` parameter | That date selected; its month shown and restored. |
| Open with malformed, impossible, empty, or repeated `date` parameter | Falls back to today in the current local month (`isValidCalendarDate` fails → today). |
| Load succeeds with active dated todos | Grid and agenda rendered; `hasAnyDatedTodo: true`. |
| Load succeeds but no active todo has a due date (empty list, undated-only, only done dated todos) | Empty state rendered instead of grid and agenda; Back and month navigation stay available. |
| Load fails | `.todo-error` alert shown; todos cleared → empty state rendered. |
| Active todo due on a grid date | One dot on that exact date; appears in agenda only when that date is selected. |
| Overdue active todo | Stays on its actual past date; its dot has `.overdue`; selecting that day marks the agenda heading `.overdue`. |
| Undated active todo | Never appears in any cell or agenda. |
| Recently completed todo (`< 10s`) | Still active: remains on its due date until settled. |
| Completed todo settled into Done | Absent from grid and agenda. |
| Day without due todos | No dots; selecting it shows `Nothing due this day.` |
| Select in-month day | Selection moves; agenda updates; visible month unchanged. |
| Select adjacent-month day | Selection moves and visible month moves to that cell's month. |
| Previous/next month | Selected date moves one month with day-of-month preserved or clamped; visible month follows. |
| Selected day before today | Full-date heading gets `.overdue`. |
| Agenda row click / Enter / Space | Navigates to `/todo/:id?from=calendar&date=<selected>` (no replace). |
| Back activated | Navigates to `/todo` with `{ replaceUrl: true }`. |
| Active context switches | Todos reload for the new context; selected date is preserved. |
| Sync version changes (`> 0`) | Todos reloaded through `mergeSyncState`; only sync fields refresh; ordering and selected day unchanged. |
| One-second clock crosses local midnight | Today highlight, overdue dots, and overdue heading roll over without reload. |
| Clock crosses the 10-second completion window | Settled todo disappears from grid and agenda on the next tick. |
| Load fails during sync refresh | Existing todos and selection stay untouched. |

## Main path

```text
on component create:
    now = Date.now()
    raw = route.snapshot.queryParamMap.get('date')
    selectedDate = isValidCalendarDate(raw) ? raw : localCalendarDate(now)

    effect(activeContext changes):
        loadTodos()

    effect(syncVersion changes):
        if syncVersion == 0: return
        refreshSyncState()

    every 1s:
        now = Date.now()

loadTodos():
    try:
        todos = unwrap(await todoService.getTodos())
        error = null
    catch e:
        todos = []
        error = messageFor(e)

refreshSyncState():
    try:
        fresh = unwrap(await todoService.getTodos())
        todos = mergeSyncState(todos, fresh)
    catch:
        keep current todos

render():
    activeTodos = sortActiveTodos(todos, now)          // active-only, favorites then newest
    calendar = buildCalendarMonth(now, selectedDate, activeTodos)
    selectedCell = cell in calendar.weeks where isSelected

    if not calendar.hasAnyDatedTodo:
        show Back + month navigation + empty state

    else:
        show Back + month navigation
        show weekday headers and weeks; each cell button:
            number
            dots = one per cell.todos; overdue class when cell.isBeforeToday
            aria-label = cell.fullDateLabel + due count
            aria-current=date when cell.isToday
            aria-pressed=cell.isSelected
        show agenda for selectedCell.todos:
            heading = calendar.selectedDateHeading (overdue when selectedCell.isBeforeToday)
            rows or "Nothing due this day."

selectDay(date): selectedDate = date
showPreviousMonth(): selectedDate = calendar.previousMonthDate
showNextMonth(): selectedDate = calendar.nextMonthDate
openTodo(todo): router.navigateByUrl(`/todo/${todo.id}?from=calendar&date=${selectedDate}`)
goBack(): router.navigateByUrl('/todo', { replaceUrl: true })
```

## Side-effect order and invariants

- Read-only screen: only `TodoService.getTodos()` reads and router navigations. No writes, storage, sync scheduling, or model changes.
- `selectedDate` is always a valid canonical `YYYY-MM-DD`; the visible month is always derived from it; exactly one cell has `isSelected: true`.
- Selecting an adjacent-month cell moves the month implicitly because the visible month derives from `selectedDate`; there is no separate month signal that can drift.
- The route query parameter is read once at page creation and is not rewritten as days are selected. Returning from detail creates a fresh page with `?date=`, which restores the selection.
- Initial load happens through the existing context effect; context changes trigger reload and overwrite todos. Load failure clears todos and sets the error; sync-refresh failure leaves todos and selection untouched.
- Sync refresh only updates `syncStatus`/`pendingFields` via `mergeSyncState`, preserving object order, active sorting, and selected day.
- The one-second clock only updates `now`; all grid flags, completion-window membership, and agenda membership recompute from it without reloading data.
- Agenda order is exactly `sortActiveTodos` order, preserved through the helper's bucketing.
- Back always uses history replacement; agenda-row navigation does not.
- Invariants: no add bar or quick-add; no completion/favorite controls; bottom navigation unchanged.

## Internal seams

- `CalendarPageComponent` owns loading, clock, effects, selected-date state, and navigation handlers; all grid/shape/label rules stay in `buildCalendarMonth` / `isValidCalendarDate`, all active filtering/sorting in `sortActiveTodos`, all label localization in the helper.
- Private phase methods: `loadTodos`, `refreshSyncState`, `initialSelectedDate`, `setError`.
- Reused presentational components: `SyncStatusComponent`, `TodoControlIconComponent`; no new child component or service is needed.
- Helper seam extension: per-cell `fullDateLabel` added to `CalendarDayCell`, using existing private weekday/month formatting; spec extended accordingly.

## Test seam and matrix

**Primary seam:** new rendered spec `src/app/components/calendar-page/calendar-page.spec.ts` using TestBed, fake timers (`toFake: ['Date', 'setInterval', 'clearInterval']`), stub `TodoService` (`getTodos`, `syncVersion: signal(0)`), stub `HouseholdContextService` with `activeContext` signal, stub `Router` (`navigateByUrl`), and stub `ActivatedRoute` with `snapshot.queryParamMap: convertToParamMap(...)`.

Scenarios:

- initial render on today's local month with today selected, weekday header `Mon..Sun`, today/selected treatments, and Back navigating to `/todo` with `replaceUrl`;
- `/calendar` route is registered to `CalendarPageComponent`; bottom nav has no calendar tab (existing app spec already asserts two links);
- valid `date` query parameter restores selected day and month; missing, malformed, and impossible values fall back to today;
- grid renders only overlapping weeks, adjacent-month cells muted/selectable and selecting one moves the month; previous/next chevrons move months and clamp day of month (31 Jan → 28/29 Feb);
- dots appear only for active dated todos on exact due dates, multiple dots for multiple todos, no dots on empty days, overdue dots `.overdue` on past dates, undated and settled-done todos absent;
- selecting a day updates selected state and agenda contents;
- agenda heading shows full English date, `.overdue` for past days, active sorting order (favorite first, newest first), rows show title/favorite indicator/sync marker, no due-date label, no toggle controls; empty day shows `Nothing due this day.`;
- agenda row click and Enter/Space navigate to `/todo/:id?from=calendar&date=<selected>`;
- no active dated todo hides grid and agenda and shows the empty state copy; Back remains;
- day button accessibility: full-date + due-count names, `aria-current="date"` only on today, `aria-pressed` on selected, labelled region/agenda/month navigation, keyboard-operable controls;
- context switch reloads todos and keeps the selected day;
- sync-version change refreshes sync markers via merge without reordering or changing selection;
- clock crossing local midnight updates today/overdue styling; clock crossing the 10-second window drops a just-completed todo;
- load failure renders the error alert and empty state.

**Helper seam:** extend `todo-calendar.utils.spec.ts` with `fullDateLabel` assertions for in-month and adjacent-month cells and selected-date consistency.

## Resolved decisions

- Per-cell full-date label: add `fullDateLabel: string` to `CalendarDayCell` (used directly by day-button accessible names); no separate exported formatting function.
- Detail-origin query contract: `/todo/:id?from=calendar&date=YYYY-MM-DD` (`from=calendar`, `date=YYYY-MM-DD`).
- Empty state layout: Back and month navigation remain visible; only the weekday header/grid/agenda are replaced by the empty state.
- UI/UX follows existing app conventions: 620px page shell, existing CSS custom properties for light/dark themes, pill Back and month-nav buttons, `--accent` today treatment distinct from `--accent-action` selected treatment, `--danger` overdue dots/heading, existing empty-state and todo-row surfaces, visible focus rings and 44px targets.
- No blocking decision remains.
