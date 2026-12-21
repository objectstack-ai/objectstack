---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a stored draft translation row beside active object rows moves its relationship title strings instead of losing them

Clause-②: no
Metadata-protocol: none

The stored-metadata pass (`os migrate meta --stored`) and the boot read convert a stored translation row beside the object rows, so a bundle's `objects.<child>.fields.<field>.relatedListTitle` / `.inlineTitle` string can follow the title to the parent (`_relatedLists.<list>.label` / `_sections.<group>.label`). They used to read only the object rows of the translation row's own state, so a draft translation row in an environment whose objects are all active found no object row and its strings were deleted. A draft translation row now also reads the active row of every object that has no draft row, so its strings move as an active row's do. A draft object row still comes first for its name, and an active translation row still reads only active object rows.
