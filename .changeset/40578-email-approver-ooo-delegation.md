---
"@objectstack/plugin-approvals": patch
---

Clause-②: no
Metadata-protocol: none

A `user` approver named by email is now rerouted by that approver's out-of-office delegation. The delegation lookup matches the delegator by user id, so the email is first resolved to the id of the account that carries it; before, an email-valued approver never matched a delegation and the request stayed with the absent approver. With no delegation the slot still names the email as written, and id-valued and `field` approvers are unchanged.
