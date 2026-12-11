---
'@objectstack/service-settings': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

fix(branding): the brand colour is named for what it colours, and the sign-in pages follow it

Clause-②: yes (widening: `@object-ui/app-shell` exports `getServedBrandColor`)
Metadata-protocol: none

Setup › Branding's colour read 「主题色」 / "Accent colour", which an owner took for the system's colour; a save that changed nothing in the console then looked broken.

- `@objectstack/service-settings`: the `accent_color` setting is labelled "Browser and sign-in colour" (「浏览器与登录页颜色」, and in every built-in language), its help says what it colours, and it sits after the logo. The key is unchanged, so stored values and the runtime config's `brandColor` keep working.
- `@object-ui/app-shell`: `getServedBrandColor()` answers the brand colour the runtime served, or `undefined` when it served none (`getBrandColor()` keeps its default).
- `@object-ui/console`: the sign-in, sign-up and password pages, which belong to no app, take the served brand colour as their primary colour (button, links, brand tile, glow), lifted for dark mode, with a contrasting text colour. Nothing else is re-coloured, and with no brand colour the pages are unchanged. A colour setting nobody saved now shows an empty swatch instead of black.
