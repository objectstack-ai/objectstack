---
'@objectstack/core': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
---

feat(runtime): one disable switch for every customer agent, an installed package's sealed agent included

Clause-②: yes (widening)
Metadata-protocol: none

An administrator can now record any customer agent as switched off for the deployment, and back on, in one call: `POST /api/v1/security/_activation/agent/:name` with `{ "enabled": false }` or `{ "enabled": true }`. This covers an agent the organization wrote and an agent that arrived sealed in an installed package (ADR-0164 point 4). **Recording the switch does not stop the agent yet:** the agent run route refuses a switched-off agent once its consult point reads the ledger through the reader below, and until then a switched-off agent still runs.

- **Where the switch lives.** One row in the activation ledger, `sys_metadata_activation`, with `metadata_type: 'agent'`, the same ledger and door that already switch positions, permission sets, declared queues and assignment rules (ADR-0126 §4). The agent's definition is never edited, so a packaged agent stays sealed. No row means on.
- **Who may switch it.** A caller holding `manage_metadata`; under the `group` and `isolated` postures, the platform operator only (ADR-0126 §5), as for every ledger row.
- **The platform's own agents.** `ask` and `build`, and their retired spellings `data_chat` and `metadata_assistant`, are refused in either direction with `400 PLATFORM_AGENT_NOT_SWITCHABLE`, a new code registered in the error-code ledger.
- **The reader.** `@objectstack/core` exports `agentSwitchedOff(engine, name)` and `readDisabledAgentNames(engine)` for the run route's consult point. A read that fails throws rather than reading as "nothing switched off".
- **A name two packages hold has no switch yet.** The door refuses it `409`, naming both holders, and takes no package address for an agent; the switch addressed by package as well as by name follows.
- **Unchanged.** The definition's `active` key is untouched; a consult point that reads both the definition and the ledger refuses an agent that either one switches off. Nothing an author can write changes.
