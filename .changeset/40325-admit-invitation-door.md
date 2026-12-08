---
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
'@objectstack/spec': patch
---

feat(plugin-auth): a platform administrator can admit the person a pending invitation names — `POST /api/v1/auth/organization/admit-invitation` and the invitation row action 「直接加入组织」 (Add to Organization Directly)

Clause-②: yes (widening)
Metadata-protocol: none

On a deployment that sends no mail, a person who registers from an invitation link cannot verify their address, so they cannot accept the invitation and it stays pending. A platform administrator can now let them in from the invitation: `POST /api/v1/auth/organization/admit-invitation` with `{ invitationId }` adds the account that uses the invitation's address to the invitation's organization, with the invitation's role and team, through better-auth's own `addMember`, and marks the invitation `accepted`. The business-unit placement the invitation carries and the host's `onInvitationAccepted` callback run exactly as they do when the invitee accepts, through the same accept hook. The address stays unverified and no session is changed: the person reaches the organization the next time they sign in.

The door sits behind the same platform-administrator gate as `organization/add-member`, and both writes are recorded as the administrator's. It refuses, writing nothing: on a cloud-managed environment (409 `RESOURCE_CONFLICT`, as `accept-invitation` there); an invitation that is not pending or has expired (409 `RESOURCE_CONFLICT`), or names more than one team (409 `RESOURCE_CONFLICT`); an unknown invitation (404 `RECORD_NOT_FOUND`); an address no account uses yet (404 `RESOURCE_NOT_FOUND` — create the user instead). better-auth's own refusals from `addMember` are answered with their code and status; for a person who is already a member (`USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION`) the message says to cancel the invitation instead.

The invitations list and the invitation record page now carry the row action `admit_invitation` on `sys_invitation` (label "Add to Organization Directly", zh-CN 「直接加入组织」), which calls the door with the row's id. It is offered to a platform administrator only, on a pending invitation that has not expired, while the organization feature is on and the environment is not cloud-managed — the rows "Copy Invitation Link" is offered on, gated like "Add Member" rather than by membership grade, because the door answers 403 to anyone who is not a platform administrator. It asks for confirmation first (the confirmation names the address and asks the administrator to make sure the account is the person they invited), and on success says which address was added. Label, confirmation and success message are translated in every bundled locale; the door's refusal messages stay English, as every plugin-auth door's.

`@objectstack/spec` books the new action in `PUBLIC_AUTH_FEATURES` under `organization` and `cloudManaged`, beside "Copy Invitation Link"; no schema, type or export changes.
