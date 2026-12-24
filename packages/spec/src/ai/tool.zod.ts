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
 * undeclared key). Every row is a key REMOVED from the shape. The two policy
 * keys that were refused here until their reader landed, `effect` and
 * `requiresConfirmation`, have joined the shape with the tool-record door that
 * enforces them (ADR-0109 amendment, "Policy fields"), so their rows are gone:
 * a declared key never reaches this map. The rejection carries the upgrade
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
};

/**
 * The standing history sentence for the tool surface, emitted LAST on every
 * rejection — the shared template's `history` slot.
 *
 * `.strict()` matters more than usual here, and this sentence is why. Removing
 * a key from a NON-strict schema replaces one silent no-op with another: the
 * author keeps writing a removed key (`permissions: [...]`, a capability gate),
 * zod strips it without a word, and the gate goes on meaning nothing — the
 * exact "silent strip"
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
}).describe('The action or flow this tool runs: { type: "action", objectName?, name, input? } or { type: "flow", name, input? }. Required on every authored tool record.'));

type ToolBinding = z.input<typeof ToolBindingSchema>;

/**
 * A4's ruled prescription for a record with no binding, "delete it or add
 * `binding`". The ids stay out of the string (`check:doc-authoring`).
 */
const BINDINGLESS_TOOL_PRESCRIPTION =
  'A tool record needs a `binding`: the action or flow it runs. Add '
  + `${BINDING_FORMS}, naming an action or flow of the record's own package — or delete the record. `
  + 'A record without a binding never ran: no executor loads a tool record that names no target.';

// ==========================================
// Policy fields (ADR-0109 amendment, "Policy fields, and the day each is enforced")
// ==========================================

/**
 * `effect`: whether a call of the tool can change anything. Read by the
 * tool-record door on a `flow` binding, where a flow declares neither an AI
 * opt-in nor an effect of its own, so the record's key is the confirmation
 * rule's only input: a `write` call waits for the asking person's
 * confirmation. Required on a `flow` binding (ADR-0109 amendment, "Policy
 * fields": "`effect` is required on a record whose binding is of type
 * `flow`"); a reader that still meets a flow-bound record without it (a row
 * stored before the requirement) treats the call as `write`.
 */
const TOOL_EFFECT_VALUES = ['read', 'write'] as const;

const TOOL_EFFECT_VALUE_RULE =
  "`effect` is 'read' (a call changes nothing, so a flow of the record's own package runs without asking) "
  + "or 'write' (every call waits for the asking person's confirmation).";

/**
 * [ADR-0109 amendment, "Policy fields"] On an `action` binding no rule reads
 * `effect`: the action door asks the action's own flag, and G-b confirms a
 * customer-opened call whatever the key says. The amendment's rule for that
 * case: with no reader there, the key is refused on an `action` binding.
 */
const EFFECT_ON_ACTION_BINDING =
  '`effect` is read on a flow binding only. On an action binding nothing reads it: the action door asks '
  + "the action's own `ai.requiresConfirmation` on every call, and a call a customization opened is "
  + 'confirmed whatever the record says. Delete the key. To have every call of this tool confirmed by a '
  + "person, set the record's own `requiresConfirmation: true` (or the action's `ai.requiresConfirmation: true`).";

/**
 * [ADR-0109 amendment, "Policy fields"] `effect` is required on a record whose
 * binding is of type `flow`: a flow declares no effect of its own, so the
 * author says whether a call can change anything, never a silent default.
 */
const EFFECT_REQUIRED_ON_FLOW_BINDING =
  "A tool record bound to a flow declares `effect`: a flow states no effect of its own, so the record's "
  + "key decides whether a call waits for the asking person's confirmation. Add `effect: 'write'` when the "
  + "flow can change anything (every call is confirmed), or `effect: 'read'` when it only reads (a flow of "
  + "the record's own package then runs without asking).";

const POLICY_KEY_WITHOUT_BINDING = (key: string) =>
  `\`${key}\` is read by the tool-record door, which runs a record through its \`binding\`, and this record `
  + 'has none: nothing would read the key. Delete it.';

/**
 * [ADR-0109 amendment, "Not decided by this amendment" point 5] The record's
 * own key tightens, and is never parsed and ignored. `true` is its one value:
 * `false` would lower nothing, since an action's own `ai.requiresConfirmation`
 * (A9 G-a), a customer-opened call (G-b) and a flow-bound `write` are
 * confirmed whatever the record says.
 */
const REQUIRES_CONFIRMATION_RULE =
  "`requiresConfirmation` only asks for a confirmation: `true` has the asking person confirm every call "
  + "of this tool, and an AI service account cannot use it. `false` would lower nothing (an action's own "
  + '`ai.requiresConfirmation`, a tool a customization opened, and a flow-bound call that is not '
  + "`effect: 'read'` are confirmed whatever the record says), so omit the key instead of writing `false`.";

/**
 * Whether a record is the platform's own: a record the metadata service's
 * platform registration stamped (`_provenance: 'platform'`, written only by
 * `register(…, { origin: 'platform' })`). Such a record stands outside the
 * authored-record rules below by provenance (A4); the boot mirror of the
 * platform's own tools is one: it registers with that origin.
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
 * "The `binding` shape", "Policy fields", "Not decided by this amendment"
 * point 1).
 */
