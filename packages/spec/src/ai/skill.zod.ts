// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { ROUTER_ADDRESSABLE_NAME_MESSAGE, ROUTER_ADDRESSABLE_NAME_PATTERN } from '../kernel/address-grammar';
import { ProtectionSchema } from '../shared/protection.zod';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { GET_RECORD_CONTEXT_TOOL_NAME } from './record-context-tools.zod';

// ==========================================
// Trigger Condition
// ==========================================

/**
 * Skill Trigger Condition Schema
 *
 * Defines programmatic conditions under which a skill becomes active.
 * Allows context-aware activation based on object type, user role, etc.
 */
// ⚠️ Position matters: `build-docs.ts` takes the FIRST docblock in the file as
// this module's blurb in `content/docs/references/ai/skill.mdx`. Keep the module
// summary above the per-export docs below, or the reference page leads with
// whichever export happens to be declared first (#7113).
import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';

/**
 * The trigger-condition operators whose `value` is a LIST rather than a scalar
 * (#7113).
 *
 * These are the membership tests: `SkillRegistry.evaluateCondition` (cloud
 * `packages/service-ai/src/skill-registry.ts`) answers them with
 * `list.includes(fieldValue)`, so the authored `value` IS the list. Exported so
 * a producer — a skill designer's condition editor, a generator, a test —
 * asks the question the schema asks instead of hard-coding its own copy of the
 * vocabulary. Same reasoning, and the same naming, as
 * `VIEW_FILTER_LIST_VALUE_OPERATORS` (#6227, `ui/view.zod.ts`).
 */
export const SKILL_TRIGGER_LIST_VALUE_OPERATORS = ['in', 'not_in'] as const;

/**
 * The trigger-condition operators whose `value` is a SCALAR (#7113).
 *
 * `eq` / `neq` are answered by `fieldValue === expected` / `!==` in the cloud
 * consumer. An array comparand there is not a stricter predicate, it is a DEAD
 * one: JavaScript `===` on an array is reference identity, and the context
 * value is never that same reference — so `eq` with an array is always false
 * and `neq` with an array is always true, whatever the context holds.
 *
 * Deliberately does NOT include `contains` — see
 * {@link checkSkillTriggerConditionValueShape}.
 */
export const SKILL_TRIGGER_SCALAR_VALUE_OPERATORS = ['eq', 'neq'] as const;

/** `a string` / `an array of 3` / `null` … — the word the refusal uses. */
function describeConditionValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'no value';
  if (Array.isArray(value)) return `an array of ${value.length}`;
  return `a ${typeof value}`;
}

/** A short, bounded rendering of the offending value — a refusal, not a dump. */
function previewConditionValue(value: unknown): string {
  if (value === undefined) return '(omitted)';
  let text: string;
  try {
    text = JSON.stringify(value) ?? String(value);
  } catch {
    text = String(value);
  }
  return text.length > 40 ? `${text.slice(0, 39)}…` : text;
}

/**
 * [#7113] A trigger condition's `value` must have the shape its OPERATOR reads.
 *
 * ## What was wrong
 *
 * `operator` and `value` were declared independently — `z.enum([...])` beside
 * `z.union([z.string(), z.array(z.string())])` — so every operator accepted
 * every shape. `{ field: 'userRole', operator: 'in', value: 'admin' }` was a
 * spec-valid skill trigger: a membership test whose list is not a list. This is
 * the dormant twin of #6227 on `ViewFilterRuleSchema`, and the fix mirrors that
 * one (PR #7114) key for key.
 *
 * ## Why it is the DORMANT twin — and why it is still worth closing
 *
 * #6227's shape genuinely fails at query time (`assertListComparandShapes`,
 * 400 `INVALID_FILTER`), which made it a two-stage failure. This one does not
 * fail at all: the sole consumer,
 * `SkillRegistry.evaluateCondition` (cloud `packages/service-ai/src/skill-registry.ts`),
 * coerces the scalar itself —
 *
 * ```ts
 * case 'in': {
 *   const list = Array.isArray(expected) ? expected : [expected];
 *   return list.includes(fieldValue as string);
 * }
 * ```
 *
 * — so nothing 400s and the predicate evaluates the way the author meant. What
 * is being closed is therefore not a break but a SECOND DIALECT: a
 * consumer-side lenient coercion standing in for a contract the producer never
 * declared, on a surface whose authors are increasingly AI-generated, where
 * "declared = enforced" is what keeps generated metadata honest.
 *
 * That coercion becomes a **no-op** once this tightening ships: no
 * schema-valid condition can reach it carrying a scalar on `in` / `not_in`
 * again. Removing it is deliberately NOT part of this change —
 * contract-first sequencing, the producer moves first — and is filed as a
 * follow-up in the cloud repo.
 *
 * ## `contains` is deliberately left accepting BOTH shapes
 *
 * The check refuses exactly what the consumer cannot meaningfully execute, and
 * nothing more (#5685: a schema stricter than its runtime is the wrong side of
 * the fix — the same line #6227's pins hold). `contains` has TWO live branches
 * in `evaluateCondition`, not one:
 *
 * - string context value + string comparand → substring test;
 * - **array** context value + **array** comparand → `expected.every(v => fieldValue.includes(v))`,
 *   a real subset test. `SkillContext` is `{ [extraField: string]: unknown }`,
 *   so an array-valued context field is a shape the runtime is written for.
 *
 * Constraining `contains` to `z.string()` would therefore un-declare a working
 * capability, which is a retirement decision (ADR-0049) and not a rider on a
 * shape fix. `in` / `not_in` / `eq` / `neq` have no such branch — see the two
 * exported vocabularies above.
 *
 * ## Why `superRefine` and not `z.discriminatedUnion`
 *
 * Same three reasons measured for the #6227 twin: a refinement adds no
 * JSON-Schema structure (`ai/Skill` is a published def, and a union would fan
 * one def into N branches re-declaring the same three keys), it emits ONE issue
 * at path `['value']` naming the operator rather than blaming the
 * discriminator for a defect in `value`, and in Zod 4 it lives inside the
 * schema so `.shape` and the `ZodObject` class survive for every carrier —
 * here `z.array(SkillTriggerConditionSchema)` on `Skill.triggerConditions`.
 */
