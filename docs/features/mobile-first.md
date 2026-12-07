## Problem Statement

Household todo and shopping reads and writes currently depend on Supabase. This can show empty or Personal data before the saved Household is restored, and it prevents mutations from remaining immediately usable while offline.

Users need Household data to be fast and useful without internet access. Personal lists should remain local-only, while todo items, todo steps, and shopping items shared with a Household need background synchronization through Supabase.

## Solution

IndexedDB becomes the immediate source of truth for local reads and mutations. Supabase becomes the external synchronization system for Household data.

A shared entity has a local UUID identity and an external UUID assigned after create succeeds. Local mutations update immediately, record the latest value for each changed field, and enqueue ordered outbox operations. A central sync engine sends one operation at a time and reconciles field-level acknowledgments and remote changes. Normal sync is delta-based; stale devices push pending intent and use a full snapshot fallback.

The app restores the saved Household and its local snapshot before membership verification. It synchronizes every Household, prioritizing the active Household, after startup, manual refresh, and local mutations.

## User Stories

1. As a household member, I want the last selected Household shown immediately, so that I do not briefly see Personal data or an empty Household.
2. As a household member, I want a cached Household snapshot while membership verification runs, so that opening the app feels instant.
3. As a household member, I want stale saved Household selection replaced by Personal context after verification, so that unavailable Household data is not shown indefinitely.
4. As a household member, I want todo and shopping mutations visible immediately, so that network latency does not interrupt my workflow.
5. As a household member, I want mutations usable offline, so that I can continue planning without connectivity.
6. As a household member, I want unsent mutations retried after app startup or manual refresh, so that they can reach Supabase later.
7. As a household member, I want only the latest local value retained for repeated edits to one field, so that intermediate values do not generate unnecessary sync work.
8. As a household member, I want locally edited fields visible before server acknowledgment, so that my changes feel immediate.
9. As a household member, I want partner edits to different fields preserved, so that a title edit does not erase a description edit.
10. As a household member, I want fields edited concurrently to use predictable last-write-wins behavior, so that one field value is eventually authoritative.
11. As a household member, I want concurrent edits to the same field to need no special merge UI, so that edge-case conflict behavior remains acceptable.
12. As a household member, I want remote deletion to hide an item immediately, so that deletion is record-level and not masked by pending fields.
13. As a household member, I want local deletion to hide an item immediately, even before sync succeeds.
14. As a household member, I want deleting an unsent create to send no Supabase operation, so that an item never existing remotely stays out of Supabase.
15. As a household member, I want a create already submitted to remain safe if I delete it before acknowledgment, so that uncertain network cancellation does not leave an unwanted external item.
16. As a household member, I want creates sent before later edits or deletes for that entity, so that patches never reference a missing external ID.
17. As a household member, I want todo steps synchronized with their parent todo, so that step and parent identity remain consistent.
18. As a household member, I want personal todo and shopping data to remain local-only, so that private data is not uploaded.
19. As a household member, I want every Household synchronized in the background, with the active Household first, so that switching context is immediate.
20. As a household member, I want startup and manual refresh to pull remote changes, so that data updates without always-on timers.
21. As a household member, I want successful sync to remain visually calm, so that ordinary fast saves do not flash a warning.
22. As a household member, I want an item-level unsynced indicator after an RPC failure or when I am known to be offline, so that real pending state is clear without clutter.
23. As a household member, I want sync details in item details rather than beside every field, so that the main list remains compact.
24. As a household member, I want remote tombstones to remove deleted items during delta sync, so that old device cursors can observe deletion.
25. As a household member, I want tombstones pruned by server cleanup, so that frequently deleted shopping items do not accumulate permanently.
26. As a stale-device user, I want pending local intent pushed before a full snapshot reconciliation, so that unsent creates and field edits are not lost.
27. As a stale-device user, I want confirmed server state to replace stale confirmed state, so that deleted or changed remote records become current.
28. As a developer, I want one central sync engine with thin entity adapters, so that todo, step, and shopping synchronization do not duplicate logic.
29. As a developer, I want each field operation processed independently and acknowledged independently, so that one successful field is not held behind another field.
30. As a developer, I want the outbox processed one operation at a time, so that failure and retry behavior remain easy to reason about.
31. As a developer, I want separate cursors for each Household and entity type, so that partial todo, step, or shopping sync does not block unrelated data.
32. As a developer, I want server revisions rather than device timestamps for delta ordering, so that device clocks do not determine ordering.
33. As a developer, I want acknowledged outbox operations removed immediately, so that completed sync work is not retained as a permanent journal.
34. As a developer, I want dedicated Supabase RPCs for create, field patch, and delete operations, so that UI-facing services do not own the sync protocol.
35. As a developer, I want reconciliation tested independently of presentation components, so that merge, delete, cursor, and acknowledgment behavior have one focused seam.

## Implementation Decisions

