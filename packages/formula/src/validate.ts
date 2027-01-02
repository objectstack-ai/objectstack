/**
 * Shared expression validator (ADR-0032 §Decision 1/5).
 *
 * One validator, used by every author surface — `objectstack build`,
 * `registerFlow`/metadata registration, and the agent-callable
 * `validate_expression` tool — so a malformed expression is caught the same
 * way everywhere, with a message written for **self-correction** (Decision 1d):
 * it states what is wrong AND the correct form.
 *
 * Field roles map to dialects (Decision 2):
 *   - `predicate`  → bare CEL returning bool (`record.rating >= 4`)
 *   - `value`      → bare CEL of any type   (`daysFromNow(3)`)
 *   - `template`   → text with `{{ path }}` holes (`Hot lead: {{ record.name }}`)
 *
 * The #1 author error (human or LLM) is wrapping a field reference in single
 * `{…}` braces inside a CEL field — `{x}` parses as a CEL map literal and fails.
 * This validator detects that specific mistake and returns the exact fix.
 */

import {
  compileCel,
  firstUndeclaredReference,
  firstDateTextCall,
  firstDateTextVerdict,
  firstTypeMismatch,
  inferCelType,
  RECORD_ROOT_DATE_TEXT_READ_RE,
  RECORD_ROOT_READ_RE,
  parseCelToAst,
  parseCelToAstWithReason,
  printCelAst,
  COMPREHENSION_MACRO_NAMES,
  type CelAstNode,
  type FieldCelType,
} from './cel-engine';
import { templateEngine } from './template-engine';
import { compileCelToFilter } from './cel-to-filter';
import type { CelFilterFieldTypes } from './cel-to-filter';
import { findTraversalConflicts, hopMemberOf, readRootMembers, rootMemberOf, traversalsOf, type RootMemberRead } from './relationship-traversal';
import { MULTI_OPTION_TYPES, NUMERIC_VALUE_TYPES, REFERENCE_VALUE_TYPES } from '@objectstack/spec/browser-safe';
// #13594 — the one reader of cel-js's `found no matching overload for '…'`
// template. Both this module (which asks whether the name is ADVERTISED, to word
// a hint) and `firstUnknownFunctionCall` (which asks whether the environment
// REGISTERS it, to give the `@objectstack/lint` gate an existence verdict) must
// agree on WHICH token cel-js was talking about, so the extraction is shared and
// the pattern has one home.
import {
  callNameFromNoOverload,
  isReceiverRegistered,
  receiverCallNameFromNoOverload,
} from './unknown-function';
import { DEFAULT_TRAVERSAL_ROOT, type TraversalConflictKind } from './relationship-traversal';
import { optionLabelFieldOf, optionlessLabelSentence } from './stdlib';
import { functionCallOf, isOptionalArgumentFault, readItemsOf } from './optional-argument';
import { dayOffsetFieldIssue } from './day-offset-call';
import { firstTemporalOperandMismatch, temporalOperandHead, temporalOperandUse } from './temporal-operands';
import type {
  CelFieldRole,
  ExprValidationCode,
  ExpressionRefusal,
  ExpressionRefusalParams,
  ExpressionSourceKind,
  OptionalReadSpelling,
} from './expression-refusal';
import type { CelLimitKey } from './cel-engine';

export type FieldRole = 'predicate' | 'value' | 'template';

/**
 * Loose input accepted by the validator: a bare string, or any object exposing
 * `dialect`/`source` (the Expression envelope, or a not-yet-narrowed value from
 * a `config.condition` / `edge.condition` field). Kept structural so call sites
 * need not pre-narrow to the strict {@link Expression} dialect union.
 */
export type ExprInput = string | { dialect?: string; source?: string } | null | undefined;

/** Optional schema context for field-existence checks (Decision 1b, v1). */
export interface ExprSchemaHint {
  /** Object the expression is authored against (for error text). */
  objectName?: string;
  /**
   * Known top-level field names, so each member read on `record` / `previous`
   * can be checked — in every spelling that names a member: `record.f`,
   * `record.?f`, `record['f']`, `record[?'f']`, and the same inside `has(…)`.
   * A computed key (`record[someVar]`) names no member before evaluation and
   * gets no verdict.
   */
  fields?: readonly string[];
  /**
   * The object's read attachments (`ObjectSchema.attachedOnRead`) — block name
   * → the leaf keys that block declares. A block is computed per caller and
   * attached to each served row, never stored, so it is not a field; this map
   * lets the field-existence pass judge the SECOND segment of
   * `record.<block>.<leaf>` (and `previous.…`, in every member spelling): a
   * leaf the block does not declare is refused under the same `unknown-field`
   * code, and the refusal names the leaves the block does declare.
   *
   * It only ADDS the second-segment judgement. Whether `record.<block>`
   * resolves at all is still {@link fields}' question, so a caller lists each
   * block name there too (`@objectstack/lint`'s field index does). Absent or
   * empty ⇒ only first segments are judged, exactly as before this key.
   */
  attachedOnRead?: Readonly<Record<string, readonly string[]>>;
  /**
   * #1928 tier 4 — field name → spec field type (`'text'`, `'currency'`,
   * `'boolean'`, `'date'`, …). Enables the advisory type-soundness check: a
   * text or boolean field used with an arithmetic/ordering operator against a
   * number faults at runtime — a formula field reads that fault as `null` —
   * so it is surfaced as a NON-blocking warning, or as an error where the site
   * declares its {@link faultOutcome}. Absent ⇒ the check is skipped.
   * Consulted at both scopes: `record.<field>` at a `'record'` site, the bare
   * `<field>` and its `record.<field>` / `previous.<field>` read at a
   * `'flattened'` one (#29959).
   */
  fieldTypes?: Readonly<Record<string, string>>;
  /**
   * The fields whose stored value is a LIST: each field the caller reads
   * through `isMultiValueField` (`@objectstack/spec/data`) and finds
   * multi-valued — an inherently-multi option type (`multiselect`,
   * `checkboxes`, `tags`) or a multi-capable type declared `multiple: true`
   * (`select`, `radio`, `lookup`, `user`, `file`, `image`). Read the field's
   * definition through that predicate, the one the record validator and the
   * query engine shape the stored value with, so this list and the value
   * agree.
   *
   * {@link fieldTypes} alone already marks the inherently-multi types; this
   * key is what makes a `multiple: true` field a list here, since a field
   * type does not say whether it was declared multiple. A field either names
   * as multi-valued is a LIST SUBJECT, and a `==` / `!=` between a read of it
   * and a non-null scalar literal is refused under `list-equality`: CEL
   * compares the whole list with the scalar, so the expression answers the
   * same constant on every row. A read is `record.<field>` / `previous.<field>`
   * (`record['<field>']` too; the optional spellings are refused as
   * `invalid-cel` first), and, at a `'flattened'` site whose
   * {@link faultOutcome} is `'run-fails'` (a run proven to bind a row of the
   * typed object), the bare `<field>` — not a name {@link flowVariables}
   * holds, nor any bare name under {@link bareNamesUnproven}. At a flattened
   * site with no proven row, nothing is judged. A name a comprehension macro
   * binds is never the field inside that macro's body. `<field> == null` /
   * `!= null` stays accepted. Absent ⇒ only {@link fieldTypes}' inherently
   * multi types are list subjects: a `select` / `lookup` / `user` field
   * declared `multiple: true` is then judged as it was before this key, not
   * at all.
   */
  multiValueFields?: readonly string[];
  /**
   * [#36167] The site's source is COMPILED TO A QUERY FILTER
   * (`compileCelToFilter`), not evaluated as CEL per row: a sharing rule's
   * `condition`. Only the `list-equality` prescription reads it: there `in`
   * lowers only with a field on its left, so the membership test prescribed
   * is `record.<field>.contains(…)` (`$contains`, membership on a list
   * column), not `… in record.<field>`, which the lowering refuses. Absent ⇒
   * the CEL spelling, every other caller's behaviour. [#40542] The
   * `date-number-ordering` sentence reads it too: such a site's ordering is a
   * filter that reads the number as epoch milliseconds, not a fault. [#46194]
   * So does the sentence on an optional read's operator: neither `has()` nor
   * `.orValue()` lowers.
   */
  filterCompiled?: boolean;
  /**
   * Evaluation scope of the authoring site — determines whether a bare top-level
   * identifier is legal (#1928):
   *  - `'record'`    → the record is bound only as the `record` namespace, with
   *                    no field flattening (`Field.formula`, object validation
   *                    predicates). A bare `amount` is an unknown variable: the
   *                    expression faults (`Unknown variable: amount`) instead of
   *                    reading the field, and the site's fault rule decides the
   *                    outcome (a formula reads null, a predicate is refused,
   *                    locked, hidden or skipped), so it MUST be written
   *                    `record.amount`. We flag bare refs.
   *  - `'flattened'` → the record's own fields are spread to top-level alongside
   *                    flow variables (flow / automation conditions), so bare
   *                    `status` is correct and is NOT an error. Flow variables
   *                    are not schema-knowable, so a non-field bare identifier
   *                    can't be soundly told apart from a typo — but when one is
   *                    a near-miss of a known field we emit a non-blocking
   *                    did-you-mean *warning*. (Default.)
   */
  scope?: 'record' | 'flattened';
  /**
   * Binding roots THIS authoring surface mounts **beyond** the platform
   * baseline (`SCOPE_ROOTS`) — the surface naming the roots it binds, so the
   * validator keeps refusing every other one instead of standing down.
   *
   * ## What it is for
   *
   * `scope` answers "are the record's fields flattened here?". It cannot answer
   * "what else is mounted here?", and some surfaces mount something else. A
   * page component's `visibleWhen` is the worked case: `page.zod.ts`'s describe
   * states its contract-bound roots as `record`, `current_user` **and page
   * state as `page.<var>`**, and ends with the example `page.selectedProjectId
   * != ''`. `page` is not in the platform baseline and has no business being
   * there — a hook condition or a validation rule binds nothing of the sort —
   * so before this key the two faces of `scope` were the only choices, and
   * neither is correct for that surface:
   *
   *   - `'record'`    refuses `page.selectedProjectId != ''` — the spec's own
   *                   worked example — and prescribes `record.page`, which
   *                   names nothing on any layer;
   *   - `'flattened'` accepts it, and accepts a bare `status` with it, which is
   *                   the narrowing the surface wanted in the first place.
   *
   * Declaring `roots: ['page']` keeps the narrowing and stops the false
   * refusal: `page.selectedProjectId != ''` resolves, `status == 'done'` is
   * still the hard error it should be.
   *
   * ## Direction — this key only ADDS, and that is deliberate
   *
   * A root listed here is declared alongside the baseline, never instead of it:
   * passing `roots` can only turn a refusal into an acceptance, never the
   * reverse, so a caller that adopts it cannot silently lose a check it has
   * today. The opposite direction — a surface that binds a **closed** set and
   * must refuse a baseline root (`os`, `vars`) it never mounts — is NOT this
   * key's job and must not be bolted onto it: that surface says so with
   * `collectCelRootIdentifiers`, which reads the AST and is independent of any
   * declaration here. `SCOPE_ROOTS`'s own docblock is the authority on why
   * those are two mechanisms rather than one.
   *
   * ## Shape
   *
   * Plain declarative data — a list of names the caller already knows, not a
   * resolver callback the validator would have to invoke. `@objectstack/lint`'s
   * view/page gate already supplies exactly such a list to
   * {@link firstUndeclaredReference} (`VIEW_PAGE_EXTRA_ROOTS`); this key is the
   * same vocabulary reaching the shared validator, so a surface can declare its
   * roots without dropping out of `validateExpression` — and losing the compile
   * check, the braces hint, field existence, the role catalog and the
   * type-soundness pass with it.
   */
  roots?: readonly string[];
  /**
   * ADR-0068 D4 — the closed catalog of valid role names (built-in + declared).
   * When supplied, a role-membership predicate testing a role NOT in this set
   * (e.g. `'org_admni' in current_user.positions`) is flagged as an error. Closes
   * the AI-hallucination hole where a model invents a plausible-but-nonexistent
   * role that then silently never matches. Absent => role checks are skipped.
   */
  roleCatalog?: readonly string[];
  /**
   * [#18682] Opt IN to the relationship-traversal conflict checks.
   *
   * ⭐ Deliberately opt-in rather than derived from `fieldTypes`, because the
   * prescription these checks hand out is only TRUE where something hydrates.
   * `record.<reference field>.<field>` resolves the related record at exactly
   * one seam — the object validation rules (`script` / `cross_field`) evaluated
   * by ObjectQL's `checkPredicate` — and, since #24197, a formula field's
   * `expression` (role `value`), whose read path ObjectQL preloads one hop for.
   * Nothing hydrates at a field `requiredWhen` /
   * `readonlyWhen`, an option `visibleWhen`, an action's `visible` / `disabled`,
   * a sharing-rule (RLS) condition, a hook condition, or a flow node or edge
   * condition. Telling an author at one of those sites to
   * "write `record.account.id` instead" produces an expression that faults at
   * evaluation — and on the fail-OPEN seams among them, a faulting predicate
   * stops enforcing altogether. So the refusal would trade a working rule for a
   * dead one, at the seams the traversal capability never covered.
   *
   * Honoured for the `predicate` and `value` roles only; on `value` the
   * conflicts are worded for a formula (it reads null; there is no write to
   * refuse). Only a formula field's `expression` is a `value` site the engine
   * hydrates, so only that caller should set it on `value`.
   *
   * Set it only where the traversal is actually served. Absent ⇒ the checks do
   * not run, which is every caller's behaviour until it opts in.
   */
  traversalHydration?: boolean;
  /**
   * [#28659] The fields of {@link fields} that declare options once served —
   * the fields `label(record.<field>)` can answer on: inline `options`, or a
   * `picklist` the registry resolves onto the served field. Read an authored
   * field through `declaresOptionsOnceServed` (`stdlib.ts`), whose served-form
   * half is `declaresOptions`, the predicate the engine builds its label map
   * with, so this list and the evaluator agree.
   *
   * When supplied, every `label(record.<field>)` call naming a field that IS
   * declared ({@link fields}) but is not in this list is refused under
   * `label-field-no-options`: the evaluator faults on that call on every row,
   * so the formula reads null forever. A field {@link fields} does not declare
   * keeps its `unknown-field` refusal and gets no second one.
   *
   * Opt-in, like {@link traversalHydration}: absent ⇒ the check does not run,
   * because a caller that does not have the object's options in hand cannot
   * tell an optionless field from one it was not told about. Needs
   * {@link fields}; without it nothing is judged.
   */
  optionFields?: readonly string[];
  /**
   * [#29904, #29926] What the site's runtime does when this expression FAULTS,
   * as declared by the caller that knows the site — the validator cannot tell a
   * validation rule's `predicate` from a flow condition's. The tokens are the
   * null-guard verdict's `NullGuardOutcome` (`@objectstack/lint`), so one site
   * names one outcome to both verdicts.
   *
   * `'fail-closed'`: an expression that cannot be evaluated refuses the write
   * (or aborts the operation) it guards instead of being skipped — a
   * `severity: 'error'` object validation rule, a field `requiredWhen` /
   * `readonlyWhen`, an option `visibleWhen` on the write path, a hook
   * `condition`.
   *
   * `'run-fails'`: a record-triggered flow's start, edge or `decision` branch condition — the
   * engine's `evaluateCondition` throws on the fault (ADR-0032 §1c), so the
   * run fails there, while the record-change trigger isolates the write that
   * fired it: the write lands, the flow's work is not done. A time-relative
   * sweep of the typed object takes it too; no write fires that run, which
   * {@link timeRelativeSweep} says (#30250).
   *
   * `'fail-open'`: an advisory (`severity: 'warning' | 'info'`) validation
   * rule — a rule that cannot be evaluated is skipped and logged, the write
   * proceeds, and the rule never gives its advisory (#24782).
   *
   * With any of the three, a `type-mismatch` (text or a boolean ordered /
   * arithmetic'd against a number) is an ERROR under that outcome's own code
   * and wording — the severity the nullable-comparison verdict already has at
   * the same sites. Absent at a `record`-scoped site: a fault reads as null (a
   * formula field), and `type-mismatch` stays the advisory warning whose
   * "evaluates to null" text is true there. Absent at a `'flattened'` (flow)
   * site: `type-mismatch-run-may-fail`, a warning saying the run fails where
   * the condition faults (#29959) — a flow condition never reads null.
   */
  faultOutcome?: ExprFaultOutcome;
  /**
   * [#29959] `'flattened'` scope only: the names the flow's run binds BEFORE it
   * flattens the record's fields — its declared variables and node ids
   * (`@objectstack/lint`'s `collectFlowVariableNames`), and the names the
   * engine binds over the flattening. `seedRunVariables` seeds those first and
   * the flattening skips a name already bound, so a bare read of one holds the
   * variable, not the field: the type-soundness check does not type it as the
   * field. `record.<name>` / `previous.<name>` still read the field and stay
   * typed. Absent ⇒ every bare field name is typed, exactly as before this key.
   */
  flowVariables?: readonly string[];
  /**
   * [#30025] `'flattened'` scope only: the flow's run can bind a name no static
   * reader sees — a node that hands out the live variable map or folds a
   * resume bag in (`script`, `connector_action`, `wait`, `subflow`, `map`, a
   * screen with no input contract; `@objectstack/lint`'s `flowCelRootScope`
   * over the flow's nodes, `provable: false`). A bare name
   * is then not proven to hold the field, so a bare-name `type-mismatch` takes
   * no declared {@link faultOutcome}: it is the `type-mismatch-run-may-fail`
   * warning. A `record.<name>` / `previous.<name>` read still reads the field
   * and keeps the outcome. Absent ⇒ every verdict is exactly as before this key.
   */
  bareNamesUnproven?: boolean;
  /**
   * [#30250] `'flattened'` scope with {@link faultOutcome} `'run-fails'` only:
   * the flow is a time-relative sweep's (`@objectstack/lint`'s flow walk on a
   * `time_relative` trigger). Its run fails at a faulting condition as a
   * record-triggered run does, but no write fires it — `time-relative-trigger.ts`
   * starts one run per row the sweep finds, logs a failed run and goes on to
   * the next row — so the `type-mismatch` verdict names no write that "still
   * lands": it is `type-mismatch-sweep-run-fails`. Read with no other outcome.
   * Absent ⇒ every verdict is exactly as before this key.
   */
  timeRelativeSweep?: boolean;
  /**
   * [#34451] `value` role only: the expression is a flow VALUE envelope — an
   * `assignment` node's `assignments.*`, a `create_record` / `update_record`
   * node's `fields.*` — and {@link fieldTypes} are the field types of the
   * object whose row the flow's run binds as `record`.
   *
   * The PREMISE is the caller's to establish, and both callers pass the key
   * only where it holds: the flow is record-triggered on that object, or a
   * time-relative sweep of it (the entrance hands the run that object's row
   * as `record`), AND the flow rebinds neither root the typing reads — no
   * declared variable, node id, output / iterator / index / error variable
   * or `assignment` target named `record`, and no node id, output / iterator
   * / index / error variable or `assignment` target named `previous` (the
   * run's seed sets `previous` over a declared variable of that name, so a
   * declaration does not rebind it) — since the run's variables are spread
   * over the scope an envelope reads. On any other flow (an inbound hook, a schedule,
   * a flow started by a parent's `subflow` / `map` or by hand) `record` is
   * whatever the entrance handed the run, and the key is not set.
   *
   * Of the schema-aware passes, ONLY the date-text verdict family runs —
   * `date-text-call*` and `date-text-arithmetic*` — and only over the
   * `record.<field>` / `previous.<field>` reads, which under that premise hold
   * what the entrance bound: the row under `record`, and under `previous` the
   * row before the write (on a record-change trigger's update leg) or null
   * (its create leg, and a sweep, have none; a read of it faults whatever the
   * field's type). Every other pass stands down: field existence, the
   * near-miss, the role catalog, the bare-reference refusal, `type-mismatch*`,
   * `date-arithmetic*` and `date-duration-value` say nothing here. A bare name
   * stands down too: in a value envelope it holds whatever the run's variable
   * map holds under that name, which no door judging this envelope alone can
   * prove is the field. So does an expression that reads the `input` root,
   * which a flow does not bind to the row the types describe.
   *
   * The verdict is an error under the `-value-run-may-fail` arm: the envelope
   * faults wherever the field holds the text the runtime keeps for it, and the
   * engine's value evaluator throws on that fault, so the run fails at the step
   * that computes the value (no condition runs there, so the sentence names the
   * value, never a condition).
   *
   * Both doors set it with the same inputs — `@objectstack/lint`'s
   * `validateStackExpressions` and `@objectstack/service-automation`'s
   * `registerFlow` — so they refuse one set, but for the shapes
   * {@link flowValueEnvelopeWriteDoor} adds, which the write door alone
   * refuses. The run-time evaluator does not set it: an envelope that
   * registered is evaluated exactly as before.
   * Absent ⇒ every verdict is exactly as before this key.
   */
  flowValueEnvelope?: boolean;
  /**
   * [#39107] With {@link flowValueEnvelope}: the door WRITES the flow — `os
   * validate` and the runtime publish gate (`@objectstack/lint`'s
   * `validateStackExpressions`) — rather than loading one already stored.
   *
   * The envelope's date-text check stands down where the type-mismatch check
   * finds a mismatch. Unset, that check is asked with the macro typing it had
   * before #38959, under which a macro variable proves nothing: a comparison
   * reading one (`[record.due_date].exists(d, d > '2026-01-01')`) keeps a
   * mismatch the run never meets, and the check stands down on the whole
   * envelope, so `… ? isoDate(record.picked_up_at) : 'x'` passes and faults
   * on every row where the macro answers true. Set, the macro variable is
   * typed as an element of its list, the false mismatch is gone, and the
   * date-text verdict is served. The element typing keeps a mismatch only
   * where the earlier typing keeps one too, so the write door refuses every
   * envelope the load refuses, and more.
   *
   * `registerFlow` does not set it for its verdict: a flow stored before this
   * key keeps loading. It asks once more with the key set, and LOGS what that
   * answer adds (ruling 7340768551, option B: refuse at publish, log at
   * registration). Absent ⇒ every verdict is exactly as before this key.
   */
  flowValueEnvelopeWriteDoor?: boolean;
}

