---
'@objectstack/spec': patch
---

chore(spec): the per-type liveness count files leave the published package

Clause-②: no
Metadata-protocol: none

`@objectstack/spec` ships its `liveness/` directory. The generated files under
`liveness/state-counts/`, one per metadata type, are no longer part of it. They held
only numbers that the liveness check computes, and two changes to one type could
merge into a wrong number. The verdicts themselves, one JSON file per type, ship as
before. Nothing in the package's exports changes.
