---
'@objectstack/service-automation': patch
---

refactor(automation): the engine's connector doors own their state

Clause-②: no
Metadata-protocol: none

Internal refactor, no behaviour change. The flow credential channel, the connector sync executor, the connector credential and connection doors and the resolver an `api` flow's named hook secret is read through now live in one module that owns their state; every public `AutomationEngine` member keeps its signature and answers as before. The published declaration of `AutomationEngine` changes only in its private members.