/**
 * [#29926] What a site's runtime does once an expression there faults — see
 * {@link ExprSchemaHint.faultOutcome}.
 */
export type ExprFaultOutcome = 'fail-closed' | 'run-fails' | 'fail-open';

/**
 * One refusal (in `errors[]`) or advisory (in `warnings[]`).
 *
 * `code` and `params` say the same thing as `message`, for a consumer that
 * renders its own words: `code` is one of the closed set in
 * `expression-refusal.ts` and `params` are the values `message` interpolates.
 * `message` is the English sentence, unchanged.
 */
export type ExprValidationError = {
  /** Self-correcting message: what is wrong + the correct form. */
  message: string;
  /** The offending source, echoed for location. */
  source: string;
} & ExpressionRefusal<ExprValidationCode>;

/**
 * Build one {@link ExprValidationError}. The single place the correlation
 * between `code` and `params` is asserted; every call site is checked against
 * {@link ExpressionRefusalParams} for its own code.
 */
function refusal<Code extends ExprValidationCode>(
  code: Code,
  params: ExpressionRefusalParams[Code],
  source: string,
  message: string,
): ExprValidationError {
  return { source, message, code, params } as ExprValidationError;
}

/** A traversal conflict's kind → the refusal code it is reported under. */
const TRAVERSAL_CONFLICT_CODE: Readonly<Record<TraversalConflictKind, 'traversal-bare-and-traversed' | 'traversal-multi-hop'>> = {
  'bare-and-traversed': 'traversal-bare-and-traversed',
  'multi-hop': 'traversal-multi-hop',
};

export interface ExprValidationResult {
  ok: boolean;
  errors: ExprValidationError[];
  /**
   * Non-blocking advisories (#1928 tier 3): a likely-typo'd field reference in a
   * flattened flow condition. Never affects `ok` — callers surface these without
   * failing the build, since a bare identifier there may legitimately be a flow
   * variable.
   */
  warnings: ExprValidationError[];
}

/**
 * #1928 / #3306 — spec field type → the CEL type it is declared as for the
 * type-soundness check. Pinned to a concrete type ONLY where a specific misuse
 * always faults the runtime; numbers/currency/percent, selects (option values
 * may be numeric codes), lookups, media, JSON stay `dyn` because the runtime
 * rescues them. Any field type absent from this map is treated as `dyn`. Keeping
 * the map narrow is the source of the check's near-zero false-positive rate.
 */
const SPEC_TYPE_TO_CEL: Readonly<Record<string, FieldCelType>> = {
  // Free text — arithmetic / ordering against a number is (almost) always a bug.
  text: 'string', textarea: 'string', email: 'string', url: 'string',
  phone: 'string', markdown: 'string', html: 'string', richtext: 'string',
  // Booleans — arithmetic / ordering against a number ALWAYS faults at runtime.
  boolean: 'bool', toggle: 'bool',
  // Dates — ARITHMETIC against a number always nulls (`date − date + 1`, `date + n`,
  // #3306), and in a flow condition an ORDERING against a number faults (#39099).
  // Ordering against a date or text, equality and concatenation of a date field
  // are runtime-tolerated (see `firstTypeMismatch`).
  date: 'timestamp', datetime: 'timestamp',
};

/** [#47569] The declared columns as {@link compileCelToFilter} takes them, for a yes/no field that stands alone. */
function filterFieldsOf(fieldTypes: Readonly<Record<string, string>> | undefined): CelFilterFieldTypes {
  return new Map(Object.entries(fieldTypes ?? {}).map(([name, type]) => [name, { type }]));
}

/** Map an object's field-type hints onto the CEL types the soundness check uses. */
function toCelFieldTypes(fieldTypes: Readonly<Record<string, string>>): Record<string, FieldCelType> {
  const out: Record<string, FieldCelType> = {};
  for (const [name, specType] of Object.entries(fieldTypes)) {
    out[name] = SPEC_TYPE_TO_CEL[specType] ?? 'dyn';
  }
  return out;
}

/**
 * [#40560] A flow condition's date ordered against a number FIELD
 * (`record.due_date > record.amount`, `amount` a `NUMERIC_VALUE_TYPES` field),
 * or against an expression over one, as `date-ordering`, with the typing the
 * caller asks the date-text family under next (`types`: every field as
 * before, the number fields as they were typed here); `null` where there is
 * none, or where `mismatch` (the verdict the default typing gave) is the one
 * the number literal in the same place would lose to.
 *
 * {@link toCelFieldTypes} leaves a number field `dyn`, since an ordering
 * against a number is no fault there, so the date-number verdict (#39099) saw
 * only a number LITERAL. The run holds a date field as its text and a number
 * field as a number, and no overload orders the one against the other, so it
 * faults on every row. Asked here with the number fields typed `double`, and
 * only a `date-ordering` answer is kept, so typing them adds no other verdict
 * (`record.title > record.amount` stays unjudged here):
 *  - first with every other field typed as before: where the date ordering is
 *    the first fault there, it is the finding, as the literal in its place is
 *    (`record.due_date > record.amount && record.title > 5`);
 *  - else with only the dates and the numbers typed, so a text or boolean
 *    field ordered against a number field (which the default typing never
 *    faults) does not mask it. That answer is kept where the literal's would
 *    be kept behind `mismatch`: no mismatch, a mismatch graded a warning
 *    (`outcome` undefined), or the date-text ordering, which a date-number
 *    ordering in the same source answers over (#40520).
 * Both are asked again with the number fields typed `int` where `double`
 * found nothing: a ternary that pairs the field with an int literal
 * (`record.due_date > (record.done ? record.amount : 0)`) faults the check on
 * its branches under `double`, before the ordering, where the literal pair
 * (`record.done ? 5 : 0`) reaches it.
 *
 * [#40542] Date ARITHMETIC against a number field (`record.due_date +
 * record.amount`, `-`) is kept too, as `date-arith`: the run faults on it on
 * every row as it does on `record.due_date + 1`, and the default typing either
 * passes it (`record.due_date - record.amount < 0`) or reads its Timestamp
 * result into the ordering after it (`record.due_date + record.amount > 0`
 * answered `>`, not the `+` the run faults on). Asked at every scope: a
 * record-scoped site faults on both as a flow condition does.
 */
function dateNumberFieldOrdering(
  source: string,
  fieldTypes: Readonly<Record<string, string>>,
  celFieldTypes: Readonly<Record<string, FieldCelType>>,
  scope: 'record' | 'flattened',
  shadowed: ReadonlySet<string> | undefined,
  mismatch: ReturnType<typeof firstTypeMismatch>,
  outcome: ExprSchemaHint['faultOutcome'],
): { ordering: NonNullable<ReturnType<typeof firstTypeMismatch>>; types: Record<string, FieldCelType> } | null {
  const numbers = Object.keys(fieldTypes).filter((name) => NUMERIC_VALUE_TYPES.has(fieldTypes[name]));
  if (numbers.length === 0) return null;
  const typed = (base: Readonly<Record<string, FieldCelType>>, as: 'double' | 'int'): Record<string, FieldCelType> => ({
    ...base,
    ...Object.fromEntries(numbers.map((name): [string, FieldCelType] => [name, as])),
  });
  const datesOnly = Object.fromEntries(
    Object.entries(celFieldTypes).map(([name, t]): [string, FieldCelType] => [name, t === 'timestamp' ? t : 'dyn']),
  );
  // [#39105 item 3] A date-number ordering the warning-graded mismatch's
  // unmasking found (`title > 5 && due_date + copies > 5` under unproven bare
  // names, the number field `dyn` there) is maskable too: with the number
  // field typed, the fault the run meets first may be the arithmetic, which
  // the source answers as `due_date + copies > 5` alone does.
  const maskable = !mismatch || mismatch.dateTextOrdering === true || mismatch.category === 'date-ordering'
    || (mismatch.category === 'type-mismatch' && outcome === undefined);
  for (const as of ['double', 'int'] as const) {
    // The typing the date-text family is asked under next: the literal's, with
    // the number field in the literal's place.
    const types = typed(celFieldTypes, as);
    for (const asked of maskable ? [types, typed(datesOnly, as)] : [types]) {
      const found = firstTypeMismatch(source, asked, scope, shadowed, { dateOrdering: true });
      if (found?.category === 'date-ordering' || found?.category === 'date-arith') return { ordering: found, types };
    }
  }
  // [#40705] `timestamp(record.picked_up_at) > record.amount`: the Timestamp
  // typing declares the field a Timestamp, and `timestamp()` has no Timestamp
  // overload, so every ask above stops at that call (a fault that is no
  // operator's, which none of them reads) before the ordering. The run hands
  // `timestamp()` the field's text and faults on the ordering on every row.
  // Asked last, and only where the source is otherwise clean, with the date
  // fields `dyn` (as the text the run holds, through any call) and the number
  // fields typed: only a date-number ordering is taken from it. No date field
  // is typed there, so it names none (`reference` absent; the sentence says
  // "a date").
  // [#40820 N1] Asked behind a maskable mismatch too, as the field spelling
  // is (`record.title > 5 && timestamp(record.picked_up_at) > record.amount`
  // answered the warning alone where `record.title > 5 && record.due_date >
  // record.amount` answers the ordering): there every field but the numbers
  // is `dyn`, so the mismatch met first does not mask the ordering after it.
  // [#40820 N2] Where the bare names are shadowed and the ordering still
  // stands, no bare name decides it (a call answers a Timestamp or faults,
  // whatever its argument holds): it takes the record-root outcome (#34946),
  // as `record.picked_up_at > record.amount` does, not the unproven bare
  // name's.
  if (maskable) {
    const asked = Object.fromEntries(
      Object.entries(celFieldTypes).map(([name, t]): [string, FieldCelType] => [name, !mismatch && t !== 'timestamp' ? t : 'dyn']),
    );
    const allBare = scope === 'flattened' ? new Set(Object.keys(celFieldTypes)) : undefined;
    for (const as of ['double', 'int'] as const) {
      const found = firstTypeMismatch(source, typed(asked, as), scope, shadowed, { dateOrdering: true });
      if (found?.category !== 'date-ordering') continue;
      const byRoots = allBare
        && firstTypeMismatch(source, typed(asked, as), scope, allBare, { dateOrdering: true })?.category === 'date-ordering';
      return { ordering: byRoots && found.root === undefined ? { ...found, root: 'record' } : found, types: typed(celFieldTypes, as) };
    }
  }
  return null;
}

/**
 * [#29926] The `type-mismatch` verdict at a site that declares its fault
 * outcome ({@link ExprSchemaHint.faultOutcome}): the code each outcome is
 * served under, and the clause that says what the runtime really does. Keyed
 * by the outcome, so a new outcome without its own code and wording does not
 * compile.
 */
const TYPE_MISMATCH_FAULT_ARMS: {
  readonly [O in ExprFaultOutcome]: {
    readonly code: 'type-mismatch-fail-closed' | 'type-mismatch-run-fails' | 'type-mismatch-fail-open';
    readonly clause: string;
  };
} = {
  'fail-closed': {
    code: 'type-mismatch-fail-closed',
    clause:
      'an expression that cannot be evaluated fails closed: the write (or the operation a hook guards) ' +
      'is refused, not skipped.',
  },
  'run-fails': {
    code: 'type-mismatch-run-fails',
    clause:
      'a flow condition that cannot be evaluated fails the run: the flow stops at this condition, the ' +
      'write that fired it still lands, and the work the flow exists to do is not done.',
  },
  'fail-open': {
    code: 'type-mismatch-fail-open',
    clause:
      'the rule is advisory, so a rule that cannot be evaluated is skipped, not refused: the write ' +
      'proceeds, the rule is never applied (its advisory never fires), and the only trace is a log line ' +
      'saying it could not be evaluated.',
  },
};

/**
 * [#30250] The `run-fails` outcome on a time-relative sweep
 * ({@link ExprSchemaHint.timeRelativeSweep}): the run fails as a
 * record-triggered one does, but no write fired it, so the clause names none.
 * Its own code: a code names one message template.
 */
const TYPE_MISMATCH_SWEEP_ARM = {
  code: 'type-mismatch-sweep-run-fails',
  clause:
    'a flow condition that cannot be evaluated fails the run: the time-relative sweep starts one run per row it ' +
    'finds, the run for this row stops at this condition and the work the flow exists to do is not done for that ' +
    'row, and nothing else happens (the sweep logs the failure and goes on to the next row).',
} as const;

/**
 * [#30250] The `fail-closed` clause a date verdict closes on: the type
 * mismatch's, which says the write is refused, plus what the old sentence
 * got wrong.
 */
const DATE_FAIL_CLOSED_CLAUSE =
  'an expression that cannot be evaluated fails closed: the write (or the operation a hook guards) is refused, ' +
  'not skipped (it does not read null).';

/**
 * [#40734 N1] What a date verdict's fault does at a record-scoped site that
 * declares no fault outcome. The server refuses no write over it. A formula
 * field reads null (objectql `evaluateFormula`). A display condition answers
 * the fixed direction its kind takes on a fault, which is not "off" at every
 * kind, so the sentence names the directions it can cite: a field
 * `visibleWhen` shows the field (`VISIBLE_WHEN_FAULTED`, ui core
 * fieldRules.ts) and a field group's hides the group (`sectionGateVisible`);
 * a `uiReadonlyWhen` locks the field (`UI_READONLY_WHEN_FAULTED`,
 * field-hand-lock.ts); an action's `visible` hides it (`ActionEngine`) and
 * its `disabled` disables it (`declaredPredicate.ts`, every `disabled` leg);
 * the console form refuses to submit while a field `visibleWhen` or a
 * `uiReadonlyWhen` faults (form.tsx, ADR-0137 D2). The validator is not told
 * which site it judges, so the sentence covers them all.
 */
const RECORD_NO_OUTCOME_FAULT =
  'this faults at runtime on every row, and the server refuses no write over it: a formula field silently evaluates ' +
  'to null, and a display condition (a visibility, read-only or formatting condition, an action\'s visible, ' +
  'disabled or pressed) answers the fixed direction its kind takes on a fault, whatever the record holds: a ' +
  'field\'s visibleWhen shows the field, a field group\'s visibleWhen hides the group, a uiReadonlyWhen locks the ' +
  'field, an action\'s visible hides the action and its disabled disables it, and a console form can refuse to ' +
  'submit over a faulting field visibleWhen or uiReadonlyWhen.';

/**
 * [#40705, #40734 N3] A sharing rule's condition the query filter cannot lower
 * (a call, date arithmetic): there is no filter to say anything about.
 */
const FILTER_UNLOWERABLE_FAULT =
  'this condition is compiled to a query filter, which cannot lower this one, so the rule cannot be enforced as ' +
  'written.';

/** [#40542] The date rewrite a query filter lowers: a date written as text (no function call compiles there). */
const FILTER_DATE_USE =
  'Compare the date with a date written as text, which the filter compares as the stored text is ordered ' +
  '(`record.due_date > \'2026-01-01\'`: later than 1 January 2026); a query filter lowers no function call, ' +
  'so `daysBetween` and `daysFromNow` do not compile here.';

/**
 * #1928 / #3306 — a type-soundness verdict for an expression, or `null` when
 * sound. Two categories, with different severities:
 *  - `date-arith` (**error**): arithmetic on a date field against a number
 *    (`date − date + 1`, `today() + 30`) — always faults at runtime and never
 *    recovers, so it blocks the build. A formula reads that fault as null; a
 *    flattened (flow) condition's fault fails the run, under the
 *    `date-arithmetic-run-fails` / `-run-may-fail` codes (#30016) — its
 *    `record.<field>` / `previous.<field>` read as its bare name (#34946) — a
 *    fail-closed site's refuses the write, under `date-arithmetic-fail-closed`
 *    (#30250), and an advisory rule's skips the rule, under
 *    `date-arithmetic-fail-open` (#30494, {@link dateArm}).
 *  - `type-mismatch` (**warning**): a text/boolean field used with an
 *    arithmetic/ordering operator against a number — nulls unless the text value
 *    happens to be numeric, so it stays advisory. An **error** where the caller
 *    declares the site's fault outcome (`faultOutcome`, #29904 / #29926):
 *    there the fault is not a null but a refused write, a failed flow run or a
 *    rule that never applies, each under its own code
 *    ({@link TYPE_MISMATCH_FAULT_ARMS}). In a flattened (flow) condition with
 *    no declared outcome it is `type-mismatch-run-may-fail`, still a warning,
 *    worded for the failed run a fault there is (#29959); a flattened
 *    condition's `record.<field>` / `previous.<field>` read is judged as its
 *    bare name is.
 *  - `date-ordering` (**error**, #39099): in a flattened (flow) condition, a
 *    date, a date-time or a duration computed from one ORDERED against a
 *    number (`due_date > 5`), in every spelling the condition reads the field
 *    by. It faults on every row, so it is graded as `date-arith` is, under
 *    the `date-number-ordering-run-fails` / `-run-may-fail` codes; a text or
 *    boolean mismatch graded a warning does not mask it, and a date-text
 *    verdict in the same source answers first (the run faults on that text
 *    arithmetic before any ordering). [#40542] A record-scoped site asks for
 *    it too, under the outcome arm its date arithmetic takes:
 *    `date-number-ordering-fail-closed` / `-fail-open`, and the bare
 *    `date-number-ordering` where the fault reads null (a formula field). A
 *    number FIELD counts as the number, in an ordering and in date arithmetic
 *    ({@link dateNumberFieldOrdering}).
 *  - `date-text-ordering` (#38959 item 4): the one `type-mismatch` the run
 *    does not fault on — a date field ordered against a text counterpart no
 *    declared text names (#32595). Graded as the `type-mismatch` verdict at
 *    the same site is, under one code whose sentence says what the run does.
 *  - `date-text-arithmetic` / `date-duration-value` (**error**, #28944): what
 *    the Timestamp typing passes, re-checked with a date field declared as the
 *    text the runtime holds — see {@link dateTextIssue}; in a flow condition
 *    and on a fail-closed site the fault takes the same outcome codes as
 *    `date-arith`. A flattened condition's `record.<field>` / `previous.<field>`
 *    read takes the date-text family as its bare name does
 *    ({@link recordRootDateTextIssue}, #34662).
 *  - `date-operand-mismatch` (**error**, #46195): a date, a moment or a length
 *    of time beside an operand it has no overload for, where none of the above
 *    answers ({@link temporalOperandIssue}).
 * `scope` selects `record.<field>` vs bare field binding, shaping the message.
 */
