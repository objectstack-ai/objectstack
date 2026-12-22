---
'@objectstack/platform-objects': patch
---

fix(identity): the record titles of two-factor credentials, verifications and team, business-unit and SCIM-group memberships carry no English words

Clause-②: no
Metadata-protocol: none

A formula's literal words are not a translatable leaf, so these titles showed English on every console language (a zh-CN record page, lookup or recent item read `Two-factor for 李雷` or `李雷 in 财务组`). Each title is now built from values and marks alone; the fields and the title pointers stay as they were.

- `sys_two_factor`: the person alone (their name, else their email), no longer `Two-factor for …`.
- `sys_team_member`, `sys_business_unit_member`, `sys_scim_group_member`: the two names joined by ` · `, no longer ` in `.
- `sys_verification`: the row's expiry instant as UTC ISO-8601 text, no longer the fixed word `Verification`. The identifier and token columns stay internal and are never titled.
