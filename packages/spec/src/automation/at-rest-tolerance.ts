// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Tightening rules a body already at rest is LOADED past, with a finding,
 * while a save or a publish keeps refusing it (#39282).
 *
 * ## The ruling
 *
 * Maintainer decision (Jack, 2026-12-03 08:23Z, on #39282, option B widened):
 * a rule that tightens flow or metadata shape WARNS, not refuses, when a body
 * that was already published or stored is read on load, so a host pin move
 * never drops an installed app; new saves and publishes keep refusing. It
 * covers tenant metadata stored in the database too, not only marketplace
 * packages. ADR-0087's addendum ("writes stay gated; reads diagnose, never
 * drop") already holds that line for rows entering the registry; this module
 * carries it to the artifact door and to the automation engine's arming.
 *
 * Measured before it: a host that moved past the two flow rules below read
 * HotCRM 7.0.1 — published under a prerelease that did not have them, valid
 * there — as `INVALID_ARTIFACT_PACKAGE_ENTRY`, and since one refused entry
 * refuses the whole artifact, the installed app vanished from every
 * environment that held it.
 *
 * ## The set is closed and named
 *
 * {@link AT_REST_TOLERATED_RULES} holds exactly the rules the ruling's
 * implementing order named: the sequential and the concurrent durable-pause
 * rules of `flow-concurrent-pause.ts`; and, added by #41264, the book
 * `include` pattern rule (`?` is not part of the doc-name pattern grammar),
 * refused at publish, not at load; and, added by ruling record 7859140568
 * (#41940, option A), the dashboard widget-id rule (two widgets of one
 * dashboard under one `id`), refused at save, publish, `os validate` and
 * `os build`, not at load; and, added by #45641 (record 8142856587, option A,
 * chosen by the maintainer of the lane that built it, in force with
 * os-zhuang's approval of PR #46373), the retired value
 * `ownership: 'business_unit'` of an object (ADR-0117 D1), which the conversion
 * leaves on a private object, and on one that declares its own `owner_id`,
 * because a person has to choose what replaces it; and, added by #44088, the
 * retired key `organization` of an approver (ADR-0105 D9), which no conversion
 * removes, because a person has to name whom the step asks instead.
 * Each id is the id of the rule's D3
 * semantic migration entry, so a finding, the upgrade guide and the stored
 * preview's TODO line share one name. A later rule joins by reporting through
 * {@link reportAtRestToleratedRule} under its own entry's id and adding that id
 * here; ⛔ nothing joins without a ruling. A structural error (an unknown key,
 * a wrong type) is never in it: such a body has no meaning to load. A retired
 * value is not one while the platform still reads it: `'business_unit'` still
 * answers "no owner the platform can read" (`data/private-object-owner.ts`).
 * Nor is a retired key whose whole effect the platform still answers: the
 * approval node refuses to look an approver up by `organization`, as it did under
 * every posture a deployment can request, and the rest of the flow never read it.
 *
 * ## The posture is the caller's, and explicit
 *
 * Every parse is strict unless it runs inside {@link parseAtRest}: a rule in
 * the set raises an ordinary issue there, so `FlowSchema.parse`,
 * `defineFlow`, `os validate`, the metadata save door and every publish keep
 * refusing exactly as before. The doors that read a body already at rest —
 * the artifact reader in `@objectstack/core`, the engine's arming — take a
 * REQUIRED posture and pass `'at-rest'` on their load paths, so no caller gets
 * tolerance by default and no caller loses it by default.
 *
 * ## Mechanism
 *
 * {@link parseAtRest} parses twice only when it must. The first parse is the
 * strict one; when it fails and some of its issues are rules of the set, it
 * parses again with the posture raised, during which
 * {@link reportAtRestToleratedRule} records nothing — so the second parse
 * returns the parsed data the engine needs, transforms and defaults applied.
 * The findings are the first parse's issues for those rules, so their paths
 * are the full paths zod built (`manifest.flows.2.edges.12`), never a
 * refinement's relative one. The posture is module state keyed by
 * `Symbol.for`, so the ESM and CJS builds of this package — and two copies of
 * it in one process — share it; it is a depth counter, raised and lowered in a
 * `try`/`finally` around one SYNCHRONOUS parse, so it cannot leak into a parse
 * that did not ask for it. ⛔ Sync only: a schema with an async refinement
 * throws in `safeParse` before the posture matters.
 */

import type { z } from 'zod';
import { DASHBOARD_WIDGET_DUPLICATE_ID_RULE_ID } from '../ui/duplicate-widget-ids';

/**
 * The sequential durable-pause rule (#38875): a branch that parks the run,
 * taken before other out-edges of the same node. Its D3 entry's id.
 */
export const FLOW_SEQUENTIAL_PAUSE_RULE_ID = 'flow-sequential-branch-durable-pause-refused' as const;

/**
 * The concurrent durable-pause rule (#38838): two durable pauses on
 * concurrent branches of one fan-out. Its D3 entry's id.
 */
export const FLOW_CONCURRENT_PAUSE_RULE_ID = 'flow-concurrent-branch-durable-pause-refused' as const;

/**
 * The book `include` pattern rule (#41264): a doc-name pattern holding a `?`,
 * which is not part of the pattern grammar. Its D3 entry's id.
 */
export const BOOK_INCLUDE_QUESTION_MARK_RULE_ID = 'book-include-question-mark-refused' as const;

/**
 * The retired object ownership value (#45641): `ownership: 'business_unit'`,
 * which left the vocabulary because it did the same as `'org'`. Its D3 entry's
 * id.
 */
export const OBJECT_OWNERSHIP_BUSINESS_UNIT_RULE_ID = 'object-ownership-business-unit-retired' as const;

/**
 * The retired approver key (#44088): `organization` on an approver of an
 * `approval` node, which looked the approver up in another organization. Its D3
 * entry's id.
 */
export const APPROVER_ORGANIZATION_RULE_ID = 'approval-approver-organization-retired' as const;

/**
 * The tightening rules a body at rest is loaded past with a finding — exactly
 * these: the two flow rules the ruling's implementing order named, the book
 * `include` pattern rule, the dashboard widget-id rule, whose id
 * (`ui-dashboard-widget-duplicate-id-refused`) is declared beside its
 * predicate in `ui/duplicate-widget-ids.ts` (see the module header), the
 * retired object ownership value, and the retired approver key. Each is a
 * D3 semantic migration entry's id.
 */
export const AT_REST_TOLERATED_RULES = Object.freeze([
  FLOW_SEQUENTIAL_PAUSE_RULE_ID,
  FLOW_CONCURRENT_PAUSE_RULE_ID,
  BOOK_INCLUDE_QUESTION_MARK_RULE_ID,
  DASHBOARD_WIDGET_DUPLICATE_ID_RULE_ID,
  OBJECT_OWNERSHIP_BUSINESS_UNIT_RULE_ID,
  APPROVER_ORGANIZATION_RULE_ID,
] as const);

/** One rule of {@link AT_REST_TOLERATED_RULES}. */
export type AtRestToleratedRuleId = (typeof AT_REST_TOLERATED_RULES)[number];

/**
 * How a door reads a body: `strict` refuses every rule, as a save or a publish
 * does; `at-rest` loads a body already published or stored past the rules of
 * {@link AT_REST_TOLERATED_RULES}, reporting each hit as an
 * {@link AtRestFinding}.
 */
export type ParsePosture = 'strict' | 'at-rest';

/**
 * One hit of a tolerated rule on a body loaded at rest. `message` is the
 * rule's own refusal sentence, the one a save of the same body answers with —
 * it names the node and the edges; {@link describeAtRestFinding} adds what
 * loading it means.
 */
export interface AtRestFinding {
  /** The rule's id: its D3 semantic migration entry's id. */
  readonly ruleId: AtRestToleratedRuleId;
  /** Where the rule hit, as the full path of the parse that found it. */
  readonly path: ReadonlyArray<PropertyKey>;
  /** The rule's refusal sentence, verbatim. */
  readonly message: string;
}

/** What {@link parseAtRest} answers: zod's own result, plus the findings. */
export type AtRestParseResult<T> =
  | { readonly success: true; readonly data: T; readonly findings: readonly AtRestFinding[] }
  | { readonly success: false; readonly error: z.ZodError; readonly findings: readonly AtRestFinding[] };

/** The `params` key a tolerated rule's issue carries its id under. */
const RULE_PARAM = 'atRestToleratedRule';

const POSTURE_KEY: symbol = Symbol.for('@objectstack/spec:at-rest-posture');

interface PostureState { depth: number }

function postureState(): PostureState {
  const holder = globalThis as unknown as Record<symbol, PostureState | undefined>;
  let state = holder[POSTURE_KEY];
  if (!state) {
    state = { depth: 0 };
    holder[POSTURE_KEY] = state;
  }
  return state;
}

/**
 * Report one hit of a tolerated rule from inside a refinement. Under the
 * strict posture — every parse that is not {@link parseAtRest}'s second pass —
 * it raises the issue exactly as `ctx.addIssue` would, tagged with the rule's
 * id; under the at-rest posture it raises nothing, so the parse succeeds.
 */
export function reportAtRestToleratedRule(
  ctx: z.RefinementCtx,
  ruleId: AtRestToleratedRuleId,
  issue: { readonly path: ReadonlyArray<string | number>; readonly message: string },
): void {
  if (postureState().depth > 0) return;
  ctx.addIssue({ code: 'custom', path: [...issue.path], message: issue.message, params: { [RULE_PARAM]: ruleId } });
}

/** The tolerated rule a zod issue reports, when it is one. */
function toleratedRuleOf(issue: z.core.$ZodIssue): AtRestToleratedRuleId | undefined {
  if (issue.code !== 'custom') return undefined;
  const id = (issue.params as Record<string, unknown> | undefined)?.[RULE_PARAM];
  return typeof id === 'string' && (AT_REST_TOLERATED_RULES as readonly string[]).includes(id)
    ? (id as AtRestToleratedRuleId)
    : undefined;
}

/**
 * Parse `value` at rest: a body already published or stored, loaded past the
 * rules of {@link AT_REST_TOLERATED_RULES} with one finding per hit, refused
 * for anything else exactly as `schema.safeParse` refuses it.
 *
 * - The strict parse passes → its result, no findings.
 * - It fails on tolerated rules only → the data of a parse with those rules
 *   lowered, and one finding per hit.
 * - It fails on anything else → refused; the error is the lowered parse's, so
 *   it names what an at-rest read refuses, and `findings` still lists the
 *   tolerated hits beside it.
 */
export function parseAtRest<S extends z.ZodType>(schema: S, value: unknown): AtRestParseResult<z.output<S>> {
  const strict = schema.safeParse(value);
  if (strict.success) return { success: true, data: strict.data, findings: [] };
  const findings: AtRestFinding[] = [];
  for (const issue of strict.error.issues) {
    const ruleId = toleratedRuleOf(issue);
    if (ruleId) findings.push({ ruleId, path: [...issue.path], message: issue.message });
  }
  if (findings.length === 0) return { success: false, error: strict.error, findings };
  const state = postureState();
  state.depth += 1;
  let lowered: ReturnType<S['safeParse']>;
  try {
    lowered = schema.safeParse(value) as ReturnType<S['safeParse']>;
  } finally {
    state.depth -= 1;
  }
  return lowered.success
    ? { success: true, data: lowered.data as z.output<S>, findings }
    : { success: false, error: lowered.error as z.ZodError, findings };
}

/**
 * Parse under `posture`: {@link parseAtRest} for `at-rest`, the plain
 * `safeParse` (no findings) for `strict`. The one switch a door with a
 * required posture reads through.
 */
export function parseWithPosture<S extends z.ZodType>(
  schema: S,
  value: unknown,
  posture: ParsePosture,
): AtRestParseResult<z.output<S>> {
  if (posture === 'at-rest') return parseAtRest(schema, value);
  const strict = schema.safeParse(value);
  return strict.success
    ? { success: true, data: strict.data, findings: [] }
    : { success: false, error: strict.error, findings: [] };
}

/**
 * What loading a body carrying the rule means. For a flow, what the engine's
 * run-time guard does: the sequential shape is judged at the pause itself,
 * the concurrent one by a watch on the branches still running, which holds
 * only in process memory. For a book, that it loads. For a dashboard, that it
 * loads with both widgets and what the shared id leaves ambiguous. For an
 * object, that its records have no owner. For an approver, that its own step is
 * the one thing that fails, when it looks that approver up.
 */
const RUN_TIME_GUARD: Readonly<Record<AtRestToleratedRuleId, string>> = {
  [FLOW_SEQUENTIAL_PAUSE_RULE_ID]:
    'The flow is armed and runs: when a run parks inside that branch while a later edge of the same node would '
    + 'still be taken, the run fails at the pause, naming the edge, instead of dropping it; a run whose later '
    + 'conditions do not hold (complementary conditions) parks and resumes as written.',
  [FLOW_CONCURRENT_PAUSE_RULE_ID]:
    'The flow is armed and runs: when a second branch parks after the first, the run fails, naming the branches, '
    + 'instead of dropping one. That watch lives in the engine\'s process memory, so an engine restart between the '
    + 'first pause and the later branch keeps the old behaviour (the run stays parked and the later branch\'s work '
    + 'is lost without a word).',
  [BOOK_INCLUDE_QUESTION_MARK_RULE_ID]: 'The book is loaded.',
  [DASHBOARD_WIDGET_DUPLICATE_ID_RULE_ID]:
    'The dashboard is loaded and both widgets render, but everything that names a widget by its id (a global '
    + 'filter\'s `targetWidgets`, the translation keys, the designer\'s selection) cannot tell them apart.',
  [OBJECT_OWNERSHIP_BUSINESS_UNIT_RULE_ID]:
    'The object is loaded and works as before: the platform adds no `owner_id` to it, so on a private object '
    + 'no member is the owner of a record.',
  [APPROVER_ORGANIZATION_RULE_ID]:
    'The flow is armed and runs, and its open requests can be decided: only the approval step that carries the key '
    + 'fails, with the sentence above, when it looks that approver up.',
};

/** What a finding's warning tells its author to rewrite, by the body the rule judges. */
const REWRITE: Readonly<Record<AtRestToleratedRuleId, string>> = {
  [FLOW_SEQUENTIAL_PAUSE_RULE_ID]: 'Rewrite the flow',
  [FLOW_CONCURRENT_PAUSE_RULE_ID]: 'Rewrite the flow',
  [BOOK_INCLUDE_QUESTION_MARK_RULE_ID]: 'Rewrite the pattern',
  [DASHBOARD_WIDGET_DUPLICATE_ID_RULE_ID]: 'Rename the repeated widget id',
  [OBJECT_OWNERSHIP_BUSINESS_UNIT_RULE_ID]: 'Change `ownership`',
  [APPROVER_ORGANIZATION_RULE_ID]: 'Change the approver',
};

/**
 * The warning a door logs or serves for one finding: that the body was loaded
 * although a save refuses it, the rule's own sentence (for a flow, node and
 * edges named), what loading it means (for a flow, what it does at run time,
 * and the limit of that guard), and what to rewrite.
 */
export function describeAtRestFinding(finding: AtRestFinding): string {
  const where = finding.path.length > 0 ? ` at \`${finding.path.map(String).join('.')}\`` : '';
  return `Loaded as stored although a save or publish refuses it (\`${finding.ruleId}\`)${where}: `
    + `${finding.message.trim()} ${RUN_TIME_GUARD[finding.ruleId]} ${REWRITE[finding.ruleId]} as the sentence above `
    + 'prescribes; its next save is refused until then.';
}
