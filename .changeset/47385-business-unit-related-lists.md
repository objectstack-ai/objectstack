---
'@objectstack/platform-objects': patch
---

fix(platform-objects): a business unit's page opens with its members and sub-units

Clause-②: no
Metadata-protocol: none

The record page of a business unit showed one tab for every object that points at a unit, in registration order, so an app's own records stood before the people, and two tabs looked like the list of people. The page now opens with **Members** and **Sub-units**; every other list follows them. The separate **Users** tab is gone: it repeated the members whose primary unit this is, and the Members tab says so in its Primary Assignment column. The field `sys_user.primary_business_unit_id`, its values and its use in filters do not change.
