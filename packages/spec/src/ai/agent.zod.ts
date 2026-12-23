// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { ROUTER_ADDRESSABLE_NAME_MESSAGE, ROUTER_ADDRESSABLE_NAME_PATTERN } from '../kernel/address-grammar';
import { acceptRetiredDefaultResidue, enumWithRetiredValues, retiredKey } from '../shared/retired-key';
import { ProtectionSchema } from '../shared/protection.zod';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { lazySchema } from '../shared/lazy-schema';
import { aiJsonSchemaSlot } from '../shared/ai-json-schema-slot';
import { strictObject } from '../shared/strict-object';
import { requiredOneOf } from '../shared/refinement-projection';
import { EvaluatedExpressionInputSchema } from '../shared/expression.zod';

/**
 * Shared history for this file (#4001).
 *
 * An agent is configuration for something that then behaves autonomously. A
 * dropped key does not stop it — the agent registers, answers, and calls tools,
 * just without the constraint its author wrote. The output looks like a working
 * agent, which is why this surface hides its mistakes better than most.
 */
const AGENT_HISTORY =
  'Until this shape was closed these were dropped silently — the agent still registered '
  + 'and still answered, minus whatever the key was meant to configure or constrain.';

// ── Retired `model.provider` (ADR-0049 enforce-or-remove, #37712) ───────────
//
// The block once declared which provider served the agent — an enum of
// `openai`, `azure_openai`, `anthropic` and `local`. No runtime ever read it:
// the cloud AI runtime, the one runtime that executes agents, applies the
// model name, `temperature` and `maxTokens` and nothing else from this block,
// and the providers a deployment can turn on are its own AI settings
// (`AI_PROVIDERS` in service-settings: `gateway`, `openai`, `anthropic`,
// `google`, …), a list the enum neither matched nor could follow — two of its
// four values name no provider a deployment has. The model name is the one
// choice an agent makes; the deployment resolves it among the providers it
// has turned on. Tombstoned with `retiredKey()`: `tsc` refuses the key and the
// parse answers with this prescription; the ADR-0087 conversion
// `agent-model-provider-removed` deletes it from stored rows and existing
// sources. Module-private and written with `//`: prose the refusal consumes.
const MODEL_PROVIDER_RETIRED =
  '`agent.model.provider` was removed in @objectstack/spec 19.0.0 (ADR-0049 enforce-or-remove) — '
  + 'it never had an effect: no runtime read it, and the provider that serves an agent is chosen by '
  + 'the deployment\'s AI settings, never by the agent. Delete the key. To pin a model, name it in '
  + '`agent.model.model`; the deployment resolves that name among the providers it has turned on, '
  + 'and an agent that names no model runs on the deployment\'s default model. '
  + 'Run `os migrate meta --from 18` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

// The wrong-layer spelling: `provider` written at the agent's top level. It
// used to point at `model.provider`; with that key retired, it carries the
// same answer (the `memory.longTerm` spellings' precedent below).
const AGENT_PROVIDER_SPELLING_RETIRED =
  'there is no provider key on an agent, at the top level or under `model` — the provider that '
  + 'serves an agent is chosen by the deployment\'s AI settings (`agent.model.provider` was '
  + 'removed in @objectstack/spec 19.0.0, ADR-0049 enforce-or-remove). Delete the key; to pin a '
  + 'model, name it in `agent.model.model`.';

// ── Retired `access` and `permissions` (ADR-0049, #40906) ───────────────────
//
// Two per-agent gates: `access`, an allow-list of user ids or positions any one
// of which admitted the caller, and `permissions`, entries the caller had to
// hold ALL of. The maintainer ruled both void (objectstack-ai/cloud#5023,
// 2026-11-26): an agent carries no gate of its own. It acts as the person who
// runs it, so what it reads and changes is what that person's permission sets
// grant, and whether a person may use AI at all is the deployment's setting
// (the AI seat), never a field on the agent. Cloud's chat door stopped
// reading `access` (cloud#5690) and the AI seat stopped riding in
// `permissions` (cloud#5682); no agent the platform ships declares either.
// Tombstoned with `retiredKey()`: `tsc` refuses both keys and the parse
// answers with these prescriptions; the ADR-0087 conversion
// `agent-access-permissions-removed` deletes them from stored rows and
// existing sources. Module-private and written with `//`: prose the refusal
// consumes.
const AGENT_ACCESS_RETIRED =
  '`agent.access` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — an agent '
  + 'carries no gate of its own: no door judges its allow-list. Delete the key. An agent acts as the '
  + 'person who runs it, so it reaches only the records, fields and actions that person\'s permission '
  + 'sets grant; whether a person may use AI at all is the deployment\'s setting, not the agent\'s. '
  + 'Coming from 18.x, start from 18 instead of 19.0. Run `os migrate meta --from 19.0` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const AGENT_PERMISSIONS_RETIRED =
  '`agent.permissions` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — an '
  + 'agent carries no gate of its own: the entries it named are not required of anyone. Delete the '
  + 'key. An agent acts as the person who runs it, so it reaches only the records, fields and actions '
  + 'that person\'s permission sets grant; whether a person may use AI at all is the deployment\'s '
  + 'setting, not the agent\'s. '
  + 'Coming from 18.x, start from 18 instead of 19.0. Run `os migrate meta --from 19.0` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * The spellings that used to be aliases of `access`. They were never accepted
 * (the shape refused them with a rename suggestion), so no source carries
 * them; with their target retired, each is answered with the retirement
 * instead of a rename onto a refused key (the `sharing.allowedDomains`
 * precedent, `ui/sharing.zod.ts`).
 */
const AGENT_ACCESS_ALIAS_RETIRED = (alias: string): string =>
  `\`agent.access\` (which \`${alias}\` aliased) was removed in @objectstack/spec 19.1.0 — an agent `
  + 'carries no gate of its own. Delete the key; an agent acts as the person who runs it, with that '
  + 'person\'s permissions.';

// [#37712] The default the retired `provider` emitted, captured as a literal
// at retirement (`acceptRetiredDefaultResidue`, the #12840 rule for a retired
// DEFAULTED key). Every agent a released 18.x toolchain parsed with a `model`
// block carries `provider: 'openai'` written out although no author wrote it;
// that residue is accepted and stripped, and every other value (the ones an
// author did write) keeps the tombstone's refusal.
const MODEL_PROVIDER_RETIRED_KEY_RESIDUE = { provider: 'openai' } as const;

