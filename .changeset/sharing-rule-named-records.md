---
"@objectstack/plugin-sharing": patch
---

A sharing rule shares the records its criteria name.

Grants that are already stored are settled when a server starts on this version; if servers of an earlier version were still running then, evaluate the rule (`POST /api/v1/sharing/rules/:idOrName/evaluate`) once the last of them has stopped, in each organization that has it.

Clause-②: no

Metadata-protocol: none