function typeSoundnessIssue(
  source: string,
  fieldTypes: Readonly<Record<string, string>>,
  scope: 'record' | 'flattened',
  role: 'predicate' | 'value',
  faultOutcome: ExprSchemaHint['faultOutcome'],
  flowVariables?: readonly string[],
  bareNamesUnproven?: boolean,
  timeRelativeSweep?: boolean,
  /**
   * [#40542] The source compiles to a query filter (`ExprSchemaHint.filterCompiled`,
   * a sharing rule's `condition`): a date-number ordering there neither faults
   * nor reads null, so its sentence says what the filter does instead.
   */
  filterCompiled?: boolean,
): { issue: ExprValidationError; severity: 'error' | 'warning' } | null {
  const celFieldTypes = toCelFieldTypes(fieldTypes);
  // [#29959] A bare name a flow variable holds is not the field (see
  // `ExprSchemaHint.flowVariables`), for every bare-name verdict here.
  const shadowed = scope === 'flattened' && flowVariables && flowVariables.length > 0
    ? new Set(flowVariables)
    : undefined;
  // [#39099] A flow condition also asks for a date ordered against a number
  // (`due_date > 5`), which faults on every row: the run holds the field as its
  // text. [#40542] So does every record-scoped site (a formula field, a
  // validation rule, `requiredWhen` / `readonlyWhen`, an option `visibleWhen`,
  // a hook condition): the evaluator holds `record.due_date` as its text there
  // too, so `record.due_date > 5` faults on every row.
  const dateOrdering = true;
  let mismatch = firstTypeMismatch(source, celFieldTypes, scope, shadowed, { dateOrdering });
  // [#30025] Where the run can bind a bare name no reader sees
  // (`ExprSchemaHint.bareNamesUnproven`), a bare-name mismatch is not proven to
  // be the field's, so it takes no declared outcome. A `record.<field>` /
  // `previous.<field>` mismatch in the same source still does: with every bare
  // name left `dyn`, only the record-root pass can answer, and its answer wins.
  let outcome = faultOutcome;
  if (
    mismatch && scope === 'flattened' && bareNamesUnproven && faultOutcome !== undefined
    && mismatch.category === 'type-mismatch' && mismatch.root === undefined
  ) {
    const rootRead = firstTypeMismatch(source, celFieldTypes, scope, new Set(Object.keys(celFieldTypes)), { dateOrdering });
    if (rootRead && rootRead.root !== undefined) mismatch = rootRead;
    else outcome = undefined;
  }
  // [#39099] A text/boolean mismatch graded a WARNING never masks a date
  // ordered against a number later in the same source (`title > 5 && due_date >
  // 5`): the check reports its first fault, so it is asked again with only the
  // date fields typed, and the error wins. A mismatch graded an error keeps its
  // code and words.
  if (dateOrdering && mismatch?.category === 'type-mismatch' && outcome === undefined) {
    const datesOnly = Object.fromEntries(
      Object.entries(celFieldTypes).map(([name, t]): [string, FieldCelType] => [name, t === 'timestamp' ? t : 'dyn']),
    );
    const ordering = firstTypeMismatch(source, datesOnly, scope, shadowed, { dateOrdering });
    if (ordering?.category === 'date-ordering') mismatch = ordering;
  }
  // [#40560] A number FIELD as the counterpart (`record.due_date >
  // record.amount`, or an expression over one) faults on every row as the
  // number literal does, but the typing above leaves number fields `dyn`. Asked
  // again with them typed `double` (then `int`), and only a date-number
  // ordering is taken from that answer. The date-text family is then asked
  // under that typing too (`orderingTypes`), as the literal's is: with the
  // number field `dyn`, a date-text fault behind the ordering
  // (`record.due_date > record.amount && record.due_date + 1 > 0`) would
  // answer where the literal's ordering does.
  // [#40542] Asked also where the default typing answered a date verdict: the
  // fault the number fields' typing meets first is the one the run meets first.
  // `record.due_date + record.amount > 0` faults on the `+`, which the default
  // typing passes (`dyn + Timestamp` reads as a Timestamp) and so meets the `>`
  // instead; `record.due_date > record.amount && record.due_date + 1 > 0`
  // faults on the `>` first, as its literal form `record.due_date > 5 && …` is
  // answered (#40662 L2 N2).
  let orderingTypes: Readonly<Record<string, FieldCelType>> = celFieldTypes;
  if (dateOrdering) {
    const found = dateNumberFieldOrdering(source, fieldTypes, celFieldTypes, scope, shadowed, mismatch, outcome);
    if (found) {
      mismatch = found.ordering;
      orderingTypes = found.types;
    }
  }
  /**
   * The date-text family's verdict with the fields typed by `types`: the bare names, then the record roots.
   * `withBareNames` asks the record roots only with the bare names typed beside them ({@link recordRootDateTextIssue}).
   */
  const dateTextVerdict = (types: Readonly<Record<string, FieldCelType>>, withBareNames = false) => {
    const bareCelTypes = shadowed
      ? Object.fromEntries(Object.entries(types).filter(([name]) => !shadowed.has(name)))
      : types;
    // [#34363] The `date` fields (never `datetime`) by name: `timestamp()` faults on their text.
    const dateOnly = new Set(Object.keys(bareCelTypes).filter((name) => fieldTypes[name] === 'date'));
    const bare = dateTextIssue(
      source, bareCelTypes, scope, role, dateArm(scope, faultOutcome, bareNamesUnproven), dateOnly, undefined, true,
      filterCompiled,
    );
    return bare ?? (scope === 'flattened'
      ? recordRootDateTextIssue(source, fieldTypes, types, bareCelTypes, role, faultOutcome, bareNamesUnproven, withBareNames)
      : null);
  };
  // [#46195] A date, moment or duration beside an operand it has no overload
  // for. Asked last: every verdict above keeps its code and words, and one
  // that is only a warning, or says its comparison does not fault, does not
  // stand this error down.
  const operandVerdict = () => temporalOperandIssue(
    source, fieldTypes, scope, faultOutcome, shadowed, bareNamesUnproven, filterCompiled,
  );
  if (!mismatch) return dateTextVerdict(celFieldTypes) ?? operandVerdict();
  /**
   * [#38959] A text/boolean mismatch graded a WARNING (no declared outcome)
   * never stands a date-text ERROR in the same source down: the more severe
   * verdict wins. `due_date - borrow_date > duration('1h') && record.title > 5`
   * faults on the date subtraction on every run, yet the mismatch answered
   * first and the date-text family was never asked, so the source published
   * with the warning alone. Asked here with the full field typing, then with
   * only the date fields typed (every text/boolean field `dyn`): the check
   * reports its FIRST fault, so a mismatch met first would mask the date-text
   * fault behind it (`record.title > 5 && due_date - borrow_date > …`). The
   * `dyn` typing adds no fault the full typing lacks at the same operator, it
   * only unmasks. Only the date-text family's errors are taken
   * (`date-text-arithmetic*` / `date-text-call*`), never a computed-type verdict
   * the masked mismatch could contradict.
   *
   * A mismatch graded an error keeps its code and words, except one an index
   * read alone answers (`record['title'] > 5`, no member read in the source:
   * the reach `firstTypeMismatch`'s record-root pass gained here). The
   * date-text family reached the index spelling first (#35295), so it is
   * asked first there too, and every verdict it gave before keeps its code.
   */
  const indexReadOnly = mismatch.root !== undefined && !RECORD_ROOT_READ_RE.test(source);
  // `always`: asked whatever the grade — the `date-text-ordering` verdict says
  // its comparison does not fault, so a date-text fault in the same source
  // (`record.due_date > record.title && record.due_date - record.borrow_date >
  // duration('1h')`) is the finding, never that sentence.
  const dateTextOver = <T extends { issue: ExprValidationError; severity: 'error' | 'warning' }>(
    verdict: T,
    always = false,
  ) => {
    if (verdict.severity !== 'warning' && !indexReadOnly && !always) return verdict;
    const datesOnly = Object.fromEntries(
      Object.entries(celFieldTypes).map(([name, t]): [string, FieldCelType] => [name, t === 'timestamp' ? t : 'dyn']),
    );
    for (const types of [celFieldTypes, datesOnly]) {
      const found = dateTextVerdict(types);
      if (found && found.severity === 'error' && DATE_TEXT_FAMILY_RE.test(found.issue.code)) return found;
    }
    return (verdict.severity === 'warning' || always ? operandVerdict() : null) ?? verdict;
  };
  const reference = mismatch.field
    ? (mismatch.root !== undefined
      ? `${mismatch.root}.${mismatch.field}`
      : scope === 'record' ? `record.${mismatch.field}` : mismatch.field)
    : undefined;
  const ref = reference !== undefined ? `\`${reference}\`` : null;
  if (mismatch.category === 'date-arith') {
    const subject = ref ? `${ref} is a date` : 'a date field';
    const params = { operands: mismatch.operands, ...(reference !== undefined ? { reference } : {}) };
    const head = `date arithmetic \`${mismatch.operands}\` — ${subject}, and CEL can't do arithmetic on dates: `;
    const use =
      `Use \`daysBetween(a, b)\` for the span in whole days, and \`daysFromNow(n)\` / ` +
      `\`addDays(d, n)\` / \`addMonths(d, n)\` to shift a date.`;
    // [#34946] A `record.<field>` / `previous.<field>` read keeps the row's
    // outcome whatever binds the bare names (#30025), as its type mismatch and
    // its date-text verdicts do ({@link recordRootDateTextIssue}).
    const arm = dateArm(scope, faultOutcome, mismatch.root !== undefined ? false : bareNamesUnproven);
    // [#40734 N3] A sharing rule's condition is never evaluated as CEL: it
    // compiles to a query filter, which lowers no arithmetic, so no field and
    // no null are involved there.
    return {
      severity: 'error',
      issue: arm
        ? refusal(`date-arithmetic-${arm}`, params, source, `${head}${dateArmFault(arm, ref, 'date')} ${use}`)
        : filterCompiled
          ? refusal('date-arithmetic', params, source, `${head}${FILTER_UNLOWERABLE_FAULT} ${FILTER_DATE_USE}`)
          : refusal('date-arithmetic', params, source, `${head}${RECORD_NO_OUTCOME_FAULT} ${use}`),
    };
  }
  if (mismatch.category === 'date-ordering') {
    // [#39099] A date, a date-time or a duration computed from one, ORDERED
    // against a number: no overload orders the date's text, a Timestamp or a
    // Duration against a number, so the condition faults on every row and
    // fails the run. Graded as `date-arith` is — an error at every flow
    // condition, under the outcome arm its read takes — with its own sentence.
    // The date-text family is asked first: where the date side is computed
    // from the field's text (`due_date - borrow_date > 3`), the run faults on
    // that arithmetic before any ordering, and that verdict keeps its code.
    // [#40706] Not where an ordering with a bare-name half stands ahead of a
    // record-root text fault: the record-root pass first asks with every bare
    // name `dyn`, and that typing erases the bare-name half of the ordering
    // (`due_date > 5 && record.due_date + 1 > 0`, `record.due_date > amount &&
    // …`), so its date-text fault behind the ordering answered where the
    // all-root and all-bare spellings answer the ordering. Kept only where the
    // record roots, asked with the bare names typed beside them, fault on the
    // text too; the verdict kept is the first ask's, with its arm.
    // [#40820] The mirror: a record read in the ordering ahead of a bare
    // date's text arithmetic (`record.due_date > 5 && due_date + 1 > 0`,
    // `due_date > record.amount && due_date + 1 > 0`). The bare pass leaves
    // the record read `dyn`, misses the ordering and reaches the arithmetic
    // behind it, so there the record roots are asked with the bare names
    // typed beside them, and only their date-text fault keeps its code. Not
    // where a record read faults on its own on something that is no date
    // against a number (`record.title > 5 && due_date - borrow_date > 3`):
    // no date-text fault there says nothing about which fault comes first,
    // so the bare pass answers as before.
    const memberRead = RECORD_ROOT_READ_RE.test(source);
    const rootsOnly = memberRead
      ? firstTypeMismatch(source, orderingTypes, scope, new Set(Object.keys(orderingTypes)), { dateOrdering: true })
      : null;
    const rootsMeetDate = !rootsOnly || rootsOnly.category === 'date-ordering' || rootsOnly.category === 'date-arith';
    const dateText = dateTextVerdict(orderingTypes);
    const behindOrdering = scope !== 'flattened' || (memberRead && rootsMeetDate
      ? recordRootDateTextIssue(
        source, fieldTypes, orderingTypes,
        shadowed ? Object.fromEntries(Object.entries(orderingTypes).filter(([name]) => !shadowed.has(name))) : orderingTypes,
        role, faultOutcome, bareNamesUnproven, true,
      )
      : dateTextVerdict(orderingTypes, true));
    if (dateText && dateText.severity === 'error' && behindOrdering) {
      return dateText;
    }
    // [#40542] A record-scoped site takes the outcome its date arithmetic
    // takes: `-fail-closed`, `-fail-open`, or the bare code where the fault
    // reads null (a formula field).
    const arm = dateArm(scope, faultOutcome, mismatch.root !== undefined ? false : bareNamesUnproven);
    const duration = mismatch.operands.includes('Duration');
    // [#40662 L2 N1] `today() > record.amount` writes no date field.
    const subject = duration
      ? `a duration computed from ${ref ?? 'a date'}`
      : ref ? `${ref}, a date field,` : 'a date';
    const params = { operands: mismatch.operands, operator: mismatch.operator, ...(reference !== undefined ? { reference } : {}) };
    // [#40542 L1 F1] A sharing rule's condition is never evaluated as CEL: it
    // compiles to a storage filter (`record.due_date > 5` → `{ due_date: {
    // $gt: 5 } }`), and the driver reads a number compared with a date column
    // as epoch milliseconds (`canonicalCalendarDay`, core
    // temporal-storage-form.ts), so `5` binds 1970-01-01; a number field
    // compiles to a `$field` comparison the SQL driver refuses across storage
    // classes. Refused all the same, with that sentence.
    const fault = arm
      ? dateArmFault(arm, ref, 'date')
      : filterCompiled && !compileCelToFilter(source, { variables: {}, fields: filterFieldsOf(fieldTypes) }).ok
        // [#40705] `timestamp(record.x) > record.amount`, `date(record.d) >
        // record.amount`: a call the filter cannot lower, so no filter exists
        // to say anything about.
        ? FILTER_UNLOWERABLE_FAULT
      : filterCompiled
        ? 'this condition compiles to a query filter, which reads a number compared with a date column as epoch ' +
          'milliseconds: a small number such as `5` is read as 1 January 1970, so `>` matches every row dated after ' +
          'it and `<` every row dated before it. A ' +
          'number field there (`record.due_date < record.amount`) compiles to a comparison of two columns stored as ' +
          'different classes, which the SQL driver refuses when the rule runs.'
        : RECORD_NO_OUTCOME_FAULT;
    // A query filter lowers a field against a literal only (no call), so the
    // rewrite there is a date literal; everywhere else, the span or the shift.
    const use = !arm && filterCompiled
      ? FILTER_DATE_USE
      : 'Use `daysBetween(a, b)` for the whole days from one date to another ' +
        '(`daysBetween(d, today()) > 5`: more than five days after `d`), and compare a date with a date — ' +
        '`daysFromNow(n)` / `addDays(d, n)` shift one (`d < daysFromNow(5)`: earlier than five days from now).';
    return {
      severity: 'error',
      issue: refusal(
        arm ? `date-number-ordering-${arm}` : 'date-number-ordering',
        params,
        source,
        `date ordered against a number \`${mismatch.operands}\` — \`${mismatch.operator}\` orders ${subject} ` +
          `against a number. The runtime holds a date field as its text (\`YYYY-MM-DD\`; a datetime as its ISO-8601 ` +
          `instant), and no overload orders that text, a date or a duration against a number: ` +
          `${fault} ${use}`,
      ),
    };
  }
  if (mismatch.dateTextOrdering) {
    // [#38959 item 4] The date-against-text ordering (#32595) keeps its verdict
    // and its grade — an error where the site declares its fault outcome, a
    // warning where the `type-mismatch` verdict there is one — but not the
    // `type-mismatch*` sentence, which says the expression faults: the run
    // holds the date field as its text and answers the comparison as a text
    // comparison. One sentence at every site, so one code.
    // Its params and sentence are the kept comparison's own, never the
    // Timestamp typing's first fault: in a mixed source that may sit elsewhere
    // (`'Due: ' + record.due_date == 'x' && record.due_date < record.title`
    // faults first on `+`), and the field it names need not be the counterpart
    // (`record.title == 'a' && record.due_date > isoDate(today())`).
    const kept = mismatch.ordering ?? {};
    const operator = kept.operator ?? mismatch.operator;
    const operands = kept.operands ?? mismatch.operands;
    const counterpartRef = kept.counterpart;
    const counterpart = counterpartRef !== undefined ? `\`${counterpartRef}\`, which holds text` : 'a text value';
    const parse = counterpartRef !== undefined ? `\`date(${counterpartRef})\`` : '`date(…)`';
    return dateTextOver({
      severity: outcome !== undefined ? 'error' : 'warning',
      issue: refusal(
        'date-text-ordering',
        { operands, operator, ...(counterpartRef !== undefined ? { reference: counterpartRef } : {}) },
        source,
        `date ordered against text \`${operands}\` — \`${operator}\` orders a date field against ` +
          `${counterpart}. The runtime holds a date field as its text (\`YYYY-MM-DD\`; a datetime as its ISO-8601 ` +
          `instant), so this comparison evaluates as a text comparison and does not fault: it answers which text ` +
          `sorts first, character by character, not which date is later. To compare dates, parse the text first ` +
          `with ${parse}, which reads null where the text is not a date. To compare the texts on purpose, write the ` +
          `date side as \`string(…)\`.`,
      ),
    }, true);
  }
  const heldKind: 'boolean' | 'text' = mismatch.celType === 'bool' ? 'boolean' : 'text';
  const held = heldKind === 'boolean' ? 'a boolean' : 'text';
  const subject = ref ? `${ref} holds ${held}` : `${held === 'a boolean' ? 'a boolean' : 'a text'} field`;
  const params = {
    operands: mismatch.operands,
    operator: mismatch.operator,
    held: heldKind,
    ...(reference !== undefined ? { reference } : {}),
  };
  // [#29904] Measured on the evaluator: `record.name > 5` faults on `"abc"`
  // and on null, and the ADR-0032 §1c rescue answers only numeric text
  // (`"7"`). `size()` answers text; `double()` / `int()` validate clean but
  // fault on text that is not a number — so the hint says so.
  const operand = reference ?? (heldKind === 'boolean' ? 'the field' : 'the text');
  const convert = heldKind === 'boolean'
    ? 'Compare a boolean with `true` / `false`, or use a number field.'
    : `Compare like with like: use a number field, compare text with text, or convert ` +
      `explicitly — \`size(${operand})\` for its length, \`double(${operand})\` for its value ` +
      `(which itself faults on text that is not a number).`;
  const faults =
    `type mismatch \`${mismatch.operands}\` — ${subject} but is used with \`${mismatch.operator}\` ` +
    `against a number. CEL has no such operation, so wherever the value is not numeric text ` +
    `(an empty value included) the expression faults`;
  if (outcome !== undefined) {
    // [#29926] One code per outcome: a code names ONE message template
    // (`expression-refusal.ts`), and the three outcomes are three sentences.
    const arm = outcome === 'run-fails' && scope === 'flattened' && timeRelativeSweep
      ? TYPE_MISMATCH_SWEEP_ARM
      : TYPE_MISMATCH_FAULT_ARMS[outcome];
    return dateTextOver({
      severity: 'error',
      issue: refusal(arm.code, params, source, `${faults}, and here ${arm.clause} ${convert}`),
    });
  }
  if (scope === 'flattened') {
    // [#29959] A flattened condition is a flow's, and the engine's
    // `evaluateCondition` throws on a fault (ADR-0032 §1c) on every flow: it
    // never reads null. The caller declared no outcome because what the run
    // binds under the name is not proven to be the field's value there — a
    // flow whose entrance hands over an API request body, an action's partial
    // record, a parent's record or nothing; a node's inert `condition` — so
    // the mismatch stays a warning, worded for the run without naming the
    // flow's kind (the engine's registration log serves it on every flow).
    return dateTextOver({
      severity: 'warning',
      issue: refusal(
        'type-mismatch-run-may-fail',
        params,
        source,
        `${faults}, and a flow condition that faults when it is evaluated fails the run: the flow stops ` +
          `at this condition and the work it exists to do is not done (it does not read null). Whether ` +
          `${ref ?? 'the field'} holds ${held} there depends on what the run binds, which this check cannot ` +
          `prove here, so this is a warning, not a refusal. ${convert}`,
      ),
    });
  }
  return dateTextOver({
    severity: 'warning',
    issue: refusal(
      'type-mismatch',
      {
        operands: mismatch.operands,
        operator: mismatch.operator,
        held: heldKind,
        ...(reference !== undefined ? { reference } : {}),
      },
      source,
      `type mismatch \`${mismatch.operands}\` — ${subject} but is used with \`${mismatch.operator}\` ` +
        `against a number. This faults at runtime, so the expression silently evaluates to null ` +
        `(unless the value happens to be numeric). Use a number field, or drop the arithmetic/comparison.`,
    ),
  });
}

