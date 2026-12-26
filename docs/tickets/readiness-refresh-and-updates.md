# Tickets: Context readiness, refresh, and app updates

Close the gaps found in the change set that gates the app shell on Household-context readiness, refetches on resume, and adds a manual Reload action.

**Read this first if you are picking up one ticket in a fresh session.** This file carries the background, the evidence from the review, the shared working agreements, and the ticket list. Each ticket repeats its own context by design - you should not need any other conversation to work it.

Work the **frontier**: any ticket whose blockers are all done. Work one ticket per fresh session (design handoff, then implementation), tick the acceptance criteria here as they land, and note any deliberate deviation inline.

## Background

### The change set under review

These tickets follow a change set (uncommitted working tree at the time of the review, 2026-12-26) that made four user-facing improvements:

1. **Know the active context before rendering.** The app shell (`app.html`) now waits for `HouseholdContextService.ready()` before showing the header, menu, bottom navigation, and routed page. A deep link such as `/todo/:id` therefore knows the saved Household before the detail view loads, instead of rendering against the transient Personal default and then flipping.
2. **iPhone install metadata.** `index.html` gained `apple-mobile-web-app-status-bar-style` and a 180x180 `apple-touch-icon`.
3. **Refresh on command and on resume.** The app has no realtime channel, and iPhone home-screen apps have no pull-to-refresh. `HouseholdContextService` now listens for `visibilitychange` (visible) and `online` and calls `refreshData()`, and the account panel became a **Menu** with a "Reload app" row that refreshes data and then reloads the document.
4. **Consistent version after a deploy.** After a deployment, users saw the new version first but the old version again on the next few launches. "Reload app" checks for a service-worker update, activates it, and reloads.

### Why this ticket set exists

A targeted review of that change set looked for missed implementations, architectural gaps, and UX inconsistencies. It found that some of the four stated outcomes are not actually delivered yet, and that a few new behaviours are unsafe or invisible. The goal of these tickets is the same goal the change set was written for: **reliable, consistent, predictable behaviour - no flashes, no stale data, no stuck screens.**

Evidence was gathered on the 2026-12-26 working tree: typecheck passes, 30 Vitest files / 420 tests pass, and a deep link through the gated shell renders correctly. Symbol and file names below are stable; line numbers are not, so none are quoted. Trust the code over this text if they disagree.

### How the relevant parts work today

- **Context readiness** - `HouseholdContextService` watches `AuthService.initialized()`/`user()` in an effect. `ready` becomes true after the auth session resolves and the saved Household selection (if any) has been restored from localStorage. `selectionStatus` is `verified` or `unverified`; an `unverified` Household is shown from the saved selection and stays browsable from local data while membership is confirmed. `sameActiveContext` suppresses re-emitting a Household whose id and name already match, so verification of a restored Household does not restart pages.
- **Cached data + sync** - Household todos, steps, and shopping items live in IndexedDB. `HouseholdSyncEngine.processHousehold()` flushes the outbox and pulls deltas/snapshots into that store, then increments `syncVersion` as the attempt settles (success or failure). `TodoService` / `ToBuyService` reads (`getTodos()`, `getTodoSteps()`, etc.) return IndexedDB state; Personal data uses the same local store without sync.
- **Pages** - `todo-page`, `calendar-page`, `todo-detail-page`, and `to-buy-page` load in an effect on `activeContext()` and re-read on `syncVersion` via `refreshSyncState()`. That method merges only `syncStatus`/`pendingFields` (`mergeSyncState`), so a settled sync never reorders, clears, or disturbs drafts. Each page's rendered `loading` signal shows a status message for first reads.
- **Refresh** - `refreshData()` is best-effort: it synchronizes every known Household when `memberships()` is populated, otherwise it synchronizes the saved Household only while `selectionStatus` is `unverified`. It does not verify membership and has no in-flight dedupe or timeout.
- **Service worker** - `provideServiceWorker('ngsw-worker.js', { enabled: !isDevMode(), registrationStrategy: 'registerWhenStable:30000' })`. `registerWhenStable:30000` races `appRef.whenStable()` against a 30 s timer, and every page runs a 1 s interval clock (which may keep the app unstable; verify at runtime). Angular's ngsw checks for a new version on navigation requests and on worker start-up, not on a timer or on app focus. `AppUpdateService.reloadApp()` checks for an update, activates it when present, and reloads through the `APP_RELOAD` token. Nothing subscribes to `SwUpdate.versionUpdates` or `SwUpdate.unrecoverable`, and nothing schedules `checkForUpdate()` at startup or on resume.
- **Menus** - the dev and production builds use two separate components/templates of the same selector (`account-menu` and `account-menu.production`, switched by `fileReplacements` in `angular.json`). Both must change together; only the dev component has a spec.

