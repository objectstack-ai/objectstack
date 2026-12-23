---
'@objectstack/service-analytics': patch
---

fix(service-analytics): the draft preview reads each pending seed by its package

Clause-②: no
Metadata-protocol: none

A dataset query with `previewDrafts` charts the rows of the object's pending seed drafts. It read each draft by name alone and took any failure as "no pending draft". So where two packages each held a draft seed of one name, the read was refused and both seeds' rows were missing from the preview, with no message. A draft in one package was missing the same way beside a published seed of the same name in another package, or beside a draft in a disabled one.

The preview now reads each draft by the package the metadata list says holds it, so every package's rows are charted. Only a seed with no pending draft is passed over. Any other failure of the draft read is logged as a warning and the query answers from live data, instead of from a preview missing that seed.
