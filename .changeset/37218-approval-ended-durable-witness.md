---
'@objectstack/service-automation': patch
'@objectstack/plugin-approvals': patch
'@objectstack/spec': patch
---

fix(approvals): "The approval ended here" survives a restart and a re-registration of the flow, and is never served for a body the run did not run

Clause-②: yes (widening: AutomationEngine gains getRunFlowChecksum and getFlowBodyChecksum; RunRecord gains optional flowChecksum)
Metadata-protocol: none

A decided approval request's route says where the record's approval went next, and `flow_route.outcome.ended` says the approval ended. It is served only for a run that ran the flow body armed now. That used to be proven from this process's registration history (the newest registration, registered before the run started), so every restart and every re-registration of the flow, a package reload included, dropped the line from every earlier request of that flow. Two narrow cases served it for a body the run did not run: a rollback made before the run started and undone after it, and a replica that registered an edit before another replica started the run on the older body.

The witness is now the body's content. A run's terminal `sys_automation_run` row carries `flow_checksum`, the content checksum of the body it ran (the identity the metadata history keys a stored flow's versions by), stamped on the run's context where it starts and carried through every pause and resume. The approvals plugin serves `ended` only when that checksum equals the checksum of the body armed now. A restart, another server, or the same content registered again keeps the answer; a body with other content never answers in the run's place.

- `@objectstack/service-automation`: `AutomationEngine.getRunFlowChecksum(runId)` (read as `getRun` reads the run: memory, terminal row, paused row) and `AutomationEngine.getFlowBodyChecksum(flow)`; `RunRecord.flowChecksum`. A strand's row keeps its snapshot's pin in `flow_checksum`, as before. A run whose pinned body could no longer be found, and that resumed on another body, records none.
- `@objectstack/plugin-approvals`: reads the two; no longer reads `getFlowVersionHistory`.
- `@objectstack/spec`: the `ended` sentence on `ApprovalRequestRow.flow_route.outcome` says this.

Upgrading: a run that finished before this release has no checksum on its row, so its decided requests do not say the approval ended (they already lost the line at the restart the upgrade makes). Runs that finish after it keep the line.
