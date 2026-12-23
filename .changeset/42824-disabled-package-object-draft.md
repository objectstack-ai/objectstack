---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: a disabled package's draft of a never-published object is no pending draft

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is the answer of the by-name draft reads over an object draft a disabled package holds, which the preview list and the draft list already leave out, and which has no rewritten form -->

**BREAKING** narrowing of the by-name draft reads of an `object`. No switch restores the old behaviour.

An object that was only ever drafted, in a package that is now disabled, was still served by name, although the preview list and the draft list left it out. Naming the package or not, the by-name reads now answer as they do for every other type:

- **The strict draft read** (`getMetaItem` / `getMetaItemForExecution` with `state: 'draft'`, REST `?state=draft`) answers `404 NO_DRAFT`.
- **The draft-overlay preview** (`previewDrafts`, REST `?preview=draft`) serves no item.
- **The layered read's pending draft layer** (`getMetaItemLayered` with `withDraft`, REST `/layers` with drafts) is `null`.

Unchanged: a published object of a disabled package (`404 OBJECT_PACKAGE_DISABLED`), every draft of an enabled package, and the stored row, which every door serves again once the package is enabled.

To read the draft, enable the package that holds it.
