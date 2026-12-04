# Create a Household: Implementation Design

## Context

Add an explicit create flow to the existing Personal/Household context sheet. The creator names the Household and 2–10 fixed slots, claims one named slot, signs in with Google only if signed out, and receives a shareable invitation. Personal remains active and untouched until creation succeeds.

The existing Supabase schema stores invitation digests and prevents direct client inserts into households, slots, or invitation records. Setup therefore needs a transactional database function and a small additive migration.

## Module interface

A feature-local `HouseholdCreationService` coordinates create submission and OAuth continuation; a standalone `CreateHouseholdComponent` presents the form and invitation result inside the existing context sheet. Its workflow surface is `start(draft)` and `resumeAfterOAuth()`. The draft contains the Household name, 2–10 slot display names, and the creator’s selected slot. Results are discriminated: `authentication-started`, `created { householdId, name, invitationUrl }`, or `failed { phase, recoverable }`; form validation is explicit and happens before side effects.

`start` persists an operation ID and the pending draft in session storage before starting Google OAuth when signed out. On return, `resumeAfterOAuth` runs only after auth initialization confirms a signed-in user. Signed-in creators skip OAuth. The Supabase RPC accepts the validated draft, operation ID, and invitation-token digest; it returns the committed Household identity. The context module adds a focused operation to register and activate that RPC-confirmed membership, preserving its persist-before-activation rule.

## Outcomes

| Situation | Result |
|---|---|
| Flow opened, cancelled, or invalid draft | Remain Personal; no sign-in or database effects. |
| Signed out and valid draft submitted | Save continuation, start Google OAuth, and retain recoverable state if sign-in cannot start or is cancelled. |
| OAuth returns successfully | Resume the saved draft and execute setup without asking the creator to re-enter it. |
| Setup RPC succeeds | One transaction creates the Household, all named slots, the creator’s claim, and the active invitation digest; then activate the new Household and show its invitation URL. |
| Validation/database failure | Transaction rolls back; show an actionable error and preserve the draft for correction/retry. |
| Response is lost after commit | Retry the same operation ID and payload; return the original Household rather than creating a duplicate. |
| Database commit succeeds but activation/persistence fails | Report that setup succeeded but activation needs retry; retain the invitation and operation state, and never submit as a new create. |

## Main path

1. Open create from the context sheet; Personal remains active.
2. Collect a nonblank Household name, 2–10 nonblank slot names, and the creator’s chosen slot.
3. Create and persist a continuation ID and high-entropy invitation token before any redirect; keep the raw token only in session storage, and send only its digest to Supabase.
4. If signed out, start Google OAuth with a return to the app; after auth initialization, restore and resume the saved operation. If signed in, continue directly.
5. Call one authenticated, transactional RPC. It validates the 2–10 slot range and creator slot, creates all records, and deduplicates retries by `(user_id, operation_id)` while rejecting changed payloads for a reused ID.
6. Register/activate the returned membership through the Household Context module. Show a link using the original token (for example, `/join?token=…`), with copy/share actions; keep it available until the creator acknowledges it, then clear the pending continuation.

## Side-effect order and invariants

- Validate before OAuth or persistence. Persist continuation before redirect; do not create anything in the database until an authenticated user resumes.
- The RPC is the sole writer for setup and is atomic: no partial Household/slot/claim/invitation state. Its execution is authenticated, narrowly granted, and uses the existing RLS/schema model; clients get no direct DML grants for setup tables.
- Use one operation ID and one token across retries. The database stores only the token digest; the raw bearer token is not logged or persisted server-side, and the same link remains active after setup.
- A Household has 2–10 immutable named slots and exactly one creator claim at setup. Do not mutate Personal records or switch context before commit. Activation failure is not misreported as a failed/rolled-back creation.
- Preserve the continuation through OAuth and transient setup errors; clear it only after successful activation and invitation handoff. Do not treat OAuth cancellation or an RPC transport error as a successful create.

## Internal seams

Keep orchestration in `HouseholdCreationService`, with private phases for form validation, continuation save/restore, invitation-token creation/digest, OAuth start, RPC invocation, retry interpretation, and context activation. The SQL migration owns the transactional RPC and its idempotency record/constraints. The context service owns updating membership and persisted active selection. The presentation component owns only form state, loading/error messages, and the invitation handoff.

Reuse the existing `AuthService` Supabase client and Google sign-in; allow a return target for the create continuation while preserving the current Account-page default. Do not add a generic auth/database port for this single implementation.

## Test seam and matrix

Test the public creation workflow in Angular TestBed with the existing AuthService and Household Context seams stubbed, plus focused pgTAP coverage for the new RPC. Verify:

- 2–10 slot validation, blank names, and creator-slot choice.
- No effects on cancel or invalid form.
- Signed-out OAuth continuation and successful resume; signed-in creation without OAuth.
- RPC inputs, atomic rollback, and only the token digest sent/stored.
- Stable invitation token/link and same-operation retry deduplication; changed-payload reuse is rejected.
- Household activation and recoverable activation failure.
- Visible authentication/setup errors.
- SQL assertions for one creator claim, all slots created, an active invitation, and no partial rows after invalid input.

## Open decisions

None. The slot range is 2–10. `/join?token=…` is the contract for the following invitation-join ticket, which will implement resolution and claiming.
