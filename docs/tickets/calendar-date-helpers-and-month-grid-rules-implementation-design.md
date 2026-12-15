# Implementation Design: Calendar date helpers and month grid rules

Source ticket: [Calendar date helpers and month grid rules](./tickets.md#calendar-date-helpers-and-month-grid-rules)

## Context

The calendar screen needs deterministic month-grid, date-shape, and label rules independent of Angular, services, persistence, and the device locale. Existing helpers establish the conventions to follow: `localCalendarDate(now)` in `src/app/utils/todo-due-date.utils.ts` for local calendar dates, and `src/app/utils/todo-due-date-groups.utils.ts` for fixed English labels and UTC date-string arithmetic without locale APIs or timezone shifts.

This ticket creates only the pure helper module and its Vitest spec. The calendar page, entry button, and detail round trip are separate tickets and are not touched here.

## Module interface

New module: `src/app/utils/todo-calendar.utils.ts` (no Angular imports).

```ts
export interface CalendarDayCell {
    date: string;              // canonical YYYY-MM-DD
    dayNumber: number;         // 1..31
    inVisibleMonth: boolean;
    isToday: boolean;
    isSelected: boolean;
    isBeforeToday: boolean;
    todos: TodoItem[];         // supplied active todos with dueDate === date, input order
}

export interface CalendarMonth {
    monthTitle: string;                  // e.g. "December 2026"
    weekdayHeaders: readonly string[];   // ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]
    weeks: CalendarDayCell[][];          // Monday-first rows, every row overlaps the visible month
    selectedDateHeading: string;         // e.g. "Tuesday, 15 December 2026"
    previousMonthDate: string;           // selected date moved one month back, day clamped
    nextMonthDate: string;               // selected date moved one month forward, day clamped
    hasAnyDatedTodo: boolean;
}

export function buildCalendarMonth(
    now: number,
    selectedDate: string,
    todos: readonly TodoItem[],
): CalendarMonth;

export function isValidCalendarDate(value: string | null | undefined): value is string;
```

Interface contract:

- **Caller-owned resolution**: the caller validates a supplied `date` parameter with `isValidCalendarDate` and otherwise falls back to `localCalendarDate(now)`. `buildCalendarMonth` requires a valid canonical `selectedDate`; the visible month is derived solely from it, so selecting any cell date or a returned previous/next date moves the month with no separate month state.
- **Active todos in, read-only out**: `todos` are the already-ordered active todos. The helper never filters by completion state, never sorts, never mutates input, and preserves input order in every cell's `todos` array.
- **Bucketing**: a todo appears only on the cell whose `date` equals its exact `dueDate`. Overdue todos stay on their actual past date. Undated todos never appear on the grid. Dated todos outside the visible grid never appear in cells, but still count for `hasAnyDatedTodo`.
- **Cell flags**: computed against the local calendar date of `now` using canonical `YYYY-MM-DD` string comparison: `isToday` is equality, `isSelected` is equality with `selectedDate`, `isBeforeToday` is strictly less than today (for all cells, including adjacent-month cells).
- **Grid shape**: Monday-first. Leading cells fill from the previous month back to the Monday of the first week; trailing cells fill from the next month forward to the Sunday of the last week. Rows are only those overlapping the visible month — no empty trailing week, no placeholder cells.
- **Fixed English labels**: weekday headers are `Mon`…`Sun`; month names are `January`…`December`; selected heading is `<Weekday>, <D> <Month> <YYYY>` with no leading zero on the day. Weekday is derived from UTC day arithmetic, matching `todo-due-date-groups.utils.ts`.
- **Month navigation**: `previousMonthDate` / `nextMonthDate` keep the selected day of month when it exists in the target month and otherwise clamp to the target month's last day.
- **Validity**: `isValidCalendarDate` accepts only `^\d{4}-\d{2}-\d{2}$` strings that round-trip as a real calendar date (month 1–12, day within that month's length including leap years). `null`, `undefined`, empty, malformed, and impossible values return `false`.

## Outcomes

| Situation | Result |
| --- | --- |
| Valid mid-month selected date, no todos | Grid built around selected month; all cells have correct flags; `todos` empty; `hasAnyDatedTodo: false`. |
| Month starting Monday and ending Sunday (e.g. February 2027) | 4 week rows, 28 in-month cells, no adjacent-month cells. |
| Month with partial first/last weeks (e.g. December 2026) | Leading/trailing cells carry real adjacent-month dates with `inVisibleMonth: false`; flags use their real dates. |
| Active todo due on a grid date | Appears only in that date's cell. |
| Multiple todos on one date | Cell `todos` preserve supplied order. |
| Overdue active todo | Stays on its actual past-date cell; that cell reports `isBeforeToday: true`; it is never moved to today. |
| Undated active todo (`dueDate: null`) | No cell contains it; `hasAnyDatedTodo` ignores it. |
| No active dated todos anywhere | `hasAnyDatedTodo: false` (screen shows its empty state instead of grid/agenda). |
| Dated todo outside the visible grid | Not present in any cell; `hasAnyDatedTodo: true`. |
| Selected date is today | Same cell reports both `isToday: true` and `isSelected: true` (page renders distinct treatments from separate flags). |
| Selected date is in the past | Selected cell reports `isBeforeToday: true` (page applies danger styling to heading and dots). |
| Leap day `2028-02-29` | Valid. `2025-02-29`, `2026-02-30`, `2026-04-31`, `2026-13-01`, `2026-00-10` | Invalid. |
| Missing/malformed parameter: `null`, `''`, `'2026-1-5'`, `'15-12-2026'`, `'2026-12-15T00:00'`, `' 2026-12-15'` | `isValidCalendarDate` returns `false`. |
| Month navigation from 31 January | Previous → 31 December; next → 28 February (29 in leap year). |
| Month navigation from 31 March / 31 May / 31 December | Next → 30 April / 30 June / 31 January of next year. |
| `now` crosses local midnight | Same selected date/grid, but `isToday` and `isBeforeToday` flags shift for cells; no reload or extra state. |
| Weekday headers | Always `Mon, Tue, Wed, Thu, Fri, Sat, Sun`, independent of device locale. |

## Main path

```text
buildCalendarMonth(now, selectedDate, todos):
    localToday = localCalendarDate(now)
    (year, month, day) = parse valid selectedDate
    visibleMonth = (year, month)

    todosByDate = bucket todos by todo.dueDate when dueDate is non-empty
        (append in input order)
    hasAnyDatedTodo = any supplied todo has a non-empty dueDate

    firstOfMonth = canonical(visibleMonth.year, visibleMonth.month, 1)
    leadingCount = Monday-first weekday index of firstOfMonth        // 0..6
    lastOfMonth = canonical(visibleMonth.year, visibleMonth.month, lastDayOfMonth)
    trailingCount = 6 - Monday-first weekday index of lastOfMonth    // 0..6

    firstCellDate = addDays(firstOfMonth, -leadingCount)
    cellCount = leadingCount + daysInVisibleMonth + trailingCount
    cells = for offset in 0 .. cellCount - 1:
        date = addDays(firstCellDate, offset)
        cell = {
            date,
            dayNumber: day-of-month(date),
            inVisibleMonth: month-of(date) == visibleMonth and year-of(date) == visibleMonth.year,
            isToday: date == localToday,
            isSelected: date == selectedDate,
            isBeforeToday: date < localToday,
            todos: todosByDate[date] or [],
        }
    weeks = chunk cells into rows of 7

    return {
        monthTitle: monthName(visibleMonth.month) + " " + visibleMonth.year,
        weekdayHeaders: fixed Mon..Sun,
        weeks,
        selectedDateHeading: fullWeekday(selectedDate) + ", " + dayNumber + " " +
            monthName + " " + year,
        previousMonthDate: shiftMonthKeepingDay(selectedDate, -1),
        nextMonthDate: shiftMonthKeepingDay(selectedDate, +1),
        hasAnyDatedTodo,
    }

isValidCalendarDate(value):
    if value is null/undefined or not matching ^\d{4}-\d{2}-\d{2}$: return false
    (year, month, day) = numeric parts
    if month not in 1..12: return false
    if day < 1 or day > lastDayOfMonth(year, month): return false
    return true
```

## Side-effect order and invariants

- Purely functional: no persistence, storage, sync, service, clock, or Angular calls. Same inputs always produce equivalent output.
- Input todos array and todo objects are never mutated; each cell receives a new array preserving input order.
- Local-date decisions (`isToday`, `isSelected`, `isBeforeToday`, current local day) use canonical local date strings from `getFullYear/getMonth/getDate` (via existing `localCalendarDate`). UTC arithmetic only converts canonical strings to day numbers, adds/subtracts days, reads weekdays, and finds month lengths; no `new Date('YYYY-MM-DD')` parsing, no `toISOString`, no locale APIs.
- UTC date construction handles 4-digit years without the `Date.UTC` 0–99 year remapping quirk (set the full UTC year explicitly).
- Visible month is always the selected date's month; the selected date always appears in exactly one cell with `isSelected: true`, inside the visible month.
- Every emitted week row contains exactly 7 cells; first cell is Monday, last cell is Sunday; every row contains at least one visible-month cell.
- `hasAnyDatedTodo` is computed from all supplied todos, independent of the visible month.
- Month shifting clamps without rolling into a neighbouring month, so the returned dates are always valid calendar dates in the intended adjacent month.

## Internal seams

- Exported interface: `buildCalendarMonth`, `isValidCalendarDate`, `CalendarMonth`, `CalendarDayCell`.
- Private date-arithmetic helpers: canonical parse/serialize, UTC day number ↔ date, add days, day-of-month, last-day-of-month, Monday-first weekday index, month shift with clamping.
- Private presentation helpers: fixed English weekday/month constants, full weekday name, month title, selected heading.
- Private view helpers: todo bucketing by due date, week-row construction.
- Reuses `localCalendarDate` from `todo-due-date.utils.ts`.
- No DI registrations, ports, services, or model changes; no existing production files change.

## Test seam and matrix

New pure Vitest spec `src/app/utils/todo-calendar.utils.spec.ts`, testing only the exported interface with explicit local `now` values (local noon and midnight boundaries), following `todo-due-date-groups.utils.spec.ts`:

- week rows: Monday-first row layout, only overlapping weeks (4-row February 2027 with no adjacent cells; 5-row December 2026), every row has 7 cells and no empty trailing week;
- adjacent-month cells: real dates, `inVisibleMonth: false`, first cell Monday / last cell Sunday;
- cell flags: `isToday`, `isSelected`, `isBeforeToday` for in-month, adjacent-month, and today-selected cells;
- bucketing: one todo on exact date, multiple todos preserving input order, overdue todos on actual past dates, undated excluded from grid;
- `hasAnyDatedTodo` true when dated todos exist only outside the visible month, true normally, false for empty/undated-only input;
- month navigation: day preserved when valid, clamping across month lengths (Jan 31 → Feb 28/29, Mar 31 → Apr 30, May 31 → Jun 30, Dec 31 → Jan 31 next year, backwards);
- date-parameter validity: valid dates, leap day, non-leap Feb 29, impossible days/months, malformed formats, null/undefined/empty/whitespace;
- English labels: weekday headers exactly `Mon`…`Sun`, month title and full selected-day heading (e.g. `Tuesday, 15 December 2026`) independent of locale;
- midnight rollover: advancing `now` across local midnight flips `isToday` and `isBeforeToday` flags for the same selected date while the grid shape and heading stay stable.

## Resolved decisions

- Module path `src/app/utils/todo-calendar.utils.ts`, exported `buildCalendarMonth`, `isValidCalendarDate`, `CalendarMonth`, `CalendarDayCell`.
- Caller resolves the `date` parameter (via `isValidCalendarDate` or `localCalendarDate(now)`); `buildCalendarMonth` takes a valid selected date and derives the visible month from it.
- All labels live in the helper so the calendar page stays free of English date constants.
- No service, model, persistence, or existing production file changes; no blocking decision remains.
