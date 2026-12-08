- [x] To buy page - add button is too thin. Need either more padding or better design
  Fixed 2026-12-08. The add bar is now two rows inside one card: a full-width 56px input, then the
  category select (2/3) and a 56px "Add" button (1/3) beneath it. Chosen after a three-round UI
  prototype (full-width CTA / floating FAB / slim micro-bars / split third / tall column /
  expand-to-add); the split-third layout won because the button is a 106x56 target without turning
  into a full-width slab, and nothing scrolls or floats over the list.