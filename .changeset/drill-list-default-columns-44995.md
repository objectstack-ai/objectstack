---
"@object-ui/plugin-dashboard": patch
---

fix(plugin-dashboard): the list behind a dashboard number answers the question the number raises

Clause-②: no
Metadata-protocol: none
<!-- adr-0087: not-required (no-migration-prescription) no metadata key is added, removed or read differently -->

A click on a number, a chart mark or a report cell opens the records behind it. That list now opens with the record's name and the object's `highlightFields`, six columns at most, as a related list on a record page does. Before, it showed only the name and the counted field. A grouped or counted field is always shown; one that is no highlight comes after the name. An object without `highlightFields` keeps the name and the counted field, and a column the reader may not read is left out.

The list also stops showing what only counting states. "Item: Is not null" still filters it but is no longer among its conditions, and a count over the record id no longer draws a column of raw ids.

Choosing a calculation for a column of that list no longer makes columns disappear.
