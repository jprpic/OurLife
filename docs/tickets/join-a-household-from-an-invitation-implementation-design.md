# Join a Household from an Invitation: Implementation Design

## Context

The current create flow already emits `/join?token=…`; the app has no `/join` route, and household slots and invitation rows are not directly writable by clients. Add a dedicated join view and authenticated database functions. The ticket's blocker, Create a Household, is complete.

## Module interface

Add a feature-local `HouseholdJoiningService` and standalone `JoinHouseholdComponent`, mounted at `/join`. The service exposes `beginFromLink(token)`, `continueWithGoogle()`, `resumeAfterOAuth()`, and `claimSlot(slotKey)`. Results are discriminated: `sign-in-required`, `authentication-started`, `ready { household, unclaimedSlots }`, `joined { household, alreadyMember }`, or `failed { reason, recoverable }`—never ambiguous null/boolean states.

The component presents loading, Google sign-in, available slot choices, success, and actionable error/retry states. Reuse `AuthService` and `HouseholdContextService.registerAndActivateMembership`; add no generic port.

## Outcomes

| Situation | Result |
|---|---|
| Link opened signed out | Save its continuation; show the join view and Google sign-in action, but no Household or slot choices. |
| Google OAuth starts or returns | Redirect to `/join?resume=1`; resume the saved invitation after auth initialization and resolve it. |
| Active invitation, slots remain | Return Household identity and only unclaimed named slots. |
| Account already belongs to that Household | Do not offer another slot; activate its existing membership and report joined/already-member. |
| Link missing, malformed, revoked, or unknown | Report an invalid/stale invitation; do not expose Household details. |
| All slots claimed | Report that the invitation has no available slots. |
| Chosen slot was claimed by a concurrent join | Return slot-unavailable, refresh the choices, and let the recipient choose again; do not treat the shared link as single-use. |
| Claim succeeds | Atomically claim one slot, register and activate that membership, and open the Household. |
| Network/database or activation failure | Show a recoverable error. A committed claim is not described as failed; retain continuation so activation can retry without a second claim. |

## Main path

1. Capture `/join?token=…`, validate it, store the token in session-scoped continuation, and remove it from the visible URL.
2. If signed out, show the Google action; OAuth returns to `/join?resume=1`.
3. Once authenticated, hash the token with the same SHA-256 convention as Household creation and call an authenticated resolve function.
4. Render only the returned unclaimed slots.
5. On selection, call one authenticated claim function. On success, activate the function-confirmed membership and clear continuation only after activation.
6. If the selected slot is no longer available, refresh the choices. Claim always revalidates the token and slot, so stale UI cannot bypass current database state.

## Side-effect order and invariants

- The raw high-entropy token is only transient client continuation data; send and store only its digest server-side, and never log it.
- Do not query or reveal Household or slot data before Google authentication.
- The resolve and claim functions are granted only to `authenticated`, use a pinned `search_path`, and return explicit result statuses.
- The claim transaction derives account identity from `auth.uid()`, serializes claims for that Household, rechecks the active token and unclaimed slot, and relies on the existing per-Household unique-account constraint as a final guard.
- One account cannot claim two slots in one Household. A link remains usable for remaining slots; a claim consumes only one slot. Failed claims have no partial writes.
- If a claim commits but activation fails, retry resolves the now-existing membership and completes activation without claiming again.

## Internal seams

`HouseholdJoiningService` owns continuation validation and persistence, OAuth continuation, token digest, function-result interpretation, and activation. Two SQL functions own authenticated invitation resolution and atomic claiming. The component owns presentation and retry. Add the `/join` route ahead of the wildcard redirect and retain the creation URL contract.

## Test seam and matrix

Use Vitest/Angular TestBed through the joining-service interface and pgTAP for SQL functions; add focused route/component coverage. Test:

- Signed-out authentication-before-choice and OAuth resumption.
- Malformed, stale, and revoked tokens.
- Only unclaimed names are returned.
- Already-member behavior and a full invitation.
- Competing claims for one slot, repeated claims, and one-slot-per-account enforcement.
- Claim success and activation retry.
- Visible connection errors and unauthorized function execution.
- SQL proof of atomic claim behavior, no partial writes, and preservation of existing RLS/schema invariants.

## Open decisions

None. The design assumes sign-in is user-triggered from the join view rather than an automatic redirect, an active invitation is multi-use until no slots remain, and a recipient already in the Household is sent to that Household without claiming another slot.
