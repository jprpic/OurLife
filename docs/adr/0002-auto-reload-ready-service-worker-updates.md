# Auto-Reload Ready Service-Worker Updates

Check for a service-worker update when the app starts and whenever it returns to the foreground, and when a new version is ready (or the worker reports an unrecoverable state), activate it and reload the document immediately. There is no "Update available" affordance.

This keeps the installed app on the deployed version without user action, which matters most for iOS home-screen users who have no browser reload and where an app resumed from the switcher performs no navigation that would trigger an ngsw update check. The trade-off is that an update can discard unsaved drafts and trigger a pending shopping-item removal; this is accepted because the app has two users who deploy while the app is idle. The manual **Reload app** action follows the same rule and discards unsaved drafts silently (decided with ticket 4 on 2026-12-26). The alternative of applying updates only while hidden or showing a persistent reload affordance was considered and rejected as more complexity than the two-user deployment model needs.

Guardrails: update failures are contained; an activation failure never reloads (avoiding a reload loop); at most one activation is in flight and at most one reload is requested per page lifetime; with the service worker disabled or absent, no update work runs. The manual Reload action remains as an on-demand path.
