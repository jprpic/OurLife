# Implementation Design: Installed iOS experience is complete

Source ticket: [Installed iOS experience is complete](./readiness-refresh-and-updates.md#8-installed-ios-experience-is-complete)

## Context

The change set added an `apple-mobile-web-app-status-bar-style` of `black` and a 180x180 `apple-touch-icon` to `index.html`, but the installed-iOS experience was still incomplete:

- `viewport` had no `viewport-fit=cover`, so every existing `env(safe-area-inset-*)` rule was inert. With `black-translucent` the page extends under the status bar and the notch, so the shell also needed top inset padding.
- No `apple-mobile-web-app-capable`, `mobile-web-app-capable`, or `apple-mobile-web-app-title` metadata. Older iOS ignores the manifest `display: standalone` and requires the `apple-mobile-web-app-capable` meta tag to launch without browser chrome and show the home-screen title.
- The `black` status bar is a pure black band separated from the app's `#101713` page background.
- The 180x180 icon file was committed and linked from `index.html`, but missing from `manifest.webmanifest`.
- No launch-image decision was recorded.

## Resolved decisions

- **Status bar**: `apple-mobile-web-app-status-bar-style` is `black-translucent` with top safe-area padding (user decision, 2026-12-26). The page extends under the status bar, the bar shows the app's `#101713` page background with white status text, and the shell, startup splash, and sheets pad clear of the notch. The app is dark-only in practice: light-theme tokens exist in `styles.css` but no user-facing control sets `data-theme`, so white status text is safe.
- **Launch images**: ship none (user decision, 2026-12-26). iOS does not generate a launch screen from the web manifest; `apple-touch-startup-image` requires a per-device size matrix. The app paints its own `#101713` startup splash on boot, and the audience is two users, so the maintenance cost is not justified. If a white flash is ever observed on device, startup images can be added then.

## Changes

### `src/index.html`

| Tag | Value |
| --- | --- |
| `meta[name=viewport]` | `width=device-width, initial-scale=1, viewport-fit=cover` |
| `meta[name=theme-color]` | `#101713` |
| `meta[name=mobile-web-app-capable]` | `yes` |
| `meta[name=apple-mobile-web-app-capable]` | `yes` |
| `meta[name=apple-mobile-web-app-title]` | `OurLife` |
| `meta[name=apple-mobile-web-app-status-bar-style]` | `black-translucent` |
| `link[rel=apple-touch-icon]` | `sizes="180x180"`, `href="icons/icon-180x180.png"` (file already committed) |

### `public/manifest.webmanifest`

- Adds the committed `icons/icon-180x180.png` entry (`sizes: 180x180`, `type: image/png`, `purpose: any`) between the 152 and 192 icons.

### Safe-area layout (`src/app/app.css`)

- `.app-shell` padding becomes `calc(28px + env(safe-area-inset-top)) 20px calc(108px + env(safe-area-inset-bottom))`, so the header clears the notch/status bar and the fixed bottom navigation clears the home indicator.
- `.app-startup` padding becomes `calc(24px + env(safe-area-inset-top)) 24px calc(24px + env(safe-area-inset-bottom))`, so the splash and recovery actions clear the notch and home indicator.
- Existing insets kept as they were: `.bottom-nav` (bottom), `.undo-bar` and `.clear-button` in `to-buy-page.css` (bottom), `.context-sheet` (bottom) and `.sheet-backdrop` (top) in `context-switcher.css`.
- Other surfaces (account menu panel, pages, drawers) are laid out inside `.app-shell`, so the shell's insets cover them. No fixed or sticky element sits at the top outside the shell.

### Regression guard (`verify-build-config.mjs`)

`verifyInstalledIosHead()` runs for both the `development` and `production` builds and asserts, against the emitted `index.html` (attribute order independent):

- Each required `<meta name=... content=...>` pair listed above is present in `<head>`.
- The `apple-touch-icon` link has `sizes="180x180"` and an `href` ending in `icons/icon-180x180.png` (tolerating the production `baseHref` prefix), and the icon file is emitted.
- The emitted `manifest.webmanifest` lists the 180x180 icon and every manifest icon file was emitted.

## Outcomes

| Situation | Result |
| --- | --- |
| Installed from Add to Home Screen | Launches standalone without browser chrome, titled "OurLife", with the 180 icon and the `#101713` theme colour. |
| Notched iPhone, portrait | Shell header and startup content clear the status bar/notch; bottom navigation, undo bar, clear button, and sheets clear the home indicator. |
| `black-translucent` status bar | White status text over the app's `#101713` page background with no black band. |
| Launch | No `apple-touch-startup-image` links; the in-app startup splash renders on `#101713`. Decision recorded in this document and the ticket. |
| Head metadata or manifest icon regresses | `npm run test:build-config` fails in both configurations. |

## Test seam and matrix

`verify-build-config.mjs` is the seam; it builds both configurations and inspects emitted assets.

| Scenario | Assertion |
| --- | --- |
| Development build head | Required metas and 180 apple-touch-icon link present; icon emitted; manifest lists 180 icon; all manifest icons emitted. |
| Production build head | Same assertions with `baseHref: /OurLife/`. |
| Missing viewport-fit / capable / title / status-bar meta | Build-config verification fails naming the missing tag (confirmed failing before the `index.html` change). |
| Manifest missing 180 icon | Build-config verification fails naming the manifest icon. |

No Vitest changes: jsdom does not evaluate `env(safe-area-inset-*)`, and the ticket places the head-tag guard in `verify-build-config.mjs`. `CONTEXT.md` is unchanged because no domain term or rule changed.
