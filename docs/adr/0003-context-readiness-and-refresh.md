# Context Readiness and Refresh

Gate the app shell on a bounded Household-context readiness step, and route every refresh trigger through one bounded refresh orchestration that re-verifies membership before synchronizing Household data.

## Decisions

- **Readiness gate**: the header, menu, navigation, and router outlet mount only when `HouseholdContextService.ready()` is true (`app.html`). A saved Household is restored as `unverified` and readiness waits a bounded time for the first membership verification so the shell opens with the verified Household, Personal (when verification rejects it), or the saved Household as unverified when offline. If auth restoration or the first verification stalls past the bound, the startup surface offers Retry and Continue with saved data instead of waiting forever. The route outlet never mounts against the transient Personal default; a regression test in `app.spec.ts` guards this invariant.
- **Single loading surface at startup**: the startup splash stays over a hidden shell until the first routed page read settles (bounded), reported through `StartupLoadingService`, so startup shows one loading surface instead of a splash followed by a page placeholder.
- **One refresh contract**: `HouseholdContextService.refreshData()` is the refresh path for every passive and manual trigger (returning to the foreground, regaining connectivity, and the menu's **Refresh data** action). It re-verifies membership, then synchronizes every verified Household (or the saved Household while unverified), shares one in-flight pass across overlapping triggers, is bounded by `HOUSEHOLD_REFRESH_TIMEOUT_MS`, and resolves without rejecting. `refreshVersion` increments when the active Household's sync settles.
- **Separate membership verification**: `HouseholdContextService.refreshMemberships()` is the explicit membership-list contract used by startup, the context sheet, and write-flow retries. It starts a background sync, never awaits sync, and never increments `refreshVersion`. Callers do not combine the two contracts.
- **Silent in-place page updates**: pages keep the status-only `syncVersion` merge for local write settlements, and silently re-read on `refreshVersion` through a shared `LoadState` latest-read-wins guard so remote changes render in place without a loading state, without disturbing drafts, selection, grouping, drawers, or an open removal window. Superseded reads (by a newer read, a context change, or a local write) never apply data or clear loading.
- **Version updates**: ready service-worker updates auto-reload per [ADR 0002](./0002-auto-reload-ready-service-worker-updates.md); the menu keeps an on-demand **Reload app** action that does not refresh first.

## Guardrails

- Readiness never blocks forever: startup verification and reload cover windows are bounded and recoverable.
- Routed content cannot mount before `ready`; enforced by the canary-route test in `app.spec.ts`.
- Refresh is deduped and bounded; failures are contained and keep visible data.
- Local write settlements never bump `refreshVersion` and never go through the full re-read path.
- No realtime channel is introduced: freshness comes from startup, resume, connectivity return, and manual refresh.

## References

- [Context readiness, refresh, and app updates](../tickets/readiness-refresh-and-updates.md)
- Design handoffs: [show Household changes after a refresh](../tickets/show-household-changes-after-a-refresh-implementation-design.md), [resume and connectivity re-verify the Household](../tickets/resume-and-connectivity-re-verify-the-household-implementation-design.md), [startup readiness always resolves and never double-loads](../tickets/startup-readiness-always-resolves-and-never-double-loads-implementation-design.md), [remove the copy-paste seams this change set introduced](../tickets/remove-the-copy-paste-seams-this-change-set-introduced-implementation-design.md)
- Domain rules in [CONTEXT.md](../../CONTEXT.md): Startup context, Household rename, Refresh.
