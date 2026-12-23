---
'@object-ui/app-shell': patch
---

fix(console): the open view's name stays readable in a full view bar

Clause-②: no
Metadata-protocol: none

A list's view bar holds the view switcher on its left and the page's buttons on its right, and only the view's name could shrink. At 1280 px with the sidebar open, an object with three toolbar actions left the name no width at all, and the record count was drawn over "View settings".

The bar now measures the name. While the name has less than its full width (or less than 120 px of a longer one), "Import / Export" moves into the bar's ⋯ menu, then the toolbar's buttons do, the last one first; a pinned Import or Export moves there too. The create button always stays, and each button comes back once the bar has room for it. Hovering a name that is cut short shows it whole.
