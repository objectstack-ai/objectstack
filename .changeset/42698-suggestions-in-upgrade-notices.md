---
'@object-ui/app-shell': patch
---

fix(setup): Upgrade Notices lists the permission sets apps suggest giving to every member that nobody has decided yet

Clause-②: no
Metadata-protocol: none

An app may suggest one of its permission sets for every member, and members do not have it until an administrator accepts. After an install or a publish that left such a suggestion, Setup → Upgrade Notices (应用升级提示) said there was nothing to do. It now lists each waiting suggestion with its app, and **Review** (去处理) opens the Everyone position, where it is accepted or declined. With none waiting, the page is as before. When the suggestions cannot be read, the page says why and still shows the upgrade notices.
