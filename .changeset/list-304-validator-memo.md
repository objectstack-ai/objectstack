---
"@objectstack/rest": patch
---

perf(rest): a metadata list answers a still-valid revalidation 304 without building it (ADR-0156 D3 as amended)

Clause-②: no
Metadata-protocol: none

A revalidation of a per-type metadata list (`GET /meta/:type`) that still names the caller's current validator is answered `304` without reading, gating, masking, translating or hashing the list, as the app bundle's door already is. The door remembers, per caller and per query, in process, the validator its last build issued and the change readings of every source that build read; a moved reading, another caller or query, an expired bound (the compiled-answer cache's, `OS_METADATA_COMPILE_CACHE_TTL_MS`) or a source with no counter means a build, exactly as before. An admitted `?preview=draft`, `position ?include=grants` and `permission ?include=usage` always build: what they add has no counter. No body is held, the validator on the wire is unchanged, and the caller is still resolved on every request.
