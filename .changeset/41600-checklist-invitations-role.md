---
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

fix(console): the first-run checklist asks for invitations only when the viewer's role may list them

Clause-②: yes (widening)
Metadata-protocol: none

A platform administrator who is a plain member of the active organization sent
`GET /api/v1/auth/organization/list-invitations` on every console page, and the server refused it with a 403: the
checklist is shown on a platform capability, while the server judges the invitation list on the role in the
organization. The checklist now asks who is here (members and invitations) only for a role that may list invitations:
owner, admin and delegated admin. While the role is still being read it waits, and for any other role, or a role that
could not be read, it settles with the "Invite colleagues" row left out, as it did after the refusal. The requests an
owner sends are unchanged.

`@object-ui/app-shell` now exports `canListInvitations(role)`, the predicate its own Invitations page already used.