### What is intentional - do not re-litigate

- Gating the shell on `context.ready()` is the chosen way to avoid a stutter on deep links. The readiness ticket refines the gate; it does not remove it.
- `sameActiveContext` suppressing the no-op verification emit is correct and tested.
- `APP_RELOAD` (instead of calling `window.location.reload()` directly) is the test seam; keep it.
- `checkForUpdate()` before `activateUpdate()` before reload is the correct order (`checkForUpdate` resolves only after the new version is downloaded and ready). The warning in Angular's docs against `activateUpdate()` is about activating without reloading; this flow reloads immediately.
- Pages showing a loading state for first reads is intended.

### Open product decisions (resolve with the user before implementing)

1. **New-version UX**: when a newly deployed version becomes ready while the app is open or resumed, should the app reload immediately (possibly dropping unsaved drafts), or show a persistent "Update available - reload" affordance? (Ticket: *App updates apply on launch and resume*.)
2. **Readiness timing**: should `ready` wait for the first membership verification (bounded), or keep today's "restore cached Household, then correct to Personal if verification rejects it"? (Ticket: *Startup readiness always resolves and never double-loads*.)
3. **Reload with unsaved work**: should "Reload app" confirm when drafts exist, or is discarding acceptable? (Ticket: *Refresh and reload are separate menu actions*.)
4. **iOS status bar**: pure black, the app's `#101713`, or `black-translucent` with top inset padding? (Ticket: *Installed iOS experience is complete*.)

### Working agreements (every ticket)

- **Test-first, at existing seams.** Write the failing test first (rendered component or public service interface), then the smallest change to pass. The suite is the guard-rail for this work: every ticket lists the scenarios it must add and the existing tests it must not break. No tests against private methods or internal collaborators.
- **Commands** (from `ClientApp/`): `npm run typecheck`; `npx vitest run <spec path>` during the loop; `npm test` (full Vitest + `verify-build-config.mjs`, which builds both configurations) before finishing.
- **Test environment facts**: Vitest + jsdom + fake-indexeddb; the service worker is never real (mock or override `SwUpdate`); reload goes through `APP_RELOAD`; `navigator.onLine` is spied with `vi.spyOn(navigator, 'onLine', 'get')`; visibility is simulated by redefining `document.visibilityState` and dispatching `visibilitychange`; settle signals and promises with `TestBed.tick()`, `fixture.whenStable()`, and `vi.waitFor(...)`; fake timers for the 1 s clocks and timeouts.
- **Both menus**: any menu change lands in `account-menu.*` and `account-menu.production.*` together, with spec coverage for both.
- **Docs**: update `CONTEXT.md` only when a domain term or rule actually changes; write an ADR only for a genuine architectural decision (candidate: the version-update policy). When a ticket has non-obvious design, write its handoff to `docs/tickets/<ticket-slug>-implementation-design.md` per repo convention.
- **Done** means: acceptance criteria ticked here, full `npm test` green, and nothing in *What is intentional* undone.

### Ticket map

| # | Ticket | Priority | Blocked by |
| --- | --- | --- | --- |
| 1 | Show Household changes after a refresh | P0 | None |
| 2 | App updates apply on launch and resume | P0 | None |
| 3 | Resume and connectivity re-verify the Household | P0 | Ticket 1 |
| 4 | Refresh and reload are separate menu actions | P1 | Tickets 1, 3 |
| 5 | Startup readiness always resolves and never double-loads | P1 | None |
| 6 | Household renames update labels without resetting pages | P1 | None |
| 7 | Todo detail reports load failures accurately | P2 | None |
| 8 | Installed iOS experience is complete | P2 | None |
| 9 | Remove the copy-paste seams this change set introduced | P3 | Tickets 1, 3, 4 |

