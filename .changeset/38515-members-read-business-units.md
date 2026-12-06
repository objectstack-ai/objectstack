---
'@objectstack/plugin-security': patch
---

feat(plugin-security): every internal member of an organization reads its business units (`sys_business_unit`) by default, read only

Clause-②: yes (widening only, per ruling 7252551540)
Metadata-protocol: none

The shipped member baseline (`member_default`) now grants read on `sys_business_unit`, the organization's org chart, to every internal member, whichever application is installed (#38515). Who reads this table is the platform's default: an application no longer needs a grant on it, and should not carry one, because a permission set binds its holder across the whole organization.

- Read only. Members create, edit and delete no unit; organization administrators manage units exactly as before.
- No row policy: the tenant wall is the only bound, so a member reads every unit of their own organization (retired units included, every field served) and never another organization's.
- External members (`external_default`) get no such read.
- Existing application grants on the table keep working and are now redundant; nothing narrows.
