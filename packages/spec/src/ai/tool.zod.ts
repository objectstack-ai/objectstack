// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { ROUTER_ADDRESSABLE_NAME_MESSAGE, ROUTER_ADDRESSABLE_NAME_PATTERN } from '../kernel/address-grammar';
import { ProtectionSchema } from '../shared/protection.zod';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';

// ==========================================
// Tool Category
// ==========================================

import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';
import { SnakeCaseIdentifierSchema } from '../shared/identifiers.zod';
import {
  MCP_DOOR_TOOL_NAMES,
  PLATFORM_PROVIDED_TOOL_NAMES,
  PLATFORM_TOOL_FAMILY_PREFIXES,
} from '../system/constants/platform-tool-names';

/*
 * REMOVED — `ToolCategorySchema` / `ToolCategory` (#3896 audit close-out).
 *
 * The enum existed to type `tool.category`, which was removed with the other
 * inert authoring keys: nothing ever grouped, filtered or routed tools by it
 * (the only reader was a serializer pass-through). With the key gone the
 * exported enum had zero consumers — `action.zod.ts` deliberately keeps its
 * own INLINE copy of the vocabulary rather than importing this one, and says
 * so. Removing rather than orphaning per the #3950 precedent: an exported
 * schema with no consumer is read as a capability by whoever finds it.
 */

// ==========================================
// Tool Schema
// ==========================================

/**
 * Keys `ToolSchema`'s shape does not declare, each with the prescription its
 * strict refusal carries (`strictObject`'s `guidance` slot, which takes any
 * undeclared key). Most rows are keys REMOVED from the shape; `effect` is not
 * one of those but a policy key that has not joined yet (its row says so).
 * The rejection carries the upgrade
 * prescription, because the parse error is the one channel every consumer bumping
 * `@objectstack/spec` is guaranteed to hit (pattern of `object.zod.ts`'s
 * `UNKNOWN_KEY_GUIDANCE`, ADR-0049 enforce-or-remove). A key retired in place is
 * a `retiredKey()` tombstone in the shape instead, never a row here.
 */
