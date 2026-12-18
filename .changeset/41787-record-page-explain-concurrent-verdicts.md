---
'@objectstack/spec': minor
'@objectstack/rest': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
---

feat(rest): the record page asks its access verdicts together, and can answer them as verdicts alone

Clause-②: yes
Metadata-protocol: added
Skills-docs: none — `skills/objectstack-automation` (references/state-machines-and-approvals.md, evals/flows-triggers-approvals.json) teaches `client.data.recordPage` only for its `dataLock` part; `explainForm` is optional and the default answer is unchanged, so nothing taught there changes; the generated reference page carries the new key and schema

The `explain` part of the record page payload asked its operations (`update`, `delete`, `transfer`) one after another, so the part took the sum of three explains, the slowest part of the page. It now asks them together; each operation keeps its own answer and its own refusal.

The request takes a new key, `explainForm`: `decision` (the default, today's answer) or `verdict`. With `verdict`, each operation answers `RecordPageExplainVerdictSchema`: `allowed`, `object`, `operation` and the record verdict (`record.visible`, `record.decidedBy`) as the whole decision carries them, without the principal, the per-layer trace or the read filter. On a `transfer` it also carries `queueClaim`: whether a layer's record attribution reports the `queue_claim` rule with effect `admits` (ADR-0142 D4), the one fact of the trace the console's Claim button reads.

The console's record page now asks the verdict form. Edit, Delete, Change Owner and Claim read the same facts as before (`useRecordEditable` reads `allowed` and `record.visible`; the Claim button reads `queueClaim`, and still reads the trace from `POST /security/explain` where it asks on its own).
