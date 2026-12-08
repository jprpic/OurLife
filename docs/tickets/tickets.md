# Tickets: Mobile-first local sync

A dependency-ordered set of tracer bullets for adding immediate IndexedDB reads and mutations with background Household synchronization. Source specification: `docs/features/mobile-first.md`.

Work the **frontier**: any ticket whose blockers are all done. For this plan, the dependency order is top to bottom.

## Add Household sync server protocol

**Why:** External create, field patch, delete, revision, and tombstone behavior must exist before the app can synchronize Household data safely.

**What to build:** Add server-side state and RPC operations for todos, todo steps, and shopping items that preserve equal Household member permissions and Household RLS boundaries. Include create, field patch, record delete, delta pull, and full snapshot behavior with revisions and tombstones.

**Blocked by:** None — can start immediately.

**Implementation design:** [Add Household sync server protocol design](./add-household-sync-server-protocol-implementation-design.md).

- [x] Todos, todo steps, and shopping items retain external UUID identity, server revisions, and deleted-at tombstone state.
- [x] Dedicated create, field patch, and delete RPCs accept Household scope and requested field values and enforce member access.
- [x] Delta pull separates Household, entity type, and server revision cursor state and includes remote tombstones.
- [x] Full snapshot pull provides the confirmed server state needed for stale-cursor fallback.
- [x] Tombstones can be cleaned up by server maintenance after their retention period.
- [x] Migration, RPC, RLS, membership, tombstone, and server-revision integration tests pass.

## Create the local sync foundation

**Why:** Household mutations need one IndexedDB-backed, field-aware synchronization seam instead of separate todo, step, and shopping implementations.

**What to build:** Add the central local snapshot and reconciliation engine: latest-value field outbox operations, independent field acknowledgments, create-before-patch/delete ordering, retries, stale snapshot fallback, cursor tracking, tombstone precedence, and thin adapter surfaces for todos, todo steps, and shopping items.

**Blocked by:** Add Household sync server protocol

**Implementation design:** [Create the local sync foundation design](./create-local-sync-foundation-implementation-design.md).

- [x] Household todo, todo step, and shopping reads use IndexedDB immediately as the source of truth.
- [x] One entity and field operation exists in the outbox at a time, with create ordered before patches and delete.
- [x] Repeated edits replace the latest value for that field; acknowledged operations remove only their own pending field.
- [x] Local creates, field patches, and deletes reconcile independently with one central outbox processor.
- [x] Remote reconciliation preserves pending local fields while applying remote values for fields that are not pending.
- [x] Remote tombstones remove a local entity even when that entity has pending field edits.
- [x] Deleting an unsent create cancels it without a Supabase operation; deleting an already-submitted create is handled by the create lifecycle and delete RPC.
- [x] Separate cursors track each Household and entity type, and cursor advancement occurs only after reconciliation completes.
- [x] Central sync-engine tests cover ordering, latest values, independent acknowledgment, retry, tombstones, field reconciliation, and stale fallback.

## Restore cached Household context

**Why:** Users should see the last selected Household and its cached snapshot before network membership verification finishes.

**What to build:** Restore the saved Household from local context storage synchronously and load its IndexedDB snapshot before membership verification. Keep it unverified until membership succeeds, then replace stale selections with Personal context and clear stale state.

**Blocked by:** Create the local sync foundation

**Implementation design:** [Restore cached Household context design](./restore-cached-household-context-implementation-design.md).

- [x] The saved Household appears immediately on startup before membership verification completes.
- [x] Household todo, step, and shopping snapshots load from local storage during verification.
- [x] A failed verification may mark the saved context unverified and retain the cached Household read.
- [x] A successful verification supersedes stale cached context.
- [x] If the saved Household is absent from current memberships, the app switches to Personal and clears stale selection state.
- [x] Startup restoration and stale-context removal tests pass before live membership verification.

## Make Household todo items and steps offline-first

**Why:** Todo planning should remain immediate and usable even when Supabase or the network is unavailable.

**What to build:** Move Household todo item and todo step create, edit, completion, favorite, delete, and reorder mutations onto the local-first sync foundation. Personal todos and steps remain local-only.

**Blocked by:** Create the local sync foundation; Restore cached Household context

**Implementation design:** [Make Household todo items and steps offline-first design](./make-household-todo-items-and-steps-offline-first-implementation-design.md).