const TOOL_RETIRED_KEY_GUIDANCE: Record<string, string> = {
  permissions:
    '`tool.permissions` was removed in @objectstack/spec 17.0.0 (audit close-out) — it ' +
    'promised a capability gate on tool invocation that nothing ever enforced: the key is not ' +
    'part of AIToolDefinition and no execution path read it, so a tool "requiring" capabilities ' +
    'ran for everyone. Delete the key. To gate what a tool can DO, gate the underlying action ' +
    '(`action.requiredPermissions`, ADR-0066) or the object it touches (permission sets) — those ' +
    'are the checks the middleware actually runs.',
  active:
    '`tool.active` was removed in @objectstack/spec 17.0.0 (audit close-out) — ' +
    '`active: false` read as "withdrawn" but withdrew nothing: AIToolDefinition has no such ' +
    'field, ToolRegistry.getAll() returns everything, and the tool kept reaching the LLM tool ' +
    'set and `POST /ai/tools/:name/execute` kept running it (unlike agent.active / skill.active, ' +
    'which ARE enforced). Delete the key. To withdraw a tool, remove it from the skills/agents ' +
    'that reference it.',
  category:
    '`tool.category` was removed in @objectstack/spec 17.0.0 (audit close-out) — nothing ' +
    'groups, filters or routes tools by it; the only reader was a serializer pass-through. ' +
    'Delete the key. Organizational grouping belongs in the skill that carries the tool.',
  builtIn:
    '`tool.builtIn` was removed in @objectstack/spec 17.0.0 (audit close-out) — no ' +
    'runtime branches on it; it never affected registration, selection or execution. Delete ' +
    'the key.',
  // [ADR-0109 amendment, "Policy fields"; ADR-0049] Not a removed key but one
  // that has not joined yet: `effect` joins `ToolSchema` with the tool-record
  // door that reads it, never before, so until then the strict parse refuses
  // it here with the reason rather than with the generic retired-key line.
  effect:
    '`tool.effect` is not part of the tool record yet: a policy key joins the schema together ' +
    'with the code that enforces it, and no tool record runs in this release, so nothing would ' +
    'read it. Delete the key. To have an action\'s AI calls confirmed by a person, set that ' +
    'action\'s own `ai.requiresConfirmation: true`.',
  // TENSE FOLLOWS ENFORCEMENT — and it is promoted here (#17487), because the
  // trigger the old note named has arrived. The door that performs the refusal
  // landed with #15942: `actionConfirmationRefusal`, called pre-dispatch by
  // `invokeBusinessAction` in `packages/runtime/src/action-execution.ts`. The
  // hedge this entry used to carry ("the declaration is the contract, not yet
  // the behaviour … setting the flag does NOT stop an unconfirmed call") now
  // DENIES a door that exists, and denies it in the dangerous direction: an
  // author who reads it concludes the safety flag is inert and stops setting it,
  // losing the gate at the moment it starts working.
  //
  // The prescription below therefore states the refusal in the present tense AND
  // states the door's two BOUNDS with it. Over-claiming here is the same ADR-0049
  // defect with the sign flipped, so the bounds are the ones that door's own
  // docblock declares and nothing wider. `ai/tool-confirmation-prescription-tense.pin.test.ts`
  // ties this text to that function, so neither half can move alone again.
  //
  // [ADR-0151 D3 rule 3] The first bound carries the account rule: an AI
  // service account never confirms for itself, so the gate refuses it at every
  // door, REST included; the REST carve-out holds for every other caller (a
  // person, or an agent with `onBehalfOf`). The one place REST reads the
  // `ai.exposed` opt-in (ADR-0151 Non-goals, `flowStartRefusal` rule 2 in
  // `packages/runtime/src/flow-start-admission.ts`) asks for the opt-in alone,
  // never a confirmation, so the bound names that pair and keeps REST outside
  // this gate for every other caller.
  //
  // [#33690 / #34209] The member half follows the amended contract: a person
  // confirms through the hand-off, and `run_action` / `resume_run` refuse the
  // caller's `confirm` at their input (maintainer ruling 6909355256), so this
  // prescription teaches no `confirm: true` retry. It names the member only to
  // say it is refused.
  //
  // The ids stay in this comment and out of the string: `check:doc-authoring`
  // reds on an internal tracker id inside a customer-facing prescription.
  requiresConfirmation:
    '`tool.requiresConfirmation` was removed from @objectstack/spec in the 16.x line ' +
    '(ADR-0033 §2) — it never had a consumer, and a SAFETY flag that is merely ' +
    'accepted is false compliance: authors set it on destructive tools believing the ' +
    'call would pause, and nothing ever did. No execution path read it — not the LLM ' +
    'tool set (a tool reaches the model as name/description/parameters only), not ' +
    '`ToolRegistry.execute`, not `POST /ai/tools/:name/execute`, and not the MCP bridge ' +
    '(which derives `destructiveHint` from a hardcoded name list). Delete the key. For a ' +
    'REAL gate on a destructive operation, put it behind an action and set ' +
    '`action.ai.requiresConfirmation: true` — the flag the platform\'s confirmation ' +
    'CONTRACT is written against (`AI_ACTION_CONFIRMATION_CAPABILITY`, ' +
    '`@objectstack/spec/contracts`), and that contract is ENFORCED: a person confirms, ' +
    'never the agent. On the MCP `run_action` and `resume_run` tools a call on an action ' +
    'declaring the flag runs only once the person the caller acts for confirms it: in ' +
    'the client, when the client supports elicitation and the connection can carry the ' +
    'question (accept runs the call; decline, dismissal or no answer in time refuses it ' +
    'with `ACTION_CONFIRMATION_REQUIRED`), and in the app otherwise: the call does not ' +
    'run, it is handed to the person, who approves or rejects it there, and the tool ' +
    'answers `status: "pending_confirmation"` with a pending id; a server with no ' +
    'pending-confirmation service refuses it with `ACTION_CONFIRMATION_REQUIRED` (428), ' +
    'and the person performs the action in the app. The agent cannot confirm for the ' +
    'person: `confirm: true` is an unverifiable caller claim, and those two tools refuse ' +
    'any call that carries the member, on every action, so a client resends without it. ' +
    'Two BOUNDS to read before you rely on it. (1) The enforced set is the doors that ask ' +
    'every action for the author\'s `ai.exposed` opt-in — today the action door reached ' +
    'from the MCP `run_action` and `resume_run` tools. REST `/actions` reads `ai.exposed` ' +
    'in one case only (an AI service account starting a `type: \'flow\'` action whose ' +
    'flow declares `runAs: \'system\'` needs the opt-in there), and that check asks for ' +
    'the opt-in alone, not a confirmation; for a person\'s call REST `/actions` sits ' +
    'OUTSIDE this gate, so a human in front of that route is still yours to arrange. An ' +
    'AI service account (an agent acting for itself, not on a person\'s behalf) does not ' +
    'confirm an action for itself: it is refused at every action door, REST `/actions` ' +
    'included, whatever its request carries, and a person runs the action. (2) Only the ' +
    'author\'s declared `ai.requiresConfirmation: true` asks the person: the wider listing ' +
    'heuristic that reports `requiresConfirmation` for a destructive-looking action ' +
    'ADVISES a client to ask and never gates, and an explicit `false` never gates. For AI ' +
    'metadata mutations the ADR-0033 draft/publish workspace is the gate: nothing is live ' +
    'until a human publishes.',
};

