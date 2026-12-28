# Tickets: Calendar view

Add a month overview of active due todos, per `docs/features/calendar-view.md`.

Work the **frontier**: any ticket whose blockers are all done. For a purely linear chain that means top to bottom.

## Calendar date helpers and month grid rules

Design: [Calendar date helpers and month grid rules](./calendar-date-helpers-and-month-grid-rules-implementation-design.md)

**Why:** The calendar's date arithmetic, grid shape, and labels must be deterministic and testable away from Angular and persistence concerns.

**What to build:** A new pure helper module that takes an explicit local `now`, the selected date, and already-ordered active todos, and returns everything the calendar screen needs. It computes Monday-first week rows that overlap only the visible month, with leading and trailing adjacent-month cells; for each day cell its canonical date, whether it belongs to the visible month, whether it is today, whether it is selected, whether it is before today (overdue), and the active todos due that day in input order. It also computes the selected day's full English date heading, the fixed English weekday header labels and month names, previous/next month dates that keep the same day of month and clamp to the month's last day, whether a supplied `date` parameter is a valid calendar date, and whether any active todo has a due date (for the empty state). All arithmetic uses local calendar dates and fixed English constants with UTC date-string arithmetic, matching the existing due-date grouping helper and avoiding locale APIs or timezone shifts. The module has no Angular dependencies, preserves input order, and introduces no service, model, or persistence changes.

**Blocked by:** None — can start immediately

- [x] The helper builds Monday-first week rows overlapping the visible month only, with no empty trailing week.
- [x] Leading and trailing adjacent-month cells carry their real dates and are marked as outside the visible month.
- [x] Each day cell reports today, selected, and before-today status using local calendar dates against the explicit `now`.
- [x] Active todos are bucketed on their exact due date in input order; overdue todos stay on their actual past dates and undated todos stay off the grid.
- [x] Selected-date and visible-month state behave as one: selecting any cell (including adjacent-month cells) moves the month, and previous/next month navigation keeps the day of month where possible and clamps otherwise.
- [x] Missing, malformed, or impossible `date` parameter values are reported as invalid so the caller can fall back to today.
- [x] Weekday headers, month names, and the full selected-day heading use fixed English labels.
- [x] The helper reports whether any active todo has a due date.
- [x] Pure-helper tests cover grid rows, adjacent-month cells, cell flags, day bucketing and input order, day clamping across month lengths, date-parameter validity, English labels, and the has-any-dated-todo signal.

## Calendar screen

Design: [Calendar screen](./calendar-screen-implementation-design.md)

**Why:** Users need a dedicated month overview showing when active work is due and reading the selected day's todos without leaving the month.

**What to build:** A top-level `/calendar` route and standalone calendar page component. The page loads todos through the existing todo service, reloads on active-context changes, refreshes sync markers through the existing sync-state merge when the sync version changes, and runs the same one-second clock that drives `now`. It filters to active todos using the existing active-completion rule and delegates grid and label rules to the pure calendar helper. The selected date is the single navigation state; on open it is today in the current local month unless a valid `date` query parameter supplies a date, otherwise it falls back to today. The screen renders a Back control (history-replacing navigation to the todo list), a month title with previous/next chevrons, a fixed Monday-first English weekday header, and the month grid of day buttons. Each day shows its number and one dot per active todo due that day, with no dots on empty days; today and the selected day have distinct visual treatments; days before today use the existing danger styling for their dots. Tapping a day selects it; tapping an adjacent-month day selects that date and moves the month. Beneath the grid, a labelled agenda section shows the selected day's full English date heading (danger styling when before today) and the day's active todos as read-only rows showing title, a display-only favorite indicator, and sync marker, with no due-date label, no completion or favorite toggle, and existing active todo sorting. Each row is a single full-row activation target that opens the todo detail view carrying calendar-origin information and the selected date. An empty day shows `Nothing due this day.`; when no active todo in the current context has a due date, the month grid and agenda are replaced by a calm empty state explaining that due dates populate the calendar. The calendar has no add bar or quick-add and the bottom navigation is unchanged. The grid is an accessible labelled region; each day button exposes its full date, the number of active todos due that day, today as the current date, and its selected state; the agenda is a labelled section and month navigation and Back are labelled standard buttons, all keyboard operable.

**Blocked by:** Calendar date helpers and month grid rules

