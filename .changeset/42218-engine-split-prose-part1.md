---
'@objectstack/lint': patch
'@objectstack/metadata-protocol': patch
'@objectstack/metadata-core': patch
---

docs(workflow): comments in lint, metadata-protocol and metadata-core name the module that now owns each engine member they cite

Clause-②: no
Metadata-protocol: none

Comments still named `AutomationEngine` members that the engine state split moved off the class. Each now names the module that holds the member: `FlowCatalogModule` (`validateApiTriggerSecret`, `detectCycles`), `ExtensionsModule` (`resolveTriggerBinding`) and `FlowEvaluation` (`celScope`, `seedRunVariables`, `valueEnvelopeRefusals`). `registerFlow` is still an `AutomationEngine` method and its citations stay. Documentation only; no behaviour changes.
