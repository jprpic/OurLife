## Problem Statement

Active todo items can carry a due date, and the active list can already be grouped by due date, but the user still has no visual overview of the month. To answer "what do I have coming up this month, and when are my chores due?", the user has to scan the list group by group and mentally map dates onto a calendar. A day with no due todo is invisible, and it is hard to see at a glance how busy a week or month is.

## Solution

Add a **calendar view** reachable from the active todo list.

- A circular icon-only calendar button sits immediately to the right of the `On the list` heading. It is always visible, including when the active list is empty, and it is independent of the `Group by due date` toggle.
- The button opens a dedicated calendar screen. The calendar screen shows a month navigator, a Monday-start month grid, and the selected day's active due todos beneath the grid.
- Every active todo item with a due date appears on its exact due date, including overdue items, which stay on their actual past date and are visually marked as overdue. Active todos without a due date never appear on the calendar.
- Day cells show a dot per active todo due that day. Tapping a day selects it and fills the selected-day agenda below the grid.
- The selected-day agenda lists the day's active todos as read-only rows: tapping a row opens the todo's detail view. Completion and favorite controls are not present in the agenda, so there is no accidental toggling while browsing the calendar.
- Opening a todo from the calendar and returning via Back restores the calendar to the same selected day and month.
- If no active todo in the current context has a due date, the calendar shows a calm empty state instead of an empty month grid.
- The calendar follows the active context (Personal or Household), stays in sync with Household changes, and updates across local midnight and the recent-completion window without a reload.
- The bottom navigation is unchanged; the calendar is entered from the list heading and left with a Back control.

## User Stories

