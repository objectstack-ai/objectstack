---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: the draft preview and the layered draft layer judge draft holders as the strict draft read does

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is the answer of three draft reads naming no package over a name whose draft address is ambiguous, reads whose remedy is naming the package and which have no rewritten form -->

**BREAKING** accept-set narrowing of the draft preview and the layered read with drafts, naming no package. No switch restores the old behaviour.

Three draft doors naming no package now give one answer where the name's draft address is ambiguous and no package-unbound draft is stored: the strict draft read (`getMetaItem` / `getMetaItemForExecution` with `state: 'draft'`, REST `?state=draft`), the draft-overlay preview (`previewDrafts`, REST `?preview=draft`) and the layered read's pending draft layer (`getMetaItemLayered` with `withDraft`, REST `/layers` with drafts). Draft holders are counted as the read naming no package counts them: a disabled package holds no name, and a type the registry does not read by package counts every package bound to a draft. Before, each of these served the first draft row the store returned, of any package.

- **Two or more enabled draft holders.** The preview and the layered read now answer `409 RESOURCE_CONFLICT`, `ambiguous-in-environment`, naming those packages, as the strict draft read has since #42621. The preview no longer falls back to the published item here.
- **One enabled draft holder, beside active rows bound to two or more packages, or beside a disabled holder while the registry counts a second enabled holder of the name.** All three doors serve that package's draft, and the strict draft read now gives its `version` (it answered `version: null`).
- **Only disabled packages hold drafts.** No pending draft: the strict draft read answers `404 NO_DRAFT`, the preview serves the published read, and the layered draft layer is `null`.

Beside stored rows of two or more enabled packages and of a disabled one, the read and the preview of an `action`, a `skill` and the other types the changeset `44158-stored-row-out-of-the-shippers-slot` lists answer `409` whatever draft is stored.

Unchanged: a read that names its package, a stored package-unbound draft, and every arrangement whose draft address is not ambiguous.

To read one package's draft, name it: add `?package=<id>` on the REST door, or pass `packageId` in process.
