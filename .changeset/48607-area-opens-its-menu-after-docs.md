---
'@object-ui/app-shell': patch
---

fix(app-shell): an area with an entry for the app's docs opens with its own menu again after the docs were read

Clause-②: no
Metadata-protocol: none

In an app with areas, the Console goes back to the page last open in an area. Where an area has an entry for the app's documentation, a page of the docs counted as that page. Whoever had read the docs then got them each time they chose the area, with the docs' contents in the place of its menu, and reached none of its other entries through it.

Pages of the docs are no longer remembered, and one that a browser has stored is no longer opened. The area opens on the page last open there before, else on its first entry. Reading the docs also no longer changes the area an app opens in.