- IndexedDB is the immediate source of truth for Personal and Household todo items, todo steps, and shopping items. Supabase is the external synchronization system for Household data.
- Personal todo and shopping data remains local-only. It has no external ID, outbox operation, or shared sync snapshot.
- Shared entities use a UUID for local identity and receive a UUID external identity after create acknowledgment.
- Shared entities contain a small sync snapshot: external identity, server revision, pending field names, and sync status. Entity values remain on the entity record rather than being duplicated in the snapshot.
- Recompute pending field names from the outbox and persist them on the entity snapshot for fast UI and reconciliation access.
- Use one deep sync engine for outbox delivery, retries, pull cursors, reconciliation, tombstones, and sync status. Todo, todo step, and shopping services remain thin mutation adapters.
- Store only the latest local value for each pending field. A second edit replaces the pending value instead of enqueueing the intermediate value.
- Local mutations commit to IndexedDB first and return immediately. Supabase delivery runs independently afterward.
- The outbox contains one operation at a time per entity and field. Operations are ordered per entity: create before patches and delete.
- The sync engine schedules entities independently within each Household. Failure on one entity does not block unrelated entities.
- Field patches contain only the requested field. Successful RPCs acknowledge that field independently and remove only that field from pending state.
- Remote reconciliation applies remote fields only where the matching local field is not pending. Pending local fields remain locally visible until acknowledged or replaced by a newer local edit.
- Concurrent edits to the same field use general last-write-wins behavior. No smart conflict UI or field merge is required.
- Remote deletion is record-level. A remote tombstone removes or hides the local entity even if that entity has pending local field edits.
- Locally deleting an unsent create cancels it with no network operation. If create was already submitted, complete the create lifecycle and issue delete only after external identity is known.
- Supabase entity tables use tombstones with deleted-at state and server revisions. Normal delta pulls include tombstones. Server cleanup may purge tombstones after a configured retention period.
- Delta pull cursors are separate per Household and entity type. The cursor advances only after the corresponding changes are reconciled.
- Server revision sequences, not device wall-clock timestamps, determine pull ordering.
- Startup and manual refresh synchronize every membership. The active Household has priority; inactive Household data synchronizes in the background.
- Restore the saved Household synchronously from local context storage and load its IndexedDB snapshot before membership verification. A failed verification may mark that context unverified; a successful verification supersedes stale cached context.
- If the saved Household is no longer in membership results, switch to Personal context and clear stale selection state.
- Sync triggers are app startup, manual refresh or an explicitly detectable page reload, and a later local mutation or retry trigger. Do not add periodic timers or network-reconnect listeners.
- Show the item-level unsynced indicator only after RPC failure or confirmed offline state. Normal fast successful acknowledgments do not flash the indicator.
- Stale cursor or expired tombstone handling pushes unsent intent, pulls a full Household snapshot, preserves unsent creates and pending field values, replaces confirmed remote-backed state, and removes external identities absent from the snapshot.
- Supabase changes use dedicated RPC functions for create, field patch, and delete. RPC contracts accept Household scope and the requested field values.
- The migration adds only the server state needed for external IDs, revisions, tombstones, and delta pull. No permanent audit log or user-visible sync history is part of this phase.
- Acknowledged outbox operations are removed immediately. No permanent local sync journal is retained.

## Testing Decisions

- Test through public data-service contracts and the central sync-engine seam. Avoid assertions against private queue layout, IndexedDB key shape, or component signal internals.
- Test immediate local mutation behavior in todo, todo step, and shopping services. Verify IndexedDB commit and UI visibility occur before RPC completion.
- Test create-before-patch/delete ordering, latest-value replacement per field, independent field acknowledgment, outbox retry, and no-op cancellation for an unsent create.
- Test field reconciliation by combining a pending local title with a remote description. The result must retain the local title and apply the remote description.
- Test remote tombstone precedence by removing a local entity even when it has pending field edits.
- Test create uncertainty by covering an already-submitted create followed by delete after external identity acknowledgment.
- Test startup Household restoration before membership verification, stale context removal, and active-Household priority during background synchronization.
- Test separate cursors for each Household and entity type, cursor advancement only after reconciliation, and stale snapshot fallback.
- Test personal data for no external identity or outbox entry and no Supabase mutation.
- Test the item-level unsynced indicator for RPC failure and known offline state without asserting on fast successful sync timing.
- Extend existing Vitest service coverage and Supabase SQL integration tests for RPC, RLS, membership, and migration behavior.
- The preferred test seam is the central sync engine with isolated IndexedDB and a fake RPC adapter. Existing todo, step, shopping, and Household component seams verify externally visible behavior.

## Out of Scope

- CRDTs, operational transforms, or conflict resolution UI.
- A permanent audit log or user-visible sync history.
- Periodic timers or network-reconnect listeners.
- Debounced unsynced indicators.
- Field-level indicators in list views.
- Mirrored field-revision tables or per-field revision columns.
- Permanent tombstone retention.
- Realtime Supabase subscriptions.
- Manual merge or conflict resolution.
- Automatically synchronizing Personal data through Supabase.

## Further Notes

- The implementation should preserve equal Household member permissions and current Household RLS boundaries.
- UUID local identities prevent offline phone and PC records from colliding. Numeric positions remain the ordering mechanism for records and steps.
- The existing 7-day cached Household read behavior is not a sync cursor. It is only an offline read fallback for network failures.
- The stale snapshot threshold and tombstone retention period remain configurable server and sync settings; no fixed 30-day policy is required in this phase.
- The sync architecture should stay deep: presentation-facing services own feature behavior, the central sync engine owns synchronization mechanics, and thin RPC adapters own Supabase protocol details.
