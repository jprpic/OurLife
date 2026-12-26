# Implementation Design: App updates apply on launch and resume

Source ticket: [App updates apply on launch and resume](./readiness-refresh-and-updates.md#2-app-updates-apply-on-launch-and-resume)

## Context

`AppUpdateService.reloadApp()` already checked for an update, activated it, and reloaded through the `APP_RELOAD` seam, but only the manual "Reload app" menu row called it. Nothing subscribed to `SwUpdate.versionUpdates` or `SwUpdate.unrecoverable`, nothing checked for updates at startup or on resume, and `provideServiceWorker` used `registrationStrategy: 'registerWhenStable:30000'`, which races `ApplicationRef.whenStable()` against a 30 s timer that the 1 s page clocks can win. An installed iOS app resumed from the app switcher has no navigation, so ngsw never re-checked and the old version could keep running.

The chosen product rule is **automatically apply a ready update**: check on launch and on every return to the foreground, activate and reload as soon as a version is ready, and reload on unrecoverable worker state. There is no visible update affordance. See [ADR 0002](../adr/0002-auto-reload-ready-service-worker-updates.md).

## Module interface

### 1. Update monitoring in `AppUpdateService` (`src/app/services/app-update.service.ts`)

`AppUpdateService` becomes the single owner of automatic update behaviour, activated when it is constructed:

- If `SwUpdate` is absent or `SwUpdate.isEnabled` is false, the constructor returns immediately: no subscriptions, no listeners, no checks, and no errors.
- Otherwise it subscribes to `versionUpdates` (acting only on `VERSION_READY`) and `unrecoverable`, both cleaned up with `takeUntilDestroyed(destroyRef)`.
- It listens for `visibilitychange` on `document` and checks only when `document.visibilityState === 'visible'`; the listener is removed on destroy.
- It schedules a startup update check.

Private flow:

```text
checkForUpdate():
    if swUpdate is absent or disabled: return
    try:
        if await swUpdate.checkForUpdate():     # resolves true only after download + ready
            await applyReadyUpdate()
    catch: ignore                               # offline / unsupported; retried on next trigger

applyReadyUpdate():
    if swUpdate disabled, activating, or reloadRequested: return
    activating = true
    try:
        if await swUpdate.activateUpdate():
            requestReload()
    catch: ignore                               # stay on current version; no reload
    finally: activating = false

requestReload():
    if reloadRequested: return
    reloadRequested = true
    reload()                                    # APP_RELOAD

reloadApp():                                    # manual menu action, unchanged contract
    if swUpdate enabled:
        try:
            if await swUpdate.checkForUpdate():
                await swUpdate.activateUpdate()
        catch: ignore
    requestReload()
```

`reloadApp()` keeps the existing manual behaviour: it reloads even when the check or activation fails, and routes the final reload through `requestReload()` so overlapping automatic reload requests cannot double-reload.

### 2. Startup wiring (`src/app/app.config.ts`)

- `provideServiceWorker('ngsw-worker.js', { enabled: !isDevMode(), registrationStrategy: 'registerImmediately' })`. `registerImmediately` resolves the readiness promise without waiting for `ApplicationRef.whenStable()` or the 30 s timer, so registration is not delayed by the 1 s page clocks.
- `provideAppInitializer(() => { inject(AppUpdateService); })` constructs the service during bootstrap, independent of the context readiness gate that hides the shell (and therefore the menu) behind `context.ready()`.

## Outcomes

| Situation | Result |
| --- | --- |
| App starts with an update ready | Startup check returns true → `activateUpdate()` → reload through `APP_RELOAD`; the first screen served is the new version. |
| App starts with no update | Startup check resolves false; nothing else happens. |
| App returns to the foreground (`visibilitychange` → visible) | Update check runs. Hidden transitions do not check. |
| Resumed check finds a ready update | `activateUpdate()` → reload. |
| A `VERSION_READY` event arrives while the app is open | `activateUpdate()` → reload. |
| Non-ready version events (`VERSION_DETECTED`, `VERSION_INSTALLATION_FAILED`, `NO_NEW_VERSION_DETECTED`) | Ignored. |
| `activateUpdate()` resolves false | No reload (avoids a reload loop when no version is ready). |
| Worker reports an unrecoverable state | Reload once. |
| Overlapping triggers or events | At most one activation in flight and at most one reload per page lifetime. |
| Check or activation rejects | Contained; no unhandled rejection, no reload on activation failure. |
| Service worker disabled or absent | No subscriptions, no listeners, no checks, no errors; manual reload still reloads. |
| Manual "Reload app" | Existing contract preserved: check, activate when ready, reload regardless; the menu split belongs to ticket 4. |

## Side-effect order and invariants

- `activateUpdate()` always runs before `reload()`, and only an activation result of `true` leads to an automatic reload.
- `activating` prevents overlapping `VERSION_READY` events or a startup check resolving while an event-driven activation is in flight from calling `activateUpdate()` twice.
- `reloadRequested` is never reset: a real reload replaces the document, and in tests the mocked reload proves no reload loop can start.
- An activation failure never triggers a reload; otherwise a version that cannot be activated could bounce the page forever. A later launch, resume, or version-ready event retries.
- Automatic update checks do not depend on the app shell being ready; the service is injected in an app initializer.
- No page, `HouseholdContextService`, sync engine, or menu code changes are needed for this ticket.

## Internal seams

- `SwUpdate` is the single external seam; tests provide a mock with `isEnabled`, `checkForUpdate`, `activateUpdate`, and `Subject`s for `versionUpdates`/`unrecoverable`.
- `APP_RELOAD` remains the reload seam.
- `document.visibilityState` and `visibilitychange` are the resume seam.

## Test seam and matrix

`src/app/services/app-update.service.spec.ts` (21 tests):

| Scenario | Assertion |
| --- | --- |
| Startup | `checkForUpdate` called once on service construction. |
| Startup check finds a ready update | `activateUpdate()` runs before `reload()`; reload once. |
| Return to foreground | Hidden transition does nothing; visible transition calls `checkForUpdate` once. |
| Resumed check finds a ready update | `activateUpdate()` then reload. |
| `VERSION_READY` event | `activateUpdate()` then reload. |
| Non-ready version events | No activation, no reload. |
| Activation returns false | Activation attempted, no reload. |
| Unrecoverable worker state | Reload once. |
| Overlapping `VERSION_READY` + unrecoverable | Activation once, reload once. |
| Startup check and `VERSION_READY` overlap | Activation once, reload once. |
| Startup check rejects | Contained, no activation, no reload. |
| Activation rejects twice | Contained, no reload loop. |
| Resumed check rejects | Contained, no reload. |
| Service worker disabled | No check, no subscriptions, no reload. |
| Service worker absent | Construction and visibility events throw nothing; no reload. |
| Manual reload (existing six cases) | Check/activate/reload behaviour and failure handling preserved; startup check isolated in test setup. |

## Resolved decisions

- **New-version UX**: reload immediately when a version becomes ready; no visible update affordance (user decision, 2026-12-26). The app has two users who deploy while idle, so losing unsaved drafts to an update reload is acceptable; ticket 4 separately decides reload-with-drafts for the manual action.
- **Activation failure**: never reload, to avoid a reload loop; check for updates again on the next launch or resume.
- **Unrecoverable state**: reload immediately without attempting activation.
- **Registration**: `registerImmediately`, because `registerWhenStable:30000` races against a 30 s timer that the 1 s page clocks can win.
- No blocking decision remains.
