// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { McpServer, ResourceTemplate, type RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Logger, IMetadataService, AIToolDefinition, ToolCallPart } from '@objectstack/spec/contracts';
import type { Agent } from '@objectstack/spec/ai';
import { PLATFORM_PROVIDED_TOOL_NAMES } from '@objectstack/spec/system';
import { MCP_TOOL_DOOR } from './types.js';
import type {
  McpAuthoringInjection,
  McpAuthoringToolContext,
  McpTokenPrincipal,
  McpToolCallPrincipal,
  McpToolInterceptor,
  ToolRegistry,
  ToolExecutionResult,
} from './types.js';
import {
  EMPTY_TOOL_CALL_PRINCIPAL,
  routeToolCallsThrough,
  toolCallPrincipalOf,
  toolExecutionContextOf,
  type McpCallerExecutionContext,
} from './tool-call-interceptor.js';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { wireBridgeTools, datasetToolsServed, packageDocToolsServed, currentUserToolServed, grantsAuthoringTools, VISIBLE_ONLY_SENTENCE, thrownRefusalEnvelope, dataDoorAnswerOf, dataDoorRefusalEnvelope, PACKAGE_DOC_QUESTION_SCOPE } from './mcp-http-tools.js';
import { FLOW_RUNTIME_STATE_KEY, isServerFault, logServerFault } from '@objectstack/types';
import type {
  McpDataBridge,
  McpActionBridge,
  RegisterObjectToolsOptions,
  RegisterActionToolsOptions,
} from './mcp-http-tools.js';
import {
  METADATA_UNAVAILABLE_CODE,
  metadataPartialListingSentence,
} from './metadata-completeness.js';
import { createRequire } from 'node:module';
import { DEFAULT_SERVER_VERSION, PACKAGE_VERSION } from './package-version.js';
import { createPlatformMcpServer } from './request-params.js';
import { protocolStdout } from './protocol-stdout.js';
import { renderSkillMarkdown, type RenderSkillOptions } from './skill-md.js';
import {
  duplicateSkillFaceMessage,
  listSkillPrompts,
  lookupSkillPrompt,
  registerSkillPrompts,
  skillPromptFaces,
  skillPromptListEntry,
  skillPromptRecordArgument,
  skillPromptRefusalError,
  skillPromptResult,
  skillPromptWithdrawn,
  SKILL_PROMPT_RECORD_ARGUMENT,
  type McpSkillBridge,
  type SkillPrompt,
} from './skill-prompts.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { describePackageScopedHolder } from '@objectstack/core';
import { deriveAiFaceName, GET_RECORD_CONTEXT_TOOL_NAME } from '@objectstack/spec/ai';
import { z } from 'zod';
// [#28715] The engine's own reading of "this field declares options" (its
// `label()` map is built from it), never a second spelling here.
import { declaresOptions } from '@objectstack/formula';
import { RUNTIME_OWNED_FIELD_TYPES, SEARCH_COMPANION_FIELD, isVirtualSearchField } from '@objectstack/spec/data';

/**
 * Configuration for the MCP Server Runtime.
 */
export interface MCPServerRuntimeConfig {
  /** Human-readable server name. */
  name?: string;
  /** Server version (semver). Defaults to the `@objectstack/mcp` package version. */
  version?: string;
  /** Optional instructions describing how to use the server. */
  instructions?: string;
  /** Transport mode: 'stdio' (default) or 'http'. */
  transport?: 'stdio' | 'http';
  /** Logger instance. */
  logger?: Logger;
}

/**
 * Minimal shape of an object definition returned by IMetadataService.
 */
interface ObjectDef {
  name: string;
  label?: string;
  fields?: Record<string, { name?: string; type?: string; label?: string; required?: boolean }>;
  enable?: Record<string, boolean>;
}

/** An object definition as served to the caller: the keys {@link describeServedObject} reads. */
export interface ServedObjectDef {
  name: string;
  label?: string;
  description?: string;
  fields?: Record<string, ServedFieldDef>;
  validations?: unknown[];
  enable?: Record<string, unknown>;
  /** The whole-record hand lock (`ObjectSchema.uiReadonlyWhen`), CEL text or its envelope. */
  uiReadonlyWhen?: unknown;
}

/** One field of a served object definition: the keys {@link describeServedObject} reads. */
interface ServedFieldDef {
  type?: string;
  label?: string;
  description?: string;
  required?: boolean;
  readonly?: boolean;
  system?: boolean;
  options?: unknown[];
  defaultValue?: unknown;
  expression?: unknown;
}

/**
 * [#32435] `describe_object`'s answer: what an agent needs to WRITE a record,
 * read off the object as the caller is served it — so a field, an option or a
 * rule the caller's view withholds (ADR-0106 D1: the served view drops a rule
 * that names a denied field anywhere, its message included) is not described.
 *
 * Per field: `required`, `readonly` and `system` (an auto-injected column such
 * as `created_at` is `readonly` and `system`; [#32530] `readonly` is also true
 * where a write never sets the value, {@link writeNeverSetsField}), the allowed
 * `options` as value + label for a field that declares them (a picklist-bound
 * field carries its list's resolved options on the served object,
 * {@link declaresOptions}), and the `defaultValue` an INSERT applies.
 * [#34721] The object's and each field's authored `description`, where one is
 * authored ({@link authoredDescription}): the text a client reads to pick an
 * object and its fields, read off the same served object, so a field the
 * caller cannot read takes its description with it. Per active validation rule: its name,
 * kind, message, severity, the write events it runs on, and the fields it names
 * — ⛔ never its condition, pattern or transition table: the rule's message is
 * what a refused write answers with, and its expression is server policy.
 *
 * ⛔ Never the hidden search companion (`SEARCH_COMPANION_FIELD`), which the
 * registry serves beside the display field where pinyin search is on: no
 * caller may read, write or name it (a record never echoes it, a
 * `$searchFields` override naming it is refused, `validate_expression`
 * answers `unknown-field`), so the door that offers an agent a field to use
 * does not list it. The HTTP twin skips it by the same constant.
 *
 * One projection for this package's two readers of it: the stdio bridge's
 * `describeObject` (`stdio-data-bridge.ts`) and the `objectstack://objects/{name}`
 * resource ({@link buildObjectSchemaResource}), each handing it the object as
 * the caller is served it, so the two answer alike (#25245), and the
 * declaration that object was projected from ({@link readObjectWithDeclaration}):
 * `readonly` is judged on the declared field, {@link writeNeverSetsField}, and
 * nothing else is read from it. The HTTP bridge's
 * twin is `describeServedObject` in `packages/runtime/src/domains/mcp.ts`
 * (`@objectstack/runtime` does not depend on this package): the transports
 * answer one shape, and the `describe_object` description (`mcp-http-tools.ts`)
 * states it.
 */
export function describeServedObject(def: ServedObjectDef, declared: ServedObjectDef = def): Record<string, unknown> {
  return {
    name: def.name,
    label: def.label ?? def.name,
    ...authoredDescription(def),
    fields: Object.entries(def.fields ?? {}).filter(([key]) => key !== SEARCH_COMPANION_FIELD).map(([key, f]) => ({
      name: key,
      type: f?.type,
      label: f?.label ?? key,
      ...authoredDescription(f),
      required: f?.required ?? false,
      // Judged on the DECLARED field, never the served one: the caller's mask
      // deletes a readable field's `expression` when it names a field they
      // cannot read, and the engine still computes the field. Only the boolean
      // is read there; the served definition, without that expression, is
      // what the answer is built from.
      readonly: writeNeverSetsField(declared.fields?.[key]),
      ...describedHandLock(f),
      system: f?.system === true,
      ...(declaresOptions(f) ? { options: describedOptions(f.options as unknown[]) } : {}),
      ...(f?.defaultValue !== undefined ? { defaultValue: f.defaultValue } : {}),
    })),
    validations: describedRules(def.validations),
    enableFeatures: def.enable ?? {},
    // The whole-record hand lock, off the served object (the object level of
    // the two-tier field-lock model): its predicate text, where authored.
    ...describedHandLockPredicate(def),
  };
}

/**
 * The HAND lock as `describe_object` serves it (ruling record 7180466652, the
 * two-tier field-lock model): `uiReadonly: true` and the `uiReadonlyWhen`
 * predicate text, each its own key and only where the field authors it, so a
 * definition that authors neither keeps the shape it always had. ⛔ Never
 * folded into `readonly`: that key tells an agent to leave the field out of a
 * write, and a hand-locked field is exactly the one an agent's write (an API,
 * import or action write) still sets, judged by the object's validations — a
 * person at the console cannot edit it. Read off the served field.
 *
 * The twin is `describedHandLock` in `packages/runtime/src/domains/mcp.ts`.
 */
function describedHandLock(f: unknown): { uiReadonly?: true; uiReadonlyWhen?: string } {
  const field = (f ?? {}) as { uiReadonly?: unknown };
  return {
    ...(field.uiReadonly === true ? { uiReadonly: true as const } : {}),
    ...describedHandLockPredicate(f),
  };
}

/**
 * A `uiReadonlyWhen` predicate's text as `describe_object` serves it, on a
 * field or on the object: `{ uiReadonlyWhen }` where the definition, as the
 * caller is served it, authors a non-blank one, and nothing otherwise. On the
 * object it is the whole-record hand lock — the default of every field that
 * declares no hand lock of its own, which `describe_object` leaves for the
 * reader to apply: a field's own `uiReadonlyWhen`, or `uiReadonly: true`, where
 * listed, wins (`uiReadonly` is listed only when true, so a stored `false` —
 * which follows the object lock — is never mistaken for an opt-out). Like the field key it
 * locks a person, at the console and through the in-app assistant acting for
 * one; an agent's write through this server, like a REST, import, action or
 * flow write, still sets every field, judged by the validations.
 *
 * The twin is `describedHandLockPredicate` in `packages/runtime/src/domains/mcp.ts`.
 */
function describedHandLockPredicate(def: unknown): { uiReadonlyWhen?: string } {
  const raw = (def as { uiReadonlyWhen?: unknown } | null | undefined)?.uiReadonlyWhen as
    | string
    | { source?: unknown }
    | undefined;
  const source = typeof raw === 'string' ? raw : typeof raw?.source === 'string' ? raw.source : undefined;
  return source !== undefined && source.trim() !== '' ? { uiReadonlyWhen: source } : {};
}

/**
 * [#34721] An object's or a field's `description` as `list_objects` and
 * `describe_object` serve it: `{ description }` when the definition, as the
 * caller is served it, carries a non-blank string there, and nothing
 * otherwise, so an answer for a definition that authors none keeps the shape
 * it always had. The existing key only: the spec declares it on the object
 * and on the field (`ObjectSchema`, `FieldSchema`), and the ADR-0106
 * projection keeps it as prose on everything the caller may read, which is
 * what the `/meta` object door serves the same caller.
 *
 * The HTTP twin is `authoredDescription` in `packages/runtime/src/domains/mcp.ts`.
 */
export function authoredDescription(def: { description?: unknown } | undefined): { description?: string } {
  const text = def?.description;
  return typeof text === 'string' && text.trim() !== '' ? { description: text } : {};
}

/**
 * [#32530] `readonly` as {@link describeServedObject} serves it: a caller's
 * write can never set this field's value. True for the declared flag, and for
 * a value the engine owns whatever the payload says:
 *
 * - a runtime-owned type (`RUNTIME_OWNED_FIELD_TYPES`, today `autonumber`):
 *   the write path strips a caller's value even with no `readonly` flag, and a
 *   hand-authored literal carries none (the field builder injects it);
 * - a `formula`, virtual — computed on read, no column (`isVirtualSearchField`,
 *   the spec's one statement of that set): the write path strips it;
 * - a stored field declaring an `expression`: the engine computes it from the
 *   row the write stores, so a client-sent value never stands (the spec's
 *   `expression` contract).
 *
 * ⛔ Not the caller's field edit permission: a field the caller may read but
 * not edit is served the schema's answer, and the write naming it is refused
 * at the field-level write gate. The served object carries the read projection
 * only, and the `describe_object` description says so.
 *
 * Asked of the DECLARED field ({@link describeServedObject}'s `declared`),
 * as the HTTP twin asks it: the caller's mask deletes an `expression` that
 * names a field the caller cannot read, while the engine still computes the
 * column from it, so the served field alone would answer `readonly: false`.
 *
 * The twin is `writeNeverSetsField` in `packages/runtime/src/domains/mcp.ts`.
 */
function writeNeverSetsField(f: ServedFieldDef | undefined): boolean {
  if (!f) return false;
  if (f.readonly === true) return true;
  if (typeof f.type === 'string' && RUNTIME_OWNED_FIELD_TYPES.has(f.type)) return true;
  if (isVirtualSearchField(f)) return true;
  // Truthy, the engine's own test for a stored expression it plans.
  return Boolean(f.expression);
}

/** A field's options as value + label: the stored value a write sends, and what a person reads. */
function describedOptions(options: unknown[]): Array<{ value: unknown; label: unknown }> {
  return options
    .filter((o): o is { value: unknown; label?: unknown } => !!o && typeof o === 'object' && 'value' in o)
    .map((o) => ({ value: o.value, label: o.label ?? o.value }));
}

/**
 * How deep a `conditional` rule's `then` / `otherwise` is described: the depth
 * the engine's own rule-message index walks (`MAX_VALIDATION_DEPTH`,
 * `@objectstack/objectql`'s `engine-validation-messages.ts`).
 */
const MAX_DESCRIBED_RULE_DEPTH = 10;

/** The object's ACTIVE validation rules, described without their expressions ({@link describeServedObject}). */
function describedRules(rules: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(rules)) return [];
  const out: Array<Record<string, unknown>> = [];
  for (const rule of rules) {
    const described = describedRule(rule, 0);
    if (described) out.push(described);
  }
  return out;
}

function describedRule(raw: unknown, depth: number): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object' || depth >= MAX_DESCRIBED_RULE_DEPTH) return undefined;
  const rule = raw as Record<string, unknown>;
  // An inactive rule never runs on a write, so it is not part of what a write needs.
  if (rule.active === false) return undefined;
  const fields: string[] = [];
  if (typeof rule.field === 'string') fields.push(rule.field);
  if (Array.isArray(rule.fields)) {
    for (const name of rule.fields) if (typeof name === 'string' && !fields.includes(name)) fields.push(name);
  }
  const described: Record<string, unknown> = {
    name: rule.name,
    type: rule.type,
    message: rule.message,
    // The spec's defaults (`ValidationRuleSchema`), stated so a reader need not know them.
    severity: rule.severity ?? 'error',
    events: Array.isArray(rule.events) ? rule.events : ['insert', 'update'],
    fields,
  };
  if (rule.type === 'conditional') {
    const then = describedRule(rule.then, depth + 1);
    const otherwise = describedRule(rule.otherwise, depth + 1);
    if (then) described.then = then;
    if (otherwise) described.otherwise = otherwise;
  }
  return described;
}

/**
 * PLATFORM tool names whose safety class is known from the platform's own
 * registration rather than from anything the definition carries — the
 * last-resort fallback inside {@link safetyAnnotations}, and deliberately NOT
 * a general classifier.
 *
 * Every name here is a tool the cloud AI runtime registers statically
 * (`PLATFORM_TOOLS_BY_PACKAGE` in `@objectstack/spec/system`) and hands to
 * this bridge through the AI service's `ToolRegistry` carrying no
 * `requiresConfirmation`. Two sibling pins hold both sets to that registry —
 * one per direction — so the lists cannot drift back into folklore: a name the
 * platform does not register is a name this bridge knows nothing about.
 *
 * WHY BOTH SETS ARE EXPORTED, AND FOR WHAT. The older pin (`no tool outside
 * PLATFORM_PROVIDED_TOOL_NAMES receives a hint it did not declare`) bridges
 * `[...PLATFORM_PROVIDED_TOOL_NAMES]` and asserts every annotated name is in
 * it. Its ITERATION SOURCE is the registry, so it can only ever see
 * local-has → registry-lacks. The reverse — a name WITHDRAWN from
 * `PLATFORM_TOOLS_BY_PACKAGE` while it stays in a set here — is not among the
 * tools that pin bridges at all: nothing drives it, nothing is annotated, and
 * the case stays green over exactly the drift it is named for.
 *
 * ⚠️ That silent direction is the dangerous one, and NOT because a tool the
 * platform no longer registers keeps a hint. These sets annotate BY NAME. Once
 * a name leaves the registry, a PLUGIN registering a tool of that name
 * inherits a `readOnlyHint` it never declared — a read-only promise the plugin
 * may not honour, handed to it by a stale literal in this file. So the second
 * pin iterates the thing that can drift, which is these two sets, and that
 * requires reaching them from outside this module. They are exported for that
 * and are deliberately NOT re-exported from `index.ts`: the package's
 * published surface is unchanged, and a new name-keyed set added here must be
 * exported too or the pin's coverage guard goes red.
 *
 * ⛔ Do not "repair" this by filtering the literals through
 * `PLATFORM_PROVIDED_TOOL_NAMES` at construction. That absorbs the drift
 * instead of reporting it — the withdrawn name would simply stop annotating,
 * nothing would go red, and the folklore would stay in this file forever. The
 * pin exists to make a withdrawn name LOUD, in CI, at the one moment somebody
 * can still delete it.
 *
 * ⛔ What the fallback must never do again is answer for tools it does NOT
 * contain. These two sets used to be the ONLY source of both hints, so the
 * `else` branch of the membership tests asserted
 * `readOnlyHint: false, destructiveHint: false` — "not read-only and not
 * destructive", the most permissive pair the annotation can express — for
 * every app-registered and every action-backed tool, and inverted the
 * protocol's own conservative default while doing it.
 *
 * `aggregate_records` left the read-only half because it was never a platform
 * tool name (`aggregate_data` is): it belongs to the object-CRUD bridge, which
 * registers it — annotated `readOnlyHint: true` — at its own registration site
 * in `mcp-http-tools.ts`, and never reaches this path.
 */
export const PLATFORM_READ_ONLY_TOOL_NAMES: ReadonlySet<string> = new Set([
  'list_objects',
  'describe_object',
  'query_records',
  'get_record',
  'aggregate_data',
]);

/**
 * The destructive half of the same platform-name fallback — see
 * {@link PLATFORM_READ_ONLY_TOOL_NAMES} for what it is and is not for, and for
 * why both halves are exported to a test rather than kept private.
 */
export const PLATFORM_DESTRUCTIVE_TOOL_NAMES: ReadonlySet<string> = new Set([
  'delete_field',
]);

