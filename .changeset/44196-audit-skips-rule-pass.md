---
"@objectstack/plugin-audit": patch
---

fix(plugin-audit): the place a sharing rule's recompute keeps is not audited

Clause-②: no
Metadata-protocol: none

`sys_sharing_rule_pass` is updated once for each group of records a recompute settles, by the system and by nobody else. It joins the engine's other progress records that write no audit entry and no activity row. The sharing grants the recompute writes stay audited.