/**
 * AI Model Configuration
 *
 * The model an agent runs on and its sampling settings. Which provider serves
 * the model is the deployment's choice: `provider` was retired (#37712,
 * ADR-0049) because no runtime ever read it.
 */
export const AIModelConfigSchema = lazySchema(() => acceptRetiredDefaultResidue(strictObject({
  surface: 'this model configuration',
  history: AGENT_HISTORY,
  aliases: {
    modelName: 'model', llm: 'model', deployment: 'model', engine: 'model',
    temp: 'temperature',
    maxOutputTokens: 'maxTokens', max_tokens: 'maxTokens', tokenLimit: 'maxTokens',
    top_p: 'topP', nucleus: 'topP',
  },
}, {
  /**
   * REMOVED (#37712, ADR-0049) — the provider is the deployment's choice, never
   * the agent's; see `MODEL_PROVIDER_RETIRED` above. A tombstone, not a bare
   * delete, so authoring it is a `tsc` error and a parse error that carries
   * the prescription instead of an anonymous unrecognized-key refusal. One
   * value parses: the `'openai'` an 18.x toolchain wrote out is stripped
   * (`MODEL_PROVIDER_RETIRED_KEY_RESIDUE` above); `tsc` refuses it all the same.
   */
  provider: retiredKey(MODEL_PROVIDER_RETIRED),
  model: z.string().optional().describe(
    'Model name (e.g. gpt-4, claude-3-opus). Optional: when absent, the agent runs on the '
    + 'host\'s default model for this environment, so an agent that only tunes sampling '
    + '(e.g. `temperature`) need not name a model.',
  ),
  temperature: z.number().min(0).max(2).default(0.7),
  maxTokens: z.number().optional(),
  topP: z.number().optional(),
}), MODEL_PROVIDER_RETIRED_KEY_RESIDUE));

/*
 * REMOVED — `AIKnowledgeSchema` / `AIKnowledge` (#3896 audit close-out). It
 * typed `agent.knowledge`, which no key below declares any more: the RAG
 * path never read the agent record, so the whole block was a grounding claim
 * nothing enforced. The key's tombstone aged out at protocol 18, so the
 * strict `AgentSchema` refuses it as an unknown key naming the upgrade guide.
 * No conversion for the block's old `topics` spelling is in the chain: the
 * protocol-17 `agent-knowledge-topics-to-sources` rename was absorbed before
 * release into the removal of the whole block (the ABSORBED note in
 * `conversions/entries/17/sharing-rule-access-level-full-to-edit.ts`), so no
 * registry or entry module carries that id and `retired-after.census.json`
 * has no row for it.
 */

// ── Retired structured-output members (ADR-0049 enforce-or-remove) ──────────
//
// Ruling record 5945617233 (letter A, #21277) retired the four members the one
// runtime that executes agents, cloud's AI service, refuses before an agent's
// first turn (`AI_AGENT_STRUCTURED_OUTPUT_UNSUPPORTED`): the `regex`, `grammar`
// and `xml` formats and the `coerce_types` step. Each is a VALUE-level
// retirement (`enumWithRetiredValues`, shared/retired-key.ts): the member left
// its enum, so `tsc` refuses it, and the parse answers it with the
// prescription below instead of zod's anonymous enum message. The ADR-0087
// conversion `agent-structured-output-refused-members-removed`
// (conversions/registry.ts) lists the mechanical edit for existing sources and
// replays it over stored rows. Module-private and written with `//`, never
// `/** */`: prose an enum's error map consumes, not documented surface — an
// export with no reader is a published surface the next narrowing must keep.
const JSON_ONLY_FORMAT_FIX =
  'Structured output is JSON-only. At `agent.structuredOutput.format`, use `json_schema` with a JSON '
  + 'Schema in `schema`, or `json_object` — or delete the `structuredOutput` block if the agent needs '
  + 'no output contract; at `agent.structuredOutput.fallbackFormat`, name one of those two or delete '
  + 'the key. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const STRUCTURED_OUTPUT_FORMAT_RETIRED = {
  regex:
    '`regex` was removed from `StructuredOutputFormat` in @objectstack/spec 17.7.0 (ADR-0049 '
    + 'enforce-or-remove) — no key ever carried the pattern a `regex` answer would be checked '
    + 'against, and the cloud AI runtime refuses an agent that declares it before its first turn. '
    + JSON_ONLY_FORMAT_FIX,
  grammar:
    '`grammar` was removed from `StructuredOutputFormat` in @objectstack/spec 17.7.0 (ADR-0049 '
    + 'enforce-or-remove) — no key ever carried the grammar a `grammar` answer would be checked '
    + 'against, and the cloud AI runtime refuses an agent that declares it before its first turn. '
    + JSON_ONLY_FORMAT_FIX,
  xml:
    '`xml` was removed from `StructuredOutputFormat` in @objectstack/spec 17.7.0 (ADR-0049 '
    + 'enforce-or-remove) — the cloud AI runtime checks a final answer only as JSON, and refuses an '
    + 'agent that declares `xml` before its first turn. '
    + JSON_ONLY_FORMAT_FIX,
} as const;

const COERCE_TYPES_RETIRED =
  '`coerce_types` was removed from `TransformPipelineStep` in @objectstack/spec 17.7.0 (ADR-0049 '
  + 'enforce-or-remove) — there is no coercion engine, and the cloud AI runtime refuses an agent '
  + 'whose `agent.structuredOutput.transformPipeline` lists it before its first turn. Delete the '
  + 'step and declare the exact types in `schema`, so the answer is validated as the model wrote '
  + 'it; `trim`, `parse_json` and `validate` are unchanged. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * Structured Output Format
 *
 * The format an agent's final answer is checked against: JSON only
 * (`json_object` or `json_schema`). The `regex`, `grammar` and `xml` members
 * were retired (ADR-0049) — the runtime refused all three — and are answered
 * at parse with their prescription.
 */
export const StructuredOutputFormatSchema = lazySchema(() => enumWithRetiredValues(
  ['json_object', 'json_schema'],
  STRUCTURED_OUTPUT_FORMAT_RETIRED,
).describe('Output format for structured agent responses (JSON only)'));

/**
 * Transform Pipeline Step
 *
 * Post-processing steps applied to structured output. The `coerce_types` step
 * was retired (ADR-0049) — no coercion engine existed and the runtime refused
 * it — and is answered at parse with its prescription.
 */
