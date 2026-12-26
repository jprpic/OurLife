# Implementation Design: Remove the copy-paste seams this change set introduced

Source ticket: [Remove the copy-paste seams this change set introduced](./readiness-refresh-and-updates.md#9-remove-the-copy-paste-seams-this-change-set-introduced)

## Context

Tickets 1-6 and 8 delivered the readiness, refresh, and update behaviour, but left a handful of seams introduced by that work:

- The development and production account menus duplicate the open/close, auth, refresh, and reload behaviour plus the whole **Refresh data** / **Reload app** markup. The production menu uses a different template only to exclude the development-only local password sign-in, yet every action change has to be mirrored in both files.
- `HouseholdContextService` exposes two public verification/refresh methods whose documentation does not clearly separate them, and the startup verification path repeats `refreshMemberships()`'s body in a private method.
- `todo-page`, `calendar-page`, `todo-detail-page`, and `to-buy-page` each repeat the same revision + context-key guard and loading-signal bookkeeping around their reads.
- The `ready` invariant (routed content must never mount or read data against the transient Personal default) is enforced only by the `@if (context.ready())` in `app.html`, with no regression test.
- There is no architectural record for the readiness/refresh rules beyond the per-ticket handoffs, and `CONTEXT.md` had no canonical Refresh rule.

No user-visible behaviour changes here: this ticket removes duplication and documents or tests existing invariants.

## Module interface

### 1. Shared account-menu behaviour and actions

- New `src/app/components/account-menu/account-menu-base.ts` exports abstract `AccountMenuBaseComponent` (decorated `@Directive()`). It owns everything the two builds share: `auth` injection, `busy`/`errorMessage`/`open`/`refreshing`/`refreshError`/`reloading` signals, `toggleMenu`, `refreshData`, `reloadApp`, `signInWithGoogle`, `signOut`, `performAuthAction`, `closeMenu`, and the document click/Escape host listeners.
- `account-menu.ts` (development) extends the base and adds only `localPasswordSignInEnabled` and `signInWithPassword`. `account-menu.production.ts` extends the base and adds nothing. Both remain standalone components with selector `app-account-menu` and are still swapped by `fileReplacements`, so the development-only local password sign-in copy still stays out of the production bundle.
- New `src/app/components/account-menu/account-menu-actions.ts`, `.html`, and `.css` export `AccountMenuActionsComponent` (selector `app-account-menu-actions`). It is presentational: inputs `refreshing`, `refreshError`, `reloading`; outputs `refresh`, `reload`. It owns the single copy of the `.menu-actions` markup and the action styles (`.menu-actions`, `.menu-row*`, `.menu-error`, focus, reduced-motion). Both menu templates include it once and bind it to the base class signals/methods.
- Menu state remains on the component instance, so a busy refresh/reload or error survives closing and reopening the panel exactly as before.

### 2. Shared page load-state helper

- New `src/app/utils/load-state.utils.ts` exports `LoadState`, `LoadAttempt`, `LoadHandlers`, and `LoadState` methods:
  - `load(read, handlers, stillCurrent?)` — single visible read: sets `loading` true, applies `handlers.apply(value)` on success or `handlers.fail(error)` on failure only while current, and clears `loading` on both outcomes when current.
  - `loadSilently(read, handlers, stillCurrent?)` — single silent re-read: never raises `loading`; clears it on success; reports `handlers.fail(error)` only while current and leaves `loading` untouched so the caller can recover a pending first read.
  - `start(stillCurrent?)` and `startSilent(stillCurrent?)` — return a `LoadAttempt` for multi-await reads (`todo-detail-page`): `isCurrent()` for intermediate guards, `complete()` to settle success (clears loading only while current), `fail()` to settle failure (clears loading only for visible reads while current).
  - `invalidate()` — supersedes in-flight reads after a local write has already updated the view.
  - `loading` is a writable signal (pages expose it as their existing `loading`/`loadingTodo` signal) so a local write that invalidates an in-flight read can settle loading itself.
- Currency is the newest revision started for the same active-context key plus any supplied `stillCurrent` predicate. A superseded read — whether it succeeds or fails — never applies its result and never touches `loading`, so an older completion cannot clear or flash a newer read's loading state.
- The callback-based `load`/`loadSilently` paths apply in the promise reaction so single-read pages keep their original update timing; the attempt API keeps `todo-detail-page`'s multi-await timing unchanged.
- New `src/app/utils/active-context-key.utils.ts` exports `activeContextKey(active)` (`personal` / `household:<id>`), replacing the same private `contextKey()` body copied into all four pages.
- `todo-page`, `calendar-page`, and `to-buy-page` use `load`/`loadSilently` for their visible load and silent refresh; local write handlers call `loads.invalidate()` (and `loading.set(false)` where they already did). `todo-detail-page` uses `start`/`startSilent` and keeps its separate `localWriteRevision` guard on silent refresh.

### 3. One documented refresh contract

- `HouseholdContextService.refreshData()` is documented as the single refresh contract for every refresh trigger (resume, regained connectivity, menu **Refresh data**): re-verify membership first, synchronize Households, bump `refreshVersion` at active settle, share one in-flight pass, bounded, never rejects.
- `HouseholdContextService.refreshMemberships()` is documented as the explicit membership-list contract, not a refresh pass: startup, context sheet, and write-flow retries; it starts a background sync and never bumps `refreshVersion`.
- The duplicated private `verifyRestoredHouseholdForStartup()` is removed; startup verification calls `refreshMemberships()` directly. No caller combines the two: refresh triggers use only `refreshData()`, membership-list/startup flows use only `refreshMemberships()`.

### 4. Ready invariant guard

- `app.html` documents the gate next to the router outlet: routed pages mount only inside the ready gate, never on the transient Personal default.
- `app.spec.ts` gains a canary-route test: while `ready` is false, navigating to `/todo` mounts no routed component and no router outlet; the probe component is created only after the verified Household context and `ready` flip, and it observes the Household context, never the transient Personal default.

## Outcomes

| Situation | Result |
| --- | --- |
| Open the menu in development or production | Both builds render the same shared **Refresh data** and **Reload app** rows from one component; production spec coverage remains green. |
| Refresh/reload busy state or error | Rendered through the shared actions component; state still survives closing/reopening the menu. |
| Single read succeeds/fails | Shared `LoadState` applies the result or failure and settles loading only while current. |
| Superseded read succeeds/fails | It applies nothing and leaves loading untouched until the latest read settles. |
| Local write while a first read is pending | `invalidate()` plus the write's own loading update keeps the added/edited item visible and discards the stale read. |
| Silent refresh succeeds while a first read is pending | Applies data and clears loading. |
| Silent refresh fails while a first read is pending | Keeps visible data and re-runs the visible load (`loading` untouched by the failure itself). |
| Multi-await detail load/refresh | Keeps its original microtask timing and guards while sharing the same `LoadState` implementation. |
| Startup verification | Uses the same `refreshMemberships()` body as before; duplicated private method is gone. |
| Routed content before `ready` | Never mounts; the canary test fails if the gate moves or the outlet escapes it. |
| `npm test` | Green; no user-visible behaviour change. |

## Side-effect order and invariants

- Menu actions remain independent: Refresh data never reloads; Reload app never refreshes; both busy flags reset in `finally`; errors still clear on menu toggle.
- Development and production templates contain no action markup of their own; they only project state/outputs into `app-account-menu-actions`.
- `LoadState` supersession is by revision and context identity; `invalidate()` never changes loading itself; `complete()`/`fail()` clear loading only when still current; silent failures never clear loading.
- `refreshData()` remains bounded/deduped and bumps `refreshVersion` at active settle; `refreshMemberships()` never bumps it.
- The router outlet remains inside `@if (context.ready())`.

## Internal seams

- `AccountMenuActionsComponent` inputs/outputs (rendered spec); `AccountMenuBaseComponent` exercised through the existing development and production menu specs.
- `LoadState` public methods (`load`, `loadSilently`, `start`, `startSilent`, `invalidate`, `loading`) with a dedicated pure spec; pages keep their existing rendered specs and mock services unchanged.
- `HouseholdContextService` public surface unchanged; existing service specs remain the seam.
- `App` canary route via `provideRouter` in `app.spec.ts`; no new production seams.

## Test seam and matrix

| Spec | Scenario | Assertion |
| --- | --- | --- |
| `load-state.utils.spec.ts` | Visible success/failure | Apply/fail called; loading clears. |
| `load-state.utils.spec.ts` | Superseded read succeeds and fails | Stale apply/fail not called; loading stays true until the latest settles. |
| `load-state.utils.spec.ts` | Context change / local invalidation / extra guard | Stale read discarded; loading untouched. |
| `load-state.utils.spec.ts` | Silent read success/failure | Never raises loading; success clears pending loading; failure leaves it. |
| `load-state.utils.spec.ts` | Attempt API and `isCurrent` guard | `complete`/`fail` settle only while current; follow-up work can bail. |
| `account-menu-actions.spec.ts` | Shared actions render/emit/busy/error | Rows, labels, disabled states, outputs, and error alert. |
| `account-menu.spec.ts` and `account-menu.production.spec.ts` | Existing menu scenarios | Green through the shared base and actions component. |
| `todo-page`, `calendar-page`, `to-buy-page`, `todo-detail-page` specs | Existing loading, refresh, superseded, and sync-marker scenarios | Green unchanged. |
| `household-context.service.spec.ts` | Existing startup/refresh/verification scenarios | Green unchanged after deduplicating startup verification. |
| `app.spec.ts` | Readiness gate invariant | No routed mount before ready; mounts with the resolved Household context once ready. |

## Resolved decisions

- **Menu single-sourcing**: shared base class for behaviour plus a shared presentational actions component for markup/styles, rather than merging the two menu components, so local password sign-in stays out of the production bundle and existing state lifetime is preserved.
- **Load-state shape**: one `LoadState` class with callback methods for single reads and attempt handles for multi-await reads, chosen over `resource()` to keep existing last-write-wins microtask timing, error-reporting responsibilities, and local-write invalidation intact.
- **Refresh API**: keep `refreshData()` and `refreshMemberships()` clearly separated with documented contracts rather than collapsing them, because context-sheet/leave verification must not await sync or bump `refreshVersion`.
- **Documentation**: add ADR 0003 for the readiness/refresh architecture and a canonical Refresh rule in `CONTEXT.md`; leave existing Startup context / Household rename / ADR 0002 text unchanged because their meaning did not change.