/**
 * [#30016, #30250] Which outcome sentence a date verdict takes, or `null` where
 * the fault reads null (a formula field, a display predicate). A flattened
 * site is a flow condition, and the engine's `evaluateCondition` throws on a
 * fault (ADR-0032 §1c) on every flow: a date verdict there never reads null.
 * `run-fails` where the caller declares the run proven to hold the field
 * (`faultOutcome: 'run-fails'`) and no node can rebind a bare name
 * (`bareNamesUnproven`) — for a bare-name verdict; a `record.<field>` /
 * `previous.<field>` read keeps the row's outcome whatever binds the bare
 * names (#30025, {@link recordRootDateTextIssue} passes `false`). Anywhere
 * else in a flow the name holds what the entrance handed the run (an API body
 * whose value is a number answers `close_date + 1`), so the run fails only
 * where it holds the date: `run-may-fail`. A `record`-scoped site that fails
 * closed (`faultOutcome: 'fail-closed'`: an `error` validation rule, a field
 * write rule, an option `visibleWhen`, a hook `condition`) refuses the write
 * on the fault: `fail-closed` (#30250). An advisory rule (`faultOutcome:
 * 'fail-open'`) is skipped on the fault and the write proceeds: `fail-open`,
 * the `type-mismatch-fail-open` clause (#30494). The grade stays an error
 * everywhere.
 */
type DateArm = 'run-fails' | 'run-may-fail' | 'fail-closed' | 'fail-open';
/**
 * The outcome arms of the date-text verdicts: a {@link DateArm}, or
 * `value-run-may-fail`, a flow value envelope's
 * ({@link flowValueEnvelopeDateTextIssue}). An envelope is no condition: the
 * step computes a value, and the run fails when that value is computed, so its
 * sentence and its codes are its own (`date-text-call-value-run-may-fail`,
 * `date-text-arithmetic-value-run-may-fail`). The `date-arithmetic` family
 * never reaches an envelope, so it has no such arm.
 */
type DateTextArm = DateArm | 'value-run-may-fail';
function dateArm(
  scope: 'record' | 'flattened',
  faultOutcome: ExprSchemaHint['faultOutcome'],
  bareNamesUnproven: boolean | undefined,
): DateArm | null {
  if (scope !== 'flattened') {
    return faultOutcome === 'fail-closed' || faultOutcome === 'fail-open' ? faultOutcome : null;
  }
  return faultOutcome === 'run-fails' && !bareNamesUnproven ? 'run-fails' : 'run-may-fail';
}

/**
 * [#30016, #30250, #30494] The fault clause of a date verdict whose fault does
 * not read null; `held` names what a flow condition's field holds at run time.
 * An advisory rule's is the type mismatch's own `fail-open` clause, word for
 * word: one outcome, one sentence. A flow value envelope's
 * (`value-run-may-fail`) names the value being computed and the step, never a
 * condition: the engine's value evaluator throws on the fault, so the run
 * fails at the step that computes it.
 */
function dateArmFault(arm: DateTextArm, ref: string | null, held: 'date' | 'text'): string {
  if (arm === 'fail-closed') return `this faults at runtime, and here ${DATE_FAIL_CLOSED_CLAUSE}`;
  if (arm === 'fail-open') return `this faults at runtime, and here ${TYPE_MISMATCH_FAULT_ARMS['fail-open'].clause}`;
  if (arm === 'value-run-may-fail') {
    return `this faults wherever ${ref ?? 'the field'} holds ${held === 'date' ? 'the date' : 'that text'} ` +
      'when the value is computed, and a flow value that cannot be computed fails the run: the flow stops at ' +
      'this step and the work the flow exists to do is not done (it does not read null).';
  }
  const fails =
    'a flow condition that cannot be evaluated fails the run: the flow stops at this condition and the ' +
    'work the flow exists to do is not done (it does not read null).';
  if (arm === 'run-fails') return `this faults at runtime, and ${fails}`;
  return `this faults wherever ${ref ?? 'the field'} holds ${held === 'date' ? 'the date' : 'that text'} ` +
    `when the condition runs, and ${fails}`;
}

/**
 * [#46195] `now() - record.start_at < now()`, `record.start_at + record.end_at
 * > 5`: what {@link firstTemporalOperandMismatch} finds, as an error at every
 * site, under the outcome arm the other date verdicts take there. In a flow
 * condition the `record.<field>` / `previous.<field>` reads are asked alone
 * first: a fault they prove keeps the row's outcome whatever binds the bare
 * names (#30025), and one that leans on a bare name takes the bare name's.
 */
function temporalOperandIssue(
  source: string,
  fieldTypes: Readonly<Record<string, string>>,
  scope: 'record' | 'flattened',
  faultOutcome: ExprSchemaHint['faultOutcome'],
  shadowed: ReadonlySet<string> | undefined,
  bareNamesUnproven: boolean | undefined,
  filterCompiled: boolean | undefined,
): { issue: ExprValidationError; severity: 'error' } | null {
  const kinds = Object.fromEntries(Object.entries(fieldTypes).map(([name, type]) => [
    name,
    SPEC_TYPE_TO_CEL[type] === 'timestamp' ? 'date' as const : NUMERIC_VALUE_TYPES.has(type) ? 'number' as const : 'other' as const,
  ]));
  let found;
  let byRoots = false;
  if (scope === 'record') {
    found = firstTemporalOperandMismatch(source, kinds, scope);
  } else {
    const roots = RECORD_ROOT_DATE_TEXT_READ_RE.test(source) ? kinds : undefined;
    found = roots ? firstTemporalOperandMismatch(source, {}, scope, roots) : null;
    byRoots = found !== null;
    const bare = shadowed ? Object.fromEntries(Object.entries(kinds).filter(([name]) => !shadowed.has(name))) : kinds;
    found ??= firstTemporalOperandMismatch(source, bare, scope, roots);
  }
  if (!found) return null;
  const reference = found.field === null ? undefined
    : found.root !== undefined ? `${found.root}.${found.field}`
      : scope === 'record' ? `record.${found.field}` : found.field;
  const arm = dateArm(scope, faultOutcome, byRoots ? false : bareNamesUnproven);
  const fault = arm ? dateArmFault(arm, reference !== undefined ? `\`${reference}\`` : null, 'date')
    : filterCompiled ? FILTER_UNLOWERABLE_FAULT : RECORD_NO_OUTCOME_FAULT;
  const use = !arm && filterCompiled ? FILTER_DATE_USE : temporalOperandUse(reference ?? 'd', found.joins);
  return {
    severity: 'error',
    issue: refusal(
      arm ? `date-operand-mismatch-${arm}` : 'date-operand-mismatch',
      { operands: found.operands, operator: found.operator, ...(reference !== undefined ? { reference } : {}) },
      source,
      `${temporalOperandHead(found)}${fault.charAt(0).toUpperCase()}${fault.slice(1)} ${use}`,
    ),
  };
}

/**
 * #28944 — the date shapes the Timestamp typing of {@link firstTypeMismatch}
 * passes and the runtime cannot answer, judged by {@link firstDateTextVerdict}
 * with every `date`/`datetime` field declared as the text the runtime holds:
 *  - `date-text-arithmetic`: arithmetic on that text the evaluator faults on —
 *    `record.end_date - record.start_date` (either field kind), `record.d -
 *    duration('24h')` — so the expression reads null (in a flow condition the
 *    run fails instead, on a fail-closed site the write is refused, and on an
 *    advisory rule the rule is skipped, and in a flow value envelope the run
 *    fails when the value is computed: `flowArm`, #30016, #30250, #30494,
 *    #34660). Any role.
 *  - `date-duration-value`: a formula (`value` role) that computes a
 *    `google.protobuf.Duration` — `today() - record.start_date` — which a field
 *    serialises as `{}`. A predicate that COMPARES a duration
 *    (`today() - record.d > duration('72h')`) evaluates, and is not touched.
 * Both also where the formula computes one of the dates, as the whole value of
 * a formula only (`today() - coalesce(record.due_date, record.start_date)`,
 * {@link wholeValueSpan}, #47562).
 * Runs only when there is something to find: a date field to retype, or a
 * `value` whose computed type is the question.
 *
 * [#34662] `recordRoots` (flattened scope only) is the record-root pass's
 * typing of `record.<field>` / `previous.<field>` ({@link recordRootDateTextIssue}).
 *
 * [#38959] `throughEquality` (default `true`) is {@link firstDateTextVerdict}'s
 * option: an equality between two types does not mask the arithmetic after it.
 * The flow value envelope passes `false` and keeps the answer it gave before.
 */
function dateTextIssue(
  source: string,
  celFieldTypes: Readonly<Record<string, FieldCelType>>,
  scope: 'record' | 'flattened',
  role: 'predicate' | 'value',
  flowArm: DateTextArm | null,
  dateOnlyFields: ReadonlySet<string>,
  recordRoots?: Readonly<Record<string, FieldCelType>>,
  throughEquality = true,
  filterCompiled = false,
): { issue: ExprValidationError; severity: 'error' | 'warning' } | null {
  const anyDate = [celFieldTypes, recordRoots].some((types) => types && Object.values(types).includes('timestamp'));
  if (role !== 'value' && !anyDate) return null;
  const verdict = firstDateTextVerdict(source, celFieldTypes, scope, recordRoots, {
    throughEquality, wholeValue: role === 'value' && scope === 'record' && flowArm === null,
  });
  // [#32595] A call the date text cannot take faults that typing too, so it is
  // asked only where the date-text check faulted on something but arithmetic.
  if (!verdict) return dateTextCallIssue(source, celFieldTypes, scope, flowArm, dateOnlyFields, recordRoots, filterCompiled);
  const reference = verdict.field
    ? (verdict.root !== undefined
      ? `${verdict.root}.${verdict.field}`
      : scope === 'record' ? `record.${verdict.field}` : verdict.field)
    : undefined;
  const ref = reference !== undefined ? `\`${reference}\`` : null;
  // A span under a day has no stdlib helper; the Duration of two parsed sides does it.
  const shift =
    `\`daysFromNow(n)\` / \`addDays(d, n)\` / \`addMonths(d, n)\` to shift a date. For a span in ` +
    `hours or minutes, wrap each side in \`datetime(…)\` and read the Duration: ` +
    `\`(datetime(b) - datetime(a)).getMinutes()\` / \`.getHours()\`.`;
  if (verdict.kind === 'fault') {
    const subject = ref ? `${ref} is a date field` : 'a date field is an operand';
    const params = { operands: verdict.operands, ...(reference !== undefined ? { reference } : {}) };
    const head =
      `date arithmetic \`${verdict.operands}\` — ${subject}, and the runtime holds a date field as ` +
      `its text (\`YYYY-MM-DD\`, or an ISO-8601 instant for a date-time), which CEL can't do ` +
      `arithmetic on: `;
    const use = `Use \`daysBetween(a, b)\` for the span in whole days, and ${shift}`;
    return {
      severity: 'error',
      issue: flowArm
        ? refusal(`date-text-arithmetic-${flowArm}`, params, source, `${head}${dateArmFault(flowArm, ref, 'text')} ${use}`)
        : refusal(
          'date-text-arithmetic',
          params,
          source,
          // [#40734 N1/N3] The display sites' fallback too, and a filter-compiled
          // condition's own sentence, as `date-arithmetic` says.
          filterCompiled
            ? `${head}${FILTER_UNLOWERABLE_FAULT} ${FILTER_DATE_USE}`
            : `${head}${RECORD_NO_OUTCOME_FAULT} ${use}`,
        ),
    };
  }
  if (role !== 'value' || verdict.type !== 'google.protobuf.Duration') return null;
  return {
    severity: 'error',
    issue: refusal(
      'date-duration-value',
      reference !== undefined ? { reference } : {},
      source,
      `date arithmetic — this computes a \`google.protobuf.Duration\`${ref ? ` from ${ref}` : ''}, and a ` +
        `field can't hold a duration: it reads \`{}\` at runtime. Use \`daysBetween(a, b)\` for the ` +
        `span in whole days, and ${shift}`,
    ),
  };
}

/**
 * #32595 — a call handed a `date`/`datetime` field that no overload accepts on
 * the text the runtime holds for it, found by {@link firstDateTextCall}:
 * `isoDate(record.start_time)`, `record.start_time.getFullYear()`. The
 * Timestamp typing passes it and the evaluator faults on it on every row
 * (`found no matching overload for 'isoDate(string)'`), so it takes the date
 * verdicts' grade and outcome sentence (`flowArm`): `date-text-call`, or its
 * `-fail-closed` / `-fail-open` / `-run-fails` / `-run-may-fail` /
 * `-value-run-may-fail` arm. The
 * prescription is the call with the field parsed by `date(…)`, which the check
 * proved clean. [#34363] `timestamp(<date field>)` — the string overload,
 * which checks clean on the text and faults on a `YYYY-MM-DD` one on every
 * row — is the same verdict: its prescription is `date(…)` in place of the
 * call, plus the optional `shift` clause naming the whole-day shift that keeps
 * the result a date, `isoDate(addDays(<field>, N))`.
 */
function dateTextCallIssue(
  source: string,
  celFieldTypes: Readonly<Record<string, FieldCelType>>,
  scope: 'record' | 'flattened',
  flowArm: DateTextArm | null,
  dateOnlyFields: ReadonlySet<string>,
  recordRoots?: Readonly<Record<string, FieldCelType>>,
  filterCompiled = false,
): { issue: ExprValidationError; severity: 'error' | 'warning' } | null {
  const found = firstDateTextCall(source, celFieldTypes, scope, dateOnlyFields, recordRoots);
  if (!found) return null;
  const params = {
    call: found.call,
    reference: found.reference,
    rewrite: found.rewrite,
    ...(found.shift !== undefined ? { shift: found.shift } : {}),
  };
  const ref = `\`${found.reference}\``;
  const head =
    `\`${found.call}\` — ${ref} is a date field, and the runtime holds a date field as its text ` +
    `(\`YYYY-MM-DD\`, or an ISO-8601 instant for a date-time), which this call does not accept: `;
  const use =
    `Parse the text into a timestamp first: \`${found.rewrite}\`.` +
    (found.shift !== undefined
      ? ` To shift it by N whole days and keep it a date, write \`${found.shift}\`.`
      : '');
  return {
    severity: 'error',
    issue: flowArm
      ? refusal(`date-text-call-${flowArm}`, params, source, `${head}${dateArmFault(flowArm, ref, 'text')} ${use}`)
      : refusal(
        'date-text-call',
        params,
        source,
        // [#40734 N1/N3] The display sites' fallback too, and a filter-compiled
        // condition's own sentence (a query filter lowers no call), as
        // `date-arithmetic` says.
        filterCompiled
          ? `${head}${FILTER_UNLOWERABLE_FAULT} ${FILTER_DATE_USE}`
          : `${head}${RECORD_NO_OUTCOME_FAULT} ${use}`,
      ),
  };
}

/** [#34451] The date-text verdict family: `date-text-call` / `date-text-arithmetic` and their outcome arms. */
const DATE_TEXT_FAMILY_RE = /^date-text-(?:call|arithmetic)(?:-|$)/;

/**
 * [#34662] The record-root pass of the date-text family in a flattened (flow)
 * condition: what {@link typeSoundnessIssue}'s bare-name pass leaves, judged
 * over the `record.<field>` / `previous.<field>` reads.
 *
 * A flow run binds the record it was handed as `record` beside the flattened
 * bare names, and the row before the write as `previous` (#29959), so
 * `timestamp(record.borrow_date)` faults on the `YYYY-MM-DD` text exactly as
 * `timestamp(borrow_date)` does — the bare spelling was refused while the
 * root read, left `dyn`, checked clean. Typed here with every field's type
 * (a flow variable shadows a bare name, never a root member), every bare name
 * `dyn`, the same verdict, code and words come back, naming the read as
 * written. The order is the bare name's own: the date-text check is asked
 * only once {@link firstTypeMismatch} answers null, and this pass is reached
 * only there, so it never stands down on a shape that check answers (its
 * record-root pass answers `record.due_date + 1` under `date-arith`, #34946).
 * [#36377] Nor on any other: the roots' own Timestamp typing meeting date
 * arithmetic first is no answer. `due_date > "2026-01-01" && record.due_date + 1 > 5`
 * orders the bare name against a text literal first, which the runtime answers
 * and {@link firstTypeMismatch} stands down on for the bare name and the root
 * pass alike, so it answers null and the arithmetic on the root read faults on
 * every run; judged here it takes the `date-text-arithmetic` verdict its all-bare
 * and all-root spellings take. `record.due_date - record.borrow_date > 3` (a
 * Duration ordered against a number) and an expression that orders a date
 * field against a text literal before it calls `timestamp()` are judged, as
 * their bare spellings are. Only `date-text-call*` / `date-text-arithmetic*`
 * are kept. The outcome arm is the row's: a root read keeps the declared
 * outcome whatever binds the bare names (#30025), so `bareNamesUnproven` is
 * not asked of a verdict the roots prove alone.
 *
 * [#35295] Nor is a bare name left `dyn` beside the roots when the object's
 * field table types it. `due_date - record.borrow_date > duration('24h')`
 * subtracts one date text from another on every run, as its all-bare and
 * all-root spellings do, yet the bare pass left the root `dyn` and the roots
 * alone left the bare name `dyn`, so neither faulted. The bare names (less
 * the ones a flow variable shadows: `bareCelTypes`) and the roots are typed
 * in ONE pass, and the mixed spelling takes the same verdict, code and words.
 * A genuinely unproven operand — a flow variable, a node's output, a shadowed
 * name — stays `dyn` there and keeps passing (ADR-0032 §1c). That pass is
 * asked only once the roots alone answered nothing, so every verdict they
 * prove keeps its arm, and what it adds leans on a bare name: where a node can
 * rebind one (`bareNamesUnproven`) it takes the bare name's weaker arm
 * ({@link dateArm}). The pass reads a root spelled by index too
 * (`record['borrow_date']`, its own gate `RECORD_ROOT_DATE_TEXT_READ_RE`): the
 * date-text verdicts are the only ones that reach the index spelling.
 *
 * [#40706] `withBareNames` skips the roots-alone ask: a caller that holds a
 * date-number ordering asks whether the text fault stands with the bare names
 * typed, since a `dyn` bare name hides a bare-name ordering ahead of it.
 */
