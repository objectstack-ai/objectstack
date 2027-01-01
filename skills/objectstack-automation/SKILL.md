---
name: objectstack-automation
description: >
  Automate an ObjectStack app, in a project or through MCP: act when a record is
  created or changes, on a schedule or from a webhook; approvals, notifications,
  assignment rules, and screen flows / wizards that branch between steps. Use
  when the request is "when X happens, do Y" or you are editing `*.flow.ts`. Not
  for validation rules or record hooks on an object (objectstack-data), or
  kernel / plugin events (objectstack-platform).
license: Apache-2.0
compatibility: Requires @objectstack/spec 19.x (Zod v4 schemas)
metadata:
  author: objectstack-ai
  version: "19.1.0"
  domain: automation
  tags: flow, workflow, trigger, approval, state-machine, scheduled, webhook
---

# Automation Design

## First checks

1. **Version.** The installed `@objectstack/spec` wins over this skill's
   `compatibility` line.
2. **Read what exists**: the object's fields and option `value`s, the flows
   bound to it, the stack's functions, queues and connectors.
3. **Read the type's contract, never recall a key.**
   [_index.md](./references/_index.md) points at each type's Zod source.
4. **Verify before reporting done.** `os validate`; CEL checks:
   **objectstack-formula** § Verify your work.

**Nothing to read yet?** Say so in a line, then still give the whole
definition as code.

## Where to go

Open the file before you write.

- Flow types, control-flow nodes, triggers and `requires` capabilities, an
  installed package's flow, assignment rules, the rest of each section below:
  [examples-flows.md](./references/examples-flows.md)
- An approval, a send-back, an escalation, a state machine:
  [state-machines-and-approvals.md](./references/state-machines-and-approvals.md)
- A vendor integration or callback:
  [integration-recipes.md](./references/integration-recipes.md)

## Flows

**In a project a flow is `defineFlow({ … })` in a `*.flow.ts`**; a JSON block
is that literal. Its `type`: `autolaunched`, `screen`, `record_change`, `api`
(inbound webhook), or `schedule`: a cron / interval cadence on the
**start node's `config.schedule`**, or a per-record date sweep
(`config.timeRelative`).

`variables` is an **array**; a variable has no `label`:
`variables: [{ name: 'case_id', type: 'text', isInput: true }]`.

**A trigger is the start node's `config`.** A record change:
`{ objectName: 'support_case', triggerType: 'record-after-update', condition: "previous.status != 'escalated' && record.status == 'escalated'" }`.
Guard a flow that writes its own object, or it re-triggers itself.

### Flow Node Types

A human sign-off is a `type: 'approval'` node.

#### Data Operations

| Node | Purpose |
|:--|:--|
| `assignment` | Set variable values |
| `create_record` / `update_record` / `delete_record` | `create_record` with a list in `collection` (CEL envelope or inline array, at most 10,000 items) creates one record per item, instead of a `loop`. `fields` read each as `item`; `iteratorVariable` renames it, refused without `collection` |
| `get_record` | Fetch one record by filter; with `limit` above 1, a list (**no `query_record`**). Unordered without `sort: [{ field, order }]`; a misspelt or dotted field is refused at save |
| `save_notice` | Tell the saver what this save started — not after a pause; translated under `flows.{flow}.notices.{node_id}.message` in the saver's locale: **objectstack-data** `rules/lifecycle.md` § Save Notice |

#### External Integration

| Node | Purpose |
|:--|:--|
| `http` | Set `timeoutMs`. `url` and `headers` are served to every member who can read flows: never a credential there, use a declared connector. Retried after a record change: `durable: true` |
| `connector_action` | A declared connector's action |
| `script` | *Valid-but-silently-wrong* #3 |
| `screen` | Screen flows only: `config.fields[]`. An upload is `type: 'file'`, a link to a created record `type: 'record_link'`; Next / Submit is never authored. A client answers with that screen's `screenNodeId` and `screenVisitId`, or a repeated answer fills the next screen |

### `notify`

```json
{ "id": "tell_owner", "type": "notify", "label": "Notify Owner", "config": {
    "recipients": { "dialect": "cel", "source": "record.owner_id" },
    "title": "Done: {{ record.title }}",
    "channels": ["inbox"]
} }
```

- `recipients` — REQUIRED: id, list, or envelope yielding USER ids. A non-user
  is `{ "emailField": "applicant_email" }` with `channels: 'email'` alone; an
  audience is a selector string (`team:ID`, `owner_of:OBJECT:ID`,
  `org:members`).
