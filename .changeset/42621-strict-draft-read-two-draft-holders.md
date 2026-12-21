---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: the strict draft read naming no package refuses a name whose drafts two packages hold

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is the strict draft read's answer, naming no package, over a name whose drafts two or more packages hold, a read whose remedy is naming the package and has no rewritten form -->

**BREAKING** accept-set narrowing of the strict draft read naming no package. No switch restores the old behaviour.

`getMetaItem` / `getMetaItemForExecution` with `state: 'draft'` and no `packageId` (REST: `GET /api/v1/meta/:type/:name?state=draft` with no `?package=`), over a name with drafts in two or more packages, no package-unbound draft and no single address, now answers `409 RESOURCE_CONFLICT`, reason `ambiguous-in-environment`, naming the packages that hold a draft. Before, it served whichever draft row the store returned first, with `version: null`, so a caller reading an agent draft by bare name could act on another package's draft.

This matches the doors that already refuse the same rows: the draft save, the per-item publish and the draft discard naming no package. Unchanged: a read that names its package (`?package=` / `packageId`) serves that package's draft, one draft holder is served as before, and the package-unbound draft is served where one is stored.

To read one package's draft, name it: add `?package=<id>` on the REST door, or pass `packageId` in process.
