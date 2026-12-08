# Sync created-at - implementation design

## Context

`createdAt` is a client-only field today. Todo and shopping-item payloads carry `title`, `description`/`category_id`, `favorite`/`checked`, positions, and completion state, but never `created_at`, even though both tables store it.

Two consequences:

- `reconcile` invents `createdAt = new Date().toISOString()` for a row it has never seen locally. Any item created on another device therefore records the moment *this* device pulled it, not when it was created.
- Todo lists sort by `createdAt` descending and the archive sorts by `completedAt`; a partner-created todo can appear above a newer one and land in the archive with a misleading creation date. Shopping rows use `createdAt` as their final tiebreak.

Making the value server-assigned was considered and rejected: an offline create that synchronizes hours later would be stored with the sync time, and the following pull would overwrite the creator's own `createdAt` with that later value, visibly moving the item in the creator's list. The device that created the item already knows the correct instant and already stores it locally, so the client sends it and the server stores it, with a clamp so a skewed clock cannot pin items to the top.

## Module interface

Server - `public.sync_create_entity(p_household_id, p_entity_type, p_operation_id, p_fields)`:

- `p_fields` additionally accepts `created_at` for `todo` and `shopping_item` (an ISO-8601 timestamp string).
- The stored value is `least(requested, now())` when present and parseable; otherwise `now()`. An invalid value is ignored rather than rejected, so a bad client clock can never block a write.
- `todo_step` keeps its server default and does not accept `created_at`; the step model has no creation timestamp.
- `created_at` is not accepted by `sync_patch_entity`; creation time is immutable.

Server - pull payloads: `sync_create_entity` (both `created` and `idempotent` results), `sync_pull_delta`, and `sync_pull_snapshot` include `created_at` in `fields` for `todo` and `shopping_item`. Tombstone rows keep `fields: null`. `sync_patch_entity` results are unchanged, because the client only reads `server_revision` from a patch receipt.

Client - `SupabaseHouseholdSyncRpcAdapter`:

- `createFields` sends `created_at: fields['createdAt']` for `todo` and `shopping_item`.
- `normalizeFields` maps `fields['created_at']` to `createdAt` for both types.
- `HouseholdSyncRepository.reconcile` applies the remote `createdAt` like any other non-pending field and keeps the present-time fallback only for a payload that omits it.

## Outcomes

| Situation | Result |
|---|---|
| Create online on device A | Server stores A's timestamp (clamped to server now); A keeps its local value; the following delta pull confirms the same instant |
| Create offline, synchronized hours later | Server stores the original creation instant; every device, including A, keeps the item in its original list position |
| Device B pulls a row it has never seen | `createdAt` is the creator's instant, not B's pull time |
| Client clock is ahead of the server | Stored value is clamped to server now; the row never sorts into the future |
| Client sends an unparseable timestamp | Server ignores it and uses now(); the create succeeds |
| Older client omits `created_at` | Server uses now(); existing behaviour is preserved |
| Existing rows | Their stored `created_at` is returned and adopted; no backfill is required |
| Patch a `created_at` | Rejected as an invalid field |
| Unsynced local create (`pending`) | Keeps its local `createdAt`; nothing is overwritten before acknowledgment |
| Acknowledged create followed by a pull | Local and remote values agree because the client sent the value it stored |

## Main path

```text
client create(todo):
  fields = { title, note, createdAt: nowIso, completedAt: null, favorite: false }
  local entity + create operation store fields as-is
  schedule sync

adapter.create:
  send { title, description, favorite, completed, created_at: fields.createdAt }

server sync_create_entity(todo):
  created_at = case when p_fields ? 'created_at' and it parses then least(parse, now()) else now() end
  insert todos(..., created_at)

client pull (delta or snapshot):
  normalizeFields(todo) -> { title, note, completedAt, favorite, createdAt }
  reconcile:
    for each field not pending locally: fields[field] = remote[field]
    (remove the synthetic createdAt fallback for new rows)
```

## Side-effect order and invariants

1. `created_at` is written once, inside the create transaction, and is never patched.
2. The clamp is applied server-side only; the client stores what the user's device observed and converges on the next pull.
3. Reconciliation keeps its existing rule: pending local fields keep their value, so an unsent local create is never rewritten by a pull.
4. Sync ordering continues to use server revisions, never timestamps. `createdAt` is a display and sorting value only.
5. The field is optional in every payload, so mixed client versions remain compatible in both directions.
6. Existing local entities keep their current `createdAt` until a pull supplies the server value.

## Internal seams

- `SupabaseHouseholdSyncRpcAdapter.createFields` and `normalizeFields` - the only mapping point for the new field.
- `HouseholdSyncRepository.reconcile` - one line changes from "invent a timestamp" to "apply the remote field, fall back only when absent".
- `public.sync_create_entity` - accepts and clamps the field; `sync_pull_delta` and `sync_pull_snapshot` add it to the payload.

No new services, tokens, or components.

## Test seam and matrix

**Server (pgTAP, `supabase/tests/household_sync.test.sql`):** creating a todo and a shopping item with an explicit `created_at` returns that value; a future value is clamped to server now; an invalid value falls back to now() without failing the create; a pull (delta and snapshot) includes `created_at`; patching `created_at` is rejected; a `todo_step` create that includes `created_at` is rejected as an invalid create field.

**Adapter (focused spec):** add a describe block for `SupabaseHouseholdSyncRpcAdapter` in `household-sync-engine.spec.ts` (it is exported from the same module) with a fake `AuthService` whose `client.rpc` returns fixed payloads: `pullDelta` maps `created_at` to `createdAt` for todo and shopping items, and `create` sends `created_at` derived from the entity's `createdAt`.

**Engine (`household-sync-engine.spec.ts`):** reconciling a snapshot or delta row with `createdAt` applies it to a new local entity and replaces the value on an existing entity; a pending local create is not rewritten.

**Services (`todo.service.spec.ts`, `to-buy.service.spec.ts`):** an item created remotely and then read locally reports the remote creation instant rather than the read time; todo ordering between a locally created and a remotely created item follows the two creation instants.

No component changes.
