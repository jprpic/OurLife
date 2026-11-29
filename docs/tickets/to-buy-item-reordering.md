# To-Buy Item Reordering

Status: Implemented.

Add mobile-friendly drag-handle reordering for To-Buy items.

- Items can be reordered within their current category; dragging never changes the category.
- The stored IndexedDB array order is canonical; reordering a category updates its items in place within that array.
- Existing items keep their current order without a backfill or migration.
- Newly added items are prepended and appear at the top of their category.
- Drag handles support pointer input and keyboard reordering.
