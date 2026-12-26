# Implementation Design: Due-date model, helpers, and Household sync protocol

Source ticket: [Due-date model, helpers, and Household sync protocol](./tickets.md#due-date-model-helpers-and-household-sync-protocol)

## Context

Todos have no due-date concept anywhere:

- `TodoItem` (`src/app/models/todo.model.ts`) has no `dueDate`; Personal todos are stored as `TodoItem` objects directly in IndexedDB.
- The Household client adapter (`SupabaseHouseholdSyncRpcAdapter` in `src/app/services/household-sync-engine.ts`) maps todo fields in three places: `createFields` (client → server payload), `serverField`/`patch` (field name/value mapping), and `normalizeFields` (server → client pull/create normalization).
- The Household server schema (`public.todos`) has no `due_date` column, and four sync functions enumerate todo fields: `sync_create_entity` and `sync_patch_entity` (latest bodies in `20261208040000_add_health_shopping_category.sql`) and `sync_pull_delta` / `sync_pull_snapshot` (latest bodies in `20261208010000_sync_created_at.sql`).
- There is no shared place to format a due date as `DD-MM-YYYY` or detect overdue.

This ticket adds the model field, the pure helpers, Personal persistence, the migration and sync-function updates, the adapter mapping, and tests. No UI changes belong in this ticket.

## Module interface

**Model** — `src/app/models/todo.model.ts`:
- `dueDate: string | null` (required-nullable, matching `completedAt`); canonical value is `YYYY-MM-DD`, or `null` for no due date.

**Pure helpers** — new `src/app/utils/todo-due-date.utils.ts`:
- `formatTodoDueDate(dueDate: string): string` — splits the `YYYY-MM-DD` string into `DD-MM-YYYY`; never constructs a `Date` or converts timezones.
- `isTodoDueDateOverdue(dueDate: string | null | undefined, now: number = Date.now()): boolean` — `false` when `dueDate` is nullish/empty; otherwise computes today's local calendar date from `now` using local `getFullYear`/`getMonth`/`getDate` and returns `dueDate < today` (lexicographic comparison of canonical strings). Never uses `toISOString`, so the calendar day never shifts by timezone.

**`TodoService`** (`src/app/services/todo.service.ts`):
- `addTodo` sets `dueDate: null` in both Personal and Household create paths.
- `getTodos` Personal path normalizes legacy stored todos missing `dueDate` to `dueDate: null` on read.
- `updateTodo` Personal path persists the draft's `dueDate` unchanged as a string/null.
- `changedTodoFields` adds a due-date comparison: normalize stored `fields['dueDate']` to string-or-null and emit `['dueDate', dueDate]` only when it differs.
- `mapSyncTodo` maps `dueDate: typeof fields['dueDate'] === 'string' ? fields['dueDate'] : null`.

**Client adapter** (`SupabaseHouseholdSyncRpcAdapter`):
- `createFields` for todos adds `due_date: fields['dueDate'] ?? null`.
- `serverField` maps todo field `dueDate` → `due_date`; `patch` sends the value unchanged (string or JSON `null`; no timestamp/boolean conversion).
- `normalizeFields` for todos adds `dueDate: typeof fields['due_date'] === 'string' ? fields['due_date'] : null` — missing or null becomes `null`, value is never parsed through a timezone conversion.

**Server migration** — `supabase/migrations/20261208050000_add_todo_due_date.sql`:
- `alter table public.todos add column due_date date;` (nullable, defaults to null; no backfill).
- Replace `sync_create_entity` (from the `20261208040000` body): add `due_date` to the todo create whitelist; validate it is absent/JSON-null or a JSON string matching `^\d{4}-\d{2}-\d{2}$` that casts to a valid date (otherwise raise P0001 `invalid due date`); insert the column; include `'due_date', todo.due_date` in created and idempotent todo field objects. Unknown fields still raise `invalid create fields`.
- Replace `sync_patch_entity` (from the `20261208040000` body): add `due_date` to the todo patch whitelist; accept JSON null or a valid `YYYY-MM-DD` string (otherwise raise P0001 `invalid field value`); update the column to the date or null; include `due_date` in the returned todo fields. Unknown fields still raise `invalid field`.
- Replace `sync_pull_delta` and `sync_pull_snapshot` (from the `20261208010000` bodies): include `'due_date', todo.due_date` in every todo field object.
- Keep the existing `revoke`/`grant execute` statements for each replaced function.

## Outcomes

| Situation | Result |
| --- | --- |
| Create todo (Personal or Household, including quick-add) | `dueDate` is `null`; Household create payload sends `due_date: null`; server stores null and returns `due_date: null`. |
| Server create todo with valid `due_date` | Calendar date stored unchanged; created response returns the same `due_date` string. |
| Retry create with same operation id and payload | Idempotent response includes the stored `due_date` string (or null). |
| Server create with unknown field | Rejected P0001 `invalid create fields`; nothing persisted. |
| Server create with malformed/out-of-range `due_date` | Rejected P0001 `invalid due date`; nothing persisted. |
| Server create without `due_date` key | Stored and returned as `null`. |
| Server patch `due_date` to a date string | Column updated, revision advanced, response fields include that `due_date`. |
| Server patch `due_date` to JSON null | Column cleared to null, response fields include `due_date: null`. |
| Server patch with unknown field | Rejected P0001 `invalid field`. |
| Server patch `due_date` with malformed value | Rejected P0001 `invalid field value`. |
| Pull delta/snapshot todo | Every todo field object includes `due_date` (string or null). |
| Adapter normalizes todo from create or pull | `due_date` string maps to `dueDate` with the same calendar day; missing or null maps to `dueDate: null`. |
| Household update with changed due date | Exactly one `dueDate` patch is enqueued/sent; local entity updates optimistically; `pendingFields` includes `dueDate`. |
| Household update with unchanged due date (or unrelated edit) | No `dueDate` patch is sent. |
| Personal `updateTodo` with due date | Stored with the todo string unchanged; survives service recreation; clearing stores `null`. |
| Personal todo stored before this change | Read back with `dueDate: null`. |
| Missing remote `dueDate` field in normalized entity | `mapSyncTodo` returns `dueDate: null`. |
| `formatTodoDueDate('2026-12-31')` | `'31-12-2026'`. |
| `isTodoDueDateOverdue` with explicit `now` | Due date strictly before local today → `true`; today or future → `false`; null/undefined → `false`. |
| Existing hosted/local todo rows during migration | `due_date` is null; existing rows preserved; no backfill. |

## Main path

```text
addTodo(title):
    new todo has dueDate = null
    Household: create entity fields {title, note, createdAt, completedAt, favorite, dueDate: null}
        adapter create payload maps dueDate -> due_date
    Personal: save todo with dueDate null

updateTodo(todo):
    Household: compare current local entity fields with todo
        if dueDate differs -> patch field 'dueDate' with string or null
            adapter maps field 'dueDate' -> 'due_date', value unchanged
    Personal: save { ...existing, ...todo } with dueDate unchanged

server sync_create_entity(todo fields):
    reject keys outside (title, description, favorite, completed, created_at, due_date)
    due = fields.due_date if present and not null
    if due is present:
        require string matching YYYY-MM-DD and valid calendar date
    insert todos(..., due_date = due)
    return fields including due_date

server sync_patch_entity(todo, 'due_date', value):
    require value is null or valid YYYY-MM-DD string
    update todos set due_date = value, server_revision = next
    return todo fields including due_date

adapter normalizeFields(todo raw):
    dueDate = raw.due_date is string ? raw.due_date : null
    ...existing title/note/completedAt/favorite/createdAt mapping
```

## Side-effect order and invariants

- A due date is a plain `YYYY-MM-DD` string end-to-end (Personal storage, Household entity fields, create/patch payloads, pulled fields, helpers). No `Date` parsing or UTC conversion is applied to a due-date value anywhere.
- Creating a todo always sets `dueDate: null`; no creation surface takes a due date in this ticket.
- Household `updateTodo` enqueues patches only for changed fields; normalized `null` equals absent, so legacy Household entities without `dueDate` produce no patch when the draft has none.
- Clearing a due date sends JSON `null` (never an empty string); the same normalization (`?? null` / `typeof === 'string'`) is used for comparison, persistence, and wire payloads.
- Pending `dueDate` patches already survive reconciliation because `reconcile` skips remote fields present in `pendingFields`, and both local and normalized remote field names are `dueDate`.
- Create idempotency is preserved: `due_date` participates in the request payload hash like other fields, and idempotent responses return the stored `due_date`.
- The migration is additive and nullable; existing todos keep their data with `due_date = null`. Replaced functions must carry forward all prior behavior from their latest versions (health shopping category, `created_at`, step tombstoning, unknown-field rejection).
- Hosted delivery: apply the migration to the hosted Supabase project preserving existing rows, and align `supabase_migrations.schema_migrations` version with the local filename version `20261208050000` so future `db push` works; then reset the local database and run the SQL test suite.

## Internal seams

- `src/app/models/todo.model.ts` — owns the model field.
- `src/app/utils/todo-due-date.utils.ts` — owns formatting and overdue detection.
- `src/app/services/todo.service.ts` — owns creation defaults, Personal read normalization, change detection, and sync-todo mapping.
- `SupabaseHouseholdSyncRpcAdapter` in `src/app/services/household-sync-engine.ts` — owns the `dueDate` ↔ `due_date` wire mapping (create payload, patch field/value, normalization from create and pulls). Legacy import already spreads stored todos into entity fields, so `dueDate` flows through unchanged.
- `supabase/migrations/20261208050000_add_todo_due_date.sql` — owns schema change and the four replaced sync functions.
- No new DI registrations, ports, or services.

## Test seam and matrix

| Seam | Scenarios |
| --- | --- |
| Pure helpers — new `src/app/utils/todo-due-date.utils.spec.ts` | `formatTodoDueDate` output for several dates; `isTodoDueDateOverdue` with explicit `now`: yesterday → overdue, today → not overdue, tomorrow → not overdue, null/undefined → false; a `now` whose local date differs from its UTC date proves local-calendar comparison and no timezone shift. |
| Personal service — `src/app/services/todo.service.spec.ts` | `addTodo` returns/stores `dueDate: null`; `updateTodo` persists a due date and a later clear across a recreated service; a legacy stored todo without `dueDate` reads as null. |
| Household service — `todo.service.spec.ts` | `addTodo` create fields include `dueDate: null`; `updateTodo` with a changed/cleared due date sends only `dueDate` patch(es) with the plain string/null; saving unrelated edits with unchanged due date sends no `dueDate` patch; a pulled todo with missing `dueDate` maps to null. |
| Adapter — `SupabaseHouseholdSyncRpcAdapter` describe in `household-sync-engine.spec.ts` | Todo create sends `due_date` from `dueDate` (including null); create/delta/snapshot responses normalize `due_date` → `dueDate`, keep the same calendar day, and map missing/null to `null`; `patch` maps `dueDate` → `due_date` and forwards string/null. |
| SQL — new `supabase/tests/todo_due_date.test.sql` | Create todo with `due_date` stores/returns it; create without it returns null; idempotent create response includes `due_date`; patch sets and clears it; delta and snapshot include `due_date` in todo fields; unknown create/patch fields and malformed `due_date` are rejected. |

## Resolved decisions

- `dueDate` is required-nullable (`string | null`) to mirror `completedAt` and the spec; legacy Personal rows and missing wire values are normalized to `null` on read.
- Overdue helper accepts `string | null | undefined` and returns `false` for absent dates, so later UI callers do not branch.
- Server validates `due_date` strictly as `YYYY-MM-DD` plus a real calendar date, keeping the sync protocol canonical.
- No open decisions remain.
