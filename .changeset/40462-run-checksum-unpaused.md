---
'@objectstack/service-automation': patch
---

fix(automation): a run that ends without pausing records the checksum of the flow body it ran

Clause-②: no
Metadata-protocol: none

Who sees it: anyone reading which flow version a finished run ran, through `AutomationEngine#getRunFlowChecksum` or the `flow_checksum` column of the run's terminal `sys_automation_run` row (the approvals plugin reads the former).

- **Before:** a run that completed, failed (including failing before its first node) or was refused in its first leg recorded no checksum: `getRunFlowChecksum(runId)` answered `undefined` and the terminal row's `flow_checksum` was empty. Only a run that paused and resumed recorded one.
- **After:** every run that ends in its first leg records the checksum of the body it ran, the same value a paused-then-resumed run of that body records, on its terminal row and through `getRunFlowChecksum`. A run that fails before its first node, because a value it was handed contains itself, records it through `getRunFlowChecksum`; that run's terminal row still does not land, as before. Rows written before this release stay empty.
