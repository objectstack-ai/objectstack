---
'@objectstack/plugin-auth': patch
---

feat(plugin-auth): `offerInviteUserAction: false` lets a host withhold the platform's invitation action

Clause-②: yes (widening)
Metadata-protocol: none

A host that offers its own invitation (fewer roles, no business unit or positions) can now pass `offerInviteUserAction: false` to `AuthPlugin`. The identity objects are then registered without `invite_user`: `sys_organization` (its record header), `sys_member` and `sys_invitation` (their list toolbars, which an organization record also draws for its Members and Invitations) and `sys_user`. No surface offers the platform's invitation dialog, the standard record page that a phone, a drawer or a split pane draws included, and the AI action tools no longer list it. The boot says so once at `info`.

It withdraws the offer, not the door: `POST /api/v1/auth/organization/invite-member` answers as before, under the invitation role cap. Unset (or `true`), the objects are registered as authored, so nothing changes for a deployment that does not set it.