export const TransformPipelineStepSchema = lazySchema(() => enumWithRetiredValues(
  ['trim', 'parse_json', 'validate'],
  { coerce_types: COERCE_TYPES_RETIRED },
).describe('Post-processing step for structured output'));

/**
 * Structured Output Configuration
 * Controls how the agent formats and validates its output
 */
export const StructuredOutputConfigSchema = lazySchema(() => strictObject({
  surface: 'this structured-output configuration',
  history: AGENT_HISTORY,
  aliases: {
    type: 'format', outputFormat: 'format',
    jsonSchema: 'schema', responseSchema: 'schema',
    retries: 'maxRetries', maxAttempts: 'maxRetries',
    retryOnFailure: 'retryOnValidationFailure', retry: 'retryOnValidationFailure',
    fallback: 'fallbackFormat',
    pipeline: 'transformPipeline', transforms: 'transformPipeline', postProcess: 'transformPipeline',
  },
}, {
  /** Output format type */
  format: StructuredOutputFormatSchema.describe('Expected output format'),

  /**
   * JSON Schema definition for output validation. The cloud AI runtime
   * compiles it, and its schema reader refuses an untyped subschema that
   * carries a type-scoped keyword (`properties`, `items`, `pattern`,
   * `minimum`, …). The slot refuses the same schemas here, at the subschema's
   * path, through the one factory `action.ai.outputSchema` shares
   * (`shared/ai-json-schema-slot.ts`).
   */
  schema: aiJsonSchemaSlot('structuredOutput.schema').optional().describe(
    'JSON Schema definition for output. An untyped subschema that carries a type-scoped keyword '
    + '(properties, items, pattern, minimum, …) is refused at its path, because the AI runtime\'s '
    + 'schema reader does not check it; declare its "type".',
  ),

  /** Whether to enforce exact schema compliance */
  strict: z.boolean().default(false).describe('Enforce exact schema compliance'),

  /** Retry on validation failure */
  retryOnValidationFailure: z.boolean().default(true).describe('Retry generation when output fails validation'),

  /** Maximum retry attempts */
  maxRetries: z.number().int().min(0).default(3).describe('Maximum retries on validation failure'),

  /**
   * Fallback format. The cloud AI runtime checks the last answer against it
   * once the primary format's retries are spent.
   */
  fallbackFormat: StructuredOutputFormatSchema.optional().describe(
    "Fallback format: once the primary format's retries are spent, the last answer is checked against this format instead",
  ),

  /** Post-processing pipeline steps */
  transformPipeline: z.array(TransformPipelineStepSchema).optional().describe('Post-processing steps applied to output'),
}).describe('Structured output configuration for agent responses'));

export type StructuredOutputFormat = z.input<typeof StructuredOutputFormatSchema>;
export type TransformPipelineStep = z.input<typeof TransformPipelineStepSchema>;
export type StructuredOutputConfig = z.input<typeof StructuredOutputConfigSchema>;
/** Post-parse shape of {@link StructuredOutputConfig} — defaults applied, transforms run (ADR-0122). */
export type StructuredOutputConfigParsed = z.infer<typeof StructuredOutputConfigSchema>;

// ── The agent memory contract (ADR-0049 enforce-or-remove) ──────────────────
//
// Ruling record 5950198150 (letter A′, #20274): the `agent.memory` contract
// states exactly what the runtime honours. The one runtime that executes
// agents, cloud's AI service, enforces long-term memory from `enabled`,
// `maxEntries` and `reflectionInterval`, and refused before an agent's first
// turn (`AI_AGENT_MEMORY_UNSUPPORTED`) the declarations this spec still
// accepted: an enabled `longTerm` missing either number, a `reflectionInterval`
// without an enabled `longTerm`, and a `store` other than its own database
// store — `vector`, the old default, included. Authoring now refuses the same
// declarations, by name, with these prescriptions. Module-private and written
// with `//`, never `/** */`: prose the schema's refusals consume, not
// documented surface.
const LONG_TERM_STORE_RETIRED =
  '`agent.memory.longTerm.store` was removed in @objectstack/spec 17.7.0 (ADR-0049 '
  + 'enforce-or-remove) — the memory store is platform infrastructure, not agent metadata: the '
  + 'cloud AI runtime keeps long-term memory notes in its own database store, and refused the '
  + '`vector` store (the old default) and `redis` before an agent\'s first turn. Delete the key; '
  + 'long-term memory is configured by `enabled`, `maxEntries` and '
  + '`agent.memory.reflectionInterval`, and where the notes are kept is the platform\'s choice. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const LONG_TERM_STORE_SPELLING_RETIRED =
  'there is no storage-backend key on long-term memory — where the notes are kept is the '
  + 'platform\'s choice, not agent metadata (`agent.memory.longTerm.store` was removed in '
  + '@objectstack/spec 17.7.0, ADR-0049 enforce-or-remove). Delete the key.';

const MAX_ENTRIES_REQUIRED =
  '`agent.memory.longTerm.maxEntries` is required when `agent.memory.longTerm.enabled` is '
  + 'true — it is how many distilled notes are kept for each user (the newest are recalled before '
  + 'the first round, and older ones are evicted), and the spec declares no default for it. Declare '
  + 'it as an integer of at least 1, or delete `longTerm` and `reflectionInterval` if the agent '
  + 'needs no long-term memory.';

const REFLECTION_INTERVAL_REQUIRED =
  '`agent.memory.reflectionInterval` is required when `agent.memory.longTerm.enabled` is true — '
  + 'it is how many delivered interactions pass between reflections, and a reflection is what '
  + 'writes a note to long-term memory, so without it nothing is ever remembered; the spec '
  + 'declares no default for it. Declare it as an integer of at least 1, or delete `longTerm` if '
  + 'the agent needs no long-term memory.';

const REFLECTION_INTERVAL_WITHOUT_LONG_TERM =
  '`agent.memory.reflectionInterval` requires `agent.memory.longTerm.enabled: true` — a '
  + 'reflection writes a note to long-term memory, and this agent has none enabled, so the '
  + 'interval would do nothing. Enable long-term memory (`longTerm: { enabled: true, maxEntries: N }`) '
  + 'or delete `reflectionInterval`.';

