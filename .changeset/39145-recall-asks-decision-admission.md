---
'@objectstack/spec': patch
'@objectstack/plugin-approvals': patch
---

fix(approvals): a recall asks the owning flow's decision admission, as `recall`, before anything is written

Clause-②: yes
Metadata-protocol: none — no Zod schema, authorable key or wire shape changes; the TypeScript contract `ApprovalDecisionVerb` in `@objectstack/spec/contracts` gains the member `recall`.

A service that owns a flow's approval steps can register a decision admission (`registerDecisionAdmission({ flow, check })`) that is asked before an approve, reject or send-back on that flow is recorded. A recall was not asked: a withdrawal by the submitter, a system context or an administrator override was recorded as `recalled` and then resumed the owning flow's reject branch, where the owner could only refuse after the record, leaving the request withdrawn and the run stranded.

Every recall is now asked too, as the verb `recall` (ruling record 7447207335, letter A): for the submitter, a system context and the override alike, on a `pending` request and on a `returned` one, after the recall's own refusals and before its audit row. A refusal answers `403 FORBIDDEN` with the check's `userMessage`; nothing is written, the request stays as it was and the run stays parked. `viaOverride` is `true` only when the override arm admitted someone who is not the submitter.

Upgrading: a registered check now also receives `decision: 'recall'`. A check that judges every input the same way will judge recalls by the same rule; one meant only for the approver's verdicts reads `decision` and returns `undefined` for `recall`. A flow with no registered check behaves as before.
