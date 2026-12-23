---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): on a cloud-managed environment, the line above Setup → Users says that people are added on that page

Clause-②: yes
Metadata-protocol: none

The line told the administrator to invite people in the cloud organization, beside the Add User button that adds them on the page itself. A reader who is offered Add User now reads that people are added here. A reader who is not offered it reads that a platform administrator adds people on this page. Both keep the note about users marked "Not authorized", in all eleven languages.

The text of `console.objectView.managedUsers.inviteLine` changed its meaning, and `console.objectView.managedUsers.inviteLineNoAdd` is new. An app that overrides the first key should review its wording.
