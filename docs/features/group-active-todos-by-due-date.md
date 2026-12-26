## Problem Statement

Active todos carry an optional due date that is already shown on each row, but the overview list still presents every active todo as one long favorites-first stream. A user with many dated tasks cannot tell at a glance what is due today, what is coming up in the next two weeks, and what is overdue without scanning every row label. Undated tasks are mixed into the same stream, so the list does not answer the question "what should I work on, and when?".

## Solution

Offer an optional **group by due date** view of the active todo list.

- The active list gains a `Group by due date` toggle in its heading row. The toggle is a pressed/unpressed button; grouping is off by default.
- When grouping is on, active todos are partitioned into **due-date groups**:
  - First, a single **Overdue group** collecting every active todo whose due date is before today.
  - Then one group per calendar day, in ascending date order, for the next 14 days, using friendly labels: `Today`, `Tomorrow`, then weekday names for the following five days, then `Next <weekday>` for days 7 through 13.
  - Days 14 and later use absolute dates in the DD-MM-YYYY format already used on row labels.
  - A trailing **No due date group** for active todos without a due date, shown only when at least one exists.
- Only groups that contain at least one active todo are shown; there are no empty group shells.
- Inside every group the existing active todo sorting is preserved: favorites first, then newest created.
- Row due labels are shown only where the group heading does not already state the date — that is, only inside the Overdue group.
- The Done archive is never grouped and stays exactly as it is.

## User Stories

1. As a todo owner, I want to toggle grouping of the active list by due date, so that I can switch between the familiar flat list and a date-organised view.
2. As a todo owner, I want grouping to be off by default, so that upgrading to this feature does not change how my list looks until I ask for it.
3. As a todo owner, I want my grouping choice to be remembered on my device, so that the view I chose survives navigation and reloads.
4. As a todo owner, I want my grouping choice not to be synced to other devices or Household members, so that a local view preference never creates unexpected sync traffic.
5. As a todo owner on a device where local storage is unavailable, I want the toggle to still work for the current session and fail silently on persistence, so that the app never shows an error because a preference could not be saved.
6. As a todo owner, I want the grouping toggle placed in the active list heading row next to the item count, so that it sits where I expect list view controls to be.
7. As a todo owner, I want the toggle to read as a clear text control with a pressed state, so that I can tell whether grouping is currently on.
8. As a todo owner, I want the first group when grouping to be `Overdue`, so that late work is the first thing I see.
9. As a todo owner, I want all overdue todos in one group regardless of how late they are, so that overdue work is one actionable block rather than many scattered past dates.
10. As a todo owner, I want active todos due today in a `Today` group, so that I can focus on what is due now.
11. As a todo owner, I want active todos due tomorrow in a `Tomorrow` group, so that I can prepare for the next day.
12. As a todo owner, I want the next five days to use plain weekday names, so that near-term dates read naturally.
13. As a todo owner, I want days 7 through 13 to use `Next <weekday>` labels, so that the second week is distinguishable from the first.
14. As a todo owner, I want dates 14 days and later to use the same DD-MM-YYYY date format as my row labels, so that distant dates are unambiguous.
15. As a todo owner, I want the friendly label window to be based on a fixed day offset from today rather than calendar-week boundaries, so that labels do not jump or collapse near the end of the week.
16. As a todo owner, I want weekday names in English, matching the rest of the interface, so that a non-English device locale does not produce mixed-language headings.
17. As a todo owner, I want due-date groups ordered from the nearest date to the furthest, so that the list reads as a timeline.
18. As a todo owner, I want active todos without a due date to appear in a trailing `No due date` group, so that undated tasks remain visible when grouping is on.
19. As a todo owner, I want the `No due date` group hidden when no active todo is undated, so that the list has no empty trailing section.
20. As a todo owner, I want groups with no active todos to be omitted entirely, so that empty days do not clutter the list.
21. As a todo owner, I want the existing active todo sorting preserved inside each group, so that favorites remain at the top of every group and newest-first order is intact.
22. As a todo owner, I want row due labels hidden in single-day groups, so that I do not read the same date twice in one row.
23. As a todo owner, I want row due labels kept in the Overdue group, so that I can still see how late each overdue todo is and its overdue styling.
24. As a todo owner, I want the group heading labels for today and future days to update automatically when midnight passes while the overview is open, so that `Today` becomes `Yesterday`'s overdue group and `Tomorrow` becomes `Today` without a reload.
25. As a todo owner, I want a todo completed just now to remain in its due-date group during the 10-second recent-completion window, so that a completion can still be undone in place.
26. As a todo owner, I want a todo that has settled into the Done archive to leave the grouped view, so that the grouped active list only contains active work.
27. As a todo owner, I want grouping to apply only to the active list, so that the Done archive continues to read as a completed history.
28. As a todo owner, I want the list to keep its total active task count while grouping is on, so that the count still answers "how much is open".
29. As a todo owner, I want the section's small uppercase label to change from `Today` to `By due date` while grouping is on, so that the section does not show a redundant `Today` above a `Today` group.
30. As a todo owner, I want the main `On the list` heading unchanged while grouping is on, so that the section identity stays stable.
31. As a todo owner, I want the grouping toggle visible even when the active list is empty, so that I can set my preferred view at any time.
32. As a todo owner with an empty active list, I want the existing empty-state message shown in grouped mode instead of a stack of empty groups, so that an empty list still reads as calm and clear.
33. As a screen reader user, I want each due-date group exposed as a section labelled by its heading, so that I can navigate groups by heading.
34. As a screen reader user, I want the group headings at the heading level below the list heading, so that the page outline remains logical.
35. As a screen reader user, I want the toggle to announce its pressed state, so that I know whether grouping is on.
36. As a screen reader user, I want each group's todos still exposed as a list of actionable items, so that existing row navigation and controls work unchanged.
37. As a keyboard user, I want the grouping toggle reachable and operable with standard button keys, so that the view can be changed without a pointer.
38. As a todo owner, I want completing, reopening, favouriting, and opening a todo from a grouped row to behave exactly as in the flat list, so that grouping changes presentation only.
39. As a todo owner, I want grouping to add no per-group counts, so that the grouped list stays calm and the total count remains the single number.
40. As a todo owner, I want group headings not to stick to the screen while scrolling, so that they do not collide with the app header or navigation.
41. As a todo owner, I want the grouping preference to apply to Personal and Household contexts alike, so that I do not have to re-enable it after switching the active context.
42. As a todo owner, I want toggling grouping to be immediate, so that the list reorganises without a reload or loading state.
43. As a todo owner, I want grouping to work for todos synchronized from Household members, so that due dates set on other devices are grouped the same way.
44. As a developer, I want the grouping and label logic in one pure helper module, so that date boundary rules live in a single tested place.
45. As a developer, I want the grouping helper to take an explicit "now" value, so that boundary behaviour is deterministic in tests and consistent with the existing due-date helpers.
46. As a developer, I want the grouping helper to respect the order of its input, so that the sort rules remain owned by the existing active sorting helper.
47. As a developer, I want the list component to stay presentational, so that it renders groups and rows without owning preference persistence.
48. As a developer, I want the page to own the grouping preference, so that persistence and the section label swap have one clear owner.
49. As a developer, I want no schema, sync protocol, or service changes, so that this feature ships as a presentation-only change.
50. As a developer, I want the grouping helpers to compare local calendar dates rather than UTC dates, so that timezone shifts never move a todo into the wrong group.

