---
'@objectstack/plugin-security': patch
'@objectstack/platform-objects': patch
---

fix(plugin-security, platform-objects): a business unit that still anchors a position assignment or a pending invitation is not deleted

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator deleting a business unit (`sys_business_unit`) in Setup or through `DELETE /api/v1/data/sys_business_unit/:id`.

- **Before:** the delete answered success and silently cleared the unit from every position assignment anchored on it (`sys_user_position.business_unit_id`) and every invitation placing its invitee in it (`sys_invitation.business_unit_id`). The assignments became unanchored, which only a tenant administrator may then change, so the unit's delegated administrator could no longer revoke them; a pending invitation lost its placement, and its invitee joined with none of the positions the issuer chose.
- **Now:** the delete is refused with `409 DELETE_RESTRICTED`, naming the blocking object (`dependentObject`: `sys_user_position` or `sys_invitation`) and, where the caller may read those rows, how many (`dependentCount`), as a unit with child units already is. Move the assignments to another unit or remove them, and cancel the pending invitations or move them to another unit, then delete. Only pending invitations that have not expired block the delete; accepted, declined, canceled and expired invitations do not, and the delete clears their unit as before.
- `sys_user_position.business_unit_id` now declares `deleteBehavior: 'restrict'`. The invitation check is a `beforeDelete` hook that plugin-security registers on `sys_business_unit`, because the restriction depends on the invitation's status. Both fields' help text says what blocks the delete.
