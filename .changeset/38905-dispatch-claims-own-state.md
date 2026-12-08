---
'@objectstack/service-automation': patch
---

refactor(automation): the engine's dispatch claims own their state

Clause-②: no
Metadata-protocol: none

Internal refactor, no behaviour change. The persisted dispatch ledger and its in-process fallback, the two once-per-engine warnings about a weakened ledger, the record of which run each caller's context started, and the per-kernel scheduled-work policy now live in one module that owns their state; every public `AutomationEngine` member keeps its signature and answers as before. The published declaration of `AutomationEngine` changes only in its private members.
