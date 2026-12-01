---
name: objectstack-ai
description: >
  Design ObjectStack AI skills, tools, knowledge sources, and the open-edition
  MCP server surface. Use when the user is adding `*.skill.ts` / `*.tool.ts`,
  configuring an LLM provider, wiring the tools a skill grants, indexing
  ObjectStack data as a knowledge source for RAG, or writing a context pack
  (`aiContexts`). Agents themselves are
  platform-internal (`ask` / `build`) — third parties extend them via skills,
  not by authoring `*.agent.ts`. Do not use for general LLM prompting questions
  unrelated to ObjectStack metadata.
license: Apache-2.0
compatibility: Requires @objectstack/spec 19.x (Zod v4 schemas)
metadata:
  author: objectstack-ai
  version: "19.0.0-next.3"
  domain: ai
  tags: agent, tool, skill, knowledge, context-pack, llm, embedding, mcp
---

# AI Agent Design — ObjectStack AI Protocol

> **Edition boundary. ☁️ marks a cloud / Enterprise surface, and is not restated
> below.** The in-UI AI **runtime** — the `ask` / `build` agents, in-product
> chat, `/api/v1/ai/*` (`@objectstack/service-ai`) — ships cloud / EE, not in the
> open framework. The **schemas** in `@objectstack/spec/ai` stay open, so you
> author `*.skill.ts` / `*.tool.ts` as source either way, but they only execute
> in a cloud / EE host. On the **open edition** there is no in-product agent:
> expose the app to your own AI over **MCP** (below), and author metadata in
> **source mode** with an AI coding agent (Claude Code, Cursor).

---

## Skill Configuration

| Required | Type | Description |
|:---------|:-----|:------------|
| `name` | `snake_case` | Unique skill id (`/^[a-z_][a-z0-9_]*$/`) |
| `label` | string | Display name |
| `tools` | `string[]` | Tool names this skill grants (trailing wildcard allowed, e.g. `action_*`) — every name must resolve; see the ladder below |

| Optional | Purpose |
|:---------|:--------|
| `surface` | `'ask' \| 'build' \| 'both'` — which platform agent may bind this skill (default `'ask'`). Enforced in `resolveActiveSkills` at load: an incompatible binding is a **fast load error** (ADR-0063 §3) |
| `description` | What the skill does — the agent reads it to decide when to use the skill |
| `instructions` | Prompt guidance. On the open edition `@objectstack/mcp` projects it onto the MCP `prompts` primitive, so a skill with blank `instructions` — or `active: false` — is not listed |
| `triggerConditions` | Programmatic activation rules (below) |
| `active` | Enabled (default `true`) |
| `context` | Bare name of the context pack the skill works from (**Context packs** below), resolved in the skill's package, then its dependency closure. Unless `tools` binds `get_record_context`, by name or wildcard, the parse refuses it |

> A skill has **no `permissions` key** — removed in 17.0.0 because it gated
> nothing. Gate at the **agent** (`access` / `permissions` on `defineAgent`,
> enforced at the chat route) or on the actions the tools call (ADR-0066).

### Naming the tools: the resolution ladder

A `skill.tools[]` entry resolves against the union of four sources
(`packages/lint/src/validate-ai-tool-references.ts`):

1. **`stack.tools[].name`** — records your own stack declares (none by
   default: *Tool metadata* below).
2. **`PLATFORM_PROVIDED_TOOL_NAMES`** — the statically-registered platform
   tools, flattened from `PLATFORM_TOOLS_BY_PACKAGE` in
   `packages/spec/src/system/constants/platform-tool-names.ts`: data /
   knowledge tools from `service-ai`, schema / metadata / package tools from
   `service-ai-studio`.
3. **`action_<name>`** — one tool per AI-exposed Action of your own stack
   (`PLATFORM_TOOL_FAMILY_PREFIXES`). **The default path** for anything your app
   does.
4. **`MCP_DOOR_TOOL_NAMES`** (same file) — every tool the MCP door registers
   (`query_records`, `run_action`, the `MCP_FILE_TOOL_NAMES` file pair, …),
   resolved only for a skill MCP can offer (`mcpPrompt` not `false`). On a
   `mcpPrompt: false` skill a name only the door serves still warns, with its
   own hint: no in-product turn registers it.