function recordRootDateTextIssue(
  source: string,
  fieldTypes: Readonly<Record<string, string>>,
  celFieldTypes: Readonly<Record<string, FieldCelType>>,
  bareCelTypes: Readonly<Record<string, FieldCelType>>,
  role: 'predicate' | 'value',
  faultOutcome: ExprSchemaHint['faultOutcome'],
  bareNamesUnproven: boolean | undefined,
  withBareNames = false,
): { issue: ExprValidationError; severity: 'error' | 'warning' } | null {
  if (!RECORD_ROOT_DATE_TEXT_READ_RE.test(source) || !Object.values(celFieldTypes).includes('timestamp')) return null;
  const dateOnly = new Set(Object.keys(celFieldTypes).filter((name) => fieldTypes[name] === 'date'));
  const judged = (bare: Readonly<Record<string, FieldCelType>>, arm: DateArm | null) => {
    const found = dateTextIssue(source, bare, 'flattened', role, arm, dateOnly, celFieldTypes);
    return found && DATE_TEXT_FAMILY_RE.test(found.issue.code) ? found : null;
  };
  return (withBareNames ? null : judged({}, dateArm('flattened', faultOutcome, false)))
    ?? judged(bareCelTypes, dateArm('flattened', faultOutcome, bareNamesUnproven));
}

/**
 * [#34451] The verdict a flow value envelope gets ({@link ExprSchemaHint.flowValueEnvelope}):
 * the date-text family over the `record.<field>` / `previous.<field>` reads,
 * or `null`.
 *
 * Typed at `record` scope, which types exactly those roots (and `input`, which
 * is why a source reading `input` stands down): a bare name is then not a
 * field at all, so it never takes a verdict. The order is
 * {@link typeSoundnessIssue}'s: a shape the Timestamp typing already faults on
 * (`record.due_date + 1`, `record.note * 2`) is another family's, so the
 * date-text check is not asked about it. The outcome is `value-run-may-fail`
 * (#34660): it names the field as the condition of the fault, as `run-may-fail`
 * does, and says the run fails when the value is computed, since no condition
 * runs at a value slot.
 */
function flowValueEnvelopeDateTextIssue(
  source: string,
  fieldTypes: Readonly<Record<string, string>>,
  ast: () => CelAstNode | null,
  writeDoor: boolean,
): ExprValidationError | null {
  const celFieldTypes = toCelFieldTypes(fieldTypes);
  if (!Object.values(celFieldTypes).includes('timestamp')) return null;
  const tree = ast();
  if (!tree || readRootMembers(tree, ['input']).length > 0) return null;
  // [#38959] At the load, with the macro typing it had before
  // (`macroElements: false`): a mismatch found there stands this check down,
  // so a stored flow that registered keeps registering. [#39107] At the write
  // door (`writeDoor`), with a macro variable typed as its element: the
  // mismatch the earlier typing keeps on a macro over a date read is false,
  // and standing down on it passed a value that faults on every matching row.
  // [#38959] At both, with an equality still ending the check
  // (`throughEquality: false`, here and in the date-text check below): a
  // mismatch found only past one would stand this check down on a value it
  // refuses today, and a date-text fault found only past one would refuse a
  // value that registers today.
  if (firstTypeMismatch(source, celFieldTypes, 'record', undefined, { macroElements: writeDoor, throughEquality: false })) return null;
  const dateOnly = new Set(Object.keys(fieldTypes).filter((name) => fieldTypes[name] === 'date'));
  const found = dateTextIssue(source, celFieldTypes, 'record', 'value', 'value-run-may-fail', dateOnly, undefined, false);
  return found && DATE_TEXT_FAMILY_RE.test(found.issue.code) ? found.issue : null;
}

/** A bare `{x}` that is NOT part of a `{{x}}` mustache hole. */
const SINGLE_BRACE_RE = /(?:^|[^{])\{\s*([A-Za-z_$][\w.$]*)\s*\}(?!\})/;
/** The roots whose members the field-existence pass judges against `schema.fields`. */
const FIELD_EXISTENCE_ROOTS = ['record', 'previous'] as const;

/** The dialect a field role expects (Decision 2). */
export function expectedDialect(role: FieldRole): 'cel' | 'template' {
  return role === 'template' ? 'template' : 'cel';
}

/** `array` / `object` / `number` — never called with a string or nullish. */
function nonStringSourceKind(value: unknown): ExpressionSourceKind {
  if (Array.isArray(value)) return 'array';
  return typeof value as ExpressionSourceKind;
}

/** `an array` / `an object` / `a number` — the kind as the message renders it. */
function describeNonStringSource(kind: ExpressionSourceKind): string {
  if (kind === 'array') return 'an array';
  if (kind === 'object') return 'an object';
  return `a ${kind}`;
}

/**
 * Normalize the three authorable spellings — bare text, an envelope, absent —
 * into the dialect and the source text the checks below read.
 *
 * `nonStringSource` is the fourth population, which is not authorable at all: an
 * envelope whose `source` is present but is NOT a string. `ExprInput` declares
 * `source?: string`, so this cannot arrive through a typed call — but every
 * production call site casts, because the value comes out of METADATA, where the
 * declaration is a claim and not a guarantee. Read unguarded it reached
 * `source.trim()` and threw a bare `TypeError: source.trim is not a function`
 * out of a validator whose whole contract is that it never throws: callers that
 * exist to collect LOCATED findings (`FlowCatalogModule.validateFlowExpressions`,
 * `@objectstack/lint`'s stack walk) were bypassed entirely, so `registerFlow`
 * died on an internal message naming neither the flow nor the node, and
 * `objectstack validate` died naming neither the hook nor the sharing rule.
 *
 * The refusal is reported HERE, once, at the entry every predicate/value slot in
 * the platform shares — never by each caller wrapping the call in a try/catch,
 * which is the tolerant-consumer shape Prime Directive #12 forbids.
 *
 * ⚠️ Only a PRESENT non-string qualifies. `null` / `undefined` / a missing
 * `source` still normalize to `''` and still read as "not authored" (`ok: true`),
 * unchanged — including the `{ ast }` envelope, which carries no `source` at all
 * and whose admission is `ExpressionSchema`'s rule, not this function's.
 */
function toSource(input: ExprInput): { dialect?: string; source: string; nonStringSource?: ExpressionSourceKind } {
  if (input == null) return { source: '' };
  if (typeof input === 'string') return { source: input };
  const raw = (input as { source?: unknown }).source;
  if (raw == null) return { dialect: input.dialect, source: '' };
  if (typeof raw !== 'string') {
    return { dialect: input.dialect, source: '', nonStringSource: nonStringSourceKind(raw) };
  }
  return { dialect: input.dialect, source: raw };
}

/**
 * The refusal text for a non-string envelope `source`, shared by the message
 * every role composes. Deliberately NOT exported: the published surface of
 * `@objectstack/formula` does not move for this fix — the refusal travels the
 * `errors[]` channel that already exists, so no consumer needs a new symbol to
 * read it.
 */
const NON_STRING_SOURCE_REFUSAL =
  'an expression envelope carries its expression as a string `source`';

function bracesHint(source: string): { text: string; ref: string } | null {
  const m = SINGLE_BRACE_RE.exec(source);
  if (!m) return null;
  const ref = m[1];
  return {
    ref,
    text:
      `it looks like a \`{${ref}}\` template brace was used inside a CEL expression — ` +
      `\`{…}\` parses as a CEL map literal and fails. Write the bare reference instead, e.g. \`${ref}\`.`,
  };
}

/**
 * The prescription for a **bounds** refusal — an expression that is perfectly
 * good CEL and merely too big for the platform's parse budget (#7073).
 *
 * Until #7073 every `celEngine.compile` refusal got the same dialect trailer
 * ("`predicate`s are bare CEL (e.g. `record.rating >= 4`)"), byte for byte,
 * including this class. That sentence is actively wrong here: the source is
 * already bare CEL, so an author who obeys the last sentence they were given —
 * an LLM author above all — rewrites the dialect, learns nothing, and comes
 * back with the same 80-clause conjunction. The front half of the message
 * (cel-js's own `Exceeded maxAstNodes (256)`) was right all along; only the
 * prescription lied.
 *
 * The class comes from `celEngine.compile`'s own `kind: 'bounds'`; WHICH bound
 * and its value come from {@link parseCelToAstWithReason}, the same
 * reason-carrying entrance `@objectstack/lint`'s RLS gate reads (#6778 /
 * PR #6831 — the consumer-side instance of this same defect family). Called
 * WITHOUT `admitOverLimit`, so it takes neither the unbounded parse nor the
 * overrun measurement: this path needs only the bound's NAME, and a refusal
 * must not pay to re-parse a source it has just judged too large.
 *
 * ### Why the remedies are generic
 *
 * `validateExpression` is ADR-0032's shared validator: one message serves all
 * ~10 expression slots (flow/automation conditions, `Field.formula`, validation
 * rules, `visibleWhen`, `sharingRules[].condition`, the `validate_expression`
 * tool …). Their COMBINATION semantics differ, so PR #6831's RLS-specific
 * sentence ("splitting the top-level `&&` widens the grant") is not portable —
 * it is true for a security predicate and false, or merely meaningless, for a
 * formula value. Shrinking and denormalising are safe everywhere; splitting is
 * offered only with the caveat that the site decides what splitting means.
 */
function boundsHint(source: string): { text: string; limit?: CelLimitKey; limitValue?: number } | null {
  const parsed = parseCelToAstWithReason(source);
  // `celEngine.compile` said `bounds`, and both verdicts are graded by the same
  // `classifyCelFault`, so this holds — but a narrowing that ever stopped
  // holding must degrade to the old trailer, never to a wrong bound name.
  if (parsed.ok || parsed.kind !== 'bounds') return null;
  const { limit, limitValue } = parsed.overrun;
  const known = limit && limitValue != null ? { limit, limitValue } : null;
  const bound = known
    ? `the \`${known.limit}\` budget (limit ${known.limitValue})`
    : "one of the platform's parse budgets";
  return {
    ...(known ?? {}),
    text:
      `this is valid CEL that exceeds ${bound} — a SIZE fault, not a dialect mistake, so ` +
      `re-spelling the expression will not fix it. Shrink it (fewer clauses, shallower nesting, ` +
      `fewer list elements), or precompute the heavy part into a stored field and reference that ` +
      `field instead. Splitting it into several expressions changes how they combine at this ` +
      `authoring site, so check that site's semantics before doing that.`,
  };
}

/**
 * The nearest advertised callable to `name`, or `undefined` when nothing is
 * close enough that a suggestion beats silence.
 *
 * Deliberately STRICTER than {@link nearestName}'s shared budget, and that
 * difference is the entire reason this function exists rather than a call to
 * the shared one. `nearest` spends `max(2, floor(name.length / 3))` edits —
 * right for a field name checked against the handful of fields on one object,
 * measurably wrong against this catalog: `nearestName('can', CEL_STDLIB_FUNCTIONS)`
 * answers `'min'`. Two edits on a three-character name, jumping from a
 * permission verb to a numeric function — a confident suggestion across an
 * unrelated namespace, which is worse than silence. An author who takes it (an
 * LLM author above all, following the last sentence it was handed) writes
 * `min(object, verb)` and is further from working than before it asked.
 *
 * The budget here is proportional rather than floored: at most one edit per
 * three characters of the LONGER name, so at least two thirds of a suggestion
 * must already be typed. That keeps the case that makes suggesting worthwhile
 * (`isBlnk` → `isBlank`, one edit in seven) and refuses the measured hazard
 * (`can` → `min`, two edits in three). Both are pinned in `validate.test.ts`;
 * a change to this budget that loses either is a regression, not a tuning.
 *
 * The distance metric stays the module's one {@link levenshtein} — only the
 * acceptance budget is class-specific, which is what the hazard is about.
 */
function nearestCallable(name: string): string | undefined {
  let best: string | undefined;
  let bestDistance = Infinity;
  for (const candidate of CEL_STDLIB_FUNCTIONS) {
    const distance = levenshtein(name, candidate);
    if (distance > Math.floor(Math.max(name.length, candidate.length) / 3)) continue;
    if (distance >= bestDistance) continue;
    bestDistance = distance;
    best = candidate;
  }
  return best;
}

/**
 * The prescription for the **unknown-name** arm of a `type` refusal — an
 * expression that is perfectly good CEL and merely calls something by a name
 * that resolves to nothing in this position.
 *
 * The second leg of the repair {@link boundsHint} made for the `bounds` class
 * (#7073). Until this hint, every unknown-function refusal ended with the same
 * dialect trailer ("`predicate`s are bare CEL (e.g. `record.rating >= 4`)"),
 * and that sentence is actively wrong here for exactly the reason it was wrong
 * for `bounds`: the source already IS bare CEL and parses fine. An author who
 * obeys the last sentence they were given rewrites the dialect, learns nothing,
 * and comes back with the same unresolvable name. The front half (cel-js's own
 * `found no matching overload for '…'`) was right all along and is kept
 * verbatim; only the prescription lied.
 *
 * ### Why the name must be checked against the advertised catalog first
 *
 * cel-js emits ONE message shape for two different faults: a name that resolves
 * to nothing (`upperr(record.name)`) and a real function handed arguments no
 * overload accepts (`upper(1, 2)` → `found no matching overload for
 * 'upper(int, int)'`). Telling the second author that `upper` "is not a
 * callable name" would be a fresh false statement in place of a merely useless
 * one, so an advertised name falls through to the existing trailer untouched.
 *
 * ### Why the wording is "not a callable name HERE"
 *
 * {@link CEL_STDLIB_FUNCTIONS} is a curated bare-callable subset, not an oracle
 * for existence — 33 further names cel-js registers are callable only on a
 * receiver (`record.name.split(',')` works; bare `split(…)` faults here and
 * lands in this arm). So the message may say the name cannot be called in this
 * position, and may point at what IS advertised, but must not claim the name
 * does not exist. For the same reason it names no size: what the catalog
 * contains is being adjudicated separately, and a message asserting a count
 * would be falsified by that ruling.
 */
function unknownFunctionHint(celMessage: string): { text: string; name: string; suggestion?: string } | null {
  const name = callNameFromNoOverload(celMessage);
  if (!name || CEL_STDLIB_FUNCTIONS.includes(name)) return null;
  const suggestion = nearestCallable(name);
  return {
    name,
    ...(suggestion ? { suggestion } : {}),
    text:
      `\`${name}\` is not a callable name here — a NAME fault, not a dialect mistake, so ` +
      `re-spelling the expression will not fix it.` +
      (suggestion ? ` Did you mean \`${suggestion}\`?` : '') +
      ` The callable names this platform advertises for authoring are the \`functions\` list ` +
      `\`introspectScope\` returns (\`CEL_STDLIB_FUNCTIONS\`) — pick one of those, or precompute ` +
      `the value in a stored field and reference that field instead.`,
  };
}

/**
 * A plain dotted identifier chain written immediately left of `.name(` in
 * `source`, or `undefined` when the receiver is anything else.
 *
 * cel-js's message names the receiver's TYPE (`dyn.upper()`), never the
 * author's expression, so the only place the real receiver exists is the source
 * — and only the plain-chain shape can be lifted out of it safely. Anything
 * else (`record.tags[0].upper()`, `(a + b).upper()`, `'lit'.upper()`) returns
 * `undefined` so the caller prints a shape instead of a spelling: a
 * prescription that cannot be DERIVED must not be invented, or the repair
 * repeats the defect it fixes one level up.
 *
 * `name` reaches here having matched `[A-Za-z_$][\w$]*` AND been found in
 * {@link CEL_STDLIB_FUNCTIONS}, so it carries no regex metacharacter.
 *
 * Deliberately whitespace-intolerant around the dots: `record . name . upper()`
 * is legal CEL that nobody writes, and admitting it costs a quantifier that
 * backtracks (the ReDoS concern the role scanners below document). It falls
 * through to the generic sentence, which is correct, just less specific.
 */
function receiverChainInSource(source: string, name: string): string | undefined {
  const call = new RegExp(`[.]${name}\\s*\\(`).exec(source);
  if (!call) return undefined;
  const before = source.slice(0, call.index);
  const chain = /[A-Za-z_$][\w$]*(?:[.][A-Za-z_$][\w$]*)*$/.exec(before);
  if (!chain) return undefined;
  // The chain must START the receiver. A character that continues an expression
  // leftwards means the real receiver is larger than what matched — e.g.
  // `record.tags[0].name.upper()`, where the chain is `name` and the receiver
  // is not.
  if (chain.index > 0 && /[\w$.)\]'"]/.test(before[chain.index - 1])) return undefined;
  return chain[0];
}

/**
 * The prescription for the **receiver-call** arm of a `type` refusal — a
 * bare-callable stdlib function written as a method, `record.name.upper()`
 * (#14203).
 *
 * The third leg of the repair {@link boundsHint} (#7073) and
 * {@link unknownFunctionHint} (#13821) made for their own classes, and the one
 * neither could cover: the name is right, so the unknown-name arm stays silent
 * by design (calling `upper` "not a callable name" would be a fresh false
 * statement), and the fault is not size, so the bounds arm never sees it. What
 * was left was the dialect trailer — "`predicate`s are bare CEL" — handed to an
 * author whose source already IS bare CEL and parses fine. Advice that cannot
 * succeed, for the third time in the same shape.
 *
 * It is a high-frequency AI-author mistake rather than an exotic one: method
 * call syntax is what almost every other language uses for string operations,
 * so a generator that knows `upper` exists reaches for `record.name.upper()`
 * before `upper(record.name)`. And the correct spelling is derivable from the
 * fault itself, which is what makes a prescription honest here.
 *
 * ### The two keys, and why one of them is not enough
 *
 * **Membership of {@link CEL_STDLIB_FUNCTIONS}**, never the call shape alone.
 * The 33 receiver-only names cel-js registers (`split`, `map`,
 * `getFullYear`) are correct ONLY after a dot — `record.name.split(',')`
 * type-checks and never reaches here at all, and telling anyone to write
 * `split(record.name, ',')` would break working authoring.
 *
 * **Plus the environment's own record of the receiver form.** Seven advertised
 * names hold definitions of BOTH kinds — `contains`, `endsWith`, `matches`,
 * `size`, `startsWith`, `string`, `trim` — so catalog membership by itself
 * would answer `record.name.contains()` (a real receiver call with the wrong
 * arity) with "write `contains(record.name)`", which faults just as hard. That
 * class keeps the existing trailer: its fault is the ARGUMENTS, and grading
 * those is the blind spot #13594 deliberately keeps blind.
 */
function receiverCallHint(celMessage: string, source: string): { text: string; name: string; receiver?: string } | null {
  const name = receiverCallNameFromNoOverload(celMessage);
  if (!name || !CEL_STDLIB_FUNCTIONS.includes(name)) return null;
  if (isReceiverRegistered(name)) return null;
  const receiver = receiverChainInSource(source, name);
  return {
    name,
    ...(receiver ? { receiver } : {}),
    text:
      `\`${name}\` is callable bare, not as a method — a CALL-SHAPE fault, not a dialect ` +
      `mistake, so re-spelling the expression will not fix it. ` +
      (receiver
        ? `Write \`${name}(${receiver})\` instead.`
        : `Write \`${name}(…)\` with the receiver as its first argument instead.`) +
      ` The callable names this platform advertises for authoring (the \`functions\` list ` +
      `\`introspectScope\` returns, \`CEL_STDLIB_FUNCTIONS\`) take their subject as an ` +
      `argument; only cel-js's own receiver methods (\`record.name.split(',')\`) are written ` +
      `after a dot.`,
  };
}

