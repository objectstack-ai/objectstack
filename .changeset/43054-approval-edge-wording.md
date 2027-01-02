---
"@objectstack/lint": patch
"@objectstack/spec": patch
---

docs(lint): the approval edge hint says what a decision without its own edge does

The message and the explanation of `flow-approval-decision-unrouted`, and the upgrade note that lists it, now say that a decision goes on along the out-edge that carries its label, and is refused where the out-edges carry other labels. They also say that a step which approves with no approver (`onEmptyApprovers: 'auto_approve'`) makes no request, so without an `approve` edge it takes every out-edge. What the rule matches, its id and its level are unchanged.

Clause-②: no
Metadata-protocol: none
