---
'@object-ui/plugin-charts': patch
---

fix(ui): the chart hover band and the radar axis line follow the theme

Clause-②: no
Metadata-protocol: none

In dark mode the band or line behind the hovered category, on bar, line, area, combo, scatter and radar charts, and the radar's radius line were drawn in the chart library's near-white default. They now use the theme's border colour, as the grid lines do. In light mode they take the same light grey as every other border.
