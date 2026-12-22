---
'@object-ui/console': patch
'@objectstack/plugin-auth': patch
---

fix(console): the first-run checklist leaves out "Invite colleagues" where the host does not offer the platform's invitation

Clause-②: no
Metadata-protocol: none

- An administrator on a host that sets `offerInviteUserAction: false` still saw "Invite colleagues" on the first-run checklist, and its button opened a Users page with no invitation on it. The row is now drawn only where the `sys_user` object the server serves offers `invite_user`, and the progress counts only the rows drawn. On every other deployment the row is unchanged. If that object cannot be read, the row is left out, as it already is when the members or invitations cannot be read.
- The `@objectstack/plugin-auth` README now documents `offerInviteUserAction` and its default.