Tickets 3, 5, and 6 all touch `household-context.service.ts`; tickets 2 and 4 both touch the menu and update path; tickets 5 and 6 both touch readiness. If two unblocked tickets are worked in parallel worktrees, expect to rebase - or just work the frontier one at a time.

## 1. Show Household changes after a refresh

Design: [Show Household changes after a refresh](./show-household-changes-after-a-refresh-implementation-design.md)

**Why:** The change set promises refresh on command and on resume ("refetch the data when the app is in focus"). Today a refresh pulls remote changes into the device store, then only updates sync markers - a partner's new, renamed, completed, or deleted todo, step, or shopping item does not appear until the user navigates away or fully reloads. The promised feature is effectively invisible.

**Context:** Syncing bumps `HouseholdSyncEngine.syncVersion`; every page's `syncVersion` effect calls `refreshSyncState()`, which uses `mergeSyncState` to merge only `syncStatus`/`pendingFields`. That status-only merge exists for a good reason - a background acknowledgment must not reorder, clear, or overwrite what the user is editing - and is covered by tests in the detail, calendar, and to-buy specs. Refresh has to re-read data on top of that without losing those guarantees. Also, `todo-page`'s quick-add is live while the first read is pending, and the in-flight read can resolve with a snapshot from before the add.

**What to build:** When a refresh completes (whether triggered by returning to the app, regaining connectivity, or the manual action from ticket 4), each visible surface re-reads Household data and renders changes in place: To-Do list, Done archive, calendar grid and agenda, todo detail (fields and steps), and to-buy list. The refresh is silent: no full-screen loading state replaces visible content, no empty-list flash, and current selection, grouping, open step-edit, add-bar text, title/note/due-date drafts, and an open removal window (with its undo) are preserved. A local write's own sync settlement keeps the existing status-only behaviour. A todo added while a first read is pending is not lost when that older read resolves.

The seam that separates "a refresh pulled" from "a local write settled" is open - for example a refresh generation exposed by `HouseholdContextService`, or the sync engine reporting whether a pull applied changes. Prefer the smallest seam that keeps the status-only path intact.

**Blocked by:** None - can start immediately.

- [x] A refresh that brings changed Household data renders the changes without navigation or reload, on each surface: new todo, renamed todo, completed todo, deleted todo; added, renamed, completed, reordered, and deleted step; new, renamed, checked, and deleted shopping item.
- [x] A refresh that brings no changes leaves the visible list, order, and selection untouched.
- [x] No loading placeholder or empty state appears during a refresh when content is already visible; first load and context switch still show their loading states.
- [x] Refresh during editing preserves unsaved state: detail title, note, due-date, and step-edit draft; todo add-bar draft; to-buy removal-window item and its undo.
- [x] A settled local write still only merges sync status: existing tests "refreshes sync markers on sync version changes without reordering or changing selection", "clears the sync detail after acknowledgment while keeping title and note drafts", and the to-buy marker tests remain green.
- [x] A failing refresh keeps the visible data and selection, as today.
- [x] Adding a todo while the first read is pending leaves that todo visible after the older read resolves.
- [x] New rendered tests in `todo-page.spec.ts`, `calendar-page.spec.ts`, `todo-detail-page.spec.ts`, and `to-buy-page.spec.ts` cover the above.

## 2. App updates apply on launch and resume

Design: [App updates apply on launch and resume](./app-updates-apply-on-launch-and-resume-implementation-design.md)

**Why:** The change set's fourth goal was consistent version behaviour after a deploy. Right now the only way a waiting service-worker update is activated is the manual "Reload app" row: nothing reacts to `SwUpdate.versionUpdates`, nothing checks for updates at startup or on resume, an unrecoverable worker state is ignored, and update registration may be delayed up to 30 s. On an installed iOS app resumed from the app switcher (no navigation), the worker never re-checks at all - the same class of "old version came back" problem the change set intended to fix.

**Context:** `AppUpdateService.reloadApp()` does check, activate, reload correctly and is tested in `app-update.service.spec.ts`. `provideServiceWorker` uses `registrationStrategy: 'registerWhenStable:30000'`, implemented as `Promise.race([appRef.whenStable(), 30 s])`, and each page runs a 1 s interval clock that may keep the app unstable. Angular's `SwUpdate` exposes `versionUpdates` (version detected, version ready, installation failed, no new version) and `unrecoverable`; `checkForUpdate()` resolves true only after the new version is downloaded and ready. ngsw itself only schedules checks on navigation requests and worker start-up.

