# Implementation Design: Remember the grouping preference on the device

Source ticket: [Remember the grouping preference on the device](./tickets.md#remember-the-grouping-preference-on-the-device)

## Context

The previous ticket made `TodoPageComponent` own the grouping preference as an in-memory `groupByDate` signal, with `setGroupByDate(grouped)` as the handler bound to `TodoListComponent.groupingToggled`. That in-memory state resets on navigation or reload.

This ticket makes that preference device-local: the page initialises it from a dedicated local storage entry and writes it on every toggle. Storage is untrusted browser state — access or calls can throw, and values can be missing, invalid, or unreadable — so all reads and writes are guarded and degrade silently to the current session-only behaviour. No service, model, sync, schema, or Household-context code changes.

## Module interface

### `TodoPageComponent` (`src/app/components/todo-page/todo-page.ts`)

No new inputs/outputs. Add:

```ts
export const TODO_GROUP_BY_DATE_STORAGE_KEY = 'ourlife-todo-group-by-date';
```

- Storage entry holds the plain text `'true'` or `'false'`.
- `protected readonly groupByDate = signal(readGroupByDatePreference())` — initialised from storage when the component is created.
- `protected setGroupByDate(grouped: boolean): void` — sets the signal, then best-effort writes `'true'`/`'false'` to the storage entry.

Module-private guarded helpers in the same file:

- `readGroupByDatePreference(): boolean` — returns `true` only when the stored value is exactly `'true'`; missing, `'false'`, or any unrecognised value returns `false`; any throw (including accessing `window.localStorage` or `getItem`) returns `false`.
- `writeGroupByDatePreference(grouped: boolean): void` — attempts `setItem(key, grouped ? 'true' : 'false')`; any throw is swallowed.

`TodoListComponent` is unchanged; its `grouped` input and `groupingToggled` output already fit.

## Outcomes

| Situation | Result |
| --- | --- |
| Stored value is `'true'` at page creation (navigation/reload) | `groupByDate` starts `true`; toggle pressed, section label `By due date`, grouped headings render. |
| Stored value is `'false'` at page creation | Starts ungrouped. |
| Storage entry missing | Starts ungrouped. |
| Stored value unrecognised (`'yes'`, `'TRUE'`, `'1'`, `'{}'`, empty) | Treated as ungrouped; no error shown. |
| Storage read throws (e.g. getter or `getItem` forbidden) | Starts ungrouped; no error shown. |
| Toggle to grouped | In-memory preference becomes `true` immediately; storage entry written `'true'`. |
| Toggle to ungrouped | In-memory preference becomes `false` immediately; storage entry written `'false'`. |
| Storage write throws | In-memory preference still updates and the view toggles for the session; no error shown; no rollback. |
| Subsequent toggle after a failed write | Works the same way; each attempt is independently guarded. |
| Personal ↔ Household context switch | Preference and stored entry unchanged; one key shared by both contexts. |
| Midnight passes while grouped | Existing one-second clock re-groups/re-labels; no storage interaction. |
| Initial load or context switch | No storage write occurs; read happens only at component creation. |
| Sync/network | None; toggling invokes no `TodoService` method and changes no payload. |

## Main path

```text
page created:
    groupByDate = readGroupByDatePreference()
        try: return localStorage.getItem(KEY) == 'true'
        catch: return false

page renders:
    TodoList(todos = activeTodos(), now = now(), grouped = groupByDate())

user toggles:
    TodoList emits groupingToggled(next)

page setGroupByDate(next):
    groupByDate.set(next)
    try: localStorage.setItem(KEY, next ? 'true' : 'false')
    catch: ignore

page destroyed / context switches / midnight ticks:
    no storage reads or writes
```

## Side-effect order and invariants

- The in-memory signal update happens before the guarded write, so a failing backend never blocks or reverts the session toggle.
- Reads occur only during component construction; writes occur only in `setGroupByDate`. Initialisation and context changes never rewrite storage.
- Storage access and calls are inside try/catch so an unavailable or throwing backend, or absent `window`, degrades to ungrouped/session-only with no user-visible error.
- The same single key applies to Personal and Household contexts and to all accounts on the device; nothing is sent to the service or sync layer.
- Missing/invalid values are not "repaired" on read; the next toggle overwrites the entry.
- Toggle writes are idempotent: writing the same boolean twice produces the same entry.

## Internal seams

- `todo-page.ts` module-private `readGroupByDatePreference` / `writeGroupByDatePreference` — own guarded storage access and value recognition.
- `TodoPageComponent.groupByDate` / `setGroupByDate` — existing seam extended; no new service, DI registration, or pure helper module.

## Test seam and matrix

Highest seam: rendered `TodoPageComponent` in `src/app/components/todo-page/todo-page.spec.ts` (extend the existing `TodoPageComponent due-date grouping` describe; `localStorage.clear()` in setup/teardown to isolate tests).

| Scenario | Assertion |
| --- | --- |
| Restore on creation | Seed key with `'true'`, create fixture → toggle `aria-pressed="true"`, section label `By due date`, grouped headings present. Recreating fixture after toggling simulates navigation/reload. |
| Write on toggle | Click toggle → entry is `'true'`; click again → `'false'`. |
| Missing value | Empty storage → ungrouped on creation, no error alert. |
| Unrecognised values | Seed `'yes'` / `'TRUE'` / `'1'` / `'{}'` → ungrouped each time; no error alert. |
| Unreadable storage | Stub `Storage.prototype.getItem` to throw → page creates ungrouped, toggle still works, no `.todo-error`. |
| Throwing/unavailable write | Stub `Storage.prototype.setItem` to throw → click toggle → grouped view appears for the session, no `.todo-error`, second click returns to flat. |
| No service calls | Toggle clicks do not invoke any mocked `TodoService` method. |
| Clock across local day boundary | Seed `'true'`, create page with todos due today/tomorrow, advance fake timers 1s across local midnight → headings move/re-label (`Today`/`Tomorrow` → `Overdue`/`Today`), storage untouched. |

Existing grouping, list, utility, sync, service, and archive tests remain unchanged and must continue to pass.

## Resolved decisions

- Storage key: `'ourlife-todo-group-by-date'`, following the existing `ourlife-*` key convention.
- Stored values: literal `'true'` / `'false'` strings; only exact `'true'` restores grouped.
- No new service or DI registration; guarded helpers stay module-private in `todo-page.ts`.
- No blocking decision remains.
