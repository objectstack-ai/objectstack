---
'@objectstack/core': patch
'@objectstack/spec': patch
---

feat(core): the in-process entrance of a background agent run, as its AI service account

Clause-②: yes
Metadata-protocol: none

`@objectstack/core` exports `resolveAgentAccountRunContext(ql, { accountId, agentId, runId })` (ADR-0165 D4 and D5). The host that runs background agent runs calls it at the start of a run and again for each call the run makes into the data engine. It answers the account's execution context: `userId` is the account, `principalKind` is `'agent'`, there is no `onBehalfOf` and never `isSystem`, the grants are the account's own in its one organization (read by the resolver a key's admission uses), and `performedBy` is `{ agentId, runId }`. The agent ceiling holds at evaluation as for any agent principal, so an account holding View All still reads no private record that is not its own. A write made with it lands in `sys_audit_log` with `performed_by` the agent, `on_behalf_of` the account and `agent_run_id` the run.

It refuses with `AgentAccountRunRefusedError` (`PERMISSION_DENIED`, `403`, recognised by `isAgentAccountRunRefusedError`) and returns no envelope when the id is not an AI service account (a person included), when the account's ban is in force, when it holds no current membership (retired), when it holds more than one, or when the host names the account's own id as the agent (the performer is the agent definition, never the account). A store read that fails raises `AuthzStoreUnavailableError`, as every admission does. Suspending or retiring an account stops a run at its next call.

It is not an HTTP route, an MCP tool or a member of the api handed to hooks and flows. Nothing changes for any existing caller.

`@objectstack/spec` changes descriptions only, no schema: `ExecutionContext.performedBy` with its `agentId` and `runId`, and `HookContext.provenance.performedByAgentId` and `performedByRunId`, now say that an agent run has two possible subjects in `userId`. A run is the signed-in person's in the test panel. In the background it is the agent's AI service account, which is then the subject the write is authorized as (ADR-0165 D5). Before, they said `userId` was always the person.
