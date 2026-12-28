---
'@objectstack/plugin-sharing': patch
---

feat(plugin-sharing): a person's business units are read in one pass

Clause-②: no
Metadata-protocol: none

`BusinessUnitGraphService.unitsOfUser(userId)` answers two lists: `direct`, the active units in which the person holds a membership in force now, and `reach`, those units and every active unit above them. They agree with `expandUnitMembers` and `expandUsers`, which answer the other direction. `reachesUser` shares the same climb and answers as before. Nothing calls the new method yet, so nobody's access changes.