## Implementation Decisions

- **Domain vocabulary**: The glossary distinguishes a **due-date group** (any heading grouping active todos by due date), the **overdue group** (the first group, spanning all past dates), and the **no due date group** (the trailing group, present only when non-empty). These terms are already recorded in `CONTEXT.md`; the spec and code use them.
- **Scope of grouping**: Grouping applies to the active todo list only. The Done archive never groups, shows no group headings, and leaves its rendering untouched.
- **Group model**: A computed grouping produces an ordered list of non-empty groups. Each group exposes a stable key, a display label, and a kind identifying whether it is the overdue group, a single-day due-date group, or the no due date group. Only the overdue group and the no due date group may be non-day groupings.
- **Label scheme**: Labels are derived from the day offset between the group's calendar date and the local calendar date of the explicit "now" value:
  - offset 0 → `Today`
  - offset 1 → `Tomorrow`
  - offsets 2 through 6 → full English weekday name (e.g. `Thursday`)
  - offsets 7 through 13 → `Next ` followed by the full English weekday name (e.g. `Next Thursday`)
  - offset 14 and beyond → DD-MM-YYYY (e.g. `29-12-2026`)
  - any date before today → the overdue group, labelled `Overdue`
  - no due date → the no due date group, labelled `No due date`
- **Weekday names and date arithmetic**: Weekday names come from a fixed English name list indexed from a canonical calendar-date string via UTC arithmetic, so no locale APIs are involved and no timezone shift can move a day. This matches the app's English interface and the existing rule that local calendar dates never pass through UTC conversions.
- **Group ordering**: The overdue group comes first if it exists; then single-day groups in ascending calendar order; then the no due date group if it exists. Single-day groups with no active todos are never emitted.
- **Within-group order**: The grouping helper preserves the input order of todos within each group. The caller passes the already-sorted active list, so existing active todo sorting (favorites first, then newest created) continues to govern row order inside every group.
- **Which due-date groups exist for a todo**: Each active todo belongs to exactly one group. A todo is in the overdue group when its due date is strictly before today's local calendar date, in its exact-day group when its due date is today or later, and in the no due date group when it has no due date. Todo membership uses the same 10-second recent-completion window as the flat list, so recently completed todos stay grouped until they move to Done.
- **Row due label in grouped mode**: The existing DD-MM-YYYY due label on active rows is rendered only in the overdue group in grouped mode. In single-day groups it is omitted because the group heading already states the date. In the no due date group there is no due date to show. In flat (ungrouped) mode the label behaves exactly as today.
- **Toggle control**: The grouping control is a standard toggle button labelled `Group by due date` that exposes its pressed state. It sits in the active section's heading row, immediately before the total count badge in the right-hand cluster. A slot to the right of the toggle, before the count, is left free for a future calendar button; the future calendar screen is not part of this feature.
- **Section heading and empty state**: The section keeps its main `On the list` heading and total active count in both modes. In grouped mode the small uppercase label above the heading switches from `Today` to `By due date`; in flat mode it remains `Today`. The toggle stays visible when the active list is empty, and grouped mode with no active todos renders the same existing empty-state block as flat mode.
- **Group markup and accessibility**: In grouped mode each due-date group is rendered as a section labelled by its heading, with the heading one level below the section heading, and containing a list of todo rows with exactly the same row semantics, controls, and interaction handlers as the flat list. There are no per-group counts and group headings are not sticky.
- **Presentation-only boundary**: No new services, dependency injection registrations, models, persistence formats, Household sync changes, or database migrations are introduced.
- **Module boundaries**:
  - The new pure grouping helper module owns due-date group computation and label formatting. It depends only on the existing todo model, the existing due-date helpers, and an explicit "now" value. It has no Angular dependencies.
  - The todo list component gains a grouping input and a toggle output, and derives its displayed groups from its existing todos and "now" inputs through the grouping helper. It remains presentational and owns no persistence. It emits the toggle change rather than mutating preference state directly.
  - The todo page component owns the grouping preference as component state, initialised from device-local storage on creation, writes to that storage when the user toggles, and passes the preference and the toggle handler down to the list. It also derives the section label from the preference.
  - The device-local preference uses its own storage key, holds a boolean-like value, treats any missing, unrecognised, or unreadable value as ungrouped, and performs all storage reads and writes inside guarded error handling so that a throwing or unavailable storage backend degrades to session-only behaviour without surfacing an error to the user.

