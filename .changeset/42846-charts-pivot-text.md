---
'@object-ui/plugin-charts': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/components': patch
'@object-ui/i18n': patch
---

fix(ui): a fourth chart series has its own colour, legends and pivots follow the option order, and a Text block keeps its line breaks

Clause-②: no
Metadata-protocol: none

- **Charts.** A chart that names no colours gives each series, up to ten, a colour of its own. Before, the fourth series was drawn in the first one's colour.
- **Legends** list their entries in the order the chart draws them, not by name. On a dashboard's donut or column chart over a select field, that is the order the field declares its options in: Low, Medium, High, Urgent.
- **Pivot tables** draw their rows and their columns in the declared option order too, then the values the field does not declare, then the empty one. A widget with an `options.sortBy` keeps that order.
- **The Text block** (`element:text`) draws a line break where its content has one. In Studio, the hint in its empty Content field shows the formatting the block draws: bold, italic and links.

Nothing to migrate.
