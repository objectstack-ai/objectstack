---
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
---

A select or multi-select cell of a line grid offers on each line the options the line's own form offers: each option's `visibleWhen` and the field's `dependsOn` are read against the line (#46040). A change of the parent empties the options that no longer fit, and it now also empties the dependent lookups, persons and selects the grid draws no column for. A cell the person may not change keeps its value.

Clause-②: no
Metadata-protocol: none
