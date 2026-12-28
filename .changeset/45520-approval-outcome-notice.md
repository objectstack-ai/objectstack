---
'@objectstack/spec': minor
'@objectstack/plugin-approvals': minor
'@object-ui/app-shell': patch
---

feat(approvals): a flow that tells the submitter the outcome itself can turn the platform's outcome notice off (`outcomeNotice`)

Clause-②: yes (widening)
Metadata-protocol: added

A flow that sends the submitter its own notice after a decision used to reach them twice: once from its `notify` node and once from the platform (`approval.approved` / `approval.rejected`). The approval node now takes an optional `outcomeNotice`:

- `platform` (the default): the platform tells the submitter, as before.
- `flow`: the flow tells them both outcomes, and the platform sends neither.
- `flow_on_approve` / `flow_on_reject`: the flow tells them that one outcome, and the platform still tells the other.

The setting covers the inbox and the e-mail together. The step whose decision ends the approval counts, and a request keeps the setting it was opened with. The platform does not check that the flow sends something. Studio's approval step shows the setting, in English and Chinese.

A flow that does not set it behaves as before. Notices to approvers, reminders, recalls, send-backs, an escalation's notice (`escalation.notifySubmitter`) and the notice of a rejection at the revision limit are unchanged.