/** The safety hints this bridge can source, as MCP spells them. */
interface ToolSafetyHints {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
}

/**
 * The `readOnlyHint` / `destructiveHint` an {@link AIToolDefinition} can
 * actually SOURCE — and nothing else.
 *
 * THE DEFECT. Both hints used to be membership tests against the two name sets
 * above, so a bridged tool outside those seven literals was served to every
 * MCP client as `readOnlyHint: false, destructiveHint: false`. That is not a
 * missing annotation, it is a positive claim of "not read-only, and not
 * destructive" — asserted over every tool an app registers under its own name
 * and every action-backed tool (`delete_opportunity`, `void_invoice`, …).
 * `destructiveHint` is what a host reads to decide whether to interrupt the
 * user before a call, so a destructive action-backed tool arrived flagged as
 * safe.
 *
 * THE DECLARED SOURCE is `AIToolDefinition.requiresConfirmation`
 * (`@objectstack/spec/contracts`), documented on the member itself as carried
 * by action-backed tools "from the action's confirmation policy
 * (`action.ai.requiresConfirmation`, or the destructive-action default)".
 *
 * ⛔ NOT the retired metadata key. `ToolSchema.requiresConfirmation` was
 * removed by ADR-0033 §2 and still hard-REJECTS with a prescription; nothing
 * here asks for it back and no metadata author can reach the member read
 * below. The two live on different objects at different layers: the retired
 * one was authorable `tool` metadata, this one is the runtime contract the AI
 * service registers, which the retirement never touched.
 *
 * ⛔ NOT a second definition of "destructive" either. The framework already
 * has one, maintainer-ruled (`actionLooksDestructive` in
 * `@objectstack/runtime`, #7828 Option A: `mode: 'delete'` / `variant:
 * 'danger'` are the closed declared signals and `confirmText` deliberately is
 * not), and `requiresConfirmation` is literally that function's output —
 * `summarizeAction` fills the field by calling it. So the reuse this bridge
 * owes the ruling is to READ the verdict it is handed, not to re-derive one:
 * an MCP bridge never sees an action, and `@objectstack/mcp` does not depend
 * on `@objectstack/runtime`. The same verdict already travels to MCP on the
 * other path, as `requiresConfirmation` on each `list_actions` entry.
 *
 * WHY A TOOL THAT DECLARES NOTHING GETS NO HINT AT ALL. Measured in the
 * pinned SDK (`@modelcontextprotocol/sdk` 1.30.0, `ToolAnnotationsSchema`):
 * `readOnlyHint` documents `Default: false` and `destructiveHint` documents
 * `Default: true`. Omitting a hint therefore hands the question to the
 * protocol's own conservative default — "may perform destructive updates" —
 * while claiming nothing this framework cannot source, and it is the same
 * treatment the annotation vocabulary has no other word for: MCP has no
 * spelling for "unknown" other than absence. Asserting `false` was the
 * inversion; asserting `true` here would be a property presented as the
 * tool's when it is really this bridge's ignorance.
 *
 * WHY `readOnlyHint` KEEPS A NAME FALLBACK AND NOTHING ELSE. There is no
 * declared source for it at all: `AIToolDefinition` has no member expressing
 * "this tool only reads". The asymmetry with `destructiveHint` is the MCP
 * defaults' own asymmetry — a missing `readOnlyHint` reads as "not read-only",
 * which is the conservative answer, so omission loses only information and
 * never safety. The platform's own readers are the one place that information
 * exists, so they keep it; every other tool is served no `readOnlyHint`
 * rather than a fabricated `false`.
 *
 * PRECEDENCE: what the definition declares outranks what the name suggests.
 */
function safetyAnnotations(tool: AIToolDefinition): ToolSafetyHints {
  if (tool.requiresConfirmation !== undefined) {
    // A tool whose invocation is gated on human confirmation is by
    // construction not a read (`readOnlyHint` is stated so the destructive
    // hint is unambiguously meaningful — MCP reads it only when read-only is
    // false). `false` is the action's declared "no confirmation needed", the
    // one thing that legitimately sources a non-destructive claim.
    return tool.requiresConfirmation
      ? { readOnlyHint: false, destructiveHint: true }
      : { destructiveHint: false };
  }

  if (PLATFORM_READ_ONLY_TOOL_NAMES.has(tool.name)) {
    // Read-only entails non-destructive; both come from the one fact.
    return { readOnlyHint: true, destructiveHint: false };
  }

  if (PLATFORM_DESTRUCTIVE_TOOL_NAMES.has(tool.name)) {
    return { readOnlyHint: false, destructiveHint: true };
  }

  return {};
}

/** The world-domain hint this bridge can source. */
interface ToolWorldHint {
  openWorldHint?: boolean;
}

/**
 * The `openWorldHint` this bridge can actually SOURCE — for the names the
 * PLATFORM registers, and for nobody else.
 *
 * THE DEFECT. This hint used to be a bare `openWorldHint: false` sitting in
 * the annotations literal below, asserted over EVERY bridged tool from
 * nothing at all — every tool an app registers under its own name included.
 * `AIToolDefinition` has no member expressing it, so that `false` was never a
 * property of the tool; it was a property of this file. An app can register a
 * tool that calls a weather API, an LLM, or any outbound service, and this
 * bridge told every MCP client its domain of interaction was closed. Same
 * class as the `readOnlyHint` / `destructiveHint` defect described above.
 *
 * THE SOURCE is {@link PLATFORM_PROVIDED_TOOL_NAMES}
 * (`@objectstack/spec/system`) — the canonical registry of the statically
 * named tools the cloud AI runtime registers (`PLATFORM_TOOLS_BY_PACKAGE`).
 * Every name in it acts on the ObjectStack environment itself, this stack's
 * records and its own metadata, which is a closed and well-defined domain in
 * exactly the sense the SDK gives the word. So `false` for those names is
 * known rather than assumed, and it is the information option 3 (drop the
 * hint outright) would have thrown away.
 *
 * WHY THE REGISTRY AND NOT THE TWO NAME SETS ABOVE. Same shape — a membership
 * test against platform-registered names — but a different question.
 * {@link PLATFORM_READ_ONLY_TOOL_NAMES} and
 * {@link PLATFORM_DESTRUCTIVE_TOOL_NAMES} answer "what SAFETY class does the
 * platform know for this name", and they are deliberately partial: they carry
 * only the platform names whose safety class this bridge knows. The question
 * here is OWNERSHIP, and the registry is what answers it. Keying the world
 * hint off the safety lists instead would drop `create_object`, `add_field`,
 * `list_metadata`, `describe_metadata` and twenty more — platform tools whose
 * world is just as closed — to the protocol default, reintroducing option 3's
 * accuracy loss under a narrower name. A sibling pin already holds the two
 * safety lists to this same registry as a SUBSET, so the hints read one
 * registry between them rather than three hand lists that can drift apart.
 *
 * ⚠️ WHY OMISSION IS NOT THE CONSERVATIVE DIRECTION HERE — AND WHY THE
 * ASYMMETRY WITH {@link safetyAnnotations} IS DELIBERATE, NOT AN OVERSIGHT
 * WAITING TO BE TIDIED. Structurally the two functions are one rule: assert
 * what the platform can source, omit what it cannot, because MCP has no
 * spelling for "unknown" other than absence. What DIFFERS is the price of
 * that absence, and the difference is the SDK's own. Measured in the pinned
 * `@modelcontextprotocol/sdk` 1.30.0 (`ToolAnnotationsSchema`, `dist/esm/types.js`):
 *
 * ```
 *   readOnlyHint     Default: false   ← omission reads "not read-only"
 *   destructiveHint  Default: true    ← omission reads "may be destructive"
 *   openWorldHint    Default: true    ← omission reads "OPEN world"
 * ```
 *
 * For the two safety hints, omission lands on the cautious answer and costs
 * only information — which is why commit 3ec8646f1 could move them to omit-when-unsourced
 * and call it conservative. For this one, omission lands on the LESS cautious
 * reading: a tool that sources nothing is understood by every conforming host
 * to reach an open world. That trade is accepted on purpose. For an
 * app-registered tool this bridge genuinely has no source, and falling to the
 * protocol's documented default is honest where asserting `false` was a lie.
 * ⛔ So do not "repair" the asymmetry by re-asserting `false` for everyone:
 * that IS the defect. The identical STRUCTURE of the two functions is what
 * keeps the one rule legible; identical consequences were never the point.
 *
 * ⛔ NOT the dynamic tool families. `PLATFORM_TOOL_FAMILY_PREFIXES`
 * (`action_<name>`) names tools the runtime materialises from an app's OWN
 * declarative actions: the platform registers the wrapper, the app defines the
 * behaviour, outbound calls included. `mcp-http-tools.ts` asserts
 * `openWorldHint: true` for `run_action` on exactly that reasoning. Widening
 * this membership test to the prefixes would re-import the defect under a new
 * name.
 *
 * ⛔ NOT `{ openWorldHint: undefined }`. The no-source answer is an absent
 * KEY, which is why this returns `{}`: an undefined-valued property is dropped
 * by JSON serialization but survives a spread, so "omitted" has to be true of
 * the object as well as of the wire.
 *
 * THE FOLLOW-UP THIS IS NOT. Making the hint a property of the TOOL — a
 * declared member on `AIToolDefinition`, with an action-backed tool inheriting
 * `run_action`'s `openWorldHint: true` — is the shape that would make it true
 * rather than merely defensible. That is a public contract extension in
 * `packages/spec/**` and was ruled a follow-up; this is the zero-contract-change
 * half, which stops the unsourced assertion now.
 */
function worldAnnotation(tool: AIToolDefinition): ToolWorldHint {
  return PLATFORM_PROVIDED_TOOL_NAMES.has(tool.name) ? { openWorldHint: false } : {};
}

// ── AIToolDefinition.parameters → MCP inputSchema ────────────────────────────

/**
 * Convert an {@link AIToolDefinition}'s JSON Schema `parameters` into the Zod
 * schema `McpServer.registerTool` requires for `inputSchema`.
 *
 * ⚠️ The conversion is not a stylistic choice, it is the only door. Measured
 * against `@modelcontextprotocol/sdk` 1.30.0: `registerTool`'s `inputSchema`
 * is typed `ZodRawShapeCompat | AnySchema`, and a raw JSON Schema object
 * reaches the SDK's `getZodSchemaObject()`, which throws `inputSchema must be
 * a Zod schema or raw shape, received an unrecognized object`. `zod@4`'s own
 * `fromJSONSchema` opens that door with no new dependency (this package
 * already depends on `zod`), and the SDK converts the result straight back to
 * JSON Schema for `tools/list` — so what a client receives is the shape the
 * definition declared.
 *
 * Skipping `inputSchema` is NOT the cheaper half of the same behaviour. The
 * SDK synthesises `{ type: 'object', properties: {} }` for a tool registered
 * without one — a positive claim that the tool takes no arguments — and
 * `executeToolHandler()` then invokes the handler as `handler(extra)`, where
 * `RequestHandlerExtra` carries no `arguments` member at all. A schema-less
 * bridged tool therefore both mis-advertises itself AND executes with `{}`
 * whatever the client sent.
 *
 * A `parameters` that does not describe an object — absent, `{}`, or untyped,
 * all of which `fromJSONSchema` turns into `z.any()` — becomes a LOOSE EMPTY
 * OBJECT. MCP requires `Tool.inputSchema.type` to be `"object"`, and a loose
 * empty object is the honest report of "this definition declares no
 * arguments": it advertises exactly what the SDK would have synthesised, it
 * constrains nothing, and it keeps the arguments flowing to the handler.
 *
 * A `parameters` that cannot be converted at all is logged and gets the same
 * loose empty object. Deliberately not a throw: this runs inside
 * {@link MCPServerRuntime.bridgeTools}, so one unconvertible definition would
 * otherwise take the server's ENTIRE tool surface down.
 */
function toolInputSchema(tool: AIToolDefinition, logger?: Logger): z.ZodType<Record<string, unknown>> {
  const declaresNothing = () => z.looseObject({}) as unknown as z.ZodType<Record<string, unknown>>;

  let converted: unknown;
  try {
    converted = z.fromJSONSchema(tool.parameters as never);
  } catch (err) {
    logger?.warn(`[MCP] Tool "${tool.name}" has unconvertible JSON Schema parameters; bridged with no declared arguments`, {
      error: err instanceof Error ? err.message : String(err),
    });
    return declaresNothing();
  }

  if (converted instanceof z.ZodObject) {
    return converted as unknown as z.ZodType<Record<string, unknown>>;
  }

  logger?.debug(`[MCP] Tool "${tool.name}" declares no object parameters; bridged with no declared arguments`);
  return declaresNothing();
}

// ── Metadata outage vs. metadata miss (#6055, ADR-0110 D3) ───────────────────

/**
 * [#6055] The classification this file gives "the read happened and found
 * nothing", as opposed to {@link METADATA_UNAVAILABLE_CODE} for "the read did
 * not happen". Both are the standard catalog's own codes for their status
 * (`HttpStatusErrorCodeMap[404]` / `[503]`, ADR-0112) — the same spelling the
 * `sys_metadata` half of this family already emits (#5532 / #5843 / #5705), not
 * a vocabulary invented for MCP.
 *
 * [#6504] Its 503 twin moved to `./metadata-completeness.js` when the
 * `list_objects` TOOL joined the `objectstack://objects` RESOURCE in withholding
 * the same claim: two surfaces answering one question must say it in one
 * vocabulary, and this file cannot export to `mcp-http-tools.ts` (it imports
 * from it).
 */
const METADATA_MISS_CODE = 'RESOURCE_NOT_FOUND';

/**
 * [#6055] The sentence for "a read that would have decided this did not
 * happen", modelled on `METADATA_STORE_UNAVAILABLE_MESSAGE` (#5532) —
 * *whether it exists is unknown*, plus the retry advice — with two deliberate
 * differences:
 *
 * 1. It names the **metadata service**, not "the metadata store". The verdict
 *    behind it is `getDiagnosed`'s `degraded`, whose meaning is "at least one
 *    LOADER threw and nothing answered this item" — a loader-set fact, not a
 *    single-store one. PR #6051 records that distinction explicitly (it is why
 *    `degraded` did not copy #5897's `storeUnavailable` spelling), so echoing
 *    "store" here would import the narrower claim.
 * 2. It states what the caller is NOT getting. This surface is fail-CLOSED
 *    both before and after this change — the defect was never that an outage
 *    widened access, only that it was **described** as an author's decision —
 *    and saying so keeps the next reader from "restoring" a body here.
 */
function metadataUnavailableSentence(subject: string, withheld: string): string {
  return (
    `The metadata service could not be read, so whether ${subject} exists is unknown. `
    + `No ${withheld} is being served for this call. `
    + 'Retry once the metadata service is reachable.'
  );
}

/**
 * [#6504] `metadataPartialListingSentence` — the plural counterpart of
 * {@link metadataUnavailableSentence}, and deliberately not the same sentence:
 * the singular one says nothing is being served, because on that surface
 * nothing is, while the plural one serves the best-effort set and withholds
 * only the completeness claim on top of it.
 *
 * It now lives in `./metadata-completeness.js` with the 503 code it travels
 * with — see the note on {@link METADATA_MISS_CODE}.
 */

/** What {@link diagnosedGet} and {@link diagnoseEmptyRead} report. */
interface DiagnosedRead {
  data: unknown;
  degraded: boolean;
  errors: string[];
}

/** What {@link diagnosedList} reports — {@link DiagnosedRead} for a plural read. */
interface DiagnosedListRead {
  items: unknown[];
  degraded: boolean;
  errors: string[];
}

/**
 * [#6504] List one metadata type, keeping the ADR-0110 D3 verdict instead of
 * flattening an outage into an array indistinguishable from a small
 * environment.
 *
 * `IMetadataService.listDiagnosed` is **optional** for the reason
 * `getDiagnosed` is (#5840): a service that predates it cannot report the
 * distinction, so it is read exactly as before and reports nothing degraded.
 * Same probe-and-fall-back shape as {@link diagnosedGet}, one read over.
 *
 * Unlike its singular twin this one is defensive about `items` as well as the
 * verdict — `list` may resolve nullish on an implementation that predates the
 * non-null guarantee, which is why the call site being replaced carried its own
 * `?? []`.
 */
async function diagnosedList(
  metadataService: IMetadataService,
  type: string,
): Promise<DiagnosedListRead> {
  if (typeof metadataService.listDiagnosed === 'function') {
    const diagnosed = await metadataService.listDiagnosed(type);
    return {
      items: Array.isArray(diagnosed?.items) ? diagnosed.items : [],
      degraded: diagnosed?.degraded === true,
      errors: Array.isArray(diagnosed?.errors) ? diagnosed.errors : [],
    };
  }
  return { items: (await metadataService.list(type)) ?? [], degraded: false, errors: [] };
}

/**
 * [#6504] The verdict for a listing that did NOT go through `list` — used by
 * the `objectstack://objects` resource, whose resolver is `listObjects()`.
 *
 * The plural instance of {@link diagnoseEmptyRead}'s decision, taken on the
 * same ground and for the same reason: `listObjects` is its own member of
 * `IMetadataService` and declares **no equivalence** to `list('object')`, so
 * presuming one at a consumer would be the private dialect Prime Directive #12
 * forbids. The resolver is therefore left untouched and only the *question*
 * "could this answer be trusted as complete?" is asked of the member declared
 * to answer it.
 *
 * Two differences from the singular probe, both deliberate:
 *
 * - It runs on **every** answer, not only an empty one. The defect this closes
 *   is a non-empty-but-short list rendered with a confident count, so "the
 *   answer looks fine" is exactly the case that needs asking.
 * - That costs a second read per call in principle and nothing in practice on
 *   the implementation that ships: `MetadataManager.listObjects()` is
 *   `list('object')`, and `list`/`listDiagnosed` share one cache entry and one
 *   single-flight slot, so the probe lands on the entry the resolver just
 *   filled. On a host where the two resolve different sets the verdict
 *   describes the loader set rather than that host's own listing — which
 *   withholds a completeness claim it might have been entitled to, and never
 *   manufactures one it is not. That is the same conservative direction
 *   {@link diagnoseEmptyRead} accepts.
 */
async function diagnoseListRead(
  metadataService: IMetadataService,
  type: string,
): Promise<{ degraded: boolean; errors: string[] }> {
  if (typeof metadataService.listDiagnosed !== 'function') {
    return { degraded: false, errors: [] };
  }
  const diagnosed = await metadataService.listDiagnosed(type);
  return {
    degraded: diagnosed?.degraded === true,
    errors: Array.isArray(diagnosed?.errors) ? diagnosed.errors : [],
  };
}