function checkSkillTriggerConditionValueShape(
  condition: { field?: unknown; operator?: unknown; value?: unknown },
  ctx: z.RefinementCtx,
): void {
  const operator = condition.operator as string;
  const value = condition.value;
  const field = typeof condition.field === 'string' ? condition.field : '<field>';

  const isList = (SKILL_TRIGGER_LIST_VALUE_OPERATORS as readonly string[]).includes(operator);
  const isScalar = (SKILL_TRIGGER_SCALAR_VALUE_OPERATORS as readonly string[]).includes(operator);

  if (isList) {
    if (Array.isArray(value)) return;
    ctx.addIssue({
      code: 'custom',
      path: ['value'],
      message:
        `Operator "${operator}" on field "${field}" requires an ARRAY of values. `
        + `Received ${describeConditionValue(value)} (${previewConditionValue(value)}). `
        + `"${operator}" tests membership of a list — write `
        + `${value === undefined ? '["…"]' : previewConditionValue([value])} for a single value, `
        + `or use "${operator === 'in' ? 'eq' : 'neq'}" to compare against it. `
        + `An empty list [] is allowed and is a real predicate. The cloud agent runtime `
        + `coerces the scalar today; the contract never declared that spelling.`,
    });
    return;
  }

  if (!isScalar) return;
  if (!Array.isArray(value)) return;
  ctx.addIssue({
    code: 'custom',
    path: ['value'],
    message:
      `Operator "${operator}" on field "${field}" requires a single STRING value. `
      + `Received ${describeConditionValue(value)} (${previewConditionValue(value)}). `
      + `"${operator}" is an identity comparison, so an array can never match a context `
      + `field and the condition would ${operator === 'eq' ? 'never' : 'always'} fire — `
      + `use "${operator === 'eq' ? 'in' : 'not_in'}" to test membership of that list.`,
  });
}

/**
 * A programmatic condition under which a skill becomes active — one
 * `{ field, operator, value }` triple, ANDed with its siblings.
 *
 * `value`'s shape is coupled to `operator` (#7113, mirroring #6227):
 *
 * | operator | `value` must be |
 * |---|---|
 * | `in` / `not_in` ({@link SKILL_TRIGGER_LIST_VALUE_OPERATORS}) | an array, any length |
 * | `eq` / `neq` ({@link SKILL_TRIGGER_SCALAR_VALUE_OPERATORS}) | a string |
 * | `contains` | either — both spellings execute (see {@link checkSkillTriggerConditionValueShape}) |
 */
export const SkillTriggerConditionSchema = lazySchema(() => z.object({
  /** Condition field (e.g. 'objectName', 'userRole', 'channel') */
  field: z.string().describe('Context field to evaluate').meta({ title: 'Context Field' }),

  /** Comparison operator */
  operator: z.enum(['eq', 'neq', 'in', 'not_in', 'contains']).describe('Comparison operator').meta({ title: 'Operator' }),

  /** Expected value(s) — an array for `in`/`not_in`, a string for `eq`/`neq` */
  value: z.union([z.string(), z.array(z.string())]).describe('Expected value or values').meta({ title: 'Value' }),
}).superRefine(checkSkillTriggerConditionValueShape));

export type SkillTriggerCondition = z.input<typeof SkillTriggerConditionSchema>;

// ==========================================
// Skill Schema
// ==========================================

/**
 * [ADR-0160 D8] Whether a skill's `tools` binding binds `get_record_context`:
 * an entry that is the name itself, or a trailing wildcard whose stem the name
 * starts with (`get_record*`, `get_*`) — the matching rule `SkillSchema.tools`
 * documents. The wildcard is a platform-skill pattern: this predicate answers
 * true for one whoever wrote it, and in an app (package) skill `os validate`
 * then refuses the entry itself (`ai-skill-tool-wildcard`), so an app skill
 * binds the tool by name. The one predicate the parse refusal below and the
 * authoring advisory (`@objectstack/lint`, `ai-skill-context-omitted`) both
 * ask.
 */