- [x] `/calendar` renders the calendar screen with Back returning to the todo list using history replacement, and the bottom navigation has no calendar tab.
- [x] The calendar opens on the current local month with today selected, or restores a valid `date` parameter, and falls back to today for missing, malformed, or impossible values.
- [x] The month title has previous/next chevrons; grid rows overlap only the visible month; weekday headers are fixed English starting Monday; adjacent-month cells are muted but selectable and move the month.
- [x] Today and the selected day are visually distinct; selecting a day fills the agenda and updates the selected state.
- [x] Each active dated todo appears on its exact due date as a dot; overdue todos stay on their past date with danger-styled dots; undated active todos never appear.
- [x] The selected-day agenda shows the full English date heading with danger styling for past days, uses existing active todo sorting, and renders rows with title, favorite indicator, and sync marker but no due-date label and no completion or favorite controls.
- [x] Each agenda row opens the todo detail view with calendar-origin information and the selected date.
- [x] An empty day shows `Nothing due this day.`; without any active dated todo the screen shows the empty state instead of the grid and agenda.
- [x] The calendar follows Personal and Household context changes, refreshes sync markers when the sync version changes, keeps a just-completed todo during the recent-completion window, drops it once settled into Done, and rolls today's highlight and overdue styling across local midnight via the one-second clock.
- [x] Screen readers get full date and due-count names on day buttons, current-date and selected state announcements, and labelled grid, agenda, and month navigation; day buttons, chevrons, Back, and agenda rows are keyboard operable.
- [x] Rendered calendar page tests cover initial state, date parameter restore and invalid fallback, grid and dot rendering, day selection, month navigation and clamping, adjacent-month selection, overdue styling, empty day line, no-due-dates empty state, agenda content and ordering, calendar-origin navigation, context switching, sync-version refresh, and clock crossing midnight and the recent-completion window.

## Open the calendar from the active list

Design: [Open the calendar from the active list](./open-the-calendar-from-the-active-list-implementation-design.md)

**Why:** Users need a discoverable entry point to the calendar where they already view their active list.

**What to build:** The todo list component gains a circular, icon-only calendar button immediately to the right of the `On the list` heading, with the accessible name `Open calendar`. It is not a toggle, exposes no pressed state, does not read or change the grouping preference, renders in both flat and grouped modes, and stays visible when the active list is empty. The list remains presentational and emits a calendar-navigation output; the todo page owns the routing action and navigates to `/calendar`.

**Blocked by:** Calendar screen

- [x] The calendar button renders immediately right of the `On the list` heading as a circular icon-only button with the accessible name `Open calendar`.
- [x] The button has no pressed state, does not change grouping output or preference, and renders in flat mode, grouped mode, and when the active list is empty.
- [x] Activating the button emits the calendar-navigation output, and the todo page navigates to `/calendar`.
- [x] Extended rendered todo list tests cover placement, accessible name, non-toggle semantics, visibility in both grouping modes and with an empty list, and emitting calendar navigation without changing grouping.

## Calendar-to-detail round trip

Design: [Calendar-to-detail round trip](./calendar-to-detail-round-trip-implementation-design.md)

**Why:** Opening a todo from the calendar must not lose the user's selected day when they navigate back.

**What to build:** The todo detail page's Back action inspects the calendar-origin information carried from the calendar. When present, Back navigates to `/calendar` with the carried selected date restored via query parameter using history replacement. Otherwise Back keeps its existing behaviour of returning to the todo list. This is the only change to the detail page.

**Blocked by:** Calendar screen

- [x] Back from a todo opened from the calendar returns to `/calendar` with the selected day and visible month restored.
- [x] Back from a todo opened from the active list or Done archive continues to return to the todo list.
- [x] Both return paths use history replacement.
- [x] Extended rendered todo detail page tests cover the calendar-origin return with the carried date and the unchanged return-to-list behaviour.

---

## Next ticket set

The calendar-view tickets above are complete. The next set is [Context readiness, refresh, and app updates](./readiness-refresh-and-updates.md), written from a review of the context-readiness, resume-refresh, and app-update change set. Work its frontier the same way, one ticket per fresh session.

That set is complete too. The current set is [Reliability hardening](./reliability-hardening.md), written from the 2026-12-28 architecture review: membership-verification error classification and session-refresh identity, sync database connection recovery, and the duplicated Personal/Household data seam. All three tickets are unblocked and have implementation designs.
