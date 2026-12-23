---
'@object-ui/console': patch
---

fix(console): the first-run checklist's "Invite colleagues" row leads to an action the host offers, and the checklist fits a phone screen

Clause-②: no
Metadata-protocol: none

- On a cloud-managed environment (`OS_CLOUD_MANAGED=1`) the "Invite colleagues" row had an "Invite" button that opened a Users page with no invitation on it, because `invite_user` is hidden there. The row now reads the visibility rules of the served `sys_user` actions: where `invite_user` is hidden and `add_sso_user` is offered to the signed-in administrator, the button says "Add User". Where neither is offered, the row is left out. On every other deployment the row is unchanged.
- On a short screen the checklist popover grew past the top edge, so its title and close button could not be reached. It now stays within the space the screen has, and its rows scroll between a fixed title and a fixed footer.