/**
 * The standing history sentence for the tool surface, emitted LAST on every
 * rejection — the shared template's `history` slot.
 *
 * `.strict()` matters more than usual here, and this sentence is why. Removing
 * a key from a NON-strict schema replaces one silent no-op with another: the
 * author keeps writing `requiresConfirmation: true`, zod strips it without a
 * word, and the safety flag goes on meaning nothing — the exact "silent strip"
 * ADR-0032 / #1535 closed for objects. Rejecting loudly, with the prescription
 * attached, is what turns the removal into a fix instead of a rename of the
 * problem.
 *
 * ## Why the slot, and why it was empty before (#6805)
 *
 * Until #6805 this file carried a hand-written `$ZodErrorMap` instead of the
 * shared template, and #6416/#6619 recorded the reason it could not fold: the
 * template appends `history` unconditionally (`${message} ${history}`) and this
 * surface emitted no trailing sentence at all. That is a statement about the
 * TEXT, not about the template — the surface has a real history, it simply had
 * never been written down. Writing it is what makes the fold possible, and the
 * fold is what puts `TOOL_RETIRED_KEY_GUIDANCE` — a hand-maintained per-key
 * retirement table, the most rot-prone content the audit exists for — under
 * `alias-integrity.test.ts` for the first time.
 */
const TOOL_STRICT_HISTORY =
  'Until this shape was closed an undeclared key was dropped without a word — the tool '
  + 'still registered and still reached the LLM tool set, minus whatever the key was meant '
  + 'to do (the silent-strip class).';

// ==========================================
// Binding (ADR-0109 amendment, "The `binding` shape")
// ==========================================

/**
 * The one value of the current-user reference, `{ context: 'current_user' }`
 * (ADR-0109 amendment, "Not decided by this amendment" point 2, which gives
 * the key to the schema card): the caller the turn runs as, ADR-0068's
 * `current_user`. An object and never a string, so no string constant can be
 * read as it.
 */
const TOOL_BINDING_CONTEXT_VALUES = ['current_user'] as const;

const SCALAR_CONSTANT_RULE =
  'a value of `binding.input` is a scalar constant (a string, number, boolean or null), '
  + "`{ param: 'NAME' }` naming one of the record's own `parameters`, or `{ context: 'current_user' }` "
  + 'for the caller the turn runs as. An object or array constant has no spelling: write the fixed '
  + 'structure inside a flow and bind the flow.';

