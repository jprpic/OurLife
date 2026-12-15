# Implementation Design: 10-second completion window with live refresh

Source ticket: [10-second completion window with live refresh](./tickets.md#10-second-completion-window-with-live-refresh)

## Context

The active-to-Done boundary is currently defined three times:

- `DONE_THRESHOLD_MS = 5 * 60 * 1000` in `todo-page.ts`, used by `isTodoDone`, `isTodoActive`, `toggleTodoCompletion`, and the overview projections.
- The same five-minute check duplicated in both branches of `TodoService.toggleTodo`.
- The detail view uses `isTodoDone` but has no ticking `now` value, so the favorite star only hides on another re-render, not when the boundary passes.

The overview refreshes its `now` signal every 60 seconds, and the Done archive empty state says `"Completed tasks settle here after a day."`

This ticket replaces the threshold with one exported 10-second definition, makes both pages refresh every second, removes the duplicated service checks, and updates the archive copy.

## Module interface

Create a pure helper module `src/app/utils/todo-completion.utils.ts` and move the existing completion-derived helpers there from `todo-page.ts`:

- `TODO_COMPLETION_WINDOW_MS = 10_000` — the sole authority for the active-to-Done boundary.
- `isTodoDone(todo, now = Date.now())` — false when `completedAt` is empty; otherwise true when `now - Date.parse(completedAt) >= TODO_COMPLETION_WINDOW_MS`.
- `isTodoActive(todo, now = Date.now())` — true when there is no `completedAt` or `!isTodoDone(todo, now)`.
- `toggleTodoCompletion(todo, isComplete, now = Date.now())` — completes with the current ISO timestamp; reopening clears `completedAt` and, for this ticket, keeps the existing favorite-clearing rule using `isTodoDone(todo, now)`.
- `sortActiveTodos(todos, now = Date.now())` — filters with `isTodoActive(todo, now)`, then sorts favorites first, newest `createdAt` first.
- `toggleFavorite(todo)` — moved unchanged.

Callers change as follows:

- `TodoPageComponent` imports the helpers from the utils module; `activeTodos` becomes `sortActiveTodos(this.todos(), this.now())`; `archivedTodos` uses `isTodoDone(todo, this.now())`; its interval becomes one second.
- `TodoDetailPageComponent` imports the helpers from the utils module, adds a `now` signal refreshed every second, and evaluates star visibility with `isTodoDone(currentTodo, now())`.
- `TodoService.toggleTodo` uses `toggleTodoCompletion` in both Personal and Household paths, removing the duplicated five-minute checks and completion/reopen branching.
- `TodoArchiveComponent` empty-state copy becomes `"Completed tasks settle here after 10 seconds."`

Boundary rule: elapsed `< 10_000 ms` is active; elapsed `>= 10_000 ms` is done (inclusive threshold, preserving the existing helper's semantics).

## Outcomes

| Situation | Result |
| --- | --- |
| Active todo (`completedAt` null) | `isTodoDone` false, `isTodoActive` true; shown in active list; no Done archive entry; detail star available. |
| Completed 0–9,999 ms ago | Treated as active; remains in active list; absent from Done archive; detail star is rendered but disabled for the completed item. |
| Completed 10,000 ms ago or earlier | Treated as done; removed from active list; shown in Done archive; detail favorite star hidden. |
| Overview reaches the boundary on a tick | One-second refresh updates `now`; the todo disappears from the active list and appears in Done without reloading data. |
| Detail view reaches the boundary on a tick | One-second refresh updates `now`; the favorite star hides without reloading data. |
| Reopen within the 10-second window (Personal or Household) | `completedAt` becomes null; favorite is preserved; only changed fields persist/patch. |
| Reopen after the window (Personal or Household) | `completedAt` becomes null; existing rule clears favorite; only changed fields persist/patch. |
| Done archive empty | Empty state describes the 10-second settling time. |
| Completion/reopen write fails | Existing error propagation and UI error handling are unchanged; no new retry or partial-write policy is introduced. |

## Main path

```text
constant TODO_COMPLETION_WINDOW_MS = 10,000 ms

isTodoDone(todo, now):
    if todo.completedAt is empty: return false
    elapsed = now - parse(todo.completedAt)
    return elapsed >= TODO_COMPLETION_WINDOW_MS

overview:
    now = current time
    every 1 second: now = current time
    active = sortActiveTodos(todos, now)
    archive = todos where isTodoDone(todo, now), newest completion first

detail:
    now = current time
    every 1 second: now = current time
    show favorite star only when current todo has no completedAt
        or isTodoDone(current todo, now) is false

service toggleTodo(id):
    current = read todo by id
    updated = toggleTodoCompletion(current, !current.completedAt, current time)
    save/patch completedAt
    save/patch favorite only if the helper changed it
```

## Side-effect order and invariants

- `TODO_COMPLETION_WINDOW_MS` is the only completion-window definition; no 5-minute constants or property-level threshold checks remain.
- The pure helper module must not be imported through a component; both the service and the components depend on the utils module.
- Both page intervals are read-only clock ticks and are cleaned up with `takeUntilDestroyed`; they never reload or reorder todo data.
- Overview active and archive projections use the same `now` value so a row cannot be filtered under one clock and classified under another.
- `TodoService.toggleTodo` keeps existing persistence ordering: Household awaits field patches, sending `favorite` only when the helper changed it; Personal performs one store save. Existing error behavior is unchanged.
- `sortActiveTodos` keeps favorites first then newest creation time; the completion window only changes membership, not ordering.
- Detail template reads the `now` signal so a tick updates star visibility through change detection.

## Internal seams

- `src/app/utils/todo-completion.utils.ts` owns the threshold and pure completion/derived logic.
- `TodoPageComponent` owns its existing `now` tick and projections; only the tick rate and `now`-aware sorting change.
- `TodoDetailPageComponent` owns a new `now` tick and passes it into its existing `isTodoDone` template helper.
- `TodoService.toggleTodo` delegates both Personal and Household completion transitions to `toggleTodoCompletion`.
- `TodoArchiveComponent` owns only the empty-state copy.
- No new DI registrations, ports, or services are needed.

## Test seam and matrix

| Seam | Scenarios |
| --- | --- |
| Pure helpers — new `src/app/utils/todo-completion.utils.spec.ts` (pure tests moved out of `todo-page.spec.ts`) | Explicit `now`: 9,999 ms after completion is active/not done; 10,000 ms is done/not active; completed just now is active; active todo is never done; `toggleTodoCompletion` preserves favorite before the boundary and clears it at/after the boundary; `sortActiveTodos` filters by explicit `now` and keeps favorites-first/newest order; `toggleFavorite` unchanged. |
| Rendered overview — `src/app/components/todo-page/todo-page.spec.ts` | With a fixed fake clock and stubbed service/context/router: a todo completed 9 seconds before now is in the active list and not Done; advancing the fake clock and one-second timer past 10 seconds moves it to the Done archive and removes it from the active list. |
| Rendered detail — `src/app/components/todo-detail-page/todo-detail-page.spec.ts` | A recently completed favorite todo renders the disabled favorite star; advancing the fake clock and one-second timer to the boundary hides the star. |
| Service — `src/app/services/todo.service.spec.ts` | Household and Personal reopen paths: within 10 seconds preserves favorite, after 10 seconds clears it; Household patches only fields that changed. Update the existing 6-minute test to an 11-second case so it distinguishes the new window from five minutes. |
| Rendered archive — `src/app/components/todo-archive/todo-archive.spec.ts` | Empty archive renders the copy describing 10-second settling. |

## Resolved decisions

- Boundary is inclusive: elapsed `>= 10_000 ms` counts as done (approved).
- Glossary: added **Recent-completion window** to `CONTEXT.md`.
