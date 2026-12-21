---
'@objectstack/rest': patch
'@objectstack/runtime': patch
---

fix(rest, runtime): both `/meta` doors fold a type spelling by the protocol's own URL fold

Clause-②: no
Metadata-protocol: none

The REST server and the runtime dispatcher's `/meta` domain now fold a `/meta/:type` path segment once, with `canonicalMetaUrlType` — the function the metadata protocol resolves a URL type by — and every type-keyed check of the read reads that one result. Before, the doors folded with the manifest-collection map, which leaves some plural spellings the protocol serves as written (`object_extensions`, `knowledge_sources`, `translations`, `fields`, `seeds`, `sharing_rules`, `email_templates`, `external_catalogs`, the other `*_extensions` plurals and their camelCase forms).

Every singular, and every plural both folds already agreed on, is answered exactly as before. For the plurals listed above, the doors now treat the request as the singular type the protocol serves, so a read by plural spelling is answered as the same read by the singular spelling.