/**
 * A value of `binding.input`: exactly one of three things (ADR-0109 amendment,
 * "The `binding` shape"). A constant is a scalar; an object or array is one of
 * the two reference forms or it is refused (point 16), so no constant can be
 * read as a reference.
 */
const ToolBindingInputValueSchema = lazySchema(() => z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.object({
    param: z.string().min(1).describe('The name of one of the record\'s own `parameters`: the value the model supplied for it'),
  }).strict(),
  z.object({
    context: z.enum(TOOL_BINDING_CONTEXT_VALUES).describe('`current_user`: the caller the turn runs as (ADR-0068 `current_user`)'),
  }).strict(),
], { error: () => `Invalid binding input value: ${SCALAR_CONSTANT_RULE}` })
  .describe('Where one input of the target comes from: a scalar constant, { param: NAME }, or { context: "current_user" }'));

/**
 * `binding.input`: the target's inputs, each mapped to its source. Its KEYS
 * are not judged at parse: whether a key names a real input of the target,
 * and whether `recordId` is an input a binding may fix or map at all ("Not
 * decided by this amendment" point 17), is the tool-record door's to decide
 * and enforce, since only that door resolves the target. Until it does, any
 * non-empty key parses, `recordId` included, and that is no ruling on it.
 */
const ToolBindingInputSchema = lazySchema(() => z
  .record(z.string().min(1), ToolBindingInputValueSchema)
  .describe('Inputs of the target, each mapped to its source. Holds no expression, template or condition: a mapping that needs one binds a flow'));

/**
 * `{ type: 'action', objectName?, name, input? }` — an action the record's own
 * package declares (A8): `objectName` with `name` for an object-bound action
 * (the action whose shorthand tool is `action_OBJECT__ACTION`), `name` alone
 * for a top-level one. Absent `objectName` means a top-level action and
 * nothing else; a binding is never resolved because one action happens to bear
 * the name.
 */
const ToolActionBindingSchema = lazySchema(() => z.object({
  type: z.literal('action'),
  objectName: z.string().regex(/^[a-z_][a-z0-9_]*$/).optional()
    .describe('The object the action belongs to; omit for a top-level action only (never inferred from a unique name)'),
  name: SnakeCaseIdentifierSchema.describe('The action\'s machine name'),
  input: ToolBindingInputSchema.optional(),
}).strict().describe('Bind to an action of the record\'s own package'));

/** `{ type: 'flow', name, input? }` — a flow the record's own package declares. */
const ToolFlowBindingSchema = lazySchema(() => z.object({
  type: z.literal('flow'),
  name: z.string().regex(ROUTER_ADDRESSABLE_NAME_PATTERN, { message: ROUTER_ADDRESSABLE_NAME_MESSAGE })
    .describe('The flow\'s machine name'),
  input: ToolBindingInputSchema.optional(),
}).strict().describe('Bind to a flow of the record\'s own package'));

const BINDING_FORMS =
  "`binding: { type: 'action', objectName: 'OBJECT', name: 'ACTION' }` (omit `objectName` for a "
  + "top-level action) or `binding: { type: 'flow', name: 'FLOW' }`";

/**
 * The executable a tool record runs (ADR-0109 amendment A4, A8). A binding
 * points; it does not run: the target keeps its own door, authorization and
 * audit. The `connector` form is not part of this release.
 */
const ToolBindingSchema = lazySchema(() => z.discriminatedUnion('type', [
  ToolActionBindingSchema,
  ToolFlowBindingSchema,
], {
  error: (issue) => (issue.code === 'invalid_union'
    ? `A tool record's \`binding.type\` is 'action' or 'flow': write ${BINDING_FORMS}.`
    : undefined),
}).describe('[PLANNED — no tool record runs yet] The action or flow this tool runs: { type: "action", objectName?, name, input? } or { type: "flow", name, input? }. Required on every authored tool record.'));

type ToolBinding = z.input<typeof ToolBindingSchema>;

