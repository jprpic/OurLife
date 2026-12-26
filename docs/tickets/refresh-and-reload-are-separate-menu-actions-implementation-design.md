# Implementation Design: Refresh and reload are separate menu actions

Source ticket: [Refresh and reload are separate menu actions](./readiness-refresh-and-updates.md#4-refresh-and-reload-are-separate-menu-actions)

## Context

The account menu's single **Reload app** row does two unrelated jobs: it awaits `HouseholdContextService.refreshData()` while showing "Reloading…", and then calls `AppUpdateService.reloadApp()`. The subsequent document reload re-boots the app, which verifies and syncs anyway, so the refresh work is wasted. A slow network leaves the row disabled until the refresh pass settles, and the row is the only refresh affordance an installed iOS user has.

The refresh contract settled by ticket 3 is already bounded (`HOUSEHOLD_REFRESH_TIMEOUT_MS`, 10 s), shares one in-flight pass, re-verifies membership, synchronizes Households, and resolves rather than rejecting on failure. On a network verification failure it leaves the existing offline message in `HouseholdContextService.error` (`Could not verify Household membership. Showing saved data only.`) and keeps the saved Household usable; non-network verification failures set `Could not load Household memberships.`. The manual update path from ticket 2 (`AppUpdateService.reloadApp()`) checks for an update, activates it when ready, and reloads through `APP_RELOAD`.

The dev and production builds use two components/templates with the same selector (`account-menu` and `account-menu.production`, switched by `fileReplacements`), so both must expose the same menu actions. Only the dev component has a spec today.

The user resolved ticket 4's open product decision on 2026-12-26: **Reload app discards unsaved drafts silently**. No confirmation is added, consistent with the automatic update reload policy in [ADR 0002](../adr/0002-auto-reload-ready-service-worker-updates.md).

## Module interface

### 1. Two menu rows in both `AccountMenuComponent` variants

`src/app/components/account-menu/account-menu.ts` and `account-menu.production.ts` (and their templates) each gain the same `.menu-actions` block:

- **Refresh data** (`data-menu-action="refresh"`, icon, label `Refresh data` / `Refreshing…` while busy).
- **Reload app** (`data-menu-action="reload"`, icon, label `Reload app` / `Reloading…` while busy).
- A `role="alert"` `.menu-error` line beneath the refresh row when a refresh reports a failure.

Both components keep their existing account-section differences (local password sign-in in development only). The menu actions themselves are identical in both.

### 2. Refresh data

```text
refreshData():
    if refreshing: return                     # ignore repeat taps
    refreshing = true
    refreshError = ''
    try:
        await context.refreshData()           # bounded by ticket 3; no reload/navigation
        refreshError = context.error() ?? ''  # surface existing connection/membership message
    catch:
        refreshError = 'Could not connect to Household data.'
    finally:
        refreshing = false                    # always re-enables the row
```

- Does not call `AppUpdateService.reloadApp()` and does not navigate.
- Does not alter any page state; the refresh orchestration and page re-reads (ticket 1) preserve drafts, selection, and visible data.
- A rejected promise is contained so the row never stays disabled; the existing page connection message `Could not connect to Household data.` is shown.
- When the refresh resolves but the context reports an error (the normal offline failure path), that existing context message is shown.

### 3. Reload app

```text
reloadApp():
    if reloading: return                      # ignore repeat taps
    reloading = true
    try:
        await updates.reloadApp()             # ticket 2: check → activate → APP_RELOAD
    finally:
        reloading = false                     # only reached when reload returns (tests)
```

- Does not call `context.refreshData()`; the boot sequence verifies and syncs.
- Unsaved drafts and an open to-buy removal window are discarded silently (agreed rule).

### 4. Error reset

`toggleMenu()` clears both the account error and the refresh error, matching the existing behaviour.

## Outcomes

| Situation | Result |
| --- | --- |
| Open the menu | Both **Refresh data** and **Reload app** rows render in dev and production. |
| Tap **Refresh data** | `HouseholdContextService.refreshData()` runs once; the row shows `Refreshing…` and is disabled until it settles; no reload or navigation occurs. |
| Refresh in progress, tap Refresh data again | Ignored; one refresh pass only. |
| Refresh succeeds with no context error | Row re-enables (`Refresh data`), no error line; page content was never disturbed. |
| Refresh resolves with a context error (offline verification or membership failure) | Row re-enables; the existing context error message is shown in the menu alert; visible data stays. |
| Refresh rejects | Row re-enables; `Could not connect to Household data.` is shown; no reload occurs. |
| Tap **Reload app** | `AppUpdateService.reloadApp()` runs once; the row shows `Reloading…` and is disabled; `context.refreshData()` is not called. |
| Reload with unsaved drafts or an open removal window | Reload proceeds; drafts/removal window are discarded (agreed rule). |
| Repeat taps while reloading | Ignored. |
| Reload resolves (in tests) | Row re-enables (`Reload app`). |
| Signed out | Refresh resolves without queries or sync; no error; rows re-enable. |
| Service worker disabled/absent | Reload still reloads through `AppUpdateService.reloadApp()`; nothing throws. |

## Side-effect order and invariants

- The two actions are independent: **Refresh data** never reloads; **Reload app** never refreshes.
- Both busy flags are reset in `finally`, so neither row can remain permanently disabled after success, failure, or a rejected promise.
- Busy flags are per-action; one action being busy does not disable the other row.
- `refreshData()` remains bounded by `HouseholdContextService` (10 s) and never rejects; the menu catch is defensive and reports the existing connection message.
- No page, service, sync-engine, update, or `CONTEXT.md` change is needed; the menu only consumes existing signals and methods.
- `account-menu.ts` and `account-menu.production.ts` (and their templates) stay in lockstep for the actions.

## Internal seams

- `AuthService` `initialized()`/`user()` signals and sign-in methods (existing).
- `AppUpdateService.reloadApp()` mocked in tests.
- `HouseholdContextService.refreshData()` and `HouseholdContextService.error()` mocked in tests.
- Menu DOM: `.menu-trigger`, `.menu-row[data-menu-action="refresh"]`, `.menu-row[data-menu-action="reload"]`, `.menu-error[role="alert"]`.
- No new services, tokens, or constructor dependencies.

## Test seam and matrix

`src/app/components/account-menu/account-menu.spec.ts` (development component) and a new `src/app/components/account-menu/account-menu.production.spec.ts` (production component) use the same mock providers (`AuthService`, `AppUpdateService`, `HouseholdContextService` including an `error` signal).

| Scenario | Assertion |
| --- | --- |
| Menu opens with both actions | Refresh data and Reload app rows present; accessible menu label preserved. |
| Refresh data | `refreshData` called once; row disabled and `Refreshing…` while pending; no `reloadApp`; row re-enables on success. |
| Repeat refresh tap | `refreshData` called once. |
| Refresh failure (rejection) | Row re-enables; connection message alert; no reload. |
| Refresh context error | Existing context error message shown; no reload. |
| Reload app | `reloadApp` called once; row disabled and `Reloading…`; `refreshData` not called; repeat tap ignored; row re-enables when the call settles. |
| Existing sign-in/sign-out, error, and menu-close behaviours | Unchanged and green. |

## Resolved decisions

- **Reload with unsaved drafts**: discard silently (user decision, 2026-12-26). No draft-awareness seam or confirmation UI is added; consistent with the automatic update policy in ADR 0002.
- **Failure reporting**: surface the existing `HouseholdContextService.error` message after a refresh; if the refresh promise rejects unexpectedly, show the existing page connection message `Could not connect to Household data.`.
- **Two builds**: keep the duplicated dev/production components in lockstep for this ticket and cover both with specs; single-sourcing the menu implementation belongs to ticket 9.
