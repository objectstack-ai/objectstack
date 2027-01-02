# @objectstack/mcp

MCP Runtime Server Plugin for ObjectStack — exposes your app's data objects, business actions, and authored skills over the Model Context Protocol (stdio + Streamable HTTP).

## Features

- **Model Context Protocol (MCP)**: expose an ObjectStack app to any MCP client
- **Object tools**: list / describe / query / aggregate / read / create / update / delete, generated from your metadata
- **Action tools**: invoke the business actions an author opted into the AI surface
- **Resources** (stdio transport only): object schemas, records and metadata types as MCP resources; over HTTP the same reads are the `list_objects`, `describe_object` and `get_record` tools
- **Prompts**: authored skills and registered agents project as MCP prompts
- **Two transports**: a long-lived stdio server, and a per-request Streamable HTTP endpoint at `/api/v1/mcp`
- **Security**: every call runs under a real principal — permissions, row-level and field-level security apply, and OAuth scopes narrow the tool families

## What is MCP?

Model Context Protocol (MCP) is an open protocol that standardizes how AI applications provide context to Large Language Models (LLMs). It allows AI models to:

- **Access Tools**: Execute functions and operations
- **Read Resources**: Access data and content
- **Use Prompts**: Leverage pre-defined prompt templates

Read more: [MCP Specification](https://modelcontextprotocol.io/)

## Installation

```bash
pnpm add @objectstack/mcp
```

## Basic Usage

```typescript
import { defineStack } from '@objectstack/spec';
import { MCPServerPlugin } from '@objectstack/mcp';

const stack = defineStack({
  plugins: [
    new MCPServerPlugin({
      name: 'objectstack-server',
      version: '1.0.0',
    }),
  ],
});
```

## Configuration

The constructor takes `MCPServerPluginOptions`:

```typescript
interface MCPServerPluginOptions {
  /** Override MCP server name. Defaults to 'objectstack'. */
  name?: string;

  /** Override MCP server version. Defaults to package version. */
  version?: string;

  /** Transport mode: 'stdio' (default). */
  transport?: 'stdio' | 'http';

  /** Whether to auto-start the MCP server. Defaults to false. */
  autoStart?: boolean;

  /** Custom instructions for the MCP server. */
  instructions?: string;
}
```

### The `initialize` instructions

Over HTTP, `initialize` answers `result.instructions` with the first of: the
host's per-request text (`instructions` / `dataOnlyInstructions` on the
authoring injection), the `instructions` option, or the open server's own text.
The host's text and the option are served exactly as written. The open
server's own text is one sentence saying the tool list follows the credential's
grant, then two parts:

- **The selection rule**, only where this request registers both
  `list_datasets` and `query_dataset`: look for a governed metric first with
  `list_datasets` and the question's business words; each word with exactly
  one measure match answers through `query_dataset`, and two such words are two
  metrics computed both; several matches are a question for the user; a word
  with `candidates` in the answer is the same question, never a match; no match
  and no candidates falls back to the object tools and says the answer is not
  from a governed metric. A grant without `data:read` gets no such sentence.