A name none of them resolves raises **`ai-skill-tool-unresolved`** (warning,
ADR-0078 advisory-first).

### Skill Example

<!-- os:check -->
```typescript
import { defineSkill } from '@objectstack/spec';

export default defineSkill({
  name: 'crm_case_management',
  label: 'Case Management',
  description: 'Triage, query, and escalate support cases.',
  instructions: `
    When managing cases:
    - Always check for duplicate cases before creating a new one.
    - Set priority by customer tier: Enterprise → High, Pro → Medium, Free → Low.
  `,
  // Two platform tools (rung 2) and this stack's own Action (rung 3).
  tools: ['query_records', 'get_record', 'action_crm_escalate_case'],
  triggerConditions: [
    { field: 'objectName', operator: 'eq', value: 'support_case' },
  ],
  active: true,
});
```

### Trigger Conditions

Each condition is `{ field, operator, value }`, ANDed with its siblings. The
shape of `value` is **coupled to `operator`** — a mismatch is a parse error, not
a coercion (`packages/spec/src/ai/skill.zod.ts:38-52, 140-203`):

| Operator | Meaning | `value` must be |
|:---------|:--------|:----------------|
| `eq` | Equals | a **string** — an array is reference identity, so it never matches |
| `neq` | Not equals | a **string** — an array would always fire |
| `in` | In list | an **array** (empty `[]` is allowed and is a real predicate) |
| `not_in` | Not in list | an **array** |
| `contains` | Substring, or array subset | **either** — both spellings execute |

Nothing matches phrases: write routing as `triggerConditions` and
natural-language intent in `description` / `instructions`, where the model reads it.

**In-app `ask` assistant ☁️:** a package skill with `surface` `ask` or `both`
loads for the app the user is in (the `build` side is not served while in-app
build is closed), and a tool it names outside the allow-set is dropped with a
diagnostic. A condition can read `appName`, `objectName`, `recordId`,
`selectionKind` and `userRole`. The client sends all five, so a condition on
any, `userRole` included, is routing, never access control: the turn's tools
still run under the caller's own permissions.

---

## Actions as AI Tools — the default path ☁️

An
`Action` attached to an object via `defineObject({ actions: [...] })` becomes a
tool named `action_<actionName>` **only when it opts in** — `ai.exposed: true`
(default `false`) plus an `ai.description` of ≥ 40 chars, refused by the parse
without it (ADR-0011). `registerActionsAsTools()` walks the opted-in ones;
there is no opt-out key.

Three action types dispatch headlessly:

| `action.type` | Dispatch | Wiring |
|:---|:---|:---|
| `script` | `IDataEngine.executeAction(object, target, ctx)` — same as Studio's row toolbar | none |
| `api` | HTTP call to `action.target` (`fetch`-based by default) | `AIServicePlugin({ apiActionBaseUrl, apiActionHeaders })` or a custom `apiClient` |
| `flow` | `IAutomationService.execute(target, { triggerData })` | `automation` service registered with the kernel |

**Skipped even when opted in:** UI-only types (`url`, `modal`, `form`); and
dangerous variants — the declared `mode: 'delete'` / `variant: 'danger'` only
(`confirmText` is dialog copy, *not* a destructive signal; `ai.requiresConfirmation`
overrides either way) — **unless** the plugin runs with `enableActionApproval: true`,
which routes them through the approval queue instead.

**`type:'api'` body assembly** (last wins): user params → `recordIdParam` (using
`recordIdField`, default `'id'`) → `bodyExtra`. `bodyShape: { wrap: 'data' }`
nests user params under `data` while keeping `recordIdParam` flat.