1. As a todo owner, I want a calendar button beside the `On the list` heading, so that the calendar is discoverable where I already look at my active list.
2. As a todo owner, I want the calendar button to be a compact circular icon control, so that it fits cleanly in the heading row without competing with the list controls.
3. As a todo owner, I want the calendar button to remain visible when my active list is empty, so that I can still discover and open the calendar.
4. As a todo owner, I want the calendar button to be separate from the `Group by due date` toggle, so that opening the calendar never changes how my active list is grouped.
5. As a todo owner, I want tapping the calendar button to open a dedicated calendar screen, so that the month overview has room to breathe and does not squeeze into the list page.
6. As a todo owner, I want a Back control on the calendar screen, so that I can return to the todo list predictably.
7. As a todo owner, I want the bottom navigation to stay unchanged, so that the two primary destinations remain To-Do and To-Buy.
8. As a todo owner, I want the calendar to open on the current month with today selected, so that I immediately see where I am in the month.
9. As a todo owner, I want a month title with previous and next month chevrons, so that I can browse months deliberately.
10. As a todo owner, I want month navigation to use chevrons rather than swipe gestures, so that scrolling the screen does not accidentally flip months.
11. As a todo owner, I want the month grid to start on Monday, so that weeks read in the familiar local order.
12. As a todo owner, I want the weekday header to use fixed English abbreviations, so that the calendar reads consistently with the rest of the English interface regardless of device locale.
13. As a todo owner, I want the grid to show only the week rows that overlap the visible month, so that there is no empty trailing week.
14. As a todo owner, I want adjacent-month days in the first and last weeks shown muted but clickable, so that the grid has no blank holes and nearby dates are easy to reach.
15. As a todo owner, I want tapping an adjacent-month day to navigate to that month and select that day, so that seeing a nearby date is one tap away.
16. As a todo owner, I want today to be visually distinguished in the grid, so that I can locate it immediately.
17. As a todo owner, I want the selected day to be visually distinguished from today, so that I can tell which day the agenda belongs to.
18. As a todo owner, I want each active todo with a due date placed on its exact due date, so that the calendar matches the due dates I set in the detail view.
19. As a todo owner, I want overdue active todos to stay on their actual past dates rather than being moved to today, so that the calendar shows when work was actually due.
20. As a todo owner, I want overdue days to use the existing danger styling, so that late work stands out while browsing back through the month.
21. As a todo owner, I want days to show a dot for each active todo due that day, so that busy days are visible at a glance.
22. As a todo owner, I want days without due todos to show no dots, so that the grid stays calm.
23. As a todo owner, I want active todos without a due date to stay off the calendar, so that the calendar only answers the "when is something due" question.
24. As a todo owner, I want a todo completed just now to remain on its day during the recent-completion window, so that the calendar matches the active list's definition of active.
25. As a todo owner, I want a todo that has settled into Done to disappear from the calendar, so that the calendar only shows still-open work.
26. As a todo owner, I want tapping a day cell to select it, so that I can inspect that day's todos without leaving the month view.
27. As a todo owner, I want the selected day's todos listed beneath the grid, so that I can read their titles at a comfortable size.
28. As a todo owner, I want the selected-day agenda to have a clear full-date heading, so that I know exactly which day I am looking at.
29. As a todo owner, I want the selected-day heading to use the existing danger styling when the day is before today, so that past days read as overdue.
30. As a todo owner, I want the selected-day agenda to list the day's active todos with the existing active sorting, so that favorites and newest-created items stay at the top consistently with other lists.
31. As a todo owner, I want each agenda row to show the todo's title and sync marker, so that I can recognise items and their sync state.
32. As a todo owner, I want agenda rows not to show a due-date label, so that I do not read the same date twice.
33. As a todo owner, I want each agenda row to be a single full-row tap target that opens the todo's detail view, so that opening an item is obvious and forgiving.
34. As a todo owner, I want no completion or favorite toggle controls inside the calendar agenda, so that I do not accidentally complete or un-favourite a todo while browsing.
35. As a todo owner, I want an empty selected day to show a quiet "Nothing due this day" message, so that I know the day is genuinely clear.
36. As a todo owner, I want the calendar to show a calm empty state instead of a month grid when no active todo has a due date, so that an empty calendar is never displayed.
37. As a todo owner, I want the empty state to explain that due dates are needed to populate the calendar, so that I know how to make the calendar useful.
38. As a todo owner, I want opening a todo from the calendar to open its detail view, so that I can edit the task from the overview.
39. As a todo owner, I want Back from a todo detail opened from the calendar to return to the calendar on the same selected day, so that I do not lose my place in the month.
40. As a todo owner, I want Back from a todo detail opened from the active list or Done archive to keep returning to the todo list, so that existing navigation is unchanged.
41. As a todo owner, I want the calendar to open on a specific day when returning from a todo detail, so that the selected day and visible month are restored.
42. As a todo owner, I want an invalid or missing calendar date parameter to fall back to the current month with today selected, so that a bad link never breaks the calendar.
43. As a todo owner, I want the selected day and visible month to behave as one navigation state, so that selecting a day always keeps the grid and agenda in agreement.
44. As a todo owner, I want previous/next month navigation to keep the same day of month where possible and clamp to the month's last day otherwise, so that browsing months feels predictable.
45. As a todo owner, I want the calendar to work in Personal context, so that my personal due dates are visible on it.
46. As a todo owner, I want the calendar to work in Household context, so that shared due dates are visible on it.
47. As a todo owner, I want switching the active context while on the calendar to reload its todos, so that the calendar always reflects the active context.
48. As a todo owner, I want todos synchronized from Household members to appear on the calendar, so that due dates set on another device are shown the same way.
49. As a todo owner, I want calendar sync markers to refresh after synchronization settles, so that unsynced indicators stay accurate without reshuffling the view.
50. As a todo owner, I want the calendar to update when the local day changes while it is open, so that today's highlight and overdue styling roll over without a reload.
51. As a todo owner, I want the calendar to have no add bar or quick-add, so that it remains an overview and not a second creation surface.
52. As a screen reader user, I want each day cell to expose its full date and number of due todos, so that I can understand days without seeing dots.
53. As a screen reader user, I want today to be announced as the current date and the selected day to expose its selected state, so that I can orient myself.
54. As a screen reader user, I want the calendar grid, selected-day agenda, and month navigation to be properly labelled, so that the screen structure is logical.
55. As a keyboard user, I want to move through day buttons, month chevrons, Back, and agenda rows using standard keyboard controls, so that the calendar is usable without a pointer.
56. As a user who visits the calendar repeatedly, I want each visit to start fresh unless I arrived from a todo detail with a day, so that the calendar is predictable and holds no hidden state.
57. As a developer, I want month grid and label logic in one pure helper module with an explicit "now", so that calendar date rules are deterministic and tested in one place.
58. As a developer, I want the calendar page to own data loading, the clock, and the selected day, so that the helper stays free of Angular and persistence concerns.
59. As a developer, I want the todo list to remain presentational and emit calendar navigation rather than routing itself, so that its existing test and ownership boundaries hold.
60. As a developer, I want no schema, sync protocol, service, or data-model changes, so that the calendar ships as a presentation-only feature.

## Implementation Decisions

