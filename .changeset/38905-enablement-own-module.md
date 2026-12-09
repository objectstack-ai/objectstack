---
'@objectstack/service-automation': patch
---

refactor(automation): enablement and the activation ledger live in one module

Clause-②: no
Metadata-protocol: none

Internal refactor. Whether a flow may run, the local projection of the activation ledger (`sys_metadata_activation`) and the store behind it, the binding of a package-less disable row to a name's first holder, the record of the flows the scheduled-work policy refused to arm, and the subflow guards with their five decline records now live in one enablement module each engine builds. The toggle door, boot hydration and the package-less bind are still the ledger's only writers, now all in that module. Each engine still keeps its own ledger, refusals and declines. Every public `AutomationEngine` member keeps its signature and answers as before. The published declaration of `AutomationEngine` changes only in its private members.
