---
'@objectstack/service-automation': patch
'@objectstack/spec': patch
---

refactor(service-automation): `AutomationEngine` becomes a delegating facade over eight facet modules, unchanged

Clause-②: no
Metadata-protocol: none

Internal only: no behaviour changes and nothing is added to or removed from the package entry. The bodies of 145 `AutomationEngine` members move, byte for byte, into static methods of eight facet classes (dispatch, extensions, flow slots, registration, connector doors, enablement, run and resume); each member stays on the class with its signature (and, when public, its docblock) as a one-call stub, so the published declaration of `AutomationEngine`, an instance spy and a subclass override are what they were. The engine's state stays on the class, and a facet body reaches it through a host built once per engine.

- `@objectstack/spec`: the `flow` and `connector` liveness ledgers cite the facet modules that now hold the bodies they name (`engine-run-facet.ts#retryExecution` and the three retry-backoff keys; `engine-extensions-facet.ts#getConnectorDescriptors`); no verdict changes.