- `title` is inline XOR `template`. With no `sourceObject` + `sourceId` and no
  `actionUrl` the notice links to the trigger record.
- `dedupKey` — optional text slot: while the key's notification is kept
  (90 days by default), one send per key in this organization, flow and step,
  so a rerun on the same record needs no "already sent" field. Key on the record's id and what
  makes a notice new (a date, a status). A repeat skips the step on every
  channel, with a step warning.

An option label in a notice: `{{ stage | option:opportunity.stage }}` in the mail
`template` (each recipient's language; refused in inline `title` / `message`) — never `label()` in `templateData`, evaluated once per run, before
fan-out.

### Failure routing & `runAs`

- **A failed node is routed by a `fault` edge**, `{ source, target, type: 'fault' }`.
  A `label: 'error'` alone does nothing: an ordinary edge traverses on SUCCESS.
- **Writing a `readonly` field? Set `runAs: 'system'`** (no update stores a
  roll-up). Under the default `runAs: 'user'` the engine **strips** it and the
  step succeeds. A button starts a system flow only as `screen` / `api`, or
  through a `subflow` node.
- **Elevation stops at identity assignment**: a `runAs: 'system'` flow or a
  job writing `sys_user_position`, `sys_user_permission_set`, `sys_invitation`
  or `sys_member` gets `PERMISSION_DENIED`, as does an update or delete on a
  `managedBy: 'append-only'` object (`sys_audit_log`). Grant from a
  `runAs: 'user'` flow: the delegated-administration gate judges the user it
  acts for (after approval, the decider), named in `granted_by`. A permission
  set needs `reason` and a future `valid_until`.
- **A guest's write (public form, anonymous door) keeps the `runAs: 'system'`
  record-change run it fires in that guest's organization**: no decider
  widens it, and it starts no `runAs: 'system'` child (`subflow`, `map`).
  Cross organizations from a schedule; past a decision a `runAs: 'user'`
  child runs as the decider.
- **A `runAs: 'system'` sweep must pin its organization**, or it reads and
  writes across every tenant.
- **Who starts a flow by name is a member of an organization, holding the
  flow's `requiredPermissions: ['…']`.** Gate an elevated flow there, never on
  `current_user.positions` inside it.

### Filter operands (`config.filter`)

A whole-string query placeholder (`{today}`) passes through verbatim. **An
operand that evaluates to `null` refuses the node.**

## Valid-but-silently-wrong (passes build, fails at runtime)

1. **A value slot takes a literal or a CEL envelope — never a `{…}` token.**
   In `assignments.*`, `fields.*`, `inputs.*`, notify `recipients`, `http`
   `body` and every `filter` operand a string is the literal text it spells;
   `os validate` refuses the token (`expression-invalid`). Text slots (notify
   `title` / `message`, `http` `url`) render `{{ }}` holes.
2. **`create_record`'s `outputVariable` holds the RECORD, not its id**
   (✅ CEL `newRec.id`); with `collection`,
   `{ total, created, refused, ids, refusals }`. That step can succeed with
   records refused: check `refused`.
3. **A `script` node runs ONE of `config.body` (`{ language: 'js', source }`),
   `config.handler` (syncable package) or a registered `config.function`.**
   PURE compute: gets `ctx.input`, returns a value a later
   `update_record` persists:

   ```json
   [
     { "id": "ai", "type": "script", "label": "Triage", "config": {
       "function": "helpdesk.triage", "outputVariable": "ai",
       "inputs": { "id": { "dialect": "cel", "source": "record.id" } } } }
   ]
   ```

   A function that writes where the platform cannot see declares it (project
   code, no JSON form):

   ```ts
   defineStack({ functions: { 'billing.sync': { handler: syncBilling, effect: 'writes' } } });
   ```

4. **A `select` is compared and written by its option `value`, never its
   label.**

## Assignment rules

Routing a new record to a queue or a person is a stack `assignmentRules`
entry, ⛔ never a hook that picks an owner, nor a counter field:

`defineAssignmentRule({ name: 'crm_case_intake', object: 'crm_case', entries: [{ name: 'rest', assignTo: { type: 'queue', value: 'crm_support_intake' }, strategy: 'round_robin' }] })`

## Integrations are declared, not coded

A vendor system reachable over HTTP is a `connectors:` entry inside the app
(`provider: 'openapi' | 'mcp' | 'rest'`, a packaged spec,
`auth.credentialRef`). Never a plugin.
