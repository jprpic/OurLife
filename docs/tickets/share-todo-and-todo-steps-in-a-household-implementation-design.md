# Share Todo and Todo Steps in a Household: Implementation Design

## Context

This ticket completes Todo parity for the active Household context. The existing `TodoService` is currently Personal-only, while the Household foundation, membership, Supabase Todo tables, Todo-step cascade, and active-context service already exist.

The design extends the existing Todo interface so its current UI callers need no scope-specific rendering logic. `TodoService` becomes the scope-aware module: Personal operations continue through IndexedDB; Household operations read and mutate Supabase rows directly.

## Module interface

The existing `TodoService` methods remain the external seam:

- `getTodos(): Promise<TodoItem[]>`
- `getTodoSteps(todoId): Promise<TodoStep[]>`
- `addTodo(title): Promise<TodoItem[]>`
- `updateTodo(todo): Promise<TodoItem[]>`
- `deleteTodo(id): Promise<TodoItem[]>`
- `toggleTodo(id): Promise<TodoItem[]>`
- `toggleTodoFavorite(id): Promise<TodoItem[]>`
- `addTodoStep(todoId, title): Promise<TodoStep | null>`
- `updateTodoStepTitle(id, title): Promise<TodoStep | null>`
- `toggleTodoStep(id): Promise<TodoStep | null>`
- `reorderTodoSteps(todoId, orderedStepIds): Promise<TodoStep[]>`
- `deleteTodoStep(id): Promise<TodoStep[]>`

Household mutations throw `TodoWriteError` with `reason: 'needs-connection'` or `reason: 'unavailable-membership'` when Supabase cannot confirm the write. UI callers catch this result and visibly remain unsaved.

Invalid empty titles and invalid IDs remain existing non-mutations:

- Todo and step titles must be nonblank.
- Household operations require the active Household to remain in the account's valid memberships.
- Step operations require a parent belonging to the active scope.
- Reorder IDs must be a complete, duplicate-free set for that parent.

## Outcomes

| Situation | Result |
|---|---|
| Personal context | Read and mutate only the existing IndexedDB Todo and step records |
| Household context | Read and mutate only rows belonging to the active Household |
| Context switch | Previously loaded Todo pages reload from the selected scope; no copy or merge occurs |
| Add/edit/favorite/complete/reopen/archive | Persist in the selected scope using existing Personal behavior or matching Household fields |
| Household write succeeds | Return the confirmed row/list and update UI state |
| Household write fails offline | Throw a visible needs-connection failure; UI does not optimistically report success |
| Membership becomes unavailable | Throw an unavailable-membership failure and reconcile context to Personal |
| Blank Todo or step title | Reject locally without persistence |
| Parent and step completion differ | Each completion state remains independent |
| New step | Append at the highest position, completion state false |
| Reorder | Store supplied order while preserving each step's completion state |
| Delete Todo | Remove Todo and cascade-delete its steps |
| Delete step | Remove step and renumber remaining sibling positions |
| Read failure in Household mode | Show a needs-connection read state rather than presenting stale cached data as live |

## Main path

1. Caller requests a Todo operation.
2. Resolve the active context.
3. For Personal, use the existing IndexedDB implementation.
4. For Household, verify that the Household remains in the account memberships.
5. Validate the operation and active Household ownership.
6. Send one Supabase mutation scoped to `householdId`.
7. If the mutation returns no confirming row or an error, return an explicit needs-connection or unavailable-membership failure.
8. Map the returned row or rows to existing `TodoItem` or `TodoStep` models.
9. Return the confirmed result.
10. For reorder, validate the complete ordered ID set, update step positions within the active Household atomically where possible, and reload the parent's ordered steps.
11. For Todo deletion, confirm the write before navigating away. Supabase cascade deletion removes the Todo steps.
12. Apply UI state only after confirmed success; render a visible error state on confirmed Household write failure.

## Side-effect order and invariants

- Validate context, ownership, and title/order inputs before writes.
- Household writes contain `household_id` explicitly and rely additionally on RLS membership policies.
- UI state is not optimistically advanced for Household mutations.
- Personal writes keep IndexedDB behavior and remain available offline.
- Household writes do not have retry or offline queues.
- Completing or reopening a Todo updates only `completed_at`; step rows are never changed.
- Deleting a Todo is followed by database cascade deletion of its steps.
- Reordering updates only `position`; completion remains unchanged.
- Switching scope never writes or copies rows between Personal and Household storage.
- A former member cannot read or mutate Household rows because RLS and membership removal remain authoritative.

## Internal seams

`TodoService` owns scope routing, Household row mapping, mutation confirmation, and Personal persistence. It keeps the existing UI callers on the current methods rather than expanding them with scope-specific logic.

Private implementation phases should include:

- Scope routing: choose IndexedDB or active Household Supabase implementation.
- Row mapping: translate Supabase snake-case fields into `TodoItem` and `TodoStep`.
- Household mutation confirmation: convert Supabase errors and absent confirmed rows into `TodoWriteError`.
- Personal persistence: retain the existing local-first private `saveTodos`, `getAllTodoSteps`, and `saveTodoSteps` methods.
- Context validation: use `HouseholdContextService.activeContext()` and `memberships()` before Household writes.

No new DI registrations are required. Supabase and IndexedDB are concrete implementations selected internally by the existing scope-aware module.

## Test seam and matrix

The highest existing test seams are `TodoService` for persistence and the Todo page/detail components for visible behavior.

Cover:

- Personal add, edit, description, favorite, complete, reopen, archive, step add/edit/toggle/reorder/delete, and Todo cascade deletion.
- Household equivalents use a scoped fake Supabase adapter in `TodoService` tests.
- Switching Personal to Household and back loads only the selected scope.
- Household write success updates state only after a confirming response.
- Offline or Supabase error leaves UI unsaved and exposes the needs-connection result.
- Missing membership switches or rejects the operation without mutating Personal or another Household.
- Completing/reopening a parent preserves step completion.
- Reordering preserves completion and renumbers positions.
- Deleting a Household Todo removes its separate steps.
- Unrelated accounts cannot select or mutate Household Todos or steps.
- Former members lose read/write access immediately.
- Cross-Household Todo-step parent insertion remains rejected.
- Todo deletion cascades to Todo steps.
- Blank Todo and step titles remain rejected.

## Open decisions

None. The existing schema and membership context are sufficient to implement this ticket.
