# Automation — flows, triggers and assignment rules

> **Predicates and conditions are CEL** — every `condition` / `guard` /
> `entryCondition` / filter `value` is an **Expression** envelope: a plain CEL
> string, or the `P\`...\`` / `cel\`...\`` tag (author-time validation); pick one
> per file.

## Flow Types

| Type | When to Use |
|:--|:--|
| `autolaunched` | No user interaction: started by events, APIs or other flows |
| `screen` | Shows UI screens |
| `schedule` | `SKILL.md` § Flows |
| `record_change` | Fires on record create/update/delete. `autolaunched` + the same `record-*` binding behaves identically; `record_change` also opts into the trigger-readiness lint |
| `api` | Inbound **webhook**; a flow only ever started explicitly is `autolaunched` |

**A stepped form over one object that never branches** is no flow: an **objectstack-ui** named form view (`type: 'wizard'`) a `type: 'form'` action opens.

## A flow an installed package ships

It is read-only. To change it, save
a same-named flow in the base's paired `.custom` package declaring
`overrides: { package: '<base>', basedOn: '<base version>' }`
(**objectstack-platform** § Customizing an installed package): it is armed in the
base's place, keeps the base's name and its one activation switch
(`POST /api/v1/automation/:name/toggle`, `{ enabled: false }` = off for this
deployment), and a run suspended on the old body finishes on that body. An
undeclared same-named flow in the pair or in a dependent is refused at publish.
A flow *beside* it is "Save as new": `POST /api/v1/automation/:name/clone`
`{ name, label, package? }` lands the copy switched off in the pair, never
package-less; a flow holding a `secret` / `signingSecret` is refused (`409`): author
it anew.

A package ships a flow **switched off** with `defaultActive: false` (beside
`status: 'active'`): unarmed (`_status` `enabled: false`) until an administrator
turns that switch on, which then outlives restart, upgrade and reinstall.
`status: 'obsolete'` disarms past the switch; a flow authored in the deployment
is refused the key (its switch is `status`).

## Flow Node Types