/**
 * A4's ruled prescription for a record with no binding, "delete it or add
 * `binding`". The ids stay out of the string (`check:doc-authoring`).
 */
const BINDINGLESS_TOOL_PRESCRIPTION =
  'A tool record needs a `binding`: the action or flow it runs. Add '
  + `${BINDING_FORMS}, naming an action or flow of the record's own package — or delete the record. `
  + 'A record without a binding never ran: no executor loads a tool record that names no target.';

/**
 * Whether a record is the platform's own: a record the metadata service's
 * platform registration stamped (`_provenance: 'platform'`, written only by
 * `register(…, { origin: 'platform' })`). Such a record stands outside the
 * authored-record rules below by provenance (A4); the boot mirror of the
 * platform's own tools is meant to be one, once it registers with that origin.
 *
 * Where the stamp is trusted: the doors that store a record strip it (the save
 * door before its parse, every store write but the platform registration) or
 * refuse it (the artifact door); the stack parse refuses it on every tool
 * record a stack carries (`tool-platform-stamp.ts`), so `defineStack`,
 * `os validate` and `os build` never let it waive these rules. A bare parse of
 * one record, `defineTool` included, trusts it: this schema must, or the
 * stored platform rows it exempts would be refused when read back.
 */
function isPlatformToolRecord(record: { _provenance?: unknown }): boolean {
  return record._provenance === 'platform';
}

/** The reserved-name reason for `name`, or `undefined` when the name is the author's to take. */
function reservedToolNameReason(name: string): string | undefined {
  if (PLATFORM_PROVIDED_TOOL_NAMES.has(name)) return 'is the name of a tool the platform registers';
  if (MCP_DOOR_TOOL_NAMES.includes(name)) return 'is the name of a tool the MCP door registers';
  const prefix = PLATFORM_TOOL_FAMILY_PREFIXES.find((p) => name.startsWith(p));
  if (prefix !== undefined) return `starts with \`${prefix}\`, the prefix of the tools the platform materialises from actions`;
  return undefined;
}

/**
 * The cross-key rules of an authored tool record (ADR-0109 amendment A4, A8,
 * "The `binding` shape", "Not decided by this amendment" point 1).
 */
function refineToolRecord(
  record: {
    name: string;
    objectName?: string;
    parameters: Record<string, unknown>;
    binding?: ToolBinding;
    _provenance?: unknown;
  },
  ctx: z.RefinementCtx,
): void {
  const platform = isPlatformToolRecord(record);
  const binding = record.binding;

  if (binding === undefined) {
    if (!platform) ctx.addIssue({ code: 'custom', path: ['binding'], message: BINDINGLESS_TOOL_PRESCRIPTION });
  }

  if (!platform) {
    const reason = reservedToolNameReason(record.name);
    if (reason !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['name'],
        message:
          `Tool record name '${record.name}' ${reason}: a record under it would answer in that tool's place. `
          + 'Choose a name of your own.',
      });
    }
  }

  // Point 1: the record-level `objectName` is never a second place to write the
  // target's object. On an `action` binding it must say what the binding says.
  if (record.objectName !== undefined && binding?.type === 'action' && binding.objectName !== record.objectName) {
    ctx.addIssue({
      code: 'custom',
      path: ['objectName'],
      message:
        `\`objectName\` is '${record.objectName}' but \`binding.objectName\` is `
        + `${binding.objectName === undefined ? 'absent, which binds a top-level action' : `'${binding.objectName}'`}: `
        + 'the binding names the target, and the record-level key only labels the tool. Write '
        + `\`binding.objectName: '${record.objectName}'\`, or remove the record-level \`objectName\`.`,
    });
  }

  // `{ param: NAME }` names one of the record's own parameters.
  if (binding?.input !== undefined) {
    const properties = record.parameters.properties;
    const declared = properties !== null && typeof properties === 'object' && !Array.isArray(properties)
      ? Object.keys(properties)
      : [];
    for (const [key, value] of Object.entries(binding.input)) {
      if (value === null || typeof value !== 'object' || !('param' in value)) continue;
      if (declared.includes(value.param)) continue;
      ctx.addIssue({
        code: 'custom',
        path: ['binding', 'input', key, 'param'],
        message:
          `\`binding.input.${key}\` maps the parameter '${value.param}', which \`parameters.properties\` does not declare `
          + `(${declared.length === 0 ? 'it declares none' : `it declares ${declared.map((p) => `'${p}'`).join(', ')}`}). `
          + 'Declare the parameter, or map a declared one.',
      });
    }
  }
}

