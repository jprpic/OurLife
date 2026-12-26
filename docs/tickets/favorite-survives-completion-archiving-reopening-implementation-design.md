# Implementation Design: Favorite survives completion, archiving, and reopening

Source ticket: [Favorite survives completion, archiving, and reopening](./tickets.md#favorite-survives-completion-archiving-and-reopening)

## Context

The only place favorite is cleared is the pure completion helper `toggleTodoCompletion` in `src/app/utils/todo-completion.utils.ts`:

```ts
favorite: isTodoDone(todo, now) ? false : todo.favorite
```

Both Personal and Household paths in `TodoService.toggleTodo` delegate to this helper, and the detail view's `toggleComplete` does too. The Household path additionally contains a now-dead conditional patch for `favorite`:

```ts
...(updated.favorite === todo.favorite ? [] : [engine.patch(syncScope, 'todo', id, 'favorite', updated.favorite)])
```

The UI invariants already exist: archive rows have no star, the detail star is rendered disabled while `completedAt` is set (recent completion) and hidden once `isTodoDone` is true, and active items can toggle favorite. No domain-model change is needed — `CONTEXT.md` already documents favorite as never cleared by completion or reopening.

## Module interface

- **`toggleTodoCompletion<T extends Pick<TodoItem, 'completedAt'>>(todo, isComplete, now = Date.now()): T`** (`src/app/utils/todo-completion.utils.ts`)
  - Complete (`isComplete` true) → `{ ...todo, completedAt: new Date(now).toISOString() }`.
  - Reopen (`isComplete` false) with `completedAt` set → `{ ...todo, completedAt: null }`; every other property, including `favorite`, is untouched.
  - Reopen when not completed → returns `todo` unchanged.
  - `now` stays only to timestamp completion deterministically; it no longer influences favorite.
- **`TodoService.toggleTodo(id): Promise<TodoItem[]>`** (`src/app/services/todo.service.ts`) — unchanged signature. Household path patches only `completedAt` (favorite is never patched by completion or reopen); Personal path saves the helper result once.
- **Components** — unchanged. `toggleFavorite` / `toggleTodoFavorite` continue to be the only ways to change favorite.

## Outcomes

| Situation | Result |
| --- | --- |
| Complete an active favorite/non-favorite todo (Personal or Household or detail view) | `completedAt` set; `favorite` unchanged; Household patches only `completedAt`. |
| Reopen within recent-completion window (Personal or Household) | `completedAt` null; `favorite` preserved. |
| Reopen from Done archive (completed ≥ 10 s ago, Personal or Household) | `completedAt` null; `favorite` preserved (old clearing rule gone). |
| Reopen a non-completed todo through helper | Returned unchanged. |
| Done todo shown in Done archive | Row has no favorite star (unchanged). |
| Detail view: recently completed todo | Star rendered disabled (unchanged); `toggleFavorite` is a no-op guard. |
| Detail view: done todo | Star hidden (unchanged). |
| Active todo | Star enabled; can toggle favorite on/off (unchanged). |
| Failed write during complete/reopen | Existing error handling unchanged; no new retry policy. |

## Main path

```text
toggleTodoCompletion(todo, isComplete, now):
    if isComplete:
        return copy of todo with completedAt = ISO(now)     # favorite untouched
    if todo.completedAt is empty:
        return todo
    return copy of todo with completedAt = null             # favorite untouched

TodoService.toggleTodo(id):
    read todo
    updated = toggleTodoCompletion(todo, !todo.completedAt)
    Household: patch completedAt only (no favorite patch)
    Personal: persist updated item in the list
```

## Side-effect order and invariants

- Favorite is never mutated by `toggleTodoCompletion`; completion and reopening only change `completedAt`.
- Household `toggleTodo` issues exactly one `completedAt` patch; no `favorite` patch regardless of window state.
- Detail `toggleComplete` passes the full todo through `updateTodo`; because favorite is unchanged, `changedTodoFields` emits no favorite patch.
- Personal persistence is one store save of the updated list; favorite remains as stored.
- Existing `updateTodo` change detection still patches `favorite` when the user explicitly toggles it via the detail view or overview.
- Error propagation and persistence ordering are unchanged.

## Internal seams

- `src/app/utils/todo-completion.utils.ts` owns the pure transition; remove the favorite branch and narrow the generic constraint to `Pick<TodoItem, 'completedAt'>`.
- `TodoService.toggleTodo` owns both persistence branches; drop the conditional favorite patch and delegate both to the helper.
- Components own unchanged star visibility/disabled rules; verified through rendered tests.

## Test seam and matrix

| Seam | Scenarios |
| --- | --- |
| Pure helpers — `src/app/utils/todo-completion.utils.spec.ts` | Completion preserves favorite; reopen within 9,999 ms preserves favorite; reopen at/after 10,000 ms — the old "clears favorite" test is replaced with a preservation test; reopen from done keeps favorite true and clears `completedAt`. |
| Service — `src/app/services/todo.service.spec.ts` | Household: completing preserves favorite and patches only `completedAt`; reopening within window and from Done preserves favorite; reopen from Done patches only `completedAt` (no favorite patch). Personal: completing and reopening from Done preserve favorite (stale `favorite: false` expectation replaced). |
| Rendered detail — `src/app/components/todo-detail-page/todo-detail-page.spec.ts` | Existing live-window test proves a recently completed favorite renders a disabled star and crossing the boundary hides it. Extend coverage that an active favorite item renders an enabled pressed star and can toggle it. |
| Rendered archive — `src/app/components/todo-archive/todo-archive.spec.ts` | A favorite done item renders no favorite star in the archive row. |

## Resolved decisions

- Keep `now` on `toggleTodoCompletion` for deterministic completion timestamps; favorite no longer depends on it.
- No open decisions remain.
