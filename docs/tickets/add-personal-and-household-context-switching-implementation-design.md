# Add Personal and Household Context Switching: Implementation Design

## Context

Add a compact context control beside the app title and a mobile-safe sheet for Personal and valid Household memberships. The app must keep opening directly to To-Do, with no authentication gate or extra bottom-navigation destination.

The current To-Do and To-Buy pages call local IndexedDB services directly. For this ticket, context selection and state are added, but list source dispatch remains as-is. The [Share Todo and Todo Steps in a Household](./tickets.md#share-todo-and-todo-steps-in-a-household) ticket owns binding Todo and Todo step operations to the active context; [Share the Shopping List in a Household](./tickets.md#share-the-shopping-list-in-a-household) owns the same for Shopping items. No records are copied or merged.

## Module interface

`HouseholdContextService` is the state seam. It exposes:

- A discriminated active context: Personal or `Household { id, name }`.
- The available Household memberships and loading/error state.
- `refreshMemberships()` to load the signed-in account's memberships.
- `selectContext(Personal | Household id)` to change the active context.

Household selection is accepted only for a currently loaded membership. Selection returns an explicit result: selected, unavailable, or persistence failure. An unavailable ID does not change active state or persistence. A persistence failure is surfaced and does not report a successful switch.

Memberships are read under the current Supabase session and authorized by existing row-level security. Persist only the selected Household ID in local storage; selecting Personal removes it. No create, join, or sign-in behavior is added here.

A standalone `ContextSwitcherComponent` owns the title-adjacent control and sheet; the app shell only hosts it. Use a semantic modal dialog styled as a bottom sheet, with a labelled trigger and dialog, Escape dismissal, focus handling, scrollable choices, and safe-area spacing. Keep the existing three navigation destinations.

## Outcomes

| Situation | Result |
|---|---|
| New or signed-out user | App opens on To-Do in Personal without a prompt; the sheet offers Personal only. |
| Signed-in user with no memberships | Personal remains active; the sheet offers Personal only. |
| Persisted Household ID matches a fetched membership | Restore that Household after membership validation. |
| Persisted ID is absent after a successful membership fetch | Use Personal and clear the stale ID. |
| Membership fetch fails | Keep Personal active, expose a visible error and retry path, and retain the saved ID for a later retry. |
| User selects an available Household | Persist its ID, then activate it; no data is touched. |
| User selects Personal | Remove the saved ID, then activate Personal. |
| User selects an unavailable Household or persistence fails | Do not partially switch; report an explicit failure. |
| Sign-out or account change | Immediately use Personal, then load only the current account's memberships; restore a saved ID only if that account validates it. |
| Household is active in this ticket | Existing list pages remain unchanged and locally backed, as deferred; Household list adapters are subsequent work. |

## Main path

1. Start the existing To-Do route immediately with Personal active; do not wait on authentication or membership loading.
2. Once authentication is initialized, fetch the signed-in account's memberships. On auth change, invalidate prior in-flight results so an older response cannot overwrite the current account's state.
3. After a successful fetch, validate the persisted Household ID against those memberships; restore it only on a match, otherwise clear it and remain in Personal.
4. Refresh memberships on auth changes and when the sheet opens. Choosing an option validates it against the current list, persists the selection, and updates the active context. Surface fetch and persistence errors in the sheet with a retry action for fetch failures.

## Side-effect order and invariants

- Membership reads are the only Supabase effect; this ticket performs no Household writes.
- Validate membership before restoring or selecting Household. A successful fetch proving membership absent is authoritative; a failed fetch is not proof of revocation.
- Persist before changing in-memory selection, so a failed storage operation cannot report a successful switch.
- Selection never reads, writes, migrates, copies, or merges IndexedDB records. Personal remains the initial/default context; list service dispatch is explicitly deferred.
- Never let an outdated membership response overwrite state for a newer auth session.

## Internal seams

Keep orchestration in `HouseholdContextService`, with private phases for membership loading, persisted-selection validation, and applying a selection. Reuse the app's configured Supabase client rather than creating a second auth session/client. The standalone context-switcher component handles presentation and accessibility only. Do not add a DI port for a single membership-query implementation or change list services in this ticket.

## Test seam and matrix

Test the public context-service state/actions and the app-shell/switcher integration. Cover:

- Personal startup with authentication unresolved and when signed out.
- Available memberships and active-context labels.
- Household switching and persistence.
- Valid selection restoration and stale-membership fallback.
- Fetch failure preserving Personal and the saved ID, with a visible retry path.
- Persistence and invalid-selection failures without partial state changes.
- Sign-out/account-change fallback and stale-response handling.
- Sheet accessible naming, Escape/focus behavior, and exactly three bottom-navigation destinations.

Keep tests for Household list source dispatch out of this ticket; the two downstream list tickets own those tests and integrations.

## Open decisions

None. List-page integration is deferred per the approved scope.
