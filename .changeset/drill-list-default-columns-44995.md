---
"@object-ui/plugin-dashboard": patch
---

fix(plugin-dashboard): the list behind a dashboard number answers the question the number raises

Clause-②: no
Metadata-protocol: none
<!-- adr-0087: not-required (no-migration-prescription) no metadata key is added, removed or read differently -->

A click on a number, a chart mark or a report cell opens the records behind it. That list now opens with the columns of the object's default list view, in the view's order, instead of only the record's name and the counted field. A grouped or counted field the view lacks is added after the first column. The view's own filter and sort are not taken, so the list still holds exactly the counted records. An object with no default list view keeps the name and the counted field, and a column the reader may not read is left out.

The list also stops showing what only counting states. "Item: Is not null" still filters it but is no longer among its conditions, and a count over the record id no longer draws a column of raw ids.

Choosing a calculation for a column of that list no longer makes columns disappear.