/**
 * Tool Schema
 *
 * First-class metadata definition for an AI-callable tool.
 * Tools are the atomic units of AI capability — each tool
 * represents a single, well-defined operation with strict
 * parameter validation via JSON Schema.
 *
 * Aligned with Salesforce Agentforce, Microsoft Copilot Studio,
 * and ServiceNow Now Assist metadata patterns.
 *
 * @example
 * ```ts
 * const tool = defineTool({
 *   name: 'create_case',
 *   label: 'Create Support Case',
 *   description: 'Creates a new support case record',
 *   parameters: {
 *     type: 'object',
 *     properties: {
 *       subject: { type: 'string', description: 'Case subject' },
 *       priority: { type: 'string', enum: ['low', 'medium', 'high'] },
 *     },
 *     required: ['subject'],
 *   },
 *   binding: {
 *     type: 'action',
 *     objectName: 'support_case',
 *     name: 'open_case',
 *     input: { subject: { param: 'subject' }, origin: 'ai' },
 *   },
 * });
 * ```
 *
 * ## `binding` is required on an authored record (ADR-0109 amendment A4)
 *
 * A record names the action or flow it runs, and a record without one is
 * refused at parse with the ruled prescription. The platform's own records —
 * records the metadata service's platform registration stamps
 * `_provenance: 'platform'` — stand outside that rule and the reserved-name
 * rule by provenance; the stack parse refuses the stamp on an authored record
 * ({@link isPlatformToolRecord} says where it is trusted). `defineTool` is the
 * authoring constructor and applies every rule: a platform tool definition is
 * not built through it. No tool
 * record runs yet: the tool-record door that resolves a binding is the next
 * card of ADR-0109's M2, and until it ships the describe text below keeps
 * saying so (A1, "Docs follow the runtime").
 *
 * `effect` and `requiresConfirmation` are absent (ADR-0049: a policy key ships
 * with the code that reads it, "Policy fields" in the amendment, point 12):
 * the strict parse refuses each until the door that enforces it lands.
 */