/**
 * [#8328] The protocol layer's overlay-aware merged read.
 *
 * `IMetadataService.list()` is the registry/loader listing and applies **no**
 * `sys_metadata` overlay merge — a runtime `PUT /api/v1/meta/<type>/<name>`
 * lands in that store and never reaches it. The merge lives one layer up, in
 * the protocol's `getMetaItems`, which reads the overlay rows and resolves them
 * per `(slot, package)` over the registry and MetadataService baselines.
 *
 * Structurally optional, and NOT the optionality `listDiagnosed` has: a host
 * that assembles this runtime without the metadata protocol has no merged read
 * to offer at all, so the seam is absent rather than degraded. `undefined` here
 * therefore means "this host cannot merge", never "merging was skipped".
 */
export interface McpMergedMetadataRead {
  /** The protocol's merged listing for one metadata type. */
  getMetaItems(request: { type: string }): Promise<unknown>;
  /**
   * [#31514] The protocol's by-name read, the one `GET /api/v1/meta/TYPE/NAME`
   * serves. `agent_prompt` resolves an agent through it where the host has it
   * ({@link buildAgentPromptResult}): the agents the platform registers live in
   * the registry this read consults, so the prompt finds them the way the REST
   * read does. [#41064] Finding is not serving: the prompt serves only the
   * platform's own enabled agents ({@link isServedAgentRecord}), and an agent
   * a package or an environment holds is refused with no instructions (answered
   * as an unknown name where a single holder has the name).
   */
  getMetaItem?(request: { type: string; name: string; packageId?: string }): Promise<unknown>;
}

/**
 * Coerce a `getMetaItems` answer into its items array.
 *
 * The protocol answers `{ type, items }`, but the shape is read defensively for
 * the reason `packages/rest` reads it defensively at every one of its own call
 * sites: this is a duck-typed seam across a package boundary, and a host may
 * hand back the bare array.
 *
 * [#25138] Exported within the package for the stdio data bridge's object
 * listing (`stdio-data-bridge.ts`), so the two merged reads on this transport
 * cannot disagree about which answers they accept. `index.ts` does not
 * publish it.
 */
export function metaItemsArray(answer: unknown): unknown[] {
  if (Array.isArray(answer)) return answer;
  const items = (answer as { items?: unknown } | null | undefined)?.items;
  return Array.isArray(items) ? items : [];
}

/**
 * [#8328] List one metadata type through the **merged** read when this host has
 * one, keeping #6504's completeness verdict on top of it.
 *
 * The defect this closes: the skill prompt surface read `list()` one layer
 * below where any overlay merging happens, so a runtime meta PUT returned 200
 * and the flip never reached MCP prompts, while `GET /api/v1/meta/skill` served
 * it from the merged read. Two surfaces, one skill name, two answers.
 *
 * The composition is the point, and it is the one this file already uses for
 * `objectstack://objects`: **items** come from the merged read, and the
 * **verdict** from {@link diagnoseListRead}, which asks `listDiagnosed` the
 * question `getMetaItems` cannot answer. `getMetaItems` swallows a
 * MetadataService read failure into its own `catch` and reports a merged list
 * either way, so taking its answer alone would have silently spent the
 * degraded/errors contract #6504 installed — a known-partial prompt surface
 * would go back to presenting as a complete one. Asking the metadata service
 * directly keeps that verdict addressed to the same set the items came from:
 * the merged list is the registry/overlay layers ON TOP of exactly the
 * MetadataService listing whose completeness is being judged, so a loader that
 * could not be read makes both short together.
 *
 * ⛔ No fallback to the un-merged `list()` when the merged read THROWS. That
 * would answer with registry rows in the shape of merged ones — the very defect
 * above, restored silently at the moment the overlay store is unreadable, which
 * is exactly when an overlay is most likely to be the thing being missed.
 * `getMetaItems` already answers registry-only for the one benign case (the
 * `sys_metadata` table not being provisioned yet); anything it raises past that
 * means overlay rows may exist and were not seen, and the caller's own handling
 * — a warn and no skill prompts — is the honest report.
 */
async function mergedDiagnosedList(
  metadataService: IMetadataService,
  mergedRead: McpMergedMetadataRead | undefined,
  type: string,
): Promise<DiagnosedListRead> {
  if (!mergedRead || typeof mergedRead.getMetaItems !== 'function') {
    return diagnosedList(metadataService, type);
  }
  const items = metaItemsArray(await mergedRead.getMetaItems({ type }));
  const verdict = await diagnoseListRead(metadataService, type);
  return { items, degraded: verdict.degraded, errors: verdict.errors };
}

/**
 * [#6055] Read one metadata item, keeping the ADR-0110 D3 verdict instead of
 * flattening an outage into the same `undefined` a never-declared name
 * produces.
 *
 * `IMetadataService.getDiagnosed` is **optional** (#5840): implementations that
 * predate it cannot report the distinction at all, so a service without it is
 * read exactly as before and reports nothing degraded — which is precisely what
 * it could express. Same probe, same fallback, as the two consumers PR #6051
 * landed (`metadata-protocol/src/protocol.ts`, `objectql/src/plugin.ts`).
 *
 * `getDiagnosed` is the diagnosed twin of `get` (registry-first, and
 * `metadata-manager-get-diagnosed.test.ts` pins that `get()` and
 * `getDiagnosed().data` agree on every case), so swapping it in for a `get`
 * call site changes what the caller LEARNS, never what it resolves.
 */
async function diagnosedGet(
  metadataService: IMetadataService,
  type: string,
  name: string,
): Promise<DiagnosedRead> {
  if (typeof metadataService.getDiagnosed === 'function') {
    const diagnosed = await metadataService.getDiagnosed(type, name);
    return {
      data: diagnosed?.data,
      degraded: diagnosed?.degraded === true,
      errors: Array.isArray(diagnosed?.errors) ? diagnosed.errors : [],
    };
  }
  return { data: await metadataService.get(type, name), degraded: false, errors: [] };
}

/**
 * [#6055] The verdict for a lookup that did NOT go through `get` — used by the
 * `object_schema` resource, whose resolver is `getObject(name)`.
 *
 * Deliberately a **verdict-only probe run after the empty answer**, rather than
 * swapping `getObject` out for `getDiagnosed('object', name)`. The ground is
 * the *contract*, not the runtime: `getObject` is its own member of
 * `IMetadataService`, and at the time of #6055 that member carried **no
 * documented equivalence** to `get('object', name)`. Presuming an undocumented
 * equivalence at a consumer is exactly the private dialect Prime Directive #12
 * forbids, so the resolver is left untouched and only the *question* "could
 * this answer be trusted as complete?" is asked of the contract member that is
 * declared to answer it.
 *
 * [commit 4f3d2322e] This TSDoc used to offer a second, factual ground — that the
 * equivalence "does not hold in general", `MetadataFacade.getObject` (objectql)
 * returning "a different shape from its own `get()`". That claim is **false**,
 * and it was asserted rather than measured. `SchemaRegistry.getItem`
 * special-cases `'object'`/`'objects'` straight back to `getObject`, so the
 * facade's `get('object', n)` resolves through the very same lookup, and the
 * `item?.content ?? item` unwrap that follows is a no-op — a merged
 * `ServiceObject` has no `content` key. Measured: the two members hand back the
 * **identical object reference** on a hit, and both answer `undefined` on a
 * miss. All three shipped implementations are pinned that way by
 * `packages/objectql/src/metadata-service-getobject-equivalence.test.ts`
 * (commit 7a5ef0008, PR #6839), and `IMetadataService.getObject` has documented the
 * equivalence since commit 8ad609c69 (#6505) — so the "no documented equivalence" half
 * above is a fact about #6055's repo, not today's.
 *
 * Correcting the record does not decide the design question, and this note
 * deliberately does not make that call: whether the resolver should become
 * `getDiagnosed('object', name)` and shed the extra miss-path read is a
 * separate judgement, to be made on its own merits by whoever takes it up.
 *
 * Consequences of that choice, both acceptable and both deliberate:
 * - one extra read on the MISS path only (never on a hit, never on success);
 * - on a host that implements `getDiagnosed` *and* a `getObject` resolving
 *   somewhere else, a degraded loader set makes this answer "unknown" for an
 *   object that is genuinely absent. That is the conservative direction — it
 *   withholds, it never admits — and no such host exists today
 *   (`MetadataManager` is the only `getDiagnosed` implementation on `main`).
 *   Since commit 8ad609c69 the contract also rules such a host out by declaration, so
 *   this reads as residual risk against a contract violation, not as a live
 *   divergence anyone can point at.
 */
async function diagnoseEmptyRead(
  metadataService: IMetadataService,
  type: string,
  name: string,
): Promise<{ degraded: boolean; errors: string[] }> {
  if (typeof metadataService.getDiagnosed !== 'function') {
    return { degraded: false, errors: [] };
  }
  const diagnosed = await metadataService.getDiagnosed(type, name);
  return {
    degraded: diagnosed?.degraded === true,
    errors: Array.isArray(diagnosed?.errors) ? diagnosed.errors : [],
  };
}

/**
 * What MCP's `prompts/get` answers with — the text-content subset of the SDK's
 * `GetPromptResult` this surface produces.
 *
 * The index signature is not decoration: the SDK's own result types are
 * `{ [x: string]: unknown; … }` (protocol passthrough plus `_meta`), and a
 * named interface without it is rejected by `registerPrompt`'s callback
 * signature. Narrower than `GetPromptResult` on the `content` union so the pin
 * tests can read `.text` without narrowing at every assertion.
 */
export interface AgentPromptResult {
  [key: string]: unknown;
  messages: Array<{ role: 'user' | 'assistant'; content: { type: 'text'; text: string } }>;
}

/**
 * [#31514] Read one agent by name through the protocol's by-name read, the read
 * `GET /api/v1/meta/agent/NAME` serves, where this host has one; the metadata
 * service otherwise, as before. Which of the two is {@link agentReadOf}'s
 * decision, the one the roster takes too. ONE reader per host, never both:
 * the defect this closes is that the two disagree (an agent a package ships
 * lives in the registry the protocol reads, and the metadata service holds no
 * copy of it), so a lookup that tried one and then the other would keep both
 * answers alive.
 *
 * The protocol answers `{ type, name, item }`, with `item` absent on a miss,
 * and throws `SERVICE_UNAVAILABLE` (503) when the metadata service behind it
 * could not be read and the whole chain resolved nothing: that is the #6055
 * outage, reported as {@link DiagnosedRead.degraded}. Any other throw travels
 * to the caller, as a throw of the metadata service's read always did.
 */
async function readAgentByName(
  metadataService: IMetadataService,
  protocol: McpMergedMetadataRead | undefined,
  name: string,
  /**
   * [ADR-0150 D5/D6] The package a face named: the protocol's exact
   * qualifier (`?package=`), that package's agent or nothing. Omitted, the
   * bare name resolves for a caller with no package (ADR-0150 D3).
   */
  packageId?: string,
): Promise<DiagnosedRead> {
  const read = agentReadOf(protocol);
  if (!read?.getMetaItem) {
    return diagnosedGet(metadataService, 'agent', name);
  }
  let envelope: unknown;
  try {
    envelope = await read.getMetaItem({ type: 'agent', name, ...(packageId ? { packageId } : {}) });
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === METADATA_UNAVAILABLE_CODE) {
      return { data: undefined, degraded: true, errors: [err instanceof Error ? err.message : String(err)] };
    }
    throw err;
  }
  return { data: (envelope as { item?: unknown } | null | undefined)?.item, degraded: false, errors: [] };
}

/**
 * [#31514] The ONE decision, per host, of which layer `agent_prompt` reads:
 * the protocol when the host's read carries both the merged listing and the
 * by-name read, the metadata service (`undefined` here) otherwise. The roster
 * ({@link readAgentRoster}) and the get ({@link readAgentByName}) both take
 * this answer, so they cannot split: a read with the listing but no by-name
 * read would otherwise advertise a package agent that the get, left on the
 * metadata service, answers "not found", the #28940 defect again.
 */
function agentReadOf(mergedRead: McpMergedMetadataRead | undefined): McpMergedMetadataRead | undefined {
  return mergedRead
    && typeof mergedRead.getMetaItems === 'function'
    && typeof mergedRead.getMetaItem === 'function'
    ? mergedRead
    : undefined;
}

/**
 * [#41064, ADR-0164 D1/D6] The platform's own registration mark, mirrored from
 * `@objectstack/metadata`'s `PLATFORM_PROVENANCE` (this package does not
 * depend on it). Only `MetadataManager.register(…, { origin: 'platform' })`
 * writes it; every other write strips it and the artifact door refuses an
 * item that carries it, so no customer can produce it.
 */
const PLATFORM_AGENT_PROVENANCE = 'platform';

/** The package-less sentinel a rehydrated store row carries in place of a package id. */
const OVERLAY_PACKAGE_SENTINEL = 'sys_metadata';

/**
 * [#41064] Whether `agent_prompt` serves this agent record: the maintainer's
 * ruling (option B on the card) serves the platform's own agents only.
 *
 * Platform means the platform's mark on the record and no package, the
 * reading of `@objectstack/metadata`'s `isPlatformOrigin` and of cloud's
 * `agentRecordOwner`. Every other record is a customer agent and is not
 * served: one an administrator builds in a package of their own, one that
 * arrives sealed in an installed package (it carries that package), and an
 * environment's own record. A platform agent declared `active: false` is
 * disabled and is not served either. The roster ({@link readAgentRoster})
 * and the get ({@link buildAgentPromptResult}) both ask this, so the
 * argument never teaches a name the get refuses.
 */
function isServedAgentRecord(raw: unknown): boolean {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const record = raw as { _provenance?: unknown; _packageId?: unknown; active?: unknown };
  if (record._provenance !== PLATFORM_AGENT_PROVENANCE) return false;
  const packageId = record._packageId;
  if (typeof packageId === 'string' && packageId !== '' && packageId !== OVERLAY_PACKAGE_SENTINEL) return false;
  return record.active !== false;
}

/** An `Error: …` answer on the prompt surface — this file's existing shape. */
function promptError(text: string): AgentPromptResult {
  return { messages: [{ role: 'user' as const, content: { type: 'text' as const, text } }] };
}

/**
 * [#6055] Resolve the `agent_prompt` answer for one call.
 *
 * Exported so the three states below can be pinned directly: the handler is
 * registered on a private `McpServer`, and driving it over a transport would
 * test the SDK rather than this decision.
 *
 * The three states, and why each answers what it does:
 *
 * - **present** — the agent's instructions plus any UI context. Unchanged.
 * - **genuinely absent** — `Error: Agent "X" not found`, byte-identical to
 *   before. A miss is a real fact about what the author declared and this
 *   surface was always right to state it.
 * - **degraded** — an honest {@link METADATA_UNAVAILABLE_CODE} sentence.
 *   Before #6055 this case produced the *not found* text: an availability
 *   failure reported to an MCP client as a declaration fact, the ADR-0110 D3
 *   shape. It never widened access (no instructions were served either way),
 *   so this is a diagnosis fix and MUST stay one — a body served here would be
 *   a security regression, not a nicety.
 *
 * Order matters and is the same narrowing PR #6051 applied to `getMetaItem`:
 * `degraded` only decides the answer once the read has resolved NOTHING, i.e.
 * only when the answer would otherwise have been the unfounded "not found".
 * A read that answered a body is served as it always was.
 *
 * [#31514] The agent is read through `protocol`, the read
 * `GET /api/v1/meta/agent/NAME` serves, where the host has both its reads
 * ({@link agentReadOf}, {@link readAgentByName}); the three states above are
 * unchanged.
 */
export async function buildAgentPromptResult(
  metadataService: IMetadataService,
  args: { agentName?: unknown; objectName?: unknown; recordId?: unknown; viewName?: unknown },
  logger?: Logger,
  protocol?: McpMergedMetadataRead,
  /**
   * [ADR-0150 D6] The agents the roster read, each with its face. An
   * `agentName` that is a face reads that one agent, by its package; a face
   * two agents derive is refused, naming both. Any other `agentName` is a bare
   * name, read for a caller with no package as before (ADR-0150 D3: the
   * environment's own agent, else the one package holder, else the read's
   * refusal naming each).
   */
  agents?: readonly AgentFace[],
): Promise<AgentPromptResult> {
  const agentName = String(args.agentName ?? '');
  if (!agentName) {
    return promptError('Error: agentName argument is required');
  }

  const faced = (agents ?? []).filter((agent) => agent.face === agentName);
  if (faced.length > 1) throw duplicateAgentFaceError(agentName, faced);
  const target = faced[0];
  const read = await readAgentByName(metadataService, protocol, target?.name ?? agentName, target?.packageId);

  if (read.data === undefined || read.data === null) {
    if (read.degraded) {
      logger?.warn(
        '[MCP] agent prompt refused — the metadata service could not be read, so whether this agent '
          + 'exists is unknown. The caller was told SERVICE_UNAVAILABLE and no instructions were served '
          + '(unchanged: nothing is served on a miss either). '
          + 'Fix: check the loaders behind the metadata service (datasource connection, credentials, table).',
        { agentName, errors: read.errors },
      );
      return promptError(
        `Error: ${METADATA_UNAVAILABLE_CODE} — `
          + metadataUnavailableSentence(`agent "${agentName}"`, 'agent instruction'),
      );
    }
    return promptError(`Error: Agent "${agentName}" not found`);
  }

  // [#41064] The platform's own enabled agents only ({@link isServedAgentRecord}):
  // a customer agent, sealed or not, and a disabled one are refused here, at
  // the by-name read, and no instructions are served. The refusal is the
  // unknown-name answer above, word for word, where a single holder has the
  // name: the sibling skill door's rule (`prompts/get` answers a withheld skill
  // as it answers an unknown name).
  if (!isServedAgentRecord(read.data)) {
    return promptError(`Error: Agent "${agentName}" not found`);
  }

  const agent = read.data as Agent;

  // Build system prompt from agent instructions + context
  const parts: string[] = [];
  parts.push(agent.instructions ?? '');

  const contextHints: string[] = [];
  if (args.objectName) contextHints.push(`Current object: ${args.objectName}`);
  if (args.recordId) contextHints.push(`Selected record ID: ${args.recordId}`);
  if (args.viewName) contextHints.push(`Current view: ${args.viewName}`);
  if (contextHints.length > 0) {
    parts.push('\n--- Current Context ---\n' + contextHints.join('\n'));
  }

  return {
    messages: [{
      role: 'assistant' as const,
      content: { type: 'text' as const, text: parts.join('\n') },
    }],
  };
}

