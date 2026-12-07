---
'@objectstack/platform-objects': patch
---

feat(platform-objects): the built-in Task object draws its icon in blue and Note in amber

Clause-②: no
Metadata-protocol: none

Who sees it: everyone whose menu lists the platform's Task or Note object, such as the workbench, and anyone opening one of their records.

- **Before:** `sys_task` and `sys_note` declared no `color`, so both icons showed the gray fallback.
- **Now:** `sys_task` declares `color: 'blue'` and `sys_note` declares `color: 'amber'`. An organization that wants another color still sets the object's `color` itself.
