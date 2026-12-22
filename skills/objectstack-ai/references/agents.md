# An agent of your own (`agent`)

An administrator may build an agent in a package the customer writes
(ADR-0164): under `agents` on the stack or as a `*.agent.ts` / `*.agent.yml`
file.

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

- **Required**: `name`, `label` and `instructions`, the prompt;
  `description` is display text for administrators.
- **`writeBack`** names where a run's answer goes: `object` and its
  `field`, or `fields` (1 to 5 `{ field, allowedValues? }`, one value each;
  never both). A field is `text`, `textarea`, `markdown`, `number` with
  `min` and `max`, `boolean`, or a one-value `select` with its own `options`;
  `allowedValues` narrows a select to some option `value`s. Publish, and
  `os validate` / `build` for an object they can see, refuse any other target,
  an unknown object or field and a field named twice (`agent-write-back-*`;
  for `html`, add a `textarea`). ☁️ Until your AI service writes typed
  fields, a hosted run writes one `text`, `textarea` or `markdown` `field`.
- **`trigger`** ☁️ starts a background run after a committed save of a
  `writeBack.object` record: `on` is `'create'`, `'update'` or `'write'`
  (either). No `object` key, no `delete`, no schedule.
- **`trigger.condition`** is CEL over `record` and `previous` (`null` on a
  create), a string or a `P` literal (objectstack-formula):
  `"previous.status != 'escalated' && record.status == 'escalated'"`. Blank is
  refused; one that faults at a save starts nothing and is logged.
- **An update of only write-back fields starts no run.** The open
  edition saves a trigger and runs nothing: a host provides the runner, and
  `requires` lists `triggers` (and `automation` for a `condition`).
- **A chain of runs is capped at five.** What a run writes, directly or
  through a hook, flow or approval step, does not start that agent again. It
  may start others; a save a bound stops is handed to the host as a refusal.
  A decision naming a person (signed-in session or action link) ends the
  chain; one by API key keeps it. A person's edit starts a chain for each
  agent it triggers: two agents triggered by updates of one object answer
  each other for up to ten runs per edit. No bound here stops a chain that
  spreads across records (the rate on one record and any budget are the
  host's ☁️). Give each agent a `condition` the other's answer leaves false.
- **A background run needs an account and the switch** ☁️. Where the host
  serves `GET` / `PUT /api/v1/ai/agents/:agentName/background`, an
  organization administrator binds an AI service account (kind `agent`, never
  a person) on the agent's **Background** tab in Studio and turns the switch
  on; it starts off, and a save made while off never runs.
  Binding grants nothing. `notRunningReason` names the first blocker, in
  fixing order: `not_configured` (also where the route is not served),
  `free_plan`, `agent_disabled`, `agent_inactive`, `no_trigger` (none
  published), `no_account`, `account_suspended`, `account_retired`,
  `no_seat`, `paused`; `free_plan` and `no_seat` are the host's.
- **Existing records** ☁️. A trigger never reaches records saved before it. At
  the foot of the **Background** tab an administrator picks up to 500 of them
  and the published agent runs once on each, one at a time, as the bound
  account. It needs `writeBack`, an account and the switch, and no `trigger`.
- **The Runs tab** ☁️ shows each run's `trigger`: `record_create` or
  `record_update` in the background, `batch` for picked existing records. A run a check stopped is `skipped`,
  called no model and carries a `skipReason`; for a bound that is
  `same_agent`, `chain_cap` or `rate`, and `chainRootRunId` names the chain's
  first run.
- **`skills`** take `surface` `'ask'` or `'both'`. Publish refuses a name no
  skill carries (install too); one switched off in the agent's package or its
  pair (an app and the `<app>.custom` that customizes it), or the environment
  for an agent in no package (switch it on or drop it); else one held only
  outside `dependencies` (declare it), or by two of them or one and the
  platform (keep one). Publish reads one switched off elsewhere as missing:
  switch it on.
- **Refused on a package's agent**, at build, publish and install
  (`agent-authoring-withdrawn`): a platform name (`ask`, `build`, their retired
  aliases), `surface: 'build'`, a `trigger` with no `writeBack` and a
  `trigger.condition` that is not valid CEL.
- **`access` and `permissions` are removed** (19.1.0). No key names who may run
  an agent or a user to run as: it acts as the person who runs it, under
  their permission sets; a triggered run acts as the AI service account
  bound to the agent, with that account's grants, never as whoever saved the
  record (ADR-0165). The parse refuses each, so delete both;
  `os migrate meta --from 18 --write` does it. A package whose
  `engines.protocol` floor is below 19.1.0 still installs, with both deleted
  from its top-level `agents`.
- **Never overridden** by a package or environment: edit an agent in the
  package that wrote it, or add one under a new name.
- **Not offered in chat**: `app.defaultAgent` takes `ask` or `build` only. No
  action, page button or flow step runs an agent.