**What to build:** The app checks for a new version on launch and when it returns to the foreground, and applies a ready update so the next screen the user sees is the new version - without the user needing to know the Reload row exists. Unrecoverable worker state reloads the app. Update registration is not delayed by the page clocks. The manual Reload row (ticket 4) stays as an on-demand path.

**Open decision:** auto-reload when a version is ready, or a persistent "Update available" affordance (Background, decision 1). Resolve with the user before implementing; if the reload risks losing drafts, prefer applying while the app is hidden/at rest or the affordance option, and record the choice.

**Resolved decision (2026-12-26):** auto-reload immediately when a version is ready, with no visible affordance. Accepted draft loss because the two users deploy while the app is idle; see [ADR 0002](../adr/0002-auto-reload-ready-service-worker-updates.md).

**Blocked by:** None - can start immediately.

- [x] Starting the app schedules an update check.
- [x] Returning to the foreground (`visibilitychange` to visible) schedules an update check.
- [x] A version-ready update leads to the new version being served (activate and reload, or the agreed affordance), observable through the existing `SwUpdate` mock seam.
- [x] An unrecoverable worker state reloads the app.
- [x] Checking or activating failures are contained and never break the app or start a reload loop.
- [x] With the service worker disabled or absent, nothing throws and no update work runs.
- [x] The service worker registers promptly rather than waiting for the 30 s fallback (verify the chosen strategy against the 1 s page clock).
- [x] `app-update.service.spec.ts` covers startup, resume, version ready, unrecoverable, failure, and disabled/absent cases.

## 3. Resume and connectivity re-verify the Household

**Why:** The resume/online hook exists because the app has no realtime channel. But a refresh never verifies membership. If startup could not verify (offline: `selectionStatus === 'unverified'`, error "Could not verify Household membership. Showing saved data only."), regaining connectivity never re-verifies, so the app stays in saved-data-only mode until restart. If the user was removed from a Household while the app was backgrounded, nothing notices until the context sheet is opened or the app restarts. Renamed Households and newly added memberships stay stale until then. A slow network can also leave a refresh pending indefinitely.

**Context:** `refreshData()` syncs known Households (or the saved one while unverified) but never calls `refreshMemberships()`. `refreshMemberships()` runs only from the startup effect, the context sheet (open/Retry), and post-create/join flows; it already triggers a background sync of verified Households. `refreshData()` has no in-flight dedupe, and visibility, online, and manual triggers can all fire together. The verified-selection rules (saved Household kept as `unverified` on a network error, Personal on a successful check that lacks the Household) already exist and are tested.

**What to build:** One refresh orchestration that, on every trigger, re-verifies membership first and then synchronizes Households, preserving the existing offline rules: a network failure keeps the saved Household usable as unverified and syncs it locally; a successful check that no longer includes the Household falls back to Personal exactly as today; a renamed Household updates its name; a newly joined Household appears in memberships. Overlapping triggers share a single pass. The wait is bounded so a caller (the menu row, the resume listener) can never be stuck forever. The orchestration has one unambiguous public contract instead of overlapping `refreshData`/`refreshMemberships` callers.

**Blocked by:** *Show Household changes after a refresh* - both change the same refresh path and spec; land the data refresh first.

Design: [Resume and connectivity re-verify the Household](./resume-and-connectivity-re-verify-the-household-implementation-design.md)

- [x] `online` after a failed startup verification re-verifies: unverified becomes verified, the error clears; if the Household is gone, the context falls back to Personal.
- [x] Resume re-verifies membership: removed becomes Personal; renamed shows the new name; a newly joined Household appears in memberships; verification is followed by the Household sync.
- [x] A network failure during re-verification keeps the saved Household usable as unverified and syncs it locally, with the existing message.
- [x] Simultaneous visibility, online, and manual triggers produce one verification/sync pass.
- [x] A hung verification or sync does not block forever; the refresh resolves and the failure is contained.
- [x] `household-context.service.spec.ts` "manual refresh and resuming the app" and "synchronizing all verified Household contexts" scenarios stay green or are updated deliberately, plus new tests for the above.

