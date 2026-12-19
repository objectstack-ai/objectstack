---
'@object-ui/app-shell': patch
---

fix(console): the platform administrator's position page no longer offers to add members

Clause-②: no
Metadata-protocol: none

Setup → Positions → 平台管理员 (Platform administrator) showed a Members tab that said nobody held the position and offered 添加成员 (Add member), and its intro ended 「谁担任由你决定。」 ("you decide who holds it"). Both were false: the platform administrator is held through derived standing (the deployment's administrator list or an unscoped full-access grant), never by an organization member's assignment, so nothing added there would make anyone hold it.

The page now treats it like the two audience anchors: it has no Members tab (its old `…/members` address opens its first tab), and its intro says it is a platform operations identity this organization does not assign, and that its name, description and permission sets come with the platform and are read-only. Moving a member from another position no longer offers the platform administrator as a target either. Every other position keeps its Members tab and its intro. No authorization, people count or metadata changed. Nothing to migrate.
