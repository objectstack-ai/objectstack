---
'@object-ui/components': patch
'@object-ui/console': patch
---

fix(components): the selected sidebar row is a neutral gray, with no brand bar or brand text

Clause-②: no
Metadata-protocol: none

Who sees it: everyone using the left sidebar of any app, in light and dark themes.

- **Before:** the selected row had a brand-tinted background, brand-coloured text and a 2px brand bar on its leading edge.
- **Now:** the selected row has a plain gray background a step deeper than the hover gray, and keeps the ordinary text colour; its icon tile keeps its own colour. Hovering the selected row does not change it, and the keyboard focus ring is unchanged. Both stylesheets that carried the old rule (`@object-ui/components` and the console's own) carry the new one.
