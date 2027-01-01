// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #4698 — "declared but never read", made decidable for ONE surface.
 *
 * The issue behind this file reported three shapes that pass `os validate`,
 * `os lint`, `tsc` and a full test suite while the runtime never reads them.
 * The useful invariant it names is the ledger discipline's: **a key that
 * nothing reads should not validate clean.** The hard part is not the
 * sentiment, it is the PREDICATE — "is this key read?" is only a lint question
 * when the answer is computable from the authored metadata alone. Most of the
 * time it is not: a repo-wide grep for a reader is famously not evidence of
 * absence (#4604), and a consumer can live in another package, another repo, or
 * a plugin nobody has installed yet (#4914).
 *
 * A sharing rule's `condition` is the case where the predicate is EXACT, and
 * that is the whole reason this rule exists and its neighbours are deferred:
 *
 *   The one runtime consumer of a stack-declared `sharingRules[].condition` is
 *   `createDeclaredSharingRuleSource` (plugin-sharing — the registry read
 *   enforcement uses since ADR-0131 D2 retired the boot seeder), and the ONLY
 *   thing it does with the key is hand it to `compileCelToFilter(condition,
 *   { variables: {}, fields })`, `fields` being the columns the object declares.
 *   A condition that does not lower is not degraded, not
 *   partially applied and not deferred — the rule is SKIPPED (ADR-0049: never
 *   served as a permissive match-all), so enforcement never reads it and it
 *   grants nothing at all. The only trace is one WARN line.
 *
 * So this rule does not model the consumer, guess at it, or grep for it. It
 * calls the consumer's own decision procedure, from the same package
 * (`@objectstack/formula`), on the same input, with the same options. The
 * verdict is bit-identical to the seeder's by construction — there is no
 * heuristic to drift and no false positive that is not also a real skip.
 *
 * ## The second consumer: the rule's ANCHOR object (#9698)
 *
 * `condition` is not the only field of a declared sharing rule with an exact
 * predicate. `object` has one too, and a different consumer:
 * `SharingRuleService.reconcile` hands each resolved row to
 * `SharingService.grant`, whose `assertNotInertGrant` pre-flight (ADR-0111 D7)
 * REFUSES a grant whose `sys_record_share` row no gate could ever consult. Two
 * of `inertGrantReason`'s arms are decidable before anything boots — the
 * anchor object's effective sharing model being `public`, and its being a
 * `controlled_by_parent` detail — and {@link anchorFindings} reports exactly
 * those two, mirroring the runtime's own function rather than modelling it.
 *
 * ## The third: the field a rule takes its business unit from (ADR-0172)
 *
 * With `sharedWith.expandAs` the rule names a field of the record, and what a rule
 * may name is decided by the object's document alone: {@link unitFieldFindings} asks
 * `judgeRecordUnitField`, the verdict the sharing service refuses by.
 *
 * The arms of this file are therefore the parts of one question,
 * "will this declared grant ever exist?", answered over the fields that
 * can decide it. They are reported independently: an inert anchor and an
 * unlowerable condition are different defects on different fields with
 * different fixes, and fixing one does not reveal the other any earlier.
 *
 * ## Why `error`
 *
 * `SharingRuleSchema`'s own docblock makes the claim this rule enforces: "The
 * whole authorable surface is enforced — nothing here validates and then
 * silently does nothing (ADR-0078)." Until now that sentence held for every
 * part of the shape EXCEPT the one field carrying the author's intent. There is
 * no reading under which an unlowerable condition does what it says: the grant
 * does not exist. Per the severity bar `lint-flow-patterns.ts` states — gate
 * when no reading of the metadata behaves as written — that is an `error`, not
 * a warning. It fails closed (the recipient under-sees rather than over-sees),
 * which is why it was survivable, not why it is acceptable.
 *
 * [#25549] One arm is no longer an `error`: on a `public` anchor the runtime
 * admits the grant for a recipient who is an `external` member of the record's
 * organization (the external floor consults a share row there) and refuses the
 * rest, so that rule IS live for its external half. Whether a rule's audience
 * is external is runtime data, not metadata, so the arm reports a `warning`
 * saying what the rule does — "effective for external recipients only".
 *
 * Measured before shipping: every sharing-rule condition and RLS predicate
 * declared anywhere in this repo (examples, platform permission sets) lowers
 * cleanly, so the gate turns nothing red that works today.
 *
 * The anchor arm's severity is the same verdict on a stronger runtime fact —
 * `assertNotInertGrant` does not skip and log, it THROWS — but its blast
 * radius was NOT zero, and that is recorded rather than smoothed over.
 * Measured across every sharing rule declared in this repo at the time it
 * landed: 5 declarations, of which 3 fire, ALL of them in `examples/app-crm`,
 * whose three rules are anchored on `public_read_write` objects and have
 * therefore been failing their boot backfill on every boot of that app. Those
 * three are repaired in the same change (see the changeset). The remaining 2
 * — `examples/app-showcase`'s, both on `private` objects — stay silent, which
 * is the direction that had to be proven and not merely hoped for.
 *
 * ## The two ids of `condition`, and why not one
 *
 * `compileCelToFilter` fails for three reasons; two of them are authoring
 * mistakes with DIFFERENT fixes, so they get different ids rather than one id
 * with a branchy message (allowlists and `--json` consumers key on the id):
 *
 *  - `unsupported` → {@link SHARING_RULE_UNLOWERABLE_CONDITION}. The shape is
 *    outside the pushdown subset: a function call (`has(...)`, `size(...)`),
 *    arithmetic, a ternary, or a cross-object path (`record.account.region`).
 *    This is the issue's measured instance — an author following the guidance
 *    that is correct for object VALIDATIONS (where `has()` is interpreted, not
 *    lowered) writes silently inert security metadata.
 *  - `unresolved-variable` → {@link SHARING_RULE_RUNTIME_VARIABLE_CONDITION}.
 *    The condition reads `current_user.*`. Criteria sharing rules are
 *    MATERIALIZED — the registry read compiles one static `criteria` filter per rule and
 *    the evaluator writes `sys_record_share` grants from it — so there is no
 *    "current user" at compile time and the compiler correctly refuses. The fix
 *    is a different mechanism, not a different spelling, which is exactly why
 *    it earns its own id — and WHICH mechanism is decided by the anchor's
 *    `sharingModel`, because the security layers are AND-composed. RLS
 *    NARROWS: it is the right answer on `public_read` / `public_read_write`,
 *    where the sharing layer imposes nothing on reads, and structurally the
 *    WRONG one on `private`, where the sharing layer has already withheld the
 *    row and an AND term can only withhold more (an RLS "widener" there lints
 *    clean and grants nothing). The id's `os explain` entry carries that split
 *    rather than the unqualified "use RLS" the hint shipped with; the one-line
 *    hint names the route that holds on every model (keep the record's own
 *    properties, name the audience in `sharedWith`) and recommends no RLS at
 *    all, and the tests pin both, so neither can regress to advice that
 *    cannot work.
 *  - `parse-error` → deliberately NOT reported here. CEL syntax is
 *    `validateStackExpressions`' surface and it already gates this same field
 *    (`stack.sharingRules[].condition`). Reporting it twice, in two
 *    vocabularies, would make the second report noise — and the first one is
 *    the better message, because it is written about syntax.
 *
 * ## A field compared with a field that holds a list or an object (#19886)
 *
 * `record.status != record.tags`, with `tags` a `json` field or a `multiple`
 * lookup, LOWERS — to `{ status: { $ne: { $field: 'tags' } } }` — because the
 * compiler knows the predicate's text and not the object's field types. So the
 * seeder's verdict is `ok` and the rule is seeded. The runtime refuses it one
 * step later. Measured through the real `SharingServicePlugin` (seeding, hook
 * binding, the boot backfill) on driver-sql and driver-sqlite-wasm: every
 * criteria query such a rule runs answers `INVALID_FILTER` / 400, because
 * driver-sql refuses a cross-field comparison against such a column by its
 * DECLARED type; `SharingRuleService` reads the refused query as matching no
 * record; and the rule grants nothing, at boot and on every later write, behind
 * one WARN line per rule. The scalar field-to-field controls granted and
 * enforced in the same run. (driver-memory reads a `{ $field }` comparand as a
 * literal for EVERY field-to-field comparison, scalar ones included, so it is
 * no evidence either way.)
 *
 * The compiler cannot see this, so this arm is the one place the rule judges
 * more than the seeder's call: it reads the LOWERED filter against the declared
 * field map, through the same classification the RLS rule uses
 * (`listHoldingComparisons`, which reads the spec's `STRUCTURED_JSON_TYPES` and
 * `isMultiValueField`, the two sets driver-sql refuses by). It keeps the
 * unlowerable id: the fix is the same rewrite of the predicate, and the same
 * class's literal spelling (`record.status == ['a', 'b']`) is already reported
 * under that id, refused by the compiler rather than by the driver. A column
 * the graph cannot answer for — an object this stack does not declare, a field
 * map it cannot read, a name it does not declare — is not judged here.
 *
 * ## A field compared with a field of another comparison class (#20347)
 *
 * `record.status != record.amount` (text vs number) and
 * `record.status != record.photo` (text vs a single image) hold no list, so the
 * arm above lets them through, and they lower and are seeded just the same. The
 * criteria query they run meets the same driver-sql check one clause later:
 * driver-sql compiles a column-to-column comparison only between two columns of
 * ONE comparison class and refuses the file family and formula fields outright,
 * with the same `INVALID_FILTER` / 400 the list-holding class gets — so the
 * consequence above holds word for word. The classification is the spec's
 * (`crossFieldComparisonVerdict`, `@objectstack/spec/data`), read through the
 * RLS rule's `crossClassComparisons`, which leaves every comparison against a
 * list or an object to the arm above: one comparison, one finding. Same id, for
 * the same reason the arm above keeps it.
 *
 * ## What this rule deliberately does NOT do
 *
 *  - **It does not re-implement `isMatchAllCriteria`.** The seeder's second
 *    guard (skip a condition that lowers to a filter constraining nothing)
 *    lives in `plugin-sharing`, and `@objectstack/lint` never depends on a
 *    runtime. Copying it here would fork the one definition of "this predicate
 *    constrains nothing" that `rule-criteria.ts` exists to be. It is also
 *    unreachable from this door: every AST the compiler lowers yields a
 *    concrete field predicate, so a lowering CEL condition cannot produce a
 *    match-all filter. `matchAllIsUnreachable` in the tests pins that claim
 *    against the compiler rather than asserting it in prose.
 *  - **It does not judge RLS `using` / `check`** — its sibling rule
 *    `validate-rls-predicate-enforceability.ts` does (#4983). Same class, same
 *    compiler, but a different decision procedure: RLS asks
 *    `isSupportedRlsExpression`, which first bridges the legacy SQL-ish subset
 *    through `sqlPredicateToCel`. Both used to live in `plugin-security`, so
 *    judging RLS from here meant importing a runtime (forbidden) or copying the
 *    bridge (forking the predicate — the thing this file's opening paragraph
 *    refuses to do). #4983 hoisted both into `@objectstack/formula` and then
 *    wrote the gate against the hoisted predicate, which is why the split is
 *    two rules over two surfaces and still exactly two definitions.
 *  - **It does not look at flow / hook `condition`s.** Those are INTERPRETED by
 *    the CEL engine, not lowered to a filter, so the whole language is in scope
 *    there and non-pushdownability means nothing. Reusing this predicate on
 *    them would reject working metadata — the false-positive direction that is
 *    worse than the gap.
 */

import { compileCelToFilter } from '@objectstack/formula';
import {
  defaultVisibilityOf, isPlatformObjectSchema, referenceCarrierOf, resolveInjectedSystemColumns,
} from '@objectstack/spec/data';
import { judgeRecordUnitField, type RecordUnitFieldRefusal } from '@objectstack/spec/security';
import { indexObjectGraph, objectsAsServed, objectsWithoutTiedFields, recordsOf, type ObjectGraph } from './object-graph.js';
import {
  crossClassComparisons,
  crossClassVerdict,
  declaredFieldTypes,
  listHoldingComparisons,
  listHoldingVerdict,
  refusalVerdict,
} from './validate-rls-predicate-enforceability.js';

/**
 * A `condition` the runtime cannot evaluate as written: outside the pushdown
 * subset (the rule is never seeded), or a lowered comparison with a field that
 * holds a list or an object, or between two fields that share no comparison
 * class (seeded, and it grants nothing).
 */
export const SHARING_RULE_UNLOWERABLE_CONDITION = 'sharing-rule-unlowerable-condition';
/** A `condition` reading `current_user.*` — unresolvable when grants are materialized. */
export const SHARING_RULE_RUNTIME_VARIABLE_CONDITION = 'sharing-rule-runtime-variable-condition';
/** The anchor object's OWD is already the widest — sharing has nothing to widen. */
export const SHARING_RULE_OBJECT_NOT_SHAREABLE = 'sharing-rule-object-not-shareable';
/** The anchor object is a master-detail DETAIL — its shares belong to its master. */
export const SHARING_RULE_OBJECT_CONTROLLED_BY_PARENT = 'sharing-rule-object-controlled-by-parent';
/** The field of a rule with `sharedWith.expandAs` is not one a rule may take a business unit from. */
export const SHARING_RULE_UNIT_FIELD_INVALID = 'sharing-rule-unit-field-invalid';

/** [ADR-0117 D6] The rule shares only within the record's company, and records of the anchor object are marked with none. */
export const SHARING_RULE_OBJECT_WITHOUT_COMPANY = 'sharing-rule-object-without-company';

export type SharingRuleEnforceabilitySeverity = 'error' | 'warning';

export interface SharingRuleEnforceabilityFinding {
  severity: SharingRuleEnforceabilitySeverity;
  /** Diagnostic rule id (`sharing-rule-*`). */
  rule: string;
  /** Human-readable location, e.g. `sharing rule "high_value_opps" on object "opportunity"`. */
  where: string;
  /** Config path, e.g. `sharingRules[2].condition`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
}

type AnyRec = Record<string, unknown>;

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/**
 * The `condition` value in the shape the compiler takes.
 *
 * Both authoring tiers reach this rule: `os lint` runs it on the NORMALIZED
 * stack, where a bare string is still a bare string, while `os validate` /
 * `os build` run it after `ExpressionInputSchema` has wrapped that string into
 * `{ dialect: 'cel', source }`. `compileCelToFilter` accepts either, so the
 * verdict does not depend on which tier asked — the property the wiring guard's
 * `input: 'parsed'` entries all have to satisfy.
 *
 * Anything else (a number, an envelope with no `source`) is returned as `null`:
 * the shape is Zod's to reject, and inventing a second complaint about it here
 * would just be the double-report this file avoids for syntax.
 */
function toCompilerInput(condition: unknown): string | { source?: string } | null {
  if (typeof condition === 'string') return condition.trim() ? condition : null;
  if (condition && typeof condition === 'object') {
    const source = (condition as AnyRec).source;
    if (typeof source === 'string' && source.trim()) return { source };
  }
  return null;
}

/*
 * [#22161] The `fix:` lines. Each finding's `hint` is one remedy sentence of
 * at most 200 characters; the subset it rewrites into, the comparison classes
 * with the types each holds, and which mechanism replaces a `current_user`
 * read on which sharing model are each id's `os explain` entry
 * (`rule-explanations.ts`), held to their sources by this file's test.
 */

/** Rewrite into the lowerable subset — the compiler's `unsupported` arm. */
const LOWERABLE_REWRITE =
  'Rewrite `condition` inside the lowerable subset: comparisons, `in`, `&&` `||` `!`, null tests and string ' +
  'methods over single-column `record.<field>` paths; write `has(record.x)` as `record.x != null`';

/**
 * Keep the record's own properties, name the audience — the `unresolved-variable`
 * arm. ⛔ It names no RLS: an RLS policy is the remedy on a `public_read` /
 * `public_read_write` anchor only, and grants nothing on `private` (this file's
 * header), so the model-qualified split is the explanation's, never this line's.
 */
const RUNTIME_VARIABLE_REMEDY =
  "Keep only the record's own properties in `condition` (e.g. `record.stage == 'closed_won'`) and name the " +
  "audience in `sharedWith`; what replaces `current_user` depends on the object's sharingModel";

/** Name a field that holds one unit, and what no metadata says (the recipient arm). */
const UNIT_FIELD_REMEDY =
  'Name a single `lookup` or `master_detail` field to `sys_business_unit` that the application declares; the ' +
  'database must also store one grant per business unit, which this check cannot know';

/*
 * [#22161] The verdict clauses. Every finding of this rule's ids prints one
 * verdict sentence; what the seeder, the criteria query and the grant
 * pre-flight do with the rule — and the measurements behind it — is each id's
 * `os explain` entry (`rule-explanations.ts`, the "Row-level security and
 * sharing rules" block). The finding does not echo the condition: its `path`
 * names it, and the condition is author text of any length.
 */

/** A condition that does not lower: the seeder skips the rule — both condition ids. */
const NEVER_SERVED = 'so the rule is never served and grants nothing';

/** A lowered condition the driver refuses on every criteria query — both comparison arms. */
const CRITERIA_QUERY_REFUSED = 'so its criteria query is refused (INVALID_FILTER / 400) and it grants nothing';

/**
 * The finding for a lowered `condition` that compares a field with a field
 * holding a list or an object, or `null` when it compares none (see this
 * file's header). The consequence is the one measured through the real
 * plugin-sharing on the SQL drivers.
 */
function listHoldingFinding(
  graph: ObjectGraph,
  object: string,
  filter: Record<string, unknown>,
  at: { where: string; path: string },
): SharingRuleEnforceabilityFinding | null {
  const comparisons = listHoldingComparisons(graph, object, filter);
  if (comparisons.length === 0) return null;
  return {
    severity: 'error',
    rule: SHARING_RULE_UNLOWERABLE_CONDITION,
    where: at.where,
    path: at.path,
    message: `condition ${listHoldingVerdict(comparisons)}, ${CRITERIA_QUERY_REFUSED}`,
    hint:
      "Compare with a single-valued column or a literal (`record.status in ['open', 'pending']`), or keep the " +
      'value the rule keys on in a single-valued field and compare with that',
  };
}

/**
 * The finding for a lowered `condition` that compares two fields sharing no
 * comparison class — text vs number, or a file / formula field — or `null`
 * when it compares none (see this file's header). The classification is the
 * spec's, read through the RLS rule's `crossClassComparisons`; the consequence
 * is the list-holding arm's, because driver-sql refuses both classes with the
 * same check on the same criteria query.
 */
function crossClassFinding(
  graph: ObjectGraph,
  object: string,
  filter: Record<string, unknown>,
  at: { where: string; path: string },
): SharingRuleEnforceabilityFinding | null {
  const comparisons = crossClassComparisons(graph, object, filter);
  if (comparisons.length === 0) return null;
  return {
    severity: 'error',
    rule: SHARING_RULE_UNLOWERABLE_CONDITION,
    where: at.where,
    path: at.path,
    message: `condition ${crossClassVerdict(comparisons)}, ${CRITERIA_QUERY_REFUSED}`,
    hint:
      'Compare a field only with a field of its comparison class, or with a literal; if both columns do hold ' +
      'comparable values, one is declared with the wrong type: fix the declaration',
  };
}

/**
 * The object's effective sharing model, as `SharingService` computes it: the
 * bucket of `defaultVisibilityOf` (`@objectstack/spec/data`), the one function
 * that splits a default visibility, which `effectiveSharingModel` in
 * `packages/plugins/plugin-sharing/src/sharing-service.ts` answers too. A value
 * it does not know (a retired ADR-0090 D4 alias such as `read`) fails CLOSED to
 * `private`: sharing IS enforced there, the rule is live, and the value itself
 * is `security-owd-alias`' finding.
 *
 * ## Why this cannot drift into a false positive
 *
 * Every input this function reads is AUTHORED metadata, and none of it is
 * resolved, defaulted or injected between the authoring tier and the runtime:
 *
 *  - `sharingModel` is `z.enum([...]).optional()` on `ObjectSchema` with **no
 *    `.default()`**, so "authored `private`" and "absent" stay distinguishable
 *    after parsing. (This is exactly the distinction a `.default()` erases —
 *    the trap that made a neighbouring one-line tightening reject 96
 *    declarations instead of 1.)
 *  - The runtime's `schema?.security?.sharingModel` fallback is unreachable
 *    for any stack an author can ship: `ObjectSchema` is strict and declares no
 *    `security` key, so a stack nesting the OWD there is REFUSED, not stripped.
 *    `owdOf` in `validate-security-posture.ts` records the same finding.
 *  - `isSystem` / the `sys_` name prefix are authored too. `isSystem` carries
 *    `.default(false)`, which is why this reads `=== true` exactly as the
 *    runtime does — the default and the explicit `false` are the same verdict.
 *
 * So the linter and the service answer from the same bytes. What this function
 * deliberately does NOT model is the part of the runtime verdict that is not in
 * the metadata — see the `## What this rule deliberately does NOT do` section.
 */
export function effectiveSharingModelOf(obj: AnyRec): 'private' | 'read' | 'public' {
  return defaultVisibilityOf(obj).bucket;
}

/** The master a `controlled_by_parent` detail derives its access from, if named. */
function masterOf(obj: AnyRec): string | undefined {
  for (const f of recordsOf(obj.fields)) {
    if (f.type === 'master_detail') {
      // [#18550] Through the ONE arbiter. An unreadable carrier used to read
      // as "this master_detail names no master", so a `controlled_by_parent`
      // detail whose master IS declared answered `undefined` here and the
      // arm that needs the master went quiet. Absence still answers
      // `undefined` and falls through to the `return undefined` below.
      const ref = referenceCarrierOf({ reference: f.reference }, 'validate-sharing-rule-enforceability masterOf');
      if (ref) return ref;
    }
  }
  return undefined;
}

/**
 * The rule's ANCHOR arm: would a `sys_record_share` row on `rule.object` ever
 * be consulted?
 *
 * This is the second runtime consumer of a declared sharing rule, and it
 * refuses for reasons the `condition` arm above cannot see.
 * `SharingRuleService.reconcile` calls `SharingService.grant` per resolved
 * row; `grant` runs `assertNotInertGrant`, which THROWS
 * `SHARING_NOT_ENABLED` when `inertGrantReason` names one (ADR-0111 D7). Two
 * of that function's arms are decidable from authored metadata alone, and they
 * are the two this arm reports.
 *
 * ## Why the boot WARN is not the diagnostic
 *
 * The refusal surfaces as one WARN per rule inside the boot diagnostics block
 * — but only for a rule whose criteria matched at least one seeded row.
 * Measured on the stock showcase: THREE rules were in this state and only TWO
 * warned. The third's compound condition matched nothing, so `reconcile` built
 * an empty desired set, never reached `grant`, and never threw. It was exactly
 * as dead as the other two and produced no diagnostic at all. The WARN is a
 * function of the DATA; the defect is a property of the DECLARATION, which is
 * why it belongs here.
 *
 * ## Two ids, because the two arms are not the same failure
 *
 * Measured against a real `SharingService` over an in-memory engine (grant +
 * `buildReadFilter`, all three postures), the arms differ in the direction
 * that decides the wording:
 *
 *  - **`public` OWD** → grant refused for an internal recipient,
 *    `buildReadFilter` returns `null` for an internal reader, zero share rows
 *    for staff. Nothing is filtered for them, so the intended staff audience
 *    already reads every row — and so does everyone else. Nobody UNDER-sees;
 *    the harm is that the declaration advertises a restriction that does not
 *    exist. An `external` recipient is admitted and its row is consulted
 *    (#25549), which is why this arm is a `warning`.
 *  - **`controlled_by_parent`** → grant refused with a DIFFERENT reason
 *    ("share the master record instead"), and the detail's visibility comes
 *    from its master's path (ADR-0055), not from this rule. Here the author
 *    genuinely believes a grant exists when it does not, and the intended
 *    recipient may see nothing.
 *
 * Different cause, different fix, different thing to tell the author — so two
 * ids, the same reasoning that split the two `condition` ids above.
 *
 * ## What this arm deliberately does NOT do
 *
 *  - **It does not judge the `owner_id` arm.** `inertGrantReason` also refuses
 *    an object with no owner field, but `owner_id` is INJECTED by the schema
 *    registry (`packages/objectql/src/registry.ts`) — absent from authored
 *    metadata by design, present on the runtime schema. Asserting it here
 *    would fail every object that correctly does not declare it by hand. The
 *    same exclusion, for the same reason, is written into the showcase's own
 *    guard.
 *  - **It does not judge the `bypassObjects` or federated-anchor arms.** The
 *    bypass set is plugin CONFIGURATION (`SharingPluginOptions.bypassObjects`
 *    plus a built-in list), not stack metadata, so it is not in this door's
 *    input at all; the federated phantom-anchor arm is a provenance test over
 *    an injected column, i.e. the `owner_id` exclusion one layer in.
 *  - **It does not report an unresolvable `rule.object`.** A name this stack
 *    does not declare is absence of EVIDENCE, not evidence of inertness — the
 *    object may be contributed by a plugin or an upstream stack. The runtime
 *    draws the same line: `assertSharingEnforced` treats existence as a
 *    SEPARATE verdict from inertness, and deliberately does not hard-fail the
 *    rule evaluator's system-context pass on an unregistered name.
 */
function anchorFindings(
  rule: AnyRec,
  index: number,
  objectsByName: Map<string, AnyRec>,
): SharingRuleEnforceabilityFinding[] {
  const object = str(rule.object);
  if (!object) return [];
  const target = objectsByName.get(object);
  if (!target) return [];

  const name = str(rule.name) || String(index);
  const where = `sharing rule "${name}" on object "${object}"`;
  const path = `sharingRules[${index}].object`;
  const owd = target.sharingModel;

  // Mirrors `inertGrantReason`'s own order: the `controlled_by_parent` test
  // runs FIRST and returns its own reason, before the `effectiveSharingModel`
  // test that also maps that value to `public`. Same order here, so the author
  // gets the specific fix-it rather than the generic one.
  if (owd === 'controlled_by_parent') {
    const master = masterOf(target);
    return [{
      severity: 'error',
      rule: SHARING_RULE_OBJECT_CONTROLLED_BY_PARENT,
      where,
      path,
      // [#22161] One verdict sentence; why a detail holds no shares, and what
      // the refused grant leaves the recipients, is the `os explain` entry's.
      message:
        `anchor object "${object}" declares sharingModel 'controlled_by_parent', so its access is derived ` +
        'from its master and the grant is refused (SHARING_NOT_ENABLED)',
      // [#22161] One remedy line; that the detail rows follow the master, and
      // that a baseline of its own is a different decision, are the
      // `os explain` entry's.
      hint:
        `Move the rule onto the master object${master ? ` "${master}"` : ''}, or give "${object}" a ` +
        `sharingModel of its own ('private' or 'public_read') so the rule enforces where it stands`,
    }];
  }

  if (effectiveSharingModelOf(target) !== 'public') return [];

  // The remaining way to reach `public`: an explicit `public_read_write`, or an
  // absent OWD on a SYSTEM object (ADR-0090 D1 keeps the pre-existing public
  // fall-through for `isSystem` / `sys_*`; a CUSTOM object with no OWD fails
  // closed to `private`, so it is NOT reported here).
  const declared =
    owd != null
      ? `declares sharingModel '${str(owd)}'`
      : 'declares no sharingModel and is a system object, which resolves to public';

  // [#25549] Advice, not a refusal: the runtime admits this rule's grants for
  // the recipients who are `external` members of the record's organization
  // (their owner_only floor consults a share row on a public object) and skips
  // the rest. Whether the rule's audience is external is runtime data
  // (`sys_member.role`), not metadata, so this door can say what the rule does
  // and cannot say it is wrong.
  return [{
    severity: 'warning',
    rule: SHARING_RULE_OBJECT_NOT_SHAREABLE,
    where,
    path,
    // [#22161] One verdict sentence; why a public baseline has nothing to
    // widen for staff, and the measured read filter, is the `os explain` entry's.
    message:
      `anchor object "${object}" ${declared}, so the rule is effective for external recipients only`,
    // [#22161] One remedy line naming the honest choices; how to tell which
    // half is wrong, and why re-homing the rule fixes nothing, are the
    // `os explain` entry's.
    hint:
      `Keep it if its audience is external; if staff should be narrowed too, set "${object}"'s ` +
      `sharingModel: 'private' or 'public_read'`,
  }];
}

const declaresField = (object: AnyRec, field: string): boolean => recordsOf(object.fields).some((each) => str(each.name) === field);

/** Why a field gives a rule no business unit, in the words of a verdict of one line. */
const NO_UNIT_FROM: Record<RecordUnitFieldRefusal, string> = {
  'platform-object': 'is on a platform object, where a sharing rule may take a business unit from no field',
  'platform-column': 'is, or is marked as, a column the platform provides, which the application does not fill',
  'no-such-field': 'does not exist on the object',
  unreadable: 'has no definition that can be read',
  'not-one-unit': 'does not hold one business unit',
};

/**
 * [ADR-0172 D4, D5] The recipient arm: may the rule take a business unit from the field it
 * names (`sharedWith.type: 'field'` with `expandAs`)?
 *
 * The verdict is `judgeRecordUnitField`'s, the one the sharing service asks at both doors
 * that store a rule and at its pass, on the same document: a rule it refuses shares nothing.
 *
 * ⛔ It is half of the runtime's answer. Whether the deployment stores one grant row for a
 * business unit is a fact of its database, which no metadata says; where it does not, the
 * same rule is refused there. So the finding says what this check cannot know.
 *
 * An object this stack does not declare is no evidence, as for the anchor arm, unless its
 * name says that it is the platform's. A field two packages tie on is not judged either:
 * which definition wins is registration order.
 */
function unitFieldFindings(
  rule: AnyRec,
  index: number,
  objectsByName: Map<string, AnyRec>,
  judgedByName: Map<string, AnyRec>,
): SharingRuleEnforceabilityFinding[] {
  const sharedWith = rule.sharedWith as AnyRec | undefined;
  if (sharedWith?.type !== 'field' || !sharedWith.expandAs) return [];
  const object = str(rule.object);
  const field = str(sharedWith.value);
  if (!object || !field) return [];
  const target = objectsByName.get(object) ?? (isPlatformObjectSchema({ name: object }) ? { name: object } : undefined);
  if (!target) return [];
  const verdict = judgeRecordUnitField(target, field);
  if (verdict.accepted) return [];
  const tied = declaresField(target, field) && !declaresField(judgedByName.get(object) ?? target, field);
  if (tied) return [];
  return [{
    severity: 'error',
    rule: SHARING_RULE_UNIT_FIELD_INVALID,
    where: `sharing rule "${str(rule.name) || String(index)}" on object "${object}"`,
    path: `sharingRules[${index}].sharedWith.value`,
    message: `field "${field}" ${NO_UNIT_FROM[verdict.reason]}, so the rule shares nothing`,
    hint: UNIT_FIELD_REMEDY,
  }];
}

/**
 * [ADR-0117 D6] The arm of `sharedWith.withinRecordCompany`: does a record of
 * the anchor object carry a company at all?
 *
 * The rule asks the record's `owning_company_id` who may have it. The registry
 * gives that column to an object with an owning person and to no other
 * (`resolveInjectedSystemColumns`), so on an object of another `ownership` every
 * record counts as one without a company, and once the organization has two
 * companies the rule shares with the holders at the top of the group alone. That
 * is a possible wish and never what "within the record's company" says, so it is a
 * `warning`. An object this stack does not declare is not judged, as in
 * {@link anchorFindings}, and the option beside any recipient but a position is the
 * schema's refusal.
 */
function companyFindings(
  rule: AnyRec,
  index: number,
  objectsByName: Map<string, AnyRec>,
): SharingRuleEnforceabilityFinding[] {
  const sharedWith = rule.sharedWith as AnyRec | null | undefined;
  if (!sharedWith || typeof sharedWith !== 'object') return [];
  if (sharedWith.withinRecordCompany !== true || sharedWith.type !== 'position') return [];
  const object = str(rule.object);
  const target = objectsByName.get(object);
  if (!target || resolveInjectedSystemColumns(target).owningCompany) return [];
  return [{
    severity: 'warning',
    rule: SHARING_RULE_OBJECT_WITHOUT_COMPANY,
    where: `sharing rule "${str(rule.name) || String(index)}" on object "${object}"`,
    path: `sharingRules[${index}].sharedWith.withinRecordCompany`,
    message:
      `records of "${object}" are not marked with a company, so with two or more companies the rule shares only ` +
      'with the holders at the top of the group',
    hint:
      `Remove \`withinRecordCompany\` to share with every holder of the position, or give "${object}" an owning ` +
      "person (`ownership: 'user'`) so its records carry a company",
  }];
}

/**
 * Gate stack-declared sharing rules on the three things their runtime consumers
 * do with them: lower the `condition` to a `criteria_json` filter, write a
 * `sys_record_share` row on the `object` the rule is anchored to, and take the
 * business unit from the field a `sharedWith` with `expandAs` names.
 *
 * Pure `(stack) => Finding[]`; tolerates the normalized and the parsed tier.
 */
export function validateSharingRuleEnforceability(stack: unknown): SharingRuleEnforceabilityFinding[] {
  const findings: SharingRuleEnforceabilityFinding[] = [];
  const cfg = (stack ?? {}) as AnyRec;

  // [#30383] The objects as SERVED, every `objectExtensions` field folded in:
  // the criteria query the driver judges runs against the registry's object,
  // so a comparison with a field a sibling package adds is judged on that
  // field's served definition. The fold moves only `fields`: the anchor arm
  // reads the same `sharingModel`, and a `controlled_by_parent` anchor's master
  // is the `master_detail` the served object carries, as the security posture
  // rule's merge (#23210) reads it.
  const served = objectsAsServed(cfg);
  const objectsByName = new Map<string, AnyRec>();
  for (const obj of served.objects) {
    const name = str(obj.name);
    if (name) objectsByName.set(name, obj);
  }
  // The comparison arms judge a field's TYPE, so a field two packages tie on
  // is left out of their graph: which definition wins is registration order.
  const judgedByName = new Map<string, AnyRec>();
  for (const obj of objectsWithoutTiedFields(served)) {
    const name = str(obj.name);
    if (name) judgedByName.set(name, obj);
  }
  // [#19886] The served field map of a rule's ANCHOR, for the list-holding
  // arm — the only object a lowered sharing criterion can address (a
  // cross-object path does not lower) — and for the declared type of a field
  // that stands alone. Built lazily, once per anchor, after the anchor arm, so
  // that arm's own refusal of an unreadable carrier keeps its precedence.
  const graphs = new Map<string, ObjectGraph>();
  const anchorGraph = (object: string): ObjectGraph | null => {
    const target = judgedByName.get(object);
    if (!target) return null;
    let graph = graphs.get(object);
    if (!graph) {
      graph = indexObjectGraph({ objects: [target] });
      graphs.set(object, graph);
    }
    return graph;
  };

  recordsOf(cfg.sharingRules).forEach((rule, index) => {
    anchorFindings(rule, index, objectsByName).forEach((f) => findings.push(f));
    unitFieldFindings(rule, index, objectsByName, judgedByName).forEach((f) => findings.push(f));
    companyFindings(rule, index, objectsByName).forEach((f) => findings.push(f));

    const input = toCompilerInput(rule.condition);
    if (input === null) return;

    const name = str(rule.name) || String(index);
    const object = str(rule.object);
    const where = `sharing rule "${name}"${object ? ` on object "${object}"` : ''}`;
    const path = `sharingRules[${index}].condition`;

    // The seeder's exact call: `compileCelToFilter(r.condition, { variables: {}, fields })`
    // in plugin-sharing's `declared-sharing-rules.ts`. Same function, same options —
    // so `ok === false` here means "this rule will be skipped at boot", not
    // "this rule looks suspicious". [#47569] `fields` are the anchor's served
    // columns, by which a yes/no field may stand alone. An object this stack does
    // not declare, or a field two packages tie on, has no type known here, so a
    // bare field on it stays refused.
    const graph = object ? anchorGraph(object) : null;
    const result = compileCelToFilter(input, { variables: {}, fields: graph ? declaredFieldTypes(graph, object) : undefined });
    if (result.ok) {
      // [#19886] Seeded — and refused by the driver on every criteria query
      // when it compares with a list- or object-holding field (file header).
      const listHolding = graph
        ? listHoldingFinding(graph, object, result.filter as Record<string, unknown>, { where, path })
        : null;
      if (listHolding) findings.push(listHolding);
      // [#20347] …and when it compares two fields that share no comparison
      // class — refused by the same driver check, the same way (file header).
      const crossClass = graph
        ? crossClassFinding(graph, object, result.filter as Record<string, unknown>, { where, path })
        : null;
      if (crossClass) findings.push(crossClass);
      return;
    }
    // Syntax belongs to `validateStackExpressions`, which already gates this
    // same field with a message written about syntax.
    if (result.reason === 'parse-error') return;

    if (result.reason === 'unresolved-variable') {
      // The record-relative-recipient gap the explanation's last paragraph
      // describes (it was the hint's last sentence until the hint became one
      // line, #22161) is tracked at #14103. The id lives HERE and not in the
      // string: a runtime
      // message reaches authors and generated surfaces, and none of them can
      // resolve `#NNNN` (`check:doc-authoring`, maintainer ruling 2026-08-12).
      // The reader who CAN resolve it is reading this source.
      findings.push({
        severity: 'error',
        rule: SHARING_RULE_RUNTIME_VARIABLE_CONDITION,
        where,
        path,
        message: `condition reads a runtime variable (${result.detail}), ${NEVER_SERVED}`,
        hint: RUNTIME_VARIABLE_REMEDY,
      });
      return;
    }

    findings.push({
      severity: 'error',
      rule: SHARING_RULE_UNLOWERABLE_CONDITION,
      where,
      path,
      message: `condition is not lowerable (${refusalVerdict(result.detail)}), ${NEVER_SERVED}`,
      hint: LOWERABLE_REWRITE,
    });
  });

  return findings;
}
