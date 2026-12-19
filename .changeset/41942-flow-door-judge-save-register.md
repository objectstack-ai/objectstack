---
'@objectstack/runtime': patch
'@objectstack/service-automation': patch
---

fix(automation): the flow update and clone doors judge a flow, save it, and only then hand it to the engine

Clause-②: no
Metadata-protocol: none

`PUT /api/v1/automation/NAME` and `POST /api/v1/automation/NAME/clone` used to register the definition with the automation engine before the metadata store's save ran its publish gate. A definition the gate refused (for example `422 INVALID_METADATA` for a node type no executor runs) was therefore live for the length of the save: the engine logged its "these nodes fail at execution time" warning, added a version history entry and re-armed the flow's trigger, then the door put the previous definition back.

The doors now ask the engine for its verdict without registering anything (`AutomationEngine.judgeFlowWrite`, engine-local), save, and register only once the save has succeeded. A refused update or clone leaves the engine exactly as it was: no warning, no history entry, no trigger re-armed. Error codes and the order in which refusals are answered are unchanged. An automation service without `judgeFlowWrite` keeps the old register-then-undo path.
