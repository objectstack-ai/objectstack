---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the environment's own doc answers the bare read after a boot beside one holder

Clause-②: no
Metadata-protocol: none

A package-less stored `doc` row of a name exactly one enabled package also ships is the environment's own item after the boot hydration (`loadMetaFromDb`): it registers unstamped, so `GET /meta/doc/NAME` serves the environment's doc under the environment's envelope (no `_packageId`, its own `_provenance`). Before, the hydration stamped the row with that one package's envelope and the bare read served the package's doc instead. Two or more holders already behaved this way; each holder's `?package=` read is unchanged.
