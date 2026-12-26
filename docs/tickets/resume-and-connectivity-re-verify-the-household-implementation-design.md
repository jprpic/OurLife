# Implementation Design: Resume and connectivity re-verify the Household

Source ticket: [Resume and connectivity re-verify the Household](./readiness-refresh-and-updates.md#3-resume-and-connectivity-re-verify-the-household)

## Context

The app has no realtime channel, so `HouseholdContextService` refreshes on `visibilitychange` (visible), `online`, and the manual menu action. Those triggers currently call `refreshData()`, which only synchronizes data for known Households (or the saved Household while `selectionStatus === 'unverified'`) and never re-verifies membership. As a result:

- an offline startup stays in saved-data-only mode after connectivity returns until the app restarts;
- a membership removed while the app is backgrounded is not noticed until the context sheet or restart;
- renamed Households and newly joined Households stay stale;
- concurrent triggers run overlapping sync passes with no in-flight dedupe;
- a hung verification or sync leaves the caller pending indefinitely.

`refreshMemberships()` already owns the membership verification rules and is used by the startup effect, the context sheet, and post-create/join/leave flows. It sets `loading`/`error`, preserves the unverified saved Household on a network error (with the existing message), falls back to Personal on a successful check that lacks the saved Household, updates the saved selection with the verified name, and starts a background sync of every verified Household. It does not bump `refreshVersion`, because context-sheet verification is not a refresh pass.

## Module interface

### 1. Single refresh orchestration on `HouseholdContextService` (`src/app/services/household-context.service.ts`)

`refreshData()` becomes the one refresh contract for every passive and manual trigger (resume, connectivity, menu Refresh data):

- **Re-verifies membership first**, using the same verification core and offline rules as `refreshMemberships()`.
- **Then synchronizes Households**:
  - verified membership list present: synchronize every verified Household, active first, bumping `refreshVersion` when the active Household's sync settles (existing ticket-1 contract);
  - network verification failure with a saved Household for this account: keep/set that Household as `unverified` with the existing message, synchronize it locally, then bump `refreshVersion` for it (existing unverified branch);
  - superseded, signed-out, or non-network verification failure: no sync and no generation bump.
- **Overlapping triggers share one pass**: `refreshData()` stores the bounded in-flight promise and returns it to every caller until it settles.
- **Bounded wait**: the returned promise races the pass against `HOUSEHOLD_REFRESH_TIMEOUT_MS` (10 s). A hung verification or sync cannot block the menu row, resume listener, or tests forever. When the timeout wins, the caller resolves, `loading` is cleared, and the in-flight slot is released so a later trigger starts a fresh pass; the earlier pass is left to settle harmlessly if the network eventually answers.
- **Failures are contained**: the pass catches thrown query errors (treating them like returned errors so the offline rules still apply), sync failures are contained per Household by `synchronizeHousehold`, and `refreshData()` never rejects.

`refreshMemberships()` keeps its explicit contract for surfaces that own the membership-list UI and write flows that must re-check membership (startup effect, context sheet open/Retry, post-leave retry). It delegates to the same private `verifyMemberships()` core instead of duplicating the query/error/selection logic, and continues to start the background sync without bumping `refreshVersion`.

The two public methods have a clear split:

| Method | Purpose | Sync | `refreshVersion` |
| --- | --- | --- | --- |
| `refreshData()` | Refresh pass for resume, online, manual triggers | Await verification, then await all Household syncs (bounded) | Bumped at active-Household settle |
| `refreshMemberships()` | Explicit membership-list verification for the context sheet, startup, post-leave checks | Starts background sync of verified Households (not awaited) | Never bumped |

### 2. Private verification core

`verifyMemberships()` returns a discriminated result:

```text
{ kind: 'verified', accountId, memberships }
{ kind: 'unverified', accountId, householdId }   # network error + saved selection
{ kind: 'superseded' }                           # newer verification/auth change won
{ kind: 'signed-out' }                           # auth not initialized / user changed / signed out
{ kind: 'failed' }                               # non-network error
```

It preserves the existing revision/auth guards, `loading`/`error` handling, saved-selection resolution, rename persistence, removal fallback to Personal, and the exact offline message `Could not verify Household membership. Showing saved data only.`

### 3. Triggers and callers unchanged

- `visibilitychange` (visible) and `online` continue to call `void this.refreshData()`.
- The account menu continues to await `context.refreshData()` before reloading (ticket 4 will split Refresh and Reload).
- `refreshMemberships()` callers (startup effect, context switcher, `HouseholdManagementService.leaveHousehold` retries) keep their current contract.

## Outcomes

| Situation | Result |
| --- | --- |
| `online` after a failed startup verification, Household still present | Verification succeeds: `selectionStatus` becomes `verified`, error clears, memberships populate, saved selection is kept/updated, Household sync runs, active surface refreshes. |
| `online` after a failed startup verification, Household gone | Verification succeeds without it: clears saved selection, falls back to Personal exactly as today, remaining memberships sync. |
| Resume after removal from the active Household | Verification succeeds without it: falls back to Personal, saved keys cleared, remaining verified Households sync. |
| Resume after a Household rename | Verification updates memberships, active context name, and saved selection; sync runs for the renamed Household. |
| Resume after joining a new Household | New Household appears in `memberships()` and is synced along with the others. |
| Network failure during re-verification | Saved Household stays active as `unverified`, existing message shown, that Household syncs locally, `refreshVersion` increments. |
| Non-network verification failure | Existing fallback to Personal with `Could not load Household memberships.` |
| Simultaneous visibility, online, and manual triggers | One verification query and one sync pass; all callers await the same bounded promise. |
| Hung verification or hung sync | `refreshData()` resolves after the timeout; failure is contained; a later trigger can start a new pass. |
| Query throws instead of returning an error | Treated as an error; offline rules still apply; `refreshData()` still resolves. |
| Startup verification / `refreshMemberships()` | No `refreshVersion` bump; existing background sync behaviour preserved. |
| Signed out or uninitialized | `refreshData()` resolves without queries or sync. |

## Side-effect order and invariants

- Verification always completes (or is superseded) before any sync starts in a refresh pass.
- `resolveVerifiedSelection` runs as part of successful verification, so a removed saved Household is already Personal before syncs start; removed Households are never synced.
- `refreshVersion` still increments only at active-Household settle (or unverified saved-Household settle) and only when the active context still matches that Household id.
- `refreshMemberships()` never bumps `refreshVersion`; startup and context-sheet verification keep ticket 1's contract.
- Overlapping `refreshData()` calls share one promise; `refreshInFlight` is cleared when that bounded promise settles, including on timeout.
- A timeout resolves the caller and clears `loading` but does not reject or throw; the underlying pass may still settle later, guarded by the existing verification revision checks.

## Internal seams

- `HouseholdContextService.refreshData()` / `refreshMemberships()` public methods; no new public signals or constructor dependencies.
- `HOUSEHOLD_REFRESH_TIMEOUT_MS` exported so tests can advance fake timers deterministically.
- Existing seams unchanged: `AuthService` query mock (`from().select().eq()`), `HouseholdSyncEngine.processHousehold`, `document.visibilityState`/`visibilitychange`, `window` `online` event, localStorage selection keys.

## Test seam and matrix

`src/app/services/household-context.service.spec.ts` — rendered UI not involved; public service interface only.

| Scenario | Assertion |
| --- | --- |
| Online after failed startup verification, Household present | Verified, error null, memberships restored, sync called, `refreshVersion` incremented. |
| Online after failed startup verification, Household gone | Personal, saved keys cleared, error null, no sync for removed Household. |
| Resume, removed from active Household (another remains) | Personal, remaining membership listed and synced, removed Household not synced. |
| Resume, Household renamed | Active name, membership list, and saved selection use the new name; sync runs. |
| Resume, newly joined Household | New Household appears in memberships and is synced. |
| Network failure during re-verification | Unverified saved Household stays active, exact error message, local sync, generation incremented. |
| Simultaneous visibility, online, manual triggers | One membership query and one sync pass; returned promises are the same. |
| Hung verification | `refreshData()` resolves after fake-timer timeout; pass remains contained. |
| Hung sync | `refreshData()` resolves after fake-timer timeout; failure contained. |
| Thrown verification query | Contained; treated as error; offline rules apply; promise resolves. |
| Existing "manual refresh and resuming the app" and "synchronizing all verified Household contexts" scenarios | Updated deliberately to provide verification results for the new membership-first flow; all green. |

## Resolved decisions

- **Contract split**: `refreshData()` is the single orchestration for refresh triggers (verification then synced data). `refreshMemberships()` remains the explicit membership-list verification used by the context sheet, startup, and post-leave checks; both share one private verification core. This removes the former overlap where refresh triggers skipped verification while other callers verified.
- **Timeout**: 10 s whole-pass bound; on timeout the caller resolves, `loading` clears, and the in-flight slot is released so a subsequent trigger can recover; the earlier pass is not cancelled and remains revision-guarded.
- **Thrown queries**: converted into the returned-error path so offline rules and messages still apply instead of escaping the pass.
- No open product decision is involved in this ticket.
