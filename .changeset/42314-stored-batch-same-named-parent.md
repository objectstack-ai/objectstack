---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): where two stored object rows carry a parent's name, a child's grid, column and title keys move onto the row of the child's package, or onto none with a notice saying why

Clause-②: no
Metadata-protocol: none

The boot read and the stored-metadata pass (`os migrate meta --stored`) convert an environment's stored object rows of one state together, so a child relationship's `inlineEdit` / `inlineColumns` / `inlineAmountField`, `relatedListColumns`, `relatedListTitle` and `inlineTitle` can move onto the parent row. Where two stored rows of that state carried the parent's name (rows of two packages), the values went onto whichever row came first, which need not be the row the child belongs beside. They now go onto the row of the parent's name in the child's own package. Where no row of the name is in the child's package, or more than one is, they go onto none: the child loses the keys as it does beside a parent that is not a stored row, and the notice names the rows of that name, their packages and the child's package, so the value can be written on the parent the registry serves. A parent row that itself refers back to the child is no way round that rule: the row the rule refused receives nothing, even when its own relationship names the child. Environments where every stored object name has one row per state convert as before.
