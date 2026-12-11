---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): an SLA auto-decision that cannot be applied tells the approvers and the submitter instead of failing silently

Clause-②: no
Metadata-protocol: none

When an approval step's SLA escalation is `auto_approve` or `auto_reject` and the decision is refused before it is recorded, the request stays pending. This covers a refusal by the decision admission of the service that owns the flow, and an approve missing a required decision output. Until now nobody was told: the escalation fires once, so no later sweep tried again, and the timeline showed only the configured action, as if it had been applied. Now the sweep takes the `notify` action instead. The pending approvers receive `approval.sla_breached`, and so does the submitter unless `notifySubmitter: false`; the submitter's notice names `notify` as the action taken. After the `escalate` row, the timeline gains a system line saying the automatic decision was not applied and why. The escalation still fires at most once, and its `escalate` row is still written first and left unchanged. A decision that was recorded before its flow failed to resume is decided and keeps its current behaviour.
