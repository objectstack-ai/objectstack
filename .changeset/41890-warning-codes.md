---
'@objectstack/spec': patch
'@objectstack/metadata-protocol': patch
---

feat(spec): a metadata validation warning can carry a rule code, and a host read advisor's code is served on its warning

Clause-②: yes
Metadata-protocol: none

`MetadataValidationResultSchema.warnings[]` gains an optional `code`, mirroring `errors[]`: a free string, `z.string().optional()`, so a consumer of `_diagnostics.warnings` can key a warning by rule instead of by its sentence. A warning without a code parses and is served as before. Before this, a `code` on a warning parsed but was stripped.

The served metadata reads that ask a host read advisor (`IMetadataReadAdvisor`: the by-name read, its draft read and the layered read) now serve an advisory's `code` on its `_diagnostics.warnings` entry. An advisory without one, or with one that is not a non-empty string, is served without a code. Dedupe stays on path and message: the first entry for a path and message is served as it is, a protocol warning before any advisory and then the advisories in the advisor's order, and a later entry that differs only in its `code` is dropped without its code being merged in. `valid` and `errors` are untouched, and nothing an author can write changes.