## 4. Refresh and reload are separate menu actions

**Why:** The new menu row is the only refresh affordance for iPhone users, and it does two unrelated jobs: it waits for a network refresh ("Reloading...") and then does a full document reload. The reload re-boots the app, which verifies and syncs anyway, so the refresh is wasted work. The reload silently discards unsaved drafts (title, note, due date in the detail view; the add-bar text), and an open removal window in to-buy triggers its delete on destroy. A slow network leaves the row disabled, and the row is two taps deep under a generic icon labelled like a restart.

**Context:** Both menu components (`account-menu.ts` and `account-menu.production.ts`) share the same `reloadApp()`: awaits `context.refreshData()`, catches, then awaits `updates.reloadApp()`. The refresh contract comes from ticket 3, the update path from ticket 2. The dev and production templates are duplicated and only the dev component has a spec.

**What to build:** The menu offers two distinct actions with unambiguous labels. **Refresh data** runs the refresh orchestration with no navigation, bounded, preserving drafts, reporting failure without losing visible data. **Reload app** reloads the app shell (activating a ready update first) and does not refresh first, because the boot sequence does. Reload with unsaved drafts follows the agreed rule (confirm or discard). Neither row can stay permanently disabled: a failed refresh re-enables and tells the user. Both dev and production menus expose the same actions and both are covered by tests.

**Resolved decision (2026-12-26):** **Reload app** discards unsaved drafts silently, with no confirmation, consistent with the automatic update reload policy in [ADR 0002](../adr/0002-auto-reload-ready-service-worker-updates.md). See [implementation design](./refresh-and-reload-are-separate-menu-actions-implementation-design.md).

**Blocked by:** *Show Household changes after a refresh* and *Resume and connectivity re-verify the Household* - the action calls the finished refresh contract.

- [x] Refresh data runs the refresh orchestration without reloading or navigating, and cannot hang indefinitely.
- [x] Reload app does not call the refresh orchestration; it reloads and activates a ready update.
- [x] The refresh row's busy state clears on success and on failure; failure leaves visible data and shows the existing connection message.
- [x] Reloading with unsaved drafts follows the agreed rule.
- [x] Both dev and production menu templates/classes have the same actions; both have spec coverage (`account-menu.spec.ts`, and `account-menu.production.spec.ts`).
- [x] Existing account sign-in/sign-out, error, and menu-close behaviours remain green.

## 5. Startup readiness always resolves and never double-loads

**Why:** The splash gates the entire shell - header, menu, bottom navigation, and routed page - on `context.ready()`. `ready` becomes true only after Supabase restores the session (and, on a Google sign-in return, after the PKCE code exchange), with no timeout, no error path, and no recovery UI: the menu that could refresh or reload sits behind the gate, and an installed PWA has no browser reload button. On a flaky mobile network the user can be stuck on "Opening your lists..." indefinitely. Separately, the splash is followed immediately by the page's own loading state (two loading screens when the first read is slow, a one-frame flash when it is fast), and because `ready` completes before membership verification, a cached Household that verification rejects makes the ready shell flip to Personal - the stutter the gate was meant to avoid.

**Context:** `app.html` renders the shell only when `context.ready()`; otherwise a splash with `role="status"`. `ready` is set by the auth effect in `HouseholdContextService`. Pages mount after the gate (the router-outlet only exists inside it) and run their own `loading` states. `selectionStatus` and `resetToPersonal` already handle a Household that verification rejects. `app.spec.ts` covers "splash until ready" and "shell once ready".

**What to build:** The splash can always resolve. If authentication or the first membership verification takes too long or fails, the app shows a recoverable state (Retry, and/or entering with the locally saved context) instead of waiting forever, and the user can reach the menu/reload path. The loading experience is a single transition: decide (Background, decision 2) whether `ready` waits bounded for the first membership verification or keeps today's unverified-then-correct flow, and avoid two consecutive loading states (for example by delaying the splash slightly before painting, or letting it cover the first read). A rejected cached Household either never shows as ready or transitions without a loading flash, per the chosen design.

