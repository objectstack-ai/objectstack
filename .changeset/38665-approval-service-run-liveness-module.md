---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service's timing constants and run-liveness tables move to their own modules

Clause-②: no
Metadata-protocol: none

No behaviour change. The reminder and SLA-escalation constants (`REMIND_COOLDOWN_MS`, `ESCALATION_JOB_NAME`, `ESCALATION_SCAN_INTERVAL_MS`, `SLA_ACTOR_ID`, `ESCALATION_ENABLED_FLIP_CUTOFF_MS`) and the run-liveness and stranded-request tables and types (`RUN_STATUS_LIVENESS`, `REQUEST_STATUS_STRANDABILITY`, `StrandedRunState`, `StrandedApprovalRequest`, …) now live in modules of their own inside the package; the package exports the same names with the same values and types.
