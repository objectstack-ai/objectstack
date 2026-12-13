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
  version: "19.0.0"
  domain: ai
  tags: agent, tool, skill, knowledge, context-pack, llm, embedding, mcp
---

# AI Agent Design — ObjectStack AI Protocol

> **☁️ marks a cloud / Enterprise surface**: the in-product `ask` / `build`
> agents, chat, `/api/v1/ai/*`.

## First checks

1. **Version.** The installed `@objectstack/spec` wins over the `compatibility`
   line; a retired key is refused with its fix (objectstack-upgrade).
2. **Read what exists**: the stack's `skills`, `knowledgeSources`, `aiContexts`,
   `requires` and its objects' `actions`.
3. **Read the contract, never recall a key**:
   [references/_index.md](./references/_index.md) lists the `ai/*.zod.ts`
   schemas; their docblocks say which edition reads a key.
4. **`os validate`** before reporting done.

## Skills

<!-- os:check -->
```typescript
import { defineSkill } from '@objectstack/spec';

export default defineSkill({
  name: 'crm_case_management',
  label: 'Case Management',
  instructions: 'Check for duplicates first.',
  tools: ['query_records', 'action_support_case__crm_escalate_case'],
  triggerConditions: [{ field: 'objectName', operator: 'eq', value: 'support_case' }],
});
```

- **Skills are the one extension.** The `agent` type is closed: a stack-authored
  `*.agent.ts` is filtered out ☁️ (`os validate` warns), and `agent.tools` /
  `agent.knowledge` are refused. Declare the tools in a `defineSkill` under the
  stack's `skills`; its `surface` ☁️ names the platform agent that takes
  them. Scope retrieval on the
  knowledge source (`aiExposed`, `source.where`).
- **One app's `ask` skills share 8,000 characters**
  (`PACKAGE_SKILL_TEXT_CAP`, `@objectstack/spec/ai`): each active skill with
  `surface` `'ask'` (the default) or `'both'` counts its heading (`label`,
  `name`), `description`, `instructions` and `tools` line; a `'build'` skill
  counts nothing. Over it, `os validate`, `os build` and the metadata save
  refuse the app; a save that trims it always lands.
- **Name every tool in `tools`**: a platform tool
  (`PLATFORM_PROVIDED_TOOL_NAMES`, `@objectstack/spec/system`), this
  stack's action tool or a `stack.tools` record. `os validate` warns on any
  other and refuses a wildcard (`action_*`). Over MCP a skill is its
  `instructions`, as a prompt: the HTTP door offers it only when the server
  lists every tool it binds.
- **`triggerConditions`** ☁️ route on context the client reports (`appName`,
  `objectName`, `recordId`, `selectionKind`, `userRole`): never access control,
  and a skill has no `permissions` key.

## Actions as AI Tools — the default path ☁️

An Action reaches AI only when it opts in, `ai: { exposed: true, description }`
(≥ 40 chars): as the tool `action_<object>__<action>` (top-level: `action_<action>`) ☁️,
and over MCP in `list_actions` for `run_action`.

- **Write no tool record.** `defineTool` (`*.tool.ts`) only refines how an
  existing capability is presented: `ToolSchema` has no `handler` /
  `implementation` field, and nothing executes one.
- **An opted-in action can still be no tool**: `url`, `modal` and `form` are
  UI-only, and in-app ☁️ a destructive one (`mode: 'delete'`,
  `variant: 'danger'`, unless `ai.requiresConfirmation` says otherwise) is
  skipped unless the host runs `enableActionApproval: true`.
- **No page declares an AI button**: the shell's 「问 AI」 entry opens the
  assistant on the current record. Write no action.

## MCP — the open-edition AI path

`@objectstack/mcp` serves the app at `POST /api/v1/mcp` under the caller's
permissions; each tool describes itself in `tools/list`.

An action declaring `ai.requiresConfirmation: true` runs only once the person
the agent acts for confirms:

- **Never send `confirm` to `run_action` or `resume_run`**: such a call is
  refused, on every action.
- The call is handed to the person, who decides in the app: at every AI door,
  `status: 'pending_confirmation'` with a `pendingId` is a success, so relay
  its message and do not retry. A host with no pending-confirmation service
  (the open build ships none) refuses 428,
  `details.reason: 'no_confirmation_service'`: the person performs it in the app.
