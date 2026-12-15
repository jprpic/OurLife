# Implementation Design: Calendar-to-detail round trip

Source ticket: [Calendar-to-detail round trip](./tickets.md#calendar-to-detail-round-trip)

## Context

The calendar page already opens a todo detail with `/todo/:id?from=calendar&date=YYYY-MM-DD`, and the calendar already restores its selected day from a valid `date` query parameter. The detail page still ignores those query parameters: its Back button is inline in `todo-detail-page.html` and always calls `router.navigateByUrl('/todo', { replaceUrl: true })`.

This ticket changes only the detail page's Back action: when the route carries calendar-origin information, Back returns to `/calendar` with the carried date restored via query parameter, using history replacement. Otherwise Back keeps returning to `/todo` with history replacement. Save, Remove, and the missing-id redirect stay exactly as they are.

## Module interface

**`TodoDetailPageComponent`** (`src/app/components/todo-detail-page/todo-detail-page.ts`)

- Replace the template's inline Back navigation with a handler: `protected goBack(): void`.
- `goBack()` reads the current route query parameters via the existing injected `ActivatedRoute`: `this.route.snapshot.queryParamMap`.
  - `from`: origin marker (`'calendar'` is the only recognized origin).
  - `date`: carried selected day, canonical `YYYY-MM-DD`, validated with the existing `isValidCalendarDate` from `src/app/utils/todo-calendar.utils.ts`.
- Destination rule:
  - `from === 'calendar'` and `isValidCalendarDate(date)` → `/calendar?date=${date}`
  - `from === 'calendar'` and missing/invalid `date` → `/calendar` (calendar applies its existing today fallback)
  - any other `from` (missing, empty, unknown) → `/todo`, regardless of `date`
- Both paths call `router.navigateByUrl(destination, { replaceUrl: true })`.
- Import `isValidCalendarDate` from the existing pure calendar helper; no new helper module, service, model, route, or DI token.

**Template** (`todo-detail-page.html`)

- `.back-button` changes to `(click)="goBack()"`; label, styling, and placement unchanged.

**Spec harness impact** (`todo-detail-page.spec.ts`)

- Each of the four existing `ActivatedRoute` stubs gets `snapshot: { queryParamMap: convertToParamMap({}) }` so the unchanged return-to-list tests keep working.

## Outcomes

| Route query | Back result |
| --- | --- |
| `?from=calendar&date=2026-12-15` (valid calendar date) | Navigate to `/calendar?date=2026-12-15` with `{ replaceUrl: true }`. |
| `?from=calendar` with missing `date` | Navigate to `/calendar` with `{ replaceUrl: true }`; calendar opens on today. |
| `?from=calendar` with malformed or impossible `date` (e.g. `2026-02-31`) | Navigate to `/calendar` with `{ replaceUrl: true }`; calendar falls back to today. |
| `?from=calendar` with repeated `date` parameters | `queryParamMap.get('date')` returns the first value; validated as above. |
| `?date=2026-12-15` without `from=calendar` | Navigate to `/todo` with `{ replaceUrl: true }`. |
| No query parameters (opened from active list or Done archive) | Navigate to `/todo` with `{ replaceUrl: true }`. |
| `?from=todo` (or any non-calendar origin) with or without `date` | Navigate to `/todo` with `{ replaceUrl: true }`. |
| Save action after edits (any origin) | Unchanged: navigate to `/todo` with `{ replaceUrl: true }`. |
| Confirmed Remove (any origin) | Unchanged: navigate to `/todo` with `{ replaceUrl: true }`. |
| Route without `:id` | Unchanged: navigate to `/todo` with `{ replaceUrl: true }`. |

## Main path

```text
Back clicked:
    goBack()

goBack():
    query = route.snapshot.queryParamMap
    if query.get('from') == 'calendar':
        date = query.get('date')
        destination = isValidCalendarDate(date) ? `/calendar?date=${date}` : '/calendar'
    else:
        destination = '/todo'
    router.navigateByUrl(destination, { replaceUrl: true })
```

## Side-effect order and invariants

- Read-only decision followed by a single router navigation; no service calls, persistence, state mutation, or sync scheduling.
- Query parameters are read at click time from the current route snapshot; the detail page does not store origin state in signals.
- Both return paths always use `{ replaceUrl: true }`.
- An invalid carried date is never echoed back into the URL; the calendar's own missing/invalid fallback owns recovery.
- Save, Remove, and the missing-id redirect are not changed and continue to navigate to `/todo`.
- No changes to `CalendarPageComponent`, routes, models, services, schema, or sync.

## Internal seams

- `TodoDetailPageComponent.goBack()` owns reading calendar-origin query parameters, choosing the destination, and performing the history-replacing navigation.
- Optionally split destination selection into a small private `backDestination(): string` so the query rule is isolated from the router call; no new external interface.
- Reuses `isValidCalendarDate` as the single source of date-parameter validity.
- No new child component or service.

## Test seam and matrix

**Primary seam:** extend the rendered `src/app/components/todo-detail-page/todo-detail-page.spec.ts` (the existing highest interface).

Harness update: add `snapshot: { queryParamMap: convertToParamMap({...}) }` to all four existing `ActivatedRoute` stubs; add a `TodoDetailPageComponent back navigation` describe with a setup helper accepting query parameters and a stubbed `Router`.

Scenarios:

- `?from=calendar&date=2026-12-15` — clicking `.back-button` calls `navigateByUrl('/calendar?date=2026-12-15', { replaceUrl: true })`.
- No query parameters — clicking `.back-button` calls `navigateByUrl('/todo', { replaceUrl: true })`.
- `?date=2026-12-15` without `from=calendar` — calls `navigateByUrl('/todo', { replaceUrl: true })`.
- `?from=todo&date=2026-12-15` — calls `navigateByUrl('/todo', { replaceUrl: true })`.
- `?from=calendar` with missing `date`, and with malformed/impossible `date` — calls `navigateByUrl('/calendar', { replaceUrl: true })`.
- Save still navigates to `/todo` with replacement when the detail was opened from the calendar; existing remove-confirmation tests remain unchanged.
- Existing step, sync, completion-window, and due-date tests continue to pass with only the route stub addition.

No calendar-page, helper, service, or routing tests are added because nothing there changes.

## Resolved decisions

- `from=calendar` with missing or invalid `date`: return to `/calendar` without the parameter so the calendar falls back to today. `from=calendar` is the origin marker; the calendar owns date-parameter recovery, matching the spec's "invalid or missing calendar date parameter falls back to the current month with today selected."
- Destination selection stays inside `TodoDetailPageComponent` (optionally as a private `backDestination()`), reusing `isValidCalendarDate`.
- No blocking decision remains.
