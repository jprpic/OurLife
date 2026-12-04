# Harden Household Continuity and Offline Behavior: Implementation Design

## Context

Personal data is stored in IndexedDB, while Household data is read and written through Supabase. The existing context and list services already own scope selection and persistence. This ticket adds limited read continuity, clear source/status feedback, and recoverable OAuth errors without introducing a general cache framework or changing the data model.

## Module interface

- `HouseholdContextService` remains the active-scope seam. Persist the last validated Household selection with its Household name and account ID. On a network-only membership refresh failure, restore that selection only for the same signed-in account and mark it unverified. Do not expose other cached memberships as switch choices.
- `TodoService.getTodos()`, `TodoService.getTodoSteps(todoId)`, and `ToBuyService.getItems()` return a discriminated read result: `{ source: 'personal' | 'live'; items }` or `{ source: 'cached'; items; cachedAt }`.
- Keep existing mutation methods and their confirmed-result behavior. Household mutations remain live-only and throw the existing `needs-connection` or unavailable-membership errors if they cannot be confirmed.
- Store snapshots in the existing Todo and Shopping IndexedDB stores, keyed by account, Household, and resource. Snapshots are fresh for at most seven days.

## Outcomes

| Situation | Result |
|---|---|
| Personal context, online or offline | Existing IndexedDB Todo, Todo step, and Shopping actions continue. |
| Live Household read succeeds, including an empty result | Return it as live and replace the scoped snapshot and timestamp. |
| Live read has a network failure and a same-account snapshot is at most seven days old | Return it as cached with its original timestamp; identify it as read-only/last updated. |
| Snapshot is missing or expired, or the failure is not a network failure | Show an explicit error and retry path; do not present stale data as success. |
| Membership refresh fails on network and a saved same-account Household exists | Restore only that selection as unverified. Cached reads may display; Household writes fail with needs-connection. |
| Membership refresh succeeds but no longer includes the saved Household | Use Personal and do not display that Household’s cache. |
| Household write is not confirmed | Preserve the draft/list state, show needs-connection, and do not update the cache or claim success. |
| Create/join OAuth or post-OAuth work fails | Keep the user signed in and the continuation available for retry; clear it only after successful completion/acknowledgment. |

## Main path

1. Refresh memberships. A live response validates the saved selection; a network failure may restore only the saved same-account Household as unverified. Otherwise remain in Personal and expose a retryable error.
2. Read Household data from Supabase first. Save successful responses, including empty results. Only a network failure may use a fresh scoped snapshot; a fallback does not refresh its timestamp.
3. Render loading, live, cached, and failed states distinctly. Cached data is visibly labeled and never merged with Personal data.
4. Keep Household mutations remote-first. Update the UI only after confirmation; failed writes preserve current state and drafts.
5. Keep Personal operations and existing create/join continuation services. Add only missing loading, error, and retry presentation.

## Side-effect order and invariants

- Cache keys include account, Household, and resource, so scopes cannot mix. A different or signed-out account cannot restore another user’s selection or cache.
- Only successful live reads refresh snapshots. A live empty result replaces old cached rows; cached fallback never changes its age.
- Do not use cached data to validate or complete mutations. No Household write queue, optimistic update, or automatic retry is added.
- A successful live membership response proving removal takes precedence over any saved selection or cached read.

## Internal seams

- `HouseholdContextService` validates membership and restores the one saved selection after network failure.
- `TodoService` and `ToBuyService` keep their existing IndexedDB stores and own small private snapshot read/write helpers and live-only mutation paths.
- Existing context-switcher, Todo/detail, To-Buy, create/join, and app-shell presentation modules own visible states, retry controls, accessibility, and small-screen safe-area styling.
- Reuse the existing `AuthService` and create/join continuation flow. Add no cache service, generalized UI-state module, port, or new dependency.

## Test seam and matrix

Use the existing service and component specs with `fake-indexeddb` and Supabase fakes.

- Personal Todo, Todo step, and Shopping actions continue to work offline.
- Live rows override cache; live empty results replace it; only network failure uses a snapshot no older than seven days; missing/expired snapshots and non-network errors remain errors.
- Cached reads are isolated by account, Household, and resource; the saved selection restores only for the same signed-in account.
- Household write failures do not change list, draft, or cache and expose an accessible error.
- Successful membership removal and account change prevent cached Household display.
- OAuth failures preserve signed-in state and continuation; retry resumes create/join.
- Loading, cached, and error states are accessible and keyboard usable; verify sheet focus/Escape behavior and safe-area fit on a small viewport.

## Open decisions

None. Offline restoration uses only the last validated selection for the same account, and the cache freshness window is seven days.
