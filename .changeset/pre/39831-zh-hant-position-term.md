---
'@object-ui/i18n': patch
'@objectstack/lint': patch
---

fix(i18n): Traditional Chinese writes the access position as 職位 everywhere

Clause-②: no
Metadata-protocol: none

A zh-Hant admin who clicked the Setup entry 職位成員 landed on a page headed 崗位成員, and the invite, import, user-list and marketplace screens said 崗位 while the platform's own menus, objects and approval texts said 職位. The Console's zh-Hant pack is generated from zh-Hans by OpenCC, which renders 岗位 character for character; the converter now carries one phrase rule 岗位 → 職位, and the pack and the marketplace catalogue are regenerated with it. 在岗 ("on duty") is not the position term and keeps its reading. The two approval-approver lint messages that still said 崗位 now say 職位. Display text only: no key, value or metadata meaning changes.