function refineToolRecord(
  record: {
    name: string;
    objectName?: string;
    parameters: Record<string, unknown>;
    binding?: ToolBinding;
    effect?: string;
    requiresConfirmation?: boolean;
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

  // ["Policy fields"] `effect` is read on a flow binding only, and required
  // there; the record's own `requiresConfirmation` on either binding. Neither
  // is read on a record with no binding, which the door never runs.
  if (record.effect === undefined && binding?.type === 'flow') {
    ctx.addIssue({ code: 'custom', path: ['effect'], message: EFFECT_REQUIRED_ON_FLOW_BINDING });
  }
  if (record.effect !== undefined && binding?.type !== 'flow') {
    ctx.addIssue({
      code: 'custom',
      path: ['effect'],
      message: binding?.type === 'action' ? EFFECT_ON_ACTION_BINDING : POLICY_KEY_WITHOUT_BINDING('effect'),
    });
  }
  if (record.requiresConfirmation !== undefined && binding === undefined) {
    ctx.addIssue({ code: 'custom', path: ['requiresConfirmation'], message: POLICY_KEY_WITHOUT_BINDING('requiresConfirmation') });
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
 * not built through it.
 *
 * ## Where a record runs (ADR-0109 amendment A1, A12)
 *
 * A server that runs the in-product AI service (cloud
 * `@objectstack/service-ai`: hosted environments and the enterprise edition)
 * registers each bound record as a tool of the `ask` assistant. Its handler
 * calls the tool-record door (`dispatchToolRecord` in `@objectstack/runtime`),
 * which reads the record live, checks its reach and forwards to the target's
 * own door. A server without that service registers none, so a record runs
 * nothing there; and no record is served over MCP, where an action's own
 * `ai.exposed` decides (A12).
 *
 * ## The policy fields (ADR-0109 amendment, "Policy fields")
 *
 * `effect` and the record's own `requiresConfirmation` ship with the code that
 * enforces them (ADR-0049), the tool-record door
 * (`packages/runtime/src/tool-record-door.ts`). `effect` is required on a
 * `flow` binding and refused on an `action` binding, where nothing reads it;
 * the door still reads a flow-bound record without it (a row stored before
 * the requirement) as `write`. `requiresConfirmation:
 * true` has the asking person confirm every call, on either binding; it only
 * tightens, so `false` is refused. Neither is read on a record with no binding.
 */
export const ToolSchema = lazySchema(() => strictObject({
  surface: 'the tool definition',
  history: TOOL_STRICT_HISTORY,
  guidance: TOOL_RETIRED_KEY_GUIDANCE,
}, {
  /**
   * Machine name (snake_case). Held per package namespace (ADR-0150):
   * packages of two namespaces may each hold the same name, and a by-name
   * read that names no package refuses a name two packages hold,
   * `409 RESOURCE_CONFLICT` naming both.
   */
  name: z.string().regex(ROUTER_ADDRESSABLE_NAME_PATTERN, { message: ROUTER_ADDRESSABLE_NAME_MESSAGE }).describe('Tool identifier (snake_case), unique within its package namespace (ADR-0150)'),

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
   * the tool the AI service registers for a bound record carries its name,
   * description and `parameters`, and not this key. Output validation does
   * exist, but on the ACTION's own generated tool (`action_*`): the cloud AI
   * runtime validates that tool's result against `action.ai.outputSchema` and
   * withholds one that does not conform. A call made through a tool record,
   * one bound to that same action included, is not validated.
   */
  outputSchema: z.record(z.string(), z.unknown()).optional().describe('[EXPERIMENTAL — not enforced] JSON Schema for tool output; nothing reads it on a tool record. `ai.outputSchema` on an action is enforced by the cloud AI runtime on the result of the tool generated from that action (`action_*`), not on a call made through a tool record.'),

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

  /**
   * Whether a call can change anything (ADR-0109 amendment, "Policy fields").
   * Read on a `flow` binding by the tool-record door: a `write` call waits for
   * the asking person's confirmation, a `read` call of a flow of the record's
   * own package runs without asking. Required on a `flow` binding, refused on
   * an `action` binding, where nothing reads it ({@link refineToolRecord});
   * optional in the shape only because which of the two applies is the
   * binding's to say.
   */
  effect: z.enum(TOOL_EFFECT_VALUES, { error: () => TOOL_EFFECT_VALUE_RULE }).optional().describe(
    "Flow binding only: 'read' (a call changes nothing; a flow of the record's own package runs without asking; a base app's flow bound from its customization package is confirmed all the same) or 'write' (every call waits for the asking person's confirmation). Required on a flow binding; refused on an action binding.",
  ),

  /**
   * The asking person confirms every call before it runs (ADR-0109 amendment,
   * "Policy fields"), on either binding, enforced by the tool-record door; an
   * AI service account, which never confirms for itself, cannot use the tool.
   * It only tightens: an action's own `ai.requiresConfirmation` is inherited
   * and a customer-opened call is confirmed whatever this says, so `true` is
   * its one value ("Not decided by this amendment" point 5).
   */
  requiresConfirmation: z.literal(true, { error: () => REQUIRES_CONFIRMATION_RULE }).optional().describe(
    'true: the asking person confirms every call of this tool before it runs, and an AI service account cannot use it. Only tightens: omit it rather than writing false.',
  ),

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

}).superRefine(refineToolRecord).describe('AI tool definition: a tool of the in-product AI assistant that runs the action or flow named in `binding` (required on every authored record). A record holds no code: this schema has no `implementation`/`handler` field. A server with the AI service (cloud `@objectstack/service-ai`: hosted environments and the enterprise edition) offers each bound record to the `ask` assistant and runs it as the asking person; an open-source server without that service runs none. A record is not served over MCP, where `ai.exposed` on the action decides.'));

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
 *   effect: 'read',
 * });
 * ```
 */
export function defineTool(config: z.input<typeof ToolSchema>): Tool {
  return ToolSchema.parse(config);
}
