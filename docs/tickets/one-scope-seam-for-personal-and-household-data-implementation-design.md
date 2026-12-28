# Implementation Design: One scope seam for Personal and Household data

Source ticket: [One scope seam for Personal and Household data](./reliability-hardening.md#3-one-scope-seam-for-personal-and-household-data)

## Context

The "which scope is active, is the membership still valid, how is a read or write dispatched, what does an error say" logic exists twice, and the list-page read lifecycle is copied across four pages:

- `TodoService` and `ToBuyService` each define:
  - `activeHousehold()` - resolves `context.activeContext()`; when the selection is verified and the Household is missing from `memberships()`, calls `context.reconcileRemovedMembership(id)` and throws `unavailable-membership`;
  - `syncEngineOrThrow()` - throws `needs-connection` when the sync engine is absent;
  - `syncScope(householdId)` - reads `auth.user()?.id` and throws `needs-connection` when absent;
  - a structurally identical error class (`TodoWriteError`, `ShoppingDataError`) with `reason: 'needs-connection' | 'unavailable-membership'`;
  - `syncVersion = computed(...)` - 0 for Personal, otherwise `syncEngine.syncVersion()`.

- `todo-page`, `calendar-page`, and `to-buy-page` each repeat:
  - `LoadState` over `activeContextKey(activeContext())`;
  - a `loadedContextKey` field and context effect that starts a visible load on entry;
  - a `syncVersion` effect that re-reads and merges only `syncStatus`/`pendingFields` through `mergeSyncState`;
  - a `refreshVersion` effect that runs a silent reload (`loadSilently`), keeps visible items on failure, and re-runs the visible load if one is still pending;
  - a `startupLoading.report(loading)` effect;
  - a private `setError(error)` mapping the service error class to `'This Household membership is no longer available.'` or `'Could not connect to Household data.'`.

- `todo-detail-page` shares the error mapping and the `LoadState`/`syncVersion`/`refreshVersion` pattern but has its own two-signal, draft-preserving, multi-await reads (`start`/`startSilent`, `localWriteRevision`, dirty flags, `applyMissingTodo`/`applyRefreshedTodo`).

Drift already visible in the copies:

- `pendingFieldLabels.todo` in `sync-feedback.utils.ts` has no `dueDate` entry, so a pending due-date change shows `Pending:` with no field label in the detail sync status.
- 16 leftover `Array.isArray(result) ? result : result.items` coercions remain across the four pages (3 each in `todo-page`, `calendar-page`, `to-buy-page`, 7 in `todo-detail-page`) although both services always return `{ source, items }`. `todo-detail-page.spec.ts` still mocks some reads as raw arrays.
- `ToBuyService` guards personal reads/writes with `typeof indexedDB !== 'undefined'`; `TodoService` has no such guard.
- `TodoService.addTodo` does not trim the title before capitalizing; `ToBuyService.addItem` trims.
- Invalid reorder input returns the unchanged list in `TodoService.reorderTodoSteps` but throws in `ToBuyService.reorderItems` (both pinned by tests).

The domain services' public interfaces are heavily tested (32 tests for `TodoService`, 22 for `ToBuyService`, plus 4 rendered page specs) and should not change.

## Resolved decisions (2026-12-28)

- **Behaviour-preserving refactor**, with one deliberate user-visible fix: the missing `Due date` pending-field label. Keep the `indexedDB` guard, title-trim, and invalid-reorder differences as they are.
- **Shared pure module at `src/app/utils/scoped-data.utils.ts`**: `ScopedDataError`, `ScopedReadResult<T>`, `resolveScopedAccess(...)`, `describeScopedDataError(...)`, `householdSyncVersion(...)`. Delete `TodoWriteError`, `TodoWriteErrorReason`, `ShoppingDataError`, `ShoppingDataErrorReason`; update the four pages and specs that reference them.
- **Shared list-page controller at `src/app/utils/scoped-collection.utils.ts`**: `ScopedCollection<T>` covers `todo-page`, `calendar-page`, and `to-buy-page`. `todo-detail-page` keeps its bespoke reads and only adopts the shared error type/message and removes the legacy coercions.
- **Service constructors unchanged** (`@Optional()` injections, `TODO_STORE` token) so existing harnesses and `new TodoService(...)` / `new ToBuyService(...)` construction in specs keep working.
- **Remove the dead coercions** and update the detail spec mocks that still resolve to raw arrays.

## Module interface

### `src/app/utils/scoped-data.utils.ts`

```ts
export type ScopedDataErrorReason = 'needs-connection' | 'unavailable-membership';

export class ScopedDataError extends Error {
    constructor(readonly reason: ScopedDataErrorReason, readonly originalCause?: unknown);
}

export interface ScopedReadResult<T> {
    readonly source: 'personal' | 'local';
    readonly items: T[];
}

export type ScopedAccess =
    | { kind: 'personal' }
    | { kind: 'household'; householdId: string; scope: SyncScope; engine: HouseholdSyncEngine };

export function resolveScopedAccess(
    context: HouseholdContextService | null,
    auth: AuthService | null,
    syncEngine: HouseholdSyncEngine | null,
): ScopedAccess;

export function describeScopedDataError(error: unknown): string;

export function householdSyncVersion(
    context: () => HouseholdContextService | null,
    syncEngine: () => HouseholdSyncEngine | null,
): Signal<number>;
```

`resolveScopedAccess` rules, in order:

1. `context` is null, or `context.activeContext().kind !== 'household'` → `{ kind: 'personal' }`.
2. `context.selectionStatus() !== 'unverified'` **and** `context.memberships()` lacks the active Household id → call `context.reconcileRemovedMembership(active.id)`, then throw `new ScopedDataError('unavailable-membership')`.
3. `syncEngine` is null **or** `auth?.user()?.id` is absent → throw `new ScopedDataError('needs-connection')`.
4. Otherwise `{ kind: 'household', householdId: active.id, scope: { accountId, householdId: active.id }, engine: syncEngine }`.

`describeScopedDataError`: `ScopedDataError` with `reason === 'unavailable-membership'` → `'This Household membership is no longer available.'`; anything else → `'Could not connect to Household data.'`.

`householdSyncVersion`: takes getters rather than values because field initializers run before constructor parameter-property assignment under `useDefineForClassFields`; returns `computed(() => { const active = context()?.activeContext(); return active?.kind === 'household' ? syncEngine()?.syncVersion() ?? 0 : 0; })`.

`TodoService` and `ToBuyService` keep their constructors and public methods. Each method starts with `const access = resolveScopedAccess(this.context, this.auth, this.syncEngine);`, branches on `access.kind === 'household'` using `access.engine` and `access.scope`, and keeps its own field mapping and personal-store code. `syncVersion` becomes `readonly syncVersion = householdSyncVersion(() => this.context, () => this.syncEngine);`.

### `src/app/utils/scoped-collection.utils.ts`

```ts
export interface ScopedCollectionOptions<T extends SyncStatusCarrier> {
    readonly context: HouseholdContextService;
    readonly startupLoading: StartupLoadingService;
    readonly read: () => Promise<ScopedReadResult<T>>;
    readonly syncVersion: () => number;
    /** Runs before a context-switch load starts (e.g. discard a transient removal window). */
    readonly onContextEnter?: () => void;
    /** Runs after a silent refresh applies (and after a sync-status merge). */
    readonly onRefreshApplied?: () => void;
}

export class ScopedCollection<T extends SyncStatusCarrier> {
    readonly items: WritableSignal<T[]>;
    readonly loading: WritableSignal<boolean>;
    readonly error: WritableSignal<string | null>;
    constructor(options: ScopedCollectionOptions<T>);
    /** Supersedes in-flight reads after a local write has already updated `items`. */
    invalidate(): void;
}
```

The constructor creates a `LoadState` keyed by `activeContextKey(context.activeContext())` (initial `loading` true, as today) and registers effects in this order, matching the pages today:

1. `startupLoading.report(loading())`.
2. Context key effect: on key change, remember the key, call `onContextEnter?.()`, run the visible load.
3. `syncVersion` effect: ignore 0; read, then `items.update((current) => mergeSyncState(current, result.items))`, then `onRefreshApplied?.()`; swallow failures.
4. `refreshVersion` effect: ignore 0; silent read; on success set `items`, clear `error`, call `onRefreshApplied?.()`; on failure keep `items` and, if `loading()` is true, re-run the visible load.

Visible load: `loads.load(read, { apply: result => { items.set(result.items); error.set(null); }, fail: error => { items.set([]); error.set(describeScopedDataError(error)); } })`. `invalidate()` delegates to `loads.invalidate()`.

### Page usage

`todo-page`, `calendar-page`, and `to-buy-page`:

- Create `private readonly collection = new ScopedCollection<...>({ context: this.context, startupLoading: this.startupLoading, read: () => ..., syncVersion: () => ..., ...hooks })` in a field initializer (injection context is available for `effect()`); alias `items`, `loading`, and `error` to the collection signals. Remove `loads`, `loadedContextKey`, the four effects, `loadTodos`/`loadItems`, `reload*AfterRefresh`, `refreshSyncState`, and `setError`.
- Writes keep `this.items.set(await service...)`, call `this.collection.invalidate()`, set `loading.set(false)` where they do today, and set errors via `this.error.set(describeScopedDataError(error))`.
- `to-buy-page` passes `onContextEnter: () => { this.discardRemovalWindow(); this.items.set([]); }` and `onRefreshApplied: () => this.discardResolvedRemoval()`; `todo-page` and `calendar-page` pass no hooks.

`todo-detail-page`:

- Keeps `loads`, `localWriteRevision`, draft flags, `loadFailed`, and the two-signal read/apply flow.
- Replaces `setError`'s `instanceof TodoWriteError` check with `describeScopedDataError(error)` and drops the `Array.isArray(...)` coercions.

### Pending-field label

`pendingFieldLabels.todo` gains `dueDate: 'Due date'` in `sync-feedback.utils.ts`.

## Outcomes

| Situation | Result |
| --- | --- |
| Service method called in Personal context | `resolveScopedAccess` returns `{ kind: 'personal' }`; personal branch runs; `syncVersion` is 0. |
| Service method called in a verified Household with valid membership | Household access with scope and engine; sync branch runs; `syncVersion` follows the engine. |
| Verified membership disappeared | `reconcileRemovedMembership(id)` runs first, then `ScopedDataError('unavailable-membership')`; reads and writes reject as today. |
| Household restored as `unverified` (offline) | Membership guard skipped; local Household branch runs as today. |
| Household active but no sync engine or no account id | `ScopedDataError('needs-connection')`. |
| Page enters a new context | `onContextEnter` hook runs first, visible load starts, loading is shown until the latest read settles. |
| Sync attempt settles | Status-only `mergeSyncState` keeps order and local edits; `onRefreshApplied` runs after the merge. |
| Refresh pass completes | Silent reload replaces items and clears the error without a loading state; `onRefreshApplied` runs. |
| Refresh read fails | Visible items are kept; if a first read is still pending, the visible load re-runs. |
| Local write while a read is pending | `invalidate()` supersedes the read; the write's own `items.set` remains visible. |
| Read or write fails | Pages show "This Household membership is no longer available." for an unavailable membership, otherwise "Could not connect to Household data.". |
| Pending todo change includes `dueDate` | Detail sync status lists `Due date` among pending fields. |
| Any page consumes a read result | Uses `result.items` directly; no array/object coercion remains. |

## Main path

Service method:

```text
getTodos():
    access = resolveScopedAccess(context, auth, syncEngine)
    if access is household:
        entities = await access.engine.read(access.scope, 'todo')
        return { source: 'local', items: entities mapped to todos, sorted newest first }
    todos = await read personal store
    return { source: 'personal', items: todos with dueDate normalized }
```

Page collection lifecycle:

```text
on context key change:
    loadedKey = current active context key
    onContextEnter?()
    visibleLoad()

visibleLoad():
    token = latest read for current context
    loading = true
    result = await read()
    if token is no longer current: stop
    items = result.items; error = null; loading = false
    on failure (if still current): items = []; loading = false; error = describe(error)

on syncVersion change (non-zero):
    result = await read()
    items = mergeSyncState(items, result.items)
    onRefreshApplied?()

on refreshVersion change (non-zero):
    token = latest read for current context (silent)
    result = await read()
    if token is no longer current: stop
    items = result.items; error = null; onRefreshApplied?()
    on failure (if still current): keep items; if loading is true, visibleLoad()
```

## Side-effect order and invariants

- `resolveScopedAccess` checks, in order: Personal/missing context → removed membership (reconcile then throw) → missing engine/account → Household access. This preserves today's precedence (`unavailable-membership` wins over `needs-connection`).
- The membership guard is skipped while `selectionStatus() === 'unverified'`.
- `ScopedCollection` registers its effects in the constructor; instantiate it in a component field initializer so effects are destroyed with the component and effect flush order (startup report, context load, sync merge, silent refresh) stays the same as today.
- `LoadState` latest-read-wins semantics, visible vs silent loading rules, and first-read failure recovery are unchanged; only the call sites move.
- The `syncVersion` path stays status-only; the `refreshVersion` path stays silent and preserves drafts/selection. The two must never be merged into one effect.
- `todo-detail-page`'s `localWriteRevision` guard, draft dirty flags, and multi-await `LoadState.start`/`startSilent` usage stay in the page.
- `householdSyncVersion` must not read `this.context`/`this.syncEngine` at field-initialization time (use the getter form).
- Removing `TodoWriteError`/`ShoppingDataError` updates all imports (`todo-page`, `calendar-page`, `todo-detail-page`, `to-buy-page`, `calendar-page.spec.ts`); specs asserting `expect.objectContaining({ reason: 'unavailable-membership' })` remain valid because `ScopedDataError` keeps `reason`.

## Internal seams

- `src/app/utils/scoped-data.utils.ts` - pure module, unit-testable with stub context/auth/engine objects (the same shape as `createContext()` in `todo.service.spec.ts`).
- `ScopedCollection` - unit-testable in an injection context with a stub `HouseholdContextService`, a stub `StartupLoadingService`, and a fake `read`; also exercised end-to-end through the existing rendered page specs.
- Pages' existing rendered specs remain the behaviour seam for loading, context switch, sync status merge, silent refresh, draft preservation, removal window, and error messages.
- `sync-feedback.utils.spec.ts` for the pending-field label.

## Test seam and matrix

| Spec | Scenario | Assertion |
| --- | --- | --- |
| `scoped-data.utils.spec.ts` (new) | No context / Personal active context | `{ kind: 'personal' }`; `householdSyncVersion` yields 0. |
| | Verified Household with membership | Household access with scope and engine; `householdSyncVersion` mirrors `engine.syncVersion()`. |
| | Verified membership missing | `reconcileRemovedMembership` called once, then throws `ScopedDataError` with `reason: 'unavailable-membership'`. |
| | `unverified` Household | Household access; no reconcile call. |
| | Missing engine or account id | Throws `ScopedDataError` with `reason: 'needs-connection'`. |
| | `describeScopedDataError` | Unavailable membership message; generic message for any other error. |
| `scoped-collection.utils.spec.ts` (new) | Context enter, visible load succeeds | Loading true until settled, `items` applied, error cleared. |
| | Visible load fails | `items` cleared, mapped error set, loading cleared. |
| | Superseded read resolves after a newer read/local invalidation | Stale result/failure ignored; loading untouched. |
| | `syncVersion` change | Status-only merge applied; `onRefreshApplied` runs after merge; read failure ignored. |
| | `refreshVersion` change | Silent reload replaces items, clears error, runs `onRefreshApplied`; failure keeps items and re-runs visible load only while loading. |
| | `onContextEnter` | Runs before the visible load starts. |
| | Startup loading report | Reports loading until the first settle is latched. |
| `todo-page`, `calendar-page`, `to-buy-page` specs | Existing scenarios | Green unchanged (including refresh, loading, context switch, error messages, removal window). |
| `todo-detail-page.spec.ts` | Specs that mock `getTodos`/`getTodoSteps` with raw arrays | Updated to `{ source, items }`; all scenarios green. |
| `todo.service.spec.ts`, `to-buy.service.spec.ts` | Existing Household/Personal scenarios | Green unchanged; `reason` assertions unchanged. |
| `calendar-page.spec.ts` | Error mapping test | Constructs `new ScopedDataError('unavailable-membership')`; same message. |
| `sync-feedback.utils.spec.ts` | Pending todo fields include `dueDate` | `describePendingFields('todo', ['dueDate'])` → `['Due date']`. |

Grep check after the change: no `Array.isArray(result) ? result : result.items` (or the `todoRead`/`stepRead` variants) remains in `src/app/components`, and no references to `TodoWriteError`/`ShoppingDataError` remain.

## Open decisions

None.
