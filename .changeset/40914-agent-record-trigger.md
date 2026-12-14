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

- `AgentSchema.trigger` (optional, closed shape): `{ on: 'create' | 'update' | 'write', condition? }`. It starts the agent in the background after a record of its `writeBack.object` is created, updated or either, when the optional CEL `condition` over `record` and `previous` holds. `condition` is an evaluated slot like every other predicate slot (`EvaluatedExpressionInputSchema`): a bare non-blank CEL string or a `{ dialect: 'cel', source }` envelope (a `P` literal); a blank or whitespace-only condition is refused. Exports `AGENT_TRIGGER_EVENTS`.
- Two bounds join `customerAgentBoundViolations` (`@objectstack/lint`), the judgement `os validate` / `build` / `lint`, the runtime publish door for `agent` writes and the install-local door share (rule `agent-authoring-withdrawn`): a `trigger` on an agent with no `writeBack` (path `agents[i].trigger`), and a `trigger.condition` that is not a valid CEL predicate, judged by the validator a flow's start condition goes through (`validateExpression('predicate', …)`, path `agents[i].trigger.condition`).
- New contract `IAgentRunDispatcher` in `@objectstack/spec/contracts`, registered under `AGENT_RUN_DISPATCHER_SERVICE` (`'agent-run-dispatcher'`) by the host that runs agents. A message (`AgentRunDispatch`) carries the agent, the object, the record id, the event (`create` / `update`), the organization and, once the agent chain lands, the chain (`AgentRunChain`, opaque for now). Only this message half is declared: the refusal a chain bound hands over, and the spelling of a skipped run's reasons, arrive with the changes that build them. A host registers its dispatcher before `kernel:ready`, where the reader resolves it once.
- `@objectstack/trigger-record-change`: `AgentRecordTrigger` binds each published, active agent's trigger, but only where a dispatcher is registered; with none (the open edition) nothing is bound and the server says so once. A save hands over after its unit of work commits (never for a rolled-back unit), at most once, and never fails because of the dispatcher. `skipTriggers` / `skipAutomations`, a disabled object package, an update that changed only the write-back field (only the fields the write names are compared with the pre-image, so a `formula` the engine hydrates onto the after-row is never a change; `formula` / `summary` / `autonumber` and stamped `readonly` + `system` fields are not counted), a condition that does not hold or cannot be evaluated, and an agent switched off in the activation ledger all hand nothing over. The condition goes through the automation engine's `evaluateCondition`, over the roots a record-change flow's start condition reads (`RecordChangeTrigger.conditionRoots`). The plugin re-reads the published agents on an `agent` metadata mutation and on `metadata:reloaded`.
- The Studio agent form offers `trigger` in a new "Background trigger" section. The metadata-form translation bundles in `@objectstack/platform-objects` are regenerated, with zh-CN, ja-JP and es-ES translations for the new text; the other locales fall back to English for it.
- Not built here: the runner itself, the identity a background run takes (ADR-0165 D4 decides the agent's AI service account for the runner), and the chain bounds of ADR-0165 D6, so nothing yet stops one agent's answer from starting another. The trigger is read by the record-change trigger plugin, so a stack needs the `triggers` capability for any agent trigger to bind.
