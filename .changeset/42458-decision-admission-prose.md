---
'@objectstack/spec': patch
---

docs(spec): the decision-admission contract says a refusal's "records nothing, notifies no one" holds for the door that was asked

Clause-②: no
Metadata-protocol: none

The docblocks of `ApprovalDecisionAdmission` and `ApprovalDecisionRefusal` (`@objectstack/spec/contracts`) said without scope that a refused decision records nothing and notifies no one. That holds for the door that was asked (a decision, a send-back, a recall), as ADR-0019's 2026-12-20 addendum scopes it. The docblock now also names what two routes write around the door: the action link consumes its single-use token before it asks and gives it back when the decision is refused and the request still waits on that approver (#42847), and the SLA sweep writes its `escalate` row first, then on a refused auto-decision a `comment` row and its SLA notices to the pending approvers, any `escalateTo` holders and the submitter (unless `notifySubmitter: false`). Where the host runs the audit plugin, the action door's invocation audit records the refused call as one `action_invocation` row. Comments only: no type, no export and no behaviour changes.
