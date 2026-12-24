---
'@object-ui/components': patch
---

fix(grid): the header of a pinned column stays above its cells while a list scrolls down (#44974)

Clause-②: no
Metadata-protocol: none

In a list of more rows than the page shows, the cells of the pinned first column were drawn over that column's header while the list scrolled down. The header row now has a layer of its own above the pinned cells, in both reading directions.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key changes; layout only -->
