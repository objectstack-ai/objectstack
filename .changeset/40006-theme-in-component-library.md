---
'@object-ui/components': patch
'@object-ui/console': patch
'@object-ui/app-shell': patch
'@object-ui/runner': patch
'@object-ui/cli': patch
---

feat(components): the component library's own theme carries the console's look, and the console's stylesheet overrides no component

Clause-②: no
Metadata-protocol: none

Who sees it: anyone rendering `@object-ui/components` with only the library stylesheet (it now looks like the console), and console users, for whom the look stays the same except where noted below (objectstack-ai/objectstack#40006).

- **Baseline tokens in the library sheet.** `packages/components/src/index.css` now carries the radius scale (`--radius` 0.875rem, `--radius-md` 0.5rem, `--radius-sm` 0.375rem), the neutral light and dark palette, an input border equal to every other border, an opaque sidebar grey (light `240 12% 97.2%`, the colour the translucent sidebar showed; dark `240 6% 11%`), the system UI body font with its tracking, thin scrollbars drawn from `--muted-foreground`, a selection wash of `--primary`, and one overlay elevation token, `--shadow-overlay` (utility `shadow-overlay`). The library sheet's own `--radius-lg: 0.75rem` and `Inter` stack are gone, so `rounded-lg` follows `--radius` as in the console.
- **The primitives carry their own look**, as declared patches (`scripts/shadcn-local-patches.mjs`): the checkbox is a 4px-corner square; the drawer and the side sheet dim the page with `DRAWER_OVERLAY_SURFACE` (35% black, no blur) instead of 80% black; the bottom drawer has a 1.25rem top corner; popover, hover card, select, context menu and dropdown menu draw `shadow-overlay`. `cn` knows `shadow-overlay` as a shadow, so a call site's own `shadow-*` still replaces it.
- **The console sheet** keeps its base token block (the same baseline, held equal to the library's by a test), its `@source` lines and its navigation rule. The "iOS theme" layer is deleted: no frosted top bar or sidebar (both opaque), no global popper shadow, no press-shrink on buttons, no forced green switch (switches use the primary colour), no slider-thumb override, no class-list-keyed drawer backdrop. A test refuses `!important` and any `[role=` / `[data-radix-` selector in that sheet.
- **The brand accent** (`--primary`, `--ring`, `--sidebar-primary`, `--sidebar-ring`) is defined once per mode, in the console's base token block; its colour is unchanged (iOS blue).
- `@object-ui/app-shell`: the press-shrink rule on shadcn buttons (`scale(0.97)`) is removed. `@object-ui/runner` and the `@object-ui/cli` app template declare `--shadow-overlay` in their `@theme`, so the library's menus keep an elevation there.