- **The answer-order rule**, only where this request registers both
  `search_package_docs` and `read_package_doc`: read the installed apps'
  manuals before answering; a concept is answered from the manual, and a
  general explanation says the manuals do not cover it; a process or rule is
  read in the manual and in its real definition, the definition winning where
  the two differ; the answer ends with each page's title and url. It names a
  definition reader only where the connection lists one (`describe_metadata`,
  else the open draft door's `get_metadata_item`, both under `metadata:write`);
  without one it says to answer from the manual and state that the configured
  process was not checked.
- **The skills install line**: `Published skills: @objectstack/skills <version>`
  and the command that installs it into the agent's skills directory with or
  without a project, `os skills install --version <version>` (with its
  `npx -p @objectstack/cli@<version>` form for a machine without the CLI), at
  this package's own version (the packages are released together), never the
  `version` option.

The stdio server's instructions are fixed when it is constructed, before its
tools are bridged, and carry neither part.

Tools and resources are **not** opted into per-option — the plugin bridges the
AI tool registry, metadata service and data engine automatically when it
starts. The HTTP surface needs no start at all: it is served per-request at
`/api/v1/mcp` (default-on; `OS_MCP_SERVER_ENABLED=false` opts out).

### Environment variables

| Variable | Effect |
|---|---|
| `OS_MCP_SERVER_ENABLED` | HTTP surface, **default-on**. `false` disables it. |
| `OS_MCP_SERVER_NAME` | Override the server name. |
| `OS_MCP_SERVER_TRANSPORT` | Override the transport (`stdio` \| `http`). |
| `OS_MCP_STDIO_ENABLED` | Auto-start the **long-lived stdio** transport (equivalent to the `autoStart` option). |
| `OS_MCP_STDIO_API_KEY` | The identity the stdio server runs as. **Required** whenever stdio auto-starts. |

The stdio transport has its own switch on purpose: starting it claims the
process's stdin/stdout. Setting `OS_MCP_SERVER_ENABLED=true` also starts stdio,
but that path is **deprecated** and logs a warning — use `OS_MCP_STDIO_ENABLED`
or the `autoStart` option.

`OS_MCP_STDIO_API_KEY` is not optional and has no fallback: a stdio server with
no resolvable principal **refuses to start** rather than serving data unscoped
(ADR-0101). Mint a key on the **Connect an AI Assistant** page — from the avatar
menu or **Account → AI Assistant** for any signed-in user, or **Setup → Overview**
for platform admins — or `POST /api/v1/keys`.

The legacy `MCP_SERVER_*` spellings are still honoured with a deprecation
warning.

## The tool surface

There are two independent families, and which one you get depends on how the
server is assembled.

### Object and action tools

Registered from a **data bridge** the host supplies — the surface both
transports serve. Every call runs as the caller (permissions, RLS and FLS
apply):

```typescript
// Object data
'list_objects'         // List objects (sys_* hidden unless declared enable.aiReadable: sys_approval_request, sys_user, sys_task, sys_note)
'describe_object'      // Object schema: fields + features
'validate_expression'  // Check a CEL expression against a schema before authoring it
'query_records'        // Filter / sort / paginate
'aggregate_records'    // count/sum/avg/min/max/count_distinct, optionally grouped
'get_record'           // Fetch one by id
'create_record'        // Create
'update_record'        // Update by id
'delete_record'        // Delete by id (destructive; refused without confirm: true; a person confirms a permanent delete)
'delete_records'       // Delete many by filter or id list, ≤200 per call (preview without confirm: true; with it, a person confirms)

// Business actions — operate the app, not just its rows
'list_actions'         // Business actions the caller may run: short rows, and one's full row by name
'run_action'           // Invoke an action by name or listed face with { recordId, params }
'resume_run'           // Continue a run paused on a screen with { runId, values, screenNodeId, screenVisitId }

// Governed metrics (ADR-0149)
'list_datasets'        // Governed datasets: measures and dimensions, with labels, synonyms and exact matches
'query_dataset'        // Compute a governed metric; the answer carries its provenance

// App manuals (the installed packages' docs)
'search_package_docs'  // Pages whose title, a heading or text contains a term; ≤10, more terms first, with excerpt and console url where the page has one
'read_package_doc'     // One page by name: title, manual, Markdown content, console url where the page has one
```

`aggregate_records` is registered only when the bridge implements `aggregate`,
`resume_run` only when it implements `resumeRun`, and `list_datasets` /
`query_dataset` only when it implements all three of `listDatasets`,
`queryDataset` and `datasetToolDefinitions` (the runtime's bridge does where the
analytics service serves its dataset executor), and `search_package_docs` /
`read_package_doc` only when it implements both `searchPackageDocs` and
`readPackageDoc` (the runtime's HTTP bridge does where the protocol serves the
`/meta` list read; it reads every page through the `/meta/doc` docs-audience
gate as the caller, so a page the caller may not read is neither found nor
read; on an OAuth connection whose grant reaches the docs tools, a
permission-set audience is read against the delegating person's own permission
sets, never wider; the stdio bridge carries neither); a bridge without those seams
serves the rest and advertises nothing it cannot do.

OAuth scopes narrow the families at consent time: `data:read` covers
list/describe/query/aggregate/get, the dataset pair and the app-docs pair, `data:write` covers create/update/delete, and
`actions:execute` covers `list_actions` / `run_action` / `resume_run`. `delete_records` needs both
`data:read` and `data:write`: its preview reads the selection's ids and count. A tool outside the grant
is **not registered at all**, so the SDK rejects it as an unknown tool — the
grant doubles as dispatch-time enforcement.

A fourth scope, `metadata:write`, gates an **authoring** family the host may
inject per request (`handleHttpRequest(request, { authoring })`): a
`McpAuthoringToolRegistry` plus the token principal and environment. Its tools
register only for a grant that names `metadata:write` — an API key or a
session, which carries no scopes, is served none — and every call into it
carries `{ door: 'mcp', principal, environmentId }` in the tool context, stamped
by the runtime from the host's inputs and never read from a request header.
Which tools the host injects is the host's business (the hosted build door
injects no publish or discard tool: authoring lands as drafts a person publishes
in the UI). The served `SKILL.md` names those tools only under the same grant.

