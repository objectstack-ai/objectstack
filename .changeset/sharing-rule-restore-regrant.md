---
'@objectstack/plugin-sharing': patch
---

Clause-②: no
Metadata-protocol: none

A record restored from the recycle bin now gets its sharing-rule grants back before the restore returns. Before, the delete removed the record's rule shares and the restore did not re-create them, so the rule's recipients could not see the restored record until somebody edited it. The sharing plugin now re-evaluates the rules of every restored row, the same evaluation an insert runs. Manual shares are not restored.