/** `record.?a`, `record.?a.b`, `record[?'a']`: a member chain with an optional step, so its value is an optional. */
function isOptionalReadChain(node: unknown): node is CelAstNode {
  for (let at = node; isAstNode(at) && Array.isArray(at.args); at = at.args[0]) {
    if (at.op === '.?' || at.op === '[?]') return true;
    if (at.op !== '.' && at.op !== '[]') return false;
  }
  return false;
}

function isAstNode(node: unknown): node is CelAstNode {
  return !!node && typeof node === 'object' && typeof (node as { op?: unknown }).op === 'string';
}

/** The spellings {@link optionalReadHint} names for one read, each taken word for word. */
interface OptionalReadSpellings {
  plain: string;
  /** Holds exactly where `plain` can be read and is not null; `null` for a read through an index. */
  guard: string | null;
  /** The converse of `guard`, for `== null`. */
  unset: string | null;
  /** The optional read `.orValue()` goes on: `written`, with its first step made optional. */
  optional: string;
}

/** Every optional read in `node` with each of its steps plain (`record.?a["b"]` → `record.a.b`), the rest as it is. */
function plainReads(node: unknown, inRead = false): unknown {
  if (Array.isArray(node)) return node.map((child) => plainReads(child));
  if (!isAstNode(node)) return node;
  const { op, args } = node as { op: string; args: unknown };
  if (!(inRead || isOptionalReadChain(node)) || !Array.isArray(args) || !['.', '.?', '[]', '[?]'].includes(op)) {
    return { ...(node as object), args: plainReads(args) };
  }
  const [receiver, member] = args as unknown[];
  const name = isAstNode(member) && member.op === 'value' ? (member as { args: unknown }).args : member;
  const dotted = typeof name === 'string' && /^[A-Za-z_]\w*$/.test(name);
  return { ...(node as object), op: dotted ? '.' : '[]', args: [plainReads(receiver, true), dotted ? name : member] };
}

/**
 * How an optional read is spelled so that it evaluates on every row: with the
 * parent key missing, null or `{}`, with the field missing, null or filled.
 *
 * `has()` comes first because some sites bind a row without the empty keys (an
 * action's `visible`), one per step from the root, since `has(record.a.b)`
 * itself faults where the key `a` is missing. A present field may still hold
 * null, so `!= null` closes it. `has()` takes no index, and no other test
 * answers for a missing list, so a read through an index has no guard here.
 *
 * `servedHop`: the read goes through a reference the site resolves
 * (`record.<reference>.<field>`). `has(record.<reference>)` would read that
 * reference as a value too, which such a site refuses, so the null test stands
 * alone there.
 *
 * `.orValue()` goes on a chain that is optional from its first step:
 * `record.a.?b` faults where the key `a` is missing.
 */
function spellingsOf(read: CelAstNode, servedHop: boolean): OptionalReadSpellings | null {
  const tests: string[] = [];
  let indexed = false;
  const visit = (node: unknown): void => {
    if (!isAstNode(node) || (node.op !== '.' && node.op !== '[]')) return;
    if (node.op === '[]') indexed = true;
    visit((node.args as unknown[])[0]);
    tests.push(`has(${printCelAst(node)})`);
  };
  const plainRead = plainReads(read);
  visit(plainRead);
  const fromFirstStep = (node: CelAstNode): CelAstNode => {
    const [receiver, member] = node.args as unknown[];
    if (isAstNode(receiver) && ['.', '.?', '[]', '[?]'].includes(receiver.op)) {
      return { ...node, args: [fromFirstStep(receiver), member] } as CelAstNode;
    }
    return { ...node, op: node.op === '.' ? '.?' : node.op === '[]' ? '[?]' : node.op } as CelAstNode;
  };
  const plain = printCelAst(plainRead);
  const optional = printCelAst(fromFirstStep(read));
  if (!plain || !optional) return null;
  const present = servedHop ? [] : tests;
  return {
    plain,
    guard: indexed ? null : [...present, `${plain} != null`].join(' && '),
    unset: indexed ? null : [...present.map((test) => `!${test}`), `${plain} == null`].join(' || '),
    optional,
  };
}

/** The functions that take null, by what they are for: an optional read handed to one is best given a null default. */
const TAKES_NULL: ReadonlySet<string> = new Set(['isBlank()', 'isEmpty()', 'coalesce()', 'joinNonEmpty()']);

/** An operator node's own symbol and operands, or a function's name and what it reads (#48015); `null` for any other node. */
function operatorOf(node: CelAstNode): { symbol: string; operands: readonly unknown[] } | null {
  const call = functionCallOf(node);
  if (call) return { symbol: `${call.name}()`, operands: [...call.args, ...readItemsOf(call.name, call.args)] };
  if (node.op === '!_' || node.op === '-_') return { symbol: node.op[0], operands: [node.args] };
  if (!Array.isArray(node.args)) return null;
  if (node.op === '?:') return { symbol: '?:', operands: [node.args[0]] };
  return /^(?:[<>]=?|[=!]=|[-+*/%]|&&|\|\||in)$/.test(node.op) ? { symbol: node.op, operands: node.args } : null;
}

/**
 * [#46194] The prescription for an operator applied to an optional read,
 * `record.?a > 1`: cel-js says only `no such overload: optional<dyn> > int`,
 * which names neither the field nor a way out. The operator is the one at the
 * range the engine blamed, so a fault elsewhere in the source keeps its own
 * trailer. Every spelling named passes this check and evaluates, taken word for
 * word, `…` being the author's expression with the plain read in it; so the
 * parentheses, and a ternary where the guarded expression may be no boolean (a
 * `value`, or the result of a `map()`). [#47965] The default is given by
 * `coalesce()`, for a missing key and a stored null alike. `.orValue()` alone
 * answers for the missing key only, so `record.?a.orValue(0) > 1` faults on a
 * stored null, and the null-guard check refuses it.
 *
 * At a site that compiles to a query filter neither `has()` nor `.orValue()`
 * lowers, so the plain read is the only way out, named where the condition
 * lowers with it. A read through a reference the site does not resolve has no
 * spelling that works, so the sentence says that instead.
 */
function optionalReadHint(
  tree: CelAstNode | null,
  pos: { start: number; end: number } | undefined,
  role: CelFieldRole,
  schema: ExprSchemaHint | undefined,
): { text: string; operator: string; reads: OptionalReadSpelling[] } | null {
  if (!tree || !pos) return null;
  const filterCompiled = schema?.filterCompiled === true;
  let hit: { symbol: string; operands: readonly unknown[]; reads: CelAstNode[]; isValue: boolean; node: CelAstNode } | null = null;
  const walk = (node: unknown, isValue: boolean): void => {
    if (hit || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach((child) => walk(child, isValue));
    if (!isAstNode(node)) return;
    const at = node as CelAstNode & { start?: number; end?: number };
    // The engine points a ternary's fault at its condition, every other operator's at the whole operation.
    const condition = node.op === '?:' && Array.isArray(node.args) ? (node.args[0] as { pos?: number }) : null;
    const blamed = condition ? condition.pos === pos.start : at.start === pos.start && at.end === pos.end;
    const operator = blamed ? operatorOf(node) : null;
    const reads = operator ? operator.operands.filter(isOptionalReadChain) : [];
    if (operator && reads.length > 0) hit = { ...operator, reads, isValue, node };
    else walk(node.args, isValue || (node.op === 'rcall' && Array.isArray(node.args) && node.args[0] === 'map'));
  };
  walk(tree, role === 'value');
  if (!hit) return null;
  const { symbol, operands, reads, isValue, node } = hit as {
    symbol: string; operands: readonly unknown[]; reads: CelAstNode[]; isValue: boolean; node: CelAstNode;
  };
  // A call that takes the plain reads no better is at fault for more than the optional: it keeps its own words.
  const call = functionCallOf(node);
  if (call && !compileCel(printCelAst(plainReads(node)) ?? '').result.ok) return null;
  const takesNull = TAKES_NULL.has(symbol) && !(symbol === 'joinNonEmpty()' && call?.args.some((arg) => reads.includes(arg as CelAstNode)));
  const nullTest = /^[=!]=$/.test(symbol) && operands.some((o) => isAstNode(o) && o.op === 'value' && (o as { args: unknown }).args === null);
  const seen = new Set<string>();
  const sentences: string[] = [];
  const spellings: OptionalReadSpelling[] = [];
  for (const read of reads) {
    const written = printCelAst(read);
    const hop = /^(record|previous)\.(\w+)[.[]/.exec(printCelAst(plainReads(read)) ?? '');
    const throughReference = hop !== null && REFERENCE_VALUE_TYPES.has(schema?.fieldTypes?.[hop[2]!] ?? '');
    const served = throughReference && hop[1] === 'record' && schema?.traversalHydration === true;
    const spelled = spellingsOf(read, served);
    if (!written || !spelled) return null;
    if (seen.has(written)) continue;
    seen.add(written);
    const { plain, guard, unset, optional } = spelled;
    const lead = `\`${written}\` is an optional read, and \`${symbol}\` cannot be applied to one. `;
    if (throughReference && !served) {
      const reference = `${hop[1]}.${hop[2]}`;
      sentences.push(
        `${lead}No other spelling reads it here either: \`${reference}\` is a reference, and this site does ` +
          `not resolve it to the related record. Compare \`${reference}\` itself with an id.`,
      );
      spellings.push({ reference: written, unresolvedReference: reference });
      break;
    }
    const withDefault = `coalesce(${optional}.orValue(null), <default>)`;
    const defaulted = `\`${withDefault}\``;
    if (filterCompiled) {
      const rewritten = printCelAst(plainReads(tree));
      const lowers = compileCelToFilter(nullTest ? rewritten ?? '' : `${plain} != null && (${rewritten})`, {
        variables: {}, fields: filterFieldsOf(schema?.fieldTypes),
      }).ok;
      const test = `${plain} ${symbol} null`;
      const guarded = `${plain} != null && (…)`;
      const comparison = 'record.<field> == <value>';
      spellings.push({ reference: written, ...(!lowers ? { filterComparison: comparison } : nullTest ? { nullTest: test } : { plain, guarded }) });
      sentences.push(lead + (!lowers
        ? 'The condition compiles to a query filter, and it does not compile with the plain read either: compare a ' +
          `field of the record itself with a value, \`${comparison}\`.`
        : nullTest
          ? `Test the plain read, \`${test}\`.`
          : `Write the plain read \`${plain}\` behind its guard: \`${guarded}\`, with the condition in the parentheses.`));
      if (!lowers) break;
    } else if (takesNull) {
      const nullDefault = `${optional}.orValue(null)`;
      spellings.push({ reference: written, nullTest: nullDefault });
      sentences.push(sentences.length > 0
        ? `The same holds for \`${written}\`: \`${nullDefault}\`.`
        : `${lead}Give it a null default, \`${nullDefault}\`: \`${symbol}\` takes null itself.`);
    } else if (nullTest) {
      const test = guard && unset ? `(${symbol === '==' ? unset : guard})` : `${optional}.orValue(null) ${symbol} null`;
      spellings.push({ reference: written, nullTest: test });
      sentences.push(lead + (guard && unset ? `Test the plain read, \`${test}\`.` : `Test it with a null default, \`${test}\`.`));
    } else {
      const behindGuard = guard && `${guard} ${isValue ? '? (…) : <default>' : '&& (…)'}`;
      const guarded = behindGuard && `\`${behindGuard}\``;
      spellings.push({ reference: written, ...(behindGuard ? { plain, guarded: behindGuard } : {}), defaulted: withDefault });
      sentences.push(sentences.length > 0
        ? `The same holds for \`${written}\`: ${guarded ? `${guarded}, or ` : ''}${defaulted}.`
        : lead +
          (guarded
            ? `Write the plain read \`${plain}\` behind its guard: ${guarded}, with the ${isValue ? 'expression' : 'condition'} ` +
              'in the parentheses. Or give '
            : 'Give ') +
          `the optional read a default, ${defaulted}: the default stands in where the value is missing or null.`);
    }
  }
  return { text: sentences.join(' '), operator: symbol, reads: spellings };
}

/**
 * [#28659] Every `label(record.<field>)` call in `source` whose field is
 * declared but declares no options — one `label-field-no-options` refusal per
 * such field, worded as the evaluator's fault on the same call
 * (`optionlessLabelSentence`), so the door says at author time what the log
 * line would say on every row.
 *
 * The field a call names is read through `optionLabelFieldOf`, the reader the
 * `label` macro itself uses, so a call shape the macro refuses at the type
 * check (a computed argument, `record.?kind`) names no field here and is left
 * to that refusal. Runs only when the caller supplied
 * {@link ExprSchemaHint.optionFields} and {@link ExprSchemaHint.fields}; a
 * field outside `fields` is `checkFieldExistence`'s to refuse.
 */
function checkOptionLabelTargets(
  ast: () => CelAstNode | null,
  source: string,
  schema: ExprSchemaHint | undefined,
  errors: ExprValidationError[],
): void {
  if (!schema?.optionFields || !schema.fields || schema.fields.length === 0) return;
  // A source that never spells the call cannot hold one (CEL has no comments),
  // so the common formula pays one scan and no tree walk.
  if (!/\blabel\s*\(/.test(source)) return;
  const tree = ast();
  if (tree == null) return;
  const declared = new Set(schema.fields);
  const withOptions = new Set(schema.optionFields);
  const seen = new Set<string>();
  const visited = new Set<object>();
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object' || visited.has(node)) return;
    visited.add(node);
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
      return;
    }
    const { op, args } = node as { op?: unknown; args?: unknown };
    if (op === 'call' && Array.isArray(args) && args[0] === 'label' && Array.isArray(args[1]) && args[1].length === 1) {
      const field = optionLabelFieldOf(args[1][0] as { op: string; args: unknown } | undefined);
      if (field !== undefined && declared.has(field) && !withOptions.has(field) && !seen.has(field)) {
        seen.add(field);
        errors.push(refusal('label-field-no-options', { field }, source, optionlessLabelSentence(field)));
      }
    }
    for (const value of Object.values(node as Record<string, unknown>)) walk(value);
  };
  walk(tree);
}

/**
 * Every member `source` reads on `record` / `previous`, judged against
 * `schema.fields` — one `unknown-field` refusal per undeclared name.
 *
 * The members come from `readRootMembers`, the AST member reader the
 * relationship-traversal analysis is built on, so every spelling that names a
 * member is judged once and the same way: `record.f`, `record.?f`,
 * `record['f']`, `record[?'f']`, and any of them inside `has(…)`. A reader that
 * saw only the dot spelling let a typo written any other way reach the
 * evaluator with no authoring verdict, to fault there on every row instead.
 * A computed key (`record[someVar]`) names no member before evaluation, so it
 * gets no verdict here.
 *
 * `ast` is null only for a source the canonical front end will not parse; the
 * caller reaches this after `celEngine.compile` accepted the source, which owns
 * that verdict, so there is nothing to judge.
 */
function checkFieldExistence(
  ast: () => CelAstNode | null,
  source: string,
  schema: ExprSchemaHint | undefined,
  errors: ExprValidationError[],
): void {
  if (!schema?.fields || schema.fields.length === 0) return;
  const tree = ast();
  if (tree == null) return;
  const known = new Set(schema.fields);
  const seen = new Set<string>();
  const blocks = schema.attachedOnRead;
  const seenLeaves = new Set<string>();
  for (const read of readRootMembers(tree, FIELD_EXISTENCE_ROOTS)) {
    const field = read.field;
    if (known.has(field)) {
      // [#22211 ruling A] A head that names a declared read attachment has a
      // closed second segment: judge it against the block's declared leaves.
      // Own-key test, so an inherited name (`constructor`) is never a block.
      if (blocks && Object.prototype.hasOwnProperty.call(blocks, field)) {
        checkAttachedLeaf(source, schema.objectName, field, blocks[field], read, seenLeaves, errors);
      }
      continue;
    }
    if (seen.has(field)) continue;
    seen.add(field);
    const suggestion = nearest(field, schema.fields);
    errors.push(refusal(
      'unknown-field',
      {
        field,
        ...(schema.objectName ? { objectName: schema.objectName } : {}),
        ...(suggestion ? { suggestion } : {}),
      },
      source,
      `unknown field \`${field}\`${schema.objectName ? ` on \`${schema.objectName}\`` : ''}` +
        (suggestion ? ` — did you mean \`${suggestion}\`?` : ''),
    ));
  }
}

/**
 * [#22211 ruling A] The second segment of `record.<block>.<leaf>` when
 * `<block>` is a declared read attachment (`ExprSchemaHint.attachedOnRead`).
 *
 * The same `unknown-field` refusal as a first segment, with `field` naming the
 * dotted path as written, so a consumer rendering only the first-segment params
 * still says something true. The one addition is an optional clause naming the
 * leaves the block declares — the remedy — carried as `block` + `leaves`,
 * present together exactly when the message carries that clause.
 *
 * The leaf is judged in every spelling that names a member, exactly like the
 * block itself: `record.viewer.can_act`, `record.viewer.?can_act`,
 * `record.viewer['can_act']`, `record['viewer'][?'can_act']`, inside `has(…)`
 * or not. Unjudged, deliberately (each a missed catch, never a false refusal):
 * a computed key (`record.viewer[k]`), a method call on the block, which reads
 * the block's value rather than a member of it, and any segment past the
 * second — a leaf is a scalar, so a third segment is not this declaration's
 * question.
 */
function checkAttachedLeaf(
  source: string,
  objectName: string | undefined,
  block: string,
  leaves: unknown,
  read: RootMemberRead,
  seenLeaves: Set<string>,
  errors: ExprValidationError[],
): void {
  if (!Array.isArray(leaves)) return;
  const leaf = read.leaf;
  if (leaf === undefined) return;
  if (leaves.includes(leaf)) return;
  const field = `${block}.${leaf}`;
  if (seenLeaves.has(field)) return;
  seenLeaves.add(field);
  const declared = leaves.filter((l): l is string => typeof l === 'string');
  const nearLeaf = nearest(leaf, declared);
  const suggestion = nearLeaf ? `${block}.${nearLeaf}` : undefined;
  errors.push(refusal(
    'unknown-field',
    {
      field,
      ...(objectName ? { objectName } : {}),
      ...(suggestion ? { suggestion } : {}),
      ...(declared.length > 0 ? { block, leaves: declared } : {}),
    },
    source,
    `unknown field \`${field}\`${objectName ? ` on \`${objectName}\`` : ''}` +
      (declared.length > 0
        ? ` (the read attachment \`${block}\` declares ${declared.map((l) => `\`${l}\``).join(', ')})`
        : '') +
      (suggestion ? ` — did you mean \`${suggestion}\`?` : ''),
  ));
}

/**
 * The fields the hint names as list-valued — {@link ExprSchemaHint.multiValueFields},
 * plus every {@link ExprSchemaHint.fieldTypes} entry whose type is an
 * inherently-multi option type (`MULTI_OPTION_TYPES`, the half of
 * `isMultiValueField` a type alone answers). Empty when the hint names none.
 */
function listSubjectsOf(schema: ExprSchemaHint | undefined): ReadonlySet<string> {
  const out = new Set<string>(schema?.multiValueFields ?? []);
  for (const [name, type] of Object.entries(schema?.fieldTypes ?? {})) {
    if (MULTI_OPTION_TYPES.has(type)) out.add(name);
  }
  return out;
}

/**
 * A scalar literal operand — a string, number or boolean CEL literal, never
 * `null` and never a list or map — printed as CEL, or `undefined` for any
 * other operand. Only a literal is judged: its value is known before
 * evaluation, so a list compared with it is provably the same answer on every
 * row. Another field, a variable or a call may hold a list there, so it gets
 * no verdict (a missed catch, never a false refusal).
 */
function scalarLiteralOf(node: unknown): string | undefined {
  if (!node || typeof node !== 'object') return undefined;
  const { op, args } = node as { op?: unknown; args?: unknown };
  if (op !== 'value') return undefined;
  if (typeof args !== 'string' && typeof args !== 'number' && typeof args !== 'bigint' && typeof args !== 'boolean') {
    return undefined;
  }
  return printCelAst(node) ?? undefined;
}