- **Domain vocabulary**: The glossary defines **Calendar view** as a month overview of active todo items that have a due date, each placed on its due date, with the selected day's active todos beneath the month; and **Selected day** as the calendar day whose active due todos are listed beneath the month overview. The spec and code use these terms. "Active" and "overdue" follow the existing glossary meanings, including the recent-completion window.
- **Scope of the calendar**: The calendar shows active todo items with a due date only. Done todos never appear, and active todos without a due date are excluded. The calendar is an overview surface: it does not create or edit todos or due dates.
- **Entry point**: The todo list component gains a calendar navigation control immediately to the right of the `On the list` heading. It is a circular, icon-only button with the accessible name `Open calendar`. It is not a toggle and exposes no pressed state. It renders in both flat and grouped modes, stays visible when the active list is empty, and does not read or change the grouping preference. The list component remains presentational and emits a calendar-navigation output; the todo page owns the routing action.
- **Routing**: The calendar screen is a top-level route at `/calendar`. The bottom navigation is unchanged and gains no calendar tab. A Back control on the calendar navigates to the todo list with history replacement, so the calendar acts as a side screen rather than a stacked destination.
- **Calendar page module**: A standalone calendar page component owns the screen state. It loads todos through the todo service, reloads on active-context changes, refreshes sync markers through the existing sync-state merge when the sync version changes, and runs the same one-second clock that drives `now`. It filters to active todos using the existing active-completion rule and passes them, the selected date, and `now` to the pure calendar helper. No new service, dependency-injection token, model, or persistence layer is introduced.
- **Selected day and month state**: The selected date is the single navigation state; the visible month is derived from it. Selecting a day in the grid sets the selected date. Previous/next month navigation moves the selected date to the same day of the adjacent month, clamped to that month's last day (for example 31 January to 28 or 29 February). There is no separate "visible month" state that can drift from the selected day.
- **Initial state and date parameter**: On open, the calendar shows the current local month with today selected unless a `date` query parameter supplies a valid calendar date, in which case that date is selected and its month is shown. Missing, malformed, or impossible dates fall back to the current month with today selected. The calendar holds no device or server persistence beyond this query parameter.
- **Pure calendar helper module**: A new pure helper module owns month grid construction and calendar label rules. It has no Angular dependencies and takes an explicit `now`, the selected date, and the already-ordered active todos. It preserves input order and computes: the ordered week rows overlapping the visible month (Monday-first), each day cell's canonical date, whether it belongs to the visible month, whether it is today, whether it is selected, whether it is before today (overdue), and the ordered active todos due that day; the full-date label for the selected-day heading; and whether any active todo has a due date (used for the empty state). Weekday names, weekday header labels, and month names use fixed English constants with UTC date-string arithmetic, matching the existing due-date grouping helper and avoiding locale APIs or timezone shifts. All date comparisons use local calendar dates.
- **Month grid rendering**: The grid has a fixed English weekday header starting Monday. Only week rows that overlap the visible month are rendered. Leading and trailing cells hold adjacent-month day numbers, shown muted; tapping one selects that date and therefore moves the visible month as well. Day cells are buttons. Each day shows its day number and one dot per active todo due that day; days with no due todos show no dots. Today uses the today visual treatment; the selected day uses a distinct selected treatment. Days before today use the existing danger colour for their dots.
- **Selected-day agenda rendering**: Beneath the grid, the agenda shows a heading with the selected day's full English date (for example `Tuesday, 15 December 2026`) and the day's active todos as read-only rows. Rows show title, favorite indicator (display only, not a toggle), and sync marker, with no due-date label. Rows use the existing active todo sorting (favorites first, then newest created). Each row is a single full-row activation target that opens the todo detail view. No completion checkbox or favorite toggle is rendered in the agenda. When the selected day has no active due todo, a quiet `Nothing due this day.` line is shown instead of a list. When the selected day is before today, the day heading uses the existing danger styling.
- **Calendar-to-detail round trip**: Opening a todo from the agenda navigates to the todo detail view with calendar-origin information and the selected date (for example query parameters marking the origin as calendar and carrying the selected date). The todo detail page's Back action checks that origin: when present it returns to the calendar with the carried date restored; otherwise it keeps its existing behaviour of returning to the todo list. Both paths use history replacement. This is the only change to the detail page.
- **Empty state**: When no active todo in the current context has a due date, the calendar renders a calm empty-state block in the existing empty-state visual language instead of the month grid and agenda. The state conveys that there are no due dates yet and that adding a due date to a todo makes it appear on the calendar.
- **Live behaviour**: The calendar uses the same one-second clock as the todo list. When the local day changes, today's highlight and overdue styling update without a reload. A todo completed within the recent-completion window remains on its day; once it settles into Done it leaves the calendar. Context switching reloads the calendar, and settled sync attempts refresh sync markers without changing the selected day.
- **Accessibility**: The month grid is a labelled region with a weekday header and day buttons. Each day button exposes an accessible name containing the full date and the number of active todos due that day, marks today as the current date, and exposes the selected state. The selected-day agenda is a labelled section with its heading, and rows are actionable list items. Previous/next month controls and Back are standard buttons with accessible names. Day buttons, month chevrons, Back, and agenda rows are keyboard operable with standard activation keys; no custom roving-tabindex behaviour is required.
- **Presentation-only boundary**: No database migration, sync payload change, todo service interface change, or new model fields are introduced. The feature works identically in Personal and Household contexts, including todos synced from Household members.
- **MVP slicing**: The first implementation slice is a keeper MVP containing everything above. Follow-up slices, to be shaped after hands-on use, cover: an `N overdue` hint shown when active overdue todos exist outside the visible month (jumping to the earliest overdue date), a `Today` jump control shown when not viewing today, a cap on dots per day with a `+N` overflow indicator, and visual tuning based on user feedback.

