---
'@objectstack/platform-objects': patch
---

fix(platform-objects): the user's record page shows the fields an installed package adds to `sys_user`

Clause-②: no
Metadata-protocol: none

The page is written by the platform and lists what it draws, so a field a package adds with `objectExtensions` was in the database and in the edit form but not on the page. It now stands in the Details tab, under Other, after the four sections there, and is edited in place like any other field. `sys_user` declares no field groups, so a package's `place` does not apply on it: the fields it would group show under Other too. Field permissions apply as on any record page.

Every field of the object itself that was off the page stays off it, and with no package extending the object the page is unchanged.
