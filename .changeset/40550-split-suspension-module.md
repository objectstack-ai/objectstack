---
'@objectstack/service-automation': patch
---

refactor(automation): the suspension module hosts four modules, each owning its state

Clause-②: no
Metadata-protocol: none

Internal refactor. The suspension module held four concerns in one file. Each now lives in its own module, which owns the state it reads: the parked runs with their durable store and rekeying, the resume authority gate with the advance claim, the consumed-suspension journal with its restore, and the bubble that carries a nested run's ending to the runs above it. The suspension module builds the four and keeps the continuation of a parked run. Every public `AutomationEngine` member keeps its signature and answers as before. The published declarations change only in internal types.
