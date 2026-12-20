---
'@objectstack/spec': patch
'@objectstack/plugin-approvals': patch
---

fix(approvals)!: a recall asks the owning flow's decision admission, as `recall`, before anything is written

Clause-②: yes (narrowing)
Metadata-protocol: none — no Zod schema, authorable key or wire shape changes; the TypeScript contract `ApprovalDecisionVerb` in `@objectstack/spec/contracts` gains the member `recall`.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is the recall door's answer on a flow whose owning service registered a decision admission, and the fix lives in that service's check code, which no metadata migration can rewrite -->

**BREAKING** accept-set narrowing of the recall door (`IApprovalService.recall`, `POST /api/v1/approvals/requests/ID/recall`), on a flow whose owning service registered a decision admission only. FROM: a recall that passed the recall's own refusals was always recorded as `recalled`; the check was never asked. TO: the check is asked with `decision: 'recall'`; a recall it refuses answers `403 FORBIDDEN`, and a check that throws (for instance on a verb it does not know) blocks the recall with the throw's own status or a 5xx. In both cases nothing is written. Fix: a check meant only for approve, reject and send-back reads `decision` and returns `undefined` for `recall`. A flow with no registered check is unchanged.

A service that owns a flow's approval steps can register a decision admission (`registerDecisionAdmission({ flow, check })`) that is asked before an approve, reject or send-back on that flow is recorded. A recall was not asked: a withdrawal by the submitter, a system context or an administrator override was recorded as `recalled` and then resumed the owning flow's reject branch, where the owner could only refuse after the record, leaving the request withdrawn and the run stranded.

Every recall is now asked too, as the verb `recall` (ruling record 7447207335, letter A): for every caller the recall admits (the submitter, a system context and the administrator override on a `pending` request, the submitter alone on a `returned` one), after the recall's own refusals and before its audit row. A refusal answers `403 FORBIDDEN` with the check's `userMessage`; nothing is written, the request stays as it was and the run stays parked. `viaOverride` is `true` only when the override arm admitted the caller under an address that is not the submitter's.

Upgrading: a registered check now also receives `decision: 'recall'`. A check that judges every input the same way will judge recalls by the same rule; one meant only for the approver's verdicts reads `decision` and returns `undefined` for `recall`. A flow with no registered check behaves as before.