export function skillBindsRecordContextTool(tools: unknown): boolean {
  return skillBindsTool(tools, GET_RECORD_CONTEXT_TOOL_NAME);
}

/** Whether `tools` binds `name`, by the name itself or a trailing wildcard. */
function skillBindsTool(tools: unknown, name: string): boolean {
  return Array.isArray(tools) && tools.some((entry) => typeof entry === 'string' && (
    entry === name || (entry.endsWith('*') && name.startsWith(entry.slice(0, -1)))
  ));
}

/**
 * [ADR-0160 D8] A skill that declares `context` binds `get_record_context` in
 * `tools`; one that does not is refused here, at parse. The refusal tells the
 * author to add the tool by name, which is the one spelling every skill may
 * write. A trailing wildcard that matches the name passes this parse too,
 * because the platform's own skills are written against the same schema; in
 * an app (package) skill `os validate` refuses it (`ai-skill-tool-wildcard`),
 * so the refusal does not offer it.
 *
 * The binding is what every reader of `context` relies on. A runtime that
 * filters tools per skill needs it for the first read and for an `anchor`
 * re-read, and the MCP prompt surface reads it to withhold the skill on a
 * connection that does not serve the tool (`skillBindingServed`,
 * `@objectstack/mcp`); the long-lived stdio server, which has no binding
 * filter, offers the record argument only where it registers the tool. A
 * prompt that tells the model to call a tool the server lacks is never
 * offered.
 */
