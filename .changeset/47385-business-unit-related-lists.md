---
'@objectstack/platform-objects': patch
---

fix(platform-objects): a business unit's page opens with its members and sub-units

Clause-②: no
Metadata-protocol: none

The record page of a business unit showed one tab for every object that points at a unit, in registration order, so an app's own records stood before the people, and two tabs looked like the list of people. The page now opens with **Members**, **Sub-units** and **Users with This Primary Unit**; every other list follows them. Members holds every membership and is where people are added; the users list holds those whose primary unit this is, and stays the one a person without access to memberships sees.
