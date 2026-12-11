---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): migrating overlay rows keeps the row that is served today

Clause-②: no
Metadata-protocol: none

`os migrate packageless-overlays --apply` moves the rows of one item in the order the base package's address serves them. When a row bound to the base and a package-less row of the same item both head for the customization pair, the row the base's address serves today moves, and the other row is kept beside it and reported `failed` (the next preview lists it `shadowed`). After the move, the base's address serves the same body it served before.
