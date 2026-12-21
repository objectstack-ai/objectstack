---
'@objectstack/spec': patch
'@objectstack/formula': patch
'@objectstack/plugin-approvals': patch
---

docs(workflow): comments in spec, formula and plugin-approvals name the module that now owns each engine member they cite

Clause-②: no
Metadata-protocol: none

Comments still named `AutomationEngine` members that the engine state split moved off the class. Each now names the module that holds the member: `RunModule` (`traverseNext`), `ExtensionsModule` (`resolveTriggerBinding`), `FlowEvaluation` (`celScope`, `seedDeclaredVariables`, `seedRunVariables`), `FlowCatalogModule` (`validateFlowExpressions`) and `SuspensionModule` (`bubbleToParent`, `refuseUndeclaredSuspension`). Documentation only; no behaviour changes.