/**
 * The three refusals of the agent memory contract, each a `custom` issue at
 * the path of the key it names (the house refinement shape —
 * `ai/skill.zod.ts`'s `checkSkillTriggerConditionValueShape`).
 *
 * A refinement on `memory`, not on `longTerm`, because `reflectionInterval` is
 * `longTerm`'s sibling. No default is declared for either number: the runtime
 * adds none, and a spec default would be a number with no measured basis that
 * a later release could only remove by breaking it. It runs only on a body the
 * shape already accepted — an unknown key, a wrong type or the `store`
 * tombstone aborts first — so an author meets one complaint at a time.
 */
function checkAgentMemoryContract(
  memory: { longTerm?: { enabled?: boolean; maxEntries?: number }; reflectionInterval?: number },
  ctx: z.RefinementCtx,
): void {
  const enabled = memory.longTerm?.enabled === true;
  if (enabled) {
    if (memory.longTerm?.maxEntries === undefined) {
      ctx.addIssue({ code: 'custom', path: ['longTerm', 'maxEntries'], message: MAX_ENTRIES_REQUIRED });
    }
    if (memory.reflectionInterval === undefined) {
      ctx.addIssue({ code: 'custom', path: ['reflectionInterval'], message: REFLECTION_INTERVAL_REQUIRED });
    }
    return;
  }
  if (memory.reflectionInterval !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['reflectionInterval'], message: REFLECTION_INTERVAL_WITHOUT_LONG_TERM });
  }
}

/**
 * The role an agent reads as when its author writes none: the wording the
 * Studio create seed has always pre-filled, so a seeded agent and an
 * unwritten one read the same.
 */
export const AGENT_DEFAULT_ROLE = 'A helpful assistant.';

/**
 * The field types a field of an agent's `writeBack` may be (ADR-0164 D6, the
 * Note of 2026-12-16): the plain long-text types of cloud#5023 slice 1, and
 * `number`, `boolean` and single-value `select` since card #41535. Any other
 * type, `html` and `richtext` included, is refused at publish, and so are a
 * multi-value select, a select with no inline options and a number without
 * both a `min` and a `max` (`validateAgentWriteBack`, `@objectstack/lint`).
 */
export const AGENT_WRITE_BACK_FIELD_TYPES = ['text', 'textarea', 'markdown', 'number', 'boolean', 'select'] as const;

/** The most fields one agent's `writeBack` may name (ADR-0164 D6, the Note of 2026-12-16). */
export const AGENT_WRITE_BACK_MAX_FIELDS = 5;

/** The refusal of a `writeBack` that names both `field` and `fields`, or neither. */
export const AGENT_WRITE_BACK_ONE_SPELLING_MESSAGE =
  'A write-back target names its fields one way: `fields` (a list of 1 to '
  + `${AGENT_WRITE_BACK_MAX_FIELDS} entries), or \`field\` (one field, the older spelling of \`fields: [{ field }]\`). `
  + 'Set exactly one of them.';

/** The refusal of a `writeBack.fields` list longer than {@link AGENT_WRITE_BACK_MAX_FIELDS}. */
export const AGENT_WRITE_BACK_TOO_MANY_FIELDS_MESSAGE =
  `A run writes at most ${AGENT_WRITE_BACK_MAX_FIELDS} fields of one record: list at most `
  + `${AGENT_WRITE_BACK_MAX_FIELDS} entries in \`writeBack.fields\`, or split the work between agents.`;

/** One field of a write-back target, as {@link agentWriteBackTargets} reads it. */
export interface AgentWriteBackTarget {
  /** The field of `writeBack.object` a run writes. */
  readonly field: string;
  /** On a select field: the option values a run may write, when the author narrowed them. */
  readonly allowedValues?: readonly string[];
}

/**
 * The fields an agent's `writeBack` names, in order, read the same way
 * whichever spelling the author used: `fields` as written, or the older
 * single `field` as a one-entry list. Safe on any shape (an unparsed body, a
 * stored row): what is not a non-empty field name is left out, and a body with
 * no target reads as `[]`. When a body carries both spellings (which the parse
 * refuses), `fields` is read.
 *
 * Every reader of the target reads it through this one function: the publish
 * gate (`@objectstack/lint`), the record trigger
 * (`@objectstack/trigger-record-change`), Studio's panels and the hosted run
 * executor, so a definition in either spelling means one thing everywhere.
 */
export function agentWriteBackTargets(writeBack: unknown): AgentWriteBackTarget[] {
  if (!writeBack || typeof writeBack !== 'object' || Array.isArray(writeBack)) return [];
  const { field, fields } = writeBack as { field?: unknown; fields?: unknown };
  if (Array.isArray(fields)) {
    const out: AgentWriteBackTarget[] = [];
    for (const entry of fields) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const { field: name, allowedValues } = entry as { field?: unknown; allowedValues?: unknown };
      if (typeof name !== 'string' || name === '') continue;
      const values = Array.isArray(allowedValues)
        ? allowedValues.filter((v): v is string => typeof v === 'string')
        : undefined;
      out.push(values !== undefined ? { field: name, allowedValues: values } : { field: name });
    }
    return out;
  }
  return typeof field === 'string' && field !== '' ? [{ field }] : [];
}

/**
 * [ADR-0165 D1] The saves an agent's `trigger.on` may name: `create` after an
 * insert, `update` after an update, `write` after either. The record-change
 * trigger's own words without the phase: an agent trigger is after-phase only,
 * so a model call never sits in front of a save, and there is no `delete`,
 * because a deleted record has no field to write an answer back to.
 */
export const AGENT_TRIGGER_EVENTS = ['create', 'update', 'write'] as const;

/**
 * AI Agent Schema
 * Definition of an autonomous agent specialized for a domain.
 *
 * The Agent → Skill → Tool three-tier architecture aligns with
 * Salesforce Agentforce, Microsoft Copilot Studio, and ServiceNow
 * Now Assist metadata patterns.
 *
 * - **skills**: THE capability model — an agent references skill names, and
 *   its tool set is exactly the union of those skills' tools (ADR-0064).
 *   There is no direct-tool slot and no global fall-through.
 *
 * @example Agent-Skill Architecture
 * ```ts
 * defineAgent({
 *   name: 'support_tier_1',
 *   label: 'First Line Support',
 *   role: 'Help Desk Assistant',
 *   instructions: 'You are a helpful assistant. Always verify user identity first.',
 *   skills: ['case_management', 'knowledge_search'],
 * });
 * ```
 */
