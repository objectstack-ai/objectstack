---
'@objectstack/spec': patch
---

fix(spec): 31 more upgrade-guide entries that first ship in protocol 19 are listed under 19, so `os migrate meta --from 18` shows them

Clause-②: no
Metadata-protocol: none

Thirty-one ADR-0087 semantic entries were filed under protocol major 18 although none of them shipped in an 18.x release: each landed after `@objectstack/spec` 18.6.0 and first shipped in 19.0.0-next.0. The migration chain from 18 runs only the steps above 18, so an 18.x app upgraded with `os migrate meta --from 18` was never shown these notes. They now sit in the protocol 19 step, with ids and text unchanged, and the 18 → 19 upgrade lists them. The retired-key row `ai/KnowledgeChunk:metadata`, from the same window, moves to major 19 with them, so that tombstone ages from the major that first carries it. No schema, export or stored row changes. Nothing to migrate.
