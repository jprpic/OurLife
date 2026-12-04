# Share the Shopping List in a Household: Implementation Design

## Context

The existing `ToBuyService` is IndexedDB-only, while `ToBuyPageComponent` already provides global category-selected entry, category drawers, checking, clearing, and category-local reorder. The Household schema already has `category_id`, `position`, and `checked` columns with category validation and member RLS in the Household foundation migration.

Extend the existing service and page rather than creating a parallel Household shopping UI. The active context selects the data source; Personal behavior remains local.

## Module interface

Keep the existing `ToBuyService` interface and `Promise<ShoppingItem[]>` results:

- `getItems()`
- `addItem(title, categoryId)`
- `reorderItems(categoryId, orderedItemIds)`
- `toggleChecked(id)`
- `clearChecked()`

In Household context, methods use the existing authenticated Supabase client and verify the active Household is still in `HouseholdContextService.memberships()` before accessing data. Missing membership reconciles that membership away and fails without issuing a list operation.

Household failures throw a `ShoppingDataError` with an explicit `needs-connection` or `unavailable-membership` reason. Household reads are live-only; a failed read is an error, not an empty list or a cached success. Keep current Personal IndexedDB behavior and existing blank-title handling.

## Outcomes

| Situation | Result |
|---|---|
| Personal is active | Read and mutate only IndexedDB; existing behavior is preserved. |
| Household is active and membership is valid | Read and mutate only that Household's shopping rows. |
| Context changes | The page reloads the newly selected source; old-scope items are not shown as the new scope's data. |
| Item is added from global entry | Persist the selected `categoryId`; capitalize the first letter as today; clear the draft and open that category only after confirmed success. |
| Item is checked or unchecked | Persist the new checked state, then update the displayed list after confirmation. |
| Items are reordered | Accept only the complete, duplicate-free set of IDs in that category; persist positions without changing category assignments. |
| Checked items are cleared | Delete only checked rows for the active Household; no checked rows is a successful no-op. |
| Household read or write fails | Show a needs-connection error; do not report success or discard the draft. |
| Membership is no longer available | Reconcile the context and report unavailable membership; do not fall back to mutating Personal data for that action. |
| Reorder input is incomplete or crosses categories | Reject before writing. |

Household ordering uses `position` ascending, with `created_at` descending as a stable tie-breaker. New items receive position `0`, preserving the existing “new items first” behavior. The category remains an immutable assignment for this workflow; drawers only display items and do not create or reassign them.

## Main path

1. `ToBuyPageComponent` observes the active context and loads items through the existing `ToBuyService`; it clears or marks old data stale while loading and ignores responses from an earlier context.
2. In Personal, the service uses its existing IndexedDB implementation.
3. In Household, the service validates membership, then queries `shopping_items` scoped by `household_id`, ordered by category, position, and creation time.
4. Add, check/uncheck, and clear use RLS-protected table operations scoped to the active Household. The page applies returned/confirmed state only after success.
5. Reorder validates the exact category item set, calls one transactional `reorder_household_shopping_items` function, then reloads the confirmed list.
6. On failures, the page keeps the draft and authoritative prior list state, restores any reorder preview, and presents an accessible error. Reorder announcements indicate success only after persistence.

## Side-effect order and invariants

- Do not copy, merge, or mirror rows between IndexedDB and Supabase.
- The selected category is saved at creation and never inferred from title or altered by reorder.
- Household operations always include the active `household_id`; RLS remains authoritative.
- Do not optimistically claim Household writes succeeded. Reorder is one database transaction so a failed multi-row update cannot leave a partial order.
- Context changes invalidate pending loads so a slow response cannot replace the newly selected scope's list.
- No offline queue, cache, or automatic retry is introduced.

## Internal seams

- `ToBuyService` owns scope routing, active-membership validation, Supabase row mapping, ordering, and mutation confirmation. Keep its caller-facing methods stable.
- Add a narrowly scoped SQL function for atomic category reorder; validate that the submitted IDs are a complete set belonging to the requested Household and category before assigning positions.
- `ToBuyPageComponent` owns context-triggered loading, pending/error display, and restoring UI state after a failed action. Preserve the existing global entry and drawer presentation; do not add drawer creation controls or a separate Shopping presentation component.

## Test seam and matrix

Test service behavior through `ToBuyService`, page behavior through the existing `ToBuyPageComponent` tests, and reorder authorization/transaction behavior with pgTAP.

- Existing Personal IndexedDB add, prepend, category-local reorder, check, and clear behavior remains intact.
- Household add persists the selected category and maps returned rows correctly; category assignment remains stable.
- Household reads are scoped and correctly ordered; a failed read is not represented as an empty successful list.
- Reorder accepts a complete category set, rejects duplicates/missing/cross-category IDs without writing, and updates only positions.
- Check/uncheck and clear affect only the active Household; clear with no checked items is a no-op.
- Offline/error responses show a visible failure and do not clear the add draft or announce a successful reorder.
- Missing membership triggers reconciliation and prevents database operations.
- Switching context reloads only that source and a delayed old-context read cannot overwrite current items.
- pgTAP verifies reorder cannot affect another Household/category, rejects invalid ID sets, and rolls back on failure.

## Open decisions

None. The ticket and current To-Buy behavior provide enough direction; the design preserves the existing new-items-first ordering and uses atomic reorder to avoid partial Household ordering.
