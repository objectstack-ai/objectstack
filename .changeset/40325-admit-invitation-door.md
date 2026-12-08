---
'@objectstack/plugin-auth': patch
---

feat(plugin-auth): a platform administrator can admit the person a pending invitation names — `POST /api/v1/auth/organization/admit-invitation`

Clause-②: yes (widening)
Metadata-protocol: none

On a deployment that sends no mail, a person who registers from an invitation link cannot verify their address, so they cannot accept the invitation and it stays pending. A platform administrator can now let them in from the invitation: `POST /api/v1/auth/organization/admit-invitation` with `{ invitationId }` adds the account that uses the invitation's address to the invitation's organization, with the invitation's role and team, through better-auth's own `addMember`, and marks the invitation `accepted`. The business-unit placement the invitation carries and the host's `onInvitationAccepted` callback run exactly as they do when the invitee accepts, through the same accept hook. The address stays unverified and no session is changed: the person reaches the organization the next time they sign in.

The door sits behind the same platform-administrator gate as `organization/add-member`, and both writes are recorded as the administrator's. It refuses, writing nothing: on a cloud-managed environment (409 `RESOURCE_CONFLICT`, as `accept-invitation` there); an invitation that is not pending or has expired (409 `RESOURCE_CONFLICT`), or names more than one team (409 `RESOURCE_CONFLICT`); an unknown invitation (404 `RECORD_NOT_FOUND`); an address no account uses yet (404 `RESOURCE_NOT_FOUND` — create the user instead). better-auth's own refusals from `addMember` are answered with their code and status; for a person who is already a member (`USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION`) the message says to cancel the invitation instead.