/**
 * [#28940] What the agent roster read at bridge time lets `agent_prompt` claim.
 *
 * - `agents` — the read named at least one agent the prompt serves
 *   ([#41064] the platform's own enabled agents): the prompt is advertised and
 *   its `agentName` argument names those agents.
 * - `none` — the read answered completely and named no agent the prompt
 *   serves: nothing on this boot can answer it, so it is not advertised.
 * - `unknown` — the read was degraded or threw: whether an agent exists is not
 *   known, so the prompt is advertised as before (an outage is not absence,
 *   the #6055 discipline) and its argument names no agent.
 */
type AgentRoster =
  | { state: 'agents'; agents: AgentFace[] }
  | { state: 'none' }
  | { state: 'unknown'; errors: string[] };

/**
 * [ADR-0150 D6] One agent as the `agent_prompt` argument names it: its face
 * (`deriveAiFaceName` over its address), its name and its package. [#41064]
 * The prompt serves only the platform's own agents, which name no package, so
 * every face the roster carries is the bare name; the `NS-NAME` face a
 * package's agent would derive is never named, and a `prompts/get` naming one
 * is refused with no instructions (answered as an unknown name where a
 * single holder has the name).
 */
export interface AgentFace {
  face: string;
  name: string;
  packageId?: string;
}

/** How a refusal names one agent: its name and its holder. */
function describeAgentHolder(agent: AgentFace): string {
  return `agent "${agent.name}" of ${describePackageScopedHolder(
    agent.packageId ? { kind: 'package', packageId: agent.packageId } : { kind: 'environment' },
  )}`;
}

/** The sentence a duplicate agent face answers: every agent that derives it, and the author's fix. */
function duplicateAgentFaceMessage(face: string, agents: readonly AgentFace[]): string {
  return `The agent name "${face}" is derived for ${agents.length} agents: `
    + `${agents.map(describeAgentHolder).join('; ')}. An agent name names one agent, so none of them is `
    + 'served under it: rename one of the agents so their names differ.';
}

/**
 * [ADR-0150 D6, Q3] A duplicate face is refused at the get, naming every
 * agent: `-32602` with the ADR-0112 code and status of a name in conflict.
 */
function duplicateAgentFaceError(face: string, agents: readonly AgentFace[]): McpError {
  return new McpError(ErrorCode.InvalidParams, duplicateAgentFaceMessage(face, agents), {
    code: 'RESOURCE_CONFLICT',
    status: 409,
    candidates: agents.map((agent) => describeAgentHolder(agent)),
  });
}

/** [ADR-0150 D6] Agents grouped by face, in roster order. */
function groupByFace(agents: readonly AgentFace[]): Map<string, AgentFace[]> {
  const byFace = new Map<string, AgentFace[]>();
  for (const agent of agents) {
    const holders = byFace.get(agent.face);
    if (holders) holders.push(agent);
    else byFace.set(agent.face, [agent]);
  }
  return byFace;
}

type PromptDispatcher = (request: unknown, extra: unknown) => Promise<unknown>;

/**
 * [ADR-0150 D5] Route a `prompts/get` for a bare skill name ahead of the SDK's
 * handler on the long-lived server, which answers registered names only.
 *
 * A name in `registered` (a face, `agent_prompt`) goes to the SDK unchanged.
 * Any other name is looked up as the HTTP transport looks it up
 * ({@link lookupSkillPrompt}): the one skill a bare name means is served, a
 * bare name two packages hold is refused naming each face, and anything else
 * goes to the SDK, which answers it not found as before.
 *
 * The SDK keeps its handlers in the protocol's `_requestHandlers` map, the
 * seam `createPlatformMcpServer` (request-params.ts) already wraps; there is
 * no public hook. The handler exists once a prompt is registered, which the
 * caller has done.
 */
function routeBareSkillPromptNames(
  server: McpServer,
  registered: ReadonlySet<string>,
  listSkills: () => Promise<SkillPrompt[]>,
): void {
  const handlers = (server.server as unknown as { _requestHandlers?: unknown })._requestHandlers;
  if (!(handlers instanceof Map)) {
    throw new Error(
      'routeBareSkillPromptNames: the MCP SDK no longer keeps its request handlers where this server reads '
        + 'them, so a bare skill name could not be routed to its prompt. Re-read the SDK Protocol request path '
        + 'and move this seam.',
    );
  }
  const map = handlers as Map<string, PromptDispatcher>;
  const sdkGet = map.get('prompts/get');
  if (!sdkGet) return;
  map.set('prompts/get', async (request, extra) => {
    const params = (request as { params?: { name?: unknown; arguments?: Record<string, unknown> } } | null | undefined)?.params;
    const wanted = params?.name;
    if (typeof wanted === 'string' && !registered.has(wanted)) {
      const lookup = lookupSkillPrompt(await listSkills(), wanted);
      if (lookup.status === 'refused') throw skillPromptRefusalError(lookup);
      // [ADR-0160 D8] The record argument, as on the face's own get.
      if (lookup.status === 'found') return skillPromptResult(lookup.prompt, params?.arguments);
    }
    return sdkGet(request, extra);
  });
}

/**
 * [#28940] Read which agents this boot holds, for the `agent_prompt`
 * advertisement.
 *
 * The roster is read from the same layer {@link buildAgentPromptResult}
 * resolves a name from, so the names the argument teaches are names a
 * `prompts/get` can answer. [#31514] That layer is the protocol where the host
 * has both its reads ({@link agentReadOf}, the decision the get takes too):
 * its merged listing, `GET /api/v1/meta/agent`'s read
 * ({@link mergedDiagnosedList}), which holds the agents a package ships. The
 * metadata service holds no copy of those, so a roster read from it alone told
 * a boot whose only agent a package ships that it held none, and the prompt
 * was not advertised. The completeness verdict is still the metadata
 * service's, as for the skill listing.
 *
 * [#41064] The roster names only the agents the get serves
 * ({@link isServedAgentRecord}): the platform's own enabled agents. Customer
 * agents exist (ADR-0164 D1 opens the type to a customer's package) and are
 * never served here, so they are never named; a read that names only
 * customer agents leaves the prompt unadvertised. Agents the platform
 * registers do so at boot, so the snapshot taken here holds every agent the
 * prompt serves.
 */
async function readAgentRoster(
  metadataService: IMetadataService,
  mergedRead: McpMergedMetadataRead | undefined,
  packageNamespace?: (packageId: string) => string | undefined,
): Promise<AgentRoster> {
  let read: DiagnosedListRead;
  try {
    read = await mergedDiagnosedList(metadataService, agentReadOf(mergedRead), 'agent');
  } catch (err) {
    return { state: 'unknown', errors: [err instanceof Error ? err.message : String(err)] };
  }
  // [ADR-0150 D6] Each agent with its face, derived from its holder's
  // namespace and its name by spec's one derivation.
  const agents: AgentFace[] = [];
  for (const item of read.items) {
    const row = item as { name?: unknown; _packageId?: unknown } | null | undefined;
    const name = row?.name;
    if (typeof name !== 'string' || name.length === 0) continue;
    if (!isServedAgentRecord(item)) continue;
    const packageId = typeof row?._packageId === 'string' && row._packageId !== '' ? row._packageId : undefined;
    const namespace = packageId ? packageNamespace?.(packageId) : undefined;
    agents.push({ face: deriveAiFaceName({ name, namespace }), name, ...(packageId ? { packageId } : {}) });
  }
  if (agents.length > 0) return { state: 'agents', agents };
  if (read.degraded) return { state: 'unknown', errors: read.errors };
  return { state: 'none' };
}

/**
 * [#28940] The `agentName` argument description: example names drawn from the
 * agents this boot holds, never a fixed pair.
 *
 * It used to read `e.g. "ask", "build"` on every boot. On the open framework,
 * which registers no agent, that taught two names that resolve to nothing.
 * [#14461]'s concern — that the suggestion an author copies is a canonical id,
 * never a retired alias — holds by construction: a registered agent's name is
 * its canonical id.
 */
function agentNameArgumentDescription(names: readonly string[]): string {
  if (names.length === 0) return 'Name of the agent to load';
  return `Name of the agent to load (e.g. ${names.slice(0, 2).map((n) => `"${n}"`).join(', ')})`;
}

/**
 * What MCP's `resources/read` answers with — the text-content subset of the
 * SDK's `ReadResourceResult`. Carries an index signature for the same reason
 * {@link AgentPromptResult} does.
 */
export interface ObjectSchemaResourceResult {
  [key: string]: unknown;
  contents: Array<{ uri: string; mimeType: string; text: string }>;
}

/**
 * [#25245] Where the two object resources read their objects from: the same
 * two reads {@link IMetadataService} names, so the service itself is one (the
 * default, and what a host with no merged read reads). The stdio host gives the
 * merged view its data bridge answers `list_objects` / `describe_object` from
 * (`stdioObjectView`, `stdio-data-bridge.ts`), so the resources and the tools
 * are one reading of the environment's objects. The completeness verdict is
 * never asked of it: it stays the metadata service's.
 */
export type McpObjectView = Pick<IMetadataService, 'listObjects' | 'getObject'>;

/**
 * [#25245] The object view each runtime's object resources read, where its host
 * gave one ({@link setRuntimeObjectView}).
 *
 * Package-internal on purpose, and not a parameter of `bridgeResources`: that
 * method is published (`MCPServerRuntime` is exported), so a new parameter would
 * widen the package's public surface, a new type reachable from it, for wiring
 * between this package's own plugin and its own runtime. Keyed weakly, so a
 * runtime and its view are collected together.
 */
const runtimeObjectViews = new WeakMap<MCPServerRuntime, McpObjectView>();

/** One object as a view serves it, beside the declaration it was projected from. */
export interface ObjectWithDeclaration {
  served: unknown;
  declared: unknown;
}

/**
 * The read a MASKING view ({@link setDeclaredObjectRead}) answers both halves
 * of {@link ObjectWithDeclaration} with, from one read of the definition it
 * masks. Keyed weakly by the view, so a view and its read are collected
 * together; package-internal, like {@link setRuntimeObjectView}.
 */
const declaredObjectReads = new WeakMap<McpObjectView, (name: string) => Promise<ObjectWithDeclaration>>();

/**
 * Register `read` as the declared-object read of `view`, a view that serves a
 * caller a projection of each definition (the stdio caller view,
 * `callerObjectView` in `stdio-data-bridge.ts`). Package-internal; not
 * re-exported from `index.ts`.
 */
export function setDeclaredObjectRead(view: McpObjectView, read: (name: string) => Promise<ObjectWithDeclaration>): void {
  declaredObjectReads.set(view, read);
}

/**
 * `name` as `view` serves it, and the declaration it was projected from: what
 * {@link describeServedObject} needs to judge `readonly` on the declared field
 * while serving only the projection. A view that registered no declared read
 * masks nothing, so the object it serves IS the declaration.
 *
 * ⛔ The declaration never leaves this package's two describe readers: only
 * {@link writeNeverSetsField}'s boolean is read off it, so nothing the caller's
 * mask withholds (an expression naming a field they cannot read) is served.
 */
export async function readObjectWithDeclaration(view: McpObjectView, name: string): Promise<ObjectWithDeclaration> {
  const read = declaredObjectReads.get(view);
  if (read) return read(name);
  const def = await view.getObject(name);
  return { served: def, declared: def };
}

/**
 * [#31605] The long-lived server's principal: the `OS_MCP_STDIO_API_KEY`
 * identity the plugin resolves per call (ADR-0101), bound by the plugin once
 * it has one. Read at each call, never captured — the plugin bridges the AI
 * tools before it resolves the key, and a runtime nobody binds keeps serving
 * exactly as before. Package-internal, like {@link setRuntimeObjectView}.
 */
const runtimeStdioPrincipals = new WeakMap<MCPServerRuntime, () => Promise<ExecutionContext>>();

/**
 * [#31605] Bind the long-lived server's principal. Two readers: the bridged AI
 * tools run with it as their execution context ({@link MCPServerRuntime.bridgeTools}),
 * and a tool-call interceptor reads it as the principal of every stdio call.
 * Package-internal; not re-exported from `index.ts`.
 */
export function setRuntimeStdioPrincipal(
  runtime: MCPServerRuntime,
  resolvePrincipal: () => Promise<ExecutionContext>,
): void {
  runtimeStdioPrincipals.set(runtime, resolvePrincipal);
}

/**
 * [#25245] Give `runtime`'s two object resources `objects` to read in place of
 * the metadata service. Read at each `resources/read`, so the call may come
 * before or after `bridgeResources`. `index.ts` does not publish it.
 */
export function setRuntimeObjectView(runtime: MCPServerRuntime, objects: McpObjectView): void {
  runtimeObjectViews.set(runtime, objects);
}

/**
 * [ADR-0106] A coded refusal an object view raised (a schema whose field
 * visibility could not be evaluated, refused by the stdio host's caller view),
 * in the `{ error, code, status }` vocabulary the object resources answer a
 * miss and an outage with; `undefined` for a throw with no code. `details` is
 * withheld, as on the data tools.
 */
function objectResourceRefusal(err: unknown): { error: string; code: string; status?: number } | undefined {
  const envelope = thrownRefusalEnvelope(err);
  if (!envelope) return undefined;
  return {
    error: envelope.message,
    code: envelope.code,
    ...(envelope.status !== undefined ? { status: envelope.status } : {}),
  };
}

/**
 * [#6055] Resolve the `objectstack://objects/{objectName}` answer for one call.
 *
 * The `agent_prompt` sibling of this fix, on the second occurrence of the same
 * family in this package: `getObject()` returning `undefined` was read as
 * `Object "X" not found` whether the object was never declared or every loader
 * behind the metadata service was down.
 *
 * A resource body is JSON, so unlike the prompt surface it can carry the
 * classification structurally — and both answers now do, so an MCP client can
 * tell an outage from a miss without parsing prose. The `error` sentence of the
 * miss is unchanged; `code`/`status` are additive.
 *
 * Why the resolver is still `getObject` and the verdict is a second, probe-only
 * read: see {@link diagnoseEmptyRead}.
 */
export async function buildObjectSchemaResource(
  metadataService: IMetadataService,
  objectName: string,
  logger?: Logger,
  objects: McpObjectView = metadataService,
): Promise<ObjectSchemaResourceResult> {
  const uri = `objectstack://objects/${objectName}`;
  const body = (payload: unknown): ObjectSchemaResourceResult => ({
    contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(payload) }],
  });

  // [#25245] The object from `objects` ({@link McpObjectView}); the verdict
  // on a miss is still the metadata service's.
  // [ADR-0106] A coded refusal from the view (the stdio host's caller view
  // refuses a schema whose field visibility it could not evaluate) answers
  // in this resource's `{ error, code, status }` vocabulary
  // ({@link objectResourceRefusal}); an uncoded throw travels, as before.
  // …beside the declaration it was projected from, for `readonly` alone
  // ({@link readObjectWithDeclaration}).
  let objectDef: unknown;
  let declared: unknown;
  try {
    ({ served: objectDef, declared } = await readObjectWithDeclaration(objects, objectName));
  } catch (err) {
    const refusal = objectResourceRefusal(err);
    if (refusal) return body(refusal);
    throw err;
  }

  if (!objectDef) {
    const { degraded, errors } = await diagnoseEmptyRead(metadataService, 'object', objectName);
    if (degraded) {
      logger?.warn(
        '[MCP] object schema withheld — the metadata service could not be read, so whether this object '
          + 'exists is unknown. The caller was told SERVICE_UNAVAILABLE and no schema was served '
          + '(unchanged: nothing is served on a miss either). '
          + 'Fix: check the loaders behind the metadata service (datasource connection, credentials, table).',
        { objectName, errors },
      );
      return body({
        error: metadataUnavailableSentence(`object "${objectName}"`, 'schema'),
        code: METADATA_UNAVAILABLE_CODE,
        status: 503,
      });
    }
    return body({
      error: `Object "${objectName}" not found`,
      code: METADATA_MISS_CODE,
      status: 404,
    });
  }

  // [#32435] The projection `describe_object` serves, so the two answer alike (#25245).
  return {
    contents: [{
      uri,
      mimeType: 'application/json',
      text: JSON.stringify(describeServedObject(objectDef as ServedObjectDef, declared as ServedObjectDef)),
    }],
  };
}

/**
 * [#6504] Resolve the `objectstack://objects` answer for one call.
 *
 * Extracted from the resource handler for the reason
 * {@link buildAgentPromptResult} was: the handler is registered on a private
 * `McpServer`, so driving it over a transport would test the SDK rather than
 * this decision.
 *
 * **This surface MIS-DESCRIBES, and that is why it is treated differently from
 * the skill bridge in {@link MCPServerRuntime.bridgePrompts}.** It renders the
 * listing as `{ objects, totalCount }`, and `totalCount` is a positive, numeric
 * claim about what this environment declares. During a loader outage the claim
 * is simply false — an MCP client is told, with a number, that the environment
 * contains fewer objects than it does — and nothing in the payload lets it tell
 * that from a genuinely small environment.
 *
 * The fix withholds the CLAIM, not the data:
 *
 * - **healthy** — `{ objects, totalCount }`, byte-identical to before. A count
 *   from a complete read is a fact this surface was always right to state.
 * - **degraded** — the same `objects` (the best-effort set is still the most
 *   useful true thing here), and `totalCount` is **absent**. In its place:
 *   `partial: true`, `returnedCount`, and the `code`/`status` envelope the
 *   sibling resource already carries, so a client can branch structurally.
 *
 * Dropping the key rather than reporting a smaller number is the point. A
 * client reading `body.totalCount` gets `undefined` — which fails, or renders
 * as nothing, or throws — where a plausible-looking integer would have been
 * believed. The absent key is the loud version of "we do not know the total";
 * `returnedCount` says the one thing that IS known, in a name that cannot be
 * mistaken for a total.
 *
 * Unchanged in the other direction: this is a diagnosis fix, so a degraded read
 * still serves every object it could reach. Withholding them would be a new
 * functional regression rather than the removal of a false statement.
 */
