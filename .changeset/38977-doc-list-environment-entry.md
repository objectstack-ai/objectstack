---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the doc list lists the environment's own doc beside the packages that ship its name

Clause-②: no
Metadata-protocol: none

- `GET /api/v1/meta/doc` (and `getMetaItems({ type: 'doc' })` on both faces) left out the environment's own doc when
  one or more enabled packages ship a doc of the same name, while `GET /api/v1/meta/doc/NAME` serves that doc first.
  The list now holds it beside each package's doc, under the environment's envelope: no `_packageId` or
  `_packageVersion`, and its own `_provenance`, as the by-name read serves it.
- Each package's doc of the name keeps its own body and envelope in the same list. A list scoped to a package
  (`?package=X`) is unchanged, and every other type keeps leaving such an entry out.
