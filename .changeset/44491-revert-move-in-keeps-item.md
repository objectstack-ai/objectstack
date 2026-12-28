---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): reverting the commit that moved a loose item into a package puts the item back, instead of deleting it

Clause-②: no
Metadata-protocol: none

A commit of the move door (`POST /packages/PKG/move-in`) recorded each item as one the package did not hold before, so reverting it removed the item, with no row left anywhere, and answered `success: true`. A revert of such a commit, or a rollback over it, now moves each item back out of the package: it is loose again, with the body the package holds and its draft, and an object keeps its records. Each such item is answered `action: 'restored'`. Commits recorded before this release are recognised the same way.

Where the item cannot go back, nothing is written for it and it stays in the package, named in `failed[]` with why: a loose item of the same name is stored again since the move, or its history shows no loose row that a move removed. Reverting the revert writes nothing and names the move door, because a revert does not move items into a package.
