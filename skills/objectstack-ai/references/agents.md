# An agent of your own (`agent`)

An administrator may build an agent in a package the customer writes
(ADR-0164). It is a job, not a chat persona: fixed `instructions` run ☁️ on
**one record**, and the platform writes the answer into **one field**. Author
it under `agents` on the stack, or as a `*.agent.ts` / `*.agent.yml` file.

<!-- os:check -->
```typescript
import { defineAgent } from '@objectstack/spec';

export default defineAgent({
  name: 'case_triage',
  label: 'Case Triage',
  description: 'Summarises a new case for the queue lead.',
  instructions: 'Summarise the case in three lines.',
  writeBack: { object: 'support_case', field: 'ai_summary' },
  trigger: { on: 'create' },
});
```

- **`description`** is display text for the administrators who choose or
  review the agent. It is never the prompt: `instructions` is.
- **Required**: `name`, `label` and `instructions`.
- **`writeBack`** names where a run's final answer is written: that field of
  the record the run was given, or nothing. `object` must exist and `field`
  must be a field it declares of type `text`, `textarea` or `markdown`. Publish
  refuses any other target with the reason, and so do `os validate` and
  `os build` for an object they can see (`agent-write-back-object-unknown`,
  `agent-write-back-field-unknown`, `agent-write-back-field-not-text`), `html`
  and `richtext` included: add a `textarea` field and name it.
- **`trigger`** ☁️ starts a background run after a committed save of a
  `writeBack.object` record: `on` is `'create'`, `'update'` or `'write'`
  (either). No `object` key, no `delete`, no schedule. With no trigger, only a
  person runs the agent.
- **`trigger.condition`** is CEL over `record` and `previous` (`null` on a
  create), a string or a `P` literal (objectstack-formula):
  `"previous.status != 'escalated' && record.status == 'escalated'"`. Blank is
  refused; one that faults at a save starts nothing and is logged.
- **An update that changed only the write-back field starts no run.** The open
  edition saves a trigger and runs nothing: a host provides the runner, and
  `requires` lists `triggers` (and `automation` for a `condition`).
- **A chain of runs is bounded.** What a run writes, directly or through a
  hook, flow or approval step, does not start that agent again. It may start
  another, up to five runs in a chain; a save that a bound stops is handed to
  the host, which lists it as a `skipped` run (`same_agent`, `chain_cap`,
  `rate`) whose `chainRootRunId` names the chain's first run. A decision that
  names a person (signed-in session or action link) ends the chain, so the
  count restarts; one by API key keeps it.
  The cap is per chain, and a person's edit starts a chain for each agent it
  triggers: two agents whose triggers include updates of one object answer
  each other for up to ten runs on each edit. No bound here stops a chain that
  spreads across records (the rate on one record and any budget are the
  host's ☁️). Give each agent a `condition` the other's answer leaves false.
- **A background run needs an account and the switch** ☁️. On the agent's
  **Background** tab in Studio an organization administrator binds an AI
  service account (a user of kind `agent`; a person is refused) and turns
  background runs on; the switch starts off, and a save made while it is off
  never runs. Binding grants nothing: the run reads and writes with the
  account's own permission sets. The tab reads
  `GET /api/v1/ai/agents/:agentName/background`, whose `notRunningReason`
  names the first blocker, in fixing order: `not_configured` (the open
  edition's answer), `free_plan`, `agent_disabled`, `agent_inactive`,
  `no_trigger`, `no_account`, `account_suspended`, `account_retired`,
  `no_seat`, `paused`; `free_plan` and `no_seat` are the host's.
- **The Runs tab lists background runs** ☁️ with `trigger` `record_create` or
  `record_update` (absent: a test-panel run). A run a check stopped is
  `skipped` with a `skipReason` (`AiAgentRunSkipReasonSchema`,
  `@objectstack/spec/api`) and called no model.
- **`skills`** take `ask`-surface skills (`surface` `'ask'` or `'both'`); a name
  no skill carries is refused at publish and at install.
- **Refused on a package's agent**, at build, publish and install
  (`agent-authoring-withdrawn`): a platform name (`ask`, `build`, their retired
  aliases), `surface: 'build'`, a `trigger` with no `writeBack` and a
  `trigger.condition` that is not valid CEL.
- **`access` and `permissions` are removed** (19.1.0). No key names who may run
  an agent or a user to run as: it acts as the person who runs it, under that
  person's permission sets; a triggered run acts as the AI service account its
  host binds to the agent, never as whoever saved the record (ADR-0165). The
  parse refuses each key with its own message, so delete both;
  `os migrate meta --from 18 --write` does it. A package whose
  `engines.protocol` floor is below 19.1.0 still installs, with both deleted
  from its top-level `agents`.
- **Never overridden.** No package or environment replaces an agent at its
  name: edit one in the package that wrote it, or build a new one under a new
  name.
- **Not offered in chat**: `app.defaultAgent` takes `ask` or `build` only, and
  skills still extend those two. No action, page button or flow step runs an
  agent.
