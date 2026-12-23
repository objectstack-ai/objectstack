---
'@objectstack/core': patch
---

fix(core): a stored record-change chain whose depth is not a whole number of at least 1 is read as no chain

Clause-②: no
Metadata-protocol: none
Skills-docs: none — no skill teaches how a chain is stored; only the platform writes it

`readRecordChangeChain` reads a depth of `0`, a negative number or a fraction as no chain. Only the platform writes a stored chain, so no app has to change.
