---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): a request whose run was in flight across a publish that relabelled its flow names its route and steps by the labels its own requests stored

Clause-②: no
Metadata-protocol: none

Who sees it: an approver or submitter reading an approval request whose run started on a flow's body and was still running when an override of that flow (or an edit) renamed its approval steps and was published.

- **Before:** the request's own step label named the step as the body the run ran (the base), but its `flow_route` and `flow_steps` named every step from the body published now, so one read named the step being decided two ways.
- **Now:** unless the run is known to have run the body published now (the same content checksum check that decides whether the route says the approval has ended), each step one of the run's requests reached is named by the label that request stored. Steps no request of the run reached yet keep the published body's label. A run that did run the published body is named exactly as before. A reader's translated step label still comes first.
