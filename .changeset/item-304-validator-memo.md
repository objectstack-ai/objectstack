---
"@objectstack/rest": patch
---

perf(rest): a metadata item answers a still-valid revalidation 304 without building it (ADR-0156 D3 as amended)

Clause-②: no
Metadata-protocol: none

A revalidation of a metadata item (`GET /meta/:type/:name`) that still names the caller's current validator is answered `304` without reading, gating, masking, translating or hashing the item, as the app bundle's and the per-type list's doors already are. The door remembers, per caller, item and query, in process, the validator its last build issued and the change readings of every source that build read; a moved reading, another caller or query, an expired bound (the compiled-answer cache's, `OS_METADATA_COMPILE_CACHE_TTL_MS`) or a source with no counter means a build, exactly as before. A layered, draft, preview or member-scoped read, a `form` and a `flow` always build: what they add has no counter. No body is held, the validator on the wire is unchanged, and the caller is still resolved on every request.