- [x] Todo and step mutations update IndexedDB and return visible results before RPC completion.
- [x] Todo creation, title or description edits, completion, favorite changes, and deletion enqueue the appropriate field or record operations.
- [x] Todo step creation, title edits, completion, position changes, and deletion synchronize with the parent todo.
- [x] Create-before-patch/delete ordering prevents patches or deletes from referencing a missing external todo or step identity.
- [x] Locally deleted todos hide immediately and remove their local steps; remote tombstones produce the same visible result.
- [x] Personal todo and step mutations remain in IndexedDB with no external identity or outbox operation.
- [x] Public todo and step service tests verify immediate visibility and offline behavior for creates, edits, reorders, and deletes.

## Make Household shopping offline-first

**Why:** The shopping workflow should remain immediately usable and should synchronize reliably across Household devices.

**What to build:** Move Household shopping item create, title, category, position, checked-state, and delete mutations onto the local-first sync foundation. Personal shopping remains local-only.

**Blocked by:** Create the local sync foundation; Restore cached Household context

**Implementation design:** [Make Household shopping offline-first design](./make-household-shopping-offline-first-implementation-design.md).

- [x] Shopping mutations update IndexedDB and return visible results before RPC completion.
- [x] Item creation, title edits, category changes, position reorders, checked-state changes, and clears enqueue the appropriate operations.
- [x] Category and numeric position remain supported as synchronized field values.
- [x] Local deletion hides a shopping item immediately, including after clearing checked items.
- [x] Personal shopping mutations remain in IndexedDB with no external identity or outbox operation.
- [x] Public shopping service tests verify immediate visibility and offline behavior for creates, edits, reorders, checked-state changes, and clears.

## Synchronize all Household contexts

**Why:** Switching Households and returning to stale devices should not require live reads to make cached data usable.

**What to build:** Synchronize every verified Household after startup, manual refresh or detectable reload, and later local mutations. Prioritize the active Household, then process inactive Household data in the background without timers or network-reconnect listeners.

**Blocked by:** Make Household todo items and steps offline-first; Make Household shopping offline-first

**Implementation design:** [Synchronize all Household contexts design](./synchronize-all-household-contexts-implementation-design.md).

- [x] Startup pushes unsent intent and performs delta pulls for verified Household memberships.
- [x] Manual refresh retries unsent operations and pulls remote changes for every Household.
- [x] The active Household is synchronized before inactive Household contexts.
- [x] Entity, Household, and account scope remain isolated when switching or stale membership data is present.
- [x] Sync triggers include startup, explicit refresh/reload, and later local mutation or retry triggers; no periodic timer or reconnect listener is added.
- [x] Separate cursors allow todo, todo step, and shopping sync to progress independently.
- [x] Startup and active-priority background synchronization tests pass.

## Show reliable unsynced state

**Why:** Users need clear feedback only when synchronization is genuinely pending or failing, without successful saves flashing warnings.

**What to build:** Add calm item-level unsynced feedback after RPC failure or confirmed offline state, with sync details inside item details and no field-level indicators in list views.

**Blocked by:** Make Household todo items and steps offline-first; Make Household shopping offline-first

**Implementation design:** [Show reliable unsynced state design](./show-reliable-unsynced-state-implementation-design.md).

- [x] Normal successful acknowledgments do not flash an unsynced indicator.
- [x] An item shows unsynced state after a failed RPC or while connectivity is confirmed offline.
- [x] Sync details appear in todo, todo step, and shopping item details rather than beside every field or in compact list rows.
- [x] Pending state clears when outbox work is acknowledged successfully.
- [x] Unsynced indicator tests cover RPC failure and offline state without timing assertions for fast successful sync.

## Complete stale-device reconciliation

**Why:** Old devices and expired cursors must recover confirmed server state without losing unsent local intent.

**What to build:** Detect stale cursors or expired tombstones, push pending creates and field edits first, pull a full Household snapshot, reconcile confirmed state, preserve unsent values, and remove external identities absent from the snapshot.

**Blocked by:** Create the local sync foundation; Make Household todo items and steps offline-first; Make Household shopping offline-first; Synchronize all Household contexts

**Implementation design:** [Complete stale-device reconciliation design](./complete-stale-device-reconciliation-implementation-design.md).

