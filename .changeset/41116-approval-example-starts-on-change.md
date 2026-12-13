---
'@objectstack/skills': patch
---

docs(skills): the automation skill's main approval example starts on a change of the amount, so an approval no longer opens a second request

Clause-②: no
Metadata-protocol: none

`objectstack-automation`'s approvals reference started its main approval example on `record.amount != null && record.amount > 100000` and mirrored the request status onto `approval_status`. The mirror's writes are updates of the record, so the threshold was met again on every decision and an author who copied the example got a second pending request after each approve or reject. The start condition now also asks `record.amount != previous.amount`, a list item above the example says why, and a new eval asks for the start node of such a flow. Nothing an author can write changes.
