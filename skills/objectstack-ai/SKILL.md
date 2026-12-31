---
name: objectstack-ai
description: >
  Design ObjectStack AI skills, tools, knowledge sources, and the open-edition
  MCP server surface. Use when the user is adding `*.skill.ts` / `*.tool.ts` /
  `*.agent.ts`, configuring an LLM provider, wiring the tools a skill grants,
  indexing ObjectStack data as a knowledge source for RAG, or writing a context
  pack (`aiContexts`). Chat agents (`ask` / `build`) are the platform's: skills
  extend them. Do not use for general LLM prompting questions unrelated to
  ObjectStack metadata.
license: Apache-2.0
compatibility: Requires @objectstack/spec 19.x (Zod v4 schemas)
metadata:
  author: objectstack-ai
  version: "19.1.0"
  domain: ai
  tags: agent, tool, skill, knowledge, context-pack, llm, embedding, mcp
---

# ObjectStack AI Protocol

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

- **Skills extend chat**: `agent.tools` / `agent.knowledge` are refused.
  Declare the tools in a `defineSkill` under the stack's `skills`; its
  `surface` ☁️ names the platform agent that takes them.
- **Nothing replaces `knowledge`**: a knowledge source opens itself to
  retrieval by `aiExposed` (default `true`), scoped by `source.where`. Say so.
- **Your own agent is a job, not chat**: `instructions` run ☁️ on one record,
  by hand or by `trigger`, and answer into `writeBack` fields:
  [references/agents.md](./references/agents.md).
- **One app's `ask` skills share 8,000 characters**
  (`PACKAGE_SKILL_TEXT_CAP`): each active skill with
  `surface` `'ask'` (the default) or `'both'` counts its heading,
  `description`, `instructions` and `tools` line. Over it, `os validate`,
  `os build` and the metadata save refuse the app.
- **Name every tool in `tools`**: a platform tool
  (`PLATFORM_PROVIDED_TOOL_NAMES`, `@objectstack/spec/system`), this
  stack's action tool or a `stack.tools` record. `os validate` warns on any
  other and refuses a wildcard (`action_*`). Over MCP a skill is its
  `instructions`, as a prompt: the HTTP door offers it only when the server
  lists every tool it binds.
- **`triggerConditions`** ☁️ route on context the client reports (`appName`,
  `objectName`, `recordId`, `selectionKind`, `userRole`): never access control,
  and a skill has no `permissions` key.

## Actions and flows as AI tools

In-app ☁️, **bind a tool record to the action or flow** and name it in a skill:
the recommended way. The record is the opt-in; only a `sys_*` object's action
needs its own `ai.exposed`.

<!-- os:check -->
```typescript
import { defineTool } from '@objectstack/spec';

export default defineTool({
  name: 'find_orders',
  label: 'Find Orders',
  description: 'Finds open orders.',
  parameters: { type: 'object', properties: { customer: { type: 'string' } } },
  binding: { type: 'flow', name: 'search_orders' },
  effect: 'read',
});
```

- **`effect` goes on every flow binding, never on an action one**: `'read'` runs
  the package's own flow unasked, `'write'` waits for the asking person.
- **An action**: `binding: { type: 'action', objectName, name, input: { recordId: { param: 'id' } } }`.
  Only its declared `ai.requiresConfirmation` asks: for a destructive one without
  it, set `requiresConfirmation: true` on the record.
- **Shorthand, the only way over MCP**:
  `ai: { exposed: true, description }` (≥ 40 chars) on the action: tool
  `action_<object>__<action>` ☁️.
- **An action can still be no tool**: `url`, `modal` and `form` are UI-only,
  and in-app ☁️ a destructive shorthand (`mode: 'delete'`,
  `variant: 'danger'`, unless `ai.requiresConfirmation` says otherwise) is
  skipped unless the host runs `enableActionApproval: true`.
- **No page declares an AI button**: the shell has 「问 AI」 on every record.

## MCP

`@objectstack/mcp` serves the app at `POST /api/v1/mcp` under the caller's
permissions.

An action declaring `ai.requiresConfirmation: true` runs only once the person
the agent acts for confirms:

- **Never send `confirm` to `run_action` or `resume_run`**: such a call is
  refused, on every action.
- The call is handed to the person: at every AI door,
  `status: 'pending_confirmation'` with a `pendingId` is a success, so relay
  its message and do not retry. A host with no pending-confirmation service
  (the open build ships none) refuses 428,
  `details.reason: 'no_confirmation_service'`: the person performs it in the app.
  Over stdio, a client with form-mode `elicitation` is asked instead: `accept`
  runs it once, else refused (`declined`, `cancelled`, or `timed_out`
  after 5 minutes).
- An AI service account's own key is refused at every action door
  (`details.reason: 'service_account'`): a person runs the action, or its
  author declares `ai.requiresConfirmation: false`.
- **Only that person decides**, signed in to the app: a key, token, AI
  identity or other user is refused.

## Context packs

A context pack (`aiContexts`, `*.ai-context.ts`) is the material of one record
that `get_record_context` hands a model;
`requires: ['record-context']` serves the tool. A skill names its pack in
`context` and binds that tool:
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
    metadataFields: ['category'],
    where: { published: true },
  },
});
```

- **Shipping**: under `knowledgeSources`, or saved in Studio or over MCP. A
  shipped source mounts the knowledge service; an app that ships none declares
  `requires: ['knowledge']`. **Mounted is not enabled**: with no embedder at
  boot, sources are held (`os knowledge status` says why): listed, no
  `search_knowledge`. Unmounted or held, a run-time save is refused (`503`).
- **`content` is long free text**: a body, a `description`, with its title.
  Numbers, dates, statuses and names stay out (counts and filters go to the
  record tools, `aggregate_records`), and a `file` field adds no file text:
  have whatever extracts it write a `textarea` field, and list that.
- **One source per corpus**; a skill's `instructions` say which to pass:
  `search_knowledge({ query, sourceIds: ['support_kb'] })`. `topK` is that
  tool's argument.
- **`split: { strategy: 'markdown', maxChars: 600 }`**: `recursive` (the
  default), `markdown` (per heading) or `whole`. Passages never overlap: no
  key adds one.
- **Ordering hits for the asker, what a hit brings, an app's own passages**:
  [references/knowledge-sources.md](./references/knowledge-sources.md).

## Pitfalls

1. **Naming a provider.** Sampling sits under an agent's `model` (`temperature`
   0–2, `maxTokens`); the deployment's AI settings choose the provider, so
   delete `provider`.
2. **Gating the action, not the state.** `ai.requiresConfirmation` guards the
   action's own door: an agent can still write the field with `update_record`.
   An irreversible transition is the gated action **plus a lock on its
   field**: a `script` action (its body writes elevated, `isSystem`) over a field no non-system write can set. `readonly: true` binds
   every non-system caller (**objectstack-data**); a field permission without
   `editable` binds only a caller none of whose sets grants `editable: true`,
   and Modify All is no such grant. The body skips the caller's edit right:
   declare who may run it in `requiredPermissions`. `readonlyWhen`
   and a `state_machine` rule bind that body too: neither is the door.

## Where to go

- https://objectstack.ai/docs/ai/ pages: `tools`, `actions-as-tools`,
  `connect-mcp`, `knowledge-rag`, `agents`.
- The action itself: objectstack-ui. Answering as the agent: objectstack-ask.