- [x] Stale-cursor handling pushes unsent intent before full snapshot reconciliation.
- [x] Pending creates and pending field values are retained during full snapshot reconciliation.
- [x] Confirmed local state is replaced by confirmed remote state for records still present remotely.
- [x] External identities absent from the full snapshot are removed or hidden locally.
- [x] Remote deletions represented by tombstones or snapshot absence remove local entities regardless of pending field edits.
- [x] Full snapshot fallback tests cover stale cursors, created records, pending fields, remote changes, deletions, and tombstone cleanup.

# Tickets: Local sync hardening

Follow-ups from the review of the completed local sync feature. These fix defects and remove dead paths in the shipped feature; they add no new product behaviour.

Recommended ordering: `Sync created-at` before or together with `Fix legacy import duplicates`, because dropping a legacy duplicate hands the surviving record's creation time to the server payload.

## Fix legacy import duplicates

**Severity:** High

**Why:** The pre-feature cache import and the first server pull can both write a record for one server identity, producing duplicate visible rows and making which local row an update or delete targets depend on store order. Legacy rows that were hard-deleted on the server before this feature can also survive forever because no tombstone exists for them.

**What to build:** Guard the legacy import so confirmed state always wins: skip the import entirely once a pull has completed for that stream, drop any legacy row whose key or external identity already exists, and force one full snapshot reconcile after an import that wrote rows so absent identities are removed.

**Blocked by:** None - can start immediately.

**Implementation design:** [Fix legacy import duplicates design](./fix-legacy-import-duplicates-implementation-design.md).

- [x] Importing after a completed pull imports nothing and keeps server state authoritative.
- [x] A legacy row whose external identity already exists locally is dropped; the remaining legacy rows still import.
- [x] An import that writes rows schedules exactly one full snapshot reconcile for that stream, and a failed snapshot is retried.
- [x] Legacy rows absent from that snapshot are removed with their outbox operations.
- [x] Import and reconcile isolation by account, Household, and entity type is preserved.

## Sync created-at

**Severity:** Medium

**Why:** Creation time is never sent to or returned from the server, so rows first seen through a pull receive the pull time. Todo ordering and archive dates then depend on which device pulled first, and an offline create that synchronizes later would be moved in the creator's own list if the server assigned the value.

**What to build:** Send `created_at` on todo and shopping item creates, store it clamped to server now, return it in create, delta, and snapshot payloads, and adopt it during reconciliation. Keep it immutable outside create.

**Blocked by:** None - can start immediately.

**Implementation design:** [Sync created-at design](./sync-created-at-implementation-design.md).

- [x] `sync_create_entity` accepts `created_at` for todos and shopping items, clamped to server now, and ignores invalid values.
- [x] Create, delta, and snapshot payloads include `created_at`; `sync_patch_entity` still rejects it.
- [x] The client sends the locally stored `createdAt` and maps the remote `created_at` back to `createdAt`.
- [x] Reconciliation applies remote `createdAt` while leaving pending local creates untouched.
- [x] Ordering between locally created and remotely created items follows the two creation instants.
- [x] Mixed client versions remain compatible in both directions.

## Sync on Household activation

**Severity:** Medium

**Why:** Selecting or joining a Household never triggers synchronization. Because Household reads are local-only now, a Household this device has not synchronized renders empty until the next mutation or reload.

**What to build:** Schedule a background, non-awaited sync for the Household that becomes active through context selection or membership activation, reusing the existing per-scope processing and failure handling.

**Blocked by:** None - can start immediately.

**Implementation design:** [Sync on Household activation design](./sync-on-household-activation-implementation-design.md).

- [x] Selecting a Household schedules processing for that Household and returns without awaiting it.
- [x] Creating or joining a Household schedules processing for the newly active Household only.
- [x] Unavailable selections and persistence failures schedule nothing.
- [x] Offline activation failure is swallowed and retried by a later trigger.
- [x] No new timers, listeners, or trigger types are introduced.

## Make tombstone pruning safe

**Severity:** Medium

**Why:** Tombstone cleanup exists but is unsafe to enable: it takes none of the advisory locks used by the sync RPCs, it cascades step tombstones without invalidating the step stream, and it invalidates every Household instead of the affected ones.

**What to build:** Make pruning lock-safe and Household-scoped, invalidate the step stream when todo tombstones cascade, and document the opt-in scheduling path without adding a cron job to the schema.