/**
 * [#36167] `==` / `!=` between a LIST SUBJECT ({@link listSubjectsOf}) read
 * on `record` / `previous` and a non-null scalar literal — one `list-equality`
 * refusal per comparison, either operand order.
 *
 * CEL's `==` compares the whole list with the scalar: `['frontend', 'qa'] ==
 * 'frontend'` is `false`, and so is `null == 'frontend'`, so the expression
 * answers `false` (for `!=`, `true`) on every row whatever the list holds — a
 * condition that never fires, or always does, with no fault and no log line.
 * The prescription is membership, null-guarded because `'a' in null` faults,
 * and spelled for the site by {@link listMembershipSource} — the one spelling
 * the Studio condition builder writes too: `has()`-guarded for a
 * `<root>.<field>` read, `!= null`-guarded for a bare name at a flattened
 * site, `.contains(…)` where the source compiles to a query filter.
 *
 * Accepted, deliberately: `S == null` / `S != null` (either side), which test
 * whether the list is set; a list compared with a list literal or with
 * another list subject, which is a real whole-list comparison; and an operand
 * that is not a literal ({@link scalarLiteralOf}).
 *
 * At a `'flattened'` site nothing is judged unless the caller declares the run
 * proven to bind a row of the typed object ({@link ExprSchemaHint.faultOutcome}
 * `'run-fails'`); elsewhere the names hold what the entrance handed the run.
 * The prescription is spelled for the site ({@link listMembershipSource}).
 *
 * The subject is read through `rootMemberOf`, the field-existence pass's own
 * member reader, so `record.f` and `record['f']` (and `previous.…`) are
 * judged alike, and the refusal renders the read as `<root>.<field>`. The
 * optional spellings `record.?f` / `record[?'f']` never reach this pass
 * against a scalar: CEL types them as an optional, and the comparison is
 * refused as `invalid-cel` first. At a `'flattened'` (flow) site a bare `f`
 * is the trigger record's field too, as the type pass reads it, and is
 * rendered bare — except a name a flow variable holds
 * ({@link ExprSchemaHint.flowVariables}), any bare name in a flow whose nodes
 * can bind names no reader sees ({@link ExprSchemaHint.bareNamesUnproven}),
 * and, at any site, a name a comprehension macro binds (`list.exists(f, …)`,
 * {@link COMPREHENSION_MACRO_NAMES}) inside that macro's body, where it holds
 * an item of the list and not the field (nor is `record.f` the field where a
 * macro binds `record`).
 */
function checkListEquality(
  ast: () => CelAstNode | null,
  source: string,
  schema: ExprSchemaHint | undefined,
  errors: ExprValidationError[],
): void {
  const subjects = listSubjectsOf(schema);
  if (subjects.size === 0) return;
  // A flattened (flow) site binds a row of the typed object only where the
  // caller declares the run's outcome proven (`faultOutcome: 'run-fails'`: a
  // record-triggered flow, or a time-relative sweep of the typed object).
  // Anywhere else `record` and the bare names hold what the entrance handed
  // the run — an API body, a parent's record, nothing — so a read is not
  // proven to be the list field, and gets no verdict.
  if (schema?.scope === 'flattened' && schema.faultOutcome !== 'run-fails') return;
  // CEL has no comments: a source that spells neither operator holds no comparison.
  if (!source.includes('==') && !source.includes('!=')) return;
  const tree = ast();
  if (tree == null) return;
  // At a flattened (flow) site a bare name is the trigger record's field, as
  // the type pass reads it — unless a flow variable holds the name
  // (`flowVariables`), or a node can bind names no reader sees
  // (`bareNamesUnproven`): then it is not proven to hold the list, and gets
  // no verdict.
  const bareSubjects = schema?.scope === 'flattened' && !schema.bareNamesUnproven
    ? new Set([...subjects].filter((name) => !(schema.flowVariables ?? []).includes(name)))
    : undefined;
  // `bound`: the names the enclosing comprehension macros bind here.
  const subjectOf = (node: unknown, bound: ReadonlySet<string>): ListSubjectRead | undefined => {
    const read = rootMemberOf(node, FIELD_EXISTENCE_ROOTS);
    if (read) {
      return subjects.has(read.field) && !bound.has(read.root)
        ? { reference: `${read.root}.${read.field}`, bare: false }
        : undefined;
    }
    const { op, args } = (node ?? {}) as { op?: unknown; args?: unknown };
    return op === 'id' && typeof args === 'string' && bareSubjects?.has(args) && !bound.has(args)
      ? { reference: args, bare: true }
      : undefined;
  };
  const filterCompiled = schema?.filterCompiled === true;
  forEachListEquality(tree, subjectOf, (read, op, operand) => {
    errors.push(listEqualityRefusal(source, read, op, operand, filterCompiled));
  });
}

/**
 * [#36237] {@link checkListEquality} one relationship hop away: `==` / `!=`
 * between a read of a list-valued field ON A HOP TARGET
 * (`record.account.labels`) and a non-null scalar literal, refused under the
 * same `list-equality` code, in the root case's words and with its
 * `has()`-guarded `in` prescription (`record.account.labels` is a
 * `<root>.<field>` read of the related record the hop hydrates).
 *
 * {@link ExprSchemaHint} describes the root object's fields and no hop
 * target's, so this is a function of its own for the caller that resolves hop
 * targets — `@objectstack/lint`, at the two sites that serve a hop (a
 * validation rule's hydrated predicate, a formula's `expression`).
 * `listLeaves` maps each single-valued reference field of the root object to
 * the list-valued fields its target declares; a read it does not name gets no
 * verdict. Only `record` hops are judged ({@link DEFAULT_TRAVERSAL_ROOT}, the
 * root a hop is served from), and a source that does not compile gets none —
 * that is `validateExpression`'s `invalid-cel` verdict.
 */
export function findHopListEquality(
  source: string,
  listLeaves: ReadonlyMap<string, ReadonlySet<string>>,
): ExprValidationError[] {
  const errors: ExprValidationError[] = [];
  if (listLeaves.size === 0 || (!source.includes('==') && !source.includes('!='))) return errors;
  if (!compileCel(source).result.ok) return errors;
  const tree = parseCelToAst(source);
  if (tree == null) return errors;
  const subjectOf = (node: unknown, bound: ReadonlySet<string>): ListSubjectRead | undefined => {
    const read = hopMemberOf(node, [DEFAULT_TRAVERSAL_ROOT]);
    return read && !bound.has(read.root) && listLeaves.get(read.field)?.has(read.leaf)
      ? { reference: `${read.root}.${read.field}.${read.leaf}`, bare: false }
      : undefined;
  };
  forEachListEquality(tree, subjectOf, (read, op, operand) => {
    errors.push(listEqualityRefusal(source, read, op, operand, false));
  });
  return errors;
}

/**
 * Every `==` / `!=` in `tree` with a list subject (`subjectOf`) on one side
 * and a scalar literal ({@link scalarLiteralOf}) on the other, either order,
 * handed to `onHit` once per comparison. `subjectOf` is asked with the names
 * the enclosing comprehension macros bind ({@link COMPREHENSION_MACRO_NAMES}):
 * the receiver is read outside the binding, the body inside it.
 */
function forEachListEquality(
  tree: unknown,
  subjectOf: (node: unknown, bound: ReadonlySet<string>) => ListSubjectRead | undefined,
  onHit: (read: ListSubjectRead, op: '==' | '!=', operand: string) => void,
): void {
  const walk = (node: unknown, bound: ReadonlySet<string>): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) walk(child, bound);
      return;
    }
    const { op, args } = node as { op?: unknown; args?: unknown };
    // A comprehension macro (`list.exists(x, …)`): `rcall` [name, receiver,
    // [variable, …body]]. The receiver is read outside the binding, the body
    // inside it — the same reading the engine's date-text pass takes.
    if (
      op === 'rcall' && Array.isArray(args) && args.length === 3 && Array.isArray(args[2])
      && COMPREHENSION_MACRO_NAMES.has(String(args[0]))
    ) {
      const [variable, ...body] = args[2] as unknown[];
      const { op: vop, args: name } = (variable ?? {}) as { op?: unknown; args?: unknown };
      walk(args[1], bound);
      walk(body, vop === 'id' && typeof name === 'string' ? new Set([...bound, name]) : bound);
      return;
    }
    if ((op === '==' || op === '!=') && Array.isArray(args) && args.length === 2) {
      for (const side of [0, 1] as const) {
        const read = subjectOf(args[side], bound);
        const operand = read ? scalarLiteralOf(args[1 - side]) : undefined;
        if (!read || operand === undefined) continue;
        onHit(read, op, operand);
        break;
      }
    }
    for (const value of Object.values(node as Record<string, unknown>)) walk(value, bound);
  };
  walk(tree, new Set());
}

/**
 * A read {@link checkListEquality} judges, and the site a membership test is
 * spelled for: `<root>.<field>`, or a bare field name at a flattened site.
 */
export interface ListSubjectRead {
  readonly reference: string;
  readonly bare: boolean;
}

/**
 * Membership of `member` (a CEL literal) in the list `read.reference` —
 * `contains` ⇒ the member is in the list, else its complement — in the
 * spelling that works where the source is read. Two or three clauses, NOT
 * parenthesised: a caller that joins it with other terms parenthesises it.
 * This is the one prescription: the `list-equality` refusal's rewrite is this
 * text parenthesised, and the Studio condition builder writes this text, so
 * the two cannot prescribe different spellings for one site.
 *
 * - a `<root>.<field>` read evaluated as CEL: `has()`-guarded, because an
 *   action's `visible` / `disabled` / `pressed` binds a sparse row (a key
 *   absent from it faults on `record.f != null`) and `previous` is `null` on
 *   a create; `has()` answers `false` there instead of faulting;
 * - a bare name at a flattened (flow) site: the run binds every declared
 *   field, `null` when empty, so the `!= null` guard is enough (`has()` takes
 *   no bare name);
 * - a site whose source compiles to a query filter (`filterCompiled`, a
 *   sharing rule's `condition`): `in` lowers only with a field on its LEFT,
 *   so membership is `.contains(…)`, which lowers to `$contains`, membership
 *   on a list column; its comparand is text, so a number or boolean literal
 *   is passed as its text (`$contains` names a stored `3` by `"3"`).
 */
export function listMembershipSource(
  read: ListSubjectRead,
  member: string,
  contains: boolean,
  filterCompiled = false,
): string {
  const r = read.reference;
  if (filterCompiled && !read.bare) {
    const text = member.startsWith('"') || member.startsWith("'") ? member : JSON.stringify(member);
    return contains ? `${r} != null && ${r}.contains(${text})` : `${r} == null || !${r}.contains(${text})`;
  }
  if (read.bare) {
    return contains ? `${r} != null && ${member} in ${r}` : `${r} == null || !(${member} in ${r})`;
  }
  return contains
    ? `has(${r}) && ${r} != null && ${member} in ${r}`
    : `!has(${r}) || ${r} == null || !(${member} in ${r})`;
}

/**
 * The membership test that replaces `<reference> <operator> <operand>`:
 * {@link listMembershipSource}, parenthesised whole so it can stand where the
 * comparison stood (`A && (…)`).
 */
function listMembershipRewrite(
  read: ListSubjectRead,
  operator: '==' | '!=',
  operand: string,
  filterCompiled: boolean,
): string {
  return `(${listMembershipSource(read, operand, operator === '==', filterCompiled)})`;
}

/** The `list-equality` refusal for `<reference> <operator> <operand>`. */
function listEqualityRefusal(
  source: string,
  read: ListSubjectRead,
  operator: '==' | '!=',
  operand: string,
  filterCompiled: boolean,
): ExprValidationError {
  const { reference } = read;
  const answer = operator === '==' ? 'false' : 'true';
  const rewrite = listMembershipRewrite(read, operator, operand, filterCompiled);
  const head = `list compared with a scalar — \`${reference}\` holds a list (a multi-value field), and \`${operator}\` ` +
    `compares the whole list with \`${operand}\``;
  const message = filterCompiled && !read.bare
    ? `${head}: as CEL it answers \`${answer}\` on every row, and this condition compiles to a query filter, ` +
      `where \`${operator}\` against a list column is refused, so it never tests membership. Test membership with ` +
      `\`contains\`, which compiles to a membership filter: write \`${rewrite}\`. To test whether the list is set, ` +
      `compare it with \`null\`.`
    : `${head}, so the expression answers \`${answer}\` on every row whatever the list holds: the condition never ` +
      `changes. Test membership with \`in\`: write \`${rewrite}\`. To test whether the list is set, compare it with ` +
      `\`null\`.`;
  return refusal('list-equality', { reference, operator, operand, answer, rewrite }, source, message);
}

/**
 * Is `name` written as a NAMESPACE in `source` — `name.x`, `name?.x`,
 * `name['x']`, `name.fn(…)` — rather than as a bare value (`name == 'x'`)?
 *
 * The distinction is what lets a refusal speak about roots at all: an author
 * who wrote `pge.selectedProjectId` is treating `pge` as a namespace, and a
 * bare value reference (`stat == 'done'`) is not that, whatever it is named.
 */
function isNamespaceUse(name: string, source: string): boolean {
  // `name` reaches here from cel-js's `Unknown variable: X` capture, so it is
  // `[A-Za-z_$][\w$]*` — `$` is the only regex metacharacter it can carry.
  const escaped = name.replace(/\$/g, '\\$');
  return new RegExp(`(?<![\\w$.])${escaped}\\s*(?:\\?\\.|\\.|\\[)`).test(source);
}

/**
 * A ROOT-oriented refusal for a namespace reference that is one typo away from
 * a root this surface declared (`pge.selectedProjectId` where the surface binds
 * `page`) — or `null`, which leaves the generic bare-reference message and its
 * `record.<name>` prescription exactly as they were.
 *
 * Three guards keep this from ever prescribing the wrong fix, and each one is
 * load-bearing:
 *
 *  - **No declared roots ⇒ null.** Every call site that does not pass
 *    `schema.roots` — which is all of them until one opts in — gets the message
 *    it got before, byte for byte. The message change rides entirely inside the
 *    new opt-in.
 *  - **A known field ⇒ null.** `record.<name>` is the right fix for a bare
 *    field, JSON member access included (`address.city` → `record.address.city`),
 *    and a field named in `schema.fields` is exactly that case.
 *  - **Not a near-miss of a declared root ⇒ null.** Without a field catalog a
 *    namespace reference is genuinely ambiguous — a record field written bare,
 *    or a root that does not exist — and prescribing either one would be a
 *    guess. A name within the shared edit-distance threshold of a root the
 *    surface *does* mount is the one shape that is not ambiguous, so it is the
 *    only one that gets a second prescription. ⛔ Never widen this to emit both
 *    prescriptions at once: two findings pointing opposite ways is the shape
 *    the author cannot act on.
 */
function mistypedRootRefusal(
  bare: string,
  source: string,
  surfaceRoots: readonly string[],
  fields: readonly string[] | undefined,
): ExprValidationError | null {
  if (surfaceRoots.length === 0) return null;
  if (fields?.includes(bare)) return null;
  if (!isNamespaceUse(bare, source)) return null;
  const suggestion = nearest(bare, surfaceRoots);
  if (!suggestion) return null;
  return refusal(
    'unbound-root',
    { name: bare, roots: [...surfaceRoots], suggestion },
    source,
    `unbound root \`${bare}\` — beyond the record this authoring surface binds ` +
      `\`${surfaceRoots.join('`, `')}\`, and \`${bare}\` is none of them: \`${bare}.…\` ` +
      `is an unknown variable, so the expression faults with \`Unknown variable: ${bare}\` ` +
      `instead of reading it. Did you mean \`${suggestion}\`?`,
  );
}

/** Cheap edit-distance suggestion for typo'd field names. */
/**
 * The closest candidate to `name`, or `undefined` when nothing is close enough
 * to be worth suggesting.
 *
 * The public face of the same edit-distance heuristic this module already uses
 * for unknown field refs and unknown roles, exported so other "did you mean?"
 * diagnostics reuse one threshold instead of each inventing their own — an
 * author (increasingly an agent) should not get a suggestion here and silence
 * there for the same class of typo.
 */
export function nearestName(name: string, candidates: readonly string[]): string | undefined {
  return nearest(name, candidates);
}

function nearest(name: string, candidates: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestD = Infinity;
  for (const c of candidates) {
    const d = levenshtein(name, c);
    if (d < bestD) { bestD = d; best = c; }
  }
  return bestD <= Math.max(2, Math.floor(name.length / 3)) ? best : undefined;
}

