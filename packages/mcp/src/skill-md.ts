// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * skill-md — the generic, portable ObjectStack Agent Skill (`SKILL.md`).
 *
 * ⚠️ TWO UNRELATED THINGS SHARE THE WORD "SKILL". This module is the
 * **`SKILL.md` distributable** — a markdown file an external coding agent
 * (Claude Code, Codex, Gemini CLI) installs to learn how to drive an
 * ObjectStack environment over MCP. It is NOT the `skill` **metadata type**
 * (`SkillSchema`, `packages/spec/src/ai/skill.zod.ts`) that an app author
 * writes as `*.skill.ts`; that one is projected onto the MCP `prompts`
 * primitive by {@link file://./skill-prompts.ts | skill-prompts.ts}. The file
 * was called `skill.ts` until #3905, where the collision was fixed by naming
 * each module after the artifact it owns — a `skill` grep in this package used
 * to find this file first and the metadata type never (#3905).
 *
 * Per ADR-0036 (Amendment C): the cross-agent distributable is ONE generic
 * Skill, not per-app artifacts and not hand-maintained vendor config snippets.
 * Agent Skills (`SKILL.md`) is an open, cross-platform standard (Claude Code,
 * OpenAI Codex, Gemini CLI, Copilot, Cursor, …), so this single skill teaches
 * any skills-capable agent how to drive an ObjectStack environment over MCP.
 *
 * The skill content is GENERIC — it never enumerates a tenant's schema (that is
 * discovered live via the `list_objects` / `describe_object` MCP tools). Only
 * the connection URL is environment-specific, slotted in by
 * {@link renderSkillMarkdown}. So one skill install works for every env and
 * every app the caller's key can reach; building a new app needs no reinstall.
 *
 * This module is the single source of truth for the skill; serve it (objectui /
 * cloud) by calling {@link renderSkillMarkdown} with the env's MCP URL.
 */

import type { AIToolDefinition } from '@objectstack/spec/contracts';
import { MCP_OAUTH_SCOPE_DATA_READ, MCP_OAUTH_SCOPE_DATA_WRITE, MCP_OAUTH_SCOPE_METADATA_WRITE } from '@objectstack/spec/ai';
import { ASK_SKILL_DATA_LOOP } from './ask-skill.generated.js';
import { DELETE_AI_SERVICE_ACCOUNT_REFUSED } from './delete-caller-gate.js';
import {
  DELETE_AMBIGUOUS_ASKS_FIRST,
  DELETE_NAMED_RECORD_IS_APPROVAL,
  DELETE_RECORD_ASKS_PERSON,
  DELETE_RECORDS_MAX_PER_CALL,
  grantsAuthoringTools,
} from './mcp-http-tools.js';

/** Skill identity (mirrors the `SKILL.md` YAML frontmatter). */
export const OBJECTSTACK_SKILL_NAME = 'objectstack';
/**
 * The name every connect snippet this platform prints gives the MCP server
 * (the `<name>` in `claude mcp add --transport http <name> <url>`).
 *
 * ONE name for one endpoint: the served `SKILL.md` below and `os dev`'s boot
 * banner (`printMcpConnectHint` in `@objectstack/cli`) both read this
 * constant, so a reader who follows either never registers the same server
 * twice under two names. It is deliberately the platform's name, not the app
 * folder's or the manifest's: the served skill is generic across every app
 * the caller's key can reach (ADR-0036 Amendment C), and neither the skill
 * route nor discovery serves an app name a console snippet could read.
 */
export const OBJECTSTACK_MCP_SERVER_NAME = 'objectstack';
export const OBJECTSTACK_SKILL_DESCRIPTION =
  'Query and modify data in an ObjectStack app over MCP — discover objects, ' +
  'read and filter records, and create/update/delete under your own ' +
  'permissions and row-level security. Use when the user wants to inspect or ' +
  'change data in their ObjectStack environment.';
/**
 * [#26464] The frontmatter description served when the skill also teaches the
 * authoring tools (see {@link RenderSkillOptions.authoringTools}). A
 * skills-capable agent decides whether to load a skill from this one line, so
 * a skill that teaches building must SAY so here, or an agent asked to build
 * an object never opens it. The data sentence stays verbatim in front.
 */
export const OBJECTSTACK_SKILL_DESCRIPTION_WITH_AUTHORING =
  OBJECTSTACK_SKILL_DESCRIPTION +
  ` With the ${MCP_OAUTH_SCOPE_METADATA_WRITE} scope, also build and change the ` +
  'app\'s metadata (objects, fields, views, flows) as drafts a person publishes.';

export interface RenderSkillOptions {
  /**
   * The environment's MCP endpoint, e.g. `https://acme.objectos.app/api/v1/mcp`.
   * When omitted a clearly-marked placeholder is used so the skill is still
   * valid and self-explanatory.
   */
  mcpUrl?: string;
  /** Optional human label for the environment, shown in the intro. */
  envName?: string;
  /**
   * [#26464] The OAuth scopes the caller's token carries. The authoring
   * section renders only when they admit the family (`grantsAuthoringTools`:
   * a scope list naming `metadata:write`) AND {@link authoringTools} names at
   * least one tool — the same predicate that registers the family on the HTTP
   * surface, so the skill never teaches a tool the server would refuse.
   * Undefined (an API key, a session, or a host that serves the skill
   * publicly) renders the data skill exactly as before.
   */
  grantedScopes?: readonly string[];
  /**
   * The authoring tools the host injects for this caller (name and
   * description, as `tools/list` shows them). Which tools these are is the
   * host's business — this renderer names what it is handed and nothing else.
   */
  authoringTools?: ReadonlyArray<Pick<AIToolDefinition, 'name' | 'description'>>;
  /**
   * [#27745] Whether the host's bridge carries the federation pair
   * (`list_remote_tables` / `import_object`, `registerFederationTools`). Its
   * entries render only when this is true AND {@link grantedScopes} admit the
   * family the pair registers under (`grantsAuthoringTools`), so the skill
   * names them exactly where `tools/list` lists them. Default false: the
   * renderer cannot see the bridge, so the host says so.
   */
  federationTools?: boolean;
  /**
   * [#30892] Whether the host's bridge carries the file pair (`read_file` /
   * `create_upload_link`, `registerFileTools`). Each entry renders only when
   * this is true AND {@link grantedScopes} admit its family (`read_file`:
   * `data:read`; `create_upload_link`: `data:write`), so the skill names them
   * exactly where `tools/list` lists them. Default false: the renderer cannot
   * see the bridge, so the host says so.
   */
  fileTools?: boolean;
  /**
   * [#32686] Whether the host's bridge also serves an upload link for a
   * record not yet created (`createUploadLinkForNewRecord`), so
   * `create_upload_link` takes no `recordId` with a `field`. Renders only
   * with `create_upload_link`'s own entry ({@link fileTools}, `data:write`).
   * Default false: the renderer cannot see the bridge, so the host says so.
   */
  newRecordUploadLinks?: boolean;
  /**
   * [ADR-0149 D2] Whether the host's bridge carries the dataset pair
   * (`list_datasets` / `query_dataset`, `registerDatasetTools`). The entries,
   * and the ask-data skill's data loop that teaches a client when to use them
   * (#34686: generated from the published skill), render
   * only when this is true AND {@link grantedScopes} admit `data:read`, so the
   * skill names them exactly where `tools/list` lists them. Default false: the
   * renderer cannot see the bridge, so the host says so.
   */
  datasetTools?: boolean;
  /**
   * [#32766] The text a host that mounts a build door adds to the DATA-ONLY
   * skill — the same string it passes as `dataOnlyInstructions` on the
   * authoring injection of `handleHttpRequest`, so `initialize` and this file
   * say the same thing (for example, that building needs an OAuth connection
   * with `metadata:write`). Markdown, rendered verbatim as its own block
   * after the tool list.
   *
   * It renders only when {@link authoringTools} names at least one tool (the
   * host has a build door to point at) AND {@link grantedScopes} do NOT admit
   * the family (`grantsAuthoringTools`): the exact complement of the
   * authoring section, so a skill carries one or the other and never both. A
   * host that injects no authoring tools — and the public `GET /mcp/skill`
   * route of this framework, which passes none — renders the data skill
   * byte-identical to before (cloud#4329, ruled B: the hint only where a
   * build door is mounted).
   */
  dataOnlyInstructions?: string;
}

const URL_PLACEHOLDER = '<YOUR_ENV_MCP_URL>'; // e.g. https://<env>.objectos.app/api/v1/mcp

/** One line for a tool's description — a bullet in the skill cannot hold a paragraph break. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * [#26464] The authoring section, rendered only for a caller whose grant
 * admits the family and whose host injected at least one authoring tool. It
 * teaches the build loop the maintainer ruled for hosted MCP (cloud
 * ADR-0112): create, verify, and leave a draft that a person publishes in the
 * UI — from the same source as the data loop, so the client model learns both
 * the same way. Tool names come from the host; none is hard-coded here.
 */
function renderAuthoringSection(
  tools: ReadonlyArray<Pick<AIToolDefinition, 'name' | 'description'>>,
  describeObjectRegistered: boolean,
): string {
  const bullets = tools.map((t) => `- **${t.name}** — ${oneLine(t.description)}`).join('\n');
  // Name `describe_object` only when the same grant registers it (the data
  // gate: `data:read`). A metadata:write-only connection has no data tool, so
  // teaching one there would be teaching a tool the server refuses.
  const discover = describeObjectRegistered
    ? 'Discover first here too — `describe_object` on an object\nbefore you change it.'
    : 'Your grant carries no `data:read`, so the data tools are not on this\nconnection: read the current state through the authoring tools\' own verify\nstep before you change an object.';
  return `
## Build — authoring tools (\`${MCP_OAUTH_SCOPE_METADATA_WRITE}\`)

Your connection also carries the **\`${MCP_OAUTH_SCOPE_METADATA_WRITE}\`** scope, so this
environment exposes its **authoring tools**: you can build and change the app's
own metadata — objects, fields, views, flows and the rest — not only its
records. Authoring lands as **drafts**: nothing you write is published, and a
person reviews and publishes the drafts in the UI. Every authoring call is
checked against the scope AND your own metadata permissions, so a refused
authoring call means you may not author that here, not that the connection is
broken.

The build loop is **create → verify → draft**: create or change the metadata,
verify it (the environment validates what you wrote and reports what it
refuses, so read the result before the next step), and leave it as a draft for
a person to publish. ${discover}

${bullets}
`;
}

/**
 * [#27745] The federation pair's entries in the tool list, rendered for the
 * grant `registerFederationTools` registers them for ({@link grantsAuthoringTools})
 * on a host whose bridge carries them ({@link RenderSkillOptions.federationTools}),
 * so a connection without `metadata:write` is never taught them.
 */
const FEDERATION_TOOL_LINES = `- **list_remote_tables({ datasource, schema? })** — the remote tables a
  federated datasource exposes (an OData datasource's entity sets), read live
  from the remote schema. A table's \`organizationColumn\` is its own
  organization column: say so before importing that table as \`"shared"\`.
- **import_object({ datasource, remoteName, name?, writable?, organizationScope?, rename? })** —
  import one remote table as a federated object. It is saved at once, not as a
  draft, and is read-only unless \`writable: true\`. A navigation becomes a
  lookup only when its target is already imported, so import targets first; the
  result's \`review\` names lossy columns, left-out navigations, columns whose
  digits a field cannot declare, and the digits an import over an existing
  object narrows. The table's key column is saved as the field \`id\`; the
  \`review\` says so where the column has another name, or why no column could
  be and what to do. \`rename\` gives columns field names of your own, as in
  \`{ "order_no": "id" }\`: where the \`review\` names a \`rename\`, import again
  with it and, if an object of the table is already saved, a new \`name\`.
  Where the deployment keeps its organizations apart, state
  \`organizationScope\`: \`"shared"\` when every organization reads the same
  rows, or \`{ column }\`, the remote column that holds each row's organization
  id. Ask which one is true of the table; do not guess it.
`;

/** [#30892] `read_file`'s entry, rendered where `registerFileTools` registers it (`data:read`). */
const READ_FILE_TOOL_LINES = `- **read_file({ objectName, recordId, field?, fileId?, attachmentId? })** —
  read a file a record carries: one in a file field (\`field\`, plus \`fileId\`
  for a multi-file field) or one attachment (\`attachmentId\`). Answers the
  file's name, type and size, the byte cap it reads, and a short-lived download
  link, then the text of a text file, PDF or Word document, or the image
  itself. Send neither \`field\` nor \`attachmentId\` to list the record's
  files with their ids. A record you cannot read answers as not found.
`;

/** [#30892] `create_upload_link`'s entry, rendered where `registerFileTools` registers it (`data:write`). */
const UPLOAD_LINK_TOOL_LINES = `- **create_upload_link({ objectName, recordId, field? | attachments: true })** —
  a link through which the user uploads a file onto a record: into a file
  field, or as an attachment. A multi-file field's link takes up to 10 files,
  picked and sent together; one the field does not take refuses them all.
  Give the link to the user to open where they are signed in to this
  deployment; it works only for them, once, for that record and field only,
  and expires at \`expiresAt\`. The upload is stored as the user, so they
  must be able to edit the record. A field link also needs a field they may
  write: none is made for a read-only field (\`readonly\`, or \`readonlyWhen\`
  on this record) or a record a pending approval locks, which still takes
  attachments. An upload refused when it arrives attaches nothing and answers
  the reason.
`;

/**
 * [#32686] The two-call flow for a record whose file field must be filled
 * when it is created, rendered under `create_upload_link`'s entry where the
 * bridge serves a link with no record.
 */
const NEW_RECORD_UPLOAD_LINK_LINES = `  For a record you have not created yet (a required file field, such as an
  expense line's invoice), omit \`recordId\` and name \`field\`: the answer
  carries \`fileIds\`. For several files into a multi-file field, send
  \`count\` (up to 10): \`fileIds\` holds that many, and the user picks exactly
  that many. Once the user has uploaded, call \`create_record\` with the field
  set to \`fileIds[0]\` (the array, for a multi-file field); before the
  upload, that create is refused as an upload that never completed. Each id
  goes only into that field of that object, in one record, by this user's
  own write, within an hour of the upload. The user must be able to create
  such records.
`;

/**
 * [ADR-0149 D2] The dataset pair's entries in the tool list: each tool's
 * signature and what its answer carries, in a sentence. When to call them and
 * how to read their answers (ADR-0149 D3's selection rule, the fallback, and a
 * question the data cannot answer) is {@link ASK_SECTION_HEADING}'s section,
 * which the published skill writes.
 */
const DATASET_TOOL_LINES = `- **list_datasets({ terms? })** — the governed datasets (business metrics)
  you may query: each dataset's measures and dimensions with their business
  labels, descriptions and synonyms, and, for the \`terms\` you pass, the
  \`matches\` each word made. With \`terms\`, a dataset they do not lead to
  lists only its measures' labels, under \`short\`.
- **query_dataset({ datasetName, selection })** — compute a governed metric
  by the names \`list_datasets\` gives; the answer carries \`provenance\`.
  When to call these two, and how to read their answers: the section
  **Answering a business question** below.
`;

/**
 * [#34686] The heading the served page gives the ask-data skill's data loop.
 * The text under it is {@link ASK_SKILL_DATA_LOOP}, generated from
 * `skills/objectstack-ask/SKILL.md` (`scripts/gen-mcp-ask-skill.mjs`) and pinned
 * equal to it by `skill-single-source-34686.test.ts`: the published skill is
 * the one source, and nothing here restates it.
 */
export const ASK_SECTION_HEADING = '## Answering a business question';

/**
 * Whether this render teaches the dataset pair: a host whose bridge carries
 * them, under a grant that registers them.
 */
function datasetToolsTaught(options: RenderSkillOptions): boolean {
  if (options.datasetTools !== true) return false;
  // Mirrors the gate in `registerDatasetTools` (`!scopes || scopes.includes(data:read)`).
  const scopes = options.grantedScopes;
  return !scopes || scopes.includes(MCP_OAUTH_SCOPE_DATA_READ);
}

/** The dataset pair's entries in the tool list, where {@link datasetToolsTaught}. */
function renderDatasetToolLines(options: RenderSkillOptions): string {
  return datasetToolsTaught(options) ? DATASET_TOOL_LINES : '';
}

/**
 * [#34686] The ask-data skill's data loop under its own heading, where
 * {@link datasetToolsTaught}. It renders after every other block of the tool
 * list and before the conventions, so a render that does not teach the pair is
 * byte-identical to one from before this section existed.
 */
function renderAskSection(options: RenderSkillOptions): string {
  return datasetToolsTaught(options) ? `\n${ASK_SECTION_HEADING}\n\n${ASK_SKILL_DATA_LOOP}\n` : '';
}

/** The file pair's entries for a host whose bridge carries them, each for the grant that registers it. */
function renderFileToolLines(options: RenderSkillOptions): string {
  if (options.fileTools !== true) return '';
  const scopes = options.grantedScopes;
  // Mirrors the gates in `registerFileTools` (`!scopes || scopes.includes(…)`).
  const read = !scopes || scopes.includes(MCP_OAUTH_SCOPE_DATA_READ);
  const write = !scopes || scopes.includes(MCP_OAUTH_SCOPE_DATA_WRITE);
  return (
    (read ? READ_FILE_TOOL_LINES : '') +
    (write ? UPLOAD_LINK_TOOL_LINES + (options.newRecordUploadLinks === true ? NEW_RECORD_UPLOAD_LINK_LINES : '') : '')
  );
}

/**
 * Render the full `SKILL.md` (YAML frontmatter + body). Pass the env's MCP URL
 * to produce a ready-to-install skill; the body is otherwise generic.
 */
export function renderSkillMarkdown(options: RenderSkillOptions = {}): string {
  const url = options.mcpUrl?.trim() || URL_PLACEHOLDER;
  const envLabel = options.envName?.trim();
  const intro = envLabel
    ? `This skill connects you to the **${envLabel}** ObjectStack environment.`
    : 'This skill connects you to an ObjectStack environment.';
  // [#26464] The authoring section exists only for a grant the HTTP surface
  // would honour, and only when there is a tool to name — one predicate,
  // shared with `registerAuthoringTools`.
  const authoringTools =
    grantsAuthoringTools(options.grantedScopes) && options.authoringTools && options.authoringTools.length > 0
      ? options.authoringTools
      : undefined;
  const description = authoringTools ? OBJECTSTACK_SKILL_DESCRIPTION_WITH_AUTHORING : OBJECTSTACK_SKILL_DESCRIPTION;
  // [#32766] The host's data-only text: only beside a build door it injected
  // tools for, and only where the authoring section does not render.
  const dataOnlyText = options.dataOnlyInstructions?.trim();
  const dataOnlyBlock =
    !authoringTools && dataOnlyText && options.authoringTools && options.authoringTools.length > 0
      ? `\n${dataOnlyText}\n`
      : '';
  // Mirrors the native data gate in `wireBridgeTools` (`!scopes || scopes.includes(data:read)`).
  const describeObjectRegistered = !options.grantedScopes || options.grantedScopes.includes(MCP_OAUTH_SCOPE_DATA_READ);

  return `---
name: ${OBJECTSTACK_SKILL_NAME}
description: ${description}
---

# ObjectStack

${intro} An ObjectStack environment exposes its data **objects** (tables) and
its business **actions** (registered app logic: approvals, conversions, flow
triggers) as tools over the Model Context Protocol (MCP). Every operation runs
under the permissions and row-level security of the identity that connected you
— and, for an OAuth connection, **within the consent scopes you were granted**
(a read-only scope can never write, even where that user could). So you may see
a subset of rows, or get a permission error on a write. That is expected
governance, not a failure.

## When to use

Use these tools whenever the user wants to **inspect or change data** in their
ObjectStack app — look up records, filter/report, create or update entries,
clean up data — or **run a business action** the app defines (approve a
request, convert a lead, kick off a flow). Prefer these tools over guessing —
the environment is the source of truth, and an action is always better than
hand-editing the records it would have touched.

## Connect

This skill drives the MCP server at:

\`\`\`
${url}
\`\`\`

Two authentication tracks are supported:

**OAuth (recommended for interactive clients).** Add the URL as a remote MCP
server with no credentials; the deployment is its own OAuth 2.1 authorization
server, so an OAuth-capable client (claude.ai custom connectors, Claude
Desktop, Claude Code) discovers it automatically, registers itself, and opens
a browser login. You authorize the connection in the browser; the client then
acts as an agent **on your behalf** — every tool call is bounded by the
intersection of the consent scopes you grant and your own permissions/RLS (it
can never exceed either). Example (Claude Code):

\`\`\`
claude mcp add --transport http ${OBJECTSTACK_MCP_SERVER_NAME} ${url}
\`\`\`

**API key (headless: CI, scripts, agents without a browser).** Send an
ObjectStack API key as a request header (the key is shown to you once when
created; treat it like a password):

\`\`\`
x-api-key: <YOUR_API_KEY>
\`\`\`

(\`Authorization: ApiKey <YOUR_API_KEY>\` and \`Authorization: Bearer
<YOUR_API_KEY>\` are also accepted.) If your MCP client supports custom
headers on a remote server, set the header there.

## Discover before you act

The schema is **not** baked into this skill — it is discovered live, so it is
always current even as the app evolves:

1. \`list_objects\` — see what objects exist.
2. \`describe_object({ objectName })\` — get an object's fields (name, type,
   required) before querying or writing it.
3. \`list_actions()\` — see what business actions you may run, a short row
   each. Then \`list_actions({ actionName })\` — read one whole before you
   run it: what each of its parameters takes.

Always discover the relevant object's shape before constructing a filter or a
create/update payload.

## Tools

- **list_objects()** — list available objects. System \`sys_*\` objects are hidden,
  except the few declared readable by agents, such as \`sys_user\` (read only).
- **describe_object({ objectName })** — an object's fields and features. A
  \`readonly\` field is never set in a write (a computed value or a declared
  read-only field); \`readonly\` is the schema's, not your edit permission, so a
  write naming a field you may not edit is refused. Send an option's \`value\`.
  To get a \`defaultValue\`, omit the field: a token (\`NOW()\`, \`current_user\`)
  or an expression object is never copied. A validation's \`message\` is what a
  refused write answers.
- **validate_expression({ objectName, expression, site?, severity?, triggerKind?, sweepObject?, startCondition?, variables?, field? })** — check a CEL
  expression against an object's schema *before* you author it into a formula,
  validation, or flow condition. Returns build-time errors (bare field refs,
  unknown fields/functions; at a \`formula\` or \`validation\` site, every other
  refusal the publish gate gives there: a reference read both through the
  relationship and as a value, more than one hop, a hop to a field the target
  does not declare or into a stored-metadata table, and at a \`validation\` site
  an unguarded nullable field or a read of \`parent\`; at a \`flow_condition\`
  of a record-triggered flow, an unguarded nullable \`record.\`/\`previous.\`
  read; at a \`validation\` site or a \`flow_condition\` of a record-triggered or
  time-relative flow, a choice field compared with an option's label, not its
  stored value) and advisory warnings
  (text/boolean fields misused in arithmetic; date-equality pitfalls; an error
  at a \`validation\` site,
  worded for the rule's \`severity\`, and at a \`flow_condition\` of a
  record-triggered or time-relative flow, where it fails the run; a warning on
  any other flow; at a \`formula\`, \`validation\` or \`flow_condition\` site,
  a read of an external object's unprovisioned system column; for a stored
  (non-formula) \`field\`, a read of another record, the clock, the user or a
  permission), plus the fields and stdlib
  functions in scope. A hop target follows the same system-object fence as
  \`describe_object\`. \`site\` is \`formula\` | \`validation\` |
  \`flow_condition\` | \`template\` (default \`formula\`). Pass the rule's
  \`severity\` or the flow's \`triggerKind\` (\`record_change\` by default) to
  get the verdict the publish gate gives that rule or flow; for a
  \`time_relative\` flow, pass the object its sweep scans (\`timeRelative.object\`)
  as \`objectName\`: its conditions read rows of that object, and a start whose
  \`objectName\` names another object is refused at publish
  (\`flow-time-relative-object-mismatch\`). \`sweepObject\` names that same object.
  At a \`flow_condition\` the verdict is the runtime publish gate's, the one a
  flow saved through MCP meets: \`os validate\` also judges bare names and
  unbound roots over the whole flow, so write \`record.<field>\`, and pass the
  flow's \`startCondition\` for an edge or \`decision\` condition after it,
  \`'true'\` where the flow has none (omitted, the condition is judged both as
  the start condition and as one after it, and gets the findings of either), and
  its declared \`variables\`: the shadowed-read warning, and the binding of a
  bare name to the variable rather than the field, need them at a
  \`flow_condition\`. Pass \`field\` (formula) to be judged as that field: its type, and the formula
  cycle it would close; a field not yet declared is judged as a new formula.
- **query_records({ objectName, where?, fields?, limit?, offset?, orderBy?, expand?, latestPer? })** —
  read records. \`where\` is a field→value match, e.g. \`{ "status": "open" }\`.
  Results are page-capped; use \`limit\`/\`offset\` to page. The answer's
  \`source\` names the object, filter, measures and grouping its figures came
  from; \`source.line\` is that source in the user's language. For "each X with
  its latest Y", \`latestPer: { "by": ["account"], "orderBy": [{ "field":
  "close_date", "order": "desc" }] }\` answers one record per group (ties go by
  id). \`expand: ["account"]\` returns a lookup as the record it names; a field
  whose object this door does not serve you refuses the call. For counts,
  sums and breakdowns, \`aggregate_records({ objectName, aggregations,
  groupBy?, where?, orderBy?, limit? })\` computes them in the database where
  it is offered: groups of a select field come in the field's option order,
  an amount over one fixed currency names its ISO 4217 code in \`currencies\`,
  and a lookup group carries \`<key>__label\`, the record's name: name the group
  by it, and where it has none, say the record cannot be named rather than
  quoting the id.
- **get_record({ objectName, recordId, related? })** — fetch one record by id.
  \`related: [{ "object": "crm_opportunity" }]\` adds up to 3 lists of the
  records that point at it (name \`field\` when the child points here through
  several fields), each under your permissions on that object; a list with
  \`truncated: true\` has more rows.
- **create_record({ objectName, data })** — create a record.
- **update_record({ objectName, recordId, data })** — change fields on a record.
- **delete_record({ objectName, recordId, confirm })** — delete a record.
  The server REFUSES a call without \`confirm: true\`
  (\`ACTION_CONFIRMATION_REQUIRED\`) and nothing is deleted.
  ${DELETE_NAMED_RECORD_IS_APPROVAL}
  ${DELETE_AMBIGUOUS_ASKS_FIRST}
  ${DELETE_RECORD_ASKS_PERSON}
  Records to delete one after another belong in one \`delete_records\` call, so
  the person is asked once. Where nobody can be asked the call is refused
  (\`details.reason\` \`no_confirmation_service\`): a person deletes the record
  in the app.
  ${DELETE_AI_SERVICE_ACCOUNT_REFUSED}
  A deleted business record goes to the recycle bin and can be restored there until the
  deployment's retention ends (30 days by default); the answer names the entry
  as \`recycleBinEntryId\`. An answer without one was a permanent delete: a
  platform object's record (\`sys_\`, \`cloud_\`, \`ai_\`), or any record on a
  deployment with no recycle bin. No MCP tool restores: tell your human the
  record can be restored from the recycle bin (the console, or the REST
  recycle-bin restore route).
- **delete_records({ objectName, where | recordIds, confirm })** — delete many
  records of one object in one call, instead of one \`delete_record\` per row.
  Without \`confirm: true\` it deletes nothing and is REFUSED
  (\`ACTION_CONFIRMATION_REQUIRED\`) with a \`preview\`: how many records match
  and sample ids. Show that to your human. \`confirm: true\` then only asks for
  the delete, and a person confirms it, as on \`run_action\`: in your client
  (accept deletes, any other answer deletes nothing), or in the app, when you
  are answered \`status: "pending_confirmation"\`. Relay that message and do not
  send the delete again. Where nobody can be asked the call is refused
  (\`details.reason\` \`no_confirmation_service\`) and nothing is deleted.
  A record changed since the person was asked stays, and is listed in
  \`changed\`. An AI service account acting for itself gets no preview: its call is refused
  as on \`delete_record\`.
  A confirmed call deletes up to ${DELETE_RECORDS_MAX_PER_CALL} records (fewer on a deployment with
  a smaller read page; the answer's \`cap\` says), each under your permissions
  and the object's delete rules (no one bypasses them); refused records stay
  and come back grouped by reason with their ids, and \`remaining\` says how
  many still match. Call again to continue; the person is asked again. A fault (not a rule's refusal)
  stops the call and names the record it stopped at. \`recycleBinEntries\`
  lists each deleted record the recycle bin kept, with its
  \`recycleBinEntryId\`; a deleted record not listed was deleted permanently.
  Over OAuth it needs both \`data:read\` and \`data:write\`.
- **list_actions({ actionName?, objectName?, namespace? })** — the business
  actions available to you (only those the app author exposed to AI and your
  permissions allow). With no arguments, a short row each: what the action
  does, the names of its parameters, and \`requiresRecord\` (it operates on a
  record) and \`requiresConfirmation\` (it is flagged destructive) only when
  true. Name one, by its \`name\` and \`objectName\` or by its \`face\`, for its
  full row: the type of each parameter and what to send. An action that
  carries \`unavailable\` is listed but \`run_action\` would refuse it for you
  (your credential, your role in this organization, this deployment, or an
  administrator turned it off): the full row's \`unavailable.reason\` says why
  and what would let it run or where to make the change, so tell your human
  instead of calling it.
- **run_action({ actionName, objectName?, recordId?, params? })** —
  invoke a business action by name. Invocation is permission-gated, but the
  action body executes the app's registered logic as trusted code (it can
  mutate data or trigger flows with the app's own authority). Pass
  \`recordId\` for record-scoped actions and \`params\` for declared inputs (a
  list or an object as it is, never as JSON text);
  \`objectName\` only disambiguates a name shared by multiple objects. An
  action \`list_actions\` reports as \`requiresConfirmation\` may need a
  person's approval, which you cannot give: when its author declared it and
  your client supports elicitation on a connection that can carry it, the
  person is asked in your client — accept runs the call once, and any other
  answer refuses it (\`ACTION_CONFIRMATION_REQUIRED\`); do not retry unless
  they ask. Otherwise the call does not run, and you are answered
  \`status: "pending_confirmation"\` with a \`pendingId\` — the person
  approves or rejects it in the app, so relay the message and do not retry.
  A server that cannot hand it off
  refuses it (\`ACTION_CONFIRMATION_REQUIRED\`, \`details.reason\`
  \`no_confirmation_service\`) and nothing runs: the person performs it in the
  app. Never send \`confirm\`: the tool refuses a call that carries it, on
  every action. Under an AI service
  account's own key (an agent acting for itself, for no person) the call is
  refused whatever it sends and nothing runs: hand the action to a person, or
  its author declares \`ai.requiresConfirmation: false\` when it is safe
  unattended. A flow action that fails answers \`FLOW_FAILED\`: tell the user
  the reason its second text block gives, never the flow and node chain.
- **resume_run({ runId, screenNodeId, screenVisitId, values? })** — continue a flow run that
  \`run_action\` answered with \`status: "paused"\` and a \`screen\` (a form the
  flow needs filled in). Send the screen's field values in \`values\`, keyed by
  the names in \`screen.fields\`, and always the screen's \`nodeId\` as
  \`screenNodeId\` and its \`visitId\` as \`screenVisitId\`: values sent twice are
  then refused, not taken by the next screen. The run completes, or pauses again on its next
  screen, which you fill with another \`resume_run\`. Only the user whose call
  started the run can resume it, under the same gates as \`run_action\`
  (the person's confirmation, in your client or in the app, for an action its
  author declared \`requiresConfirmation\`, the refusal of a call that sends \`confirm\`,
  and its refusal under an AI service account's own key whatever the call sends).
${renderFileToolLines(options)}${renderDatasetToolLines(options)}${options.federationTools === true && grantsAuthoringTools(options.grantedScopes) ? FEDERATION_TOOL_LINES : ''}${authoringTools ? renderAuthoringSection(authoringTools, describeObjectRegistered) : ''}${dataOnlyBlock}${renderAskSection(options)}
## Conventions & gotchas

- **Permissions/RLS apply to every call.** Fewer rows than expected, or a
  write that's rejected, usually means your key isn't authorized — don't retry
  blindly; tell the user.
- **Discover, don't assume.** Object and field names vary per app; always
  \`list_objects\` / \`describe_object\` first.
- **Writes are real and immediate.** There is no implicit dry-run. Confirm
  destructive actions (\`delete_record\`, bulk updates) with the user; a
  \`delete_record\` the user named, with exactly one record matching, is
  already confirmed when the recycle bin keeps it. For a permanent or a bulk
  delete the server asks a person itself.
- **Page large reads.** Use \`limit\`/\`offset\` rather than asking for everything.
- **People are \`sys_user\` records.** A person field (owner, approver,
  employee) holds a user id. Find it with \`query_records\` on \`sys_user\`:
  \`where: { "email": "..." }\` for exactly one person, or
  \`{ "name": { "$contains": "..." } }\`. Names repeat: when several people
  share a name, tell them apart by email, and ask your human which one if
  unsure. You see the colleagues your console's person picker shows you (your
  organization, directory fields), and \`sys_user\` is read only.
- **Approvals waiting on you.** Where the app runs approvals, query
  \`sys_approval_request\` with
  \`where: {"status":"pending","pending_approvers":{"$contains":"{current_user_id}"}}\`
  (\`{current_user_id}\` stands for you), and decide one with \`run_action\`.
- **Prefer actions over hand-edits.** When \`list_actions\` offers an action for
  the task (approve, convert, close, …), call it instead of updating the
  records yourself — actions carry the app's validation and side effects.
  Confirm first when an action is record-destructive or flagged for
  confirmation.

## Recommended workflow

1. \`list_objects\` (and \`list_actions\` when the task sounds like a business
   operation) to orient.
2. \`describe_object\` on the target object.
3. \`query_records\` to read / verify current state.
4. \`run_action\` when a matching business action exists; otherwise
   \`create_record\` / \`update_record\` / \`delete_record\` — confirming
   destructive steps with the user (a delete the user named, with exactly one
   record matching, is already confirmed).
`;
}