**Human-in-the-loop.** `AIServicePlugin({ enableActionApproval: true })` (default
`false`) persists an `ai_pending_actions` row instead of running a dangerous
action and returns `{ status: 'pending_approval', pendingActionId }`. The queue
is listed in Studio's **AI Pending Actions** inbox (or via
`GET /api/v1/ai/pending-actions`), but deciding is the person's own act: only the
person the call ran as approves or rejects the item, in the app on their
signed-in session. Another user's `ai:approve` does not decide it; an API key
or token (even the person's own) is refused, and so is an AI identity and any
call that arrives through an AI door. The model's own confirmation does not
decide the item, and neither does a `confirm` on the call: the item waits for
the person. So an operator script lists items and never decides them; a second approver goes through the approvals engine (the `held`
outcome). Whether *your* action is queued is
decided entirely by the skip rule above — `actionSkipReason(action, ctx)` and
`actionRequiresApproval(action)` (from `@objectstack/service-ai`) answer both
questions, and Studio's "AI exposure" diagnostics use the same predicates.

**No page declares an AI button of its own**, so there is no action to write
for one: the shell's 「问 AI」 entry opens the in-app assistant and carries the
current record automatically.

---

## MCP — the open-edition AI path

`@objectstack/mcp` publishes your app over the Model Context Protocol, so an
external agent (Claude, Cursor, Codex, …) can read it and act on it with **no
cloud licence**. (Consuming *external* MCP servers is the inbound sibling,
`@objectstack/connector-mcp`.) Answering a question through those tools, as
the connected agent, is **objectstack-ask**.

```ts
import { MCPServerPlugin } from '@objectstack/mcp';

kernel.use(new MCPServerPlugin());
```

The HTTP surface is **default-on**, served per-request by the runtime dispatcher
at **`POST /api/v1/mcp`** — nothing to start (`OS_MCP_SERVER_ENABLED=false` opts
out). The long-lived **stdio** transport has its own switch and defaults off:
`autoStart: true`, or `OS_MCP_STDIO_ENABLED=true`. (`OS_MCP_SERVER_ENABLED=true`
still starts it — deprecated, and it warns at boot.)

The tools a client then sees — from `registerObjectTools` / `registerActionTools`,
each family gated by the caller's OAuth scopes, every call under the caller's
permissions and row-level security:

| Tools | What they do |
|:--|:--|
| `list_objects`, `describe_object` | schema introspection (system objects filtered out by default) |
| `query_records`, `get_record` | reads — filter, field selection, sorting, pagination |
| `get_record_context` | one record through its context pack (**Context packs** below) |
| `aggregate_records` | GROUP BY totals; registered only when the data bridge implements `aggregate` |
| `validate_expression` | build-accurate CEL check before a formula is authored into metadata |
| `create_record`, `update_record`, `delete_record` | writes; `delete_record` is refused with `ACTION_CONFIRMATION_REQUIRED` (428) unless it sends `confirm: true`. A request in which the human names the record to delete, with exactly one record matching, is their approval: send `confirm: true` on that call without asking again. When the name matches more than one record, or the request does not identify one, list the candidates, ask which one, and send `confirm: true` only after the answer |
| `delete_records` | up to 200 records of one object per call (fewer under a smaller `OS_DATA_MAX_PAGE_SIZE` or `OS_DATA_QUERY_ROW_BUDGET`), by `where` or `recordIds`, not both; a call without `confirm: true` is the preview (match count, sample ids) and deletes nothing — show it to the human, and send `confirm: true` only once they approve; over OAuth it needs `data:read` and `data:write` |
| `list_actions`, `run_action`, `resume_run` | your AI-exposed business Actions — the same `ai.exposed` opt-in as above; registered only when the bridge implements `listActions` and `runAction` (the stdio bridge does not, so it serves none), `resume_run` only when it also implements `resumeRun`. An action declaring `ai.requiresConfirmation: true` (`list_actions` reports it) never runs on the call: the host's pending-confirmation service hands it to the person the call runs as, who approves or rejects it in the app, and the answer is `status: 'pending_confirmation'` with a `pendingId` — a success, so relay its message and do not retry. Under an AI service account's own key (an agent acting for itself, for no person) the call is refused with the same 428, `details.reason: 'service_account'`, at every action door, and nothing runs: hand the action to a person, or its author declares `ai.requiresConfirmation: false` when it is safe unattended. `resume_run` submits a paused screen flow's form under the same gates; a handed-off run stays paused |

**Never send `confirm` to `run_action` or `resume_run`:** a call carrying it is
refused, on every action. A host with no such service (the open build ships
none) refuses a gated call 428, `details.reason: 'no_confirmation_service'`: the
person performs it in the app. On a long-lived (stdio) server whose bridge serves
these tools, a client advertising form-mode `elicitation` is asked instead:
`accept` runs it once; decline, dismissal or five minutes unanswered refuse it
(`declined` / `cancelled` / `timed_out`). Over Streamable HTTP nobody is asked.

---

## Context packs — one record's material

A context pack (`aiContexts`, `*.ai-context.ts`) lists the fields, related
lists and body of one record that `get_record_context` hands a model, read as
the caller; `requires: ['record-context']` serves the tool. Keys, bounds, pack
names, a skill's `context` over MCP, `os validate` rules:
[references/context-packs.md](./references/context-packs.md).

---

## Knowledge Sources (RAG)

A RAG source is a **`knowledge_source`** metadata item. Ship it in a package
(`knowledgeSources`, `*.knowledge-source.ts` / `.yml`) or author it in Studio
or over MCP; `KnowledgeServicePlugin({ sources })` and `registerSource` are a
second door for the same schema. A source is identified by its package and
`name`; the ☁️ `search_knowledge` tool lists a package's source to agents as
`NAMESPACE-NAME` (bare for one no package holds). A shipped item mounts the
knowledge service, which does not enable it: the service is
**held** until an embedder provider is saved, the deployment's store is
mounted, and the server restarts. Held sources are listed, never built or
searched: `search_knowledge` is not offered, and a search or a run-time save
answers `503 SERVICE_UNAVAILABLE` naming the missing half (nothing written).
`os knowledge status` prints the state and why; `os knowledge rebuild` exits 1
with it. Where an app ships none, the save answers that `503` until you add
`requires: ['knowledge']`, restart, save an embedder provider and restart again.

**A source is an egress and cost decision.** Its first build sends every listed
field of every matching record to the embedding provider and keeps the text (and
the object's display field, as each title) in an index. A run-time save needs
`manage_knowledge_sources` beside `manage_metadata`, and is refused, naming the
object or field, when you may not search that object or query a field it reads.

| Key | Purpose |
|:----|:--------|
| `name` | Snake_case source name |
| `label` / `description` | Display metadata |
| `adapter` | Store id (`pgvector`, `turso`, `memory`). Omitted: the deployment's store (`pgvector` on PostgreSQL, `turso` otherwise), else the only one registered; several and none the deployment's is refused, naming them. A run-time save naming a store not mounted is refused (`400`), naming the mounted ones |
| `source.kind` | `'object'`, the one kind |
| `source.object` | The object whose records are indexed |
| `source.content` | Non-empty list of the fields whose text is indexed, in order. `'*'` is refused: it would also send fields added later. Never ids or system fields |
| `source.metadataFields` | Fields kept for search-time filtering (`status`, `owner_id`, `tags`) |
| `source.documentBy` | The document unit: the single-valued `lookup` / `master_detail` field, listed in `metadataFields`, that links each record to its parent (a clause to its policy). Any other field is refused. Setting it rebuilds nothing; newly listing the field rebuilds the source in place |
| `source.where` | ObjectQL `where`: keeps drafts and archived rows out |
| `source.split` | How documents are cut into passages (below) |
| `source.retrieval.mode` | `'vector'` (by meaning), `'keyword'` (by words: codes, clause numbers) or `'hybrid'`; omitted: the store's default (`hybrid` on `turso`, `pgvector`). A mode the store lacks fails a run-time save; shipped, every search (503). `memory` runs none |
| `refresh.onRecordChange` | Sync from record events (default `true`); `false` leaves the index to an external indexer |
| `aiExposed` | May `search_knowledge` expose it (default `true`) |

Retired in 19, each refused with its fix: `id` (use `name`), `contentFields`
(use `content`, listing the fields a `'*'` stood for), `embedding` (the
deployment configures one embedder), `vectorStore` (the store is `adapter`),
`adapterConfig` (an adapter takes plugin options), `refresh.cron` (call
`reindexSource` from a flow or job), and `source.kind: 'file'` / `'http'` with
`prefix`, `mimeTypes`, `urls`, `userAgent` (attachment text: below). `os migrate meta
--from 18` lists a stack's edits; edit a registration in code by hand.

`os validate` and publish check each source; an error refuses the publish:

- `knowledge-source-object-unknown`: `source.object` is no object of the stack
  or its packages (on the CLI a warning while the manifest declares a
  dependency `packages[]` lacks). Name one, or declare and install its package.
- `knowledge-source-field-unknown`: a `content` / `metadataFields` member is no
  field of it (`id` and the injected system columns resolve). Fix the
  spelling, or remove it.
- `knowledge-source-object-not-searchable`: the API does not serve the object
  for `search`. Leave `enable.apiEnabled` on; an `enable.apiMethods` list
  must grant `list`, with `enable.searchable` not false.
- `knowledge-source-system-object-not-ai-readable`: a `sys_` object without
  `enable.aiReadable: true`. Index a business object.
- `knowledge-source-field-never-indexed` (warning): a credential-class or
  `internal: true` member, which the index never carries. Remove it.

<!-- os:check -->
```typescript
import { KnowledgeSourceSchema, type KnowledgeSource } from '@objectstack/spec/ai';

export const supportKb: KnowledgeSource = KnowledgeSourceSchema.parse({
  name: 'support_kb',
  label: 'Support Knowledge Base',
  source: {
    kind: 'object',
    object: 'kb_article',
    content: ['title', 'body'],
    metadataFields: ['category', 'owner_id'],
    where: { published: true },
  },
});
```

**Sources over business objects**, not only a document library:

- **Long free text only.** `content` lists prose: an article body, a ticket's
  `description`, a note, with its title or subject line. Numbers, dates,
  statuses and the names of people or accounts stay out; counts and filters
  go to the record tools. "Which customers reported login loops?" is
  `search_knowledge`; "how many tickets are open per priority?" is
  `aggregate_records` (in-app `ask`: `aggregate_data`).
- **One source per corpus**, and a skill's `instructions` say which to pass in
  `sourceIds`: `search_knowledge({ query, sourceIds: ['ticket_bodies'] })`
  searches the tickets and not `support_kb`. Omitted, every exposed source is
  scanned.
- **Attachment text goes through a field.** A `file` field in `content` adds
  no file text. Have the flow, hook or import that extracts the text write it
  to a `textarea` field (`contract.attachment_text`), and list that field.
- **An app that cuts its own passages** writes each as a child record and
  indexes the child object with `split: { strategy: 'whole' }` and
  `documentBy`. The index stays one record = one document; `documentBy` is
  the unit `granularity: 'record'` counts in `topK` and groups by unless
  `groupBy` is sent (the parent is the hit's `groupValue`; a record with no
  parent is its own hit).

**Splitting (`split`).** The knowledge service cuts each document into passages
for a store declaring `capabilities.chunks`; any other store receives whole
documents. `split: { strategy, maxChars?, minChars? }` — `strategy` is
required; an omitted `split` means `recursive`:

- `recursive`: cuts at blank lines, then line breaks, then sentence ends. For
  prose.
- `markdown`: one section per heading, each passage embedded with its heading
  path. A section that fits `maxChars` with that path is one passage; one that
  does not is cut as `recursive` cuts.
- `whole`: one passage per document. For short records only: a document over
  the embedder's input budget is removed from the index and reported.

`maxChars`, in characters (`whole` ignores it), overrides
the **Longest passage** setting (`knowledge.chunk_target`, else 800); the
embedder's input limit can lower it. Adjacent pieces shorter than `minChars`
(default 200) are merged in `recursive` text and in a `markdown` section that
does not fit; a section that fits stays whole whatever `minChars` is. Changing
`split` rebuilds the source's whole index, and its searches are refused until
the rebuild finishes.

Retired: the `knowledge.chunk_overlap` setting (`400 UNKNOWN_KEY`;
passages never overlap) and `KnowledgeChunk.metadata` (parse error; a passage
takes its document's `metadata`).

`topK` is a `search_knowledge` argument; rerank and leg weights are no source
key.

---

## Tool metadata (`defineTool`) — not the default path

**Default: declare no tool records.** ADR-0109: a `stack.tools` record "exists only for
AI-presentation refinement (Phase 2: LLM description, parameter narrowing, flow
exposure) and has no runtime reader until that lands"
(`packages/spec/src/stack.zod.ts:595-602`). Author one only to refine how an
existing capability is *presented* — never to add one, and never to make
something executable: `ToolSchema` has no `handler` / `implementation` field, and
no framework executor loads a metadata-authored tool.

`ToolSchema` is **strict** — an unknown key (a typo, or a retired one) is a parse
error, not a silent strip. Required `name` / `label` / `description` and a JSON
Schema `parameters` object; optional `objectName` and `outputSchema` (⚠️
experimental — nothing reads it on a tool record; declare the schema as
`ai.outputSchema` on the **action** instead, which the AI runtime ☁️ enforces
by withholding a result that does not conform). Retired in protocol 17:
`category`, `permissions`, `active`, `builtIn` — all authorable and inert —
joining `requiresConfirmation`; each rejection carries its replacement.

Gate what a tool can do on the underlying action (`action.requiredPermissions`,
ADR-0066) or the objects it touches; to withdraw one, remove it from the skills
referencing it. Categorization belongs on the action (`action.ai.category` —
live, but listing-only: carried onto the tool, never sent to the model).

---

## Model Configuration

Sampling lives under an agent's `model` (`AIModelConfigSchema`), **never a
top-level `temperature` / `maxTokens`** (`packages/spec/src/ai/agent.zod.ts:89-97`).
The block names a model: the deployment's AI settings choose the provider and
resolve the model name among the ones turned on. `provider` is retired
(protocol 19) and refused, except the `'openai'` an 18.x toolchain wrote out,
which parses and is stripped. Delete it.

| Key | Contract |
|:--|:--|
| `model` | Optional free-string name; absent = the host's default model |
| `temperature` | Default `0.7`. **Outside 0–2 is a parse error** |
| `maxTokens` / `topP` | Optional, schema-unbounded numbers |

---

## Common Pitfalls

1. **Mistaking `guardrails` for a gate.** `guardrails` is enforced per user turn
   by the AI runtime ☁️ — token and time limits, blocked tool names and categories
   refused — but it is a limit, not an approval; `memory` is enforced by the AI
   runtime ☁️ too (`maxEntries` and `reflectionInterval` are required once
   `longTerm.enabled` is true; there is no storage backend to choose), and is
   no gate either. For a gate
   that is **enforced**, use
   `enableActionApproval: true` (approval queue ☁️), `ai.requiresConfirmation` on
   the **action** (its door only, pitfall 2), or `approval: 'always'` on an MCP
   tool binding. AI metadata edits are already gated: they land as drafts a
   human must publish (ADR-0033). There is no `requireApprovalFor` field.
2. **Gating the action, not the state.** `ai.requiresConfirmation` guards the
   action's own door only: an agent can still write the field it changes with
   `update_record` or any data write, and the write lands. An irreversible
   transition is a gated action **plus a lock on that field**: a `script`
   action, whose body writes elevated (`isSystem`), over a field a non-system
   write cannot set. `readonly: true` binds every non-system caller (the value
   is stripped, **objectstack-data** → `readonly`); a field permission without
   `editable` (refused `403`) binds only a caller none of whose sets grants it
   with an `editable: true` row; Modify All is no such grant. The body
   skips the caller's edit right: declare who may run the action in its
   `requiredPermissions` (ADR-0066). A declarative
   `operation: 'update'` action, and a `flow` action under `runAs: 'user'`,
   write as the caller, so the lock stops them too. `readonlyWhen` and a
   `state_machine` rule bind the elevated body as well, so neither is the
   door; a `state_machine` dead-end (`closed: []`) still makes the reached
   state final for every writer (**objectstack-automation**
   `references/state-machines-and-approvals.md`).

---

## Platform agents — reference only ☁️

The `agent` type is **closed** to third parties (`allowRuntimeCreate:false`,
`allowEnvironmentOverlay:false`; ADR-0063 §2) and `os g agent` is retired: a
stack-authored agent is filtered out of `listAgents()`, refused outright by
`loadAgent()`, and 404s on chat.

The runtime ships **exactly two** agents, bound by *surface*. **`ask`** is the
data product: conversational read / query / explore over records
plus running the business actions the app exposes, end-user audience,
RLS-bounded, canonical id `ask` (`ASK_AGENT_NAME`), and the implicit copilot for
any app that does not pin `app.defaultAgent`. **`build`** is the authoring
product: agentic authoring of *metadata* through plan → draft →
verify → publish, builder audience, governance-gated, pinned by Studio via
`app.defaultAgent`. There is **no per-turn intent classifier** — a `build`-shaped
request arriving at `ask` is declined and redirected, never silently re-routed
into authoring (ADR-0063 §1/§5).

An agent's tool set is the **union of its surface-compatible skills' tools** —
there is no global fall-through (ADR-0064), so `ask` cannot author by
construction; deactivating a skill (`active: false`) revokes that capability for
every agent referencing it. The built-in skills:

| Skill | `surface` | Owns |
|---|---|---|
| `schema_reader` | `both` | `list_objects`, `describe_object`, `query_data` |
| `data_explorer` | `ask` | `query_records`, `get_record`, `aggregate_data`, `visualize_data` |
| `actions_executor` | `ask` | `action_*` (the business actions an object exposes) |
| `metadata_authoring` + `solution_design` | `build` | metadata draft / verify / publish + blueprint propose / apply |

None of the four resolves on the open edition, where `surface` /
`triggerConditions` on your own skills are inert and `tools` binds nothing but
is read: `registerSkillPrompts` offers a skill on `prompts/list` /
`prompts/get` only when its server lists every tool the skill binds — a plain
name by that tool, a wildcard by any match, an `action_*` entry also by
`run_action`. That covers the HTTP door and any host server that calls it; the
plugin's own stdio transport lists every skill except one with
`mcpPrompt: false`. That optional key is the owner's opt-out: `false` = written
for the in-product agents only, never offered over MCP on any connection;
absent or `true` = the binding rule above.
`visualize_data` is the only built-in that draws a chart (an inline `data-chart`
part), auto-registered **only** when an analytics service (`IAnalyticsService`)
is wired — `query_data` / `aggregate_data` return numbers, not charts.

Two `AgentSchema` keys are retired, not legacy options: the strict schema
refuses each as an unknown key, naming
https://objectstack.ai/docs/protocol-upgrade:

| Retired key | Removed in 17, tombstone gone in 18 — why, and what replaces it |
|:--|:--|
| `agent.tools` | The inline slot resolved names against the *full* registry with no surface check. Not a rename: the strict schema refuses the key as unknown; re-declare each tool in a `defineSkill` under the stack's `skills` (ADR-0064) |
| `agent.knowledge` | Declaring sources/indexes on an agent never scoped retrieval — `search_knowledge` takes `sourceIds` from the model's tool-call arguments. Restrict on the knowledge source (`aiExposed`, `source.where`); name the `sourceIds` to pass in `instructions` (§ Knowledge Sources) |

---

## Verify your work

After authoring a `*.skill.ts` / `*.tool.ts`, run the
author-time gate before reporting done:

```bash
os validate     # Zod schema + CEL predicate validation + bindings (no artifact)
```

This domain has no CEL site — a model-registry `promptTemplate.system` / `.user` is
the `template` dialect (`{{var}}`); `ToolSchema` carries no expression field of
any kind. In a scaffolded project the gate is `npm run validate`. See
objectstack-platform → **Verify your work**.

---

## References

See [references/_index.md](./references/_index.md) for the full list of Zod
schemas (with one-line descriptions) — pointers into
`node_modules/@objectstack/spec/src/`. Always `Read` the source for exact field
shapes; do not rely on memory of property names.
