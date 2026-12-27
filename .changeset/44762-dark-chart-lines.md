---
'@object-ui/plugin-charts': patch
---

fix(ui): chart grid lines and slice gaps follow the theme

Clause-②: no
Metadata-protocol: none

In dark mode the grid lines of bar, line, area, combo, scatter and radar charts, and the gaps between pie, donut and funnel segments, were drawn in the chart library's near-white defaults. Grid lines now use the theme's border colour and the gaps use the card's background colour. In light mode slice gaps stay white, and grid lines take the same light grey as every other border.