export const ToolSchema = lazySchema(() => strictObject({
  surface: 'the tool definition',
  history: TOOL_STRICT_HISTORY,
  guidance: TOOL_RETIRED_KEY_GUIDANCE,
}, {
  /** Machine name (snake_case, globally unique) */
  name: z.string().regex(ROUTER_ADDRESSABLE_NAME_PATTERN, { message: ROUTER_ADDRESSABLE_NAME_MESSAGE }).describe('Tool unique identifier (snake_case)'),

  /** Human-readable display name */
  label: z.string().describe('Tool display name'),

  /** Detailed description for LLM consumption (the model reads this to decide when to call the tool) */
  description: z.string().describe('Tool description for LLM function calling'),

  /**
   * JSON Schema describing the tool input parameters.
   * Must be a valid JSON Schema object. The AI model generates
   * arguments conforming to this schema.
   */
  parameters: z.record(z.string(), z.unknown()).describe('JSON Schema for tool parameters'),

  /**
   * Optional JSON Schema for the tool output.
   *
   * ⚠️ EXPERIMENTAL — NOT ENFORCED. Nothing reads this key on a tool record:
   * an authored `tool` record never becomes a runtime tool definition. Output
   * validation does exist, but it lives on the ACTION — the cloud AI runtime
   * validates an action's result against `action.ai.outputSchema` and withholds
   * one that does not conform. Steer authors there.
   */
  outputSchema: z.record(z.string(), z.unknown()).optional().describe('[EXPERIMENTAL — not enforced] JSON Schema for tool output; nothing reads it on a tool record — declare it as `ai.outputSchema` on the action, where the cloud AI runtime validates the action result against it.'),

  /**
   * Associated object name, shown with the tool (Studio's tool preview renders
   * it). Display only: the target's object is `binding.objectName` (A8), and
   * on an `action` binding the two must agree, so this key is never a second
   * place to write the object ("Not decided by this amendment" point 1).
   * @example 'support_case'
   */
  objectName: z.string().regex(/^[a-z_][a-z0-9_]*$/).optional().describe('Object this tool is shown against (snake_case; display only). On an action binding it must equal binding.objectName, which is what names the target.'),

  /**
   * The action or flow the tool runs (ADR-0109 amendment A4, A8). Required on
   * an authored record: the parse refuses a record without one
   * ({@link refineToolRecord}). Optional in the shape only because the
   * platform's own records (stamped by the metadata service's platform
   * registration) carry none and stand outside the rule by provenance.
   */
  binding: ToolBindingSchema.optional(),

  // `category`, `permissions`, `active` and `builtIn` were REMOVED by the
  // 2026-07 #3896 security-audit close-out — all four were authorable and
  // inert, and two were misleading in the dangerous direction: `permissions`
  // promised a capability gate on invocation that nothing enforced, and
  // `active: false` read as "withdrawn" while the tool kept reaching the LLM
  // set and `POST /ai/tools/:name/execute` kept running it. The `.strict()`
  // parse rejects each with its prescription (TOOL_RETIRED_KEY_GUIDANCE); the
  // `tool-inert-authoring-keys-removed` conversion that stripped them from
  // authored sources was a ≤16.x kit and retired on #25767 — the prescription
  // is the surviving route.
  /**
   * ADR-0010 §3.7 — Package-level protection envelope. Package
   * authors declare lock policy here, in a code package's source;
   * the loader translates it into the private `_lock` envelope at
   * registration time and strips this block. The metadata API's
   * save door does not translate it and refuses it (`400
   * VALIDATION_ERROR`), so that door never stores it. See
   * `shared/protection.zod.ts`.
   */
  protection: ProtectionSchema.optional().describe(
    'Package author protection block — lock policy for this tool.',
  ),

  // ADR-0010 — runtime protection envelope (internal — set by loader).
  ...MetadataProtectionFields,

}).superRefine(refineToolRecord).describe('AI tool definition. [READ-ONLY PROJECTION — not an execution entry point] Authoring a tool as metadata does NOT make it runnable: this schema has no `implementation`/`handler` field and no framework executor loads a metadata-authored tool. The runtime executes a separately-registered `AIToolDefinition` (cloud `@objectstack/service-ai`); tool metadata is a one-way projection for App Studio/discovery. Do not expect a hand-authored tool to run in the open edition. Every authored record names the action or flow it will run in `binding` (required); nothing resolves a binding yet.'));

export type Tool = z.input<typeof ToolSchema>;

// ==========================================
// Factory
// ==========================================

/**
 * Type-safe factory for creating AI tool metadata definitions.
 *
 * Validates the config at creation time using Zod `.parse()`.
 *
 * @example
 * ```ts
 * const tool = defineTool({
 *   name: 'query_orders',
 *   label: 'Query Orders',
 *   description: 'Search and filter customer orders',
 *   parameters: {
 *     type: 'object',
 *     properties: {
 *       customerId: { type: 'string' },
 *       status: { type: 'string', enum: ['pending', 'shipped', 'delivered'] },
 *     },
 *     required: ['customerId'],
 *   },
 *   binding: {
 *     type: 'flow',
 *     name: 'search_orders',
 *     input: { customer_id: { param: 'customerId' }, status: { param: 'status' } },
 *   },
 * });
 * ```
 */
export function defineTool(config: z.input<typeof ToolSchema>): Tool {
  return ToolSchema.parse(config);
}