function refuseUnboundRecordContext(
  skill: { context?: unknown; tools?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (skill.context === undefined) return;
  if (skillBindsRecordContextTool(skill.tools)) return;
  ctx.addIssue({
    code: 'custom',
    path: ['tools'],
    message:
      `A skill with \`context\` names a context pack, and the model reads that pack only through the `
      + `\`${GET_RECORD_CONTEXT_TOOL_NAME}\` tool, which this skill does not bind. Add `
      + `"${GET_RECORD_CONTEXT_TOOL_NAME}" to \`tools\` by name, or remove \`context\`.`,
  });
}

/**
 * The entries of a skill's `tools` the skill can do without: its
 * `optionalTools` marks, read off a RAW row. The one predicate the readers of
 * the mark share (`skillBindingServed` in `@objectstack/mcp`,
 * `ai-skill-tool-unresolved` in `@objectstack/lint`) and the parse refusals
 * below restate, so a row stored without passing the parse reads the same way:
 * every tool nothing soundly marks is one the skill needs.
 *
 * - A mark that names no entry of `tools`, or is not a string, marks nothing.
 * - A skill that declares `context` always needs `get_record_context`: an
 *   entry that binds it is never optional there, marked or not.
 */
export function optionalSkillTools(skill: unknown): ReadonlySet<string> {
  const optional = new Set<string>();
  if (skill === null || typeof skill !== 'object') return optional;
  const { tools, optionalTools, context } = skill as { tools?: unknown; optionalTools?: unknown; context?: unknown };
  if (!Array.isArray(tools) || !Array.isArray(optionalTools)) return optional;
  for (const entry of optionalTools) {
    if (typeof entry !== 'string' || !tools.includes(entry)) continue;
    if (context !== undefined && skillBindsRecordContextTool([entry])) continue;
    optional.add(entry);
  }
  return optional;
}

/**
 * Each `optionalTools` entry marks an entry of `tools`, and never the one tool
 * a skill with `context` cannot do without. Refused here, at parse, at the
 * entry:
 *
 * - **Not in `tools`**: `tools` is the whole binding, so the mark would mark
 *   nothing and the tool would be bound nowhere. The comparison is between the
 *   entries as written: a wildcard (the platform-skill pattern) is marked by
 *   the same wildcard, never by a name it matches.
 * - **Binds `get_record_context` beside `context`** (ADR-0160 D8): given a
 *   record id, the skill's MCP prompt tells the model to call that tool
 *   (`skillPromptResult`, `@objectstack/mcp`, which does not ask whether the
 *   server has it), so a prompt offered without the tool would name a tool the
 *   model cannot call.
 *
 * Accepted on purpose: an empty list and a repeated entry say nothing more
 * than their absence does, and `tools` accepts both; a list naming every entry
 * of `tools` is a skill whose instructions stand on their own, offered
 * everywhere, as a skill that binds no tool is.
 */
function refuseUnsoundOptionalTools(
  skill: { context?: unknown; tools?: unknown; optionalTools?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (!Array.isArray(skill.optionalTools)) return;
  const tools: readonly unknown[] = Array.isArray(skill.tools) ? skill.tools : [];
  skill.optionalTools.forEach((entry: unknown, index: number) => {
    if (typeof entry !== 'string') return;
    if (!tools.includes(entry)) {
      ctx.addIssue({
        code: 'custom',
        path: ['optionalTools', index],
        message:
          `"${entry}" is in \`optionalTools\` but not in \`tools\`. \`tools\` lists every tool of the skill, and `
          + '`optionalTools` marks which of those entries the skill can do without. Add '
          + `"${entry}" to \`tools\` as well, or remove it from \`optionalTools\`.`,
      });
      return;
    }
    if (skill.context !== undefined && skillBindsRecordContextTool([entry])) {
      ctx.addIssue({
        code: 'custom',
        path: ['optionalTools', index],
        message:
          `A skill with \`context\` cannot do without \`${GET_RECORD_CONTEXT_TOOL_NAME}\`: its MCP prompt tells the `
          + `model to call that tool. Remove "${entry}" from \`optionalTools\`, or remove \`context\`.`,
      });
    }
  });
}

/** The tool a skill that declares `answersFrom` binds (the knowledge service's `search_knowledge`). */
const SEARCH_KNOWLEDGE_TOOL = 'search_knowledge';

/**
 * One place the text a skill's answers rest on is stored: an object, and the
 * fields of it that hold that text (see `Skill.answersFrom`).
 */
export const SkillAnswerSourceSchema = lazySchema(() => strictObject(
  {
    surface: 'this answer source',
    history: 'This shape is new in 19 and has always been closed.',
    aliases: { objectName: 'object', field: 'fields' },
  },
  {
    /** The object whose records hold the text. */
    object: z.string().regex(/^[a-z_][a-z0-9_]*$/).describe('Object whose records hold the text the answers rest on').meta({ title: 'Object' }),
    /**
     * Its fields that hold that text. A read that returns the records without
     * one of these fields (names, numbers, dates) is not a read of the text.
     */
    fields: z.array(z.string().regex(/^[a-z_][a-z0-9_]*$/)).min(1).describe('Fields of that object that hold the text; a read without one of them does not count').meta({ title: 'Text Fields' }),
  },
));
export type SkillAnswerSource = z.input<typeof SkillAnswerSourceSchema>;
export type SkillAnswerSourceParsed = z.infer<typeof SkillAnswerSourceSchema>;

/**
 * A skill that declares `answersFrom` binds `search_knowledge`: a held answer
 * is sent back to that tool, so without it the key could only refuse. Refused
 * here, at parse. The refusal tells the author to add the tool by name, the
 * one spelling every skill may write. A trailing wildcard that matches the
 * name passes this parse too, as the platform-skill pattern; in an app
 * (package) skill `os validate` refuses it (`ai-skill-tool-wildcard`), so the
 * refusal does not offer it.
 *
 * `search_knowledge` may be marked in `optionalTools` beside `answersFrom`:
 * the key holds an answer in the in-product runtime, which binds from `tools`
 * and does not read the mark, and it is inert over MCP, where the mark only
 * decides whether the prompt is offered.
 */
function refuseUnboundAnswerSources(
  skill: { answersFrom?: unknown; tools?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (skill.answersFrom === undefined || skillBindsTool(skill.tools, SEARCH_KNOWLEDGE_TOOL)) return;
  ctx.addIssue({
    code: 'custom',
    path: ['tools'],
    message:
      `A skill with \`answersFrom\` sends an answer given without its text back to the \`${SEARCH_KNOWLEDGE_TOOL}\` `
      + `tool, which this skill does not bind. Add "${SEARCH_KNOWLEDGE_TOOL}" to \`tools\` by name, or remove `
      + '`answersFrom`.',
  });
}

/**
 * Skill Schema
 *
 * An ability group that aggregates related tools by domain.
 * Skills are the middle tier of the Agent → Skill → Tool architecture,
 * providing reusable capability bundles that can be shared across agents.
 *
 * Aligned with Salesforce Agentforce Topics, Microsoft Copilot Studio Topics,
 * and ServiceNow Skill metadata patterns.
 *
 * ## Where each half of a skill runs (#3905)
 *
 * Skills are the primary third-party AI extension (ADR-0063 §2): they are how
 * a third party extends the chat agents `ask` and `build`. Since ADR-0164 D1 a
 * package may also declare an agent of its own, within the authoring bounds,
 * for a job on one record rather than a chat. The open distribution is
 * deliberately BYO-AI (cloud ADR-0025): it ships MCP, not an in-product agent
 * runtime. The two halves of a skill therefore reach very
 * different runtimes, and the schema says which is which rather than implying
 * both work everywhere:
 *
 * - **`instructions`** — runs in **both** distributions. `@objectstack/mcp`
 *   projects it onto the MCP `prompts` primitive, so a connected MCP client can
 *   `prompts/list` / `prompts/get` a skill authored in the open framework.
 *   Where `registerSkillPrompts` installs that prompt surface, the skill is
 *   offered only on a server that serves every tool it binds (see `tools`).
 *   A skill whose owner sets `mcpPrompt: false` is written for the in-product
 *   agents only and is never projected (see `mcpPrompt`).
 * - **`tools`** — **bound** by the cloud runtime, **read** by MCP. The
 *   in-product `ask` / `build` agent runtime, which ships in the cloud /
 *   Enterprise distribution, composes an agent's tool set from it. In the open
 *   framework there is no agent loop to bind tools to (the client's own model
 *   drives a flat MCP tool list), so nothing is bound there; the binding
 *   decides instead whether the skill's prompt is offered at all.
 *   An entry also named in `optionalTools` does not decide it.
 * - **`surface` / `triggerConditions`** — **cloud-runtime-only**. Skill↔agent
 *   affinity and activation are read by that same in-product agent runtime, so
 *   these keys are authored for cloud and inert here.
 *
 * All three are still validated — a skill naming a tool that does not exist is
 * an authoring error in both distributions.
 *
 * NOTE — there is deliberately NO per-skill `permissions` field. An agent and
 * its skills act as the person who runs them, and each tool enforces that
 * person's own authz when invoked; whether a person may use AI at all is the
 * deployment's setting. (The agent-level `access` / `permissions` gates this
 * note used to point at are retired too, #40906.) A `permissions` key authored
 * on a skill is unknown to this schema and is REJECTED outright at parse time,
 * with a located message keyed on `permissions` (see `guidance.permissions`
 * below) saying where the gate really is (ADR-0049: no unenforced
 * security-shaped fields). Do not author one.
 *
 * @example
 * <!-- os:check -->
 * ```ts
 * import { defineSkill } from '@objectstack/spec';
 *
 * const skill = defineSkill({
 *   name: 'case_management',
 *   label: 'Case Management',
 *   description: 'Handles support case lifecycle',
 *   // Natural-language intent lives in the strings actually put in front of
 *   // the model. A skill is never activated by matching a phrase list.
 *   instructions:
 *     'Use these tools to create, update, and resolve support cases. Reach for this '
 *     + 'skill when the user wants to open a ticket, chase an existing case, or close one out.',
 *   tools: ['create_case', 'update_case', 'resolve_case', 'query_cases'],
 * });
 * ```
 */
export const SkillSchema = lazySchema(() => strictObject({
  surface: 'this skill',
  history:
    'Until this shape was closed these were dropped silently — the item still registered, minus whatever the key was meant to configure.',
  aliases: { prompt: 'instructions', content: 'instructions', body: 'instructions', tool: 'tools' },
  guidance: {
    // #5013 — `trigger` used to be an ALIAS pointing at `triggers`, a key this
    // schema has never declared: the author was told to write it, wrote it, and
    // was rejected a second time with no suggestion left to give.
    //
    // It is not repointed at `triggerConditions`, because a rename is the wrong
    // instrument here. The prescription the `triggerPhrases` tombstone below
    // carries is a SPLIT — routing intent goes to `triggerConditions`, natural
    // language to `description` / `instructions` — so an author who wrote
    // `trigger: 'create a case'` and took a rename would land a phrase in an
    // array-of-conditions slot and be rejected on the value instead of the key.
    // That is ledger finding 7 exactly: this campaign's own fix signposting the
    // way back into the failure mode it exists to kill.
    trigger:
      '`trigger` is not a skill key, and skills have never been activated by a phrase. '
      + 'Activation is `triggerConditions` (an AND of context field/operator/value) intersected '
      + "with the agent's `skills[]` allowlist, plus explicit /skill-name pinning. If you meant a "
      + 'programmatic condition, write `triggerConditions: [{ field: …, operator: …, value: … }]`; '
      + 'if you meant natural-language intent for the LLM to route on, that belongs in '
      + '`description` / `instructions`, which are the strings actually put in front of the model.',
    permissions:
      '`permissions` is not a skill key — skill invocation was never permission-gated, '
      + 'so this was stripped in silence and the author believed they had a gate. Delete it: '
      + 'a skill and its tools act as the person who runs the agent, so each tool reaches only '
      + "what that person's permission sets grant; gate the underlying tools' actions to narrow it.",
  },
}, {
  /**
   * Machine name (snake_case). Held per package namespace (ADR-0150):
   * packages of two namespaces may each hold the same name, and a by-name
   * read that names no package refuses a name two packages hold,
   * `409 RESOURCE_CONFLICT` naming both.
   */
  name: z.string().regex(ROUTER_ADDRESSABLE_NAME_PATTERN, { message: ROUTER_ADDRESSABLE_NAME_MESSAGE }).describe('Skill identifier (snake_case), unique within its package namespace (ADR-0150)'),

  /** Human-readable display name */
  label: z.string().describe('Skill display name'),

  /** Detailed description of the skill's purpose */
  description: z.string().optional().describe('Skill description'),

  /**
   * ADR-0063 §3 / ADR-0064 — skill ↔ agent affinity. Which kernel agent
   * surface this skill belongs to:
   *
   * - `'ask'`   — the data product (read/query/explore + run actions).
   * - `'build'` — the authoring product (metadata draft → verify → publish).
   * - `'both'`  — genuinely shared, read-only capability (e.g. a
   *               `schema_reader` exposing `describe_object`/`list_objects`).
   *
   * A skill may only bind to an agent whose surface it matches (`'both'`
   * matches either); the runtime enforces this at load time. An agent's
   * tool set is the union of its surface-compatible skills' tools — there
   * is no global fall-through (ADR-0064). Defaults to `'ask'`, the
   * data-console surface.
   *
   * **CLOUD-RUNTIME-ONLY.** Both the `ask` and `build` in-product agent
   * runtimes ship in the cloud / Enterprise distribution (ADR-0025), and this
   * key is read only there — it is authoring metadata, not an edition gate.
   * The open framework has no agent to bind to; what it serves from a skill is
   * `instructions`, as an MCP prompt (#3905).
   */
  surface: z.enum(['ask', 'build', 'both']).default('ask').describe(
    "Agent surface this skill binds to ('ask' | 'build' | 'both') — ADR-0063 §3; read by the cloud agent runtime only",
  ),

  /**
   * Instructions injected into the system prompt when this skill is active.
   * Guides the LLM on how and when to use the skill's tools.
   *
   * The half of a skill that runs in **every** distribution (#3905). On the
   * cloud agent runtime it is injected into the active agent's system prompt;
   * in the open framework `@objectstack/mcp` projects it onto the MCP `prompts`
   * primitive, so a connected client can list this skill by name and fetch this
   * text, on a server that serves the tools the skill binds (see `tools`). A
   * skill with no `instructions` has nothing to project and is not listed as a
   * prompt at all. Instructions written for the in-product agents only (their
   * tools, their approval card) opt out with `mcpPrompt: false`.
   */
  instructions: z.string().optional().describe('LLM instructions when skill is active — also served as an MCP prompt unless mcpPrompt is false'),

  /**
   * References to tool names that belong to this skill.
   *
   * - Plain names (`create_case`) match a tool with that exact name.
   * - Trailing-wildcard patterns (`action_*`) match every tool whose
   *   name starts with the prefix. **Platform skills only**: the
   *   platform's own skills, registered in code by the cloud AI runtime
   *   (the built-in `actions_executor` subscribes with `action_*`), keep
   *   it. An app (package) skill names each tool it grants one by one, so
   *   an admin can read from it what the skill lets the assistant do: an
   *   action's qualified `action_<object>__<action>` name (`action_<name>`
   *   for a top-level action), a platform tool's registered name
   *   (`get_record`, `query_records`) or a tool record's name. `os validate`, `os lint` and `os build` refuse a
   *   wildcard in an app skill (`ai-skill-tool-wildcard`), and list the
   *   names it matches. The pattern still parses here because the
   *   platform's skills are written against the same schema.
   *
   * A `tool` record is NEVER required, and the default third-party path
   * declares none (ADR-0109). A name here resolves against, in order: the
   * stack's own `stack.tools[]` names; `PLATFORM_PROVIDED_TOOL_NAMES`, the
   * curated registry of tools the cloud AI runtime registers at boot;
   * `MCP_DOOR_TOOL_NAMES`, every tool the MCP door registers (`run_action`,
   * `read_file`, `aggregate_records`, …), only when the skill is offered over
   * MCP (`mcpPrompt` is not `false`), since an in-product turn runs without the
   * door tools no cloud package registers; and the `action_<name>` family the
   * runtime materialises from the app's own AI-exposed declarative actions
   * (`ai.exposed` + `ai.description` on a headless action type — ADR-0011). The first of those is the OPTIONAL
   * AI-presentation refinement layer (Phase 2: LLM-facing description,
   * parameter narrowing, flow exposure) and has no runtime reader until that
   * lands, so a `stack.tools` record authored today is inert. In the default
   * path the executable, its authz and its audit stay on the action/flow the
   * app already ships.
   *
   * **Bound by the cloud runtime, read by MCP** (#3905). The in-product agent
   * runtime consumes the binding: it composes an agent's tool set from its
   * surface-compatible skills. Over MCP the model lives client-side and the
   * server exposes one flat tool list, so nothing is bound there. The binding
   * decides instead whether the skill is offered: the prompt surface
   * `registerSkillPrompts` (`@objectstack/mcp`) installs answers
   * `prompts/list` and `prompts/get` with a skill only when the server it is
   * installed on lists every tool named here that `optionalTools` does not
   * mark, read from that server's own tool registry when the prompt request is
   * answered.
   *
   * - A plain name is served when the server lists a tool of that name; a
   *   trailing wildcard when any listed tool matches it.
   * - An `action_<name>` entry (and `action_*`) is also served when
   *   `run_action` is listed: the native MCP families serve AI-exposed Actions
   *   through `list_actions` / `run_action`, never as `action_<name>` tools.
   * - A skill that binds no tool is offered as before, and `prompts/get`
   *   answers a withheld skill as it answers a prompt name no skill derives.
   * - The binding answers whether a connection CAN run the playbook, not
   *   whether the playbook is written for MCP: a skill can bind tools MCP
   *   serves under the same names and still be written for the in-product
   *   agent loop. Its owner opts it out of MCP projection with
   *   `mcpPrompt: false`, which no binding overrides.
   *
   * That is the reach of `registerSkillPrompts`: `MCPServerRuntime`'s HTTP
   * door, and any host that drives its own `McpServer` and calls it, stdio
   * included, each narrowed by that server's own tool list.
   * `MCPServerRuntime.bridgePrompts`, which projects skills onto the
   * long-lived server without `registerSkillPrompts`, applies no such filter.
   * So a skill binding a tool no MCP family serves (a `stack.tools` name
   * nothing registers, say) is offered on no such server unless a host
   * registers that tool. The references are still checked at authoring time in
   * both distributions (`ai-skill-tool-unresolved`).
   */
  tools: z.array(z.string().regex(/^[a-z_][a-z0-9_]*\*?$/)).describe('Tool names belonging to this skill, each named one by one in an app (package) skill: an action\'s qualified `action_<object>__<action>` name (`action_<name>` for a top-level action), a platform tool\'s registered name (`get_record`, `query_records`) or a tool record\'s name (a trailing wildcard such as `action_*` is for platform skills; os validate refuses it in an app skill) — bound by the cloud agent runtime; an MCP server whose prompts `registerSkillPrompts` installs offers the skill only when it serves every tool named here that optionalTools does not mark (an `action_` entry also through `run_action`); `mcpPrompt: false` withholds it from MCP whatever this binding'),

  /**
   * The entries of `tools` this skill can do without.
   *
   * `tools` stays the whole binding: every entry here also stands in `tools`,
   * spelled the same, and one that does not is refused at parse. Absent or
   * empty: the skill needs every tool it binds.
   *
   * Over MCP a skill is offered only where the server lists every tool it
   * needs (see `tools`). A tool marked here does not count: the skill is
   * offered by `prompts/list` and `prompts/get` on a server that lacks it.
   * Mark a tool that only some connections serve, such as `search_knowledge`
   * (listed only where an embedder is configured) or a tool of the in-product
   * agents, when the playbook still holds without it. `ai-skill-tool-unresolved`
   * then does not warn that no MCP connection serves the tool; a name that
   * exists nowhere is still reported.
   *
   * The model is not told which tools are missing, so the instructions say
   * what to do without one: "If `search_knowledge` is in your tool list,
   * search with it. Otherwise find the record with `query_records`."
   *
   * The in-product agent runtime binds from `tools` and does not read this
   * key: a marked tool is bound there wherever it is registered.
   *
   * A skill that declares `context` needs `get_record_context`, so that tool
   * is refused here beside `context`.
   */
  optionalTools: z.array(z.string().regex(/^[a-z_][a-z0-9_]*\*?$/)).optional().describe('Entries of `tools` the skill can do without, each spelled as it is in `tools` (one not in `tools` is refused). An MCP server that lacks only these still offers the skill as a prompt, so the instructions say what to do when the tool is not in the model\'s tool list. get_record_context cannot be marked beside `context`. The in-product agents bind from `tools` and do not read this key'),

  /**
   * Programmatic conditions for skill activation.
   * Evaluated against the runtime context (object name, user role, etc.).
   *
   * **CLOUD-RUNTIME-ONLY** (#3905) — activation is a property of an agent loop.
   * MCP has no server-side activation step: a client lists every projected
   * prompt and decides for itself which to fetch.
   */
  triggerConditions: z.array(SkillTriggerConditionSchema).optional().describe('Programmatic activation conditions — evaluated by the cloud agent runtime only. The context fields a condition reads are reported by the client: a condition is routing, never access control'),

  /**
   * Whether the skill is enabled. Honoured in both distributions: an inactive
   * skill is dropped by the cloud skill registry and is not projected as an
   * MCP prompt (#3905).
   */
  active: z.boolean().default(true).describe('Whether the skill is enabled'),

  /**
   * Whether this skill is offered as an MCP prompt — the owner's opt-out of
   * MCP projection.
   *
   * `false` declares the skill written for the **in-product** `ask` / `build`
   * agents only: its instructions assume their tool set and their approval
   * card, which an MCP client does not have. Such a skill is never listed by
   * `prompts/list` and is answered by `prompts/get` as an unknown prompt name,
   * on every MCP connection and whatever its `tools` binding — even on a
   * connection that serves every tool it binds (`@objectstack/mcp`
   * `projectSkillPrompt`, which both the per-request HTTP prompt surface and the
   * long-lived stdio server read). The stdio server lists its prompts once, at
   * boot: a skill saved with `false` while it runs stays on that list until
   * restart, but its `prompts/get` answers it as unknown at once.
   *
   * Absent or `true`: offered as before, where the server serves the tools the
   * skill binds (see `tools`). The key changes nothing else at run time: the
   * in-product agent runtime resolves, binds and activates the skill exactly as
   * without it, and its `surface` is validated as before. One authoring verdict
   * reads it: with `false`, `ai-skill-tool-unresolved` resolves `tools` without
   * the MCP door's tools (`MCP_DOOR_TOOL_NAMES`), since no in-product turn
   * registers the ones no cloud package registers, and says so for a name only
   * the door serves; every other name is checked as before.
   */
  mcpPrompt: z.boolean().optional().describe(
    'Whether this skill is offered as an MCP prompt. false = written for the in-product agents only: never listed by prompts/list and unknown to prompts/get on any MCP connection, whatever its tools binding. Absent or true = offered where the server serves its tools',
  ),

  /**
   * [ADR-0160 D8] The context pack (`ai_context`) this skill works from: the
   * pack's machine name, a bare name.
   *
   * A skill that declares it binds `get_record_context` in `tools`, by name in
   * an app (package) skill; one that does not is refused at parse. A trailing
   * wildcard that matches the name passes the parse too, as the platform-skill
   * pattern `tools` documents, and `os validate` refuses it in an app skill
   * (`ai-skill-tool-wildcard`).
   *
   * It is a reference between items (ADR-0150's addendum of 2026-11-25,
   * reader 2): resolved by ADR-0150 D3 from the skill's own package — its own
   * pack, else the one holder in its declared dependency closure — and, for a
   * skill authored in the environment, as for a caller with no package. It
   * takes no qualified spelling: a pack face (`NS-NAME`) is the AI face's
   * spelling, never an authored one.
   *
   * Its reader in this repository is the MCP skill prompt
   * (`@objectstack/mcp`, `skillPromptRecordContext`). When the name resolves
   * to a pack, the prompt lists one optional argument, the record id. Given,
   * the prompt's one message carries the skill's instructions, one fixed
   * platform line telling the model to call `get_record_context` with the
   * arguments that follow, and those arguments as one JSON object:
   * `objectName` (the pack's root), `recordId` and `context` (the pack's
   * face). The record id is only ever a JSON string value there, and the pack
   * itself is never inlined: it reaches the model as the tool's answer. Not
   * given, or a name that resolves to no pack, and the prompt is exactly what
   * it is without the key.
   *
   * A name that resolves to no pack is an authoring error, reported where
   * skills are validated (`ai-skill-context-unknown`, `os validate`).
   */
  context: z.string().regex(ROUTER_ADDRESSABLE_NAME_PATTERN, { message: ROUTER_ADDRESSABLE_NAME_MESSAGE }).optional().describe(
    'The context pack (ai_context, by its bare name) this skill works from. Requires get_record_context in tools. Over MCP the skill\'s prompt then takes an optional record id and asks the model to read that record through the pack',
  ),
  /**
   * Where the text this skill's answers rest on is stored, when an answer must
   * rest on it: a policy, manual or contract assistant, whose subject is the
   * documents and not the app's records.
   *
   * On a turn that carries the skill, the in-product `ask` agent does not give
   * an answer until the turn has read that text: a `search_knowledge` call, or
   * a read of a listed object that returns one of its listed fields. A turn
   * that starts with the schema, or with records of objects outside the app,
   * is sent to the search instead. Small talk, questions about the assistant,
   * and a request for nothing but a list or a count are let through.
   *
   * It is a rule about evidence, never access: every read still runs as the
   * caller, under their permissions. Absent: nothing is held, as before.
   *
   * **CLOUD-RUNTIME-ONLY.** Over MCP the model is the client's, so there is no
   * answer to hold and the key is inert. A listed object or field the stack
   * does not define is reported where skills are validated
   * (`ai-skill-answers-from-unknown`, `os validate`).
   */
  answersFrom: z.array(SkillAnswerSourceSchema).min(1).optional().describe(
    'Objects and fields that hold the text this skill\'s answers must rest on. The in-product ask agent then gives no answer until the turn has searched the knowledge base or read one of those fields. Requires search_knowledge in tools; read by the cloud agent runtime only',
  ),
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
    'Package author protection block — lock policy for this skill.',
  ),

  // ADR-0010 — runtime protection envelope (internal — set by loader).
  ...MetadataProtectionFields,

}).superRefine(refuseUnboundRecordContext).superRefine(refuseUnboundAnswerSources).superRefine(refuseUnsoundOptionalTools));

export type Skill = z.input<typeof SkillSchema>;
/** Post-parse shape of {@link Skill} — defaults applied, transforms run (ADR-0122). */
export type SkillParsed = z.infer<typeof SkillSchema>;

// ==========================================
// Factory
// ==========================================

/**
 * Type-safe factory for creating AI skill definitions.
 *
 * Validates the config at creation time using Zod `.parse()`.
 *
 * @example
 * Activation is a SPLIT, and this block shows both halves: programmatic
 * routing in `triggerConditions`, natural-language intent in
 * `description` / `instructions`.
 *
 * <!-- os:check -->
 * ```ts
 * import { defineSkill } from '@objectstack/spec';
 *
 * const skill = defineSkill({
 *   name: 'order_management',
 *   label: 'Order Management',
 *   description: 'Handles order lifecycle operations',
 *   // Half one — natural language, read by the LLM.
 *   instructions:
 *     'Use these tools to manage customer orders. Reach for this skill when the user '
 *     + 'wants to place an order, change one, or cancel one.',
 *   tools: ['create_order', 'update_order', 'cancel_order'],
 *   // Half two — a programmatic AND of context field/operator/value,
 *   // evaluated by the cloud agent runtime.
 *   triggerConditions: [
 *     { field: 'objectName', operator: 'eq', value: 'order' },
 *   ],
 * });
 * ```
 */
export function defineSkill(config: z.input<typeof SkillSchema>): SkillParsed {
  return SkillSchema.parse(config);
}
