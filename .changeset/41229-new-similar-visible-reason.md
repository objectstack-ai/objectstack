---
'@object-ui/app-shell': patch
---

fix(studio): a disabled "New similar" says why in visible text, not only in a tooltip

Clause-②: no
Metadata-protocol: none

In Studio, the ⋯ menu of a flow and of a permission set offers "New similar". When the reader may not author that item (a `studio.access` reader without `manage_metadata`, or a catalog the platform operator defines), the item is drawn disabled. Its reason used to live only in the item's tooltip, which a disabled menu item never shows: it takes no hover, and a touch screen has none. The reason is now drawn as small muted text under the disabled item, aligned with its label, and the item names that text as its accessible description. The enabled item, its tooltip and every other item in the menu are unchanged. No prop or metadata changed. Nothing to migrate.