## Testing Decisions

- Tests should assert externally observable behaviour: pure helper outputs, rendered DOM structure and accessible attributes, emitted outputs, navigation calls, and user-visible state changes. Tests should not assert private component methods, internal signal names, or implementation wiring beyond these boundaries.
- Date-dependent tests pass an explicit local `now` (helpers) or use fake timers (rendered page), matching the existing due-date and completion-window test patterns.
- Seams, from lowest to highest:
  1. **Pure calendar helper spec** — a new Vitest spec alongside the existing date helper specs. Covers Monday-first week rows overlapping the visible month, leading/trailing adjacent-month cells, today/selected/overdue flags, day-cell todo bucketing and input-order preservation, full-date heading labels in fixed English, month names, selected-date month navigation with day clamping, validity of date parameters, and the has-any-dated-todo signal used by the empty state. Prior art: the due-date grouping helper spec, which passes local `now` timestamps explicitly and checks labels and ordering.
  2. **Rendered calendar page spec** — the primary integration seam, a new rendered spec using the existing fake-service TestBed harness with fake timers, a fake todo service, a signal-based active context, and a stubbed router/activated route. Covers opening on the current month with today selected, rendering the grid and dots, tapping a day to select it and fill the agenda, month navigation and clamping, adjacent-month day selection, overdue styling, the empty selected-day line, the no-due-dates empty state, the selected-day heading, agenda row content and ordering, opening a todo with calendar-origin information, restoring a selected day from the `date` parameter, invalid date fallback, context switching, sync-version refresh, and the one-second clock moving across local midnight and the recent-completion window. Prior art: the rendered todo page spec and todo detail page spec.
  3. **Rendered todo list component spec** — extend the existing list spec. Covers the calendar button's placement immediately right of the `On the list` heading, its accessible name and non-toggle semantics, visibility with an empty list and in both grouping modes, and emitting the calendar navigation output without changing the grouping output. Prior art: the existing grouping toggle and due-label rendered tests.
  4. **Rendered todo detail page spec** — extend the existing detail spec. Covers Back returning to the calendar with the carried date when the detail was opened from the calendar, and retaining the existing return-to-todo-list behaviour otherwise. Prior art: the existing detail page navigation and due-date tests.
- The todo service, sync adapter, sync engine, database functions, archive component, and grouping helpers are not given new tests because they are unchanged. Existing tests must continue to pass unchanged.

## Out of Scope

- Creating, editing, or deleting todos or due dates from the calendar, including any add bar or quick-add on the calendar screen.
- Showing Done todos, completed history, or the Done archive on the calendar.
- Completion, reopening, or favorite toggling from the calendar agenda.
- Adding a calendar tab to the bottom navigation or changing global navigation structure.
- Swipe month navigation, drag-and-drop, or gesture-based day selection.
- Reminders, notifications, recurring due dates, or a time-of-day component on due dates.
- Device-local persistence of the last viewed month or selected day beyond the calendar-origin date parameter.
- Per-context, per-account, or synchronized calendar preferences.
- Localized weekday, month, or full-date labels.
- Changes to the grouped active list, grouped heading, or grouping preference.
- Any schema, sync payload, service interface, or model change.

## Further Notes

- This is a deliberately small, presentation-only feature. No ADR is warranted: the decisions are easy to reverse and reuse existing data, sync, and presentation patterns.
- The agreed delivery approach is a keeper MVP first so the user can use it and give hands-on feedback, followed by follow-up tickets for the deferred items listed in the MVP slicing decision and any visual adjustments discovered in use.
- The glossary entries **Calendar view** and **Selected day** are recorded in the project context document.
