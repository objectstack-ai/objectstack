---
'@objectstack/platform-objects': patch
---

fix(platform-objects): the organization's record page shows the fields an installed package adds to `sys_organization`

Clause-②: no
Metadata-protocol: none

The page is written by the platform and lists what it draws, so a field a package adds with `objectExtensions` was in the database and in the edit form but not on the page. It now stands above the Members, Invitations and Teams tabs: a field with a `place` under the heading of its group, one without after the last group. Field permissions apply as on any record page.

The object's own fields stay where they were, and with no package extending the object the page is unchanged.
