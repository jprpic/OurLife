# Manage Household Membership and Invitations: Implementation Design

## Context

Extend the existing context sheet so any claimed member can rename a Household, inspect fixed slots' claimed or unclaimed status, rotate its invitation, or leave. Slot display names remain immutable, member permissions remain equal, and household records are never deleted by these actions.

The existing state seam is `HouseholdContextService`; invitation setup and joining establish the active-token contract. Add management behavior locally rather than expanding the app shell or changing list data sources.

## Module interface

Add a feature-local `HouseholdManagementService` with:

- `loadSlots(householdId)`: returns `loaded { slots }`, where each slot contains its immutable display name and a discriminated `claimed` or `unclaimed` status, or `failed`.
- `renameHousehold(householdId, name)`: returns `renamed { name }` or `failed`.
- `rotateInvitation(householdId)`: returns `rotated { invitationUrl }` or `failed`.
- `leaveHousehold(householdId)`: returns `left` or `failed`.

Failures are explicit: invalid name, needs connection, unavailable membership, or local continuation-storage failure as applicable. Never treat missing rows, failed writes, or an uncertain result as success. Do not expose member user IDs to the presentation layer.

The service uses the existing `AuthService` client and `HouseholdContextService`. The context service gains narrow local reconciliation methods to update a membership name or remove a membership after its database mutation is confirmed.

## Outcomes

| Situation | Result |
|---|---|
| Member opens Household management | Show fixed slot names and claimed or unclaimed status. Slot names cannot be edited. |
| Valid rename succeeds | Persist the trimmed name, then update the sheet and active-context label and show success. |
| Rename input is blank | Reject before writing and keep the editor open with validation feedback. |
| Slot load or mutation cannot reach Supabase | Keep prior state, show a needs-connection error, and offer retry. |
| Any claimed member rotates the invitation | Return a replacement link; the old token stops resolving in the same transaction. |
| A non-final member leaves | Clear their account from their immutable slot; the slot becomes available through the current invitation. Other Household data and memberships remain. |
| The last member leaves | Clear their slot and revoke the active invitation atomically. Retain the Household and its data, with no claimed members and no active invitation. |
| Active Household membership is removed | Immediately switch local context to Personal and remove that membership from the local list. |
| Caller is no longer a member | Report unavailable and do not claim a successful mutation. |
| A leave response is uncertain | Refresh memberships; if membership is absent, reconcile to Personal and report the completed leave. If refresh also fails, show needs-connection and allow retry. |

## Main path

1. The context sheet offers a management action for each available Household. Opening it loads that Household's slot status through the authenticated client.
2. The management presentation component validates rename input and delegates the operation.
3. Rename updates the Household row under the existing member RLS policy. Only after a confirmed returned row does the service update local membership and active-context labels.
4. Rotation generates a high-entropy token in the browser, retains it and its digest in session-scoped continuation state, and sends only the digest to the rotation function. Display the replacement URL only after a confirmed result. A retry reuses the same digest.
5. Leave invokes one atomic database function. After confirmed success, remove local membership state and switch to Personal if this Household was active. If the response is uncertain, refresh membership before deciding whether the operation completed.
6. On any failure, preserve the current view and user input, show an actionable error, and never display success-shaped state.

## Side-effect order and invariants

- Slot key, Household ID, and slot display name remain immutable. The sheet displays only whether a slot is claimed, not the claiming account's identifier.
- Rename trims and rejects blank names before writing. Database membership authorization remains authoritative; update local signals only after confirmed persistence.
- Invitation rotation is one authenticated security-definer transaction with a pinned `search_path`: derive the caller from `auth.uid()`, verify membership, take the same per-Household advisory lock used by `claim_household_slot`, revoke the existing active token, and insert the replacement digest. This serializes rotation with joins. A retry with the same digest leaves that same replacement active.
- Leave is one authenticated security-definer transaction with a pinned `search_path`: derive the caller from `auth.uid()`, take the same per-Household advisory lock used by `claim_household_slot`, and clear only the caller's slot. If no claimed members remain, revoke the active invitation in the same transaction. This serializes leave with joins and rotation. Do not delete the Household or its list data.
- Existing member-based RLS immediately denies former-member reads and writes once the leave transaction commits. The client must not optimistically remove membership before that commit.
- On a confirmed leave, use Personal in memory even if local storage cannot clear the stale selected Household ID; membership validation prevents that stale ID from restoring access.
- The raw invitation token never goes to Supabase or logs. If local continuation storage fails, do not rotate or claim that a replacement link was created.

## Internal seams

`HouseholdManagementService` owns slot-status mapping, name validation, token creation/digest and retry state, Supabase result interpretation, and local context reconciliation. Keep `HouseholdContextService` responsible for membership and active-context state; add only the narrow rename/removal reconciliation methods.

Use the existing member-authorized `households` update and `household_members` select policies for rename and slot status. Add two SQL functions, `rotate_household_invitation` and `leave_household`, for their atomic operations. A standalone `HouseholdManagementComponent` owns loading, editing, confirmation, copy-link feedback, and accessible errors, and is hosted inside the existing context sheet. Do not add a generic port, DI registration, or list-data behavior.

## Test seam and matrix

Test orchestration through `HouseholdManagementService` with Angular TestBed, local reconciliation through the public `HouseholdContextService` interface, database behavior with pgTAP, and the management component through focused sheet integration.

Cover:

- Slot status includes all fixed display names and exposes no user IDs; names remain immutable.
- Blank rename performs no write; successful rename updates the active label; connection and authorization failures remain visible without optimistic state.
- Rotation returns a usable replacement URL, immediately invalidates the former token, and safely retries with the same digest.
- Any member can rotate; concurrent rotations leave only one active token.
- Non-final leave releases exactly the caller's slot, keeps the active invitation and Household data, and preserves other memberships.
- Final-member leave clears the slot, revokes the active invitation, and retains the Household and list data.
- Former-member reads and writes fail immediately after leave; unrelated accounts cannot invoke management successfully.
- Active leave falls back to Personal. An uncertain leave response reconciles by refreshing memberships; failures do not show success.
- Sheet actions remain available for each membership, slot status and errors are accessible, and rename/rotation/leave confirmation states are explicit.

## Open decisions

None. The final-member behavior is resolved: leave is allowed, Household data remains, and the active invitation is revoked.
