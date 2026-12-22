---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: a disabled package's only draft is no pending draft in the draft preview and the layered draft layer

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is the answer of two draft reads over a draft a disabled package withholds, which the strict draft read already answers NO_DRAFT for, and which has no rewritten form -->

**BREAKING** narrowing of the layered read with drafts and the draft preview. No switch restores the old behaviour.

The strict draft read (`state: 'draft'`, REST `?state=draft`) answers `404 NO_DRAFT` for a draft a disabled package withholds. The two other draft doors now judge the draft the same way, whether or not the read names a package:

- **The layered read's pending draft layer** (`getMetaItemLayered` with `withDraft`, REST `/layers` with drafts) is `null`. It served the disabled package's draft when that was the name's only draft.
- **The draft-overlay preview** (`previewDrafts`, REST `?preview=draft`) serves the published item. It answered no item at all, even where a published item of the name is served.

Unchanged: the strict draft read, every draft of an enabled package, and the stored row, which every door serves again once the package is enabled.

To read the draft, enable the package that holds it.