function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => i);
  for (let j = 1; j <= n; j++) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= m; i++) {
      const tmp = dp[i];
      dp[i] = Math.min(dp[i] + 1, dp[i - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[m];
}

// ADR-0068 D4 — position-membership predicate heads: a position NAME literal
// used in a membership test against a user subject's `.positions`
// (ADR-0090 D3 rename). Matched names are validated against the closed catalog.
const ROLE_IN_RE = /(['"])([a-z0-9_]+)\1\s+in\s+(?:current_user|user|ctx\.user)\.positions\b/g;
const ROLE_CONTAINS_RE = /(?:current_user|user|ctx\.user)\.positions\s*\.\s*contains\(\s*(['"])([a-z0-9_]+)\1\s*\)/g;
// Bounded quantifiers ({0,N}, not * / *?) keep this linear: a CEL `exists`
// body is tiny in practice, and unbounded greedy/lazy scanners here backtrack
// polynomially (O(n^2)) on adversarial input like repeated `user.positions.exists(`
// (ADR-0068 D4 ReDoS hardening). The pre-`==` class excludes `=` so the bounded
// run stops cleanly before the operator without a lazy quantifier.
const ROLE_EXISTS_RE = /(?:current_user|user|ctx\.user)\.positions\s*\.\s*exists\s*\([^,)]{0,64},[^)=]{0,128}==\s*(['"])([a-z0-9_]+)\1/g;
const ROLE_EQ_RE = /(?:current_user|user|ctx\.user)\.position\s*==\s*(['"])([a-z0-9_]+)\1/g;

/**
 * Flag role-membership predicates referencing a role outside the closed catalog
 * (ADR-0068 D4 — anti-hallucination). No-op when no `roleCatalog` is supplied.
 */
function checkRoleCatalog(
  source: string,
  schema: ExprSchemaHint | undefined,
  errors: ExprValidationError[],
): void {
  const catalog = schema?.roleCatalog;
  if (!catalog || catalog.length === 0) return;
  const known = new Set(catalog);
  const seen = new Set<string>();
  for (const re of [ROLE_IN_RE, ROLE_CONTAINS_RE, ROLE_EXISTS_RE, ROLE_EQ_RE]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(source)) !== null) {
      const name = m[2];
      if (known.has(name) || seen.has(name)) continue;
      seen.add(name);
      const suggestion = nearest(name, catalog);
      errors.push(refusal(
        'unknown-role',
        { name, ...(suggestion ? { suggestion } : {}), catalog: [...catalog] },
        source,
        `unknown role \`${name}\` — not a defined role` +
          (suggestion ? `; did you mean \`${suggestion}\`?` : '.') +
          ` Valid roles: ${catalog.join(', ')}.`,
      ));
    }
  }
}

/**
 * Validate one expression for a given field role. Never throws — returns a
 * structured result. Call sites decide whether to throw (build/registration)
 * or report (agent tool).
 *
 * "Never throws" is the contract, and it now holds for the one input that used
 * to break it: an envelope whose `source` is not a string is refused through
 * `errors[]` like any other malformed expression, so the caller's located
 * reporting survives to the author. See {@link toSource}.
 */
export function validateExpression(
  role: FieldRole,
  input: ExprInput,
  schema?: ExprSchemaHint,
): ExprValidationResult {
  const { dialect, source, nonStringSource } = toSource(input);
  const errors: ExprValidationError[] = [];
  const warnings: ExprValidationError[] = [];
  if (nonStringSource !== undefined) {
    // Attributed to the empty string, deliberately: the value that would be the
    // location IS the value being refused, so echoing it would put a non-string
    // into a `source: string` slot every caller renders.
    errors.push(refusal(
      'envelope-source-not-text',
      { role, found: nonStringSource },
      '',
      `invalid ${role} envelope: ${NON_STRING_SOURCE_REFUSAL} — found ${describeNonStringSource(nonStringSource)}. ` +
        `Write the expression as bare text (e.g. ${role === 'template' ? '`Hi {{ record.name }}`' : '`record.rating >= 4`'}), ` +
        `or as an envelope whose \`source\` is that text ` +
        `(e.g. \`{ dialect: '${expectedDialect(role)}', source: '…' }\`).`,
    ));
    return { ok: false, errors, warnings };
  }
  if (!source.trim()) return { ok: true, errors, warnings };

  if (role === 'template') {
    // Templates must be the `template` dialect (or untyped string). Reject a
    // CEL envelope mistakenly placed in a text field.
    if (dialect && dialect !== 'template') {
      errors.push(refusal(
        'template-dialect-mismatch',
        { dialect },
        source,
        `expected a text template but got a \`${dialect}\` expression.`,
      ));
      return { ok: false, errors, warnings };
    }
    const compiled = templateEngine.compile(source);
    if (!compiled.ok) {
      errors.push(refusal(
        'invalid-template',
        { detail: compiled.error.message },
        source,
        `invalid template: ${compiled.error.message} (holes use \`{{ path }}\`).`,
      ));
    }
    // A single `{x}` in a template is the legacy/deprecated form (ADR-0032 §3).
    const hint = SINGLE_BRACE_RE.test(source) ? bracesHintForTemplate(source) : null;
    if (hint) errors.push(refusal('template-single-brace', { ref: hint.ref }, source, hint.text));
    return { ok: errors.length === 0, errors, warnings };
  }

  // predicate | value → CEL
  if (dialect && dialect !== 'cel') {
    errors.push(refusal(
      'cel-dialect-mismatch',
      { dialect },
      source,
      `expected a CEL expression but got a \`${dialect}\` dialect.`,
    ));
    return { ok: false, errors, warnings };
  }
  // `compileCel` is `celEngine.compile` with the fault's cel-js code kept
  // beside the verdict (#27904), for the `invalid-cel` params below.
  const { result: compiled, celCode } = compileCel(source);
  // One parse through the canonical front end, shared by the two passes that
  // read members — field existence and the relationship-traversal arm — and
  // taken only when one of them runs.
  let parsedAst: CelAstNode | null | undefined;
  const ast = (): CelAstNode | null => (parsedAst === undefined ? (parsedAst = parseCelToAst(source)) : parsedAst);
  if (!compiled.ok) {
    // #7073 — a bounds refusal gets the SIZE prescription, never the dialect
    // trailer: the source is already bare CEL, so "write bare CEL" is advice
    // that cannot succeed. #13821 routes the `type` class the same way for the
    // same reason, one class per arm. Both are checked before the braces hint
    // because the class is certain (it comes from the engine's own verdict)
    // while the braces hint is a heuristic.
    //
    // The `type` class carries TWO prescriptions, and they are disjoint by
    // construction rather than by ordering: #14203's receiver-call arm fires
    // only when the name IS advertised, #13821's unknown-name arm only when it
    // is not. Neither speaks for a fault it cannot name.
    //
    // A `type` fault that names no unresolvable call — an operator or ternary
    // mismatch (`1 + 'a'`, `no such overload: int + string`), or a real function
    // handed wrong arguments (`upper(1, 2)`, `record.name.contains()`) — gets
    // null from both and keeps the existing trailer, unless the operator's
    // operand is an optional read (`record.?a > 1`), which `optionalReadHint`
    // answers in the trailer's place. It speaks before the braces hint: a brace
    // in `record.?a == '{x}'` is the author's text, and not the fault.
    //
    // Each arm is its own refusal code, so the one that wrote the prescription
    // is the one that names the code — the message and the code cannot
    // disagree about which fault this was.
    const celRole: CelFieldRole = role;
    const detail = compiled.error.message;
    const lead = `invalid CEL ${role}: ${detail}`;
    const bounds = compiled.error.kind === 'bounds' ? boundsHint(source) : null;
    // Asked first: it speaks only for a call that stands with the plain read, `can()` too, which the name arm does not know.
    const optionalRead = !bounds && compiled.error.kind === 'type' ? optionalReadHint(ast(), compiled.error.pos, celRole, schema) : null;
    const byName = !bounds && !optionalRead && compiled.error.kind === 'type' && !isOptionalArgumentFault(detail);
    const method = byName ? receiverCallHint(detail, source) : null;
    const unknownFn = byName && !method ? unknownFunctionHint(detail) : null;
    const braces = !bounds && !method && !unknownFn && !optionalRead ? bracesHint(source) : null;
    if (bounds) {
      const { text, ...budget } = bounds;
      errors.push(refusal('cel-too-large', { role: celRole, detail, ...budget }, source, `${lead} — ${text}`));
    } else if (method) {
      const { text, ...call } = method;
      errors.push(refusal('cel-method-call', { role: celRole, detail, ...call }, source, `${lead} — ${text}`));
    } else if (unknownFn) {
      const { text, ...call } = unknownFn;
      errors.push(refusal('cel-unknown-function', { role: celRole, detail, ...call }, source, `${lead} — ${text}`));
    } else if (braces) {
      errors.push(refusal('cel-template-brace', { role: celRole, detail, ref: braces.ref }, source, `${lead} — ${braces.text}`));
    } else {
      // #27904 — the engine's own fault code and the range it points at, when
      // it reported them, beside the sentence: an editor keys its own
      // words to `celCode` and puts its caret at `pos`. Absent when unknown.
      const { pos } = compiled.error;
      const fault = { role: celRole, detail, ...(celCode ? { celCode } : {}), ...(pos ? { pos } : {}) };
      if (optionalRead) {
        const { text, ...advice } = optionalRead;
        errors.push(refusal('cel-optional-read', { ...fault, ...advice }, source, `${lead} — ${text}`));
      } else {
        errors.push(refusal('invalid-cel', fault, source, `${lead} — ${role}s are bare CEL (e.g. \`record.rating >= 4\`).`));
      }
    }
  } else if (schema?.flowValueEnvelope === true) {
    // [#34451] A flow value envelope: the date-text family alone (see the key's docblock).
    const issue = role === 'value' && schema.fieldTypes
      ? flowValueEnvelopeDateTextIssue(source, schema.fieldTypes, ast, schema.flowValueEnvelopeWriteDoor === true)
      : null;
    if (issue) errors.push(issue);
  } else {
    checkFieldExistence(ast, source, schema, errors);
    checkListEquality(ast, source, schema, errors);
    checkOptionLabelTargets(ast, source, schema, errors);
    checkRoleCatalog(source, schema, errors);
    // [#40826] `daysFromNow(record.amount)`: an `(int)` day offset handed a field.
    const dayOffset = dayOffsetFieldIssue(ast, source, schema);
    if (dayOffset) errors.push(dayOffset);
    if (schema?.scope === 'record') {
      // In a `record`-scoped site a bare top-level identifier is a silent bug —
      // it must be `record.<field>` (#1928). Hard error.
      //
      // `schema.roots` are declared alongside the platform baseline, so a root
      // this surface really does mount is not read as a bare field: that is the
      // whole of the accept-side change, and an absent/empty `roots` reproduces
      // the previous call byte for byte.
      const surfaceRoots = schema.roots ?? [];
      const bare = firstUndeclaredReference(source, surfaceRoots);
      if (bare) {
        errors.push(
          mistypedRootRefusal(bare, source, surfaceRoots, schema.fields) ??
            refusal(
              'bare-reference',
              { name: bare },
              source,
              `bare reference \`${bare}\` — a formula/validation expression binds the record as the ` +
                `\`record\` namespace, not at top level, so \`${bare}\` is an unknown variable and the ` +
                `expression faults with \`Unknown variable: ${bare}\` instead of reading the field. The ` +
                `site's fault rule decides the outcome (a formula field reads null, an \`error\` ` +
                `validation rule refuses the write, an action's \`visible\` hides the action). ` +
                `Write \`record.${bare}\`.`,
            ),
        );
      } else if (schema.fieldTypes) {
        // #1928 / #3306 — with per-field types in hand, flag a type-unsound
        // operator use that faults at runtime and silently nulls: a text/boolean
        // field arithmetic'd/ordered against a number (advisory warning — a
        // numeric text value can succeed — or an error where the site fails
        // closed, #29904), or date-field arithmetic (hard error —
        // always nulls). Only runs when there is no bare-ref error (the typed
        // check needs the canonical `record.<field>` form).
        const r = typeSoundnessIssue(
          source, schema.fieldTypes, 'record', role, schema.faultOutcome, undefined, undefined, undefined,
          schema.filterCompiled === true,
        );
        if (r) (r.severity === 'error' ? errors : warnings).push(r.issue);
      }
    } else if (schema?.fields && schema.fields.length > 0) {
      // Flattened flow/automation condition: the record's fields ARE bound at
      // top-level, so a bare ref is normally correct. But a *non-field* bare
      // identifier is either a flow variable or a typo. When it is a near-miss
      // of a known field, warn (did-you-mean) WITHOUT failing the build —
      // a genuine flow variable won't be edit-distance-close to a field. (#1928)
      // `roots` joins the declared set here for the same reason it does in the
      // `record` arm: a root the surface mounts is not a typo'd field, and
      // suggesting one for it would be a did-you-mean nobody can act on.
      const unknown = firstUndeclaredReference(source, [...schema.fields, ...(schema.roots ?? [])]);
      if (unknown) {
        const suggestion = nearest(unknown, schema.fields);
        if (suggestion) {
          warnings.push(refusal(
            'field-near-miss',
            {
              name: unknown,
              suggestion,
              ...(schema.objectName != null ? { objectName: schema.objectName } : {}),
            },
            source,
            `\`${unknown}\` is not a field of \`${schema.objectName ?? 'the trigger object'}\` — ` +
              `did you mean \`${suggestion}\`? (flow conditions reference fields bare, e.g. \`${suggestion} == …\`). ` +
              `If \`${unknown}\` is a flow variable this is safe to ignore.`,
          ));
        }
      }
      // #1928 / #3306 — the same type-soundness check, for bare-field conditions:
      // a text/boolean field compared/arithmetic'd against a number (advisory), or
      // date-field arithmetic or a date ordered against a number (error). Flow
      // variables stay `dyn` (never flagged); equality of a date, and ordering
      // against a date or text, is runtime-safe (never flagged).
      if (schema.fieldTypes) {
        const r = typeSoundnessIssue(source, schema.fieldTypes, 'flattened', role, schema.faultOutcome, schema.flowVariables,
          schema.bareNamesUnproven, schema.timeRelativeSweep);
        if (r) (r.severity === 'error' ? errors : warnings).push(r.issue);
      }
    }
  }
  // [#18682] Relationship traversal: refuse the shapes that cannot be served
  // as written — but ONLY where they are served. Three conditions, all
  // required: the caller opted in (`traversalHydration`, see its docblock for
  // why this is not derived from `fieldTypes`), the slot is a PREDICATE or a
  // formula `value` (the two seams that hydrate), and `fieldTypes` is present to tell a
  // REFERENCE field from an object-valued one — `record.address.city` traverses
  // today and must keep traversing.
  //
  // ⛔ This arm is the AUTHOR-side half only. ADR-0124: a client-side direction
  // is never the whole answer, and no runtime package imports this one, so the
  // same conflict is refused independently by ObjectQL's `checkPredicate`.
  // Metadata authored through Studio, written straight to `sys_metadata` or
  // produced by an agent never reaches this check.
  //
  // [#24197] A formula `value` is the second seam that serves one hop: the
  // engine's formula read path preloads it before computing the field. Its
  // caller opts in exactly as a validation condition's does, and the conflicts
  // are worded for a field that reads null rather than a write that is refused.
  if (
    schema?.fieldTypes && schema.traversalHydration === true && schema.flowValueEnvelope !== true
    && (role === 'predicate' || role === 'value')
  ) {
    const tree = ast();
    const analysis = tree ? traversalsOf(readRootMembers(tree, [DEFAULT_TRAVERSAL_ROOT])) : null;
    if (analysis) {
      const conflicts = findTraversalConflicts(
        analysis,
        (field) => REFERENCE_VALUE_TYPES.has(schema.fieldTypes![field] ?? ''),
        DEFAULT_TRAVERSAL_ROOT,
        role === 'value' ? 'formula' : 'predicate',
      );
      for (const conflict of conflicts) {
        errors.push(refusal(
          TRAVERSAL_CONFLICT_CODE[conflict.kind],
          { root: DEFAULT_TRAVERSAL_ROOT, field: conflict.field },
          source,
          conflict.message,
        ));
      }
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}

function bracesHintForTemplate(source: string): { text: string; ref: string } {
  const m = SINGLE_BRACE_RE.exec(source);
  const ref = m?.[1] ?? 'field';
  return { ref, text: `single-brace \`{${ref}}\` is not a valid template hole — use double braces: \`{{ ${ref} }}\`.` };
}

/**
 * Introspect what an author (esp. an agent) may use in a field (Decision 1e):
 * the expected dialect, the in-scope field references, and the callable
 * functions. Feeds the authoring context so the model does not guess.
 *
 * A surface that declares `schema.roots` gets those roots ADVERTISED here as
 * well as accepted by {@link validateExpression}. The two faces are fed from
 * one declaration on purpose: a root the validator accepts but this list never
 * names is a spelling the author has no way to discover, and a second hand-kept
 * list is how the two drift apart.
 */
export function introspectScope(role: FieldRole, schema?: ExprSchemaHint): {
  dialect: 'cel' | 'template';
  fields: string[];
  roots: string[];
  roles: string[];
  functions: string[];
} {
  return {
    dialect: expectedDialect(role),
    fields: [...(schema?.fields ?? [])],
    roots: [...new Set([
      'record', 'previous', 'input', 'os', 'current_user', 'user', 'vars',
      ...(schema?.roots ?? []),
    ])],
    roles: [...(schema?.roleCatalog ?? [])],
    functions: CEL_STDLIB_FUNCTIONS,
  };
}

/**
 * Coarse value categories a `value`/formula expression can compute. `'unknown'`
 * means cel-js could not prove a concrete type — either a `dyn` result (an
 * ambiguous expression over untyped operands) or one that does not type-check.
 */
export type InferredValueType = 'number' | 'text' | 'boolean' | 'date' | 'unknown';

/** Map a cel-js type-checker type name onto an ObjectStack field value category. */
function celTypeToValueType(celType: string | null): InferredValueType {
  switch (celType) {
    case 'int':
    case 'uint':
    case 'double':
      return 'number';
    case 'string':
      return 'text';
    case 'bool':
      return 'boolean';
    case 'google.protobuf.Timestamp':
      return 'date';
    default:
      // `dyn`, `google.protobuf.Duration`, list/map, null, or un-type-checkable.
      return 'unknown';
  }
}

/**
 * Infer the coarse value type a `value`/formula expression computes — `'number'`,
 * `'text'`, `'boolean'`, `'date'`, or `'unknown'` when cel-js cannot prove a
 * concrete type. `schema.fields` (the host object's field names) are declared so
 * a bare `<field>` reference resolves the same as `record.<field>`.
 *
 * The motivating use is measure-eligibility: a dataset derives a SUM measure for
 * a `formula` field ONLY when this returns `'number'`, so an ambiguous or
 * non-numeric formula never yields an incoherent measure. Conservative by
 * construction — see {@link inferCelType}.
 */
export function inferExpressionType(input: ExprInput, schema?: ExprSchemaHint): InferredValueType {
  const { source, nonStringSource } = toSource(input);
  // The second consumer of the shared entry, and it crashed identically. There
  // is no `errors[]` here to route a refusal through, and this function is
  // conservative by construction: a source it cannot read is a type it cannot
  // prove, which is exactly what `'unknown'` already means.
  if (nonStringSource !== undefined) return 'unknown';
  if (!source.trim()) return 'unknown';
  return celTypeToValueType(inferCelType(source, schema?.fields));
}

/**
 * Public catalog of CEL functions available in expressions — what `introspectScope`
 * advertises to authors (incl. AI). Every entry MUST actually resolve at runtime:
 * either registered in `registerStdLib` or a verified cel-js built-in. Drifting this
 * list ahead of the runtime tells the author to call functions that fault (#1928).
 *
 * ## This is a CURATED SUBSET of what the environment resolves — by construction
 *
 * The evaluation `Environment` resolves **78** distinct function names. This list
 * carries 39 of them, and the 39-name gap is NOT staleness. Measured decomposition
 * (`cel-stdlib-drift.test.ts` re-measures all four numbers on every run):
 *
 *   78 registered names
 *    = 43 callable BARE, as `fn(x)`            -> the only shape this list may carry
 *    + 35 callable only on a RECEIVER, `x.fn()` -> structurally ineligible
 *                                                 (cel-js's 33, plus our `can`
 *                                                 and `hasCapability`)
 *
 *   43 bare-callable
 *    = 31 added by `registerStdLib`   -> ALL advertised (one per registration site)
 *    +  8 cel-js built-ins            -> advertised: has size int string bool double
 *                                        timestamp duration
 *    +  4 cel-js built-ins WITHHELD   -> bytes dyn type uint
 *
 * **Bare-callability is the membership rule, and it is load-bearing.** Every
 * consumer spends an entry as a bare call: objectui's Studio predicate editor
 * inserts a suggestion verbatim as `` `name(` `` (`CelPredicateField.tsx`), and the
 * runtime drift guard in `cel-engine.test.ts` probes each entry with a bare-call
 * expression. So the 33 receiver-only names cel-js registers (`s.split(',')`,
 * `list.map(...)`, `ts.getFullYear()`, `opt.orValue(...)`) can never appear here:
 * flattening them into this list would autocomplete `split(` into an author's
 * predicate, which faults `no matching overload`. Widening this list to "every
 * registered name" is therefore not the safe direction — it is a broken one.
 *
 * The 4 withheld bare-callables are CEL's remaining type-conversion/introspection
 * primitives. They resolve today; they are withheld as an authoring decision (no
 * measured demand, and `dyn`/`uint`/`bytes` mostly widen the ways an AI author can
 * emit something unusable), not because they are unavailable. That withholding is
 * a declared ledger in the drift pin, so adding one is a deliberate edit and a new
 * cel-js built-in cannot arrive unnoticed.
 *
 * ⛔ This list is NOT an oracle for rejecting unknown functions. A gate that
 * rejects what is absent here would reject 39 names that resolve and evaluate
 * today. The unknown-function verdict belongs to the engine's own `check()`
 * (ruling on #13594); `@objectstack/lint` uses that and never reads this list.
 */
export const CEL_STDLIB_FUNCTIONS: string[] = [
  // Dates (registered stdlib)
  'now', 'today', 'daysFromNow', 'daysAgo', 'daysBetween', 'addDays', 'addMonths', 'date', 'datetime',
  'isoDate', 'isoDatetime',
  // Numbers (registered stdlib)
  'abs', 'round', 'floor', 'ceil', 'min', 'max', 'rmbUpper',
  // Strings (registered stdlib)
  'upper', 'lower', 'trim', 'contains', 'startsWith', 'endsWith', 'matches', 'joinNonEmpty',
  // Collections / null-ish (registered stdlib)
  'isBlank', 'isEmpty', 'coalesce', 'len',
  // Options (registered stdlib) — `label(record.<field>)`, a select value's label
  'label',
  // Working days (registered stdlib, ADR-0157 D4) — counted with the organization's working calendar
  'addWorkingDays', 'workingDaysBetween', 'addWorkingHours',
  // cel-js built-ins (verified to resolve)
  'size', 'has', 'int', 'string', 'bool', 'double', 'timestamp', 'duration',
];