**Blocked by:** None - can start immediately.

**Implementation design:** [Make tombstone pruning safe design](./make-tombstone-pruning-safe-implementation-design.md).

- [x] Pruning takes the same advisory lock as the sync RPCs for each affected Household.
- [x] Pruning todos invalidates both the `todo` and `todo_step` streams for affected Households.
- [x] Unaffected Households keep their `minimum_valid_revision`.
- [x] High-water revisions and revision numbering never change.
- [x] Pruning is idempotent and remains restricted to `service_role`.
- [x] A stale cursor receives `cursor_expired` after pruning and a current cursor still receives `ok`.
- [x] An operator page documents retention and the opt-in schedule.

## Remove the obsolete cached read path

**Severity:** Medium

**Why:** Household reads no longer attempt a live request, but the read-result types still advertise `live` and `cached`, and three pages still carry cached banners and freshness state that can never render. The dead union variants invite a future reader to build against a fallback that no longer exists.

**What to build:** Reduce todo, todo step, and shopping read results to `personal` and `local`, and delete the cached banner markup, signals, styles, and their tests from the todo list, todo detail, and to-buy pages.

**Blocked by:** None - can start immediately.

**Implementation design:** Not required - mechanical removal of unreachable branches.

- [x] Read-result unions expose only `personal` and `local`.
- [x] No page reads or sets a cached timestamp, and no offline-cached banner remains.
- [x] `CONTEXT.md` no longer documents the cached Household read.
- [x] All page and service tests pass without cached-path coverage.

## Fix spec type errors and add a typecheck gate

**Severity:** Medium

**Why:** The test suite passes but `tsc -p tsconfig.spec.json --noEmit` reports seven errors in the sync engine and todo service specs. Nothing in the repository runs that check, so the errors are invisible until a developer opens the files.

**What to build:** Fix the reported spec type errors (widened mock union literals, untyped deferred resolvers, and `objectContaining` against an error subclass) and add a `typecheck` script so the check is repeatable.

**Blocked by:** None - can start immediately.

**Implementation design:** Not required - localized typing corrections.

- [x] `tsc -p tsconfig.spec.json --noEmit` reports no errors.
- [x] `npm run typecheck` exists and exits successfully.
- [x] No production code changes and no test assertions weakened.

## Prune create operations

**Severity:** Low

**Why:** Idempotency keys in `sync_create_operations` are never removed, so the table grows with every create for the life of the Household.

**What to build:** Add a `service_role`-only retention function beside the tombstone prune and document it in the same operator page.

**Blocked by:** Make tombstone pruning safe

**Implementation design:** Not required - mirrors an existing maintenance function.

- [x] Expired create operations can be removed by server maintenance.
- [x] The function matches the tombstone prune's validation and permission style.
- [x] The operator page documents both maintenance calls.

# Tickets: To-buy feedback

Follow-ups from `docs/features/feedback.md` for the to-buy page. Only the removal gesture has non-obvious design; the add-button sizing, the Online category subtitle, and the Health category are copy and CSS changes tracked in the same feedback file.

## Remove shopping items by swipe with undo

**Why:** A single shopping item cannot be removed from the list at all — only the bulk clear gesture exists — and phone users expect a swipe on the row.

**What to build:** Swiping a shopping row left hides it immediately and offers a short undo window before the removal is applied to IndexedDB and synchronization; the same removal is reachable from a per-row control for keyboard and assistive-technology users on every device.

**Blocked by:** None - can start immediately.

**Implementation design:** [Remove shopping items by swipe with undo design](./to-buy-swipe-remove-undo-implementation-design.md).

- [ ] Swiping a row left past the commit distance hides it and shows an undo affordance; nothing is persisted while the window is open.
- [ ] Undo restores the item to its category, position, and checked state without any service call.
- [ ] An elapsed or superseded window applies exactly one removal through the existing delete path.
- [ ] A reorder or a checked-item clear during the window applies the pending removal first and still succeeds.
- [ ] The per-row Remove control is present and operable on every device, and never adds visible clutter to the phone row.
- [ ] Vertical scrolling, rightward drags, and touches starting on the reorder handle or checkbox remove nothing.
- [ ] A failed removal leaves the item visible and reports the existing error message.
- [ ] A context change discards the pending removal instead of applying it to another scope.