- On a stdio server whose bridge serves these tools, a client advertising
  form-mode `elicitation` is asked instead: `accept` runs the call once; a
  decline, a dismissal or five minutes unanswered refuse it (`declined` /
  `cancelled` / `timed_out`). Over Streamable HTTP nobody is asked.
- An AI service account's own key is refused at every action door
  (`details.reason: 'service_account'`): a person runs the action, or its
  author declares `ai.requiresConfirmation: false`.
- **Deciding is the person's own act**, on their signed-in session in the app:
  an API key or token (even their own), an AI identity and another user's
  `ai:approve` are refused. A script lists the queue and never decides.

## Context packs — one record's material

A context pack (`aiContexts`, `*.ai-context.ts`) is the material of one record
that `get_record_context` hands a model, read as the caller;
`requires: ['record-context']` serves the tool. A skill names its pack in
`context` and binds that tool. All of it:
[references/context-packs.md](./references/context-packs.md).

## Knowledge Sources (RAG)

<!-- os:check -->
```typescript
import { KnowledgeSourceSchema, type KnowledgeSource } from '@objectstack/spec/ai';

export const supportKb: KnowledgeSource = KnowledgeSourceSchema.parse({
  name: 'support_kb',
  label: 'Support KB',
  source: {
    kind: 'object', // the one kind
    object: 'kb_article',
    // Egress: sent to the embedding provider. Named fields, never '*'.
    content: ['title', 'body'],
    metadataFields: ['category', 'business_unit', 'product'],
    where: { published: true },
    affinity: [{ field: 'business_unit', caller: 'business_unit', mode: 'nearest' }],
    expand: { window: 1, follow: ['product'] },
  },
});
```

- **Shipping**: under `knowledgeSources`, or saved in Studio or over MCP. A
  shipped source mounts the knowledge service; an app that ships none declares
  `requires: ['knowledge']`. **Mounted is not enabled**: with no embedder at
  boot, sources are held (`os knowledge status` says why): listed, never
  searched, no `search_knowledge`. Unmounted or held, a run-time save is
  refused (`503`).
- **`content` is long free text**: a body, a `description`, with its title.
  Numbers, dates, statuses and names stay out (counts and filters go to the
  record tools, `aggregate_records`), and a `file` field adds no file text:
  have whatever extracts it write a `textarea` field, and list that.
- **One source per corpus**; a skill's `instructions` say which to pass:
  `search_knowledge({ query, sourceIds: ['support_kb'] })`. `topK` is that
  tool's argument.
- **`split: { strategy: 'markdown', maxChars: 600 }`**: `recursive` (the
  default), `markdown` (per heading) or `whole`. An app cutting its own
  passages indexes those child records with `strategy: 'whole'` and
  `documentBy` (the parent link): `granularity: 'record'` without `groupBy`
  then answers one hit per parent.
- **Order and bring, never narrow**: `affinity` only re-orders the asker's
  hits (`nearest`: own unit, then parents; `boost` lifts a match by `places`);
  no match keeps the store's order. A save refuses a `field` not pointing at
  its `caller` (`sys_user` / `sys_business_unit`). Hits bring neighbour
  passages (`expand.window`) and each lookup's record (`follow`, one hop, read
  as the asker), outside `topK`.

## Common Pitfalls

1. **Naming a provider.** Sampling sits under an agent's `model` (`temperature`
   0–2, `maxTokens`); the deployment's AI settings choose the provider, so
   delete a `provider` key.
2. **Gating the action, not the state.** `ai.requiresConfirmation` guards the
   action's own door: an agent can still write the field with `update_record`,
   and it lands. An irreversible transition is the gated action **plus a lock
   on its field**: a `script` action (its body writes elevated, `isSystem`)
   over a field no non-system write can set. `readonly: true` binds
   every non-system caller (**objectstack-data**); a field permission without
   `editable` binds only a caller none of whose sets grants `editable: true`,
   and Modify All is no such grant. The body skips the caller's edit right:
   declare who may run it in `requiredPermissions`. `readonlyWhen`
   and a `state_machine` rule bind the elevated body as well, so neither is
   the door.

## Where to go

- The confirmation rule, door by door: `ActionConfirmationRefusalReason` in
  `@objectstack/spec/contracts`.
- https://objectstack.ai/docs/ai/ pages: `actions-as-tools` (dispatch),
  `connect-mcp`, `knowledge-rag`, `agents`.
- The action itself: objectstack-ui. Answering as the agent: objectstack-ask.
