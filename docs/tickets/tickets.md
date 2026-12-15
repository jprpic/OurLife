# Tickets: Group active todos by due date

Add an optional due-date-grouped view of the active todo list, per `docs/features/group-active-todos-by-due-date.md`.

Work the **frontier**: any ticket whose blockers are all done. For a purely linear chain that means top to bottom.

## Group the active list by due date

Implementation design: [Group the active list by due date](./group-the-active-list-by-due-date-implementation-design.md)

**Why:** Users need a date-organised active list to see overdue work and upcoming dates at a glance instead of scanning one flat stream.

**What to build:** The active list gains a `Group by date` toggle in its heading row — a pressed/unpressed button placed immediately before the total count, off by default, and visible even when the active list is empty. Turning it on partitions active todos into due-date groups: a single `Overdue` group first, then one group per calendar day in ascending order with friendly labels (`Today`, `Tomorrow`, weekday names for day offsets 2–6, `Next <weekday>` for offsets 7–13, and DD-MM-YYYY from day 14 onward), and a trailing `No due date` group only when at least one undated active todo exists. Only groups containing at least one active todo are shown. Inside every group the existing active todo sorting is preserved (favorites first, then newest created), and row due labels with overdue styling are shown only in the overdue group — single-day groups omit the row label because the heading already states the date, and the no-due-date group has no date to show. While grouping is on, the section's small uppercase label changes from `Today` to `By due date`; the `On the list` heading and total active count stay unchanged. Grouped mode with no active todos renders the existing empty-state block instead of empty groups. Each group is an accessible section labelled by its heading one heading level below the list heading, headings are not sticky, and there are no per-group counts. Grouping applies to the active list only: the Done archive stays unchanged, and todos within the recent-completion window remain in their due-date group until they settle into Done. Grouping and label rules live in one pure helper module that takes an explicit "now", compares local calendar dates, and preserves input order, so the existing one-second clock re-labels groups automatically when local midnight passes. Toggling is immediate and works in both Personal and Household contexts. In this slice the preference is held in memory for the current session; device persistence follows in the next ticket.

**Blocked by:** None — can start immediately

- [x] The `Group by date` toggle renders in the active heading row immediately before the count, exposes its pressed state, works from the keyboard, defaults to off, and stays visible when the active list is empty.
- [x] Grouping produces the overdue group first, single-day groups in ascending date order, and a trailing no-due-date group only when non-empty; empty groups are omitted.
- [x] Labels follow the fixed day-offset scheme with English weekday names: `Today`, `Tomorrow`, weekday names for offsets 2–6, `Next <weekday>` for offsets 7–13, and DD-MM-YYYY from offset 14 onward.
- [x] Row due labels and overdue styling render only in the overdue group while grouping is on; single-day and no-due-date groups omit the row label; flat mode is unchanged.
- [x] Existing active todo sorting and all row interactions behave identically inside groups.
- [x] The section label switches between `Today` and `By due date`; the `On the list` heading and total active count remain unchanged; grouped mode with an empty list shows the existing empty state.
- [x] Each group is a section labelled by its heading one heading level below the list heading; rows remain actionable lists; group headings are not sticky; no per-group counts are added.
- [x] Advancing "now" across local midnight moves and re-labels groups without a reload; a just-completed todo stays in its group during the recent-completion window and leaves the grouped view once settled into Done; the Done archive is never grouped.
- [x] Grouping works identically in Personal and Household contexts, including todos synchronized from Household members.
- [x] Pure-helper tests cover overdue grouping, label boundaries at offsets 0, 1, 2, 5, 6, 7, 13, and 14, English weekday labels, group ordering, omission of empty groups, trailing no-due-date behaviour, input-order preservation, local-date comparison, and re-labelling when "now" advances to the next day.
- [x] Rendered list and page tests cover grouped heading text and order, one list per group, due labels only in the overdue group, toggle label and pressed state, toggle emitting/updating state, section label swap, and grouped empty state.

## Remember the grouping preference on the device

Implementation design: [Remember the grouping preference on the device](./remember-the-grouping-preference-on-the-device-implementation-design.md)

**Why:** The chosen view should survive navigation and reloads without creating sync traffic or surprising Household members.

**What to build:** The page initialises the grouping preference from its own dedicated device-local storage entry and writes the updated preference whenever the user toggles grouping. Any missing, unrecognised, or unreadable stored value is treated as ungrouped. All storage reads and writes happen inside guarded error handling so a throwing or unavailable storage backend degrades to session-only behaviour without surfacing an error to the user. The preference stays local to the device: it is never synced to other devices or Household members, applies to Personal and Household contexts alike, and introduces no schema, sync payload, or service changes.

**Blocked by:** Group the active list by due date

- [x] The grouping preference is restored from its dedicated device-local storage entry when the page is created after navigation or reload.
- [x] Toggling grouping writes the updated preference to that entry.
- [x] Missing, unrecognised, or unreadable stored values behave as ungrouped.
- [x] A throwing or unavailable storage backend still lets the toggle work for the current session without showing an error.
- [x] The preference never enters Household sync or server payloads, and no schema, service, or shared-state changes are introduced.
- [x] Rendered page tests cover restoring the preference, writing it on toggle, treating invalid or missing values as ungrouped, failing storage degrading silently, and the one-second clock moving a todo between groups across a local day boundary.
