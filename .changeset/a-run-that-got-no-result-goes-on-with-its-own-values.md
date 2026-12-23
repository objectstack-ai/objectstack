---
'@objectstack/service-automation': patch
---

fix(automation)!: a resume of a batch whose item was cancelled gives it no values

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes and nothing is rewritten; what narrows is which values of a resume request a waiting run takes -->

**BREAKING** narrowing of the values a run resume takes.

- A `map` step whose item run was cancelled goes on with the run's own values. The `variables`, `output` and `branchLabel` of the resume that moves it on (`inputs`, `output` and `branchLabel` of `POST /automation/:name/runs/:runId/resume`) are not taken. The item's slot holds the cancelled marker, as before.