Built-in (plugins register more; a `type` none runs is refused at a server's publish, `flow-node-type-no-executor`):

### Control Flow

| Node | Purpose |
|:--|:--|
| `start` | Entry point: exactly one per flow |
| `end` | Exit point: one or more |
| `decision` | Branch by **edge `condition` predicates**, not node config |
| `loop` | Iterate a **nested `config.body` region** once per item of `config.collection` — a CEL value envelope or an inline list, never a string; `iteratorVariable` (default `item`) and optional `indexVariable` bind inside it, `maxIterations` caps it |
| `parallel` | Fan out into `config.branches[]` (≥ 2 regions) run concurrently, **joined implicitly** at block end |
| `try_catch` | Run `config.try`; on failure run `config.catch` with the error in `errorVariable` (default `$error`); `config.retry` re-runs `try` with backoff first; in a `record-after-*` flow it (or `errorHandling.strategy: 'retry'`) may not reach an inline `http` / `connector_action`: the save would wait out every attempt. Inside a `subflow` / `map` child, retried by either flow, that is **silent**: the flow saves but never arms (`GET /api/v1/automation/_status`: `bound: false`, `unboundCause: retried_callout_in_subflow`) until the child's `http` is `durable: true` or nothing retries the call. **No `finally`** — the container's ordinary out-edges are the continuation |
| `map` | Sequential multi-instance — invoke the `config.flowName` flow (named as `subflow`'s) per item of `config.collection` (shaped as `loop`'s); each may pause (batch approvals); a refused name fails it at the first item |
| `wait` | Pause for a timer or a named signal |
| `subflow` | Invoke the flow bare `config.flowName` names: a package's flow gets its own, else the one holder in its `dependencies` closure plus `sys`; a package-less flow, the environment's, else the one package holder. Else the node fails at run time (`subflow 'X' failed: …` naming every candidate; no `code`): `outside-closure` — held only by an undeclared package (declare it) or the environment; `ambiguous-in-closure` / `ambiguous-in-environment` — two packages hold it (package / package-less caller). At publish a name no part of the deployment holds is refused (`422 INVALID_METADATA`, `flow-subflow-unknown`): save the called flow first, a draft counts. `os validate` only warns, on any name this stack lacks, a correct cross-package call included |
| `parallel_gateway` / `join_gateway` / `boundary_event` | BPMN-interop forms a `parallel` / `try_catch` container lowers into; author the container |

### External Integration — the rest

| Node | Beyond its `SKILL.md` row |
|:--|:--|
| `http` | Without `timeoutMs` it has no timeout and warns (`flow-http-timeout-missing`). Of the served definition only `signingSecret` and a start node's `secret` are withheld. `durable: true` is outbox-queued, else sent once in the background, unretried; no response |
| `connector_action` | Or a plugin's action. The `inputSchema` fit reads `required`, `type`, `items` and a key outside listed `properties`: a breach fails the step `VALIDATION_ERROR` (`fault`-routable); `os validate` does not judge that fit yet. Retried after a record change: drop the retry, or run the flow on demand / on a schedule |
| `screen` | `config.fields[]`: `{ name, label, type, required, options, defaultValue }`, `type` in `SCREEN_FIELD_TYPES`; `'file'` resumes with the `sys_file` id bound to `name` — a later `create_record` / `update_record` writes it into a `file` field, which claims the file: collect first, write after the last screen. `'record_link'` (never `'record'`, an object field type) takes no input: it shows the `reference` record whose id `defaultValue` evaluates to, by display name, as a link to its record page: `{ name: 'account_link', type: 'record_link', reference: 'crm_account', defaultValue: { dialect: 'cel', source: 'account.id' } }` over a `create_record` `outputVariable: 'account'`. Both keys required; `required` / `options` / `placeholder` / `min` / `max` refused; a resume value under its name refused (`400 INVALID_SCREEN_INPUT`). A completed `end` `message` is refused and a markdown link in a screen `description` renders literally. The engine reads the graph when the screen pauses and serves `progress`, which alone labels the button and draws "Step N of M". A `decision`, `fault` edge, loop back, non-screen pause (`approval`, `wait`) or `subflow` after a screen means "Next", no count. `progress` in a node `config` is refused. With a `title` or `description` and no fields, by default it pauses where a person started the run (button, console) and a run no person started (record change, schedule, webhook, a call to a declared `type: 'flow'` endpoint) passes it; `waitForInput: false` skips it, `true` stops every run. Over MCP `run_action` returns the paused screen with `fields: []`; `resume_run` with `values: {}` continues it. Each answer names its screen with `screenNodeId` (the screen's `nodeId`). Give the screens of a flow, and of the flows it calls, different node ids: a late or repeated answer is then refused, unless the run shows that same screen again |

## `notify` — the rest

An undeclared key is a named parse error. **RAW** keys are read as written:
a `{token}` in one is refused.

- `recipients` — a CSV is ONE id. `emailField` names an `email` field of the
  trigger record. An envelope yielding an address no user holds fails the node.
- `template` is RAW and localizable. `message` — body; only with inline `title`:
  `"message": "Closed {{ record.closed_at | date:long }}"`.
- RAW: `topic` (default `'notify'`), `severity` (CLOSED enum
  `info` | `warning` | `critical`), `channels` (default inbox).
- `sourceObject` + `sourceId` — one without the other is dropped. The trigger
  record is the link only when there is one (not on delete/before-create).
  `actionUrl` overrides the pair:
  `"sourceObject": "task", "sourceId": { "dialect": "cel", "source": "record.id" }, "actionUrl": "/tasks/{{ record.id }}"`.

A recipient string, written or evaluated, may be an audience selector:

- `team:ID` — that team's members.
- `owner_of:OBJECT:ID` — that record's owner; a computed id: `source: "'owner_of:crm_case:' + record.case_id"`.
- `org:members` — every member of the run's organization, else that of the record the notification is about, else nobody (`single` posture: a `schedule` flow declaring no `organization`, no record). Any other `org:` value reaches nobody too. Each warns in the server log only; the node succeeds.

## Failure routing & `runAs` — the rest

> **A `fault` edge**: `os validate` reports an `error`-labelled
> ordinary edge (`flow-error-label-not-fault`). A handled failure does not consume the
> flow-level retry (`errorHandling.strategy: 'retry'`), which replays from the
> start — prefer a fault edge for a local failure. The handler reads
> `{{ <nodeId>.error }}` (run-wide `{{ $error.message }}`; in CEL,
> `vars["$error"]`); the run then reports success and the failed step stays in
> the trace.

| ROUTES (runtime failure) | Does NOT route (fatal either way) |
|:--|:--|
| 404, rate-limit, rejected write, failed subflow | missing required config key (`objectName`, `url`, `flowName`, `connectorId`/`actionId`); filter operand that evaluated to `null` or a non-value; graph past the nesting ceiling; unscoped run |

> **A `readonly` field** (approval stamps, SLA markers): the step's warnings
> name the strip from `create_record` / `update_record`; `os validate` /
> `os build` fail a `runAs:'user'` `update_record` writing one (`readonlyWhen`:
> a warning). No update stores a roll-up, whatever `runAs`: add a field whose
> `expression` reads it. A user starts no `runAs: 'system'` `autolaunched`,
> `record_change` or `schedule` flow by button, action, endpoint or trigger
> route (403 `PERMISSION_DENIED`).

> **Elevate the write, not the flow.** Prefer `SKILL.md`'s `subflow` route:
> raising a `screen` flow silently elevates every other write in it, and an
> `api` flow adds a webhook secret and an inbound endpoint no button uses.
>
> **A `runAs: 'system'` identity write** is refused on every operation, insert
> through purge, a system subflow included. Invitations and memberships change
> through the organization endpoints (row 1b, https://objectstack.ai/docs/permissions/system-context#1-authorization-and-scoping).
>
> **A `runAs: 'system'` sweep**: filter on the platform-injected tenant column,
> never re-declare it per object.

> **Who starts a flow by name is a member of an organization**: any other
> signed-in person but a platform administrator is answered
> `403 PERMISSION_DENIED`; a flow starting on its own trigger is not judged. An
> `authRequired: false` endpoint serves them as a guest, for a `runAs: 'user'`
> flow only: its data steps are refused before a human decision.

> **`requiredPermissions`**: the four entrances above refuse a non-system caller
> missing any named capability (`403 PERMISSION_DENIED`); an action starting
> the flow inherits the list. A `subflow` or `map` step asks the same of the
> user the run acts for, whatever the parent's `runAs`: a miss fails the step
> (`fault`-routable), the child never starts. A run naming no user holds no
> capability unless the server started it as the system (a schedule, a sweep,
> a door the system principal calls; never a record-change run, whatever wrote
> the record). A `runAs: 'system'` child is refused there (`PERMISSION_DENIED`),
> whatever its `requiredPermissions`, for a run begun for a guest, a run naming
> no user the server did not start as the system, and an AI service account.

> **A hook elevates itself with `runAs`, never with `sudo`.** An object hook
> (objectstack-data) declares its own `runAs: 'system' | 'user' | 'inherit'` —
> default `'inherit'`, the context of the write that fired it — scoping that
> hook's `ctx.api` data operations only, on the in-process `handler` and the
> sandboxed `body` alike. A `'user'` hook whose trigger resolved no user has
> its `ctx.api` data operations refused (`HOOK_UNSCOPED_DATA_ACCESS`, 403).

## Filter operands — the rest

- **Query placeholders** (`{current_user_id}`, `{current_year_start}`, …) go to the
  query engine; a flow variable never shadows one, and only `filter` gets this
  hand-off.
- **A `null` operand**: the dropped condition would let a routed `delete_record`
  empty the object while the run reports success. Route around the node with
  a `decision`; to match an empty field, write the literal `null`. A relation hop
  (`record.owner.email`) needs the start node's `config.expand` to list the
  field — else the fault names the missing hop, not the remedy.
- **A computed operand** is a string, number, bigint, boolean or date, or at an
  `$in` / `$nin` / `$between` comparand a list of them with no empty entry.
  Anything else fails the node as a guard. Make the expression evaluate to the
  compared value (for a record, its `id`), and write conditions in the filter
  itself.

## Value slots and the other silent traps — the rest

1. **Value slots** also: notify `templateData.*` / `sourceId`; `input.*` is
   `subflow` / `map`'s, `inputs.*` `script`'s, `collection` `loop` / `map` /
   `create_record`'s, `filter` a CRUD node's. A `{…}` token is refused at
   `os validate`, `registerFlow` and the executor. The spellings it is given:
   - a field that may be empty: `source: 'has(record.owner) ? record.owner : null'`
   - CEL refuses an absent key where the template wrote nothing, so nothing /
     `null` / a default is now YOUR call; an indexed path is `'record.tags[0]'`;
     a deep path guards each step: `has(vars.source) && has(vars.source.id) ? vars.source.id : null`
   - run user: `{$User.Id}` → `current_user.id`; a flow that can run without a
     user guards it, `current_user != null ? current_user.id : null`.
     `current_user` holds `id`, `positions`, `organizationId`, `isPlatformAdmin`
     only — an email or a name is a `sys_user` read by that id

   Text slots also: notify `actionUrl`, screen `title` / `description`, end
   `message`, `http` `headers`. A hole is a variable path, optional formatter
   (a `default:` argument is literal text, never a path), no logic; a `{…}` token there
   is refused with its `{{ }}` spelling. A date or the run user has no hole:
   assign it first (`assignments: { v: { dialect: 'cel', source:
   'current_user.id' } }`), then write `{{ v }}`.
   `create_record` / `update_record` `fields` also take a text slot, marked
   `{ dialect: 'template', source }`, for a sentence people read. It is written
   in the organization's language (Localization setting if set, else
   `i18n.defaultLocale`; key: **objectstack-i18n**), never the run starter's;
   untranslated, the authored text; an unreadable setting fails the node. A
   bare string stays a literal, never translated.

2. **`script`** (item 3). Two of `body` / `handler` / `function`, or none:
   refused. `body` `capabilities`: `log`, `crypto.uuid` only. `handler: fn,
   capabilities: []` names a function of a syncable package's `logic/`;
   `os push` refuses `function`, which suits an npm package or app code.
   An unregistered name fails loudly. The node persisting the entry's
   `outputVariable: 'ai'`:

   ```json
   { "id": "apply", "type": "update_record", "label": "Apply", "config": {
     "objectName": "helpdesk_ticket",
     "filter": { "id": { "dialect": "cel", "source": "record.id" } },
     "fields": { "category": { "dialect": "cel", "source": "ai.category" } } } }
   ```

   **The name resolves from the flow's package, as `subflow`'s `flowName`
   does**, the platform's ownerless function in every flow's reach; a
   `.custom` override reads as a package-less flow. Packages of two
   `namespace`s each run their own `normalize_phone`. One namespace (or
   none): both held at boot warn `Bare-name conflict at boot`; a later one
   installs but binds NONE of its functions or hooks (error `Failed to bind
   declarative hooks`): rename, or another namespace. If the flow's package
   holds none, two holders in reach or one only outside its `dependencies`
   closure fail the step as a guard (no `fault` edge; `$error.code:
   'RESOURCE_CONFLICT'` in a `try_catch`); a flow door's `innerRefusal` names
   each holder. Fix: declare the dependency, or rename.

   A function with `effect: 'writes'` declared: the run reports "cannot
   say" rather than `acted: 0`.

3. **`select`** (item 4). With a label, a start or edge
   `condition: "record.status == 'Lost'"`, or `filter` /
   `fields: { status: 'Lost' }`, is refused at publish (inline options), else
   matches no row or fails the run (`invalid_option`); a filter for rows still
   holding the label takes a CEL envelope operand.

## Triggers — Event-Driven Automation

### Prerequisite — declare the capabilities your nodes need

Metadata registers without its `defineStack({ requires })` token. Two pairs are
instead **refused** at `os validate` / `build` / `dev` / `serve` (422); neither
token implies the other:

| `requires` token | Turns on | Absent ⇒ |
|:--|:--|:--|
| `automation` | the flow engine + node executors | flows never execute |
| `triggers` + `automation` | `record-*` / schedule / `api` start bindings | auto-launched flow refused: `STACK_TRIGGER_CAPABILITY_REQUIRED` |
| `job`° | cron cadence + the `timeRelative` sweep | scheduled flows never launch |
| `queue`° | the inbound-webhook consumer | inbound POST answers **503** |
| `approvals` | `approval` / `approval_revise` (`plugin-approvals`) | no executor for the node type |
| `messaging`° | `notify` delivery to inbox (`sys_inbox_message`) | **silent:** success with `skipped: true` |
| `webhooks` + `realtime` | `defineStack({ webhooks })` outbound dispatch | declared webhook refused: `STACK_WEBHOOK_CAPABILITY_REQUIRED` |

° Always-on, so list it only under `--preset minimal` (**objectstack-platform** § `requires:`).

### Trigger Types (start-node `config.triggerType`)

`record-before-create` (can modify/reject) / `record-after-create` run on the
ObjectQL `beforeInsert` / `afterInsert` hooks, `record-before-update` /
`record-after-update` on `beforeUpdate` / `afterUpdate`, `record-before-delete`
/ `record-after-delete` on `beforeDelete` / `afterDelete`;
`record-before-write` / `record-after-write` are one flow on both the insert
and the update hooks.

### Trigger Configuration — on the `start` node

> **Prefer `record-after-*`.** A `record-before-*` flow that throws silently
> blocks the write — give it a user-facing message.

An inbound webhook: [integration-recipes.md](./integration-recipes.md#inbound-webhook-api-triggers-adr-0041-tier-1).

## Assignment rules

`assignmentRules` on the stack routes each inserted
row of an `ownership: 'user'` object whose `owner_id` and `queue` are both still
empty — once, after every `beforeInsert` hook, never on update, never refusing the
insert. Entries are ordered; the first whose `criteria` (CEL over
`record.*`) match decides:

<!-- os:check -->
```typescript
import { defineAssignmentRule } from '@objectstack/spec/automation';

export const caseIntake = defineAssignmentRule({
  name: 'crm_case_intake',
  object: 'crm_case',
  entries: [
    { name: 'urgent', criteria: 'record.priority == "urgent"',
      assignTo: { type: 'queue', value: 'crm_escalations' } }, // no strategy: parked for a claim
    { name: 'rest', assignTo: { type: 'queue', value: 'crm_support_intake' },
      strategy: 'least_loaded', load: 'record.status != "closed"' }, // or 'round_robin'; `load` only with least_loaded
  ],
});
```

`strategy` is for a queue target only; `assignTo: { type: 'user', value: '<id>' }`
names one owner, who holds the row only while an active member of its organization
(else ownerless). Queues are declared in `queues` (objectstack-data).

**A rule tells nobody**: it writes `owner_id` and `queue`, and no rule key
notifies. The person it picked is told by a flow on creation, which runs after
the write and sees that owner. Start `config`
`{ objectName: 'crm_case', triggerType: 'record-after-create', condition: '!isBlank(record.owner_id) && record.owner_id != record.created_by' }`,
then the `notify` of `SKILL.md` § `notify`, whose `recipients` already reads
`record.owner_id`. `!isBlank(…)`: a parked record (no `strategy`, or a queue
nobody staffs) has no owner, so nobody is told. A signed-in creator owns what
they file: the rule leaves it alone and they are not told. Whole flow:
https://objectstack.ai/docs/automation/queues-and-assignment-rules#tell-the-person-who-received-it

**A packaged rule's queue** is its package's own, else the one holder
in its `dependencies` closure plus `sys`: `acme.helpdesk` naming `acme.crm`'s queue
declares `dependencies: { 'acme.crm': '^1.0.0' }`. Else refused — `outside-closure`,
`ambiguous-in-closure` — the row is written ownerless, in no queue, and the server log warns once
(`… does not resolve … from the rule's package`). An organization's
`sys_assignment_rule` row and a rule no package ships read environment-wide (two
package holders: `ambiguous-in-environment`). A name no `queues` entry declares
reads the organization's `sys_queue` row.

## Long examples

### Flow Example — Auto-Escalate Overdue Cases

> **Nodes connect via `edges`**; a bare `next:` on a node is refused.
> `update_record` selects rows with **`filter`** — an ObjectQL `where` **map**
> of `field → value` / `field → { $operator: value }`, NOT the UI view-filter
> `[{ field, operator, value }]` triples — and writes with **`fields`**
> (one call updates *every* matching row).
> `label` is **required** on the flow and on every node, and every path through
> the graph must reach an `end` node.

<!-- os:check -->
```typescript
import { defineFlow } from '@objectstack/spec';

export const EscalateOverdueCasesFlow = defineFlow({
  name: 'crm_escalate_overdue_cases',
  label: 'Escalate Overdue Cases',
  type: 'schedule',
  status: 'active',
  runAs: 'system', // a scheduled run has no trigger user
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'Daily at 09:00 Shanghai time',
      // FlowSchema has NO top-level `schedule` key (a
      // named parse error). A cron`…` tag fails. A cron with no `timezone`
      // (a bare string) runs in UTC and warns. A wall-clock hour the request names is
      // written AS SAID with its IANA `timezone` — never converted to UTC by hand.
      config: { schedule: { type: 'cron', expression: '0 9 * * *', timezone: 'Asia/Shanghai' } },
    },
    {
      id: 'escalate_overdue',
      type: 'update_record',
      label: 'Escalate Overdue Cases',
      config: {
        objectName: 'support_case',
        filter: {
          status: { $in: ['new', 'open'] },
          due_date: { $lt: '{today}' },
        },
        // `fields`, not `values`
        fields: { status: 'escalated' },
      },
    },
    {
      id: 'notify_manager',
      type: 'connector_action',
      label: 'Notify Manager',
      // NOT an `http` node with a Slack webhook url: the `slack` connector
      // (@objectstack/connector-slack) holds the bot token.
      connectorConfig: {
        connectorId: 'slack',
        actionId: 'chat.postMessage',
        input: { channel: '#support-leads', text: 'Escalated overdue support cases.' },
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'escalate_overdue' },
    { id: 'e2', source: 'escalate_overdue', target: 'notify_manager' },
    { id: 'e3', source: 'notify_manager', target: 'end' },
  ],
});
```

### Time-relative triggers — scheduled per-record date sweep

**Don't** write "act N days before/after a date" (renewal reminders, "expiring
soon", overdue sweeps) as a `record_change` flow gated on date-equality
(`end_date == daysFromNow(60)`): evaluated only when the record changes, it
almost never fires. A `schedule` flow whose `start` node carries a
**`timeRelative`** descriptor is swept (daily by default) and launched
**once per record** whose date field falls in the window. The record
is on the context: the start `condition` and a `record.*` CEL value envelope work
as in a record-change flow.

<!-- os:check -->
```typescript
import { defineFlow } from '@objectstack/spec';
defineFlow({
  name: 'crm_renewal_alert',
  label: 'Renewal Alert',
  type: 'schedule',
  runAs: 'system',
  nodes: [
    {
      id: 'start', type: 'start', label: 'Daily Sweep',
      config: {
        timeRelative: {
          object: 'contracts',
          dateField: 'end_date',
          offsetDays: [60, 30, 7], // fire exactly at T-60 / T-30 / T-7
          // — or (exactly one) — withinDays: 30 // "expiring within 30 days" (negative = overdue lookback)
          filter: { status: 'active' }, // optional, ANDed with the date window
          // maxRecords: 1000 // optional per-sweep cap (default 1000)
        },
        // Optional sweep cadence; omit for daily 08:00 UTC. Plain shape only, a
        // named hour with its zone: schedule: { type: 'cron', expression: '0 8 * * *', timezone: 'Asia/Shanghai' }
      },
    },
    // downstream nodes
  ],
  edges: [ /* start → downstream */ ],
});
```

As JSON, that literal without `defineFlow(...)`; its start node:

```json
{ "id": "start", "type": "start", "label": "Daily Sweep", "config": { "timeRelative": {
    "object": "contracts", "dateField": "end_date", "offsetDays": [60, 30, 7],
    "filter": { "status": "active" } } } }
```

**Date EQUALITY never matches**: a `date` field carries a time component, so `field == daysFromNow(N)` (or
`{ $in: [...] }`) silently returns nothing (build warns `flow-date-equality-filter`). Tier each threshold as a
one-day **window** (`$gte`/`$lt`) — this `filter`, plus the same window at
30 / 31 and at 60 / 61 as further `$or` entries:

```json
{ "status": "active", "$or": [
  { "end_date": { "$gte": { "dialect": "cel", "source": "isoDate(daysFromNow(7))" },
    "$lt": { "dialect": "cel", "source": "isoDate(daysFromNow(8))" } } }
] }
```

Abutting windows give each record exactly one tier: it fires once, no guard field. Each bound is evaluated before the
query; any `{…}` token but a
query placeholder (`{today}`) is refused there (`expression-invalid`).
For "days remaining" in a message: `daysBetween(today(), record.end_date)`.

`timeRelative` ships in `@objectstack/trigger-schedule` (`requires` tokens:
§ Prerequisite above).