export const AgentSchema = lazySchema(() => strictObject({
  surface: 'this agent',
  history: AGENT_HISTORY,
  aliases: {
    displayName: 'label', title: 'label',
    persona: 'role', systemRole: 'role',
    prompt: 'instructions', systemPrompt: 'instructions', primeDirectives: 'instructions',
    enabled: 'active', isActive: 'active',
    capabilities: 'skills', abilities: 'skills',
    icon: 'avatar', image: 'avatar',
    output: 'structuredOutput', responseFormat: 'structuredOutput',
    limits: 'guardrails', safety: 'guardrails',
  },
  guidance: {
    // ── The two security-shaped removals ──────────────────────────────────
    // Both were dropped rather than tombstoned (see the block below `access`)
    // because at the time there was no rejection to hang a prescription on —
    // the shape was `.strip`, so any tombstone would have been prose in a
    // comment. Closing the shape creates that channel, so they get one now.
    // These are `guidance` rather than `retiredKey` deliberately: both removals
    // are a major behind, and re-declaring a key on the published type a major
    // after deleting it is a worse trade than carrying the sentence here.
    //
    // This is the `skill.permissions` class, which is the class this campaign
    // cares most about: a key that READS as a security control, is not one, and
    // says nothing when you write it. An author who set `visibility: 'private'`
    // believed the agent was hidden. It was listed to everyone, and had been
    // all along.
    //
    // Both sentences used to send the author on to `access` / `permissions`.
    // Those two are retired as well (#40906), so each now says what does
    // decide who an agent serves instead of pointing at a tombstone.
    visibility:
      '`visibility` was removed — it never hid anything. No runtime read it: '
      + 'the chat-access evaluator ignored it and the agent list route did not filter on it, '
      + 'so `private` listed the agent to everyone. Delete it. An agent carries no gate of its '
      + 'own: it acts as the person who runs it, with that person\'s permissions, and whether a '
      + 'person may use AI at all is the deployment\'s setting.',
    tenantId:
      '`tenantId` was removed — it never scoped anything. Tenancy comes from the '
      + 'request context (`resolveAuthzContext`), never from a field on the artifact, so this '
      + 'key did not restrict which tenant could reach the agent. Delete it; an agent acts as '
      + 'the person who runs it, inside that person\'s own organization and permissions.',
    // ── Former aliases of the retired `access` (#40906) ───────────────────
    allowedUsers: AGENT_ACCESS_ALIAS_RETIRED('allowedUsers'),
    users: AGENT_ACCESS_ALIAS_RETIRED('users'),
    audience: AGENT_ACCESS_ALIAS_RETIRED('audience'),
    // ── Wrong-layer pointers ──────────────────────────────────────────────
    temperature: 'model settings live under `model` — write `model: { temperature: … }`',
    // Not a wrong-layer pointer any more (#37712): `model.provider` was retired,
    // so this answers with the retirement's fact instead of steering an author
    // onto the tombstone.
    provider: AGENT_PROVIDER_SPELLING_RETIRED,
    maxTokens:
      'ambiguous at this level — per-request model output is `model.maxTokens`; a budget '
      + 'ceiling for the whole invocation is `guardrails.maxTokensPerInvocation`',
  },
}, {
  /** Identity */
  name: z.string().regex(ROUTER_ADDRESSABLE_NAME_PATTERN, { message: ROUTER_ADDRESSABLE_NAME_MESSAGE }).describe('Agent unique identifier'),
  label: z.string().describe('Agent display name'),
  avatar: z.string().optional(),
  /**
   * The persona shown beside the agent's name in the agent picker. Optional:
   * an agent built in a package without one reads as {@link AGENT_DEFAULT_ROLE},
   * the create seed's own wording, so the output type stays `string` for every
   * reader. Nothing sends it to the model; `instructions` is the prompt.
   */
  role: z.string().default(AGENT_DEFAULT_ROLE).describe(
    `The persona/role (e.g. "Senior Support Engineer"). Optional; defaults to "${AGENT_DEFAULT_ROLE}"`,
  ),
  /**
   * What this agent does, in a sentence or two, for the administrators who
   * choose, review or switch it off. Display text; never part of the prompt.
   */
  description: z.string().optional().describe(
    'What this agent does, for the administrators who choose, review or switch it off (display text, not the prompt)',
  ),

  /** Cognition */
  instructions: z.string().describe('System Prompt / Prime Directives'),
  model: AIModelConfigSchema.optional(),

  /**
   * [REMOVED — #21320] The agent conversation state machine. ADR-0049
   * enforce-or-remove, ruled D (retire) on objectstack-ai/cloud#2569: it was
   * parsed and never read — no runtime in this repository or in cloud moved an
   * agent through a declared state or refused an undeclared transition, and
   * every enforcement design measured there was a subset statechart
   * interpreter beside Flow, the two-engine shape ADR-0020 already rejected.
   * What it reached for is served elsewhere: a phase of a conversation is a
   * skill with its own `instructions` and `tools`, selected by
   * `triggerConditions` (ADR-0064); multi-step process orchestration is a Flow
   * (ADR-0019); a record's status transitions are the `state_machine`
   * validation rule (ADR-0020).
   *
   * Tombstoned rather than deleted, for the two channels `retiredKey()` gives
   * (`shared/retired-key.ts`): `tsc` refuses the key (its input type is
   * `never`), and the parse answers with the prescription rather than a bare
   * unrecognized-key error. This was the last authorable door to the XState
   * `StateMachineSchema` (`automation/state-machine.zod.ts`), which left with
   * it. The ADR-0087 conversion `agent-lifecycle-removed` deletes the key from
   * stored rows and existing sources.
   */
  lifecycle: retiredKey(
    '`agent.lifecycle` was removed in @objectstack/spec 17.7.0 (ADR-0049 enforce-or-remove) — '
    + 'no runtime ever read it: no agent moved through a declared state and no transition was '
    + 'ever refused. Delete the key. A phase of a conversation is a skill with its own '
    + '`instructions` and `tools`, selected by its `triggerConditions` (ADR-0064); multi-step '
    + 'process orchestration is a Flow (ADR-0019); a record\'s status transitions are a '
    + '`state_machine` validation rule on the object (ADR-0020). '
    + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  ),

  /**
   * ADR-0063 §1 / ADR-0064 — the product surface this agent IS. The kernel
   * ships exactly two: `ask` (data product, surface `'ask'`) and `build`
   * (authoring product, surface `'build'`). A skill may only bind to an
   * agent whose surface it matches (`'both'` skills bind to either), and the
   * agent's tool set is the union of those skills' tools — nothing falls
   * through to the global registry. Defaults to `'ask'`.
   */
  surface: z.enum(['ask', 'build']).default('ask').describe(
    "Product surface this agent binds ('ask' | 'build') — ADR-0063 §1",
  ),

  /**
   * Where a run's answer is written (ADR-0164 D6 and its Note of 2026-12-16):
   * one object, and up to {@link AGENT_WRITE_BACK_MAX_FIELDS} of its fields,
   * each of a type in {@link AGENT_WRITE_BACK_FIELD_TYPES}. A run against a
   * record of `object` writes one value into each field, in one write, or
   * nothing.
   *
   * The fields are named one of two ways, exactly one of them: `fields`, a
   * list of `{ field, allowedValues? }`, or `field`, one field name, which is
   * the older spelling of `fields: [{ field }]` and means the same. Read either
   * through {@link agentWriteBackTargets}. `allowedValues` narrows a select
   * field to some of its options.
   *
   * The target is judged at publish (`os validate` / `build` and the metadata
   * publish door, `validateAgentWriteBack`): an object the stack does not
   * have, a field it does not declare, a field of another type, a field named
   * twice, a multi-value select, a select with no inline options, a number
   * without both a `min` and a `max`, and `allowedValues` that are not options
   * of a select are refused with the reason.
   */
  writeBack: strictObject({
    surface: 'this write-back target',
    history: AGENT_HISTORY,
    aliases: { objectName: 'object', fieldName: 'field', targets: 'fields' },
  }, {
    object: z.string().min(1).describe('The object whose records a run writes to'),
    field: z.string().min(1).optional().describe(
      'One field of that object a run writes: the older spelling of fields: [{ field }]. Set this or fields, not both',
    ),
    fields: z.array(strictObject({
      surface: 'this write-back field',
      history: 'This shape is closed from its first release: a key it does not declare would be dropped, and the run '
        + 'would write the field without whatever the key was meant to narrow.',
      aliases: { name: 'field', values: 'allowedValues', options: 'allowedValues' },
    }, {
      field: z.string().min(1).describe(
        'A field of the write-back object: text, textarea, markdown, number (with min and max), boolean or '
        + 'single-value select (with inline options)',
      ).meta({ title: 'Field' }),
      allowedValues: z.array(z.string().min(1)).min(1).optional().describe(
        'On a select field only: the option values a run may write, a subset of the field\'s options. Absent: any option',
      ).meta({ title: 'Allowed values' }),
    })).min(1).max(AGENT_WRITE_BACK_MAX_FIELDS, { message: AGENT_WRITE_BACK_TOO_MANY_FIELDS_MESSAGE }).optional().describe(
      `The fields a run writes, 1 to ${AGENT_WRITE_BACK_MAX_FIELDS}, each named once. Set this or field, not both`,
    ),
  })
    // "at least one": projected into the published JSON Schema (`anyOf`).
    .refine(requiredOneOf(['field', 'fields']), { message: AGENT_WRITE_BACK_ONE_SPELLING_MESSAGE, path: ['fields'] })
    // "not both": no projectable arm states it, so the published schema is
    // wider here (dropped-refinements.baseline.json).
    .superRefine((target, ctx) => {
      if (target.field !== undefined && target.fields !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['field'], message: AGENT_WRITE_BACK_ONE_SPELLING_MESSAGE });
      }
    }).optional().describe(
    `Write-back target of a run's answer: one object and 1 to ${AGENT_WRITE_BACK_MAX_FIELDS} of its fields `
    + '(text, textarea, markdown, number, boolean or single-value select), checked at publish',
  ),

  /**
   * [ADR-0165 D1] When the agent runs by itself, in the background: after a
   * record of its write-back object is created (`create`), updated
   * (`update`) or either (`write`), when `condition` holds. The object is not
   * a key: it is `writeBack.object`, so a trigger on an agent with no
   * `writeBack` is refused at publish, package build and install
   * (`customerAgentBoundViolations`, `@objectstack/lint`).
   *
   * `condition` is CEL over `record` and `previous`, the two roots a
   * record-change flow's start condition reads, with the same meaning. It is
   * an evaluated slot, as every other predicate slot in the spec is
   * (`EvaluatedExpressionInputSchema`): a bare non-blank CEL string (a `P`
   * literal) or a `{ dialect: 'cel', source }` envelope; a blank or
   * whitespace-only one is refused here, because it would bind a trigger
   * that never fires. Its CEL is parsed at publish, package build and install
   * through the validator a flow's start condition goes through, and a
   * condition that does not parse is refused there; one that still cannot be
   * evaluated at a save starts nothing and is logged. An update that changed
   * nothing but write-back fields never starts a run.
   *
   * Read by `@objectstack/trigger-record-change` (`AgentRecordTrigger`), which
   * binds a published, active agent's trigger only where a host registered an
   * agent-run dispatcher (`AGENT_RUN_DISPATCHER_SERVICE`) and hands the host
   * the agent, the object, the record id and the event once the save commits.
   * With no dispatcher — the open edition — nothing is bound, and the server
   * says so once. A trigger grants nothing: what a run may read and write is
   * the host's to decide.
   */
  trigger: strictObject({
    surface: 'this agent trigger',
    history: AGENT_HISTORY,
    aliases: { event: 'on', when: 'condition' },
  }, {
    on: z.enum(AGENT_TRIGGER_EVENTS).describe(
      "The saves that start a run: 'create' (after an insert), 'update' (after an update) or 'write' (after either)",
    ),
    condition: EvaluatedExpressionInputSchema.optional().describe(
      'CEL over `record` and `previous` that must hold for the save to start a run (e.g. "record.status == \'open\'"): '
      + 'a bare non-blank CEL string or a `{ dialect: \'cel\', source }` envelope; blank is refused',
    ),
  }).optional().describe(
    "Background trigger: start a run after a record of the write-back object is created or updated, when the condition holds; needs writeBack",
  ),

  /** Capabilities — Skill-based (primary) */
  skills: z.array(z.string().regex(/^[a-z_][a-z0-9_]*$/)).optional().describe('Skill names to attach (Agent→Skill→Tool architecture)'),

  /**
   * Whether a run of this agent may search the web through the model
   * provider's own search tool (objectstack-ai/cloud#5791). Off unless set.
   *
   * It is read only where cloud runs a customer agent: the open edition runs
   * no agent, and the platform agents (`ask`, `build`) never read it. Whether
   * a run can search is decided at run time by the deployment's AI settings
   * and the provider the model resolves to, which the spec does not know, so
   * nothing here or at publish judges it: a run whose environment does not
   * allow it is refused before the model is called
   * (`web_search_unavailable`, `AiAgentRunRefusalReasonSchema`).
   *
   * The model writes the search queries from what the run reads (the record,
   * and anything its skills' tools read), and the provider runs them as web
   * searches, so that text leaves the model call: switching it on gives a run
   * an outbound channel that a run without it does not have. The results are
   * text from the public web; they enter the run and can change the reply.
   * The run record counts searches only and keeps no query and no result
   * (ADR-0164 point 7). The person who publishes the agent decides that.
   *
   * NOT READ YET: until cloud's runtime ships, a run neither searches nor is
   * refused, and `os validate` / `os lint` warn when an agent sets it
   * (`packages/spec/liveness/agent.json`, `authorWarn`).
   */
  webSearch: z.boolean().default(false).describe(
    'Let a run search the web through the model provider\'s own search tool (default false). Not read yet: until '
    + 'the hosted runtime that reads it ships, a run neither searches nor is refused. It is read only where cloud '
    + 'runs customer agents; whether a run can search will be up to the deployment\'s AI settings and the provider '
    + 'of the model, and a run the environment does not allow will be refused. The open edition runs no agent',
  ),

  /** Interface */
  active: z.boolean().default(true),

  /**
   * [REMOVED — #40906] The agent's chat allow-list (user ids or positions).
   * ADR-0049 enforce-or-remove, ruled void on objectstack-ai/cloud#5023: an
   * agent carries no gate of its own. It acts as the person who runs it, so it
   * reaches what that person's permission sets grant, and whether a person may
   * use AI at all is the deployment's setting (the AI seat). Cloud's chat door
   * stopped reading the list (cloud#5690) before this tombstone landed.
   *
   * Tombstoned rather than deleted, for the two channels `retiredKey()` gives:
   * `tsc` refuses the key and the parse answers with the prescription. The
   * ADR-0087 conversion `agent-access-permissions-removed` deletes it from
   * stored rows and existing sources.
   */
  access: retiredKey(AGENT_ACCESS_RETIRED),

  /**
   * [REMOVED — #40906] The permission-set entries a caller had to hold ALL of
   * to use this agent. Retired with `access`, for the same ruling: the agent
   * acts as its caller, under the caller's own permissions, and the AI seat
   * stopped riding in this list (cloud#5682). Tombstoned (`retiredKey()`) and
   * stripped by the same conversion, `agent-access-permissions-removed`.
   */
  permissions: retiredKey(AGENT_PERMISSIONS_RETIRED),

  // Two agent-scoping fields were REMOVED as unenforced security properties
  // (ADR-0049 / ADR-0056 D8 "design+enforce or remove"), not merely marked:
  //   • `tenantId` — 16.x line (#2377): had no runtime reader and did NOT scope
  //     the agent to a tenant. Tenancy comes from the request context
  //     (resolveAuthzContext), never a field on the artifact.
  //   • `visibility` (`global`/`organization`/`private`) — removed 2026-07 (#1901).
  //     No runtime consumer ever read it: the chat-access evaluator excluded it
  //     and the agent list route did not filter by it, so `private` never hid an
  //     agent. Enforcing it correctly needs owner/org anchors that do not exist
  //     yet (agents have no owner field; the `EXTERNAL` posture rung is never
  //     derived — see #1901). Carrying a security-shaped field that lies is a
  //     liability, so it was dropped rather than left marked. Re-introduce
  //     `visibility` when the listing surface gains real owner/org semantics.
  //     (This note used to send readers to `access` / `permissions` instead;
  //     both are retired above, #40906 — an agent acts as its caller.)

  /** Autonomous Reasoning */
  planning: strictObject({
    surface: 'this planning configuration',
    history: AGENT_HISTORY,
    aliases: { maxSteps: 'maxIterations', maxLoops: 'maxIterations', iterations: 'maxIterations', maxTurns: 'maxIterations' },
  }, {
    /**
     * Runaway fuse for the agent's reasoning loop, counted in model calls: one
     * iteration is one model call plus the batch of tool calls it requests. It
     * stops a loop that would otherwise never end; it is not a quality knob, and
     * raising it does not make the agent reason better.
     *
     * Any whole number from 1 to 1000 (default 10). The ceiling is 1000 so a
     * long-running agent can declare a fuse of a few hundred rounds (300, say)
     * while no value can switch the fuse off.
     */
    maxIterations: z.number().int().min(1).max(1000).default(10)
      .describe('Runaway fuse counted in model calls (one call plus its tool batch), 1 to 1000; not a quality knob'),
  }).optional().describe('Autonomous reasoning and planning configuration'),

  /** Memory Management */
  memory: strictObject({
    surface: 'this memory configuration',
    history: AGENT_HISTORY,
    aliases: { persistent: 'longTerm', persistence: 'longTerm', reflection: 'reflectionInterval', reflectEvery: 'reflectionInterval' },
    guidance: {
      // The removal recorded in the note below, given the rejection it never had.
      shortTerm:
        '`shortTerm` was removed (ADR-0013 D3) — it declared a working-memory '
        + 'window nothing in the runtime consumed. Cross-turn grounding comes from tools reading '
        + 'live state, and the context budget is governed by the per-request token guardrail, '
        + 'not by this block. Delete it.',
    },
  }, {
    // NOTE: `shortTerm` ({maxMessages,maxTokens}) was removed (ADR-0013 D3,
    // cloud#339). It declared a working-memory window that NOTHING in the
    // runtime consumed — a config that lies. Cross-turn grounding is done by
    // tools reading live state, and the context budget is governed elsewhere
    // (the per-request token guardrail), not by this field.
    //
    // `longTerm` / `reflectionInterval` are ENFORCED, by the cloud AI runtime
    // (its `compileAgentMemory` reader, #20274): the newest `maxEntries`
    // distilled notes for the user and agent are recalled before the first
    // round, every `reflectionInterval` delivered interactions one reflection
    // writes a note, and notes beyond `maxEntries` are evicted. The contract
    // states exactly that and nothing more (ADR-0049, ruling record
    // 5950198150, letter A′): both numbers are REQUIRED once `longTerm.enabled`
    // is true, with no default declared — see `checkAgentMemoryContract` — and
    // the storage backend is not agent metadata: `longTerm.store` is
    // tombstoned below.

    /** Long-term memory: distilled notes kept per user and agent. */
    longTerm: strictObject({
      surface: 'this long-term memory configuration',
      history: AGENT_HISTORY,
      aliases: { limit: 'maxEntries', maxItems: 'maxEntries', active: 'enabled' },
      // `backend` / `storage` / `provider` used to be aliases steering onto
      // `store`. An alias may not target a tombstone (an author told to write
      // the key guaranteed to be refused next), so the three spellings carry
      // the same answer as the tombstone instead.
      guidance: {
        backend: LONG_TERM_STORE_SPELLING_RETIRED,
        storage: LONG_TERM_STORE_SPELLING_RETIRED,
        provider: LONG_TERM_STORE_SPELLING_RETIRED,
      },
    }, {
      /** Whether long-term memory is enabled. When true, `maxEntries` and `memory.reflectionInterval` are required. */
      enabled: z.boolean().default(false).describe(
        'Enable long-term memory. When true, maxEntries and memory.reflectionInterval are required',
      ),

      /**
       * REMOVED — the storage backend. The memory store is platform
       * infrastructure, not agent metadata: the cloud AI runtime keeps the
       * notes in its own database store and refused the `vector` default and
       * `redis` before an agent's first turn. The ADR-0087 conversion
       * `agent-memory-long-term-store-removed` deletes the key from existing
       * sources and stored rows.
       */
      store: retiredKey(LONG_TERM_STORE_RETIRED),

      /**
       * How many distilled notes are kept and recalled for each user: the
       * newest `maxEntries` are recalled before the first round, and notes
       * beyond it are evicted. Required when `enabled` is true.
       */
      maxEntries: z.number().int().min(1).optional().describe(
        'How many distilled notes are kept per user: the newest N are recalled before the first round, and notes beyond N are evicted. Required when enabled is true',
      ),
    }).optional().describe('Long-term memory: distilled notes kept per user and agent and recalled before each conversation'),

    /**
     * How many delivered interactions pass between reflections. Each
     * reflection writes one distilled note to long-term memory. Required when
     * `longTerm.enabled` is true, and refused without it.
     */
    reflectionInterval: z.number().int().min(1).optional().describe(
      'Reflect every N delivered interactions: each reflection writes one distilled note to long-term memory. Required when longTerm.enabled is true, and refused without it',
    ),
  }).superRefine(checkAgentMemoryContract).optional().describe(
    'Agent memory (long-term notes recalled before each conversation and written by periodic reflection), enforced by the cloud AI runtime; the open framework edition does not run agents.',
  ),

  /** Guardrails */
  guardrails: strictObject({
    surface: 'these guardrails',
    history: AGENT_HISTORY,
    aliases: {
      maxTokens: 'maxTokensPerInvocation', tokenBudget: 'maxTokensPerInvocation', tokenLimit: 'maxTokensPerInvocation',
      timeout: 'maxExecutionTimeSec', maxExecutionTime: 'maxExecutionTimeSec', timeoutSec: 'maxExecutionTimeSec',
      blocked: 'blockedTopics', forbiddenTopics: 'blockedTopics', denyTopics: 'blockedTopics',
    },
    guidance: {
      // Guardrails are the block an author reaches for when they want a limit
      // enforced, so a near-miss here is more likely than elsewhere to be
      // someone asking for a control that does not exist. Say which do.
      allowedTopics:
        'there is no allow-list — only `blockedTopics` (a deny-list). Steer permitted scope '
        + 'in `instructions`; an agent acts as the person who runs it, so what it can reach is '
        + 'that person\'s permissions',
      maxCostUsd: 'there is no cost ceiling here — budget by tokens with `maxTokensPerInvocation`',
      rateLimit: 'per-caller rate limiting is not an agent field — it is enforced by the quota service',
    },
  }, {
    /** Maximum tokens the agent may consume per invocation */
    maxTokensPerInvocation: z.number().int().min(1).optional().describe('Token budget per single invocation'),

    /** Maximum wall-clock time per invocation in seconds */
    maxExecutionTimeSec: z.number().int().min(1).optional().describe('Max execution time in seconds'),

    /**
     * Topics or actions the agent must avoid. The cloud AI runtime matches each
     * entry exactly and case-sensitively against the tool name, against
     * `action_` plus the action type, and against the tool category.
     */
    blockedTopics: z.array(z.string()).optional().describe(
      'Forbidden topics or action names: each entry is an exact, case-sensitive match on the tool name, on `action_` plus the action type, or on the tool category',
    ),
  }).optional().describe('Safety guardrails for the agent (token budget, time limit, blocked topics), enforced per user turn by the cloud AI runtime; the open framework edition does not run agents.'),

  /** Structured Output */
  structuredOutput: StructuredOutputConfigSchema.optional().describe('Structured output contract for the agent\'s final answer (JSON format, schema, retries, fallback format, transform steps), enforced on every final answer by the cloud AI runtime; the open framework edition does not run agents.'),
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
    'Package author protection block — lock policy for this agent.',
  ),

  // ADR-0010 — runtime protection envelope (internal — set by loader).
  ...MetadataProtectionFields,

}));

/**
 * Type-safe factory for creating AI agent definitions.
 *
 * Validates the config at creation time using Zod `.parse()`.
 *
 * @example Agent-Skill Architecture (recommended)
 * ```ts
 * const supportAgent = defineAgent({
 *   name: 'support_agent',
 *   label: 'Support Agent',
 *   role: 'Senior Support Engineer',
 *   instructions: 'You help customers resolve technical issues.',
 *   skills: ['case_management', 'knowledge_search'],
 * });
 * ```
 */
export function defineAgent(config: z.input<typeof AgentSchema>): AgentParsed {
  return AgentSchema.parse(config);
}

export type Agent = z.input<typeof AgentSchema>;
/** Post-parse shape of {@link Agent} — defaults applied, transforms run (ADR-0122). */
export type AgentParsed = z.infer<typeof AgentSchema>;
