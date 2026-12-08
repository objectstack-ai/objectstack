---
'@objectstack/service-automation': patch
---

refactor(automation): the engine's trigger bindings and connector registries own their state

Clause-②: no
Metadata-protocol: none

Internal refactor, no behaviour change. The registered triggers and the flow-to-trigger bindings, the connector instances, the connector provider factories and which of them ask the credential handle, and the once-per-slot notice of a trigger that fired for a disabled package's flow now live in the same module as the node-type registry, which owns their state; each engine still keeps its own. Every public `AutomationEngine` member keeps its signature and answers as before. The published declaration of `AutomationEngine` changes only in its private members.