export async function buildObjectListResource(
  metadataService: IMetadataService,
  logger?: Logger,
  view: McpObjectView = metadataService,
): Promise<ObjectSchemaResourceResult> {
  // [#25245] The items from `view` ({@link McpObjectView}); the verdict below
  // is still the metadata service's.
  // [ADR-0106] …and a coded refusal from it answers as on the schema resource.
  let objects: unknown[];
  try {
    objects = await view.listObjects();
  } catch (err) {
    const refusal = objectResourceRefusal(err);
    if (!refusal) throw err;
    return {
      contents: [{ uri: 'objectstack://objects', mimeType: 'application/json', text: JSON.stringify(refusal) }],
    };
  }
  const summary = ((objects ?? []) as ObjectDef[]).map(o => ({
    name: o.name,
    label: o.label ?? o.name,
    fieldCount: o.fields ? Object.keys(o.fields).length : 0,
  }));

  // Asked on every answer, not just an empty one — a short list rendered with a
  // confident count is exactly the case that looks fine. See {@link diagnoseListRead}.
  const { degraded, errors } = await diagnoseListRead(metadataService, 'object');

  if (degraded) {
    logger?.warn(
      '[MCP] object listing served WITHOUT a total — the metadata service could not be fully read, so '
        + 'this listing is known-partial and any count taken from it would understate the environment. '
        + 'The caller was told SERVICE_UNAVAILABLE and given the objects that could be read '
        + '(unchanged: the reachable set is still served). '
        + 'Fix: check the loaders behind the metadata service (datasource connection, credentials, table).',
      { returnedCount: summary.length, errors },
    );
  }

  const body = degraded
    ? {
        objects: summary,
        partial: true,
        returnedCount: summary.length,
        warning: metadataPartialListingSentence('objects', summary.length),
        code: METADATA_UNAVAILABLE_CODE,
        status: 503,
      }
    : { objects: summary, totalCount: summary.length };

  return {
    contents: [{
      uri: 'objectstack://objects',
      mimeType: 'application/json',
      text: JSON.stringify(body),
    }],
  };
}

/**
 * The verbs the stateless Streamable HTTP surface serves: POST alone. Sent as
 * the `Allow` header of {@link methodNotAllowedResponse}.
 */
const MCP_HTTP_ALLOWED_METHODS = 'POST';

/**
 * The stateless transport's answer to any verb but POST (#25759): `405` with
 * `Allow: POST`. The body is the SDK transport's own 405 body
 * (`handleUnsupportedRequest`), so a client reads the same JSON-RPC error it
 * read for an unsupported verb before; only the status of GET and DELETE and
 * the `Allow` value change.
 */
function methodNotAllowedResponse(): Response {
  return new Response(
    // Mirrors `handleUnsupportedRequest` in the SDK's
    // `server/webStandardStreamableHttp.js`, `Allow` aside.
    JSON.stringify({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed.' },
      id: null,
    }),
    {
      status: 405,
      headers: { Allow: MCP_HTTP_ALLOWED_METHODS, 'Content-Type': 'application/json' },
    },
  );
}

/**
 * Extract the text value from a ToolExecutionResult's output.
 *
 * The output may be a `{ type: 'text', value: string }` object (from the
 * Vercel AI SDK ToolResultPart) or any serialisable value.
 */
function formatToolOutput(result: ToolExecutionResult): string {
  const output = result.output;
  if (output && typeof output === 'object' && 'value' in output) {
    return String((output as { value: unknown }).value);
  }
  return JSON.stringify(output ?? '');
}

/**
 * Register a single tool on an {@link McpServer} from an AIToolDefinition.
 *
 * The definition's JSON Schema `parameters` is forwarded as the tool's
 * `inputSchema` (see {@link toolInputSchema} for why it must be converted
 * first). Declaring it is what makes the SDK hand the call's arguments to
 * this handler at all: `McpServer.executeToolHandler()` branches on
 * `tool.inputSchema` and invokes a schema-less tool as `handler(extra)` —
 * with no `arguments` anywhere on that `extra` (`RequestHandlerExtra` has no
 * such member), which is why a bridged tool used to execute with `{}` no
 * matter what the client sent.
 *
 * The safety annotations come from {@link safetyAnnotations}, which reads
 * what the definition DECLARES and omits the hints it cannot source; the
 * name-derived `readOnlyHint: false, destructiveHint: false` this call used
 * to assert over every unlisted tool is gone. `openWorldHint` now goes
 * through {@link worldAnnotation} on the same principle — asserted `false`
 * for platform-registered names, omitted for everyone else — but read that
 * function before assuming the two omissions cost the same thing: the SDK
 * defaults them in opposite directions.
 *
 * [#26464] `execute` is the ONE seam between the two bridges that share this
 * body: the long-lived stdio bridge passes the registry's own
 * `execute(call)`, one argument, as it always has; the per-request HTTP
 * authoring bridge ({@link registerAuthoringTools}) passes a closure that
 * adds the door provenance as the second argument. Everything a client can
 * observe — the registration options, the call envelope, the error shape —
 * is the same code for both.
 */