**Resolved decision (2026-12-26):** when a cached Household is restored, `ready` waits (bounded) for the first membership verification so the shell opens with the correct context from the first paint; stalled startup shows Retry and Continue with saved data. The startup splash stays visible until the first routed page read settles, so startup shows a single loading surface. See [implementation design](./startup-readiness-always-resolves-and-never-double-loads-implementation-design.md) and the startup context rule in `CONTEXT.md`.

**Blocked by:** None - can start immediately.

- [x] A never-resolving auth restore or membership check leads to a visible recoverable state with a working Retry, not an endless splash.
- [x] Auth failure or sign-out never leaves the splash stuck.
- [x] Only one loading surface is visible in sequence during a slow first start (no splash-then-loading flicker, no two loading screens at once).
- [x] A cached Household that verification rejects does not produce a loading flash on the way to Personal (or the bounded-verification rule shows the correct context from the start).
- [x] `app.spec.ts` covers the timeout/failure and recovery-renders-shell paths; context specs cover the chosen timing rule.

## 6. Household renames update labels without resetting pages

Design: [Household renames update labels without resetting pages](./household-renames-update-labels-without-resetting-pages-implementation-design.md)

**Why:** `sameActiveContext` treats a Household with the same id but a new name as a different context, so a rename re-emits `activeContext` and the To-Do list and calendar reload with a loading flash, while the detail page keys only on id and does not reload. Name is display data; identity is the Household id. Renames also arrive through refresh (ticket 3), so this becomes visible without reopening the context sheet.

**Context:** `activeContext` is a signal with custom equality comparing kind, id, and name. `reconcileRenamedHousehold(householdId, name)` updates both `memberships()` and `activeContext`; `refreshMemberships`'s verified selection also re-sets the context with the verified name. The context switcher's `activeLabel()` reads the name from `activeContext()`, while its Household list reads names from `memberships()`. If equality becomes id-only, the label must read its name somewhere that still updates on rename.

**What to build:** Context identity compares kind and id. A rename updates every displayed name (context switcher trigger label and list, any other reader) without restarting or reloading open pages. The detail page and list/calendar pages agree on what a context change is. The saved-selection record keeps the latest name so a restart restores the renamed label.

**Blocked by:** None - can start immediately.

- [x] A verified rename updates the switcher label and the membership list.
- [x] A rename does not re-emit `activeContext`, does not reload the To-Do list, calendar, or detail, and shows no loading state.
- [x] Switching to a different Household, or between Personal and a Household, still reloads pages as today.
- [x] A rename arriving through a refresh (ticket 3) updates the label.
- [x] Specs cover rename and a true context switch in `household-context.service.spec.ts`, `context-switcher.spec.ts`, and at least one page spec.

## 7. Todo detail reports load failures accurately

**Why:** With the new loading state, a failed todo read sets the error banner and also renders "Todo not found." - two contradictory messages for a task that may exist. A route without an id also shows "Loading task..." during the redirect to `/todo`.

**Context:** `loadingTodo` starts true. `loadTodo`'s catch sets `todo` to null, clears drafts and steps, sets the error, and sets `loadingTodo` false. The template renders the error banner, then `@if (todo()) ... @else if (loadingTodo()) "Loading task..." @else "Todo not found."`. When the route has no id, the component navigates to `/todo` without touching `loadingTodo`.

**What to build:** Informative, distinct states: loading while a read is in flight; "Todo not found" only after a successful read that lacks the todo; a recoverable load-failure state when the read fails (with a retry path if that fits the existing error styling). No loading state left behind when there is no id.

**Blocked by:** None - can start immediately.

- [x] A failed read shows the error message and a failure state, never "Todo not found."
- [x] A successful read without the todo still shows "Todo not found."
- [x] The pending and loaded states behave as the existing `load state` tests describe.
- [x] Missing-id redirect never leaves "Loading task..." behind.
- [x] The `todo-detail-page.spec.ts` load-state describe covers all three states.

## 8. Installed iOS experience is complete

Design: [Installed iOS experience is complete](./installed-ios-experience-is-complete-implementation-design.md)

**Why:** The change set added iOS home-screen metadata, but the existing `env(safe-area-inset-*)` layout is inert without `viewport-fit=cover`, older iOS ignores the manifest `display: standalone`, there is no home-screen title, the status bar colour does not match the app theme, there is no launch image, and the new 180 icon is not in the manifest. For the audience this work targets - iPhone home-screen users - the installed app still looks and behaves like a browser tab.

