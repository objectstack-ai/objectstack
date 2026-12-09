---
'@object-ui/console': patch
---

fix(console): an uploaded wide logo keeps its height on the sign-in page

Clause-②: no
Metadata-protocol: none

Who sees it: anyone opening the sign-in pages of a deployment that uploaded its own company logo.

- **Before:** the logo was drawn inside a fixed 36 px square chip, so a wide wordmark logo was shrunk to the square's width and came out as a thin, barely legible strip.
- **Now:** the logo is drawn 36 px tall with its width following its own shape, up to 160 px. A 4:1 wordmark shows at 144 × 36; a square logo still shows as a 36 px rounded square. The logo no longer sits on a coloured chip, so a logo with a transparent background shows on the page background. Without an uploaded logo the default mark is unchanged.
- Nothing to do on upgrade.
