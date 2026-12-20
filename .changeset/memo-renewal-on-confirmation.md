---
"@objectstack/rest": patch
"@objectstack/metadata-protocol": patch
---

perf(rest): a metadata validator memo entry outlives its bound through the compiled-answer cache's confirmation (ADR-0156 D3 as amended, D5)

Clause-②: yes (widening)
Metadata-protocol: none

Widened published surface (additive, so every bump stays `patch`): the `ServedAnswerStamp` that `ObjectStackProtocolImplementation.readServedAnswerStamp()` in `@objectstack/metadata-protocol` returns gains `confirmedUntil` (until when the cache's last confirmation stands at these readings), `maxAgeMs` (the age cap) and, once the bound has passed, `confirm()` (runs the cache's own confirmation, shared with every reader crossing the bound). All three are in-process and never sent on the wire.

A revalidation of the app bundle, a per-type metadata list or a metadata item after more than one bound (`OS_METADATA_COMPILE_CACHE_TTL_MS`, 30 s by default) of idle no longer builds the answer when nothing moved: the door first runs the compiled-answer cache's confirmation (one reading of the store per bound, however many requests cross it) and keeps its memo entry for another bound when that confirmation finds nothing moved. A confirmation that finds the store moved, or cannot read it, renews nothing, and no entry is kept past `META_COMPILE_CACHE_MAX_AGE_BOUNDS` bounds from its build. A lookup alone still never renews an entry, and the memo still holds no body.
