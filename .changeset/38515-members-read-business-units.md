---
'@objectstack/plugin-security': patch
---

feat(plugin-security): every internal member of an organization reads its business units (`sys_business_unit`) by default, read only

Clause-②: yes (widening only, per ruling 7252551540)
Metadata-protocol: none

The shipped member baseline (`member_default`) now grants read on `sys_business_unit`, the organization's org chart, to every internal member, whichever application is installed (#38515). Who reads this table is the platform's default: an application no longer needs a grant on it, and should not carry one, because a permission set binds its holder across the whole organization.

- Read only. Members create, edit and delete no unit; organization administrators manage units exactly as before.
- No row policy: the tenant wall is the only bound, so a member reads every unit the wall admits, retired units included, every field served. What the wall admits depends on the tenancy posture:
  - `isolated`: the active organization's units only, never another organization's.
  - `group`: the units of every organization the person holds a membership in, an external membership included. Someone who is an internal member of one organization and an external member of another, working in the first, reads both organizations' units.
  - `single`: no wall (one organization); every unit in the database.
- A person working in an organization where they are an external member (`external_default`) gets no such read.
- Each unit's activity timeline (who changed its head, parent, name or dates, when, and the old and new values) becomes readable with the unit, as for every record a member reads.
- Existing application grants on the table keep working and are now redundant; nothing narrows.
