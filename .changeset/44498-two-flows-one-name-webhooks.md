---
'@objectstack/service-automation': patch
---

fix(service-automation): two flows of one name, each with its own webhook, both keep answering

Clause-②: no
Metadata-protocol: none

A package ships a flow with an inbound webhook, and somebody saves a flow of the same name, with a webhook and a secret of its own, in a package of another namespace. The save answered `200`, but the new flow was not registered, and from then on both webhooks answered `401` at every address, also after a restart. Deleting the second flow did not bring the first webhook back until the next restart.

Both flows now register. Each webhook answers at its namespace address, `/api/v1/automation/hooks/NAMESPACE/FLOW/HOOK_ID`, with its own secret and refuses the other's, at once and after a restart, whichever flow was there first. Deleting the second flow leaves the first as it was.

Two things stay as they were. The address without a namespace answers `401` while two packages have a flow of that name, so a sender that uses it has to move to the namespace address. A flow that has no secret of its own takes no post.
