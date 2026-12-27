---
'@object-ui/plugin-charts': patch
---

fix(ui): a chart's tooltip prints a value in the format of its measure

Clause-②: no
Metadata-protocol: none

Pointing at a bar over a percentage showed the stored `0.288`, while the axis and the table read `28.8%`. The tooltip now prints the value as the table of the same measure does: a percentage, an amount with its currency and decimals, a quantity with its decimals. This holds for every chart family that has a tooltip, treemap and sankey included, and a combined chart prints each series by its own measure.

A value of 0 is shown as a value like any other. A chart whose measure declares no format and no currency shows the same number as before.
