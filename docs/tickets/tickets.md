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

- [ ] Stale-cursor handling pushes unsent intent before full snapshot reconciliation.
- [ ] Pending creates and pending field values are retained during full snapshot reconciliation.
- [ ] Confirmed local state is replaced by confirmed remote state for records still present remotely.
- [ ] External identities absent from the full snapshot are removed or hidden locally.
- [ ] Remote deletions represented by tombstones or snapshot absence remove local entities regardless of pending field edits.
- [ ] Full snapshot fallback tests cover stale cursors, created records, pending fields, remote changes, deletions, and tombstone cleanup.