## Testing Decisions

- Tests should assert externally observable behaviour: helper outputs and label strings, rendered DOM structure and accessible attributes, emitted outputs, persisted storage values, and user-visible state changes. Tests should not assert private component methods, internal signal names, or implementation wiring beyond these boundaries.
- Seams, from lowest to highest:
  1. **Pure grouping helper unit tests** — a new Vitest spec alongside the existing date helper spec. This is the only new test file and covers the deterministic matrix: overdue grouping across multiple past dates, label boundaries at day offsets 0, 1, 2, 5, 6, 7, 13, and 14, English weekday labels, non-empty group omission, group ordering, trailing no due date group only when present, preservation of input order within groups, and re-labelling when the explicit "now" value advances to the next local day. It follows the existing pattern of the due-date helper spec, which passes local "now" timestamps explicitly.
  2. **Rendered todo list component tests** — extend the existing list spec's render helper with the grouping and toggle inputs. Cover grouped heading text and order, one list per group, row due labels shown only in the overdue group, the toggle's label and pressed state, the toggle emitting its change output on click, the section label switching between `Today` and `By due date`, and the grouped empty state. This follows the existing rendered-list tests for due labels, overdue styling, sync markers, and favourites.
  3. **Rendered todo page tests** — extend the existing page spec harness with the fake todo service. Cover the toggle switching the rendered view, the preference being written to and restored from the documented storage key, a throwing or unavailable storage backend degrading to ungrouped without an error, and the one-second clock moving a todo between groups across a local day boundary. These follow the existing page spec setup using fake timers and the mocked service.
- The Household sync adapter, todo service, database functions, and archive component are not given new tests because they are unchanged by this feature. Existing tests for those modules must continue to pass unchanged.

## Out of Scope

- The calendar view as a whole, including the calendar button; only the placement slot for it is reserved.
- Grouping the Done archive or showing due dates in archive rows.
- Any change to due-date entry, due-date storage, Household sync payloads, or database schema.
- Sorting or filtering active todos by date, or making due date influence active todo sorting.
- Per-group counts, collapsible groups, sticky group headings, or drag-reordering across groups.
- Reminders, notifications, recurring due dates, or a time component on due dates.
- Per-context, per-account, or synchronized grouping preferences.
- Localized weekday names or locale-aware heading formats.
- Changes to the add bar, quick-add flow, detail view, or todo steps.

## Further Notes

- No issue tracker or triage labels are available in the workspace, so this spec is written locally and is not published anywhere; publishing it would require those details.
- The future calendar button is expected to be an icon button in the reserved slot right of the grouping toggle and left of the count badge; no implementation of it is implied here.
- The 14-day friendly-label window is intentionally day-offset based rather than calendar-week based, so labels behave predictably on any weekday.
- This feature is presentation-only and has no data migration or backfill implications; todos with no due date simply appear in the trailing no due date group when grouping is on.
