---
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

fix(metadata-protocol): the environment's own row of a name two enabled packages ship is what the reads naming no package serve, as the save naming no package edits it

Clause-②: yes
Metadata-protocol: none

<!-- adr-0087: registered environment-row-beside-two-shippers-bare-read-served -->

Who sees it: an environment that stores its own (package-unbound) customization of a metadata item that two or more enabled packages ship, and reads it without naming a package.

- **Before:** every read naming no package (`GET /api/v1/meta/TYPE/NAME`, `/layers`, `/published`, `/meta/TYPE/_env/NAME`, and the in-process item, layered and execution reads) answered `409 RESOURCE_CONFLICT` naming the shippers, while the save naming no package answered `200` and edited that row. An environment could change an item no read would show it.
- **Now:** those reads serve the environment's row, stating no package. `/layers` reports no code layer and the row as overlay and effective. After a save naming no package, every read serves the saved body. Reads and writes give the same answer (ruling 6942981052, option (b), narrowed by 7187668758 and 7405866869).
- **Unchanged:** with no such row the reads still refuse naming the enabled shippers; beside a stored row bound to a package (a shipper's own copy), where the save naming no package edits that package's row or refuses, the reads answer as before; `?package=PACKAGE` answers as before; a disabled shipper counts for nothing; a name the packages hold only as stored rows (no shipper) keeps its refusal on reads and saves alike; a sealed managed type's package-unbound row is still declined.
