---
'@objectstack/plugin-auth': patch
---

Clause-②: no
Metadata-protocol: none

A business unit that only closed invitations name can be deleted again. Until now one accepted, declined, canceled or expired invitation was enough to refuse the delete with `403 PERMISSION_DENIED`, "Identity table 'sys_invitation' is managed by better-auth". The delete now succeeds: the invitation stays and its `business_unit_id` becomes empty. A pending invitation still refuses the delete with `409 DELETE_RESTRICTED`, and a direct update of an invitation through the data API is still refused.

`Clause-②: no`, because the published help text of `sys_invitation.business_unit_id` already promises it: "A business unit that a pending invitation places into cannot be deleted until the invitation is canceled or moved to another unit; accepted, declined, canceled and expired invitations do not block it."
