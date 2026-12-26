# Implementation Design: Startup readiness always resolves and never double-loads

Source ticket: [Startup readiness always resolves and never double-loads](./readiness-refresh-and-updates.md#5-startup-readiness-always-resolves-and-never-double-loads)

## Context

The app shell (`app.html`) is gated on `HouseholdContextService.ready()`. Today `ready` becomes true as soon as the auth session resolves: a saved Household is restored as `unverified`, the shell renders, and membership verification runs afterwards. Two problems follow:

1. **The splash can hang forever.** `ready` waits for Supabase session restore (and, after a Google redirect, the PKCE code exchange) with no timeout, no failure path, and no recovery UI. The menu that could refresh or reload sits behind the gate, and an installed PWA has no browser reload button.
2. **Two loading surfaces in sequence.** Once `ready` flips, the active page mounts and shows its own first-read loading state, so the startup splash is immediately followed by a page loading placeholder (a slow first read shows two loading screens; a fast one flashes). Because verification happens after `ready`, a cached Household that verification rejects also makes the ready shell flip to Personal and reload with a loading flash.

## Resolved decision (2026-12-26)

**Readiness timing:** `ready` waits (bounded) for the first membership verification when a cached Household is being restored. The shell opens with the correct context from the first paint: the verified (possibly renamed) Household, Personal when verification rejects it, or the saved Household as `unverified` when verification fails with a network error. A signed-in user with no cached Household becomes ready as soon as auth resolves (Personal), as today. Subsequent auth changes after readiness keep today's behaviour.

**Recovery:** if auth restore or the bounded first verification does not settle within `HOUSEHOLD_STARTUP_TIMEOUT_MS` (10 s), the splash becomes a recoverable state with **Retry** and **Continue with saved data**. Retry re-attempts the stalled step (auth session restore, or membership verification) with a fresh bound; Continue enters the shell with the locally saved context (the restored Household if one is saved for the account, otherwise Personal). The shell is then reachable together with the menu/refresh/reload path. A verification that settles late still applies and clears the recovery state.

**Single loading surface:** the startup splash stays visible until both `context.ready()` and the first routed page's initial read have settled. The shell and router-outlet mount as soon as `ready` is true (the context gate is kept), but the shell is `hidden` behind the splash while that first read is pending. Pages report their loading signal to a `StartupLoadingService`, which latches after the first settle so later context switches and navigations keep their own page loading states. A timeout on the cover (`STARTUP_LOADING_TIMEOUT_MS`, 10 s) reveals the shell so a hung first read cannot trap the user on the splash either.

## Module interface

### 1. `HouseholdContextService` (`src/app/services/household-context.service.ts`)

- New exported constant `HOUSEHOLD_STARTUP_TIMEOUT_MS = 10_000` and type `HouseholdStartupRecoveryReason = 'auth' | 'membership'`.
- New signal `startupRecovery = signal<HouseholdStartupRecoveryReason | null>(null)`.
- New public methods:
  - `retryStartup(): Promise<void>` — clears the recovery state and re-attempts the stalled step within a fresh bound. Auth stall calls the new `AuthService.restoreSession()`; membership stall re-runs the bounded startup verification. Never rejects.
  - `continueWithSavedContext(): void` — enters the shell with the restored saved Household (if any for the signed-in account) or Personal, marks ready, clears recovery.
- Auth effect:
  - auth not initialized → keep `ready` false and arm the auth startup timeout;
  - initialized without user → Personal, ready immediately (sign-out/failure never leaves the splash stuck);
  - signed in without a saved Household → Personal, ready immediately, background `refreshMemberships()` as today;
  - signed in with a saved Household (restored as `unverified` before readiness) → keep `ready` false, arm the membership startup timeout, verify, then become ready through one shared settle path regardless of whether startup, `refreshMemberships()`, or `refreshData()` produced the settling verification.
  - once already ready, keep today's behaviour (restore saved context if any, then refresh memberships in the background) and use `untracked` so the effect never depends on `ready`/`startupRecovery`.
- `markReady()` clears the startup timer and recovery state and sets `ready` true (idempotent).
- Startup timeout sets `startupRecovery` to `'auth'` or `'membership'`, clears `loading`, and leaves `ready` false. The underlying request is not cancelled; if it later settles, the shared settle path marks ready and clears recovery.
- `refreshMemberships()` and `refreshData()` still work; if either settles verification while readiness is still pending, the shared settle path marks ready (so a superseding verification unblocks startup instead of racing it).

### 2. `AuthService` (`src/app/services/auth.service.ts`)

- New `restoreSession(): Promise<void>`: calls `client.auth.getSession()`, applies the resulting user (or none), and sets `initialized` true when it resolves without an error. Swallows failures so the bounded startup wait/recovery remains in control.

### 3. `StartupLoadingService` (`src/app/services/startup-loading.service.ts`)

- Provided in root.
- `loading` signal (initially `true`): true while the startup surface should keep covering the shell.
- `report(loading: boolean)`: called by pages with their first-read loading state. Only honored until the first `false`; after that the service settles latches and later reports are ignored, so later context switches keep normal page loading placeholders.
- `reveal()`: fallback used by the cover timeout; settles and clears `loading`.
- Exports `STARTUP_LOADING_TIMEOUT_MS = 10_000`.

Each routed page (`todo-page`, `calendar-page`, `todo-detail-page`, `to-buy-page`, `join-household`) injects `StartupLoadingService` and reports its loading state (`loading`, `loadingTodo`, or `busy`) from an effect. `to-buy-page` and `join-household` start their loading signals `true` because their initial read begins on mount.

### 4. `App` (`src/app/app.ts`, `app.html`, `app.css`)

- `showStartup = computed(() => !context.ready() || startupLoading.loading())`.
- Template:
  - when `showStartup()` is true: recovery panel (not ready + `startupRecovery()`) with **Retry** and **Continue with saved data**, otherwise the existing startup splash;
  - when `context.ready()` is true: the existing shell, with `[hidden]="showStartup()"`. The gate on `context.ready()` is unchanged; the shell is only `hidden` while the splash still covers the first read.
- An effect arms `STARTUP_LOADING_TIMEOUT_MS` once ready while the first read is still pending, and calls `startupLoading.reveal()` if it never settles.

## Outcomes

| Situation | Result |
| --- | --- |
| Signed in with a cached Household, verification succeeds | `ready` waits bounded for verification; shell opens with the verified name; no Personal flash. |
| Signed in with a cached Household that verification rejects | Verification clears the selection and falls back to Personal before `ready`; shell opens directly on Personal with no loading flash. |
| Signed in with a cached Household, verification fails offline | Saved Household stays usable as `unverified` with the existing message; `ready` becomes true with that context. |
| Signed in without a cached Household | Ready immediately after auth resolves (Personal), background verification as today. |
| Signed out / auth resolves with no user | Ready immediately on Personal; splash never sticks. |
| Auth restore never settles | After `HOUSEHOLD_STARTUP_TIMEOUT_MS`, recovery state with Retry (calls `restoreSession`) and Continue (Personal shell, menu reachable). |
| Cached-Household verification never settles | After the timeout, recovery state with Retry (fresh bounded verification) and Continue (saved Household `unverified` shell). |
| Sign-out during pending startup verification | Effect resets to Personal and marks ready; no recovery state. |
| Slow first start | One loading surface: the splash covers auth/verification and the guarded page's first read; the shell is hidden until the read settles. |
| Hung first page read | Cover timeout reveals the shell so the page loading state and menu are reachable. |
| Later context switch / navigation | `StartupLoadingService` has latched; pages show their own loading placeholders as before. |

## Side-effect order and invariants

- The context gate stays: the router-outlet mounts only when `context.ready()` is true.
- `ready` is never set while a restored cached Household's first verification is pending unless the timeout recovery path is used (Retry/Continue).
- A settled verification that is not superseded unblocks startup even if it came from a refresh/resume trigger.
- The auth effect reads `ready`/`startupRecovery` only through `untracked`.
- Startup timers are cleared on ready, on supersession by a newly armed wait, and on destroy.
- `startupRecovery` is only surfaced while `!ready`.
- `StartupLoadingService` reports are ignored after the first settle or reveal.

## Internal seams

- `HouseholdContextService`: existing auth query mock (`from().select().eq()`), localStorage keys, `HouseholdSyncEngine.processHousehold`, plus exported `HOUSEHOLD_STARTUP_TIMEOUT_MS`, `startupRecovery`, `retryStartup()`, `continueWithSavedContext()`.
- `AuthService.restoreSession()` mocked in context specs.
- `StartupLoadingService` injectable, controllable in `app.spec.ts` with a signal-backed stub; exported `STARTUP_LOADING_TIMEOUT_MS` for fake timers.
- Page specs unchanged: pages keep their own loading placeholders and first-read behaviour.

## Test seam and matrix

`src/app/services/household-context.service.spec.ts`:

| Scenario | Assertion |
| --- | --- |
| Cached Household restored, verification pending | Active context restored immediately; `ready` stays false until verification resolves. |
| Cached Household verified | `ready` true, verified name/context, sync started. |
| Cached Household rejected | `ready` true with Personal; selection keys cleared. |
| Cached Household verification offline | `ready` true with saved Household `unverified` and existing message. |
| No cached Household / signed out | `ready` true immediately (existing tests remain green). |
| Auth restore never settles | Timeout sets `startupRecovery() === 'auth'`, `ready` false; Retry attempts session restore and can reach ready; Continue enters Personal shell. |
| Startup verification never settles | Timeout sets `startupRecovery() === 'membership'`; Retry re-verifies and reaches verified context; Continue enters shell with saved Household `unverified`. |
| Sign-out during pending startup verification | Personal, `ready` true, no recovery. |
| Late verification settlement after timeout | Applies result, clears recovery, becomes ready. |

`src/app/app.spec.ts`:

| Scenario | Assertion |
| --- | --- |
| Splash until ready (existing) | Splash shown, shell not rendered. |
| Shell once ready (existing) | Shell rendered, no splash once first-read cover is clear. |
| Recovery state | Not ready + `startupRecovery` shows recovery message, Retry calls `retryStartup`, Continue calls `continueWithSavedContext`. |
| Recovery renders shell | Calling Continue / making context ready removes recovery and renders the shell. |
| Splash covers first read | Ready with startup loading true keeps splash and hides the shell; clearing loading removes the splash and reveals the shell. |
| Cover timeout | Fake timers advance `STARTUP_LOADING_TIMEOUT_MS`; `reveal` is requested so the shell becomes reachable. |

`src/app/services/startup-loading.service.spec.ts`:

| Scenario | Assertion |
| --- | --- |
| First read settles | `loading` flips false when `report(false)` arrives; later `report(true)` (context switch) is ignored. |
| Reveal | `reveal()` clears loading and ignores later reports. |
