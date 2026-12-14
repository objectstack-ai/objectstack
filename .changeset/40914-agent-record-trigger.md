---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/trigger-record-change': minor
'@objectstack/platform-objects': minor
---

feat(spec): an agent may carry a record trigger, handed to a background runner after the save commits

Clause-②: yes
Metadata-protocol: added

Second slice of customer-built agents (ADR-0165 D1–D3):

- `AgentSchema.trigger` (optional, closed shape): `{ on: 'create' | 'update' | 'write', condition?: string }`. It starts the agent in the background after a record of its `writeBack.object` is created, updated or either, when the optional CEL `condition` over `record` and `previous` holds. Exports `AGENT_TRIGGER_EVENTS`.
- A `trigger` on an agent with no `writeBack` is refused at `os validate` / `build` / `lint`, at the runtime publish door for `agent` writes, and at the install-local door: one more bound in `customerAgentBoundViolations` (`@objectstack/lint`), the judgement all three share (rule `agent-authoring-withdrawn`, path `agents[i].trigger`).
- New contract `IAgentRunDispatcher` in `@objectstack/spec/contracts`, registered under `AGENT_RUN_DISPATCHER_SERVICE` (`'agent-run-dispatcher'`) by the host that runs agents. A message (`AgentRunDispatch`) carries the agent, the object, the record id, the event (`create` / `update`), the organization and, once the agent chain lands, the chain (`AgentRunChain`, opaque for now). The refusal shape `AgentRunRefusal` and `refuse()` are declared for the chain's bounds, which nothing calls yet.
- `@objectstack/trigger-record-change`: `AgentRecordTrigger` binds each published, active agent's trigger, but only where a dispatcher is registered; with none (the open edition) nothing is bound and the server says so once. A save hands over after its unit of work commits (never for a rolled-back unit), at most once, and never fails because of the dispatcher. `skipTriggers` / `skipAutomations`, a disabled object package, an update that changed only the write-back field (stamped `readonly` + `system` fields not counted), a condition that does not hold or cannot be evaluated, and an agent switched off in the activation ledger all hand nothing over. The condition goes through the automation engine's `evaluateCondition`, over the roots a record-change flow's start condition reads (`RecordChangeTrigger.conditionRoots`). The plugin re-reads the published agents on an `agent` metadata mutation and on `metadata:reloaded`.
- The Studio agent form offers `trigger` in a new "Background trigger" section. The metadata-form translation bundles in `@objectstack/platform-objects` are regenerated, with zh-CN, ja-JP and es-ES translations for the new text; the other locales fall back to English for it.
