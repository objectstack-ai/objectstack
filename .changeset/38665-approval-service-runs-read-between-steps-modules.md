---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service's kept-runs reading and between-steps helpers move to their own modules

Clause-②: no
Metadata-protocol: none

No behaviour change. The internal helpers that keep what the service read of an approval's runs, read the between-steps stamp and mark a request carries, and check a status field's declared values now live in modules of their own inside the package. None of them was exported, so the package exports the same names with the same values and types.