**Context:** `index.html` sets theme-color `#101713`, status-bar style `black`, and an `apple-touch-icon` of 180x180. `public/manifest.webmanifest` declares display standalone and icons 72 through 512 (no 180). CSS uses `env(safe-area-inset-bottom)` in `app.css` and `to-buy-page.css` and `env(safe-area-inset-top)` in `context-switcher.css`. `verify-build-config.mjs` builds both configurations and inspects emitted assets, so it is the natural regression guard for head tags.

**What to build:** A complete, self-consistent installed-iOS head: `viewport-fit=cover` with correct insets (verify nothing collides with the notch or home indicator), `apple-mobile-web-app-capable` (and `mobile-web-app-capable`), `apple-mobile-web-app-title`, a status-bar/theme choice that matches visually (Background, decision 4), an apple launch-image strategy or a deliberate decision not to ship one, and the 180 icon added to the manifest. The icon file must be committed. Extend `verify-build-config.mjs` with assertions on the emitted `index.html` head tags so this cannot regress silently.

**Open decision:** status bar treatment (Background, decision 4).

**Resolved decision (2026-12-26):** `apple-mobile-web-app-status-bar-style="black-translucent"` with `viewport-fit=cover` and top `env(safe-area-inset-top)` padding, so the status bar shows the app's `#101713` page background with white status text (the app is dark-only in practice). No `apple-touch-startup-image` launch images are shipped: iOS does not derive a launch screen from the manifest, the per-device image matrix is not justified for two users, and the in-app `#101713` startup splash covers boot. See [implementation design](./installed-ios-experience-is-complete-implementation-design.md).

**Blocked by:** None - can start immediately.

- [x] Standalone iOS layout respects top and bottom safe areas with `viewport-fit=cover`.
- [x] Head contains the capable, title, status-bar, and icon metadata consistently; the manifest includes the 180 icon; the icon is committed.
- [x] Launch behaviour is deliberate (image shipped or decision recorded).
- [x] `verify-build-config.mjs` asserts the required iOS head tags in both built configurations.
- [x] `npm test` (including both builds) passes.

## 9. Remove the copy-paste seams this change set introduced

Design: [Remove the copy-paste seams this change set introduced](./remove-the-copy-paste-seams-this-change-set-introduced-implementation-design.md)

**Why:** The review found duplications and one undocumented invariant left by the change set. They are not user-visible failures, but they are where the next bug will hide: the two menu templates must be edited in lockstep and one has no tests; the refresh public surface overlaps; load-state boilerplate is copied across three pages; the `ready` invariant is enforced only by an `@if` in `app.html`; and the readiness, refresh, and update rules are undocumented.

**Context:** Dev and production menu components duplicate `reloadApp()` and the menu-actions markup. `HouseholdContextService` exposes `refreshData()` and `refreshMemberships()` whose callers overlap (after ticket 3, collapse to one contract or document the split). `todo-page`, `calendar-page`, and `todo-detail-page` repeat `loadRevision`/`loading` try/catch logic. `ready` gates only the shell template. There is no feature/spec doc or ADR for readiness, refresh, or the version policy.

**What to build:** Single-sourced menu actions (shared component or shared behaviour) with tests for both builds; a deduplicated load-state pattern (or `resource()`), with a test that a superseded read resolves loading correctly on success and failure; the refresh API collapsed or clearly separated with its contract documented; a regression test protecting the `ready` invariant (routed content cannot act on the transient Personal default); `CONTEXT.md`/ADR updates for the readiness and update rules. No user-visible behaviour changes here.

**Blocked by:** *Show Household changes after a refresh*, *Resume and connectivity re-verify the Household*, and *Refresh and reload are separate menu actions* - this cleans up what those tickets settle.

- [x] Dev and production menus share one implementation of the actions (or have test-verified identical behaviour); the production menu has test coverage.
- [x] One documented refresh contract on `HouseholdContextService`; no overlapping callers.
- [x] One load-state implementation across pages, with success, failure, and superseded-read tests.
- [x] A test or guard documents and enforces the `ready` invariant.
- [x] `CONTEXT.md`/ADR updates landed where the behaviour is canonical; no change where meaning is unchanged.
- [x] `npm test` green; no behaviour change.
