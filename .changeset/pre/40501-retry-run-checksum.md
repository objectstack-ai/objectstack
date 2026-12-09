---
'@objectstack/service-automation': patch
---

fix(automation): a run that ends on a retry attempt records the checksum of the flow body it ran

Clause-②: no
Metadata-protocol: none

Who sees it: anyone reading which flow version a finished run ran, through `AutomationEngine#getRunFlowChecksum` or the `flow_checksum` column of the run's terminal `sys_automation_run` row (the approvals plugin reads the former), for flows with `errorHandling.strategy: 'retry'`.

- **Before:** a retry attempt (attempt 2 and later) that completed, failed or was refused recorded no checksum: `getRunFlowChecksum(runId)` answered `undefined` for that attempt's run and its terminal row's `flow_checksum` was empty.
- **After:** every retry attempt that ends completed, failed or refused records the checksum of the body it ran, on its terminal row and through `getRunFlowChecksum`. Rows written before this release stay empty.
