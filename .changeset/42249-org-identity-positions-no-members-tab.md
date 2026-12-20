---
'@object-ui/app-shell': patch
---

fix(console): the organization identity positions no longer offer to add members

Clause-②: no
Metadata-protocol: none

Setup → Positions → 组织所有者 / 组织管理员 / 组织成员 / 外部成员 (Organization owner, administrator, member, external member) each showed a Members tab with 添加成员 (Add members), and moving a member from another position offered them as targets. Every such save failed: these identities are held through each person's role in the organization, and the server refuses every position assignment that names one.

These four positions now have no Members tab, the same as the platform administrator. Their old `…/members` address opens their first tab, and moving a member no longer offers them as targets. The names come from the platform's built-in identity list, matched exactly, so a position an administrator created keeps its Members tab and Add members, even if its name starts with `org_`. To change who holds one of these identities, change the person's role on the organization's members page. No authorization, people count or metadata changed. Nothing to migrate.