`list_actions` enumerates each object's headless-invokable actions (script /
flow), filtered to what the author exposed and the caller may run: only actions
opted into the AI surface (`ai: { exposed: true }`, ADR-0011 / #2849) are
listed, declared `requiredPermissions` (ADR-0066 D4) are enforced, and
`sys_*`-object actions are held back fail-closed.

Called with no arguments it answers one short row per action, the app's own
before the platform's, in compact JSON: `name`, `objectName`, `namespace`,
`description`, the names of the `params`, `requiresRecord` and
`requiresConfirmation` when they are true, and the `code` of `unavailable`. A
platform action's description longer than 300 characters stops after a whole
sentence and ends in ` …`; an app's is never cut, also not on an action the app
declares on a `sys_*` object. The runtime's bridge says whose an action is by the
package that declares it (`platformOwned`, which is not in the answer); an action
it cannot place counts as the app's. `note` tells the model how to
get the rest: called with an `actionName`, an `objectName` or a `namespace`, it
answers the full rows of those actions: `label`, `type`, `operation`, `face`,
`aiExposed`, `displayOnlyConditions`, each param's `type`, `required`, `description` and
`enum`, and `unavailable.reason`. Asked for an action by
name, it answers as `run_action` does: one that `run_action` refuses for the
caller whatever the call carries gets that refusal. The one exception is an
action with no handler, which only a run finds out: `list_actions` runs nothing
and answers its own `404`.

One name bound to several objects is listed once per binding, and each of those
rows carries its own `face` (ADR-0150 D6, e.g. `sys_member-invite_user`); any
other action's face is on its full row. `run_action` resolves the action
by name, or by a listed face as `actionName` (read back against the caller's own
listing; a face it does not list is not found, and a face sent with an
`objectName` or `namespace` naming another binding is refused), and dispatches
it through the framework's own action mechanism
(`engine.executeAction` / automation flow runner), so a BYO-AI MCP client
(Claude Code, Cursor, …) can trigger real business logic — e.g. "complete this
task", "convert this lead". When a flow action stops on a screen, `run_action`
answers `status: 'paused'` with a `runId` and the `screen`, and `resume_run`
submits that screen's values to continue the run. `screenNodeId` names the
screen they answer and `screenVisitId` the one showing of it, and a run that has
moved on refuses them. The
runtime's bridge admits
it only for the caller's own run, behind the same gates as `run_action`.

> **Security model (#2849):** gating happens at *invoke* time (`ai.exposed` +
> capability gate + record-context loads under the caller's RLS). Once invoked,
> a script/body action executes as **trusted application code** — its internal
> reads/writes carry the app's full data authority and are *not* bounded by the
> caller's RLS/FLS. Expose an action to AI only when its body is safe to run on
> behalf of anyone allowed through the gate. Flow actions honour the flow's
> `runAs` declaration (ADR-0049) with the caller's identity forwarded.

### AI-registry tools

If the deployment also runs an AI service that exposes a function-calling
`ToolRegistry`, the plugin bridges every tool in it onto the long-lived server
under the same name, description and JSON Schema. This family is empty on an app
that registers no AI tools, and its absence is reported honestly: no tools
registered means the `tools` capability is not advertised.

## Resources

Resources are served on the **stdio transport only**. Registered by the resource
bridge on the long-lived stdio server, from your metadata:

```
objectstack://objects                                    # List all data objects
objectstack://objects/{objectName}                       # Object schema
objectstack://objects/{objectName}/records/{recordId}     # One record
objectstack://metadata/types                             # List all metadata types
```

The record resource is registered only when the host supplies a record reader;
without one, the schema and listing resources are served alone.

The listing and schema resources read the same objects `list_objects` and
`describe_object` answer: the protocol's merged listing, the one
`GET /api/v1/meta/object` serves, so a package's objects appear on every kernel
shape and a disabled package's objects do not. A host with no `protocol`
service reads the metadata service instead.

The Streamable HTTP endpoint at `/api/v1/mcp` serves **no** resources: it does
not advertise the `resources` capability, and `resources/list`,
`resources/templates/list` and `resources/read` answer `-32601 Method not found`.
Over HTTP, read the same data with the tools, which run under the same caller's
principal (permissions, row-level and field-level security, OAuth scopes):

| Resource (stdio) | Tool (HTTP and stdio) |
|---|---|
| `objectstack://objects` | `list_objects` |
| `objectstack://objects/{objectName}` | `describe_object` |
| `objectstack://objects/{objectName}/records/{recordId}` | `get_record` |

`objectstack://metadata/types` has no HTTP counterpart.

## Prompts

Two prompt families are bridged — there is no per-item prompt registration call:

1. **`agent_prompt`** — one dynamic prompt that loads a registered agent's
   system prompt by name, with optional UI context (`objectName`, `recordId`,
   `viewName`). It serves only the platform's own enabled agents: an agent
   the platform registers, naming no package and not declared `active: false`.
   An agent an administrator builds in a package, one an installed package
   ships, an environment's own agent record and a disabled platform agent are
   never served, and a `prompts/get` naming one is refused with no instructions;
   where a single holder has the name, the answer is the one an unknown name
   gets. It is listed only when the boot registers at least one agent it
   serves, and its `agentName` argument names only those; the open framework
   registers none, so there it is not listed.
2. **One prompt per authored skill** that carries `instructions` (#3905). Write
   a `*.skill.ts`, and its instructions become a prompt a connected MCP client
   can list and fetch.

The skill **list** is a snapshot taken when the bridge runs; each prompt's
**body** is re-read from metadata at `prompts/get` time, so an edited skill
serves fresh text without a restart.

`bridgePrompts` lists every such skill on the long-lived server. The HTTP door,
and any server a host installs `registerSkillPrompts` on, offers a skill on
`prompts/list` and `prompts/get` only when that server lists every tool the
skill binds (`SkillSchema.tools`), read from the server's own tool registry when
the prompt request is answered: a plain name by a tool of that name, and any
entry that starts with `action_` (an app skill's `action_<object>__<action>` or
`action_<action>`) also by `run_action`. A trailing wildcard is a platform-skill
pattern (`os validate` refuses one in an app skill): where a skill carries one,
it is served by any listed tool it matches. A skill that binds no tool is offered
as before, and `prompts/get` answers a withheld skill as it answers an unknown
prompt name.

## Extending the server from a host

⚠️ There is **no** imperative `registerTool()` / `registerResource()` /
`registerPrompt()` call on the `'mcp'` service. Tools, resources and prompts are
derived from metadata, and a host that drives the runtime itself contributes
them through the bridge methods and the exported helpers below.

`MCPServerRuntime`'s public surface, as published in `dist/index.d.ts`:

| Member | What it does |
|---|---|
| `new MCPServerRuntime(config?)` | `MCPServerRuntimeConfig`: `name`, `version`, `instructions`, `transport`, `logger`. |
| `server` | The underlying `McpServer` (getter), for advanced use. |
| `isStarted` | Whether a transport is currently connected (getter). |
| `bridgeTools(toolRegistry)` | Bridge an AI service's function-calling `ToolRegistry`. |
| `bridgeDataTools(bridge, toolOptions?)` | Register the object-CRUD tools, plus the action pair when the bridge carries that seam. Returns the tool names registered. |
| `bridgeResources(metadataService, getRecord?)` | Register the `objectstack://` resources. |
| `bridgePrompts(metadataService, mergedRead?)` | Register the agent and skill prompts. |
| `start()` / `stop()` | Attach / detach the configured long-lived transport. |
| `renderSkill(options?)` | Render the portable Agent Skill (`SKILL.md`) for this environment. |
| `handleHttpRequest(request, opts?)` | Serve one Streamable HTTP request (Web-standard `Request`/`Response`). |

Ordering matters: **bridge everything before `start()`**. Registering a tool,
resource or prompt is also what declares its capability, and the MCP SDK refuses
to register capabilities once a transport is attached.

The three helpers the bridges use are exported so a host can drive an
`McpServer` directly:

```typescript
import {
  MCPServerRuntime,
  registerObjectTools,
  registerActionTools,
  registerSkillPrompts,
} from '@objectstack/mcp';
import type { McpDataBridge, McpActionBridge, McpSkillBridge } from '@objectstack/mcp';

// Your host supplies these, bound to the caller's principal.
declare const data: McpDataBridge & McpActionBridge;
declare const skills: McpSkillBridge;

const runtime = new MCPServerRuntime({
  name: 'my-host',
  version: '1.0.0',
  transport: 'stdio',
});

// Either: one call for the whole data surface, returning the names registered.
const registered: string[] = runtime.bridgeDataTools(data, { maxQueryLimit: 200 });

// Or: drive the helpers against the underlying McpServer yourself.
registerObjectTools(runtime.server, data, { allowSystemObjects: false });
registerActionTools(runtime.server, data, { grantedScopes: ['actions:execute'] });
registerSkillPrompts(runtime.server, skills);

await runtime.start();
```

`RegisterObjectToolsOptions` carries `allowSystemObjects`, `maxQueryLimit` and
`grantedScopes`; `RegisterActionToolsOptions` carries `allowSystemObjects` and
`grantedScopes`. `McpDataBridge` is the data seam (`listObjects`,
`describeObject`, `query`, `get`, `create`, `update`, `remove`, and the optional
`aggregate` / `listObjectsDiagnosed`); `McpActionBridge` adds `listActions` and
`runAction` (plus the optional `resumeRun`, and `refuseUnlistedAction`, which
answers a `list_actions` request for an action that is not listed as `runAction`
would, running nothing); `McpSkillBridge` is a single `listSkills`.

Also exported for hosts that render the skill surface themselves:
`renderSkillMarkdown`, `listSkillPrompts`, `projectSkillPrompt`,
`skillPromptResult`, `OBJECTSTACK_SKILL_NAME`, `OBJECTSTACK_SKILL_DESCRIPTION`,
and the Setup page metadata `CONNECT_AGENT_PAGE` / `CONNECT_AGENT_UI_BUNDLE`.

## Using with AI Clients

### Connecting to a running deployment (remote HTTP)

A running ObjectStack deployment serves MCP over Streamable HTTP at
`/api/v1/mcp` by default (set `OS_MCP_SERVER_ENABLED=false` to opt out). Two
authentication tracks:

**OAuth 2.1 — the human-client track (recommended).** Each deployment is its
own spec-compliant authorization server (backed by the embedded better-auth
instance): it serves `.well-known/oauth-protected-resource` and
`.well-known/oauth-authorization-server` discovery metadata, supports Dynamic
Client Registration (RFC 7591) and the authorization-code + PKCE flow. Any
OAuth-capable MCP client connects self-serve — no admin-minted credentials,
no central registry; you log in through the browser as yourself and every
tool call runs under **your** permissions and row-level security.

```bash
# Claude Code
claude mcp add --transport http objectstack https://your-deployment.example.com/api/v1/mcp
# then approve the browser login on first use

# claude.ai (web) AND Claude Desktop — Settings → Connectors →
# Add custom connector → paste the MCP URL. Both drive the same claude.ai
# connector system, which dials the endpoint FROM Anthropic's servers, so the
# deployment has to be reachable over public HTTPS.
```

TLS is required for OAuth (localhost is exempt, per OAuth 2.1). What decides
whether a client can reach a deployment is **where the connection is made
from**, not whether the client application runs on your machine:

- **Claude Code** (`claude mcp add`, or the plugin) dials the endpoint from
  your own machine, so it reaches `localhost` and intranet-only deployments.
- **claude.ai (web) and Claude Desktop** both go through the same claude.ai
  custom-connector system, which connects **from Anthropic's servers**.
  Anthropic's custom-connector documentation requires the MCP server to be
  reachable over the public internet from Anthropic's IP ranges, and states
  that a server on a private corporate network, behind a VPN, or blocked by a
  firewall will not connect — a locally trusted certificate does not change
  that.

So a local or intranet deployment is connected through the **Claude Code**
track; *Add custom connector* is not a second door to it. Coarse scopes
(`data:read`, `data:write`, `actions:execute`) narrow the exposed tool
families at consent time; permissions/RLS bind every *object CRUD* call to the
logged-in user. Business actions are the exception: `actions:execute` gates
*which* actions may be invoked (author AI opt-in + capabilities), but an
invoked action's body runs as trusted app code, not under the caller's RLS
(#2849).

**API key — the headless track (CI, scripts, background agents).** Mint a key
(`POST /api/v1/keys`, shown once) and send it as a header — no browser
involved, unchanged from before:

```json
{
  "mcpServers": {
    "objectstack": {
      "type": "http",
      "url": "https://your-deployment.example.com/api/v1/mcp",
      "headers": { "x-api-key": "osk_..." }
    }
  }
}
```

(`Authorization: ApiKey <key>` and `Authorization: Bearer <osk_-prefixed key>`
are also accepted.)

### Claude Desktop (local stdio server)

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`. The
stdio transport needs both of its switches — the enable flag and the identity it
runs as:

```json
{
  "mcpServers": {
    "objectstack": {
      "command": "node",
      "args": ["/path/to/your/objectstack/server.js"],
      "env": {
        "DATABASE_URL": "your-database-url",
        "OS_MCP_STDIO_ENABLED": "true",
        "OS_MCP_STDIO_API_KEY": "osk_..."
      }
    }
  }
}
```

### Cursor IDE

Add to `.cursor/mcp.json` (same two environment variables apply):

```json
{
  "mcpServers": {
    "objectstack": {
      "command": "node",
      "args": ["./server.js"],
      "env": {
        "OS_MCP_STDIO_ENABLED": "true",
        "OS_MCP_STDIO_API_KEY": "osk_..."
      }
    }
  }
}
```

### Cline VS Code Extension

Configure in Cline settings:

```json
{
  "cline.mcpServers": {
    "objectstack": {
      "command": "node",
      "args": ["./server.js"],
      "env": {
        "OS_MCP_STDIO_ENABLED": "true",
        "OS_MCP_STDIO_API_KEY": "osk_..."
      }
    }
  }
}
```

## Server Implementation

### Stdio Transport

```typescript
// objectstack.config.ts
import { defineStack } from '@objectstack/spec';
import { defineDatasource } from '@objectstack/spec/data';
import { MCPServerPlugin } from '@objectstack/mcp';

export default defineStack({
  manifest: {
    id: 'com.example.crm',
    namespace: 'crm',
    version: '0.1.0',
    type: 'app',
    name: 'My CRM',
    engines: { protocol: '^19' },
  },
  // Optional: the CLI already anchors a persistent SQLite database at
  // `<project>/.objectstack/data/standalone.db`. Declare a datasource only
  // to point somewhere else.
  datasources: [
    defineDatasource({
      name: 'primary',
      label: 'Primary',
      driver: 'sqlite',
      config: { filename: '.objectstack/data/app.db' },
    }),
  ],
  plugins: [
    new MCPServerPlugin({
      name: 'my-crm',
      transport: 'stdio', // Claude Desktop, Cursor, Cline
      autoStart: true,    // stdio is a long-lived transport, so start it
    }),
  ],
});
```

Run it with the CLI (`os dev` / `os serve`) — `defineStack()` returns the
metadata definition; the CLI boots the kernel from it. With `autoStart: true`
you must also set `OS_MCP_STDIO_API_KEY`, or boot fails closed.

### HTTP Transport (default)

```typescript
export default defineStack({
  manifest: { /* ... */ },
  plugins: [
    new MCPServerPlugin({
      name: 'my-crm',
      transport: 'http',
    }),
  ],
});
// Served per-request by the running server at /api/v1/mcp
```

## Server capabilities

The server does **not** hand-declare a capability set. Capabilities are derived
from what was actually registered, because the SDK's registration call installs
the handler and declares the capability together — so there is no way to
advertise a primitive this server cannot serve (ADR-0076 D12).

In practice: `tools` appears once a tool is registered, `resources` once a
resource is (on the stdio server only: the HTTP endpoint registers no resource,
so it never advertises `resources`), `prompts` once the skill/agent bridge runs. `logging` is the one
hand-declared entry, and it is honest — declaring it is itself what wires the
`logging/setLevel` handler.

There is no `subscribe`, no `listChanged` and no streaming capability. An app
with no bridged tools advertises no `tools` capability, which is the honest
report rather than an empty promise.

## Best practices

1. **Model the app, not the transport** — tools come from your objects and
   actions, so the lever that shapes the AI surface is your metadata.
2. **Opt actions in deliberately** — `ai: { exposed: true }` is a security
   decision; an invoked action body runs as trusted app code.
3. **Scope the grant** — hand `grantedScopes` the narrowest set the client
   needs; an ungranted tool is never registered.
4. **Cap the reads** — `maxQueryLimit` bounds what one `query_records` call can
   pull.
5. **Prefer `aggregate_records` over paging** — a question about totals should
   not walk every row.
6. **Bridge before `start()`** — capabilities cannot be declared once a
   transport is attached.

## Debugging

The plugin logs through the kernel logger — there is no `debug` option. The
MCP surface is controlled by the environment variables listed under
[Configuration](#environment-variables):

```bash
OS_MCP_SERVER_ENABLED=false     # opt the HTTP surface out (it is on by default)
OS_MCP_SERVER_NAME=my-crm       # override the server name
OS_MCP_SERVER_TRANSPORT=http    # override the transport
OS_MCP_STDIO_ENABLED=true       # auto-start the long-lived stdio transport
OS_MCP_STDIO_API_KEY=osk_...    # required identity for that transport
```

View MCP messages in client:
- **Claude Desktop**: Check logs in `~/Library/Logs/Claude/mcp*.log`
- **Cursor**: Check Output panel → MCP Server
- **Cline**: Check extension logs

## Example: Complete CRM Server

```typescript
// objectstack.config.ts
import { defineStack } from '@objectstack/spec';
import { MCPServerPlugin } from '@objectstack/mcp';

import { account, contact, opportunity } from './src/objects/index.js';
import { allActions } from './src/actions/index.js';

export default defineStack({
  manifest: {
    id: 'com.example.crm',
    namespace: 'crm',
    version: '0.1.0',
    type: 'app',
    name: 'CRM Assistant',
    engines: { protocol: '^19' },
  },
  objects: [account, contact, opportunity],
  // Your actions become MCP tools — the plugin bridges them at start.
  actions: allActions,
  plugins: [new MCPServerPlugin({ name: 'crm-assistant' })],
});
```

There is no imperative "register a tool" call to make: the plugin derives the
tool set from your metadata. The bridging helpers it uses —
`registerObjectTools`, `registerActionTools` and `registerSkillPrompts` — are
exported for hosts that drive an `MCPServerRuntime` directly.

## License

Apache-2.0. See [LICENSING.md](../../LICENSING.md).

## See Also

- [Model Context Protocol Specification](https://modelcontextprotocol.io/)
- [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
- [@objectstack/spec AI metadata](../spec/src/ai/)
