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
 * Keys REMOVED from `ToolSchema`'s shape — the rejection carries the upgrade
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
 *   objectName: 'support_case',
 * });
 * ```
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
   * Associated object name (when the tool operates on a specific data object).
   * @example 'support_case'
   */
  objectName: z.string().regex(/^[a-z_][a-z0-9_]*$/).optional().describe('Target object name (snake_case)'),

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

}).describe('AI tool definition. [READ-ONLY PROJECTION — not an execution entry point] Authoring a tool as metadata does NOT make it runnable: this schema has no `implementation`/`handler` field and no framework executor loads a metadata-authored tool. The runtime executes a separately-registered `AIToolDefinition` (cloud `@objectstack/service-ai`); tool metadata is a one-way projection for App Studio/discovery. Do not expect a hand-authored tool to run in the open edition.'));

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
 * });
 * ```
 */
export function defineTool(config: z.input<typeof ToolSchema>): Tool {
  return ToolSchema.parse(config);
}
