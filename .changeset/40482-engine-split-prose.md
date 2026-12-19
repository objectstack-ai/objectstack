---
'@objectstack/service-automation': patch
'@objectstack/cli': patch
'@objectstack/verify': patch
---

docs(automation): comments name the module that now owns each member the engine split moved

Clause-②: no
Metadata-protocol: none

Comments and TSDoc in `service-automation`, the `cli` flow generator and `verify` still named `AutomationEngine` members that the engine state split moved off the class. Each now names the module that holds the member: `ExtensionsModule` (trigger binding and arming), `RunModule` (retry), `FlowCatalogModule` (registration checks), `EnablementModule` (the enablement gate and subflow re-judging) and `FlowSlotsModule` (slot readers). Documentation only; no behaviour changes.
