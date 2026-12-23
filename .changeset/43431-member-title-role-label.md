---
'@objectstack/platform-objects': patch
---

fix(identity): an organization member's record title shows the role's name in the reader's language

Clause-②: no
Metadata-protocol: none

A `sys_member` record was titled with the stored role value in every language (`李雷 (admin)`), while the Role field beside it showed the translated name. The title now reads the role's option label in the reader's language: `李雷 (管理员)` in zh-CN, `李雷 (Admin)` in English. A stored role that no option declares still shows as stored, and a member with no role is titled by name alone.

The title is computed on read and stored nowhere, so existing members show the new title with no migration. Text an earlier write copied from a title, such as an audit entry's record label, keeps the wording it was written with.
