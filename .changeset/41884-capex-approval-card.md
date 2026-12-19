---
"@objectstack/scenarios": patch
---

Clause-②: no
Metadata-protocol: none

The open card library gains `capex_approval`, a capital expenditure scenario whose prompt asks for a real approval process: submitting a request starts it, the first step goes to the requester's line manager, and a request above 50,000 then goes to the finance director as well. It is the first library card that carries the `approvals.approval-flow`, `approvals.multi-step-approval` and `approvals.dynamic-approver-routing` tags, so a run on it now scores how a build wires approvals; the other cards keep modelling approvals as data and carry none of these tags. The card ships with the package's library like the others (`npx @objectstack/scenarios run --only capex_approval`).