function registerToolFromDefinition(
  server: McpServer,
  tool: AIToolDefinition,
  execute: (toolCall: ToolCallPart) => Promise<ToolExecutionResult>,
  logger: Logger | undefined,
): RegisteredTool {
  return server.registerTool(
    tool.name,
    {
      description: tool.description,
      inputSchema: toolInputSchema(tool, logger),
      annotations: {
        // Only the hints these two can source — a tool that declares nothing
        // and is not a platform name is served neither set, so the MCP
        // defaults apply. Those defaults are NOT symmetrical between them;
        // {@link worldAnnotation} is where that is written down.
        ...safetyAnnotations(tool),
        ...worldAnnotation(tool),
      },
    },
    async (args) => {
      try {
        const result = await execute({
          type: 'tool-call',
          toolCallId: `mcp-${tool.name}-${Date.now()}`,
          toolName: tool.name,
          input: args,
        });

        const outputText = formatToolOutput(result);

        if (result.isError) {
          return {
            content: [{ type: 'text' as const, text: outputText }],
            isError: true,
          };
        }

        return {
          content: [{ type: 'text' as const, text: outputText }],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logger?.warn(`[MCP] Tool "${tool.name}" execution failed:`, { error: message });
        return {
          content: [{ type: 'text' as const, text: message }],
          isError: true,
        };
      }
    },
  );
}

/**
 * [#26464] Bridge a host-injected authoring registry onto ONE per-request HTTP
 * server, behind the `metadata:write` scope.
 *
 * ## The gate
 *
 * Registers nothing unless {@link grantsAuthoringTools} admits the request's
 * grant — a scope list that names `metadata:write`. A `data:write` or
 * `actions:execute` token, an empty grant, and the undefined grant of an API
 * key or a session all register nothing, so `tools/list` omits the family and
 * `tools/call` on one of its tools is answered by the SDK as an unknown tool:
 * the same refusal `create_record` gets without `data:write`, from the same
 * mechanism, not a second one.
 *
 * ## The provenance
 *
 * Every call into the registry carries a fresh {@link McpAuthoringToolContext}
 * built HERE from the host's inputs and from nothing else: `door` is the
 * runtime's own constant, `principal` and `environmentId` are what the host
 * resolved and passed to `handleHttpRequest`, and `actor.id` is the
 * principal's user so a reader that knows only `ToolExecutionContext` still
 * runs as that user. The inbound `Request` is not in scope of this function,
 * so no header can reach the context — a client sending `x-door`,
 * `x-environment-id` or any other spelling changes nothing a tool sees. The
 * host's access check and tier mapping read the door from the context; that is
 * the whole reason it is stamped on the server side of the transport. The
 * principal (and its `scopes` array) is copied and frozen per call, so a tool
 * that writes into its context taints neither the next call nor the host's
 * object.
 *
 * Tool names are the host's to keep unique: the SDK refuses a second
 * registration under a name already on the server — a native name such as
 * `describe_object`, or a duplicate within the registry — by throwing, and
 * the request fails with it. A host checks its names against the native
 * surface before injecting.
 *
 * ## What stays the host's
 *
 * Which tools the registry holds (cloud ADR-0112 injects no publish or
 * discard tool: authoring lands as drafts a human publishes in the UI), how
 * each one checks the caller's own metadata permission, and which version of
 * the authoring whitelist it answers. This runtime is door-agnostic; it
 * registers what it is handed and stamps where the call came from.
 *
 * @returns the names registered on this call — empty when the grant admits
 *   none, so a host's report of its surface reads the same source the
 *   server does.
 */
export function registerAuthoringTools(
  server: McpServer,
  authoring: McpAuthoringInjection,
  grantedScopes: readonly string[] | undefined,
  logger?: Logger,
): string[] {
  const registered: string[] = [];
  if (!grantsAuthoringTools(grantedScopes)) return registered;

  const { registry, principal, environmentId } = authoring;
  // Each call gets its own FROZEN copy of the principal (and of its one array,
  // `scopes`): a tool that writes into its context taints neither the next
  // call in this request nor the host's own object. The context object itself
  // is fresh per call for the same reason.
  const provenance = (): McpAuthoringToolContext => {
    const frozenPrincipal: McpTokenPrincipal = Object.freeze({
      ...principal,
      ...(principal.scopes !== undefined ? { scopes: Object.freeze([...principal.scopes]) } : {}),
    });
    return {
      door: MCP_TOOL_DOOR,
      actor: Object.freeze({ id: frozenPrincipal.userId }),
      principal: frozenPrincipal,
      ...(environmentId !== undefined ? { environmentId } : {}),
    };
  };

  for (const tool of registry.getAll()) {
    registerToolFromDefinition(server, tool, (call) => registry.execute(call, provenance()), logger);
    registered.push(tool.name);
  }
  logger?.debug(`[MCP] Bridged ${registered.length} authoring tools for metadata:write (${registered.join(', ')})`);
  return registered;
}

/**
 * [#31022] The per-request server instructions a host injected beside its
 * authoring registry, or `undefined` when this request must not see them.
 *
 * The text rides {@link McpAuthoringInjection} rather than
 * `handleHttpRequest`'s own options so that the authoring family stays its
 * only reader: it is read under {@link grantsAuthoringTools}, the one
 * predicate that admits the registry in {@link registerAuthoringTools}. A
 * grant that registers the family is answered with the host's
 * `instructions`; a `data:read` / `data:write` / `actions:execute` token, an
 * empty grant, and the undefined grant of an API key or a session are not,
 * whatever the host injected.
 *
 * [#32766] Those requests read the injection's `dataOnlyInstructions`
 * instead — the exact complement under the same predicate, so a request is
 * answered with at most one of the two host texts. It is how a host that
 * mounts a build door says, on a connection that cannot build, how to get
 * one that can (cloud#4329, ruled B: the hint only where a build door is
 * mounted). A host with no build door injects no registry, so it has no
 * injection to carry the text, and the default below never promises
 * building. Either host text omitted or blank falls through to the
 * configured or default instructions.
 */
function hostInstructions(
  authoring: McpAuthoringInjection | undefined,
  grantedScopes: readonly string[] | undefined,
): string | undefined {
  if (!authoring) return undefined;
  const text = grantsAuthoringTools(grantedScopes) ? authoring.instructions : authoring.dataOnlyInstructions;
  // Blank is absent: an empty answer would replace the configured or default
  // text with nothing, which no host means by an empty string.
  return text?.trim() ? text : undefined;
}

/**
 * [#32766] The `initialize` instructions an HTTP request gets when neither the
 * host's per-request text nor the runtime's configured text answers it. It
 * says only that the tool list follows the connection's grant — true for
 * every grant (a `metadata:write`-only or `actions:execute`-only token lists
 * no data tool) and with or without a build door mounted, so it never
 * promises building to a deployment that has none.
 * [#35778] It also says where the usage guide is: the teaching prose lives in
 * the served SKILL.md, not in the tool descriptions, so a client that never
 * fetches it is told where it went. The runtime dispatcher mounts the public
 * `GET <prefix>/mcp/skill` beside `<prefix>/mcp`, from the same domain list,
 * behind the same enable switch and for every grant (it is anonymous), so the
 * sentence names it relative to this endpoint and gives the default prefix.
 * The stdio default names no URL: a stdio server has no HTTP endpoint.
 */
const DEFAULT_HTTP_INSTRUCTIONS =
  'ObjectStack MCP Server. Its tools depend on what the credential was granted. '
  + 'Usage guide (SKILL.md): GET this endpoint\'s path plus /skill (by default /api/v1/mcp/skill). '
  + VISIBLE_ONLY_SENTENCE;

/**
 * [#34774] The authoring contract line (#34659 ruling D4 = A): the
 * `@objectstack/spec` this process resolves (its `package.json`, the file the
 * draft save's major check reads too). Second
 * among the paragraphs a client routes on, and only where the authoring family
 * registers tools, as the drafts line: a connection with no build door is told
 * nothing about building ([#32766]). No line when the manifest cannot be read.
 */
const AUTHORING_CONTRACT_LINE: string | undefined = (() => {
  try {
    const { version } = createRequire(import.meta.url)('@objectstack/spec/package.json') as { version?: unknown };
    return typeof version === 'string' && version ? `Authoring contract: @objectstack/spec ${version}.` : undefined;
  } catch {
    return undefined;
  }
})();

/**
 * [#47771] What the selection rule says of a question about the asker's own
 * records: the sum over everything a caller may see answered "my" questions of
 * whoever sees other people's records too. Carried here as well as in the
 * tools' descriptions, because a client reads those only after it has chosen
 * the tool.
 */
const OWN_RECORDS_SENTENCE =
  '"My" or "me" needs a filter, "{current_user_id}" on the field that holds the person as a user '
  + '(selection.runtimeFilter or where): you may read other people\'s records too.';

/**
 * [#34686] The selection rule between a governed metric and an object query
 * (ADR-0149 D3), in the few lines `initialize` carries. It rides the
 * instructions because a client reads a tool's description only after it has
 * chosen that tool (#34659 ruling D5 = A); the full procedure stays in the
 * tools' own descriptions and in the served skill's data loop
 * (`ASK_SKILL_DATA_LOOP`, generated from `skills/objectstack-ask/SKILL.md` and
 * rendered by `skill-md.ts`). All three hold an exact name, label or synonym as
 * the only match, one measure match as the answer (two words with one measure
 * match each are two metrics, both computed), and several matches on one word
 * as a question for the user. [#34763] A word with no match may come back with
 * `list_datasets` `candidates` (the ADR-0149 D3 amendment note): the rule makes
 * that the same question, listing each candidate's label, dataset label and
 * description, never a pick and never a match, even for a single candidate;
 * [#35005] that question is owed only for a word with a measure among its
 * candidates: a word whose candidates are all dimensions is at most a possible
 * grouping, never asked about and never a stop for a matched measure, in the
 * same words as `list_datasets`' description; [ADR-0149 D3, note of
 * 2026-12-01] a word that names the field a filtered measure candidate
 * aggregates is answered from that field, labelled, the measure mentioned as a
 * narrower declared metric, again in `list_datasets`' own words; [ADR-0149
 * D3, the grouping note of 2026-12-03] a word with a measure among its
 * candidates is not asked about when no one of the datasets of those
 * measures carries everything the question groups by: the object tools
 * answer it, labelled, and each such measure is mentioned, in the same words too;
 * only a word with no match and no candidate falls back to the object tools,
 * with the answer labelled. [#48225] One example says how much is one phrase
 * when a quantity word stands inside it, in `list_datasets`' own words too.
 * [#34919] The answer itself then states the
 * case (`list_datasets` `nextStep`, composed by the service-analytics
 * executor, `dataset-next-step.ts`) and the source to cite
 * (`query_dataset` `sourceLine`); the rule says to follow the one and cite
 * the other, and names the precedence the executor reports mixed cases by.
 * Sent only where both dataset tools register ({@link datasetToolsServed}).
 */
const DATASET_SELECTION_RULE =
  'For a business number, look for a governed metric first: call list_datasets with the '
  + 'question\'s business words, each phrase whole as the user wrote it. '
  + 'For 「公司还欠供应商多少货款？」 send 「欠供应商多少货款」, not 「货款」: keep verb and noun around 多少, not subject or 还. '
  + 'A word matches only when it equals a measure\'s or dimension\'s name, label or '
  + 'synonym. Each word matching exactly one measure: answer with query_dataset; two '
  + 'such words: compute both. '
  + OWN_RECORDS_SENTENCE + ' One word matching several measures: ask the user which one; '
  + 'do not pick. A word with no match and a measure among its candidates in the answer: ask the same '
  + 'way, listing each one\'s label, dataset label and description; do not pick one, it is no match. '
  + 'Only the user\'s own word is asked about: one you cut out of a longer phrase of the question, or reworded, '
  + 'is sent to list_datasets once more as the user wrote it instead, never the whole question. '
  + 'A word with a measure among its candidates is not asked about when the question breaks the number down or '
  + 'ranks it and no one of those candidates\' datasets carries all it is split or ranked by: the object query tools answer it, '
  + 'labelled as not from a governed metric, and the candidate is mentioned as a declared metric that cannot be '
  + 'split that way. '
  + 'A word whose candidates are all dimensions is at most a possible grouping: never ask about it, and it never '
  + 'stops a matched measure. '
  + 'A word that names the field a filtered candidate measure aggregates (it equals or is inside that field\'s '
  + 'label or name) is not asked about for that measure: the field answers it through the object query tools, '
  + 'labelled as not from a governed metric, and the measure is mentioned as a narrower declared metric. No match '
  + 'and no candidates: use query_records / aggregate_records and say no governed metric was used. Follow the answer\'s nextStep note on your words\' case '
  + '(the first of several_measures, one_measure, candidates_only, no_measure when words differ). Cite '
  + 'query_dataset\'s sourceLine as the source.';

/**
 * [#34766] What a request that registers host-injected authoring tools is told
 * about them, in one sentence true of every such registry: authoring lands as
 * drafts that a person reviews and publishes (the authoring section of the
 * served skill says the same, `skill-md.ts`). What each tool answers — the
 * open draft door's save answers with the publish verdict — is the tool's own
 * description. Sent only where the authoring family registers tools
 * ({@link authoringToolsServed}).
 */
const AUTHORING_DRAFTS_LINE =
  'This connection also lists authoring tools. They save drafts only: nothing is published until a '
  + 'person reviews and publishes it in Studio. Read each reply before the next step; a refused call means you may '
  + 'not author that here.';

/**
 * [#34766] Does this request register host-injected authoring tools? The gate
 * `registerAuthoringTools` reads (`grantsAuthoringTools`) and a registry that
 * lists at least one tool for this caller.
 */
function authoringToolsServed(authoring: McpAuthoringInjection | undefined, grantedScopes: readonly string[] | undefined): boolean {
  return authoring !== undefined && grantsAuthoringTools(grantedScopes) && authoring.registry.getAll().length > 0;
}

/**
 * [#34686] The published skills package an open server points a client to
 * (#34659 ruling D5 = A), at the version to install: this package's own
 * version, which `@objectstack/skills` shares (both are in one `fixed` group
 * of `.changeset/config.json`, so every release publishes both at one
 * version). Not `config.version`: that is the operator's `serverInfo.version`
 * override, not a package version. No line when the manifest cannot be read
 * (`PACKAGE_VERSION` undefined), since an unversioned install takes the
 * registry's `latest`, which may be another major's catalog.
 * [#34773] The install is `os skills install --version`, the CLI's command
 * that needs no project, so a client that only connected over MCP can follow
 * it in an empty directory; the `npx -p @objectstack/cli@VERSION` form is for
 * a machine without the CLI. The CLI is in the same `fixed` group.
 */
function skillsInstallLine(version: string | undefined): string | undefined {
  if (!version) return undefined;
  return `Published skills: @objectstack/skills ${version}, for a coding agent. `
    + `Install, project or not: os skills install --version ${version} (without the CLI: `
    + `npx -p @objectstack/cli@${version} os skills install --version ${version}).`;
}

/**
 * [#35442] The order an answer about the installed apps follows, in the few
 * lines `initialize` carries (#34659 ruling D5 = A: a client reads a tool's
 * description only after it has chosen that tool). A concept is answered
 * from the manual first, and a general explanation is labelled as one; a
 * process or rule is answered from the manual and from its real definition,
 * the definition winning where the two differ; every answer ends with its
 * sources. [#38445] A search that finds nothing answers the readable pages
 * (`contents`): the rule has the model read the one whose title fits, and
 * only when none fits say no page covers it. It names only tools this connection lists (ruling 6940528935: the
 * server says what this environment has): `definitionReader` is the
 * definition reader the request registers ({@link definitionReaderServed}),
 * and without one the answer says the configuration was not checked. Sent
 * only where both doc tools register ({@link packageDocToolsServed}).
 * [#35633] Exported from the package barrel, so a host that writes its own
 * `instructions` / `dataOnlyInstructions` carries this same text: it passes
 * the reader its connection lists ({@link definitionReaderOf}) as a plain name.
 * [#39778] The trigger also names how work is done
 * ({@link PACKAGE_DOC_QUESTION_SCOPE}), so a question phrased as general
 * business advice still reads as one about the installed apps: #38830's
 * misses had this rule in their instructions and made no tool call. The
 * longest default text stays under the 4,096 characters a client reads
 * (`initialize-selection-rule-34686.test.ts`), so the trigger is short.
 */
export function packageDocAnswerRule(definitionReader?: string): string {
  // [#36856] A switched-off flow keeps its definition, `status` included, so
  // the definition alone says it runs. The readers carry the switch beside the
  // item as `runtimeState` (`FLOW_RUNTIME_STATE_KEY`, `@objectstack/types`),
  // and this sentence is what tells the agent to read it.
  const processStep = definitionReader
    ? `also read its real definition with ${definitionReader}; where the manual and the definition differ, the `
      + 'definition is what runs: answer from it and name the difference. When that answer carries '
      + `${FLOW_RUNTIME_STATE_KEY}.enabled: false, the process is switched off and does not run, whatever its `
      + 'status reads: say that it is switched off.'
    : 'this connection lists no tool that reads its definition, so answer from the manual and say that the '
      + 'configured process was not checked.';
  return `For a question about the installed apps or ${PACKAGE_DOC_QUESTION_SCOPE}, even as general advice, `
    + 'read their manuals before you answer: call search_package_docs with the question\'s business words, then '
    + 'read_package_doc on the pages it finds. '
    + 'When it finds none, its answer lists the pages you may read (contents): read the one whose title fits the '
    + 'question; when no title fits, no page covers it. '
    + 'A concept ("what is X"): answer from the manual; when no page covers it, give a general explanation and '
    + 'say the manuals do not cover it. A process or rule (an approval, a routing, a threshold): read the manual '
    + `and ${processStep} End the answer with its sources: each page's title and url`
    + (definitionReader ? ', and the name of each definition you read.' : '.');
}

/**
 * [#35442] The tools that read a process or rule definition, in the order the
 * answer-order rule prefers them: `describe_metadata` (a host's authoring
 * registry) and `get_metadata_item` (the open draft door's,
 * `mcp-authoring.ts` in `@objectstack/runtime`).
 */
export const DEFINITION_READER_TOOL_NAMES = ['describe_metadata', 'get_metadata_item'] as const;

/**
 * [#35633] The definition reader among the tool names a connection lists, in
 * {@link DEFINITION_READER_TOOL_NAMES} order, or `undefined`: the one pick the
 * open server and a host with its own `initialize` text both make.
 */
export function definitionReaderOf(toolNames: Iterable<string>): string | undefined {
  const names = new Set(toolNames);
  return DEFINITION_READER_TOOL_NAMES.find((name) => names.has(name));
}

/**
 * [#35442] The definition reader this request registers, or `undefined`:
 * read off the authoring registry exactly where `registerAuthoringTools`
 * registers it ({@link authoringToolsServed}). A data-only grant, an API key
 * and a session register none.
 */
function definitionReaderServed(
  authoring: McpAuthoringInjection | undefined,
  grantedScopes: readonly string[] | undefined,
): string | undefined {
  if (!authoringToolsServed(authoring, grantedScopes)) return undefined;
  return definitionReaderOf(authoring!.registry.getAll().map((tool) => tool.name));
}

/**
 * [#38363] Where the open server tells its client who is asking: the tool
 * that reads the signed-in user's own facts, named in the few lines
 * `initialize` carries because a client reads a tool's description only after
 * it has chosen that tool (#34659 ruling D5 = A). The facts themselves are
 * never in this text: it is the same sentence for every caller, so nothing
 * about one user rides a text another connection could be handed. Sent only
 * where the tool registers ({@link currentUserToolServed}).
 */
const ASKER_TOOL_LINE =
  'Who is asking: call get_current_user for the signed-in user, their organization and their business unit with '
  + 'its parent units before you answer a question that depends on who asks (whose company or unit, "my" '
  + 'records); do not ask the user for what it answers.';

/**
 * [#34686] The open server's own `initialize` text for one HTTP request: the
 * default sentence, [#34774] the authoring contract line when it registers
 * authoring tools, the selection rule when this request's grant registers
 * both dataset tools, [#35442] the answer-order rule when it registers both
 * doc tools, [#38363] the asker line when it registers get_current_user,
 * [#34766] the drafts line when it registers authoring tools, and the skills
 * install line. Read only when neither the
 * host (`hostInstructions`) nor the runtime's configured `instructions`
 * answers: both are whole texts their author owns, and the configured one is
 * the same string for every grant, so nothing is appended to either.
 */
function openServerInstructions(
  datasetRule: boolean,
  authoringServed = false,
  docRule: { served: boolean; definitionReader?: string } = { served: false },
  askerServed = false,
): string {
  return [
    DEFAULT_HTTP_INSTRUCTIONS,
    authoringServed ? AUTHORING_CONTRACT_LINE : undefined,
    datasetRule ? DATASET_SELECTION_RULE : undefined,
    docRule.served ? packageDocAnswerRule(docRule.definitionReader) : undefined,
    askerServed ? ASKER_TOOL_LINE : undefined,
    authoringServed ? AUTHORING_DRAFTS_LINE : undefined,
    skillsInstallLine(PACKAGE_VERSION),
  ]
    .filter((part): part is string => part !== undefined)
    .join('\n\n');
}

/**
 * [#31605] Who an HTTP request was admitted as, as the HOST resolved it — the
 * input `handleHttpRequest` projects every tool call's interceptor principal
 * from. Only the members {@link McpCallerExecutionContext} names are read.
 */
export interface McpHttpCaller {
  /** The request's resolved `ExecutionContext` (the credential's, never a header's). */
  executionContext?: McpCallerExecutionContext;
  /** The environment the host dispatched this request for. */
  environmentId?: string;
}

/**
 * [#37666] The tool options with this runtime's logger as the fault-line logger
 * ({@link RegisterObjectToolsOptions.logger}), unless the caller handed its own.
 * The plugin builds the runtime with the kernel's logger (`ctx.logger`), so the
 * `/mcp` and stdio doors' 5xx lines go through the host's sink.
 */
function withFaultLogger(
  toolOptions: (RegisterObjectToolsOptions & RegisterActionToolsOptions) | undefined,
  logger: Logger | undefined,
): RegisterObjectToolsOptions & RegisterActionToolsOptions {
  if (!logger || toolOptions?.logger) return toolOptions ?? {};
  return { ...toolOptions, logger };
}

/**
 * [#31836] The one line a skipped AI-registry tool leaves: which name, which
 * source was not served, and which was ({@link MCPServerRuntime.yieldBridgedTool}).
 */
function logNativeToolServed(logger: Logger | undefined, name: string): void {
  logger?.debug(
    `[MCP] Tool "${name}": serving the native data tool; the ToolRegistry tool of that name is not bridged`,
  );
}

/**
 * MCPServerRuntime — Bridges ObjectStack kernel services to the Model Context Protocol.
 *
 * Responsibilities:
 * 1. Bridge ToolRegistry → MCP tools (all registered AI tools)
 * 2. Bridge IMetadataService → MCP resources (object schemas, metadata types)
 * 3. Bridge IDataEngine → MCP resources (record access by URI)
 * 4. Bridge Agent definitions + `skill` metadata → MCP prompts (#3905:
 *    the `instructions` half of an authored skill is what an MCP client can
 *    list and fetch — see `skill-prompts.ts`)
 *
 * Architecture:
 * ```
 * ToolRegistry (service-ai)  ──┐
 * IMetadataService (metadata) ─┼──→  MCPServerRuntime  ──→  McpServer (SDK)
 * IDataEngine (objectql)     ──┤                              │
 * Agent definitions          ──┘                              ├── stdio transport
 *                                                             └── http transport (future)
 * ```
 */
export class MCPServerRuntime {
  private readonly mcpServer: McpServer;
  private readonly config: Required<Pick<MCPServerRuntimeConfig, 'name' | 'version'>> & MCPServerRuntimeConfig;
  private transport: StdioServerTransport | undefined;
  private started = false;
  /** [#31605] The host-installed tool-call interceptor; single slot. */
  private toolInterceptor: McpToolInterceptor | undefined;
  /**
   * [#31836] The AI-registry tools {@link bridgeTools} put on the long-lived
   * server, by name: the handle is what lets a native data tool registered
   * later take the name over ({@link yieldBridgedTool}).
   */
  private readonly bridgedTools = new Map<string, RegisteredTool>();
  /** [#31836] The names {@link bridgeDataTools} registered on the long-lived server. */
  private readonly nativeToolNames = new Set<string>();

  constructor(config: MCPServerRuntimeConfig = {}) {
    this.config = {
      name: 'objectstack',
      version: DEFAULT_SERVER_VERSION,
      transport: 'stdio',
      ...config,
    };

    // [#29135] Built through the one seam both transports share, so malformed
    // params answer -32602 Invalid params rather than -32603 (see request-params.ts).
    this.mcpServer = createPlatformMcpServer(
      {
        name: this.config.name,
        version: this.config.version,
      },
      {
        // [#8034] `resources` / `tools` / `prompts` are DELIBERATELY absent
        // here — they are declared by the SDK when something is actually
        // registered, never by hand.
        //
        // Until #8034 this object hand-declared all three, and the `tools` one
        // was a lie on the transport that mattered most: `McpServer.registerTool`
        // is what installs the `tools/list` + `tools/call` handlers (its
        // `setToolRequestHandlers()` also calls `server.registerCapabilities({
        // tools: … })`), so a long-lived server that registered NO tool
        // advertised `capabilities.tools: {}` in its `initialize` result and
        // then answered `-32601 Method not found` to every `tools/list` and
        // `tools/call`. That is the dishonest self-report ADR-0076 D12 / #2462
        // forbid — "advertise what you actually serve" — and this lane closed
        // the same shape twice on other surfaces (#7939 `handlerReady: true`
        // for an empty slot, #7602 `capabilities.search` with no route).
        //
        // Deriving them is what makes the two halves agree STRUCTURALLY rather
        // than by two literals that can drift: there is now no way to advertise
        // a primitive without also installing its handlers, because the SDK
        // does both in one call. Registration order is unchanged and already
        // correct — every bridge runs before `start()` connects the transport,
        // which is also what `Server.registerCapabilities` requires (it throws
        // once a transport is attached). The per-request HTTP server in
        // {@link handleHttpRequest} has always built its capabilities this way
        // (see the `skillBridge ? { prompts: {} }` line there); this brings the
        // long-lived server to the same contract.
        //
        // `logging` STAYS hand-declared: it is honest. The SDK has no
        // `registerLogging` to derive it from, and the declaration is itself
        // what wires the `logging/setLevel` request handler and enables
        // `sendLoggingMessage` — so here, declared IS served.
        capabilities: {
          logging: {},
        },
        instructions: this.config.instructions ?? 'ObjectStack MCP Server — access data objects, AI tools, and agent prompts.',
      },
    );

    // [#31605] Before any tool registers: every tool on the long-lived server
    // (bridged AI tools, the data tools, a plugin's own on `mcp:ready`) runs
    // through the interceptor slot. `start()` attaches only the stdio
    // transport, so its calls are stamped `stdio`; their principal is the key
    // the plugin bound, resolved at the call.
    routeToolCallsThrough(this.mcpServer, {
      transport: 'stdio',
      interceptor: () => this.toolInterceptor,
      principal: async () => {
        const resolve = runtimeStdioPrincipals.get(this);
        return resolve ? toolCallPrincipalOf(await resolve()) : EMPTY_TOOL_CALL_PRINCIPAL;
      },
      logger: this.config.logger,
    });
  }

  /** The underlying McpServer instance (for advanced use cases). */
  get server(): McpServer {
    return this.mcpServer;
  }

  /** Whether the server is currently connected and running. */
  get isStarted(): boolean {
    return this.started;
  }

  // ── Tool-call interceptor ──────────────────────────────────────

  /**
   * [#31605] Install the interceptor every MCP tool call passes through, on
   * both transports and every registration path (see
   * {@link McpToolInterceptor} for the allow / deny / replace contract).
   * Single slot: installing replaces any previous interceptor. Read at each
   * call, so it applies to tools already registered and to every later
   * per-request server.
   *
   * Neutral: the runtime holds no policy. With none installed, every tool call
   * runs exactly as it did before this seam existed.
   */
  setToolInterceptor(interceptor: McpToolInterceptor): void {
    this.toolInterceptor = interceptor;
  }

  /** [#31605] Remove the installed tool-call interceptor, if any. */
  clearToolInterceptor(): void {
    this.toolInterceptor = undefined;
  }

  /** [#31605] Whether a tool-call interceptor is installed. */
  hasToolInterceptor(): boolean {
    return this.toolInterceptor !== undefined;
  }

  // ── Tool Bridge ────────────────────────────────────────────────

  /**
   * Bridge all tools from the ToolRegistry to MCP tools.
   *
   * Each registered tool becomes an MCP tool with the same name, description
   * and declared arguments: `AIToolDefinition.parameters` is JSON Schema, and
   * {@link toolInputSchema} converts it into the Zod schema the SDK requires
   * for `inputSchema`. Its safety annotations come from what the definition
   * declares — see {@link safetyAnnotations}. The handler delegates to the
   * ToolRegistry's execute path.
   *
   * [#31605] Once the plugin has bound the stdio principal
   * ({@link setRuntimeStdioPrincipal}), each call resolves it and passes it as
   * the registry's execution context — the key's user as `actor` — so a
   * registry runs the tool as that user and a governed one sees an actor. The
   * principal is resolved per call (ADR-0101: a revoked key stops working on
   * the next call), and a key that no longer resolves refuses the call. A
   * runtime with no principal bound calls `execute(call)` with one argument,
   * as before.
   */
  bridgeTools(toolRegistry: ToolRegistry): void {
    const tools = toolRegistry.getAll();
    const logger = this.config.logger;
    const execute = async (call: ToolCallPart): Promise<ToolExecutionResult> => {
      const resolvePrincipal = runtimeStdioPrincipals.get(this);
      if (!resolvePrincipal) return toolRegistry.execute(call);
      return toolRegistry.execute(call, toolExecutionContextOf(await resolvePrincipal()));
    };

    let bridged = 0;
    for (const tool of tools) {
      // [#31836] One name, one tool: a name the native data tools already hold
      // is theirs (see {@link yieldBridgedTool} for the rule and the other order).
      if (this.nativeToolNames.has(tool.name)) {
        logNativeToolServed(logger, tool.name);
        continue;
      }
      // The long-lived (stdio) bridge: the registry's own `execute`, with the
      // stdio principal as its context once one is bound — the registration
      // body is the one [#26464] moved out of this class so the HTTP
      // authoring bridge could share it.
      this.bridgedTools.set(tool.name, registerToolFromDefinition(this.mcpServer, tool, execute, logger));
      bridged++;
    }

    logger?.info(`[MCP] Bridged ${bridged} tools from ToolRegistry`);
  }

  /**
   * [#31836] Give a name the AI tool registry bridged over to the native data
   * tool about to register under it.
   *
   * The rule, for any name both sources offer on the long-lived server: the
   * NATIVE data tool is served and the bridged one is not. It is the tool HTTP
   * serves under that name — {@link handleHttpRequest} builds its tool set
   * from the data bridge and never bridges the AI registry — so one name is
   * one tool on both doors, and it is the one that carries the MCP grant and
   * scope checks. The rule holds whichever of {@link bridgeTools} and
   * {@link bridgeDataTools} runs first: `bridgeTools` skips a name already
   * native, and `bridgeDataTools` removes a bridged tool before its native
   * namesake registers. Either way the skip is one `debug` line naming the
   * tool and its source; never a boot failure and never a second
   * registration under the name (the SDK refuses one by throwing).
   */
  /**
   * [ADR-0160 D8] Whether this long-lived server registers a tool of this
   * name now: a native data tool ({@link bridgeDataTools}) or one bridged from
   * the AI registry ({@link bridgeTools}). Read by {@link bridgePrompts}, so a
   * host bridges its tools before its prompts (`plugin.ts` does).
   */
  private servesTool(name: string): boolean {
    return this.nativeToolNames.has(name) || this.bridgedTools.has(name);
  }

  private yieldBridgedTool(name: string): void {
    const bridged = this.bridgedTools.get(name);
    if (!bridged) return;
    bridged.remove();
    this.bridgedTools.delete(name);
    logNativeToolServed(this.config.logger, name);
  }

  /**
   * [#8034] Bridge a principal-bound {@link McpDataBridge} onto the LONG-LIVED
   * server — the object-CRUD tools, plus the business-action pair when the
   * bridge carries that seam.
   *
   * This is the stdio counterpart of what {@link handleHttpRequest} does per
   * request, and it exists because that per-request call used to be the ONLY
   * one. `registerObjectTools` / `registerActionTools` were reachable from
   * nowhere else, so the long-lived server's entire tool surface was whatever
   * {@link bridgeTools} found in the AI service's function-calling
   * `ToolRegistry` — a DIFFERENT surface, empty on any app that registers no AI
   * tools. The stdio transport therefore served zero tools while advertising
   * the `tools` capability, and every `tools/list` / `tools/call` answered
   * `-32601 Method not found`. Both transports now register through the one
   * {@link wireBridgeTools} composition.
   *
   * Ordering: call this BEFORE {@link start}. Tool registration is also what
   * declares the `tools` capability (see the constructor), and the SDK refuses
   * to register capabilities once a transport is attached. The plugin bridges
   * everything ahead of `start()` for exactly that reason.
   *
   * Not called for a host that has no principal to bind: no bridge means no
   * tools registered and no `tools` capability advertised, which is the honest
   * report rather than an empty promise (ADR-0076 D12).
   *
   * @returns the tool names registered, for the caller's boot log.
   */
  bridgeDataTools(
    bridge: McpDataBridge & Partial<McpActionBridge>,
    toolOptions?: RegisterObjectToolsOptions & RegisterActionToolsOptions,
  ): string[] {
    // [#31836] Each native registration first takes its name back from a tool
    // the AI registry bridged (see {@link yieldBridgedTool}). The server's own
    // `registerTool` is put back as it was once the composition has run.
    const server = this.mcpServer;
    const registerTool = server.registerTool;
    server.registerTool = ((name: string, ...rest: unknown[]) => {
      this.yieldBridgedTool(name);
      return (registerTool as (...args: unknown[]) => RegisteredTool).call(server, name, ...rest);
    }) as typeof server.registerTool;
    let registered: string[];
    try {
      registered = wireBridgeTools(server, bridge, withFaultLogger(toolOptions, this.config.logger));
    } finally {
      server.registerTool = registerTool;
    }
    for (const name of registered) this.nativeToolNames.add(name);
    this.config.logger?.info(
      `[MCP] Bridged ${registered.length} data tools (${registered.join(', ')})`,
    );
    return registered;
  }

  // ── Resource Bridge ────────────────────────────────────────────

  /**
   * Bridge metadata service and data engine to MCP resources.
   *
   * Exposes:
   * - `objectstack://objects` — List all data objects
   * - `objectstack://objects/{objectName}` — Get object schema
   * - `objectstack://objects/{objectName}/records/{recordId}` — Get a specific record
   * - `objectstack://metadata/types` — List all metadata types
   *
   * [#25245] The two object resources read the view this runtime's host gave
   * (`setRuntimeObjectView`, package-internal), at each read; without one they
   * read `metadataService`, as before. [#34995] Labels are served as that view
   * serves them: the stdio host's view is localized as the object tools are
   * (`servedLocaleObjectView`, `stdio-data-bridge.ts`), so the two builders
   * below translate nothing themselves.
   */
  bridgeResources(
    metadataService: IMetadataService,
    getRecord?: (objectName: string, recordId: string) => Promise<Record<string, unknown> | null>,
  ): void {
    const logger = this.config.logger;
    const objects = (): McpObjectView => runtimeObjectViews.get(this) ?? metadataService;
    let resourceCount = 0;

    // ── Static resource: List all objects ──
    this.mcpServer.registerResource(
      'object_list',
      'objectstack://objects',
      {
        description: 'List all data objects (tables) in the ObjectStack instance',
        mimeType: 'application/json',
      },
      async () =>
        // [#6504] The completeness of the count lives in the builder — see
        // {@link buildObjectListResource}.
        buildObjectListResource(metadataService, logger, objects()),
    );
    resourceCount++;

    // ── Template resource: Object schema ──
    this.mcpServer.registerResource(
      'object_schema',
      new ResourceTemplate('objectstack://objects/{objectName}', { list: undefined }),
      {
        description: 'Get the full schema of a specific data object including fields and features',
        mimeType: 'application/json',
      },
      async (_uri, variables) =>
        // [#6055] Outage vs. miss lives in the builder — see
        // {@link buildObjectSchemaResource}.
        buildObjectSchemaResource(metadataService, String(variables.objectName), logger, objects()),
    );
    resourceCount++;

    // ── Template resource: Record by ID ──
    // The ONE resource that reads ROW data, so it MUST run under a principal
    // (ADR-0101): the caller supplies a principal-bound reader that applies
    // RLS/FLS/tenant (e.g. `ql.find(obj, { where: { id }, context })`). Without
    // one, the resource is NOT registered — there is deliberately no unscoped
    // fallback. The long-lived stdio server reaches this only after the plugin
    // resolved `OS_MCP_STDIO_API_KEY` to an identity; the reader re-resolves per
    // call, so a revoked/expired key stops working on the next read.
    if (getRecord) {
      this.mcpServer.registerResource(
        'record_by_id',
        new ResourceTemplate('objectstack://objects/{objectName}/records/{recordId}', { list: undefined }),
        {
          description: 'Get a specific record by ID from a data object (under the caller\'s permissions and row-level security)',
          mimeType: 'application/json',
        },
        async (_uri, variables) => {
          const objectName = String(variables.objectName);
          const recordId = String(variables.recordId);

          try {
            const record = await getRecord(objectName, recordId);

            if (!record) {
              return {
                contents: [{
                  uri: `objectstack://objects/${objectName}/records/${recordId}`,
                  mimeType: 'application/json',
                  text: JSON.stringify({ error: `Record "${recordId}" not found in "${objectName}"` }),
                }],
              };
            }

            return {
              contents: [{
                uri: `objectstack://objects/${objectName}/records/${recordId}`,
                mimeType: 'application/json',
                text: JSON.stringify(record),
              }],
            };
          } catch (err) {
            // [#23509] A coded refusal carries its ADR-0112 `code` (and its
            // `status`, when it has one) beside the sentence, so a client reads
            // the code it branches on. A held owner's key is refused here "with
            // the same code" (ruling C′ item 1) as on REST. The members are
            // ADDED to the body, in the `{ error, code, status }` vocabulary
            // the two sibling resources above already answer with (#6055,
            // #6504). `error` stays a string, so a client that tells a refusal
            // from a row by `typeof body.error === 'string'` still does.
            // `details` is withheld, as on the data tools; `errorResultWithCode`
            // in mcp-http-tools.ts says why.
            // [#31246] A coded refusal's `error` is the envelope's sentence,
            // so a sandboxed hook's refusal answers the body's own sentence
            // rather than the runner's wrapper naming the hook, as the tools do.
            // [#31270] A throw with NO code answers what the record data tools
            // answer since #31218: the `/api/v1/data` door's answer
            // (`dataDoorAnswerOf`, the door's own `mapDataError`), in the same
            // members, so `code` and `status` now appear on a code-less throw
            // too. A sandboxed hook's abort is `HOOK_ABORTED` with the inner
            // sentence; a fault (a bare `Error`, a crash) is the sanitised 500,
            // its thrown text withheld from the client and logged once, as the
            // door logs it.
            // [#31273, #31341] …and so does a coded throw the door answers as a
            // fault, not a refusal (`dataDoorRefusalEnvelope`): a driver's own
            // code (`SQLITE_BUSY`), or a declared 5xx, whose code and status
            // are kept and whose sentence is withheld unless `refusal: true`.
            const uri = `objectstack://objects/${objectName}/records/${recordId}`;
            const envelope = dataDoorRefusalEnvelope(err, objectName);
            let body: { error: string; code?: string; status?: number; declaredCode?: string; userMessage?: string };
            if (envelope) {
              // [#31407] …with the door's `declaredCode` / `userMessage` beside
              // a coded refusal, as the record data tools serve them.
              body = {
                error: envelope.message,
                code: envelope.code,
                ...(envelope.status !== undefined ? { status: envelope.status } : {}),
                ...(envelope.declaredCode !== undefined ? { declaredCode: envelope.declaredCode } : {}),
                ...(envelope.userMessage !== undefined ? { userMessage: envelope.userMessage } : {}),
              };
            } else {
              const door = dataDoorAnswerOf(err, objectName);
              if (isServerFault(door.status)) {
                logServerFault({
                  status: door.status,
                  error: err,
                  ...(door.code !== undefined ? { code: door.code } : {}),
                  request: { method: 'resources/read', path: uri },
                }, logger);
              }
              // [#31373] …and the door's `declaredCode` / `userMessage`, after
              // `status`, when it serves them, as the record data tools do.
              body = {
                error: door.message,
                ...(door.code !== undefined ? { code: door.code } : {}),
                status: door.status,
                ...(door.declaredCode !== undefined ? { declaredCode: door.declaredCode } : {}),
                ...(door.userMessage !== undefined ? { userMessage: door.userMessage } : {}),
              };
            }
            return {
              contents: [{
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(body),
              }],
            };
          }
        },
      );
      resourceCount++;
    }

    // ── Static resource: Metadata types ──
    if (metadataService.getRegisteredTypes) {
      this.mcpServer.registerResource(
        'metadata_types',
        'objectstack://metadata/types',
        {
          description: 'List all registered metadata types (object, app, view, agent, tool, etc.)',
          mimeType: 'application/json',
        },
        async () => {
          const types = await metadataService.getRegisteredTypes!();
          return {
            contents: [{
              uri: 'objectstack://metadata/types',
              mimeType: 'application/json',
              text: JSON.stringify({ types, totalCount: types.length }),
            }],
          };
        },
      );
      resourceCount++;
    }

    logger?.info(`[MCP] Bridged ${resourceCount} resource endpoints`);
  }

  // ── Prompt Bridge ──────────────────────────────────────────────

  /**
   * Bridge registered agents **and authored skills** to MCP prompts.
   *
   * Two prompt families land here:
   *
   * 1. `agent_prompt` — one dynamic prompt that loads an agent's system prompt
   *    by name, with optional UI context (objectName, recordId, viewName).
   *    Advertised only on a boot that holds an agent (#28940).
   * 2. One prompt per authored `skill` that carries `instructions` (#3905).
   *    This is the open distribution's consumer for skill metadata: a tenant
   *    writes `*.skill.ts`, and its instructions become a prompt any MCP client
   *    connected to this server can list and fetch. See `skill-prompts.ts` for
   *    why only the instructions half projects.
   *
   * The skill **list** is a snapshot taken here (the stdio transport registers
   * prompts with the SDK, which owns `prompts/list` for this server); each
   * prompt's **body** is re-read from metadata at `prompts/get` time, so an
   * edited skill serves fresh text without a restart. The HTTP transport builds
   * its server per request and is live on both — see {@link handleHttpRequest}.
   *
   * [#8328] `mergedRead` is the protocol layer's overlay-aware listing (see
   * {@link McpMergedMetadataRead}). When the host can supply it, the skill read
   * goes through it so a runtime `PUT /api/v1/meta/skill/<name>` reaches this
   * surface; without it the read is the pre-#8328 one, unchanged. It is a
   * parameter rather than something resolved in here because this runtime is
   * handed its collaborators and holds no service registry of its own — the
   * assembly that knows both services wires them together (`plugin.ts`).
   *
   * ⚠️ This bridges the **long-lived** server only — the one the stdio
   * transport serves. The HTTP surface at `/api/v1/mcp` builds a fresh server
   * per request from a bridge the RUNTIME supplies
   * (`packages/runtime/src/domains/mcp.ts` → `buildMcpBridge`), and its
   * `listSkills` is a separate read that this parameter cannot reach. Both
   * surfaces have to be pointed at the merged read to close #8328; this one is
   * the half that lives in this package.
   */
  async bridgePrompts(
    metadataService: IMetadataService,
    mergedRead?: McpMergedMetadataRead,
    /**
     * [ADR-0150 D6] The manifest namespace of an installed package, by its id:
     * what a package-held skill's prompt name is derived from (`NS-NAME`).
     * Agent faces derived from it are unreachable on `agent_prompt`, which
     * serves only the platform's own agents. Omitted, every face is the
     * item's bare name.
     */
    packageNamespace?: (packageId: string) => string | undefined,
    /**
     * [ADR-0150 D3 step 2, ADR-0160 D8] A package's resolution closure, which a
     * package-held skill's `context` resolves through
     * (`McpSkillBridge.packageResolutionClosure`). Omitted, such a skill
     * resolves only its own package's pack.
     */
    packageResolutionClosure?: (packageId: string) => ReadonlySet<string>,
  ): Promise<void> {
    const logger = this.config.logger;

    // [#28940] Declared IS served, the rule the skill projection below already
    // follows: `agent_prompt` is advertised only when this boot holds an agent
    // that can answer it, [#41064] one of the platform's own enabled agents,
    // the only kind it serves. Before this it was registered unconditionally, so a
    // boot with no agent (the open framework registers none) listed a prompt
    // whose every get was a SUCCESSFUL result reading `Error: Agent "X" not
    // found`, text an MCP client hands its model as instructions. The roster is
    // a snapshot taken here, at the same moment as the skill list and for the
    // same reason: this server's `prompts/list` belongs to the SDK and is fixed
    // once the transport attaches. A roster read that cannot say (degraded, or
    // it threw) keeps the prompt, which then answers the honest #6055 outage
    // text at get time.
    // [#31514] Through the protocol where the host has both its reads, the
    // metadata service otherwise: one decision ({@link agentReadOf}) that the
    // get below takes too.
    const agentRead = agentReadOf(mergedRead);
    const roster = await readAgentRoster(metadataService, agentRead, packageNamespace);
    const agents = roster.state === 'agents' ? roster.agents : [];
    if (roster.state === 'none') {
      logger?.info(
        '[MCP] agent_prompt not advertised — this boot registers no agent it serves, so nothing could answer it. '
          + 'It serves only the platform\'s own enabled agents, and is listed on a boot that holds at least one.',
      );
    } else {
      if (roster.state === 'unknown') {
        logger?.warn(
          '[MCP] agent_prompt advertised without knowing whether any agent exists — the agent metadata '
            + 'could not be fully read, so its argument names no agent and a get answers '
            + 'SERVICE_UNAVAILABLE while the read stays down. '
            + 'Fix: check the loaders behind the metadata service (datasource connection, credentials, table).',
          { errors: roster.errors },
        );
      }
      // [ADR-0150 D6, Q3] A face two agents derive is refused at every get
      // (`buildAgentPromptResult`); said once here, naming both, so the author
      // learns it at boot rather than from a client.
      for (const [face, holders] of groupByFace(agents)) {
        if (holders.length > 1) logger?.warn(`[MCP] ${duplicateAgentFaceMessage(face, holders)}`);
      }
      // A dynamic prompt that loads the named agent at call time.
      this.mcpServer.registerPrompt(
        'agent_prompt',
        {
          description: 'Load an agent\'s system prompt with optional UI context. ' +
            'Use the agentName argument to select which agent\'s instructions to use.',
          argsSchema: {
            // [#28940] Examples come from the roster, never a fixed pair: see
            // {@link agentNameArgumentDescription}.
            // [ADR-0150 D6] The examples are faces: the names a get resolves
            // to one agent. [#41064] The prompt serves only the platform's own
            // agents, so every face here is a bare name; the `NS-NAME` face of
            // a package's agent is unreachable on this prompt.
            agentName: z.string().describe(
              agentNameArgumentDescription([...new Set(agents.map((agent) => agent.face))]),
            ),
            objectName: z.string().optional().describe('Current object the user is viewing'),
            recordId: z.string().optional().describe('Currently selected record ID'),
            viewName: z.string().optional().describe('Current view name'),
          },
        },
        async (args) =>
          // [#6055] Outage vs. miss lives in the builder — see
          // {@link buildAgentPromptResult}. [#31514] The agent is read through
          // the protocol's by-name read where `agentRead` is the protocol.
          // [ADR-0150 D6] …and by face, against the roster read above.
          buildAgentPromptResult(metadataService, args, logger, agentRead, agents),
      );

      logger?.info('[MCP] Agent prompts bridged');
    }

    // ── Skill metadata → MCP prompts (#3905) ──
    // [#6504] This consumer is a SNAPSHOT, not a mis-describing surface, and is
    // treated accordingly — the per-consumer discipline PR #6051 established,
    // applied rather than a blanket rule. Unlike `objectstack://objects` it
    // publishes no count and makes no completeness claim to any client: what a
    // degraded read costs here is that skills a loader could not be reached for
    // are silently not registered as prompts. There is nobody to tell — the
    // reply this read shapes is the SDK's own `prompts/list`, whose shape this
    // file does not own, and inventing a placeholder prompt to carry the news
    // would put a fabricated entry in a list whose entire purpose is to say
    // what exists.
    //
    // So the verdict goes to the operator, at `warn`: a functional degradation
    // (the prompt surface is visibly smaller than it should be), not a
    // durability one, which is the level AGENTS.md → "Degradation log levels"
    // prescribes. What makes it worth saying at all is the snapshot's LIFETIME:
    // the stdio transport takes this list once at bridge time, so an outage
    // during boot leaves the prompt surface short until the server is
    // restarted, long after the loader heals. The HTTP transport rebuilds per
    // request and self-heals — the line says which one the reader is looking at.
    let skillListVerdict: { degraded: boolean; errors: string[] } = { degraded: false, errors: [] };
    const skillBridge: McpSkillBridge = {
      ...(packageNamespace ? { packageNamespace } : {}),
      ...(packageResolutionClosure ? { packageResolutionClosure } : {}),
      // [ADR-0160 D8] The packs a skill's `context` resolves against: the
      // merged listing, the one the stdio bridge's `get_record_context` reads
      // its packs from, so the face a prompt hands on is one the tool selects.
      // Only where THIS server registers `get_record_context` (natively or
      // bridged from the AI registry), read now: without the listing no skill
      // resolves a pack, so none lists the record argument and none carries
      // the line telling the model to call a tool this server does not serve.
      // This door has no general binding filter (that is #37609); this is the
      // one tool the platform's own line names. The HTTP bridge gates the same
      // member on its record-context seam (`packages/runtime/src/domains/mcp.ts`).
      ...(this.servesTool(GET_RECORD_CONTEXT_TOOL_NAME)
        ? { listContextPacks: async () => (await mergedDiagnosedList(metadataService, mergedRead, 'ai_context')).items }
        : {}),
      listSkills: async () => {
        // The verdict of the READ, recorded as the read happens. `listSkills`
        // is also the per-call re-read behind each registered prompt's body, so
        // this is deliberately last-read-wins rather than boot-only: the
        // snapshot check below runs immediately after its own call.
        //
        // [#8328] Through the merged read when this host has one — the whole
        // point of the re-read above is that an edited skill serves fresh text,
        // and a runtime meta PUT is the edit that never arrived.
        const read = await mergedDiagnosedList(metadataService, mergedRead, 'skill');
        skillListVerdict = { degraded: read.degraded, errors: read.errors };
        return read.items;
      },
    };

    let skills: Awaited<ReturnType<typeof listSkillPrompts>>;
    try {
      skills = await listSkillPrompts(skillBridge);
    } catch (err) {
      // A metadata service that cannot list this type is not a boot failure —
      // the server keeps its tools, resources and agent prompt.
      const message = err instanceof Error ? err.message : String(err);
      logger?.warn(`[MCP] Could not read skill metadata for the prompt surface: ${message}`);
      return;
    }

    // [#6504] The read ANSWERED, and the answer is known-short. Before this the
    // two outcomes were indistinguishable from here: `list('skill')` resolves
    // an array whether every loader answered or one of them was down, so a
    // partial prompt surface was bridged with the same single `info` line a
    // complete one gets.
    if (skillListVerdict.degraded) {
      logger?.warn(
        '[MCP] skill prompt list is INCOMPLETE — the metadata service could not be fully read, so skills '
          + 'held by the unreadable loader(s) are missing from this surface. They are missing, NOT undeclared: '
          + 'an MCP client listing prompts now sees fewer than this environment declares. '
          + 'The stdio transport takes this list once at bridge time, so it stays short until the server is '
          + 'restarted, even after the loader recovers; the HTTP transport rebuilds per request and self-heals. '
          + 'Fix: check the loaders behind the metadata service (datasource connection, credentials, table).',
        { readable: skills.length, errors: skillListVerdict.errors },
      );
    }

    // [ADR-0150 D6] One prompt per FACE, never per skill name: two packages'
    // skills of one name are two faces (`NS-NAME`). A face two skills derive
    // is registered once, as the refusal every get of it answers, and said
    // here, naming both; neither skill is served under it, and neither is
    // dropped from the list.
    let bridged = 0;
    const registeredNames = new Set<string>(roster.state === 'none' ? [] : ['agent_prompt']);
    for (const entry of skillPromptFaces(skills)) {
      if (entry.face === 'agent_prompt') {
        // The one reserved name on this surface. Never silently dropped: the
        // author is told which skill collided and what it costs them.
        logger?.warn(
          `[MCP] Skill "${entry.face}" is not exposed as a prompt — that name is reserved by the built-in agent prompt. Rename the skill to make its instructions reachable over MCP.`,
        );
        continue;
      }
      if (entry.prompts.length > 1) logger?.warn(`[MCP] ${duplicateSkillFaceMessage(entry)}`);
      const listed = skillPromptListEntry(entry);
      // [ADR-0160 D8] A skill whose `context` resolved to a pack at this
      // snapshot lists the record argument; the SDK hands a get its value.
      const recordArgument = listed.arguments ? skillPromptRecordArgument() : undefined;
      const serve = async (args?: Record<string, unknown>) => {
        // Re-read at call time so an edited skill serves fresh instructions.
        // One read: the projection and the withdrawal check below see the same rows.
        const rows = (await skillBridge.listSkills()) ?? [];
        const lookup = lookupSkillPrompt(
          await listSkillPrompts({ ...skillBridge, listSkills: async () => rows }),
          entry.face,
        );
        if (lookup.status === 'refused') throw skillPromptRefusalError(lookup);
        if (lookup.status === 'found') return skillPromptResult(lookup.prompt, args);
        if (entry.prompts.length === 1) {
          // [#34167] Withdrawn since the snapshot (`mcpPrompt: false`):
          // answered as the SDK answers a name it never registered. This
          // server's list is a boot snapshot and keeps the name until
          // restart; the get stops serving it at once.
          if (skillPromptWithdrawn(rows, entry.prompts[0])) {
            throw new McpError(ErrorCode.InvalidParams, `Prompt ${entry.face} not found`);
          }
          // Gone since the snapshot: the snapshot's one skill, as before.
          return skillPromptResult(entry.prompts[0], args);
        }
        throw skillPromptRefusalError({
          status: 'refused',
          message: duplicateSkillFaceMessage(entry),
          candidates: entry.prompts.map((p) => p.face),
        });
      };
      const config = {
        ...(listed.title ? { title: listed.title } : {}),
        ...(listed.description ? { description: listed.description } : {}),
      };
      if (recordArgument) {
        this.mcpServer.registerPrompt(
          entry.face,
          {
            ...config,
            argsSchema: {
              [SKILL_PROMPT_RECORD_ARGUMENT]: z.string().optional().describe(recordArgument.description),
            },
          },
          async (args) => serve(args),
        );
      } else {
        this.mcpServer.registerPrompt(entry.face, config, async () => serve());
      }
      registeredNames.add(entry.face);
      bridged++;
    }

    // [ADR-0150 D5] The bare skill name a client fetched a package's skill by
    // before faces were derived keeps answering while one holder has it, and a
    // bare name two packages hold is refused naming both faces — the get the
    // HTTP transport serves (`lookupSkillPrompt`). The SDK owns this server's
    // `prompts/get` and answers only registered names, so the bare name is
    // routed ahead of it, never registered: the list names faces only.
    if (skills.some((skill: SkillPrompt) => skill.face !== skill.name)) {
      routeBareSkillPromptNames(this.mcpServer, registeredNames, () => listSkillPrompts(skillBridge));
    }

    logger?.info(`[MCP] Bridged ${bridged} skill prompts`);
  }

  // ── Lifecycle ──────────────────────────────────────────────────

  /**
   * Start the MCP server with the configured transport.
   *
   * For stdio transport, this connects to process stdin/stdout.
   */
  async start(): Promise<void> {
    if (this.started) return;

    const logger = this.config.logger;

    if (this.config.transport === 'stdio') {
      // [#7915] stdin as usual, stdout through the transport's OWN channel to
      // the real stream. A host that boots this plugin must keep its banners
      // and kernel logs off stdout (the framing is newline-delimited JSON), and
      // the only way to move every writer at once is to intercept
      // `process.stdout.write` — which would swallow these frames too. See
      // protocol-stdout.ts for why the transport claims the channel itself
      // rather than being handed one.
      this.transport = new StdioServerTransport(process.stdin, protocolStdout());
      await this.mcpServer.connect(this.transport);
      // [#7645] The transport now OWNS this process's stdin — so make sure it
      // is actually flowing. `StdioServerTransport.start()` only attaches a
      // `data` listener, and Node auto-switches a stream to flowing mode on
      // that listener ONLY while `readableFlowing` is still `null`. Once
      // something has explicitly called `pause()`, the flag is `false` and a
      // later `data` listener does NOT resume it: the listener is attached,
      // `bytesRead` stays 0, and the server is started-but-permanently-deaf.
      //
      // That is not hypothetical. Under `objectstack serve`, oclif's argument
      // parser reads stdin for any positional arg the user did not supply
      // (`tryStdin` → `createInterface({input: process.stdin})`, aborted after
      // 10 ms), and `Interface.close()` calls `stdin.pause()`. `serve` declares
      // an optional `config` positional, so `os serve --dev` (no path) left
      // stdin paused and EVERY `initialize` / `tools/list` / `resources/read`
      // timed out with zero bytes on stdout — while the same command WITH the
      // path (parser never touches stdin) answered fine. Measured both ways.
      //
      // The resume lives here rather than in the CLI because the pause is not
      // oclif-specific: any host that touched stdin before `start()` (a
      // readline prompt, a supervisor, an embedding process) leaves it paused,
      // and every one of them yields the same silent deafness. This is the one
      // place that knows a long-lived stdio transport was just attached.
      //
      // Resumed AFTER `connect()` on purpose: `connect()` attaches the
      // transport's `data` listener, so no byte can flow before there is a
      // reader for it.
      if (typeof process !== 'undefined' && typeof process.stdin?.resume === 'function') {
        process.stdin.resume();
      }
      this.started = true;
      logger?.info(`[MCP] Server started (transport: stdio, name: ${this.config.name})`);
    } else {
      // HTTP is served per-request via `handleHttpRequest()` (mounted by the
      // runtime dispatcher at `/api/v1/mcp`), not through a long-lived
      // `connect()` like stdio — so there is nothing to start here.
      logger?.info('[MCP] HTTP transport ready (served per-request at /api/v1/mcp).');
    }
  }

  /**
   * Stop the MCP server and disconnect the transport.
   */
  async stop(): Promise<void> {
    if (!this.started) return;

    await this.mcpServer.close();
    this.transport = undefined;
    this.started = false;
    this.config.logger?.info('[MCP] Server stopped');
  }

  /**
   * Render the portable Agent Skill (`SKILL.md`) for this environment
   * (ADR-0036 Amendment C: ONE generic skill, schema discovered live).
   *
   * Exposed on the runtime so HTTP hosts can serve it (`GET /api/v1/mcp/skill`
   * in the runtime dispatcher) without depending on `@objectstack/mcp` —
   * they duck-call this through the registered `'mcp'` service, mirroring
   * how `handleHttpRequest` is reached.
   */
  renderSkill(options?: RenderSkillOptions): string {
    return renderSkillMarkdown(options);
  }

  // ── HTTP (Streamable HTTP) transport ───────────────────────────

  /**
   * Handle one MCP request over the **Streamable HTTP** transport (Web Standard
   * `Request`/`Response`), the network-reachable surface for external agents.
   *
   * Stateless by design: a fresh {@link McpServer} + transport is built per
   * request (the SDK-recommended pattern for stateless HTTP — it avoids any
   * cross-request session/request-id collision and keeps each call isolated).
   * So it serves POST alone: GET (a server-initiated SSE stream), DELETE (a
   * session end) and every other verb answer `405` with `Allow: POST` (#25759).
   * The tool set is the object-CRUD bridge plus — when the bridge can resolve
   * the framework's action mechanism — the business-action tools
   * (`list_actions` / `run_action`, and `resume_run` when the bridge can
   * resume a paused run, #15705), all bound to the **caller's principal**
   * via `bridge`; the runtime wires that bridge to the existing permission +
   * RLS path, so an external agent can never exceed the key's authority.
   *
   * The internal AI/authoring `ToolRegistry` the stdio transport bridges is
   * NOT reachable from here by default. [#26464] A host may inject an authoring
   * registry for the request (`opts.authoring`); its tools are registered only
   * when the token's grant names `metadata:write` (cloud ADR-0112, the
   * maintainer's 2026-10-27 ruling), through {@link registerAuthoringTools},
   * which also stamps the door provenance on every call into it. A request
   * without that scope — including the undefined grant of an API key or a
   * session — serves exactly the native tools above, as before.
   *
   * **Prompts (#3905).** When the bridge can also read this environment's
   * `skill` metadata (`listSkills`), the server additionally serves the MCP
   * `prompts` primitive: every authored skill that carries `instructions`
   * becomes a prompt the client can `prompts/list` and `prompts/get`, unless
   * it binds a tool this request's server does not serve (#32767: a `data:read`
   * token is not offered a playbook for tools it cannot call). The
   * projection is read from the SAME per-request, environment-scoped bridge the
   * tools use — never from server-held state — so a multi-tenant host cannot
   * serve one environment's skills to another. A bridge without `listSkills`
   * does not declare the capability at all (graceful degradation, as with the
   * action tools).
   *
   * @param request    The inbound Web `Request` (headers/method/url).
   * @param opts.bridge       Principal-bound data (+ optional action / skill) accessor (required to expose tools).
   * @param opts.parsedBody   Pre-parsed JSON-RPC body (the dispatcher already read it).
   * @param opts.authInfo     Optional auth info forwarded to message handlers.
   * @param opts.toolOptions  Tool exposure options (system objects, query limits, the token's `grantedScopes`).
   * @param opts.authoring    [#26464] The host's authoring registry plus the token principal and environment
   *                          that become each call's provenance; registered only for a `metadata:write` grant.
   *                          [#31022] Its optional `instructions` answer `initialize` under that same grant;
   *                          [#32766] its optional `dataOnlyInstructions` answer it under every other grant.
   * @param opts.caller       [#31605] The `ExecutionContext` the host admitted this request as and the
   *                          environment it dispatched it for: the principal a tool-call interceptor reads
   *                          for every call on this request. Read only when an interceptor is installed.
   */
  async handleHttpRequest(
    request: Request,
    opts: {
      bridge?: McpDataBridge & Partial<McpActionBridge> & Partial<McpSkillBridge>;
      parsedBody?: unknown;
      authInfo?: unknown;
      toolOptions?: RegisterObjectToolsOptions & RegisterActionToolsOptions;
      authoring?: McpAuthoringInjection;
      caller?: McpHttpCaller;
    } = {},
  ): Promise<Response> {
    // [#25759] This transport answers POST and nothing else. It is stateless
    // (no session id) and the per-request server is closed in `finally`, so it
    // can hold no server-initiated SSE stream and has no session to end:
    //  - GET used to reach the SDK's `handleGetRequest`, which answered `200
    //    text/event-stream` and then lost the stream when `finally` closed the
    //    server. The client read a dropped stream and opened another one, 2–3
    //    times a second for as long as a session stayed connected. The Streamable
    //    HTTP transport gives a server with no GET stream one answer: `405`, and
    //    the SDK client then stops opening one (`client/streamableHttp.js`
    //    treats 405 on GET as "this server offers no stream").
    //  - DELETE ends a session. The SDK client sends it only for a session id
    //    the server issued, and this server never issues one; the transport
    //    lets a server that does not end sessions answer `405`.
    // Every other verb was a 405 already, with an `Allow` that named GET and
    // DELETE. All of them are answered here, before a server is built, so a
    // refused verb pays for no tool registration.
    if (request.method !== 'POST') {
      return methodNotAllowedResponse();
    }

    // The prompt surface is wired by capability, like the action tools: a
    // bridge that cannot read skill metadata gets no `prompts` capability and
    // no handlers, rather than a capability that answers nothing.
    const skillBridge =
      opts.bridge && typeof opts.bridge.listSkills === 'function'
        ? (opts.bridge as McpSkillBridge)
        : undefined;

    // Fresh, isolated server per request (stateless).
    // [#29135] The same seam as the long-lived server: malformed params answer -32602.
    const server = createPlatformMcpServer(
      { name: this.config.name, version: this.config.version },
      {
        // [#8034] `tools` is DERIVED, exactly as on the long-lived server:
        // `registerObjectTools` declares it when it registers the first tool,
        // so a request that supplies no bridge (or a grant that registers
        // nothing) now advertises no tool capability instead of advertising one
        // and answering `-32601` — which is what the two "registers nothing"
        // pins in this package already describe in their titles.
        //
        // `prompts` STAYS hand-declared and is not the same case:
        // `registerSkillPrompts` installs LOW-LEVEL request handlers so the
        // list can be read at call time, and `Server.setRequestHandler` refuses
        // a handler whose capability was not declared first. Here the
        // declaration is what makes the handlers installable, and it is gated
        // on the seam actually being there — declared IS served.
        capabilities: { ...(skillBridge ? { prompts: {} } : {}) },
        // [#31022] A host's per-request instructions ride the authoring
        // injection and are read under the grant that admits the family
        // (`hostInstructions`), so a request the family does not register
        // for — a `data:read` token, a key, a session — never sees them.
        // [#32766] Such a request reads the injection's
        // `dataOnlyInstructions` instead; without one, it gets the configured
        // or default text.
        // [#34686] The default carries the selection rule where this request
        // registers both dataset tools (the gate `registerDatasetTools` reads)
        // and the skills install line; host and configured texts are unchanged.
        instructions:
          hostInstructions(opts.authoring, opts.toolOptions?.grantedScopes) ??
          this.config.instructions ??
          openServerInstructions(
            datasetToolsServed(opts.bridge, opts.toolOptions),
            authoringToolsServed(opts.authoring, opts.toolOptions?.grantedScopes),
            // [#35442] The answer-order rule, where both doc tools register.
            {
              served: packageDocToolsServed(opts.bridge, opts.toolOptions),
              definitionReader: definitionReaderServed(opts.authoring, opts.toolOptions?.grantedScopes),
            },
            // [#38363] The pointer to get_current_user, where it registers.
            currentUserToolServed(opts.bridge, opts.toolOptions),
          ),
      },
    );

    // [#31605] Before any tool registers on this request's server. The
    // principal is projected from the host's `caller` alone — `request` is not
    // in reach of it, so no header can name another user, client, organization
    // or environment — once per request, and only if an interceptor asks.
    const caller = opts.caller;
    let callerPrincipal: McpToolCallPrincipal | undefined;
    routeToolCallsThrough(server, {
      transport: 'http',
      interceptor: () => this.toolInterceptor,
      principal: () => (callerPrincipal ??= toolCallPrincipalOf(caller?.executionContext, caller?.environmentId)),
      logger: this.config.logger,
    });

    if (skillBridge) {
      registerSkillPrompts(server, skillBridge, this.config.logger ? { logger: this.config.logger } : {});
    }

    if (opts.bridge) {
      // [#8034] The SAME composition the long-lived server uses in
      // {@link bridgeDataTools} — including the by-capability action wiring
      // that used to be open-coded here. Two transports, one call site.
      wireBridgeTools(server, opts.bridge, withFaultLogger(opts.toolOptions, this.config.logger));
    }

    if (opts.authoring) {
      // [#26464] The host's authoring family, behind `metadata:write`. The
      // grant is read from the same `toolOptions.grantedScopes` the native
      // families read, and the provenance from `opts.authoring` alone — the
      // `request` is deliberately not passed, so nothing it carries can reach
      // a tool's context.
      registerAuthoringTools(server, opts.authoring, opts.toolOptions?.grantedScopes, this.config.logger);
    }

    const transport = new WebStandardStreamableHTTPServerTransport({
      // Stateless: no session id, single request/response.
      sessionIdGenerator: undefined,
      // Return a buffered JSON response (no long-lived SSE) — fits the
      // Worker→container hop without streaming pass-through concerns.
      enableJsonResponse: true,
    });

    await server.connect(transport);
    try {
      // JSON-response mode fully materialises the Response before resolving,
      // so it is safe to close the per-request server in `finally`.
      return await transport.handleRequest(request, {
        parsedBody: opts.parsedBody,
        authInfo: opts.authInfo as any,
      });
    } finally {
      await server.close().catch(() => {});
    }
  }
}
