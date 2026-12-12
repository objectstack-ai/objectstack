---
"@objectstack/spec": patch
"@objectstack/objectql": patch
"@objectstack/plugin-audit": patch
"@objectstack/runtime": patch
---

Clause-②: yes
Metadata-protocol: none

An agent run's write can now be told apart from a chat's in the audit log (ADR-0164 D6). `ExecutionContext.performedBy` gains an optional `runId`: the id of the run record the server opened when a person ran an agent on a record, set beside `agentId` and never for a chat turn. The engine copies it to hooks as `HookContext.provenance.performedByRunId`, and the record-write audit writer records it as `sys_audit_log.metadata.agent_run_id`, only when the in-product agent is the recorded performer (the same rule as `conversation_id`); the action-invocation, data-export and dataset-query rows carry it by the same shared rule, and a lowered hook body sees it on `ctx.provenance` like the other marks. `performedBy.agentId`'s contract text now covers an agent run as well as a chat. Nothing changes for a write without `runId`, and an OAuth client row never carries it. No producer in this repository sets `runId` yet; the hosted agent run is the first.
