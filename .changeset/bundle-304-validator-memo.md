---
"@objectstack/rest": patch
"@objectstack/metadata-protocol": patch
---

perf(rest): the app bundle answers a still-valid revalidation 304 without building it (ADR-0156 D3 as amended)

Clause-②: yes (widening)
Metadata-protocol: none

Widened published surface (additive, so every bump stays `patch`): `ObjectStackProtocolImplementation` in `@objectstack/metadata-protocol` gains a public `readServedAnswerStamp()`, the change readings of every source its served reads read, and the compiled-answer cache's bound, or `undefined` when a source has no counter. It is in-process and never sent on the wire.

A revalidation of the app metadata bundle (`GET /meta/app/:appId/bundle`) that still names the caller's current validator is answered `304` without building, masking or hashing the bundle. The door remembers, per caller and in process, the validator its last build issued and the change readings of every source that build read; a moved reading, another caller, an expired bound (the compiled-answer cache's, `OS_METADATA_COMPILE_CACHE_TTL_MS`) or a source with no counter means a build, exactly as before. No body is held, the validator on the wire is unchanged, and the caller is still resolved on every request.
