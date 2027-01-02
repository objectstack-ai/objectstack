// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Validation-Rule Evaluator (ADR-0020)
 *
 * Where `record-validator.ts` checks field *shape* (types, lengths, option
 * membership), this module enforces the object-level **business rules**
 * declared in `ObjectSchema.validations` — the discriminated union of
 * `state_machine`, `cross_field`, `script`, … rules.
 *
 * Until ADR-0020 these rules were pure declaration: nothing on the write
 * path ever read `objectSchema.validations`, so a `state_machine` rule that
 * said "an account can't jump from churned straight back to prospect"
 * silently allowed exactly that. This evaluator closes that gap.
 *
 * ## What runs here
 *
 *  - `state_machine` — the headline guardrail. On update, if the state field
 *    changed and the new value is not in `transitions[oldValue]`, the write
 *    is rejected. Needs the **prior** record (see plumbing note below). On
 *    insert, if the rule declares `initialStates`, the created value must be one
 *    of them (the FSM entry point, #3165); otherwise insert is a no-op. The
 *    same entry check judges an update that writes a state onto an empty
 *    stored state. A machine that declares no `initialStates` has no entry
 *    to judge, so it refuses an update that empties a set state.
 *  - `script` / `cross_field` — CEL predicates. If the predicate evaluates
 *    TRUE the rule is violated. These share the prior-record gap with
 *    `state_machine` (a PATCH carries only changed fields), so they are
 *    evaluated against the *merged* record `{ ...previous, ...patch }`.
 *  - `format` — a single field's value against a regex and/or a named format
 *    (`email` / `url` / `phone` / `json`). Only runs when the write touches
 *    the field and the value is non-empty (emptiness is the field-shape
 *    validator's job, not the format rule's).
 *  - `json_schema` — a JSON field validated against a JSON Schema via ajv,
 *    with `ajv-formats` registered so the standard `format` keyword (`email`,
 *    `uri`, `uuid`, `date-time`, …) is actually enforced (#5029).
 *  - `conditional` — evaluates the `when` CEL predicate and then recurses into
 *    `then` (true) or `otherwise` (false). The nested rule's violation message
 *    is surfaced; the *outer* conditional's `severity` decides whether it
 *    blocks (so `when`-gated guards can be advisory as a unit).
 *
 * Every variant declared by `ValidationRuleSchema` is enforced here — the
 * schema deliberately excludes anything that would need I/O or a handler model
 * (uniqueness → DB index, async → form layer, custom → lifecycle hook). The
 * engine invokes this evaluator on insert, single-id update, and — per matched
 * row — multi-row (`multi: true`) update (#3106), so no declared rule is a
 * silent no-op on the write path. The `events` enum admits only `insert`/`update`
 * to match: `delete` carries no record payload to validate, so it was removed
 * from the spec rather than advertised-but-unenforced (#3184). Guard deletions
 * with a `beforeDelete` lifecycle hook instead.
 *
 * ## Execution-control semantics (from `BaseValidationSchema`)
 *
 *  - `active: false`        → rule skipped entirely.
 *  - `events`               → rule only runs for the matching write context
 *                             (`insert` / `update`). `delete` is not a write
 *                             payload context here.
 *  - `priority`             → rules evaluated low-number-first (stable).
 *  - `severity`             → only `error` blocks the write. `warning` / `info`
 *                             are logged (best-effort) and never throw.
 *
 * ## Fail-CLOSED for unevaluable predicates (#4649)
 *
 * A validation exists to reject a write, so "the rule could not be checked"
 * must never resolve to "the write goes through". Until #4649 a CEL predicate
 * that faulted was logged at WARN and **skipped**: the rule stayed declared,
 * listed in the metadata, and enforced nothing — on exactly the records whose
 * shape triggered the fault. That inverts the guarantee the rule was written
 * to give, and the only signal was a line in a log.
 *
 * Two changes close it, and they are load-bearing together:
 *
 *  1. **The record a predicate sees is TOTAL** — every field the object
 *     declares is present, `null` when absent from both the payload and the
 *     prior record ({@link materializeDeclaredFields}). This already held on
 *     insert (#1871); #4649 extends it to update and to the `previous`
 *     binding, so a predicate written against the object's DECLARED shape
 *     always has a value to read no matter what the driver returned. Without
 *     it, step 2 would 422 every legitimate predicate on any driver that
 *     stores only written columns.
 *  2. **What still faults is rejected** — a predicate that cannot be evaluated
 *     over a total record references something the object does not declare (an
 *     author typo, an unbound variable, a parse error). That is a broken rule,
 *     and a broken *validation* fails closed: the write is rejected with a
 *     message naming the rule and the offending key. Without step 1 this alone
 *     would be unacceptable; without step 2 a typo'd predicate returns to
 *     silently doing nothing.
 *
 * `severity` still governs blocking: an unevaluable `warning`/`info` rule is
 * logged, never thrown — advisory rules stay advisory.
 *
 * Deliberately NOT changed here: a broken `regex` (`format`), an uncompilable
 * JSON Schema (`json_schema`), the FIELD-level predicates (`requiredWhen` /
 * `readonlyWhen` / option `visibleWhen`), and the defensive `catch` around a
 * rule that THROWS all keep their existing fail-open policy — #4649 scoped
 * itself to the object-level validation predicates it was filed about, and a
 * thrown exception is an engine fault the author has no remedy for (rejecting
 * on it would brick every write with nothing to fix). Step 1 makes the
 * field-level predicates evaluate far more often anyway, since their fault mode
 * was the same missing key. (ADR-0137 D2 has since moved `requiredWhen`,
 * `readonlyWhen` and the option `visibleWhen` write gate off that list — see
 * the section of that name below. `format` and `json_schema` stay on it.)
 *
 * ## `readonlyWhen`: the UNBOUND-ROOT case is fail-CLOSED (#4889)
 *
 * One carve-out was added to the paragraph above, and only one. A
 * `readonlyWhen` predicate that faults because it names a scope ROOT this
 * operation did not bind — `parent.status == 'paid'` with no master-detail
 * header in hand — is not a broken predicate; it is a supported construct the
 * evaluation site could not answer, and answering "not locked" writes a field
 * the author declared frozen. That single case now resolves to LOCKED. Every
 * OTHER `readonlyWhen` fault (undeclared key, null overload, parse error) kept
 * the fail-open policy this section describes until ADR-0137 D2, which REFUSES
 * the write instead; this carve-out is unchanged by D2 and still LOCKS. See
 * {@link isReadonlyWhenLocked}.
 *
 * This is a NARROWING of ADR-0058 D5's "non-security predicate ⇒ fail soft"
 * line, recorded as an addendum on that ADR alongside the same narrowing #4649
 * and #4775 made at the two neighbouring write gates. Do not widen it back on
 * the grounds that it reads inconsistent with D5's table — the table is what
 * was amended, and the standing "server enforces, client is courtesy" rule is
 * why. That rule is ADR-0124 D1, recorded in its own right by #9628 after a
 * corpus search found it universally practised and decided by no ADR at all.
 * ADR-0124 D2 makes the scope general by construction: it may not be
 * re-narrowed to a single surface by a later citer.
 *
 * ## `requiredWhen`: the SCOPE is bound, the SEMANTICS are not changed (#4977)
 *
 * `requiredWhen` sits on the same field as `readonlyWhen`, is evaluated by this
 * same module, and had the same hole one slot over: nothing bound `parent`, so
 * ``requiredWhen: P`parent.status == 'sent'` `` — "once the header is Sent every
 * line must carry a description" — evaluated in the inline grid and was a no-op
 * on the server. The write was accepted with the field empty.
 *
 * Note this is the MIRROR of #4889's failure mode, not the same one: a
 * `readonlyWhen` failing open WROTE a field that should have been frozen; a
 * `requiredWhen` failing open ACCEPTS a record that should have been rejected.
 * Both are `declared ≠ enforced` (PD #10) on one declaration site.
 *
 * The maintainer's ruling (2026-08-06) is deliberately narrower than #4889's:
 *
 *  - **Bind the scope.** The engine resolves the master-detail header with the
 *    same `resolveMasterDetailParent(s)` helpers #4889 added and passes it as
 *    {@link EvaluateRulesOptions.parent}; the requirement is now enforced where
 *    it is documented to be enforced, on insert, single-id update and bulk.
 *  - **Do NOT copy the fail-CLOSED carve-out.** An unevaluable predicate — an
 *    unresolvable header included — stays fail-OPEN: logged, skipped, the write
 *    proceeds. Rejecting it (a 422 on a write whose header is merely unreadable
 *    at that moment) is a louder failure than the `readonlyWhen` case, where the
 *    cost of the conservative answer is one refused field. That is option B of
 *    #4977 and it was explicitly NOT taken; it is reserved for the next review
 *    of ADR-0058 D5. **Superseded by ADR-0137 D2** — that review, below.
 *  - **Catch it at BUILD time instead.** `@objectstack/lint`'s
 *    `validate-expressions` rejects a `parent`-scoped `requiredWhen` on an object
 *    that declares no single `master_detail`, so the unbindable declaration —
 *    the one a runtime fail-open would silently swallow forever — never ships.
 *
 * Bound for the FIELD predicate only. The object-level `script` / `cross_field`
 * rules evaluated further down this same function do NOT get the root: they are
 * fail-CLOSED since #4649, so binding a new root there would flip writes they
 * reject today into accepted ones. Pinned by test.
 *
 * One consequence worth knowing before writing a predicate: because a declared
 * field is now always present, `has(record.<declared field>)` is uniformly TRUE
 * (a materialised `null` is a present key holding null — this is CEL's rule,
 * and it is what the insert path has always done). `has()` therefore guards
 * against an UNDECLARED key, not against an empty value; test emptiness with
 * `record.x == null`. Pinned by test so the app-side `has(...)` idiom cannot be
 * broken silently from under it.
 *
 * ## ADR-0137 D2 — a field-rule predicate that FAULTS refuses the submit
 *
 * ADR-0137 writes the field-rule row of ADR-0058 D5's failure table — the
 * review the #4977 ruling reserved option B for — and its Context measured the
 * two server arms above as the defect it rules on. Its D2: "At submit time, a
 * field-rule predicate that cannot be evaluated refuses the write and names the
 * field and the rule. Nothing is persisted." So both arms now refuse:
 *
 *  - `requiredWhen` — every fault, an unbound `parent` included, adds a
 *    refusal to this call's `ValidationError` instead of `continue`-ing.
 *  - `readonlyWhen` — every fault EXCEPT the unbound-root carve-out above
 *    (which still LOCKS) throws a `ValidationError` from the strip, before
 *    anything is written.
 *
 * Both refusals are {@link unevaluableRuleError}'s envelope, the one a broken
 * validation rule has carried since #4649, with the field as `field` and the
 * slot as `constraint.rule`.
 *
 * D2 reaches the option gate on the WRITE path too ({@link
 * evaluateOptionVisibility}, ruled on #22402, letter A). That gate is the
 * server's enforcement of who may pick an option (ADR-0124 D1), so an option
 * `visibleWhen` that faults while the write is judged refuses the write through
 * the SAME envelope — `constraint.rule: 'visibleWhen'`, the picked option as
 * `value` — naming the option, the field and the fault. The earlier reading
 * that an option's visibility is not a field rule, and so stays fail-open, is
 * superseded on the write path. One case is still admitted, loudly: a system
 * write with no acting user whose predicate reads the acting user, where the
 * gate has nobody to ask about (reason `no-acting-user`).
 *
 * What D2 does NOT reach is the RENDER side, which D3 keeps fail-open for
 * display — a faulting field `visibleWhen` shows the field, a faulting option
 * predicate leaves the option offered. The consequence ADR-0137 names is
 * deliberate: a stored predicate that silently did nothing now refuses writes,
 * and that loud state is what reveals it.
 *
 * ## `readonlyWhen` sees a TOTAL record too (#4953)
 *
 * The paragraph above ("Deliberately NOT changed here") is about the fail-open
 * POLICY, which the field-level predicates kept until ADR-0137 D2. What
 * changed in #4953 is the other half — what the predicate is evaluated
 * AGAINST. `materializeDeclaredFields` was wired into two seams and not the
 * third: the strip functions on the write path merged `{ ...previous, ...data }`
 * and evaluated it raw, so a `readonlyWhen` faulted (and, failing open, WROTE
 * the field it was declared to freeze) on exactly the rows whose driver did not
 * echo back the column its predicate reads — while `requiredWhen`, on the same
 * field, in this same file, read a total record and worked. The maintainer's
 * ruling (2026-08-06) unifies the SERVER seams: totality is a platform
 * guarantee wherever the server evaluates, and the cross-process bindings
 * (objectui action `visible`/`disabled`) stay sparse and are documented as
 * such. See {@link readonlyWhenBindings} for the exact bindings, the
 * ground-truth rule they obey, and the verdicts that move in BOTH directions.
 *
 * ## Prior-record plumbing
 *
 * `state_machine` and the field-spanning predicates are meaningful only with
 * the record's prior state. The engine fetches it once (see
 * `engine.update`) and threads it in via `opts.previous`. On `insert` there
 * is no prior state, so `state_machine`'s TRANSITION check is a no-op — but its
 * `initialStates` entry-point check (#3165) does run against the created value.
 * On a
 * multi-row update the engine reads the row-scoped match set (the same AST the
 * write binds, shared with the `readonlyWhen` bulk strip) and calls the
 * evaluator once per matched row — one payload, N priors (#3106).
 */

import { ExpressionEngine, collectCelRootIdentifiers, analyzeRelationshipTraversals, findTraversalConflicts, DEFAULT_TRAVERSAL_ROOT } from '@objectstack/formula';
import type { EvalContext, EvalPermissions, RelationshipTraversalAnalysis, TraversalConflict, TraversalSubject } from '@objectstack/formula';
import type { Expression } from '@objectstack/spec';
import { AUDIT_PROVENANCE_FIELDS, RUNTIME_OWNED_FIELD_TYPES, referenceTargetOf, resolveInjectedSystemColumns } from '@objectstack/spec/data';
import type { ValidationAdvisoryEvent } from '@objectstack/spec/data';
import { isEmptyForRequired, recordAdvisoryHit } from '@objectstack/core';
// [#8215] The canonical spelling of the primary-key column — the sanctioned use
// of this registry ("what is the canonical spelling of the column that plays
// role X"). The role is structural, not per-object: the driver provisions `id`
// as the primary key on every physical table (`resolveInjectedSystemColumns`
// reports it unconditionally, even under `systemFields: false`), and the
// engine's whole by-id addressing reads that key (`idAddressesThisRow`,
// `addressKey: 'id'`).
import { SystemFieldName, renderOperationMessage } from '@objectstack/spec/system';
import { objectDisplayLabel } from '../engine-validation-messages.js';
import { nameRowInRefusal } from './name-row-in-refusal.js';
import Ajv, { type ValidateFunction } from 'ajv';
// #5029 — `format` is NOT built into ajv 8; it ships in this separate package.
// See the `const ajv` note below for why the runtime registers it.
import addFormats from 'ajv-formats';
import {
  ValidationError,
  buildFieldError,
  requiredWhenShown,
  resolveFieldLabel,
  translatedLabels,
  type FieldValidationError,
  type ValidationMessageContext,
} from './record-validator.js';
import { renderRuleMessage, type RuleMessageValues } from './rule-message-render.js';
// Shared with the declarative hook-condition gate (#4770) so the two surfaces
// that evaluate CEL against "the record" cannot drift apart on what that record
// contains — see the module's own doc comment.
import { materializeDeclaredFields } from '../declared-fields.js';
import { describeCelFault, missingKeyOf, unknownVariableOf } from '../cel-fault.js';
// [#19929] Which `record` fields a `readonlyWhen` predicate reads, from the
// AST of the canonical parse — see `recordFieldsRead`.
import { parseCelToAst } from '@objectstack/formula';

type Mode = 'insert' | 'update';

interface BaseRule {
  type: string;
  name: string;
  message: string;
  active?: boolean;
  events?: Array<'insert' | 'update'>;
  priority?: number;
  severity?: 'error' | 'warning' | 'info';
}

interface StateMachineRule extends BaseRule {
  type: 'state_machine';
  field: string;
  transitions: Record<string, string[]>;
  /** States a record may be CREATED in (#3165). When set, an insert whose state
   *  field value is outside this list is rejected — the FSM entry point. When
   *  absent or empty, an update may not empty a set state. */
  initialStates?: string[];
}

interface PredicateRule extends BaseRule {
  type: 'script' | 'cross_field';
  condition: string | Expression;
  fields?: string[];
}

interface FormatRule extends BaseRule {
  type: 'format';
  field: string;
  regex?: string;
  format?: 'email' | 'url' | 'phone' | 'json';
}

interface JsonSchemaRule extends BaseRule {
  type: 'json_schema';
  field: string;
  schema: Record<string, unknown>;
}

interface ConditionalRule extends BaseRule {
  type: 'conditional';
  when: string | Expression;
  then: BaseRule;
  otherwise?: BaseRule;
}

/**
 * Context threaded through every rule evaluation. `data` is the raw incoming
 * write (a PATCH on update); `merged` overlays it on the prior record so a
 * predicate referencing an unchanged field still sees its persisted value.
 * Field-scoped rules (`state_machine`, `format`, `json_schema`) key off `data`
 * to decide whether the write actually touched their field.
 */
interface RuleContext {
  data: Record<string, unknown>;
  /** Prior state overlaid with the PATCH, made TOTAL over the declared fields
   *  (#4649) — see {@link materializeDeclaredFields}. */
  merged: Record<string, unknown>;
  /** The `previous` CEL binding (#23910): `null` on insert, the prior record
   *  made total on update (a COPY — the engine's own `hookContext.previous`
   *  must not gain materialised nulls), unbound when an update's prior row is
   *  not in hand. See {@link previousBinding}. */
  previous: PreviousBinding;
  mode: Mode;
  logger: EvaluateRulesOptions['logger'];
  /** Declared fields — the source of a violation's display label (#3957). */
  fields: Record<string, ConditionalFieldDef> | undefined;
  /** Locale + translation hooks: the BUILT-IN messages (#3957) and the
   *  authored `rule.message` (#14253) — one hook, two message sources. */
  messages: ValidationMessageContext | undefined;
  /** [#18682] Related rows the engine resolved for this write, or undefined
   *  when it resolved none. Applied per rule — see
   *  {@link resolveTraversalScope}. */
  related: RelatedRecordBinding | undefined;
  /** [ADR-0053 item 6] The zone `today()` names the day of, or undefined (UTC). See {@link ruleScope}. */
  timezone: string | undefined;
  /** [#24782] The TOP-LEVEL rule being evaluated is advisory (`warning` /
   *  `info`) — set per rule by `evaluateValidationRules`, and inherited by a
   *  `conditional`'s branch, whose outer rule's severity governs. See
   *  {@link failClosedLogger}. */
  advisory: boolean;
}

/**
 * [#24782] The logger an unevaluable predicate writes its fail-closed sentence
 * to ("— write rejected: a rule that cannot be evaluated fails closed"): the
 * write's logger for an `error` rule, whose write IS rejected, and none for an
 * advisory rule, whose write proceeds. The predicate evaluators run before the
 * caller acts on the rule's severity, so they cannot word the outcome
 * themselves; for an advisory rule `evaluateValidationRules` reports the fault
 * once, worded as what happened — see {@link unevaluableAdvisoryMessage}.
 */
function failClosedLogger(ctx: Pick<RuleContext, 'logger' | 'advisory'>): EvaluateRulesOptions['logger'] {
  return ctx.advisory ? undefined : ctx.logger;
}

/**
 * Shared ajv instance. `strict: false` tolerates author-written JSON Schemas
 * that use vendor keywords; `compile` results are memoised per schema object
 * (see `jsonSchemaCache`) so we don't recompile on every write.
 *
 * ## Why `addFormats` (#5029)
 *
 * In ajv 8 the `format` keyword is **not built in** — it lives in the separate
 * `ajv-formats` package. Without it, and under `strict: false`, an unknown
 * format is not an error: ajv logs one line at compile time and **ignores the
 * keyword**. So a rule declaring
 * `{ email: { type: 'string', format: 'email' } }` compiled fine, ran on every
 * write, enforced `type` and `required` — and enforced *nothing* for `format`,
 * for every record, forever. The failure was PARTIAL, which is what made it
 * nastier than an uncompilable schema (#4762): the rule visibly rejects bad
 * `type` / `required` payloads in dev, so it reads as working while the
 * `format` half never fires. Same #4649 family, one level in: declared ≠
 * enforced with only a stderr line — naming no rule and no object — as signal.
 *
 * Registering the plugin makes the declaration true. The **default (full)**
 * format set is used deliberately: `fast` mode trades correctness for speed on
 * exactly the formats authors reach for most (`email`, `uri`, `date-time`), and
 * a format that "mostly" matches is the same declared ≠ enforced defect with a
 * smaller hole. Cost of doing this at all: it is a behaviour change on deployed
 * data — records that passed while `format` was inert can now be rejected at
 * write time. That is the point, and the changeset says so loudly.
 *
 * `format` remains *tolerant of a typo* by construction: under `strict: false`
 * an unrecognised format name (`'emial'`) is still logged-and-ignored rather
 * than rejected. Registering the standard set does not change that, and this
 * PR deliberately does not either — flipping it is an authoring-time question
 * for the publish gate, filed separately.
 *
 * The #4762 publish gate (`@objectstack/lint`'s
 * `validate-rule-compilability.ts`) compiles with the SAME ajv environment on
 * purpose, so it registers the same plugin; its parity test reads this file's
 * source and goes red if these two lines drift apart.
 */
const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
const jsonSchemaCache = new WeakMap<object, ValidateFunction>();

export interface EvaluateRulesOptions {
  /** Prior persisted record (update only). Absent on insert. */
  previous?: Record<string, unknown> | null;
  /**
   * [ADR-0053 item 6] The reference time zone (IANA) of the write:
   * `ExecutionContext.timezone`, the one its formula fields and defaults are
   * computed in, so a rule and a formula on one record name the same
   * `today()`. Absent, the day is the UTC day; every engine call site passes it.
   */
  timezone?: string;
  /** Optional logger for non-blocking diagnostics (broken rules, warnings). */
  logger?: { warn?: (msg: string, meta?: any) => void };
  /**
   * The acting user (ADR-0068 EvalUser shape), surfaced to per-option
   * `visibleWhen` predicates as `current_user` so role/context-gated options can
   * be enforced server-side (objectui#2284). Absent on system/unauthenticated
   * writes — role predicates then reference an unbound `current_user`, fault,
   * and are admitted with the `no-acting-user` warn: the gate has nobody to ask
   * about (see {@link evaluateOptionVisibility}). Every other fault refuses.
   */
  currentUser?: { id?: string; roles?: string[]; organizationId?: string | null; [k: string]: unknown } | null;
  /**
   * [#18783] The acting subject's EFFECTIVE object permissions — the map
   * `current_user.can(object, verb)` in a per-option `visibleWhen` is answered
   * from (`EvalContext.permissions`). Only the engine can resolve it (it is
   * `ISecurityService.getEffectiveObjectPermissions`, the `objects` slot of
   * `/auth/me/permissions`), so it resolves it ONCE per write and hands it over,
   * the division of labour `parent` and `related` follow.
   *
   * ⛔ `undefined` is NOT an empty map. It means "no permission data": a `can`
   * predicate then cannot be evaluated, and {@link evaluateOptionVisibility}
   * REFUSES the write with the fault naming the missing input (ADR-0137 D2) —
   * never a quiet denial, never an admission. An empty map is a REAL answer —
   * this subject holds nothing, every `can()` is `false`.
   * The engine passes one only for a write that picks an option whose predicate
   * calls `can` ({@link optionVisibilityReadsPermissions}).
   */
  permissions?: EvalPermissions;
  /**
   * [ADR-0113 D1, as amended] The object's `formula` fields computed over a
   * record, as a read computes them: a `formula` is never on the write path
   * (computed on read, never stored), so a required field's `visibleWhen` that
   * reads one is judged on the value this returns, the value a read of the
   * written record would serve. The form computes the same formulas over the
   * record being edited (`planObjectFormulas`, `@object-ui/core`), so the two
   * agree, except for a formula the form cannot compute (among others, one
   * reading `os` or calling `can`), where the form shows the field, keeps it
   * required, and the write is judged here.
   * `unservable` names, with the reason, each formula whose read value the
   * write path cannot know (a hop, `label()`, `can` with no map, a read of the
   * acting user on a write with none, or a formula reading one);
   * `noActingUser` names those unservable for the missing acting user alone,
   * which the verdict logs as `no-acting-user`. A formula that faults for a
   * reason a read shares is `null` in the record, as a read serves it. Absent:
   * a predicate that reads a formula field cannot be evaluated, and counts as
   * shown.
   */
  formulaValues?: (record: Record<string, unknown>) => { record: Record<string, unknown>; unservable: ReadonlyMap<string, string>; noActingUser?: ReadonlySet<string> };
  /**
   * [#4977] The master-detail header this write's field `requiredWhen`
   * predicates read as `parent` — the SAME binding, resolved by the SAME engine
   * helpers, that #4889 gave `readonlyWhen`. Only the engine owns a driver, so
   * it resolves the header and hands it over; `undefined` leaves `parent`
   * unbound, which is what a non-detail object (or a payload whose predicates
   * never name `parent`) passes.
   *
   * Scoped to the field-level `requiredWhen` block on purpose. It is NOT bound
   * for the object-level `script` / `cross_field` / `conditional` rules that
   * share this call: those have been fail-CLOSED since #4649, so introducing a
   * root there would flip writes those rules reject today into accepted ones —
   * the blast radius #4977's issue body called out and the reason the change was
   * kept out of #4972. Pinned by test.
   */
  parent?: ParentBinding;
  /**
   * [#4977] The header the record hung off BEFORE this write, for the ADR-0113
   * non-regression pre-check only ("did the stored state already violate?").
   *
   * It differs from {@link parent} in exactly one situation: a write that
   * REPOINTS the detail at another master. `parent` is payload-FK-first (the
   * master the write lands on, #4889's rule) and decides the merged verdict;
   * the pre-check asks a question about the STORED row, which hung off the
   * stored FK's master. Binding the landing header there would read a repoint
   * onto a header that turns the requirement ON as a pre-existing violation and
   * let it rest — the acceptance hole this issue exists to close, one case in.
   *
   * Defaults to {@link parent} when omitted: with no repoint the two headers are
   * the same row, and the engine does not pay a second read to prove it.
   */
  previousParent?: ParentBinding;
  /**
   * [#18682] The related records this write's predicates read ONE HOP through a
   * reference field — `record.crm_account.type` on an opportunity. Keyed by the
   * reference FIELD name; the value is a {@link RelatedFieldBinding}, which
   * either carries the related row or says WHY it has none. ⛔ Not `row | null`:
   * the reason is what lets the refusal name the related object and column
   * instead of leaving CEL to discover a missing key.
   *
   * Only the engine owns a driver, so it resolves these and hands them over —
   * the same division of labour `parent` follows, and like `parent` the read is
   * made under SYSTEM authority. A validation rule's output is a pass/fail the
   * SYSTEM enforces, not data handed to the caller, which is why RLS predicates
   * are excluded from this capability altogether. What bounds the elevation is
   * the PROJECTION — only the columns the predicate names, intersected with the
   * related object's declared fields.
   *
   * ⛔ NOT applied to every rule alike. A rule is hydrated only for the
   * reference fields ITS OWN condition reads through, because hydrating a field
   * replaces its stored id with the related record: a sibling rule that
   * compares the bare id must keep seeing the id. See
   * {@link resolveTraversalScope}.
   */
  related?: RelatedRecordBinding;
  /**
   * When true, `state_machine` rules are skipped entirely — both the
   * `initialStates` entry-point check on insert (#3165) and the transition
   * check on update. Set by the engine for CURATED SEED writes
   * (`ExecutionContext.seedReplay`, #3433): a seed is a snapshot of established
   * facts, not a record flowing through its lifecycle, so FSM entry/transition
   * guards do not apply to it. ONLY `state_machine` is skipped; every other
   * rule type still runs (a seed must still satisfy `format`, `cross_field`,
   * `script`, `json_schema`, `conditional`).
   */
  skipStateMachine?: boolean;
  /**
   * Locale + translation hooks for this evaluator's messages — the BUILT-IN
   * ones (#3957: the `requiredWhen` required-check, per-option gating and the
   * state-machine fallbacks) and, through the SAME hook, an author-written
   * `rule.message` looked up at `objects.<object>._validations.<rule>.message`
   * (#14253). Until that key existed the authored half had nowhere to look, so
   * one rejection envelope could carry platform text in the caller's language
   * beside authored text in the source language.
   */
  messages?: ValidationMessageContext;
}

/**
 * Returns true when the object declares at least one validation rule whose
 * correct evaluation needs the prior record (so the engine knows whether the
 * extra fetch on the update path is worth it).
 */
export function needsPriorRecord(
  objectSchema: { validations?: unknown[]; fields?: Record<string, ConditionalFieldDef> } | undefined | null,
): boolean {
  const rules = objectSchema?.validations;
  const ruleNeeds = Array.isArray(rules) && rules.some((r) => ruleNeedsPrior(r));
  // [#18682] A rule that reads ONE HOP through a reference field needs the
  // prior row too, and for a reason the `previous`-reading rules do not share:
  // the hop is taken from the foreign KEY, and a PATCH that does not touch that
  // key does not carry it. Without the prior row the engine has no id to
  // resolve, the related field arrives absent, and the rule faults and rejects
  // a write it should have accepted. Counting it here is what keeps the bulk
  // path's no-prior branch unreachable for such an object — the same argument
  // #4977 makes for `parent`, which is bound only on the per-row branch.
  const traverses = collectPredicateRelationships(objectSchema).size > 0;
  return !!(ruleNeeds || traverses || fieldsNeedPrior(objectSchema?.fields));
}

/**
 * [#18682] The reference fields an object's PREDICATE rules read one hop
 * through, and the related fields they name on each — everything the engine
 * must preload before evaluating this object's validation rules, and nothing
 * more.
 *
 * Returns an empty map when no rule traverses anything, which is the common
 * case and is what lets the engine skip the extra read entirely: the N+1 bound
 * is "one hop, only the named fields, only when a rule asks".
 *
 * ## Scope: `script` / `cross_field`, and a `conditional`'s `when`, at any depth
 *
 * These are the predicates {@link checkPredicate} and {@link checkConditional}
 * evaluate, and they are fail-CLOSED (#4649) — the one policy under which a
 * rule that cannot be evaluated refuses the write instead of waving it
 * through. A `when` is collected beside the rules it wraps (#24512): it is
 * evaluated on the same per-predicate scope, so a `when` reading through a
 * reference picks its branch on the related row. The field-level `requiredWhen` /
 * `readonlyWhen` / option `visibleWhen` predicates are deliberately NOT
 * collected here: this capability hydrates for a rule whose refusal is the
 * point, and the field level is not hydrated at all — a field predicate that
 * reads through a reference faults, and since ADR-0137 D2 that fault REFUSES
 * the write with a sentence saying so ({@link unevaluableFieldRuleError}).
 * Hydrating them is a capability of its own, not a consequence of D2.
 *
 * ## Only REFERENCE-typed fields
 *
 * Judged with the spec's own `REFERENCE_VALUE_TYPES` through
 * {@link referenceTargetOf}, the same arbiter the `$expand` gate and the engine
 * already ask, so "what does this field point at" cannot answer differently
 * here than it does one layer down. `record.address.city` on an object-valued
 * field is left alone — it traverses today and keeps traversing.
 */
export function collectPredicateRelationships(
  objectSchema: { validations?: unknown[]; fields?: Record<string, ConditionalFieldDef> } | undefined | null,
): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const rules = objectSchema?.validations;
  if (!Array.isArray(rules) || rules.length === 0) return out;
  const fields = objectSchema?.fields;
  if (!fields) return out;

  const addFrom = (cond: unknown): void => { addReferenceTraversals(out, cond, fields); };

  const visit = (rule: unknown, depth: number): void => {
    if (!rule || typeof rule !== 'object' || depth > 8) return;
    const r = rule as { type?: unknown; condition?: unknown; when?: unknown; then?: unknown; otherwise?: unknown };
    if (r.type === 'script' || r.type === 'cross_field') addFrom(r.condition);
    // [#24512] A `conditional`'s own `when` is a predicate `checkConditional`
    // evaluates on the same hydrated scope `checkPredicate` gives a condition,
    // so its hops are preloaded too — at every depth, as the wrapped rules are.
    if (r.type === 'conditional') {
      addFrom(r.when);
      visit(r.then, depth + 1);
      visit(r.otherwise, depth + 1);
    }
  };
  for (const rule of rules) visit(rule, 0);
  return out;
}

/**
 * [#18682 / #24197] The CEL source of an authored expression slot, or
 * `undefined` when it is not CEL. The DIALECT is checked, not assumed: a
 * `template` or `js` source that happens to parse as CEL would otherwise be
 * analysed and hydrated, and the hop list would describe an expression no CEL
 * engine ever evaluates. A bare string is CEL by the envelope's own default.
 */
function celSourceOfSlot(cond: unknown): string | undefined {
  if (cond && typeof cond === 'object' && (cond as Expression).dialect !== undefined
      && (cond as Expression).dialect !== 'cel') return undefined;
  const source = typeof cond === 'string'
    ? cond
    : (cond && typeof cond === 'object' ? (cond as Expression).source : undefined);
  return typeof source === 'string' && source ? source : undefined;
}

/**
 * [#18682] Fold the one-hop reads `cond` takes through REFERENCE fields into
 * `out` (reference field → the related fields named on it). The one judgement
 * behind both seams that preload a hop: {@link collectPredicateRelationships}
 * for validation rules and {@link collectReferenceTraversals} for formula
 * fields (#24197), so "which hops does this expression take" cannot answer
 * differently for the two.
 */
function addReferenceTraversals(
  out: Map<string, Set<string>>,
  cond: unknown,
  fields: Record<string, ConditionalFieldDef>,
): void {
  const source = celSourceOfSlot(cond);
  if (!source) return;
  const analysis = analysisFor(source);
  if (!analysis) return;
  for (const [field, related] of analysis.traversals) {
    // `referenceTargetOf` answers undefined for a non-reference field AND for
    // a reference field naming no target — both mean "nothing to preload".
    if (!referenceTargetOf(fields[field])) continue;
    let set = out.get(field);
    if (!set) out.set(field, (set = new Set()));
    for (const name of related) set.add(name);
  }
}

/**
 * [#24197] The reference fields `expressions` read ONE hop through, and the
 * related fields each names — {@link collectPredicateRelationships}' judgement
 * for an arbitrary set of expressions, which the engine's formula read path
 * asks of one formula field at a time (see `planFormulaProjection`).
 *
 * Empty for an expression that traverses nothing, which is the common case and
 * what lets a formula read skip the related read entirely.
 */
export function collectReferenceTraversals(
  expressions: Iterable<unknown>,
  fields: Record<string, ConditionalFieldDef> | undefined | null,
): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  if (!fields) return out;
  for (const expression of expressions) addReferenceTraversals(out, expression, fields);
  return out;
}

/**
 * [#24197] The traversal conflicts in one authored expression — the shapes a
 * one-hop preload cannot serve (a second hop; a reference read both through
 * and as a value) — judged against `fields` by the same `referenceTargetOf`
 * arbiter {@link resolveTraversalScope} asks, and worded for `subject`.
 *
 * The engine's formula read path asks it at planning time, so a formula the
 * lint would refuse also reads `null` WITH a reason at run time — metadata
 * that never met the lint (Studio, `sys_metadata`, an agent) included.
 */
export function referenceTraversalConflicts(
  expression: unknown,
  fields: Record<string, ConditionalFieldDef> | undefined | null,
  subject: TraversalSubject,
): TraversalConflict[] {
  const source = celSourceOfSlot(expression);
  if (!source) return [];
  const analysis = analysisFor(source);
  if (!analysis || (analysis.traversals.size === 0 && analysis.multiHopFields.size === 0)) return [];
  return findTraversalConflicts(analysis, (field) => !!referenceTargetOf(fields?.[field]), DEFAULT_TRAVERSAL_ROOT, subject);
}

/**
 * The master-detail header a `parent`-scoped predicate reads (#4889). `null`
 * means "this operation could not resolve one" — which is NOT the same as
 * "there is none to read": see {@link isReadonlyWhenLocked} for why the two
 * resolve to opposite verdicts.
 */
export type ParentBinding = Record<string, unknown> | null | undefined;

/**
 * [#18682] The reasons do NOT collapse: each names itself in
 * the refusal, because "there is no parent" and "that column does not exist"
 * send an author to different repairs.
 */
export type RelatedUnavailableReason =
  /** The record stores no reference — the FK is null/empty, so there is no row. */
  | 'no-reference'
  /** The related read failed, or — for a related object no organization wall scopes — the caller's own read does not return the row. */
  | 'unreadable'
  /**
   * The predicate names a column the RELATED object does not declare. A real
   * authoring fault, and deliberately distinct from a column that exists and is
   * empty: the latter evaluates as `null`, this one refuses.
   */
  | 'undeclared-field'
  /** A reference is stored but the related record was not found. */
  | 'unresolved';

/**
 * [#18682] What the engine resolved for ONE reference field a predicate reads
 * through.
 *
 * ⭐ Why this is a discriminated record and not just `row | null`: the verdict
 * must be decided by the ENGINE, BEFORE evaluation, and it must not depend on
 * which CEL operator the author happened to write. Handing CEL an absent key
 * delegates the verdict to key-absence semantics, and `has(...)`, `.?` and
 * `orValue(...)` all read an absent key as an ordinary `false`/default — so a
 * genuine fault would quietly stop the rule firing. The engine therefore says
 * WHY a row is unusable and {@link checkPredicate} turns that into a refusal,
 * rather than letting the expression discover it.
 *
 * It also separates the two absences #6457 taught us to keep apart: a column the
 * related object DECLARES but which is empty is materialised to `null` on `row`
 * (so the predicate evaluates), while a column it does not declare makes the
 * binding unavailable (so the predicate refuses). Before this split both arrived
 * as "the key is missing" and the verdict depended on which columns a driver
 * happened to echo.
 *
 * ⚠️ The related row is read under SYSTEM authority — a validation rule's output
 * is a pass/fail the system enforces, not data handed to the caller. The read is
 * bounded by its PROJECTION (only the columns the predicate names, intersected
 * with the related object's declared fields) and, on a related object no
 * organization wall scopes, by the ROWS the own read of a caller that is not
 * system returns. ⛔ This
 * applies to validation rules alone; RLS and UI predicates are out of the
 * capability entirely.
 */
export interface RelatedFieldBinding {
  /** The object this reference field points at — named in the refusal text. */
  readonly object: string;
  /**
   * The related row, materialised to `null` over the declared fields the
   * predicate names. Present iff the row is usable.
   */
  readonly row?: Record<string, unknown>;
  /** Why `row` is absent. Present iff `row` is absent. */
  readonly unavailable?: RelatedUnavailableReason;
  /**
   * The named fields the related object does not declare. [#24468] Judged per
   * RULE, never per reference: a rule naming one of them has no verdict and
   * refuses, naming only its own; a rule naming none is judged on `row` (or
   * `unavailable`) as if no other rule read through this reference. With no
   * declared column left to read, `unavailable` is `undeclared-field`.
   */
  readonly undeclaredFields?: readonly string[];
}

/** Reference FIELD name → what the engine resolved for it. */
export type RelatedRecordBinding = Readonly<Record<string, RelatedFieldBinding>>;

/**
 * [#20006] Why a write resolved no related record: it is the cleanup UPDATE a
 * delete issues to clear a reference to the record being deleted.
 *
 * `ObjectQL.cascadeDeleteRelations` clears each `set_null` reference with an
 * UPDATE of the referencing record, and that UPDATE resolves NO related record
 * for a traversing rule (see `resolvePredicateRelated` for why). A rule that
 * reads through a reference can therefore fault there and refuse the cleanup,
 * which refuses the delete. That refusal stands — fail-closed. What this
 * carries is what its TEXT must name: the delete, and the reference it clears.
 *
 * ⛔ Package-internal, and deliberately not a key of the public
 * {@link RelatedRecordBinding} or {@link EvaluateRulesOptions}: it rides a
 * binding only {@link referentialClearBinding} mints, so no caller of
 * `evaluateValidationRules` can express it.
 */
export interface ReferentialClearCause {
  /** The object whose record is being deleted. */
  readonly object: string;
  /** That record's id. */
  readonly id: string;
  /** The object whose reference the delete clears — the one carrying the rule. */
  readonly referencingObject: string;
  /** [#44987] That object's declared label, for the sentence the deleting person reads. */
  readonly referencingObjectLabel?: string;
  /** The reference field the delete clears. */
  readonly field: string;
}

const referentialClearCauses = new WeakMap<object, ReferentialClearCause>();

/**
 * [#20006] The `related` binding for a delete's reference cleanup. It is EMPTY:
 * the cleanup still resolves nothing, so every rule is evaluated against exactly
 * the record it was evaluated against before, and the set of cleanups refused
 * does not move. It only remembers WHY, for {@link checkPredicate} to say when a
 * traversing rule faults.
 */
export function referentialClearBinding(cause: ReferentialClearCause): RelatedRecordBinding {
  const binding: RelatedRecordBinding = Object.freeze({});
  referentialClearCauses.set(binding, Object.freeze({ ...cause }));
  return binding;
}

/**
 * The two CEL roots a field `readonlyWhen` predicate reads — `record` (the
 * prior row overlaid with the PATCH) and `previous` — made TOTAL over the
 * object's DECLARED fields (#4953).
 *
 * ## Why this seam had to join the other two
 *
 * `materializeDeclaredFields` existed since #1871/#4649 and was wired into
 * exactly two evaluation seams: {@link evaluateValidationRules} (object rules,
 * field `requiredWhen`, option `visibleWhen`) and the declarative hook
 * `condition`s in `hook-wrappers.ts`. `readonlyWhen` — declared on the SAME
 * field as `requiredWhen`, evaluated by THIS module, one function away — merged
 * `{ ...previous, ...data }` and evaluated it raw. So one field's two
 * predicates disagreed about what "the record" contains: ``requiredWhen:
 * P`record.b != null` `` was a working guard while ``readonlyWhen:
 * P`record.b != null` `` on the same field faulted whenever the driver did not
 * return `b` — and a faulting `readonlyWhen` was fail-OPEN then, so the field
 * the author declared frozen was written. Whether it was written depended on which
 * columns a driver happened to echo back, which is not something an author can
 * see or control (#4953; maintainer ruling 2026-08-06: the SERVER seams are
 * unified, the cross-process ones are deferred).
 *
 * The `parent` root is deliberately NOT materialised here. #4889 owns that
 * binding's semantics — an ABSENT `parent` is the signal that makes the
 * unbound-root branch of {@link isReadonlyWhenLocked} reachable, and the header
 * is a row of a DIFFERENT object whose declared fields this function does not
 * have.
 *
 * [#6457] That last clause is why the header IS materialised — just not here.
 * A RESOLVED-but-sparse header reproduced this same trap one root over (the
 * fault is `No such key`, not `Unknown variable`, because `parent` IS bound ⇒
 * ordinary fail-OPEN ⇒ the declared lock is let through), and the fix went to
 * the only place holding both the master's schema and the just-read header:
 * `ObjectQL.resolveMasterDetailParent(s)` (`engine.ts#materializeParentHeader`),
 * which serves this seam and the `requiredWhen` one below from one resolution.
 * This function's own contract is unchanged — hand it a sparse header and its
 * predicate still faults (which, since ADR-0137 D2, refuses the write) — and
 * the ABSENT-parent signal above is untouched, because
 * materialisation is only ever applied to a header row that EXISTS.
 *
 * ## Consequences, both directions (measured, not asserted)
 *
 * A total record makes a predicate that used to fault evaluate for real, so
 * verdicts move — the point of the change, and in both directions:
 *
 *  - ``record.b == null`` / ``record.b != null`` / ``previous.b == null`` on a
 *    row the driver returned without `b`: fault → fail-open → the change was
 *    WRITTEN. Now they evaluate, and a TRUE predicate strips the change. This
 *    is enforcement being restored, and it is the direction the ruling asked
 *    for.
 *  - ``has(record.b)`` becomes uniformly TRUE and ``!has(record.b)`` uniformly
 *    FALSE for a DECLARED field, because a materialised `null` is a present key
 *    holding null (CEL's own rule). A ``readonlyWhen: !has(record.b)`` that
 *    used to lock the field therefore stops locking it. That is the same
 *    consequence #4649 documented for the validation seam and
 *    `declared-fields.ts` states as the contract — `has()` guards against an
 *    UNDECLARED key, not against an empty value; test emptiness with
 *    `!= null`. Pinned by test in both spellings so this is a recorded
 *    consequence rather than a discovery.
 *
 * Ordering comparisons still fault over a total record (`null < null` is `no
 * such overload`), so the fault branch is not dead — the very reason
 * `@objectstack/lint`'s null-guard gate exists. Since ADR-0137 D2 that branch
 * refuses the write rather than letting the change through.
 *
 * ## Only materialise when the persisted state is IN HAND
 *
 * Same rule {@link evaluateValidationRules} applies with its `groundTruth`
 * flag, and the reason `declared-fields.ts` states: defaulting a declared field
 * to `null` when the prior row was NOT read does not materialise an absent
 * value, it FABRICATES one that contradicts the stored row. `previous` absent
 * (never fetched, or a single-id update whose row is gone) therefore leaves
 * both bindings exactly as they were. The engine reads the prior row whenever
 * the object declares a `readonlyWhen` field ({@link needsPriorRecord} →
 * `fieldsNeedPrior`), so the materialised branch is the normal one. INSERT is
 * exempt from the strip entirely (`engine.ts`), so unlike the validation seam
 * there is no insert case to answer here.
 */
function readonlyWhenBindings(
  data: Readonly<Record<string, unknown>>,
  prior: Record<string, unknown> | undefined | null,
  fields: Record<string, ConditionalFieldDef>,
): { merged: Record<string, unknown>; previous: Record<string, unknown> | undefined } {
  const previous = prior ?? undefined;
  const merged: Record<string, unknown> = { ...(previous ?? {}), ...data };
  if (!previous) return { merged, previous };
  return {
    merged: materializeDeclaredFields(merged, fields),
    // COPIED before materialising: the caller's object is the engine's
    // `hookContext.previous`, which after-hooks observe — it must not gain
    // materialised nulls (the same copy `evaluateValidationRules` makes).
    previous: materializeDeclaredFields({ ...previous }, fields),
  };
}

/**
 * Options shared by the single-id and bulk `readonlyWhen` strips.
 *
 * ## `supplied` — the key discipline, and why the lock survives it (#9107)
 *
 * The conditional strip runs AFTER the before-phase hooks, so by the time it
 * looks at a key, "the caller wrote this" and "this key is in the payload" are
 * two different facts. Until #9107 only the second was asked, and — unlike the
 * static `readonly` strip, which has had the discipline since #5591 — the
 * conditional one had no `isSystem` exemption either. A field locked by a TRUE
 * predicate therefore had NO server-side write path at all: a `beforeUpdate`
 * hook computed it and the strip deleted the computation; a cron or plugin
 * wrote it with `{ context: { isSystem: true } }` and the strip deleted that
 * too. The derived-field pattern and a conditional form lock could not coexist
 * on one field, and the failure was silent behind an HTTP 200 (the measured
 * downstream shape: a hook-derived maintenance date that never moved, feeding a
 * scheduler that regenerated the same plan on every scan).
 *
 * So `supplied` is the CALLER's payload as snapshotted at ENGINE ENTRY, before
 * any middleware or hook ran, and a key is judged only when it is still the
 * caller's — a two-part test, spelled out in {@link isCallerSuppliedValue}:
 *
 *  1. the key is an OWN property of `supplied` (a key a hook ADDED is not), and
 *  2. the payload still holds the caller's VALUE by `Object.is` (a key a hook
 *     OVERWROTE now carries a platform value, not a forgery).
 *
 * `stripReadonlyFields` began with those same two parts and NO LONGER HAS THEM:
 * #14088 gave it a hook-write RECORD, asked ahead of part 2. This seam keeps
 * value equality — a deliberate, lock-motivated divergence (#14259), argued
 * where the test itself lives ({@link isCallerSuppliedValue}).
 *
 * ⚠️ **This does not weaken the lock at the API boundary, and the reason is
 * that a caller cannot reach the exempt side of either test.** To be treated as
 * hook-written, a value must differ from what arrived at engine entry — which
 * only server code can arrange. A client that echoes the locked key back does
 * not launder it: either no hook touched it (test 2 holds, it is stripped) or a
 * hook overwrote it (the value that persists is the HOOK's, and the client's is
 * gone regardless). What changed is who may write the column — the server's own
 * trusted hooks — not whether a caller may. `isSystem` is deliberately still NOT
 * an exemption here: a state lock that any system-context write could bypass
 * would not be a state lock (#4889's frozen paid-invoice lines are built on it).
 *
 * ABSENT `supplied` means "treat the whole payload as caller-supplied" — the
 * pre-#9107 behaviour, and the fail-SAFE default: a call site that has no entry
 * snapshot to offer cannot tell a hook write from a forgery, and must assume the
 * forgery. Forgetting to pass it can only over-strip, never open a lock.
 */
interface ReadonlyWhenStripOptions {
  /**
   * The caller's payload as it arrived at engine entry — before middleware and
   * before the before-phase hooks. Omit to judge every key in the payload.
   */
  supplied?: Readonly<Record<string, unknown>>;
  /**
   * [ADR-0053 item 6] The write's reference time zone, as
   * {@link EvaluateRulesOptions.timezone}: a lock and a rule on one record
   * name the same `today()`. Absent, the UTC day.
   */
  timezone?: string;
  /**
   * [#19887] The payload the write STORES once the static `readonly` strip,
   * which runs after this one, has taken its keys back out. The `record`
   * binding is built from this view over the prior row; the keys judged, the
   * authorship test and the returned payload stay `data`'s, so only what a
   * predicate READS moves.
   *
   * Built from `data` instead, the binding still held a value a caller forged
   * for a statically `readonly` field: `amount` locked by `record.status ==
   * 'closed'` was judged against a forged `status: 'open'`, the static strip
   * then removed that `status`, and the closed row committed with its locked
   * amount rewritten.
   *
   * ⚠️ Unlike `supplied`, omitting this is NOT fail-safe: the view is then
   * `data`, which is right only when nothing downstream takes a key back out.
   * Every engine call site passes it.
   */
  stored?: Readonly<Record<string, unknown>>;
  /**
   * [#19911] Take only this key, while every judged key is still judged with
   * it, so its verdict is settled together with theirs
   * ({@link settleReadonlyWhenDrops}). The engine's master-detail settlement
   * judges the FK's own lock ahead of the rest; judged alone, the FK's
   * predicate read every other key's incoming value, including one the rest's
   * own locks then took back out. The key is spoken about (its warnings
   * and the strip's line) only when it is taken: a key left standing is judged
   * again, with the rest, by the strip that follows. Omit to take every key
   * that locks.
   */
  only?: string;
  /**
   * The `set_null` delete walk's clear of a reference, which this strip does
   * not judge ({@link ReferentialClearExemption}). Omit on every other write.
   */
  referentialClear?: ReferentialClearExemption;
  /**
   * The master-detail header a REPOINT leaves, for {@link stripReadonlyWhenFields}
   * (ADR-0058, #4889 addendum, as amended 2026-12-16): a `parent`-scoped lock
   * is judged under the header the row leaves AND the header it lands on, and
   * holds when it is TRUE under either. `undefined` when the write leaves no
   * header (no repoint, or a row that hung off none); `null` when the header
   * it leaves is unknown to the caller, which holds the lock as an unbound
   * `parent` does. See {@link isReadonlyWhenLocked}.
   */
  leftParent?: ParentBinding;
  /**
   * The bulk twin of `leftParent`, per matched row, for
   * {@link stripReadonlyWhenFieldsMulti}; the same three answers per row.
   */
  leftParentForRow?: (row: Record<string, unknown> | undefined) => ParentBinding;
}

/**
 * The one key an UPDATE's read-only strips leave to the engine's referential
 * integrity: the lookup the `set_null` delete walk is clearing on this row, at
 * the value the walk wrote — `null`, or on a `multiple: true` lookup the member
 * list without the deleted id — or the lookup the recycle-bin restore re-links
 * (ADR-0148 D2), at the value it writes back, and that re-link's undo.
 *
 * Deleting a record makes the engine clear every optional lookup pointing at
 * it. That UPDATE runs under the CALLER's context (never `isSystem`, whose
 * exemption is total), so a `readonly` or `readonlyWhen`-locked lookup — the
 * normal shape for a stamp a system writes — was stripped as if the caller had
 * forged it: the delete answered 200, the strip logged that the value was
 * DROPPED, and every holder kept the deleted row's id.
 *
 * Without the restore half, a readonly reference the delete cleared stayed
 * null after a restore — the re-link runs under the caller's context too —
 * while the restore counted it as re-linked.
 *
 * Narrow on three sides, each pinned in `engine-set-null-readonly-lookup-clear.test.ts`:
 *  - only `update()` builds it, and only from the engine's module-private option
 *    (`REFERENTIAL_CLEAR_OPTION` in `engine-top-level.ts`) on the by-id write
 *    of the row the delete walk or the restore named — never from the context, so a caller carrying
 *    the operation-private `__referentialFieldClear` marker gains nothing;
 *  - only `field`: every other read-only key in the same payload is stripped,
 *    logged, reported and refused under `strictReadonlyWrites` as before;
 *  - only while the key still holds `value` (by `Object.is`, the value the
 *    write received): the same key holding anything else is judged as before.
 */
export interface ReferentialClearExemption {
  readonly field: string;
  readonly value: unknown;
}

/** Is `name` the walk's referential clear, still at the value the walk wrote? */
function isReferentialClear(
  data: Readonly<Record<string, unknown>>,
  name: string,
  exemption: ReferentialClearExemption | undefined,
): boolean {
  return exemption !== undefined
    && name === exemption.field
    && Object.prototype.hasOwnProperty.call(data, name)
    && Object.is(data[name], exemption.value);
}

/**
 * Is this key still the CALLER's to be judged? (#9107 — see
 * {@link ReadonlyWhenStripOptions}.) Shared by the single-id and bulk strips so
 * those two can never disagree about what "caller-supplied" means.
 *
 * ## ⚠️ It is NOT the same test as {@link stripReadonlyFields}' any more (#14259)
 *
 * It once was, and this docblock said so. #14088 moved that one off value
 * equality onto a RECORD of the keys the before-phase hook chain actually
 * assigned (`options.hookWrittenKeys`), and commit 00ff228fe did the same to the
 * insert-side {@link stripRuntimeOwnedFields}. This predicate deliberately
 * stayed behind. The divergence is not drift, and it is not a port nobody got
 * to — it is decided by what each face GUARDS:
 *
 *  - **The static face** ({@link stripReadonlyFields} and its insert-side twin)
 *    guards an author-declared `readonly` or a runtime-owned COLUMN. Hook
 *    authorship is precisely the exemption it means to grant, so "the chain
 *    assigned this key" is the right evidence for it, and value equality was
 *    only ever a proxy for it — a proxy that collapses *the hook deliberately
 *    wrote the value the caller also sent* into *the hook never touched it*.
 *  - **The lock face** (this predicate, behind {@link stripReadonlyWhenFields}
 *    and {@link stripReadonlyWhenFieldsMulti}) guards a `readonlyWhen` STATE
 *    lock, whose entire guarantee is that NO caller write survives a TRUE
 *    predicate (#4889's frozen paid-invoice lines). A record of assignments is
 *    blind to the value by design — that blindness is what makes it correct on
 *    the static face — so here it would let an innocuous before-phase line
 *    spelled `data.x = data.x`, or a normalisation that is the identity for
 *    canonical input, hand the CALLER's own value hook ownership and silently
 *    unlock the lock. Measured, not feared: threading the record into this
 *    predicate turned the #9107 pin `LOCK 3b` red.
 *
 * So on a `readonlyWhen` lock a hook assignment that writes back the value
 * already on the key **is not a hook write**: the caller's value is stripped,
 * with the existing warning and the same `onFieldsDropped` /
 * `strictReadonlyWrites` reporting. The residual is accepted and recorded
 * rather than hidden — a hook that genuinely DERIVES a locked field loses its
 * write when the caller echoed the identical value. No instance of that exists
 * in the tree; the shape that would buy a repair is hook ownership declared as
 * an act on the hook context, which both faces would then read.
 *
 * Each face carries a measurement pin, written to be read side by side:
 *  - static face — `MEASURED: a lone self-assigning hook leaves the CALLER
 *    value on the key` in `engine-readonly-strip-caller-values.test.ts`
 *    (update side) and `engine-hook-provenance-sibling-seams.test.ts` (insert);
 *  - lock face — `LOCK 3b` in `engine-readonly-when-derived-writes.test.ts`,
 *    which pins the OPPOSITE verdict on the same hook spelling.
 *
 * Both record what IS. Reversing this ruling inverts them; it never deletes
 * them.
 */
function isCallerSuppliedValue(
  data: Record<string, unknown>,
  supplied: Readonly<Record<string, unknown>>,
  name: string,
): boolean {
  // Own-property, never `in`: a field name is `^[a-z_][a-z0-9_]*$`, which
  // admits `constructor` / `valueOf` — inherited from `Object.prototype` on any
  // plain snapshot, so `in` would call a hook stamp caller-supplied and strip
  // it (the trap #5591 names on the static strip, one function over).
  if (!Object.prototype.hasOwnProperty.call(supplied, name)) return false;
  // ...and it must still BE the caller's value. `Object.is`, not `===`, on
  // purpose: `===` reports NaN !== NaN, which would read a caller-forged NaN as
  // "a hook rewrote it" and KEEP the forgery — the one input where the loose
  // operator inverts the verdict.
  return Object.is(data[name], supplied[name]);
}

/**
 * Strip fields whose `readonlyWhen` CEL predicate is TRUE for the (merged)
 * record, or for the stored record before the write ({@link isReadonlyWhenLocked}),
 * from an UPDATE payload — the field is locked, so an incoming change is
 * ignored (the persisted value is kept) rather than rejected. Returns the same
 * object when nothing is locked, else a shallow copy with the locked keys
 * removed.
 *
 * Only keys the CALLER supplied at engine entry are judged (#9107) — a value a
 * hook derived or overwrote is a server value and survives. See
 * {@link ReadonlyWhenStripOptions} for the two-part test and for why the lock
 * at the API boundary is unchanged by it.
 *
 * `parent` (#4889) is the master-detail header row, bound for a detail object
 * so a `parent.<field>` predicate — the documented "once the header invoice is
 * Paid, its lines are frozen" lock — evaluates here and not only in the client
 * grid. The engine resolves it (it owns the driver) and passes it in; pass
 * `undefined` when the object is not a detail or the payload's predicates never
 * name `parent`, and the binding is simply absent.
 *
 * A predicate that faults REFUSES the write — a `ValidationError` naming the
 * field and the rule, thrown before anything is persisted (ADR-0137 D2) —
 * EXCEPT when the fault is an unbound scope root, which holds the lock (#4889).
 * See {@link isReadonlyWhenLocked}.
 *
 * The `record` / `previous` bindings are TOTAL over the object's declared
 * fields (#4953) — see {@link readonlyWhenBindings}. `record` is the payload
 * the write STORES over the prior row (`options.stored`, #19887), so a
 * predicate never reads a value the static `readonly` strip takes back out;
 * and since #19911 a value this strip takes back out can no longer unlock a
 * lock ({@link settleReadonlyWhenDrops}, which says where it can still
 * over-lock).
 */
export function stripReadonlyWhenFields(
  objectSchema: { fields?: Record<string, ConditionalFieldDef> } | undefined | null,
  data: Record<string, unknown> | undefined | null,
  previous: Record<string, unknown> | undefined | null,
  logger?: EvaluateRulesOptions['logger'],
  parent?: ParentBinding,
  options?: ReadonlyWhenStripOptions,
): Record<string, unknown> | undefined | null {
  const fields = objectSchema?.fields;
  if (!fields || !data) return data;
  const supplied = options?.supplied ?? data;
  const stored = options?.stored ?? data;
  const judged = judgedReadonlyWhenKeys(fields, data, supplied, options?.referentialClear);
  if (judged.length === 0 || !judgesOnly(judged, options?.only)) return data;
  const settled = settleOrRefuse(logger, () => settleReadonlyWhenDrops(
    readonlyWhenLockGroups(fields, judged),
    (dropped) => readonlyWhenBindings(withoutKeys(stored, dropped), previous, fields),
    (name, view, warn) => isReadonlyWhenLocked(fields[name]!, view.merged, view.previous, name, options?.timezone, { warn }, parent, fields, options?.leftParent),
  ));
  return applyReadonlyWhenDrops(data, judged, settled, options?.only, logger, (name) =>
    `Field '${name}' is read-only (readonlyWhen) — ignoring incoming change`,
  );
}

/**
 * [#19911] The keys the conditional strip JUDGES: every field in the payload
 * that declares a `readonlyWhen` and still holds the caller's value (#9107,
 * {@link isCallerSuppliedValue}) — in declaration order, which is the order
 * the strips have always evaluated, warned and reported in.
 */
function judgedReadonlyWhenKeys(
  fields: Record<string, ConditionalFieldDef>,
  data: Record<string, unknown>,
  supplied: Readonly<Record<string, unknown>>,
  referentialClear?: ReferentialClearExemption,
): string[] {
  const judged: string[] = [];
  for (const [name, def] of Object.entries(fields)) {
    if (!def?.readonlyWhen || !(name in data)) continue;
    // The delete walk's clear of a reference to a row that no longer exists is
    // not a change a state lock guards: keeping it locked keeps a dangling id
    // (see ReferentialClearExemption). Not judged, so not taken and not warned
    // about; every other locked key is judged as before.
    if (isReferentialClear(data, name, referentialClear)) continue;
    // [#9107] Asked BEFORE any predicate runs, not after: a hook-written value
    // is not this strip's business at all, so there is nothing to evaluate and
    // nothing to warn about — including the unbound-root LOCKED branch, whose
    // fail-CLOSED verdict exists to protect against an unjudgeable CALLER write.
    if (!isCallerSuppliedValue(data, supplied, name)) continue;
    judged.push(name);
  }
  return judged;
}

/**
 * [#19911] Is `only` (when given) among the keys judged? When it is not — no
 * `readonlyWhen`, absent, or no longer the caller's — the strip has nothing to
 * take, and returns before judging the rest just to read their verdicts.
 */
function judgesOnly(judged: readonly string[], only: string | undefined): boolean {
  return only === undefined || judged.includes(only);
}

/** `data` without `keys`, as a copy; `data` itself when there is none to take. */
function withoutKeys(
  data: Readonly<Record<string, unknown>>,
  keys: ReadonlySet<string>,
): Readonly<Record<string, unknown>> {
  if (keys.size === 0) return data;
  const out: Record<string, unknown> = { ...data };
  for (const key of keys) delete out[key];
  return out;
}

/**
 * [#19911] Which judged keys the conditional strip drops — so that a value
 * another lock in the same strip takes back out can never unlock a lock, and,
 * [#19927] [#19929] so that no key outside a cycle of the locks' reads of one
 * another is dropped while it is unlocked on the row the write stores.
 *
 * ## Why one pass was not enough
 *
 * Every predicate read ONE `record` view, built before any lock was judged —
 * so it still held every value the pass itself went on to drop. With `status`
 * locked by `previous.status == 'closed'` and `amount` by `record.status ==
 * 'closed'`, `update(c1, { status: 'open', amount: 999 })` on a closed row
 * dropped `status` and judged `amount` against the dropped `'open'`: the row
 * stayed closed and its locked amount was rewritten. The same mechanism locks
 * instead of opening when the dropped value is the one that would lock: with
 * `status` frozen by `previous.frozen == true`, `update(r, { status:
 * 'closed', amount: 999 })` dropped `status` and then `amount` too, judged
 * against a `'closed'` the row never took. `stored` (#19887) closed the static
 * strip's twin of both; this is the conditional strip's own.
 *
 * ## The rule: never open a lock, then agree with the stored row
 *
 * A key is judged with its OWN incoming value (a lock that reads its own field
 * judges the write) and every OTHER dropped key reverted to the prior row's
 * value. A drop set is EXACT when every key it drops is locked, and every key
 * it keeps is unlocked, on that view: judging every key against an exact set
 * gives back the set itself.
 *
 * A key's verdict moves only with the drops of the keys its predicate reads
 * through `record`, so the keys are settled in `groups`
 * ({@link readonlyWhenLockGroups}): the keys that read each other in a cycle
 * form one group, every other key is a group of its own, and each group comes
 * after every group whose keys it reads. A group is judged against the drops
 * of the groups before it, which by then are final:
 *
 *  - A group of one key is judged once.
 *  - A cycle's group is settled in two steps.
 *    ① A monotone fixpoint. Judge every key of the group; drop the ones that
 *      lock; re-judge the rest with those reverted; repeat until a pass locks
 *      nothing new. Drops only grow, so it ends (one pass per key at most),
 *      and every key it keeps is unlocked on the row it stores: it never
 *      opens a lock.
 *    ② A release iteration. A key ① dropped but that is unlocked on ①'s row
 *      was locked by a value a later pass reverted. Every such key is
 *      released at once; then every key of the group is judged against that
 *      set, the keys that lock are the next set, and so on until a set gives
 *      back itself. That set is exact and is the group's answer. After m + 1
 *      sets (m keys in the group) the iteration stops, and ①'s answer stands
 *      for the group.
 *
 * [#19929] Until the groups, ① and ② ran once over EVERY judged key, so a
 * cycle whose ② did not settle made ①'s larger set stand for the whole
 * update: the #19927 cascade below, written in the same update as the first
 * cycle below, lost `x`, which is in no cycle and unlocked on the row the
 * write stores.
 *
 * What that guarantees:
 *  - No lock opens. A group's answer is ①'s set or a set that gave back
 *    itself; either keeps only keys unlocked on the view it was judged
 *    against, and every key a group reads is decided before it, so on the
 *    fields its keys read that view is the row the write stores.
 *  - A key in no cycle is dropped exactly when its lock is TRUE on the row
 *    the write stores: it is judged once, after every key it reads. The
 *    #19927 cascade — `c` locked by `previous.c == 'L'`, `x` by `record.c ==
 *    'open'`, `y` by `record.x == 'xv'`, a write setting all three on a row
 *    with `c: 'L'` — judges `c` (locked), then `x` against the `c` the row
 *    keeps (unlocked), then `y` against the `x` it takes (locked): `{c, y}`.
 *  - A cycle can have no exact set, one, or several. With none, no set gives
 *    back itself and ①'s larger drop set stands for the cycle's keys: the
 *    fail-safe direction, where a lock that cannot be settled is not waived
 *    (#4889's frozen lines depend on that). `a` locked by `record.b == 'x'`,
 *    `b` by `record.a == 'old_a'`, a write setting both, is one. With
 *    several, the answer is the one ② reaches, or ①'s when it reaches none:
 *    `a` locked by `record.b == 'new_b'` and `b` by `record.a == 'new_a'`, a
 *    write setting both, has `{a}` and `{b}`; ② alternates between `{}` and
 *    `{a, b}`, and ①'s `{a, b}` stands. Only the cycle's own keys fall back:
 *    a key the cycle reads was settled before it, and a key that reads the
 *    cycle is judged after it, against the drops the row then keeps.
 *  - No order matters: the groups and their order follow from the reads, and
 *    each step judges every key of a group against one set, so field
 *    declaration order and payload key order cannot move the answer.
 *  - A cycle's exact set need not lie inside its ①'s: a key ① kept can lock
 *    once another key is released, and the exact set drops it.
 *  - Each claim is about the views this function is handed. The engine's
 *    master-detail settlement judges the FK here against the header it NAMES
 *    and, when the FK does not land, judges the rest against the header the
 *    row KEEPS (#19853): an FK dropped that way can be unlocked on the row the
 *    write stores, as it could before #19927.
 *
 * Cost, counted in key judgements (a bulk write judges each over its matched
 * rows): one per key in no cycle; for a cycle of m keys, at most m(m + 1) / 2
 * in ① and at most m + m² in ②.
 *
 * Each key's warnings come from the evaluation that decided it and are handed
 * back rather than logged, so a key judged more than once still warns once.
 */
function settleReadonlyWhenDrops<V>(
  groups: readonly (readonly string[])[],
  viewFor: (dropped: ReadonlySet<string>) => V,
  isLocked: (name: string, view: V, warn: (message: string) => void) => boolean,
): { dropped: Set<string>; warnings: Map<string, string[]> } {
  // Views are memoised per set of OTHER dropped keys: the groups, ① and ② ask
  // for the same few again and again.
  const order = groups.flat();
  const views = new Map<string, V>();
  const judge = (name: string, dropped: ReadonlySet<string>): { locked: boolean; said: string[] } => {
    const others = order.filter((key) => key !== name && dropped.has(key));
    const signature = others.join(',');
    let view = views.get(signature);
    if (view === undefined) {
      view = viewFor(new Set(others));
      views.set(signature, view);
    }
    const said: string[] = [];
    return { locked: isLocked(name, view, (message) => said.push(message)), said };
  };
  const dropped = new Set<string>();
  const warnings = new Map<string, string[]>();
  for (const group of groups) {
    const settled = settleLockGroup(group, dropped, judge);
    for (const name of group) {
      warnings.set(name, settled.warnings.get(name) ?? []);
      if (settled.dropped.has(name)) dropped.add(name);
    }
  }
  return { dropped, warnings };
}

/**
 * [#19929] Settle ONE group of {@link settleReadonlyWhenDrops}, every key
 * judged against `settled` (the final drops of the groups before it) plus the
 * group's own drops. Answers the group's drops and each key's warnings.
 */
function settleLockGroup(
  group: readonly string[],
  settled: ReadonlySet<string>,
  judge: (name: string, dropped: ReadonlySet<string>) => { locked: boolean; said: string[] },
): { dropped: Set<string>; warnings: Map<string, string[]> } {
  const against = (own: ReadonlySet<string>): ReadonlySet<string> => new Set([...settled, ...own]);
  if (group.length === 1) {
    // A key in no cycle: every key it reads is already decided.
    const name = group[0]!;
    const verdict = judge(name, settled);
    return { dropped: new Set(verdict.locked ? [name] : []), warnings: new Map([[name, verdict.said]]) };
  }
  // ① Every standing key is judged against the same drop set, and a drop
  // found in this pass reaches the others in the next one.
  const dropped = new Set<string>();
  const warnings = new Map<string, string[]>();
  let standing: readonly string[] = group;
  for (;;) {
    const view = against(dropped);
    const locked: string[] = [];
    for (const name of standing) {
      const verdict = judge(name, view);
      warnings.set(name, verdict.said);
      if (verdict.locked) locked.push(name);
    }
    if (locked.length === 0) break;
    for (const name of locked) dropped.add(name);
    standing = standing.filter((name) => !dropped.has(name));
  }
  // ② Every standing key is unlocked on ①'s row; a dropped key unlocked there
  // too is over-locked. The first set releases them all at once; each later
  // set is every key that locks when judged against the one before, until a
  // set gives back itself — m more sets at most. The answer's warnings are
  // those of the judgements that gave it back.
  const fixpoint = against(dropped);
  let current = new Set([...dropped].filter((name) => judge(name, fixpoint).locked));
  if (current.size === dropped.size) return { dropped, warnings };
  for (let step = 0; step < group.length; step++) {
    const view = against(current);
    const next = new Set<string>();
    const nextWarnings = new Map<string, string[]>();
    for (const name of group) {
      const verdict = judge(name, view);
      nextWarnings.set(name, verdict.said);
      if (verdict.locked) next.add(name);
    }
    if (next.size === current.size && [...next].every((name) => current.has(name))) {
      return { dropped: current, warnings: nextWarnings };
    }
    current = next;
  }
  return { dropped, warnings };
}

/**
 * [#19929] The judged keys in the groups {@link settleReadonlyWhenDrops}
 * settles: the strongly connected components of "`k`'s predicate reads `j`
 * through `record`" ({@link recordFieldsRead}), a key's read of its own field
 * aside. Each group lists its keys in declaration order, and the groups come
 * in an order where every group follows the groups whose keys it reads.
 *
 * The edges are read off the predicate's source, never its value on a row, so
 * the grouping is the same for every row of a bulk write, and a read the
 * source cannot place (see {@link recordFieldsRead}) counts as a read of
 * every other judged key: that can only merge groups or order a key later,
 * which settles no key on a view that lacks a drop it reads.
 *
 * `previous` and `parent` do not move with the drops, so they add no edge.
 * The master-detail FK's pick of `parent` is the engine's to settle
 * (`settleMasterDetailLanding`), which judges the FK before the header it
 * picks is bound for the rest.
 */
function readonlyWhenLockGroups(
  fields: Record<string, ConditionalFieldDef>,
  judged: readonly string[],
): string[][] {
  const reads = new Map<string, string[]>();
  for (const name of judged) {
    const read = recordFieldsRead(fields[name]!.readonlyWhen!);
    reads.set(name, judged.filter((other) => other !== name && (read === 'every' || read.has(other))));
  }
  // Tarjan's strongly connected components. A component is complete only
  // once every component it reaches is, so they come out in dependency order.
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const groups: string[][] = [];
  const visit = (name: string): void => {
    index.set(name, index.size);
    low.set(name, index.get(name)!);
    stack.push(name);
    onStack.add(name);
    for (const next of reads.get(name)!) {
      if (!index.has(next)) {
        visit(next);
        low.set(name, Math.min(low.get(name)!, low.get(next)!));
      } else if (onStack.has(next)) {
        low.set(name, Math.min(low.get(name)!, index.get(next)!));
      }
    }
    if (low.get(name) !== index.get(name)) return;
    const members = new Set<string>();
    for (;;) {
      const member = stack.pop()!;
      onStack.delete(member);
      members.add(member);
      if (member === name) break;
    }
    groups.push(judged.filter((key) => members.has(key)));
  };
  for (const name of judged) if (!index.has(name)) visit(name);
  return groups;
}

/** What a predicate reads through `record`: named fields, or `'every'`. */
type RecordFieldsRead = ReadonlySet<string> | 'every';

/** Parsed-read memo — metadata predicates are a small, fixed set of sources. */
const recordFieldsReadCache = new Map<string, RecordFieldsRead>();

/**
 * [#19929] The fields a `readonlyWhen` predicate reads through `record`,
 * decided from the AST of the canonical parse (`parseCelToAst`, the same
 * front end the evaluator's rewrites leave the reads of alone).
 *
 * A read is a field select on the bare `record` root: `record.x`,
 * `record.?x`, and anything built on one (`record.x.y`, `has(record.x)`,
 * `record.x.size()`). Every other use of the root — `record['x']`, `'x' in
 * record`, `size(record)`, `record` bound by a macro — answers `'every'`, and
 * so does a predicate that is not CEL or does not parse. Only a missed read
 * could open a lock (a key judged before a drop its predicate reads), and
 * this reader misses none: it names a field only where the source spells it.
 */
function recordFieldsRead(cond: string | Expression): RecordFieldsRead {
  const expr = toExpression(cond);
  const source = expr.dialect === 'cel' && typeof expr.source === 'string' ? expr.source : '';
  if (!source) return 'every';
  const cached = recordFieldsReadCache.get(source);
  if (cached !== undefined) return cached;
  const ast = parseCelToAst(source);
  let read: RecordFieldsRead = 'every';
  if (ast !== null) {
    const named = new Set<string>();
    let every = false;
    const isNode = (node: unknown): node is { op: string; args: unknown } =>
      !!node && typeof node === 'object' && typeof (node as { op?: unknown }).op === 'string';
    const isRecordRoot = (node: unknown): boolean =>
      isNode(node) && node.op === 'id' && node.args === RECORD_ROOT;
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) {
        for (const child of node) walk(child);
        return;
      }
      if (!isNode(node)) return;
      if ((node.op === '.' || node.op === '.?') && Array.isArray(node.args)) {
        const [receiver, member] = node.args;
        if (isRecordRoot(receiver) && typeof member === 'string') {
          named.add(member);
          return;
        }
      }
      if (isRecordRoot(node)) {
        every = true;
        return;
      }
      walk(node.args);
    };
    walk(ast);
    if (!every) read = named;
  }
  recordFieldsReadCache.set(source, read);
  return read;
}

/**
 * [#19911] Apply a settled verdict: say what each judged key's deciding
 * evaluation said, in declaration order, then the strip's own line for each
 * key it takes, and return `data` without those keys — the same object when
 * none is taken. `only` narrows what is TAKEN and SAID to one key, while every
 * judged key still shaped the view that key was judged against
 * ({@link ReadonlyWhenStripOptions.only}).
 */
function applyReadonlyWhenDrops(
  data: Record<string, unknown>,
  judged: readonly string[],
  settled: { dropped: ReadonlySet<string>; warnings: ReadonlyMap<string, readonly string[]> },
  only: string | undefined,
  logger: EvaluateRulesOptions['logger'] | undefined,
  line: (name: string) => string,
): Record<string, unknown> {
  let result = data;
  for (const name of judged) {
    // `only`, standing, says nothing either: its caller re-judges it with the
    // rest when it lands, and that is where its verdict is spoken.
    if (only !== undefined && (name !== only || !settled.dropped.has(name))) continue;
    for (const message of settled.warnings.get(name) ?? []) logger?.warn?.(message);
    if (!settled.dropped.has(name)) continue;
    if (result === data) result = { ...data };
    delete result[name];
    logger?.warn?.(line(name));
  }
  return result;
}

/**
 * Evaluate one field's `readonlyWhen` predicate against a (merged) record.
 * TRUE ⇒ the field is locked for that record and the incoming change must be
 * dropped. Shared by the single-id ({@link stripReadonlyWhenFields}) and bulk
 * ({@link stripReadonlyWhenFieldsMulti}) strips.
 *
 * ## Two faults, two answers (#4889, ADR-0137 D2)
 *
 * Until #4889 every fault took one exit — WARN and `false`, "not locked" — and
 * that single answer had to serve two very different situations:
 *
 *  - **The predicate is broken on this record.** A typo'd key, a `null`
 *    ordering overload, a parse error, a column read through a reference the
 *    field level never hydrates. The author has a bug and the lock has no
 *    verdict. This arm was fail-OPEN — WARN, `false`, the change allowed
 *    through — which wrote a field the author declared frozen whenever the
 *    predicate could not run. **ADR-0137 D2 closes it: the write is REFUSED**,
 *    naming the field and the rule, before anything is persisted. It THROWS
 *    the {@link ValidationError} rather than answering a boolean, because
 *    neither boolean is true: `false` invents "unlocked", and `true` would
 *    silently drop a value nobody showed to be locked. The refusal is what the
 *    author can act on — the message says which key or which overload.
 *
 *    Thrown from INSIDE the settlement ({@link settleReadonlyWhenDrops}) on
 *    purpose: a lock whose verdict is unknown on any view the settlement asks
 *    about cannot be settled, and a partial settlement is the thing the
 *    settlement exists to prevent.
 *
 *  - **The predicate names a ROOT this operation did not bind.** `parent.status
 *    == 'paid'` where no master-detail header was resolved. The expression is
 *    well-formed and spec-sanctioned; nothing about the RECORD says the field
 *    is unlocked — we simply could not ask. Waving it through inverts the
 *    guarantee: a field the author declared locked is written, the API answers
 *    200, and the client grid still draws the cell as read-only, so the UI and
 *    the database disagree with nobody told. ADR-0124 D1 puts enforcement on
 *    the server; a lock that fails open leaves enforcement in the courtesy
 *    layer, which ADR-0124 D3 names outright: the server may not hand an
 *    undecided case to the client. So an unbound root resolves to LOCKED — conservative toward the
 *    author's declared intent, and the direction #4649 (validation predicates)
 *    and #4775 (hook conditions) already took for their own unevaluable case.
 *
 * The two are distinguishable without guessing: cel-js says `Unknown variable:
 * <root>` for the second and `No such key` / an overload / a parse fault for
 * the first ({@link unknownVariableOf}). This is a LAST resort, not the plan —
 * `@objectstack/lint` rejects a `parent`-scoped `readonlyWhen` on an object with
 * no master-detail relation at build time, so the common authoring mistake never
 * reaches a runtime this branch has to judge.
 *
 * ## Before OR after the write
 *
 * The lock holds when its predicate is TRUE on the row the write stores
 * (`merged`) OR on the stored row before the write (`previous`, bound as
 * `record` and as `previous`). The stored row is judged only when it is in
 * hand and the row the write stores leaves the field unlocked, so every
 * verdict the stored-after view reaches stands as it was. Each view is judged
 * by the same two faults above: a fault on the stored row refuses the write
 * (ADR-0137 D2) and an unbound root on it holds the lock. The stored row does
 * not move with the settlement's drops ({@link settleReadonlyWhenDrops}), so a
 * key it locks is locked on every view the settlement asks about.
 *
 * ## Under the header a row leaves OR the header it lands on
 *
 * A master-detail REPOINT moves a row from one header to another in one
 * write, so a `parent`-scoped lock has two headers to answer to (ADR-0058,
 * #4889 addendum, as amended 2026-12-16). `parent` is the header the row lands
 * on; `leftParent`, when the engine hands one, is the header it leaves. The
 * lock holds when it is TRUE under either, each judged before or after the
 * write as above. `undefined` judges the landing header alone (no repoint);
 * `null` binds no header, which holds a `parent`-reading lock as an unbound
 * root does: the header a row leaves that the caller cannot read is not
 * waived. A predicate that does not read `parent` reaches the same verdict
 * under both, so only `parent`-scoped locks move.
 */
function isReadonlyWhenLocked(
  def: ConditionalFieldDef,
  merged: Record<string, unknown>,
  previous: Record<string, unknown> | undefined,
  name: string,
  timezone: string | undefined,
  logger?: EvaluateRulesOptions['logger'],
  parent?: ParentBinding,
  fields?: Record<string, ConditionalFieldDef>,
  leftParent?: ParentBinding,
): boolean {
  if (isReadonlyWhenLockedUnder(def, merged, previous, name, timezone, logger, parent, fields)) return true;
  return leftParent !== undefined && isReadonlyWhenLockedUnder(def, merged, previous, name, timezone, logger, leftParent, fields);
}

/** One header's verdict for {@link isReadonlyWhenLocked}: before OR after the write. */
function isReadonlyWhenLockedUnder(
  def: ConditionalFieldDef,
  merged: Record<string, unknown>,
  previous: Record<string, unknown> | undefined,
  name: string,
  timezone: string | undefined,
  logger?: EvaluateRulesOptions['logger'],
  parent?: ParentBinding,
  fields?: Record<string, ConditionalFieldDef>,
): boolean {
  if (readonlyWhenHolds(def, merged, previous, name, timezone, logger, parent, fields)) return true;
  return previous !== undefined && readonlyWhenHolds(def, previous, previous, name, timezone, logger, parent, fields);
}

/** One view's verdict for {@link isReadonlyWhenLocked}: `record` is the row judged. */
function readonlyWhenHolds(
  def: ConditionalFieldDef,
  record: Record<string, unknown>,
  previous: Record<string, unknown> | undefined,
  name: string,
  timezone: string | undefined,
  logger?: EvaluateRulesOptions['logger'],
  parent?: ParentBinding,
  fields?: Record<string, ConditionalFieldDef>,
): boolean {
  const res = ExpressionEngine.evaluate<boolean>(toExpression(def.readonlyWhen!), ruleScope(
    record,
    previous,
    timezone,
    // Bound ONLY when resolved. An absent binding is what makes the unbound-root
    // fault below reachable, and that fault is the signal — binding `null` here
    // would turn it into a `No such key`, which the arm after it REFUSES
    // (ADR-0137 D2) instead of holding the lock.
    parent != null ? { parent } : undefined,
  ));
  if (!res.ok) {
    const unbound = unknownVariableOf(res.error);
    if (unbound) {
      logger?.warn?.(
        `readonlyWhen for '${name}' reads '${unbound}', which is not bound for this operation — ` +
          `treating the field as LOCKED (the declared lock is not waived because it could not be evaluated). ` +
          `A 'parent'-scoped predicate needs the object to declare exactly one master_detail relationship.`,
      );
      return true;
    }
    // [ADR-0137 D2] Every OTHER fault refuses the write — see the docblock.
    throw new ValidationError([
      unevaluableFieldRuleError('readonlyWhen', name, res.error, def.readonlyWhen!, fields),
    ]);
  }
  return res.value === true;
}

/**
 * [ADR-0137 D2] Run a `readonlyWhen` settlement, and say a refusal in the log
 * before handing it to the caller — the operator needs the fault in the log even
 * though the caller gets it in the response, as a broken validation rule's
 * refusal is (#4649). Logged HERE rather than where the fault is read, because
 * {@link settleReadonlyWhenDrops} defers every warning until a verdict is
 * settled, and a refusal settles none.
 */
function settleOrRefuse<T>(logger: EvaluateRulesOptions['logger'] | undefined, settle: () => T): T {
  try {
    return settle();
  } catch (err) {
    if (err instanceof ValidationError) {
      for (const field of err.fields) logger?.warn?.(field.message);
    }
    throw err;
  }
}

/**
 * True when at least one `readonlyWhen` predicate the UPDATE payload touches
 * reads the `parent` root (#4889) — the gate the engine uses to decide whether
 * to resolve the master-detail header at all, so an object with no
 * parent-scoped lock pays nothing.
 *
 * Decided from the parsed CEL AST ({@link collectCelRootIdentifiers}), not a
 * substring scan, so a field literally named `parent_id` or a string constant
 * `'parent'` cannot be mistaken for the binding. A predicate that does not
 * parse answers `false`: it will fault at evaluation, where the fail-open /
 * fail-closed judgment already lives — this gate does not duplicate it.
 */
export function hasParentScopedReadonlyWhenInPayload(
  objectSchema: { fields?: Record<string, ConditionalFieldDef> } | undefined | null,
  data: Record<string, unknown> | undefined | null,
): boolean {
  const fields = objectSchema?.fields;
  if (!fields || !data) return false;
  for (const [name, def] of Object.entries(fields)) {
    if (!def?.readonlyWhen || !(name in data)) continue;
    if (readsParentRoot(def.readonlyWhen)) return true;
  }
  return false;
}

/**
 * True when at least one field declares a `requiredWhen` predicate that reads
 * the `parent` root (#4977) — the gate the engine uses to decide whether to
 * resolve the master-detail header for {@link evaluateValidationRules}, so an
 * object with no parent-scoped requirement pays no extra read.
 *
 * The `readonlyWhen` twin ({@link hasParentScopedReadonlyWhenInPayload}) filters
 * by the payload; this one deliberately does NOT, and the asymmetry is the point
 * rather than an oversight. `readonlyWhen` judges an incoming CHANGE, so a field
 * the payload never touches cannot be locked out of anything. `requiredWhen`
 * judges the MERGED record: the whole failure it exists to catch is a field left
 * empty — i.e. absent from the payload — while the predicate says it must be
 * filled. Filtering by `name in data` here would skip exactly the writes the
 * rule is for.
 *
 * Same AST-based root reader as its twin ({@link readsParentRoot} over
 * `collectCelRootIdentifiers`), so a field named `parent_id` or the string
 * literal `'parent'` cannot be mistaken for the binding, and build-time lint,
 * the `readonlyWhen` gate and this gate can never disagree about what "reads
 * `parent`" means.
 */
export function hasParentScopedRequiredWhen(
  objectSchema: { fields?: Record<string, ConditionalFieldDef> } | undefined | null,
): boolean {
  const fields = objectSchema?.fields;
  if (!fields) return false;
  for (const def of Object.values(fields)) {
    if (def?.requiredWhen && readsParentRoot(def.requiredWhen)) return true;
    // [ADR-0113 D1, as amended] A required field's own `visibleWhen` decides
    // its requirement on the same write and binds `parent` the same way.
    if (requiredWhenShown(def) && readsParentRoot(def!.visibleWhen!)) return true;
  }
  return false;
}

/** Parsed-root memo — metadata predicates are a small, fixed set of sources. */
const celRootsCache = new Map<string, readonly string[]>();

/** Does this predicate's CEL source reference the `parent` root? */
function readsParentRoot(cond: string | Expression): boolean {
  return readsCelRoot(cond, PARENT_ROOT);
}

/**
 * Does this predicate's CEL source reference `root`? A predicate that does not
 * parse reads nothing here — it faults at evaluation, where the fail-open /
 * fail-closed judgment already lives.
 */
function readsCelRoot(cond: string | Expression, root: string): boolean {
  const expr = toExpression(cond);
  if (expr.dialect !== 'cel') return false;
  const source = typeof expr.source === 'string' ? expr.source : '';
  if (!source) return false;
  let roots = celRootsCache.get(source);
  if (roots === undefined) {
    const parsed = collectCelRootIdentifiers(source);
    roots = parsed.ok ? parsed.roots : [];
    celRootsCache.set(source, roots);
  }
  return roots.includes(root);
}

/** The CEL scope root a master-detail header is bound under (`cel-engine.ts`). */
const PARENT_ROOT = 'parent';

/** The CEL scope root a field rule reads the row the write stores under. */
const RECORD_ROOT = 'record';

/**
 * [#19911] Does judging the master-detail FK's OWN `readonlyWhen` lock need the
 * header the FK NAMES? The engine's settlement asks this before it judges that
 * lock, and reads the named header only when the answer is yes.
 *
 * #4889's rule judges the FK's lock against the master it lands on, so a lock
 * that reads `parent` needs that header — the one question asked before this.
 * The second is new: the FK's lock is settled together with the other locks
 * ({@link settleReadonlyWhenDrops}), so when it reads `record` it depends on
 * which OTHER payload keys their own locks drop — and a `parent`-scoped one
 * among those is judged, on the landing the FK's verdict is deciding, against
 * the header the FK names. Left unbound it would read as LOCKED (#4889's
 * fail-closed exit) and revert a value the write may yet store.
 *
 * A yes that turns out unneeded costs one header read and moves no verdict.
 */
export function readonlyWhenFkJudgementReadsParent(
  objectSchema: { fields?: Record<string, ConditionalFieldDef> } | undefined | null,
  data: Record<string, unknown> | undefined | null,
  fk: string,
): boolean {
  const fields = objectSchema?.fields;
  const own = fields?.[fk]?.readonlyWhen;
  if (!fields || !data || !own || !(fk in data)) return false;
  if (readsCelRoot(own, PARENT_ROOT)) return true;
  if (!readsCelRoot(own, RECORD_ROOT)) return false;
  for (const [name, def] of Object.entries(fields)) {
    if (name === fk || !def?.readonlyWhen || !(name in data)) continue;
    if (readsCelRoot(def.readonlyWhen, PARENT_ROOT)) return true;
  }
  return false;
}

/**
 * True when the UPDATE payload writes at least one field that declares a
 * `readonlyWhen` predicate. A cheap gate the engine uses to decide whether the
 * bulk update path must fetch its matched rows for
 * {@link stripReadonlyWhenFieldsMulti} — no `readonlyWhen` field in the payload
 * ⇒ no fetch, no cost.
 */
export function hasReadonlyWhenInPayload(
  objectSchema: { fields?: Record<string, ConditionalFieldDef> } | undefined | null,
  data: Record<string, unknown> | undefined | null,
): boolean {
  const fields = objectSchema?.fields;
  if (!fields || !data) return false;
  for (const [name, def] of Object.entries(fields)) {
    if (def?.readonlyWhen && name in data) return true;
  }
  return false;
}

/**
 * Multi-row counterpart of {@link stripReadonlyWhenFields} (#3042). A bulk
 * `updateMany` applies ONE payload to every matched row, but `readonlyWhen` is a
 * PER-ROW predicate — a single merged prior is not enough. Given the matched
 * rows' prior state (the engine reads them with the SAME row-scoped AST the
 * write binds — one query), a `readonlyWhen` field is dropped from the batch
 * when its predicate is TRUE for AT LEAST ONE matched row: a bulk write cannot
 * lock the field for some rows and write it for others, so a field locked in any
 * target row is fail-safe-dropped for all (narrow the `where` to reach the rows
 * where it is unlocked). A field NO matched row locks is written normally — a
 * legitimate bulk edit of an unlocked conditional field is unaffected. A
 * predicate that faults on ANY matched row refuses the whole write, naming the
 * field, the rule and the row (ADR-0137 D2) — so every row is judged, not only
 * the rows up to the first that locks: stopping there would let the refusal
 * depend on the order the driver returned the rows in. INSERT is exempt (update
 * path only), symmetric with the single-id strip.
 *
 * `parentForRow` (#4889) supplies each matched row's master-detail header, since
 * N rows can hang off N different masters — the bulk counterpart of the
 * single-id `parent` binding. The engine batch-reads the headers once and hands
 * over a lookup; `undefined` (or a resolver returning nothing) leaves the
 * binding absent for that row, which {@link isReadonlyWhenLocked} reads as
 * LOCKED for a predicate that needs it.
 *
 * Each matched row's `record` / `previous` bindings are made TOTAL over the
 * declared fields (#4953, {@link readonlyWhenBindings}) exactly as on the
 * single-id path — a bulk write must not judge the same predicate by a
 * different record shape than a one-row write does, nor over a different payload
 * (`options.stored`, #19887), nor settle its drops differently (#19911,
 * {@link settleReadonlyWhenDrops}). The row views are built once per drop set
 * the settlement asks about — once in all when nothing locks — and only when a
 * caller-supplied `readonlyWhen` field is actually in the payload, so a batch
 * that touches none still pays nothing.
 *
 * Only keys the CALLER supplied at engine entry are judged (#9107), off the SAME
 * entry snapshot the single-id strip uses — one payload, one authorship, so a
 * bulk write cannot reach a different verdict about who wrote a key than a
 * one-row write does. See {@link ReadonlyWhenStripOptions}.
 *
 * Returns the same object when nothing is stripped, else a shallow copy with the
 * locked keys removed.
 */
export function stripReadonlyWhenFieldsMulti(
  objectSchema: { fields?: Record<string, ConditionalFieldDef> } | undefined | null,
  data: Record<string, unknown> | undefined | null,
  priorRows: ReadonlyArray<Record<string, unknown>> | undefined | null,
  logger?: EvaluateRulesOptions['logger'],
  parentForRow?: (row: Record<string, unknown> | undefined) => ParentBinding,
  options?: ReadonlyWhenStripOptions,
): Record<string, unknown> | undefined | null {
  const fields = objectSchema?.fields;
  if (!fields || !data) return data;
  const supplied = options?.supplied ?? data;
  // [#19887] Each row's `record` is the payload the write stores, over THAT
  // row — the same `stored` view the single-id strip reads.
  const stored = options?.stored ?? data;
  const rows = priorRows ?? [];
  // [#9107] Same authorship gate as the single-id strip, asked before any row
  // is judged — a hook-written key is exempt for the whole batch, not per row.
  // A payload that judges no key returns here, before any row view is built.
  const judged = judgedReadonlyWhenKeys(fields, data, supplied);
  if (judged.length === 0 || !judgesOnly(judged, options?.only)) return data;
  // [#19911] The single-id strip's settlement, per matched row: a key is judged
  // in every row against THAT row's view with the other drops reverted, and is
  // locked when it locks in ≥1 row — so an exact set drops only keys locked in
  // some row and keeps only keys unlocked in every row.
  const settled = settleOrRefuse(logger, () => settleReadonlyWhenDrops(
    readonlyWhenLockGroups(fields, judged),
    (dropped) => {
      const payload = withoutKeys(stored, dropped);
      return rows.map((row) => readonlyWhenBindings(payload, row, fields));
    },
    (name, views, warn) => {
      // [ADR-0137 D2] EVERY row, never `some`: a row that faults refuses the
      // write wherever it sits among the matched rows. The rows' warnings are
      // said once each — N rows under one unbound header word one line N times.
      const said = new Set<string>();
      const once = (message: string): void => {
        if (said.has(message)) return;
        said.add(message);
        warn(message);
      };
      let locked = false;
      views.forEach((view, i) => {
        const row = rows[i] ?? undefined;
        try {
          if (
            isReadonlyWhenLocked(
              fields[name]!,
              view.merged,
              view.previous,
              name,
              options?.timezone,
              { warn: once },
              // Resolved per (field, row) exactly as before — the header lookup is
              // the caller's, and its call pattern is not this change's business.
              parentForRow?.(row),
              fields,
              options?.leftParentForRow?.(row),
            )
          ) {
            locked = true;
          }
        } catch (err) {
          // Name the row, as the bulk validation refusal does (`engine.ts`).
          if (err instanceof ValidationError && row?.id != null) {
            throw nameRowInRefusal(err, row.id);
          }
          throw err;
        }
      });
      return locked;
    },
  ));
  return applyReadonlyWhenDrops(data, judged, settled, options?.only, logger, (name) =>
    `Field '${name}' is read-only (readonlyWhen) in ≥1 matched row — ignoring incoming change on bulk update`,
  );
}

/**
 * Field types whose VALUE the runtime owns end to end, whether or not the
 * author ever wrote `readonly: true` on them (#5503).
 *
 * Exactly one member today: `autonumber`. The engine has always documented the
 * ownership (`applyAutonumbers`: "the runtime owns the value, not the client")
 * and both record validators act on it — a `required` autonumber is exempt from
 * the missing-value check on insert AND update precisely because the client is
 * not supposed to supply it. What was missing was the other half: nothing on
 * the write path stopped a client from supplying it anyway, so a plain REST
 * caller could POST a record number of their choosing (bypassing the sequence)
 * and PATCH an existing one (forging a business identifier). Declaring the
 * ownership here makes it enforced rather than merely asserted — the same
 * `declared ≠ enforced` correction as #4447 (`created_at`), one type over.
 *
 * Deliberately NOT `formula`: a formula field IS computed on read from a plan
 * (`applyFormulaPlan`) and never stored from the write payload, so there is no
 * caller value to strip in the first place.
 *
 * Deliberately NOT `summary` either — but for a COMPLETELY DIFFERENT reason,
 * and conflating the two is what this note exists to prevent (#6014). A roll-up
 * `summary` is NOT computed on read: it is a real stored column the runtime
 * maintains. `ObjectQL.recomputeSummaries` writes it with an ordinary
 * `update(parent, { [summaryField]: value })` after any child write, and since
 * #5749 / PR #6013 `initializeSummaryFields` also seeds it at parent INSERT.
 * Reads hit that stored column directly — which is exactly why
 * `["task_count","=",0]` is an in-database comparison, and why a never-seeded
 * `null` silently dropped rows from it (#5749). So `summary` satisfies BOTH
 * clauses a naive membership rule would use — persisted AND runtime-issued —
 * and is STILL excluded. Persistence and runtime ownership do not decide it.
 *
 * What decides it is HOW a caller's value is taken, not WHETHER it is.
 * [#34672] A person's or an import's value for a roll-up IS taken, on create
 * and on update: the spec lists `summary` among the computed types that are
 * "never client-written" (`COMPUTED_VALUE_TYPES`), and a typed total stood,
 * and was read downstream, until the next child write recomputed it. It is
 * taken by the static-`readonly` strip, which reads every roll-up as
 * `readonly: true` (`summaryFieldsLockedOnWrite` in `engine-top-level.ts`,
 * read by both of that strip's schema views), and NOT by this set's strip,
 * for two reasons:
 *
 *  - The exemption. {@link stripRuntimeOwnedFields} keeps a value under
 *    `preserveAudit` as well as `isSystem`. The create-side static strip
 *    honours `isSystem` alone (the `preserveAudit` ruling below), and that is
 *    the boundary a roll-up needs: historical imports (`treatAsHistorical`
 *    is system-only) write as the system principal and keep a pre-computed
 *    total; an in-process caller that merely sets `preserveAudit` does not.
 *    (A seed load never sends one: the seed loader takes a seed record's
 *    roll-up value out before the write, #35655.)
 *  - The seed. The runtime-owned strip judges the RAW caller payload (#6339)
 *    and runs AFTER the seed pass, which skipped the field BECAUSE the caller
 *    supplied it, so taking `task_count: 42` there would land the column
 *    `null`: the #5749 state #6013 was written to eliminate, behind a write
 *    that still reports success. The static strip's create pass re-seeds
 *    every roll-up it takes (`staticReadonlyCreateStrip` in
 *    `engine-insert.ts`), so the column starts at `0` for `count` / `sum`,
 *    exactly as a create that never named it.
 *
 * So DO NOT add `summary` here: that would trade the seed and the boundary
 * above for the `null` this note was first written to prevent (#6014). An
 * initial value from an ordinary caller is no longer an authoring path; one
 * from the system principal still is.
 *
 * Keep this set to types whose value is (a) persisted, (b) issued by the
 * runtime, and (c) never legitimately supplied by a caller.
 *
 * The set itself now lives in `@objectstack/spec` (`RUNTIME_OWNED_FIELD_TYPES`,
 * #5628) — the protocol's one statement of the ownership — because a SECOND
 * consumer needs it: the create-side static-`readonly` strip, whose exemption
 * set is NARROWER than this helper's (no `preserveAudit`) and which therefore
 * has to recognise these types to stay out of their way. When #5628 landed
 * that consumer was the DataProtocol create ingress in another package; since
 * the maintainer ruling of 2026-09-03 (option C, #14147) it is
 * {@link staticReadonlyInsertSubject} in this module, feeding `engine.insert`,
 * and the ingress copy is deleted. A literal copied over there was the drift
 * `AUDIT_TIMELINE_FIELDS` below stopped paying for; the membership stays
 * imported from the spec. This module keeps the reasoning.
 */

/**
 * Whether the runtime owns this field's value outright — i.e. the field is
 * IMPLICITLY read-only on the write path even with no `readonly: true` flag.
 * See {@link RUNTIME_OWNED_FIELD_TYPES}. #5503.
 */
export function isRuntimeOwnedField(def: { type?: string } | undefined | null): boolean {
  return def?.type != null && RUNTIME_OWNED_FIELD_TYPES.has(String(def.type));
}

/**
 * Strip CALLER-SUPPLIED writes to read-only fields from an UPDATE payload
 * (#2948). Unlike `readonlyWhen` (conditional, handled above), a
 * static `readonly` field was never enforced on the server write path: the
 * record validator only SKIPPED it from validation, so a user-context update
 * could overwrite audit stamps, provenance, or any other read-only column. We
 * STRIP the change (symmetric with `readonlyWhen`) rather than reject it, for
 * compatibility.
 *
 * "Read-only" here has TWO sources, at equal rank (#5503):
 *  - the AUTHOR-declared `readonly: true` flag; and
 *  - an IMPLICITLY read-only, RUNTIME-OWNED field type
 *    ({@link isRuntimeOwnedField}) — today exactly `autonumber`, whose value the
 *    engine or the driver's persistent sequence issues. Before #5503 only the
 *    first source was read here, so a plain PATCH could rewrite any record
 *    number: the same defect as #4447 (`created_at` forgeable by a normal
 *    PATCH), except the field carried no flag for this loop to notice.
 *
 * Three guards keep every legitimate write intact:
 *  - `supplied` KEY presence — only keys the CALLER sent are candidates. Server
 *    stamps applied by beforeUpdate hooks or write middleware (e.g. `updated_by`
 *    / `updated_at`, plugin.ts) land in `data` but are absent from `supplied`,
 *    so they survive. A caller that *explicitly* forges e.g. `updated_by` simply
 *    has it dropped for that request (the last-modified stamp is left unchanged
 *    — safe).
 *  - `supplied` VALUE identity (#5591) — the key must still hold THE CALLER'S
 *    OWN VALUE. This is the half that used to be missing, and its absence is
 *    what made the guard above conditional on an accident. See below.
 *  - system context — the caller passes this strip only for NON-system writes;
 *    system-context writes (import, seed replay, approvals, lifecycle hooks —
 *    all `isSystem: true`) legitimately set read-only columns and skip it.
 *    [#21663] They skip THIS strip and nothing else: the value they keep is
 *    stored, so the engine judges its SHAPE after the strip point on every
 *    path (`validateRecordInScope` in `record-validator.ts`, `ReadonlyValueScope`). A
 *    malformed readonly value from a system writer is refused with the same
 *    sentence a non-readonly field gets, never stored.
 *
 * ### Why `supplied` carries VALUES, not just keys (#5591)
 *
 * This strip runs AFTER `beforeUpdate`, so by the time it looks at a key, the
 * value sitting there may no longer be the caller's — a hook may have written
 * its own. The guard used to be a key SET, which cannot tell those apart, so
 * `delete data[name]` deleted whatever was there: on a payload that merely
 * ECHOED a read-only key back, the hook's write died with it.
 *
 * Measured downstream (objectstack#5591, from hotcrm#788): a REST caller reads a
 * whole `crm_knowledge_article`, flips `status` to `published`, and PUTs the
 * whole record back — `published_at: null` included, because that is what it
 * read. The publish hook stamps `published_at` on the draft→published
 * transition; the strip then deleted the hook's timestamp because the caller had
 * echoed the key. The row committed as `status = "published"` with
 * `published_at = null`, which every list and report ordering by `published_at`
 * is undefined on. The same hook's `last_reviewed_at` — a read-only field the
 * caller had NOT echoed — landed normally in the same write. Two hook-derived
 * writes, one alive and one dead, decided by nothing but whether the caller's
 * payload happened to carry a same-named key.
 *
 * So the rule is: **strip the value the CALLER SUBMITTED, never the value that
 * happens to be there when the strip runs.** A key whose value a hook has
 * replaced is a PLATFORM write, and platform writes to read-only columns are
 * legitimate by construction — that is the same contract #4903 pins from the
 * other side (a read-only key a hook ADDS lands, because it is not caller
 * supplied). #5591 only makes the two agree.
 *
 * This does NOT relax #2948 / #3003 / #3015 in any direction: a caller-supplied
 * read-only value that no hook touched is still dropped, byte for byte the same
 * verdict as before. What changed is exclusively the case where a hook already
 * overwrote the key — where the value being deleted was never the caller's.
 *
 * ### ...and why VALUES are not enough either (#14088)
 *
 * #5591's own argument applied one turn further, and it is the argument rather
 * than a new one: it retired the key SET because that made the contract
 * ("hook-written keys are NOT caller-supplied") true only BY ACCIDENT. Value
 * equality is true by accident in exactly the same way. `Object.is` cannot
 * separate *the hook deliberately wrote the value the caller also sent* from
 * *the hook never touched the key*, and those two demand opposite verdicts.
 *
 * Measured downstream (objectstack#14088, from a `duly_task` on published
 * 17.2.0): a `readonly` `completed_at` stamped by a `beforeUpdate` hook on the
 * transition INTO `done` and CLEARED on the transition out. Reopening works —
 * until the caller also sends `completed_at: null`, which is exactly what a
 * form round-trip of the whole record does. `Object.is(null, null)` is `true`,
 * the hook's clear is deleted along with the caller's null, and the row commits
 * `status = in_progress` still carrying its OLD completion timestamp, with no
 * error. The corrupted row is the one a validation rule cannot catch — "a
 * completed task must carry a completion timestamp" has no purchase on its
 * inverse — and nothing downstream can tell it from a genuinely completed one.
 *
 * ⛔ Not a `null` bug, and `null` must not be special-cased: `0`, `''`, `false`
 * and a shared object reference collide identically, and every one of them is
 * echoed back by the same whole-record write-back idiom. The distinction is
 * PROVENANCE, it cannot be recovered from the values after the fact, and so it
 * is RECORDED while the hook writes happen — `options.hookWrittenKeys`, fed by
 * `recordHookPayloadWrites` at the engine's before-phase seam. The value test
 * above stays as the fallback for every key the record cannot speak to.
 *
 * KNOWN LIMIT, deliberately not papered over: the snapshot is SHALLOW, so a hook
 * that mutates a caller-supplied object or array IN PLACE
 * (`data.some_json.x = 1`) is indistinguishable from a hook that did nothing —
 * identity is unchanged — and the field is still stripped. No comparison can see
 * that without deep-cloning every write payload, which this path will not pay
 * for. The fallback is the pre-#5591 behaviour (strip), i.e. fail-safe; a hook
 * that means to write a read-only column should ASSIGN a value to it.
 *
 * `options.preserveAudit` (#3493) relaxes the strip for an opt-in "historical"
 * import that reinstates the original timeline: a caller-supplied read-only
 * field is KEPT when {@link isPreservableUnderAudit} allows it — the
 * audit/timestamp family or any author-declared business field (including a
 * runtime-owned `autonumber`, so a migration may reinstate the legacy record
 * numbers it is carrying over — #5503).
 * Platform-managed `system` columns outside that family (`organization_id` /
 * tenancy, generated columns) stay stripped, so the relaxation reinstates facts
 * without becoming a tenancy-forging backdoor. It is a WHITELIST, deliberately
 * narrower than the blanket `isSystem` exemption above.
 *
 * Returns the same object when nothing is stripped, else a shallow copy with the
 * offending keys removed.
 *
 * ### What the strip LOGS, and why it stays at `warn` (#4903)
 *
 * A dropped field is the #4632 second-class shape: the caller is told the write
 * succeeded, the database disagrees about one column, and the server log is the
 * only trace. So the message must carry the CONSEQUENCE (committed without the
 * field) and the REMEDY, not just the fact — a bare "ignoring incoming change"
 * is what made os-project-titanwind-ehr#750 read as "only cron can't write".
 *
 * It stays at `warn`, one level for every caller, because THIS SEAM CANNOT TELL
 * THE TWO CALLERS APART. The strip runs on `!context.isSystem`, and
 * `ExecutionContext` carries no origin / channel / transport marker — `isSystem`
 * is the only trust bit, and it is precisely the exemption. A hostile REST body
 * forging `created_by` and a trusted cron plugin writing a computed column
 * arrive here indistinguishable (an absent context is not proof of server code
 * either: a plugin may legitimately act as a user, and an unauthenticated REST
 * write also has no principal). Escalating to `error` would therefore let any
 * client fill the error log on demand; demoting to `debug` would re-hide the
 * silent-drop. `warn` + a message that names both remedies is the honest single
 * level. Changing this means giving `ExecutionContext` a real origin marker
 * first — not guessing from the absence of a principal.
 *
 * [#8214] The level did not move; two of the message's CLAIMS did. Under
 * `options.strictReadonlyWrites` the write is refused outright, so the line no
 * longer says the update was committed without the field, and the
 * `preserveAudit` remedy is now offered per-field, derived from
 * {@link isPreservableUnderAudit} rather than described in prose. Both are
 * argued on {@link StripWarningOptions}; both keep the line naming the field,
 * the consequence, and a remedy that is TRUE for the case that printed.
 *
 * ### ...and the one key it does NOT log: the write's ADDRESS (#8141)
 *
 * `options.addressKey` names the key that carries the ADDRESS of the row this
 * call is already writing — the caller passes it only when it has established
 * that fact, and only the by-id update branch can (`idAddressesThisRow` in
 * `engine.ts`, #8093: the payload `id` equals the bound row's key). That key is
 * still STRIPPED, byte for byte as before; what it no longer does is log.
 *
 * The three claims the message makes are all false for that key, and #8093
 * measured them: on `PATCH /data/sys_user_preference/rec_1` with the body
 * `{"value":[…]}` — no `id` key in it at all — the REST ingress folds the path
 * id into the payload (`metadata-protocol`'s `updateData`, #6479, so a body
 * `id` cannot bind a row other than the one the URL, the OCC check and the
 * receipt all name), the fold lands before the `suppliedValues` snapshot, and
 * this strip then logged that a caller-supplied `id` was DROPPED and the update
 * COMMITTED WITHOUT IT. The caller supplied nothing, lost nothing, and the
 * update carried out everything it asked for. Worse, the message's remedy told
 * that caller to pass `{ context: { isSystem: true } }` — which would exempt it
 * from this strip ENTIRELY, a strictly worse posture adopted to silence a line
 * that should never have printed.
 *
 * Why this is a fix and not a mute: it fires on every single-record `PATCH` of
 * every object declaring `id` as `readonly: true`, i.e. every platform object
 * (the console's recents trace alone emits one per org switch), and the level
 * argument directly above is that `warn` is worth keeping so REAL forgery
 * attempts stay visible. A per-call flood of a line that cannot be acted on is
 * what trains a reader to skip the channel — the log-side twin of the amber
 * toast #8093 stopped, and of #3431 / #3794 one field over.
 *
 * Deliberately scoped to the LOG and to ONE key:
 *  - any other read-only key in the same payload still logs, unchanged in
 *    wording and level — a caller that forged `created_by` alongside the
 *    address is still named;
 *  - an `id` that does NOT equal the bound row is not an address, so the caller
 *    never passes it here and it still logs;
 *  - the multi branch and the insert-side sibling pass no `addressKey` at all
 *    (nothing addresses a row by key there), so their behaviour is identical to
 *    before this option existed;
 *  - and the payload handed to the driver is unchanged everywhere. Removing the
 *    address BEFORE the read-only pass would change what drivers receive for
 *    objects whose `id` is not readonly, which #6435 ruled an explicitly
 *    separate decision.
 */
export function stripReadonlyFields(
  objectSchema: { name?: string; fields?: Record<string, ConditionalFieldDef> } | undefined | null,
  data: Record<string, unknown> | undefined | null,
  supplied: Readonly<Record<string, unknown>>,
  logger?: EvaluateRulesOptions['logger'],
  options?: {
    preserveAudit?: boolean;
    addressKey?: string;
    strictReadonlyWrites?: boolean;
    /**
     * [#14088] The keys the before-phase hook chain ACTUALLY ASSIGNED on this
     * payload, recorded while the writes happened — see
     * `recordHookPayloadWrites`. OPTIONAL, and absent means "this call cannot
     * say", never "no hook wrote anything": a call site with no recording
     * (every direct caller of this function, and any write whose hook replaced
     * the payload object) falls back to the two-part test below, exactly as
     * before this option existed.
     *
     * ⚠️ It may only ever turn a STRIP into a KEEP, and only for a key a hook
     * assigned. A caller cannot put a key in here — see the forgery-boundary
     * note on the recorder — and any future producer of this set owes the same
     * proof, because a key in this set is a key this strip stops defending.
     */
    hookWrittenKeys?: ReadonlySet<string>;
    /**
     * Which write path is calling. Omitted means `'update'`, so every
     * pre-existing call site logs byte-identical text; `engine.insert` passes
     * `'insert'` so the line describes a create and drops the `preserveAudit`
     * remedy, which is UPDATE-only.
     */
    verb?: 'update' | 'insert';
    /**
     * The `set_null` delete walk's clear of a reference: that key, at that
     * value, is engine-owned referential integrity, kept and not logged —
     * {@link ReferentialClearExemption}. Only `update()` passes it, and only
     * for the walk's own write; omit everywhere else.
     */
    referentialClear?: ReferentialClearExemption;
  },
): Record<string, unknown> | undefined | null {
  const fields = objectSchema?.fields;
  if (!fields || !data) return data;
  const preserveAudit = options?.preserveAudit === true;
  const addressKey = options?.addressKey;
  const strict = options?.strictReadonlyWrites === true;
  const hookWrittenKeys = options?.hookWrittenKeys;
  let result = data;
  for (const [name, def] of Object.entries(fields)) {
    // [#5503] `readonly: true` is the AUTHOR-declared lock; a runtime-owned
    // type (`autonumber`) is the IMPLICIT one. Both mean the same thing to a
    // caller: you do not get to write this column.
    const runtimeOwned = isRuntimeOwnedField(def);
    if (!def?.readonly && !runtimeOwned) continue;
    if (!(name in (result as Record<string, unknown>))) continue;
    // Own-property, never `in`: a field name is `^[a-z_][a-z0-9_]*$`, which
    // admits `constructor` / `valueOf` — inherited from `Object.prototype` on
    // any plain snapshot, so `in` would call a hook stamp caller-supplied and
    // strip it.
    if (!Object.prototype.hasOwnProperty.call(supplied, name)) continue; // server-stamped, not caller-supplied — keep
    // [#14088] ...or a hook ASSIGNED it. Asked BEFORE the value comparison
    // because it answers the question the comparison is only a proxy for, and
    // answers it by RECORD rather than by inference: `Object.is` collapses "the
    // hook deliberately wrote the value the caller also sent" into "the hook
    // never touched it", and the two demand opposite verdicts. `null` is where
    // that collision was measured (a hook CLEARING a readonly column against a
    // caller that round-tripped the whole record, committing `status =
    // in_progress` beside a stale `completed_at`, with no error), but it is not
    // a `null` bug — `0`, `''`, `false` and a shared object reference collide
    // identically, which is why the fix is provenance and not a sentinel.
    if (hookWrittenKeys?.has(name)) continue; // the hook wrote this value — keep
    // The delete walk's clear of this reference, still at the value it wrote:
    // the engine's write, not the caller's — keep, and say nothing about it.
    if (isReferentialClear(result as Record<string, unknown>, name, options?.referentialClear)) continue;
    // [#5591] ...and it must still BE the caller's value. A hook that
    // overwrote this key wrote a PLATFORM value; deleting that is what put
    // `status = published` rows in the database with `published_at = null`.
    // `Object.is`, not `===`, on purpose: `===` reports NaN !== NaN, which
    // would read a caller-forged NaN as "a hook rewrote it" and KEEP the
    // forgery — the one input where the loose operator inverts the verdict.
    //
    // [#14088] STAYS, and stays as the fallback for every key the record above
    // has nothing to say about: a call site that passes no `hookWrittenKeys`
    // gets byte-identical behaviour, and a hook that REPLACED the payload
    // object leaves no record, so this test is what still separates its
    // overwrite from a forgery.
    if (!Object.is((result as Record<string, unknown>)[name], supplied[name])) continue;
    if (preserveAudit && isPreservableUnderAudit(name, def)) continue; // historical import reinstates it
    if (result === data) result = { ...data };
    delete (result as Record<string, unknown>)[name];
    // [#8141] STRIPPED, then not logged: this key is the write's address, and
    // every claim the message makes about it is false — the caller did not
    // supply it, lost nothing, and the update committed everything it asked
    // for. Placed AFTER the delete, never as an early `continue` above it: the
    // strip must stay (a same-value primary-key write is a no-op on SQL but a
    // rejection on stores with immutable primary keys, #6435), and only the
    // caller can know a key is an address — this helper never guesses one.
    if (addressKey !== undefined && name === addressKey) continue;
    // [#8214] Both facts the message is allowed to state, computed HERE from
    // what this pass actually knows. `preserveAuditApplies` is the same
    // predicate the `continue` above consults — and reaching this line proves
    // the flag was OFF (a preservable field under `preserveAudit` never gets
    // here), so offering it is a remedy that would really have worked.
    const warnOptions: StripWarningOptions = {
      strict,
      preserveAuditApplies: isPreservableUnderAudit(name, def),
      ...(options?.verb !== undefined ? { verb: options.verb } : {}),
      ...(def?.type === 'summary' ? { rollUp: true } : {}),
    };
    logger?.warn?.(
      def?.readonly
        ? readonlyStripWarning(name, objectSchema?.name, warnOptions)
        : runtimeOwnedStripWarning(name, String(def?.type), objectSchema?.name, warnOptions),
    );
  }
  return result;
}

/**
 * Strip CALLER-SUPPLIED writes to RUNTIME-OWNED fields ({@link
 * isRuntimeOwnedField}) only — the INSERT-side counterpart of
 * {@link stripReadonlyFields} (#5503).
 *
 * Why a separate, narrower function rather than reusing the one above. It was
 * originally because INSERT was exempt from the author-declared static-`readonly`
 * strip inside the engine — that exemption is GONE (ruling C, 2026-09-03), and
 * `engine.insert` now runs {@link stripReadonlyFields} over
 * {@link staticReadonlyInsertSubject} for a non-system caller. What keeps this
 * function separate is what it always also did: it owns the runtime-owned types
 * under a WIDER `preserveAudit` exemption than the create side grants an
 * author-declared column, and its message states the runtime-owned reason
 * rather than an author-declared lock — the spec injects `readonly: true` onto
 * every `autonumber`, so the two would otherwise be indistinguishable to the
 * reader of a log line.
 * Runtime-owned fields carry none of that ambiguity: nobody may seed a record
 * number on create, because the engine (or the driver's persistent sequence)
 * issues it. So this one CAN live in the engine, and living there is the point —
 * it runs before the payload is dispatched, which covers the SQL driver's
 * `supports.autonumber` path without the driver participating at all.
 *
 * Same guards as the update strip, and — since #6339 — the same THREE of them:
 * the CALLER must have sent the key, the key must still hold THE CALLER'S OWN
 * VALUE, and the `preserveAudit` whitelist is honoured so a historical import
 * may reinstate the legacy record numbers it is migrating. `isSystem` writes
 * never reach here — the caller gates on that, exactly as it does for the
 * update strip.
 *
 * ### Why `supplied` carries VALUES, not just keys (#6339)
 *
 * The insert-side twin of #5591, found while measuring it, and wrong for the
 * identical reason. This strip runs AFTER `beforeInsert` (`engine.insert` calls
 * it on the post-hook rows), so "the caller named this key" and "this key still
 * holds the caller's value" are different facts, and only the second licenses a
 * `delete`. With a key SET the delete took whatever value was standing there —
 * so a `beforeInsert` hook that re-issues or normalizes a record number lost its
 * write to any caller that had ALSO submitted that key, and the record fell back
 * to the sequence value.
 *
 * Measured (objectstack#6339, real ObjectQL + in-memory driver, one object
 * `{ title: text, code: autonumber }` and one hook writing `ctx.input.data.code`):
 *
 * - caller omits `code`  ⇒ committed `code` = the hook's value  (hook write lives)
 * - caller sends `code`  ⇒ committed `code` = `"1"`             (hook write dies)
 *
 * The two differ in nothing but whether the caller's payload happened to carry a
 * same-named key — and the first outcome is the one {@link
 * runtimeOwnedStripWarning} promises IN PROSE to every hook author: "A
 * beforeInsert/beforeUpdate hook does NOT need either — hook-written keys are
 * not caller-supplied." The key-set judgement made that sentence true only by
 * accident, so this is the code being brought to its own documented contract.
 *
 * NOT a relaxation of #5503: a caller-seeded record number that no hook rewrote
 * is still dropped, still warns with the same text, and still reports through
 * `onFieldsDropped` / `strictReadonlyWrites`. What changed is exclusively the
 * case where the value being deleted was never the caller's.
 *
 * ### ...and why VALUES were not enough either (#14259)
 *
 * #6339's own sentence is the finding, one iteration on: it argued that a key
 * SET made the contract true "only BY ACCIDENT", and value equality is
 * accidental in the identical way. `Object.is(row[name], supplied[name])`
 * cannot separate *the hook re-issued the record number the caller happened to
 * submit* from *the hook never touched the key*, and those demand opposite
 * verdicts — so #6339's own measured row (a `beforeInsert` hook that re-issues
 * or normalises `code`) still loses its write to the one caller who submitted
 * the same value. `options.hookWrittenKeys` answers by RECORD what the
 * comparison could only infer; the comparison stays as the fallback for every
 * key no record covers.
 *
 * KNOWN LIMIT, identical to the update side's and deliberately not papered over:
 * without a record the snapshot is SHALLOW, so a hook that mutates a
 * caller-supplied object IN PLACE is indistinguishable from a hook that did
 * nothing, and the field is still stripped. That fallback is the pre-#6339
 * behaviour, i.e. fail-safe; a hook meaning to own a runtime-owned column
 * should ASSIGN to it. (An `autonumber` value is a scalar in every supported
 * shape, so this limit is theoretical here in a way it is not for the update
 * path's `json` columns.)
 */
export function stripRuntimeOwnedFields(
  objectSchema: { name?: string; fields?: Record<string, ConditionalFieldDef> } | undefined | null,
  data: Record<string, unknown> | undefined | null,
  supplied: Readonly<Record<string, unknown>>,
  logger?: EvaluateRulesOptions['logger'],
  options?: {
    preserveAudit?: boolean;
    strictReadonlyWrites?: boolean;
    /**
     * [#14259] The keys the `beforeInsert` hook chain ACTUALLY ASSIGNED on THIS
     * ROW, recorded while the writes happened (`recordHookPayloadWrites`, armed
     * per row at `engine.insert`'s hook-context construction and sealed
     * immediately after that row's dispatch). The insert-side twin of the
     * option #14088 gave {@link stripReadonlyFields}, and read by the same
     * rules: OPTIONAL, and absent means "this call cannot say", never "no hook
     * wrote anything" — a direct caller, and any row whose hook REPLACED the
     * payload object, fall back to the `Object.is` test below exactly as before
     * this option existed.
     *
     * ⚠️ Per ROW, never per call: one recording is armed for each row of a
     * batch, so a hook that stamps row 3 cannot exempt row 4's caller-seeded
     * record number. And a caller cannot put a key in here — see the
     * forgery-boundary note on the recorder — so #5503 is untouched: a
     * caller-seeded record number that no hook assigned is still dropped, still
     * warns with the same text, and still reports through `onFieldsDropped` /
     * `strictReadonlyWrites`.
     */
    hookWrittenKeys?: ReadonlySet<string>;
  },
): Record<string, unknown> | undefined | null {
  const fields = objectSchema?.fields;
  if (!fields || !data) return data;
  const preserveAudit = options?.preserveAudit === true;
  const strict = options?.strictReadonlyWrites === true;
  const hookWrittenKeys = options?.hookWrittenKeys;
  let result = data;
  for (const [name, def] of Object.entries(fields)) {
    if (!isRuntimeOwnedField(def)) continue;
    if (!(name in (result as Record<string, unknown>))) continue;
    // Own-property, never `in`: a field name is `^[a-z_][a-z0-9_]*$`, which
    // admits `constructor` / `valueOf` — inherited from `Object.prototype` on
    // any plain snapshot, so `in` would call a hook stamp caller-supplied and
    // strip it.
    if (!Object.prototype.hasOwnProperty.call(supplied, name)) continue; // hook/middleware stamp — keep
    // [#14259] ...or a hook ASSIGNED it on THIS row. Asked BEFORE the value
    // comparison because it answers by RECORD the question the comparison is
    // only a proxy for: `Object.is` reads "the hook re-issued the record number
    // the caller also submitted" as "the hook never touched the key", and the
    // two demand opposite verdicts. That is #6339's own argument against the
    // key SET, applied to the values that replaced it.
    if (hookWrittenKeys?.has(name)) continue; // the hook wrote this value — keep
    // [#6339] ...and it must still BE the caller's value. A hook that overwrote
    // this key wrote a PLATFORM value, and deleting that is what sent records
    // to the database holding a sequence number the hook had just replaced.
    // `Object.is`, not `===`: `===` reports NaN !== NaN, which would read a
    // caller-forged NaN as "a hook rewrote it" and KEEP the forgery — the one
    // input where the loose operator inverts the verdict.
    //
    // [#14259] STAYS as the fallback for every key the record above has nothing
    // to say about — a call site passing no `hookWrittenKeys`, and a row whose
    // hook replaced the payload object. ⛔ Not "keep everything": the fallback
    // over-strips, which is the only safe direction.
    if (!Object.is((result as Record<string, unknown>)[name], supplied[name])) continue;
    if (preserveAudit && isPreservableUnderAudit(name, def)) continue; // historical import reinstates it
    if (result === data) result = { ...data };
    delete (result as Record<string, unknown>)[name];
    // [#8214] The insert side carried the same false "COMMITTED WITHOUT IT"
    // claim under `strictReadonlyWrites`, and the card marked that UNVERIFIED.
    // Measured on `origin/main`, real `ObjectQL` + a recording driver, one
    // `autonumber` seeded by the caller: `refusedCode
    // ERR_READONLY_FIELD_REJECTED`, `driverCreates 0`, `warnLines 1`,
    // `claimsCommitted true`. It reproduces — `engine.insert` throws after this
    // pass and before any driver dispatch, exactly as `update` does.
    logger?.warn?.(
      runtimeOwnedStripWarning(name, String(def?.type), objectSchema?.name, {
        strict,
        preserveAuditApplies: isPreservableUnderAudit(name, def),
      }),
    );
  }
  return result;
}

/**
 * The `managedBy` buckets whose columns carry their own fail-closed refusal, and
 * which {@link staticReadonlyInsertSubject} therefore leaves alone.
 *
 * ## Why a list and not "`managedBy` is set" (maintainer ruling 2026-09-05, #15719)
 *
 * The carve-over from the deleted ingress copy tested `managedBy` for mere
 * PRESENCE, which is wider than the ADR-0086 argument it rests on. The enum's
 * own docblock (`object.zod.ts`, "Enforcement happens in three places", item 3)
 * splits the seven buckets by whether an engine write guard fails closed on a
 * user-context generic write, and that split is this list:
 *
 * | bucket         | its own refusal                              | this strip |
 * | -------------- | -------------------------------------------- | ---------- |
 * | `engine-owned` | ADR-0103 engine-owned write guard             | steps around |
 * | `append-only`  | ADR-0103, same guard (locked default)         | steps around |
 * | `synced`       | ADR-0103 guard, `userActions` locked (ADR-0153 D4) | steps around |
 * | `better-auth`  | ADR-0092 identity write guard                 | steps around |
 * | `platform`     | none — full user CRUD by default              | JUDGES     |
 * | `config`       | none — admin-authored, writable by default    | JUDGES     |
 * | `system-data`  | none — "admin/user-writable DATA" by its own definition | JUDGES |
 *
 * The three on the right are where the ruled asymmetry lived: their data is the
 * user's, the UPDATE path has always stripped a static `readonly` write to them,
 * and only CREATE let one through. On them "one semantics, one enforcement
 * point" (#14147) is now literally true.
 *
 * ## The census the ruling made binding, measured on `origin/main`
 *
 * 81 object declarations in this tree carry `managedBy`; **0** of them carry a
 * name outside the `sys_` namespace. So the `sys_` test below keeps every
 * SHIPPED object exempt exactly as before — 20 of them in the three judging
 * buckets, holding 64 static `readonly` columns between them — and this
 * narrowing reaches only APP-AUTHORED objects, which is the population the
 * ruling is about.
 *
 * Those 64 columns are also why the ruling's fallback ("leave it, if the
 * user-writable buckets' readonly columns already carry their own 403") does
 * not apply: 14 are the ADR-0086 package-provenance family (`package_id`,
 * `managed_by`, `customized`, `drift_status`, `drift_detail`, `is_system`, all
 * on `config` objects) and the other 50 are `id` / `created_at` / `updated_at`
 * stamps, which that guard does not reach.
 *
 * ⚠️ An UNRECOGNISED value is deliberately NOT read as platform-internal. The
 * one legacy value that can still arrive is `'system'`, retired in protocol 17
 * (#3355) and converted to `'system-data'` — a judging bucket — so exempting
 * unknowns would exempt precisely the rows that conversion targets. Over-strip
 * is the safe direction here, as it is everywhere else in this file.
 *
 * ⛔ Not exported: the ruling narrows an exclusion, it does not add surface.
 * `staticReadonlyInsertSubject`'s own tests pin this list against the spec
 * enum, so a seventh bucket fails there rather than landing silently on the
 * judging side.
 */
const PLATFORM_INTERNAL_MANAGED_BUCKETS: ReadonlySet<string> = new Set([
  'engine-owned',
  'append-only',
  'synced',
  'better-auth',
]);

/**
 * The INSERT-side subject of {@link stripReadonlyFields}: the schema
 * VIEW an `engine.insert` static-`readonly` pass may judge, or `null` when the
 * object has nothing for it to judge (the common case, and the cheap exit).
 *
 * ## Why the insert side needs a view at all
 *
 * The maintainer ruling of 2026-09-03 (option C) made a static `readonly` field
 * enforced IN THE ENGINE on INSERT for non-system callers, exactly as on UPDATE,
 * and superseded the 2026-07-24 row "INSERT (all callers) exempt". The
 * enforcement is {@link stripReadonlyFields} itself — one implementation, one
 * semantics — and the boundary copy that used to run at the DataProtocol ingress
 * (`stripReadonlyForInsert`, metadata-protocol) is deleted rather than kept as a
 * second one.
 *
 * What does NOT come across is that copy's job of deciding WHICH fields the
 * create-side strip owns, and those two exclusions are load-bearing:
 *
 *  - **Runtime-owned types** ({@link isRuntimeOwnedField}) are already stripped
 *    on this path by {@link stripRuntimeOwnedFields}, under the WIDER
 *    `preserveAudit` exemption a historical import needs to reinstate its legacy
 *    record numbers. Re-judging them here — without that flag, see
 *    below — would delete exactly what the pass before it legitimately kept. The
 *    warning would also be wrong: the spec injects `readonly: true` onto every
 *    `autonumber`, so `stripReadonlyFields` would report an author-declared lock
 *    where `runtimeOwnedStripWarning` states the true, actionable reason.
 *
 *  - **Platform-internal objects** — the reserved `sys_` namespace, and the
 *    {@link PLATFORM_INTERNAL_MANAGED_BUCKETS} half of `managedBy` — carry
 *    their OWN field-write governance that a silent strip must not pre-empt
 *    (ADR-0086): a forged `managed_by: 'package'` or `package_id` on
 *    `sys_permission_set` is REFUSED with a 403, and several of those columns
 *    are `readonly`, so stripping them would silently swallow the payload the
 *    guard exists to reject. That boundary is the deleted copy's
 *    (`applySystemFields` draws the same platform-vs-authored line) and it was
 *    ruled on its own merits, NOT on the "INSERT is exempt" row that ruling C
 *    superseded — so it is carried over rather than dropped in passing. The
 *    threat this strip answers is an app's approval/status/verdict column, never
 *    `sys_`.
 *
 * ⚠️ The UPDATE path applies NEITHER exclusion, deliberately: it has no
 * runtime-owned sibling pass, and its own platform-object posture predates both
 * rulings. That remaining asymmetry is the create side's, and it is stated here
 * rather than re-derived at the call site.
 */
export function staticReadonlyInsertSubject(
  objectSchema: { name?: string; managedBy?: unknown; fields?: Record<string, ConditionalFieldDef> } | undefined | null,
): { name?: string; fields: Record<string, ConditionalFieldDef> } | null {
  const fields = objectSchema?.fields;
  if (!fields) return null;
  // [#15719] The BUCKET, not the mere presence of the key — see
  // {@link PLATFORM_INTERNAL_MANAGED_BUCKETS} for the split and the census.
  if (typeof objectSchema?.managedBy === 'string'
    && PLATFORM_INTERNAL_MANAGED_BUCKETS.has(objectSchema.managedBy)) return null;
  if (String(objectSchema?.name ?? '').startsWith('sys_')) return null;
  const subject: Record<string, ConditionalFieldDef> = {};
  let any = false;
  for (const [name, def] of Object.entries(fields)) {
    if (!def?.readonly) continue;
    if (isRuntimeOwnedField(def)) continue;
    subject[name] = def;
    any = true;
  }
  if (!any) return null;
  return { name: objectSchema?.name, fields: subject };
}

/**
 * THE loud half of the `preserveAudit` ruling — a
 * non-system INSERT that asks for the historical-import exemption is TOLD it
 * does not exist on this path.
 *
 * ## Why the create side refuses an exemption the update side grants
 *
 * `FieldSchema.readonly`'s `.describe()` promised the `preserveAudit` exemption
 * on BOTH write paths, and `docs/protocol/objectql/security.mdx` agreed.
 * Only UPDATE ever implemented it: {@link stripReadonlyFields} consults
 * {@link isPreservableUnderAudit} when the caller passes the flag, while the
 * create-side strip has never read `preserveAudit` at all — `isSystem` is its
 * only exemption. REST import's `treatAsHistorical` puts `preserveAudit: true`
 * on the write context and creates through that seam, so ONE historical import
 * PRESERVED an author-declared `readonly` business column (`closed_at`,
 * `resolved_by`) on the rows it updated and SILENTLY DROPPED it on the rows it
 * created.
 *
 * **Maintainer ruling, 2026-08-08 (option 2):** the ENFORCEMENT is the truth and
 * the contract was narrowed to it — the exemption is UPDATE-only, and the create
 * side keeps honouring `isSystem` alone. Honouring `preserveAudit` here instead
 * would hand a NON-system caller (`treatAsHistorical` arrives on an ordinary
 * REST import request) the ability to seed the approval/status columns the strip
 * exists to protect, in one POST — the create-side threat model reversed, for a
 * capability with no measured consumer. Replaying archival readonly facts on
 * INSERT is available today from a system context.
 *
 * ⚠️ **That ruling is untouched by the 2026-09-03 ruling** which moved this
 * strip into the engine: ruling C changed WHERE the create-side static strip
 * runs, not WHAT exempts it. So `engine.insert` calls {@link
 * stripReadonlyFields} WITHOUT `preserveAudit` over
 * {@link staticReadonlyInsertSubject}, and emits this line when the flag was
 * requested and something was actually removed.
 *
 * ## Why it is a WARNING and not a throw — measured, not assumed
 *
 * The ruling made loudness binding and left the SHAPE to whichever one can be
 * both loud and non-breaking. A throw cannot: `runImport`'s per-row writer
 * collects a write error into `toFailedResult(rowNo, res.error)` rather than
 * aborting the run, so refusing here would not stop a historical import — it
 * would convert every row it CREATES into a failed row while the rows it updates
 * still succeed. And the trigger is not exotic: the audit family itself
 * (`created_at` / `created_by` / `updated_at` / `updated_by`) is `readonly: true`
 * in the registry's `AUDIT_FIELD_DEFS`, so an ordinary export→historical-import
 * round-trip carries readonly columns on every row. Measured when the ruling
 * landed: a throwing variant took the historical import of 2 new rows from
 * `{created: 2, errors: 0}` to `{created: 0, errors: 2}`.
 *
 * The silence this replaces was specific: the drop itself already surfaces
 * through the dropped-field channel, but a caller who EXPLICITLY asked for the
 * exemption could not tell "your fields were stripped by the ordinary rule" from
 * "the exemption you requested does not exist on this path". This says the
 * second one, by name. It fires ONLY when `preserveAudit` was requested AND
 * something was actually removed — a request that loses nothing has nothing to
 * report — and one line per CALL, not per row, because a log line has no
 * per-row slot: the union of what the batch lost is the only view one line can
 * represent (the same aggregation `onFieldsDropped` already applies, and reads
 * the same way).
 *
 * ⚠️ So read a name in this line as "AT LEAST ONE row lost this field", never
 * "every row lost the same set". The strip is NOT uniform across a batch:
 * `engine.insert` hands {@link stripReadonlyFields} the option
 * `hookWrittenKeys: rowHookWrittenKeys[i]` (maintainer ruling C, #14147) — one
 * recording armed per ROW, whose only power is to turn a STRIP into a KEEP — so
 * a hook that stamps a protected key on some rows and not others makes those
 * rows lose DIFFERENT sets. That is the granularity both `hookWrittenKeys`
 * option docs above already state.
 */
export function preserveAuditIgnoredOnInsertWarning(object: string, fields: readonly string[]): string {
  return (
    `preserveAudit is UPDATE-only and was IGNORED on this INSERT` +
    `${object ? ` (object '${object}')` : ''}: the historical-import exemption applies when a ` +
    `record is UPDATED, never when it is created, so the readonly field(s) ${fields.join(', ')} were ` +
    `STRIPPED from this create rather than preserved. To replay archival readonly facts on INSERT, ` +
    `write from a system context (\`context.isSystem\`) — a non-system create may not seed a readonly ` +
    `column.`
  );
}

/**
 * What the strip knows about the write at the moment it composes a line (#8214).
 *
 * Both members exist for the same reason and follow the same rule: **a strip
 * message may state only what is true of the call in front of it.** Neither is
 * a wording preference — each replaces a sentence that was measurably false for
 * a real caller.
 *
 * Both default to `false`, and the default is the CONSERVATIVE reading, not the
 * common one: an unset flag never claims a commit that may not happen and never
 * advertises a remedy that may not work. A caller that knows better says so.
 * #8141 is the standing reason — its defect was a line offering `isSystem` to a
 * caller for whom that exemption was the strictly worse posture, and a message
 * that guesses optimistically reproduces it.
 */
export interface StripWarningOptions {
  /**
   * The write passed `options.strictReadonlyWrites` (#5126), so the drop this
   * line reports will REFUSE the whole write instead of shrinking it.
   *
   * Measured on `origin/main` before this option existed (real `ObjectQL` + a
   * recording driver, by-id update of an object with a `readonly` field,
   * `{ strictReadonlyWrites: true }`): `refusedCode ERR_READONLY_FIELD_REJECTED`,
   * `driverWrites 0`, `warnLines 1`, and the one line said the update was
   * "COMMITTED WITHOUT IT". Nothing was written and the log promised a partial
   * commit — the #4632 shape inverted, sending a reader to hunt for a row that
   * was never touched. The INSERT side reproduced identically
   * (`runtimeOwnedStripWarning`, `driverCreates 0`), which is why this option
   * is shared by both messages rather than being an update-path patch.
   *
   * ⚠️ The strip is NOT the seam that decides the refusal, so this flag is the
   * caller's assertion, not a derivation: `assertNoStrictDrops()` in `engine.ts`
   * throws afterwards. It is safe to state as fact here because the two are
   * driven off the SAME drop — a field this function is called for is a field
   * `reportDroppedFields` records and `assertNoStrictDrops` then refuses on,
   * including the `addressKey` case, which is excluded from both channels by
   * one predicate (#8141). Adding a drop path that skips one channel and not
   * the other would falsify this line; keep the two fed from one fact.
   */
  readonly strict?: boolean;
  /**
   * Which write this line is about. Default `'update'`, which is what
   * every pre-existing caller means and what keeps their bytes identical.
   *
   * It exists because ruling C put the static strip on the CREATE path too, and
   * three of this message's sentences were update-shaped: "the update is being
   * COMMITTED WITHOUT IT", "a beforeUpdate hook does NOT need this", and the
   * `preserveAudit` remedy — which on a create is not merely mis-worded but
   * FALSE, the exemption being UPDATE-only by the 2026-08-08 ruling. Offering a
   * remedy that would not have worked is the defect already removed once from this very
   * message (it told a caller to pass `isSystem: true`, a strictly worse posture,
   * to silence a line that should never have printed). Rather than repeat it, the
   * create path says `verb: 'insert'` and this message drops the sentence.
   */
  readonly verb?: 'update' | 'insert';
  /**
   * `{ context: { preserveAudit: true } }` (#3493) would have KEPT this exact
   * field — so naming it is a remedy the reader can act on.
   *
   * DERIVED from {@link isPreservableUnderAudit} at the call site, never from a
   * hand-written description of the whitelist. That is the whole point: the
   * whitelist is `AUDIT_TIMELINE_FIELDS` plus any non-`system` field, and its
   * second limb is under active revision (#8215 — it currently sweeps in a
   * platform object's own primary key). A sentence DESCRIBING the whitelist
   * becomes false the day that lands; a sentence gated on the predicate narrows
   * with it, automatically and with no second declaration to forget.
   *
   * It is also why the remedy is targeted rather than blanket. `preserveAudit`
   * does not help every stripped `readonly` field: a non-audit `system` column
   * (`organization_id` — tenancy) is stripped under `preserveAudit` too, and
   * measured, today's blanket-free wording is right about that one by accident.
   * Offering the flag there would repeat #8141's defect one exemption over.
   */
  readonly preserveAuditApplies?: boolean;
  /**
   * [#47162] The field is a roll-up `summary`. No application code stores a
   * value in one on an update, so there the line names neither a hook nor a
   * system context as an app's way to write it. On a create it names both: a
   * `beforeInsert` hook sets the value a record is created with.
   */
  readonly rollUp?: boolean;
}

/**
 * The `preserveAudit` remedy sentence, emitted only when the flag would really
 * have kept the field this line names. See {@link StripWarningOptions}.
 */
function preserveAuditRemedySentence(options?: StripWarningOptions): string {
  // ⛔ Never on a create: `preserveAudit` is an UPDATE-path exemption
  // (maintainer, 2026-08-08), so on the insert path this whole sentence would
  // advertise a remedy that cannot work. The create side's own line —
  // `preserveAuditIgnoredOnInsertWarning` — says the opposite, by name, and
  // only to the caller who actually asked for the exemption.
  if (options?.verb === 'insert') return '';
  if (options?.preserveAuditApplies !== true) return '';
  return (
    ` A historical import restoring this record's own earlier values does NOT need that blanket ` +
    `exemption: pass the narrower historical-import context { context: { preserveAudit: true } }, ` +
    `which reinstates THIS field while the rest of the strip stays in force.`
  );
}

/**
 * The "observe instead of reading this log" sentence. Under strict the write is
 * refused, so "detect drops programmatically" is not the remedy on offer —
 * dropping strict is. Same sentence the refusal error itself ends on, so the
 * log line and `ReadonlyFieldRejectedError` point the same way.
 */
function observeInsteadSentence(options?: StripWarningOptions): string {
  return options?.strict === true
    ? ` To let the strip happen and merely observe it instead of refusing the write, drop ` +
        `options.strictReadonlyWrites and pass options.onFieldsDropped.`
    : ` To detect drops programmatically instead of reading ` +
        `this log, pass options.onFieldsDropped.`;
}

/**
 * The message the runtime-owned strip logs per dropped field (#5503). Exported
 * so the pin test asserts the CONTRACT of this text rather than its wording.
 *
 * Deliberately distinct from {@link readonlyStripWarning}: the author never
 * wrote `readonly: true` on an `autonumber` field, so "this field is read-only"
 * alone reads as a bug report against their own metadata. The message has to
 * name WHY the value is refused (the runtime issues it) and WHICH legitimate
 * writer paths still may set it. Same `warn` level, for the same reason spelled
 * out on {@link readonlyStripWarning}: this seam cannot tell a hostile forged
 * body from a trusted server-side writer that simply forgot to declare itself.
 *
 * [#8214] Its `preserveAudit` clause is now gated on
 * {@link StripWarningOptions.preserveAuditApplies} rather than printed
 * unconditionally. The clause was RIGHT for every field measured — a declared
 * `autonumber` is not `system`, so the whitelist keeps it — and it stays
 * printed for those. What changed is that the two sibling messages now derive
 * their remedy set from ONE predicate instead of each carrying its own opinion,
 * which is the disagreement #8214 was filed about.
 */
export function runtimeOwnedStripWarning(
  field: string,
  type: string,
  object?: string,
  options?: StripWarningOptions,
): string {
  const on = object ? ` on '${object}'` : '';
  const audit = options?.preserveAuditApplies === true;
  const consequence =
    options?.strict === true
      ? `DROPPED and the write is being REFUSED ENTIRELY — the runtime issues this value from its ` +
        `sequence, and this write passed options.strictReadonlyWrites, so NOTHING is written: not ` +
        `this column, and not the fields that would have survived the strip. The call throws ` +
        `ERR_READONLY_FIELD_REJECTED rather than returning success.`
      : `DROPPED and the write is being COMMITTED WITHOUT IT — the runtime issues this value from its ` +
        `sequence, so the call returns success while the column holds the generated number, not the one ` +
        `sent.`;
  return (
    `Field '${field}'${on} is a runtime-owned '${type}' field: the caller-supplied value was ` +
    consequence +
    ` Server-side code that legitimately sets it (seed replay, a migration) must ` +
    `declare itself trusted by passing { context: { isSystem: true } }` +
    (audit
      ? `; a data import reinstating ` +
        `legacy record numbers uses the historical-import context ({ context: { preserveAudit: true } }), ` +
        `which reinstates THIS field while the rest of the strip stays in force. ` +
        `A beforeInsert/beforeUpdate hook does NOT need either — hook-written keys are not ` +
        `caller-supplied.`
      : `. A beforeInsert/beforeUpdate hook does NOT need it — hook-written keys are not ` +
        `caller-supplied.`) +
    observeInsteadSentence(options) +
    ` Forged record numbers from untrusted client input are ` +
    `expected here and need no action.`
  );
}

/**
 * The message {@link stripReadonlyFields} logs per dropped field (#4903).
 * Exported so the pin test asserts the CONTRACT of this text — consequence,
 * `isSystem` remedy, `onFieldsDropped` remedy — rather than its wording.
 *
 * ### [#8214] Two claims that were false, and are now conditioned on the fact
 *
 * 1. **The commit.** "COMMITTED WITHOUT IT" is the DEFAULT strip's consequence
 *    and stays byte-identical there. Under `strictReadonlyWrites` it was a lie:
 *    nothing is written at all. See {@link StripWarningOptions.strict} for the
 *    measurement. The line is NOT dropped in strict mode — the level argument
 *    below is that `warn` exists so real forgery attempts stay visible, and a
 *    forged write that got REFUSED is the case that most deserves a line. Only
 *    the claim of a commit goes.
 * 2. **The remedy.** The message named `{ context: { isSystem: true } }`, the
 *    BLANKET exemption from the whole strip, and never `preserveAudit` (#3493),
 *    the narrower whitelist this strip actually honours three lines up. An
 *    import that forgot the flag read this line and was steered to the strictly
 *    worse posture — the identical failure #8141 fixed one remedy over. It is
 *    offered per-field rather than always, and derived rather than described;
 *    {@link StripWarningOptions.preserveAuditApplies} argues both.
 *
 * What did NOT change, deliberately: the level (`warn`), and the requirement
 * that every surviving line name the FIELD, the CONSEQUENCE and a REMEDY THAT
 * IS TRUE FOR THAT CASE. And the write's own address still logs nothing at all
 * (#8141) — in strict mode as well, since `addressKey` is consulted before this
 * message is composed in either mode.
 */
export function readonlyStripWarning(
  field: string,
  object?: string,
  options?: StripWarningOptions,
): string {
  const on = object ? ` on '${object}'` : '';
  const insert = options?.verb === 'insert';
  const noun = insert ? 'create' : 'update';
  const consequence =
    options?.strict === true
      ? `the caller-supplied value was DROPPED and the ${noun} is being REFUSED ENTIRELY — this ` +
        `write passed options.strictReadonlyWrites, so NOTHING is written: not this column, and ` +
        `not the fields that would have survived the strip. The call throws ` +
        `ERR_READONLY_FIELD_REJECTED rather than returning success.`
      : insert
        ? `the caller-supplied value was DROPPED and the create ` +
          `is being COMMITTED WITHOUT IT — the call returns success while this column takes its ` +
          `declared defaultValue instead of the value you sent.`
        : `the caller-supplied value was DROPPED and the update ` +
          `is being COMMITTED WITHOUT IT — the call returns success while this column keeps its stored ` +
          `value.`;
  return (
    `Field '${field}'${on} is read-only: ` +
    consequence +
    (options?.rollUp === true && !insert
      ? ` It is a roll-up the engine computes from the child records. Only platform code writes one on an update, by ` +
        `passing { context: { isSystem: true } }; application code (a hook, a flow, an action, a job) does not, with a ` +
        `system context or without. For another number, declare a field of its own with an 'expression' that reads ` +
        `the roll-up.`
      : ` Server-side code that legitimately writes read-only columns (a plugin, a cron / ` +
        `background job persisting a system-computed value) must declare itself trusted by passing ` +
        `{ context: { isSystem: true } } on the write; ` +
        `a ${insert ? 'beforeInsert' : 'beforeUpdate'} ` +
        `hook does NOT need this because hook-written keys are not caller-supplied.`) +
    preserveAuditRemedySentence(options) +
    observeInsteadSentence(options) +
    ` Forged read-only keys from untrusted client ` +
    `input are expected here and need no action.`
  );
}

/**
 * The audit / attribution family — the "original timeline" a historical import
 * (`preserveAudit`) is allowed to reinstate even though these columns are
 * `system` + `readonly`. DERIVED from the spec's `AUDIT_PROVENANCE_FIELDS`
 * (#3786) — the same tuple the registry's injection table is keyed by — so
 * this set and the injected columns cannot drift apart. The old literal here
 * carried a "kept in sync with the registry" comment and no mechanism.
 */
const AUDIT_TIMELINE_FIELDS: ReadonlySet<string> = new Set(AUDIT_PROVENANCE_FIELDS);

/**
 * Whether a caller-supplied `readonly` field may be REINSTATED by an opt-in
 * historical import (`preserveAudit`), rather than stripped (#3493). Allows:
 *  - the audit/timestamp family (`created_*` / `updated_*`) — the timeline the
 *    feature exists to preserve; and
 *  - author-declared business `readonly` fields (`closed_at`, `resolved_by`, …),
 *    i.e. anything NOT flagged `system: true`.
 * Still strips platform-managed `system` columns outside the audit family
 * (`organization_id` / tenancy, generated columns): a historical import may
 * reinstate established facts, but must not forge tenancy or system-generated
 * values.
 *
 * ### [#8215] …and NEVER the row's own primary key
 *
 * The second limb used to read every platform object's `id` as an
 * author-declared business field, because platform objects declare it
 * `readonly: true` and nothing flags it `system` (`sys_user_preference`:
 * `Field.text({ label: 'Preference ID', required: true, readonly: true })`).
 * So on a `preserveAudit` by-id update the strip KEPT `id` and the driver
 * received `SET id = 'rec_1' WHERE id = 'rec_1'` — from exactly the caller
 * least able to diagnose it: a bulk historical import whose payload never
 * named an `id` at all (the REST ingress folds the path id into every update
 * body, #6479).
 *
 * The primary key fails both of the whitelist's own tests:
 *  - it is the ADDRESS of the write, not a fact being restored — #3493 scoped
 *    this flag to "reinstate the original timeline", and a row's address is
 *    not part of its timeline;
 *  - the strip protects it for a STORE-PORTABILITY reason, not an authorship
 *    one — a same-value primary-key write is a no-op on SQL but an outright
 *    rejection on stores with immutable primary keys (#6435 / #8141), so
 *    "the author marked it readonly, the importer may reinstate it" never
 *    described this column.
 *
 * Keyed on {@link SystemFieldName.ID}, the platform-wide primary-key role:
 * the driver provisions `id` on every physical table, unconditionally
 * (`resolveInjectedSystemColumns` reports it even under `systemFields:
 * false`), so the name IS the role — there is no per-field `primaryKey`
 * marker in the spec for a def-based test to read. Consulted before the
 * audit-family limb to state priority, not to change it (`id` is not in the
 * family). This also governs {@link stripRuntimeOwnedFields}: an `autonumber`
 * primary key seeded under a `preserveAudit` insert is now stripped like any
 * other caller-supplied record number — #5503's "reinstate legacy record
 * numbers" case is the business identifier (`account_number`), which stays
 * preservable; the record's address never was one.
 */
function isPreservableUnderAudit(name: string, def: ConditionalFieldDef): boolean {
  if (name === SystemFieldName.ID) return false;
  if (AUDIT_TIMELINE_FIELDS.has(name)) return true;
  return def.system !== true;
}

/**
 * A rule needs the prior record if it reasons about the transition or compares
 * against unchanged fields (`state_machine` / `cross_field` / `script`), or if
 * it is a `conditional` — its `when` predicate is evaluated against the MERGED
 * record, which is only a faithful view of the record with the prior state in
 * hand. `format` and `json_schema` only inspect the incoming value, so they
 * never need it.
 */
function ruleNeedsPrior(r: unknown): boolean {
  if (r == null || typeof r !== 'object') return false;
  const type = (r as BaseRule).type;
  if (type === 'state_machine' || type === 'cross_field' || type === 'script') {
    return true;
  }
  if (type === 'conditional') {
    const c = r as ConditionalRule;
    // #4649 — a `conditional` needs the prior record as soon as it declares a
    // `when`, not merely when a BRANCH does. `when` is evaluated against the
    // merged record, so without the prior state it reads a PATCH as if it were
    // the whole record: a `when` referencing an unchanged field used to fault
    // (and skip the rule), and under fail-closed evaluation it would reject
    // legitimate partial updates instead. Fetching is what makes the merged
    // record total, and totality is what makes fail-closed safe.
    return c.when != null || ruleNeedsPrior(c.then) || ruleNeedsPrior(c.otherwise);
  }
  return false;
}


/** Field-level conditional rules (B2): a field is required / read-only when its
 *  CEL predicate is TRUE over the record. */
interface ConditionalFieldOption {
  value?: unknown;
  /** Author-declared display label — names a state in a `state_machine` refusal. */
  label?: string;
  /** Per-option visibility predicate (CEL) — objectui#2284. */
  visibleWhen?: string | Expression;
}

interface ConditionalFieldDef {
  /** Author-declared display label, used to name the field in messages (#3957). */
  label?: string;
  // The ONLY predicate slot. The retired `conditionalRequired` alias (#3754 /
  // #3855) is no longer read here: every path that hands this validator a
  // STORED field definition now replays the ADR-0087 conversion chain at
  // rehydration (#3903 — `applyConversionsToStoredItem`, retired entries
  // included), so a pre-17 row arrives with the alias already lowered into
  // `requiredWhen`. Authored metadata never carried it (FieldSchema
  // tombstones the key). A caller handing raw, unconverted legacy input is
  // off-contract — PD #12: no consumer-side dialect fallback returns here.
  requiredWhen?: string | Expression;
  readonlyWhen?: string | Expression;
  /**
   * [ADR-0113 D1, as amended] The static write contract and the field's own
   * visibility predicate — read together, and only together: a field that
   * declares both is required WHEN SHOWN ({@link evaluateRequiredWhenShown}).
   * A field-level `visibleWhen` on a field that is not `required` is display
   * only, and nothing here reads it.
   */
  required?: boolean;
  visibleWhen?: string | Expression;
  /** Static, unconditional read-only flag (`field.readonly`). #2948. */
  readonly?: boolean;
  /** Auto-injected platform/audit field (`field.system`). Distinguishes the
   *  audit family / tenancy columns from author-declared business fields when
   *  a historical import (`preserveAudit`) relaxes the readonly strip. #3493. */
  system?: boolean;
  /** Field type — scopes per-option `visibleWhen` enforcement to choice fields. */
  type?: string;
  /** select/multiselect/radio/checkboxes options; an option may gate itself with `visibleWhen`. */
  options?: Array<ConditionalFieldOption | null | undefined>;
  /** The shared picklist the field's options are folded from — the bundle
   *  address of an option label the field itself does not translate. */
  picklist?: string;
}

/**
 * Choice fields whose picked value(s) are drawn from `options`. Includes the
 * multi-value `checkboxes` (its client widget cascades identically to
 * `multiselect`, objectui#2715) so its gated options are enforced server-side too.
 */
const CHOICE_FIELD_TYPES = new Set(['select', 'multiselect', 'radio', 'checkboxes']);

/** True when a choice field carries at least one option gated by `visibleWhen`. */
function fieldHasOptionVisibility(def: ConditionalFieldDef | undefined | null): boolean {
  if (!def || !CHOICE_FIELD_TYPES.has(String(def.type))) return false;
  return Array.isArray(def.options) && def.options.some((o) => o != null && o.visibleWhen != null);
}

function isMissing(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

/**
 * Whether a `requiredWhen` field that is required now holds no value. An
 * `address` is judged as `required` judges it, so one with no filled part is
 * missing here too.
 */
function isMissingForRequiredWhen(def: ConditionalFieldDef, v: unknown): boolean {
  return def.type === 'address' ? isEmptyForRequired({ type: def.type }, v) : isMissing(v);
}

/** True when any field declares a conditional rule that needs the merged/prior
 *  record to evaluate (so the engine fetches `previous` on update). Per-option
 *  `visibleWhen` counts too — a cascade predicate can reference an unchanged
 *  sibling that only `previous` supplies (objectui#2284). */
function fieldsNeedPrior(fields: Record<string, ConditionalFieldDef> | undefined): boolean {
  if (!fields) return false;
  // [ADR-0113 D1, as amended] A field required only when shown counts: the
  // reveal-without-filling refusal compares against the prior record. A plain
  // `required` with no `visibleWhen` does not, and keeps D1's no-prior-read
  // path (the over-approximation that path exists to protect).
  return Object.values(fields).some(
    (f) => f && (f.requiredWhen || f.readonlyWhen || fieldHasOptionVisibility(f) || requiredWhenShown(f)),
  );
}

/** Normalize an author-time ExpressionInput into the canonical envelope. */
function toExpression(cond: string | Expression): Expression {
  return typeof cond === 'string' ? { dialect: 'cel', source: cond } : cond;
}

/**
 * The CEL scope roots the acting user is mounted under, so a predicate that
 * NEEDS a user can be told apart from one that does not.
 *
 * ADR-0068 D1's canonical root is `current_user`; `@objectstack/formula`'s
 * `buildScope` mounts the SAME `EvalUser` object under `user`, `ctx.user` and
 * `os.user` as aliases, and mounts none of them when the evaluation carries no
 * user. `ctx` and `os` are listed at bare-root granularity because that is what
 * {@link collectCelRootIdentifiers} reports — and that is exact at the
 * option-visibility call site rather than merely conservative:
 * {@link evaluateOptionVisibility} evaluates with
 * `{ record, previous, user, permissions }` and nothing else, so `buildScope`
 * has no `org`/`env` to mount `os` from and no other source for `ctx`
 * (`permissions` mounts no root at all — it reaches `can` through the
 * environment, #18783). Both roots are therefore bound there if and only if a
 * user is. At the formula plan's call site (`formulaValuesFor`, through
 * `readsUserRoot`) it is only conservative: `applyFormulaPlan` mounts `os.org`
 * from the tenant with no user, so a formula reading only `os.org` is marked
 * too — the strict direction, the unconditional `required`.
 */
const USER_SCOPE_ROOTS: readonly string[] = ['current_user', 'user', 'ctx', 'os'];

/** Parsed-root memo — the twin of {@link parentRootCache}, same fixed sources. */
const userRootCache = new Map<string, boolean>();

/**
 * Does this predicate reference the acting user under any root
 * {@link USER_SCOPE_ROOTS} names?
 *
 * Read off the parsed CEL AST ({@link collectCelRootIdentifiers}), the same
 * reader {@link readsParentRoot} uses — **never** off the evaluation fault's
 * text, which was measured on this tree to be an unreliable key for the same
 * question: with no acting user, `'admin' in current_user.positions` reports
 * `Unknown variable: current_user`, but `'admin' in current_user.positions &&
 * record.typo == 1` reports `No such key: typo` instead. A message-matching key
 * would file that second predicate as a broken gate on every system write —
 * and, since a broken gate refuses the write (ADR-0137 D2), refuse every
 * seeded row that carries the gated value.
 *
 * A non-CEL dialect, an AST-only expression, or source that does not parse
 * answers `false`, i.e. the refusal. That is the safe direction and it is
 * not a lost case: `celEngine.evaluate` itself refuses an expression with no
 * `source` (`AST-only evaluation not yet supported; persist \`source\``), so
 * anything this reader cannot see is a predicate the evaluator could not have
 * run either, on any write, and it should be said loudly.
 */
export function readsUserRoot(cond: string | Expression): boolean {
  const expr = toExpression(cond);
  if (expr.dialect !== 'cel') return false;
  const source = typeof expr.source === 'string' ? expr.source : '';
  if (!source) return false;
  const cached = userRootCache.get(source);
  if (cached !== undefined) return cached;
  const roots = collectCelRootIdentifiers(source);
  const answer = roots.ok && roots.roots.some((r) => USER_SCOPE_ROOTS.includes(r));
  userRootCache.set(source, answer);
  return answer;
}

/**
 * Per-option authorization / cascade enforcement (objectui#2284).
 *
 * A `select` / `multiselect` / `radio` / `checkboxes` option may gate itself with
 * a `visibleWhen` CEL predicate, evaluated against the live record + `current_user`
 * (the same predicate the client uses to hide the option). Client-side hiding is
 * UX, not a security boundary — a caller can still submit a hidden value — so on
 * write we re-evaluate the predicate for the *picked* value(s) and reject any
 * that resolve cleanly to FALSE. This enforces both role/context gating
 * (`'admin' in current_user.positions`) and cascade integrity (`record.country ==
 * 'cn'`), server-side.
 *
 * Only WRITTEN fields are checked — an unchanged persisted value is left alone.
 *
 * ## A predicate that cannot be evaluated REFUSES the write (ADR-0137 D2)
 *
 * Ruled on #22402 (letter A): D2's submit-time refusal reaches this gate on the
 * write path, because it is the server's enforcement of who may pick the option
 * (ADR-0124 D1). A faulting predicate — an undeclared key, an unbound root or
 * member, a read through a reference, a computed key or receiver no build-time
 * verdict can judge, a `can` with no permission data — has produced no verdict,
 * and reading "no verdict" as "may pick it" is a role gate that is no gate. So
 * the write is refused through the field-rule envelope
 * ({@link unevaluableOptionGateError}: `rule_violation`,
 * `constraint.reason: 'unevaluable'`, `constraint.rule: 'visibleWhen'`, the
 * option as `value`), naming the option, the field and the fault. Nothing is
 * persisted: the refusal joins this call's `ValidationError`. The RENDER side is
 * untouched — ADR-0137 D3 keeps a faulting option offered in the form.
 *
 * Until that ruling this arm was fail-open (logged, allowed through), on the
 * reading that an option's visibility is not a field rule. That reading is
 * superseded here, and only here: the render direction stands.
 *
 * ## The one admitted fault: no acting user to ask about
 *
 * A system write — a declarative seed, an in-process job, anything with no
 * acting user — can never bind `current_user`, so a predicate that READS the
 * acting user faults on it by construction, on the correct path. That fault is
 * not a broken gate: there is no user for the gate to judge, and refusing it
 * would refuse every seeded row carrying a role-gated value. It stays admitted,
 * logged at `warn` with `meta.reason: 'no-acting-user'` (measured before that
 * line was split out: 27 identical lines on one ordinary boot of a seeded app,
 * one per seeded row). It needs BOTH facts — no user on the write AND a
 * predicate that reads one ({@link readsUserRoot}, off the AST). A system write
 * whose predicate names no user root and faults on a typo'd field is a broken
 * gate like any other, and is refused — exactly as a faulting `requiredWhen` or
 * `readonlyWhen` refuses a system write.
 *
 * [#18783] A grant-gated option — `current_user.can('crm_account', 'edit')` —
 * additionally needs the subject's effective object permissions, which the
 * engine resolves once per write and passes as `permissions`. With the map the
 * predicate evaluates and a clean FALSE refuses like any other; without it
 * `can` refuses loudly inside the evaluator, and that refusal is the fault the
 * write is refused with. A resolution FAILURE never reaches here: the engine
 * fails the write closed before evaluating.
 */
function evaluateOptionVisibility(
  fields: Record<string, ConditionalFieldDef> | undefined,
  data: Record<string, unknown>,
  merged: Record<string, unknown>,
  previous: PreviousBinding,
  timezone: string | undefined,
  currentUser: EvaluateRulesOptions['currentUser'],
  permissions: EvaluateRulesOptions['permissions'],
  errors: FieldValidationError[],
  logger: EvaluateRulesOptions['logger'],
  messages: ValidationMessageContext | undefined,
): void {
  if (!fields) return;
  const user = (currentUser ?? undefined) as any;
  for (const { name, def, value, opt } of pickedGatedOptions(fields, data)) {
    const res = ExpressionEngine.evaluate<boolean>(toExpression(opt.visibleWhen!), {
      ...ruleScope(merged, previous, timezone),
      user,
      // [#18783] What `current_user.can(object, verb)` is answered from. Passed
      // through as the engine resolved it: `undefined` leaves `can` loudly
      // unevaluable (the write is refused below, the fault naming the missing
      // input), never a quiet `false` — see `EvaluateRulesOptions`.
      permissions,
    });
    if (!res.ok) {
      // "No acting user to bind" needs BOTH facts — the write carries no user
      // AND the predicate asks for one. Either alone misfiles: a system write
      // whose predicate names no user root and faults on a typo'd field is a
      // real broken gate, and an authenticated caller's fault is the gate this
      // refusal exists for.
      const noActingUser = user === undefined;
      if (noActingUser && readsUserRoot(opt.visibleWhen!)) {
        logger?.warn?.(
          `option visibleWhen for '${name}=${String(value)}' not evaluated: no acting user to bind current_user (system write) — allowed through`,
          { field: name, value: String(value), reason: 'no-acting-user', error: res.error },
        );
        continue;
      }
      // [ADR-0137 D2, #22402 ruling A] Every other fault REFUSES the write,
      // naming the option, the field and the fault. Said in the log too: the
      // operator needs the broken gate there even though the caller is told.
      const refusal = unevaluableOptionGateError(name, value, res.error, opt.visibleWhen!, fields, previous);
      logger?.warn?.(
        `option visibleWhen for '${name}=${String(value)}' failed to evaluate `
          + `(${noActingUser ? 'system write' : 'authenticated caller'}: ${String(refusal.constraint?.fault)}) — write rejected`,
        { field: name, value: String(value), reason: 'predicate-fault', error: res.error },
      );
      errors.push(refusal);
      continue;
    }
    if (res.value === false) {
      errors.push(buildFieldError({
        field: name,
        code: 'invalid_option',
        def,
        value: String(value),
        messageKey: 'option_unavailable',
      }, messages));
    }
  }
}

/**
 * The gated options a write PICKS — one `{ field, value, option }` per picked
 * value whose matched option carries a `visibleWhen`.
 *
 * ONE reading of "which options does this write pick", shared by
 * {@link evaluateOptionVisibility} (which judges them) and
 * {@link optionVisibilityReadsPermissions} (which tells the engine whether the
 * write needs the permission map at all), so the two can never select
 * differently: a pick the evaluator judges without the map it needed is a `can`
 * gate silently not enforced.
 */
function* pickedGatedOptions(
  fields: Record<string, ConditionalFieldDef>,
  data: Record<string, unknown>,
): Generator<{ name: string; def: ConditionalFieldDef; value: unknown; opt: ConditionalFieldOption }> {
  for (const [name, def] of Object.entries(fields)) {
    // Only WRITTEN fields — an unchanged persisted value is left alone.
    if (!fieldHasOptionVisibility(def) || !(name in data)) continue;
    const raw = data[name];
    if (raw === undefined || raw === null || raw === '') continue;
    const picked = Array.isArray(raw) ? raw : [raw];
    for (const value of picked) {
      // Match by string form, mirroring the enum validator (record-validator
      // compares `String(...)`). A numeric option value sent/stored as a string
      // (or vice-versa) must still hit its gate, not silently fail-open.
      const opt = def.options!.find((o) => o != null && String(o.value) === String(value));
      // Unknown value (not in options) or an ungated option → nothing to enforce
      // here; an out-of-set value is the enum validator's concern, not ours.
      if (!opt || opt.visibleWhen == null) continue;
      yield { name, def, value, opt };
    }
  }
}

/** Parsed-call memo for {@link readsPermissionPredicate} — same fixed sources as {@link userRootCache}. */
const permissionPredicateCache = new Map<string, boolean>();

/**
 * Does this predicate CALL the permission predicate — a receiver call named
 * `can`, i.e. `current_user.can(object, verb)` or an ADR-0068 alias of it?
 *
 * Read off the canonical parse ({@link parseCelToAst}), never off the text: a
 * string literal that happens to contain `can(` is not a call, and a regex over
 * the source would resolve the whole permission map for it. Only the RECEIVER
 * form counts because it is the only form formula registers; a bare
 * `can(object, verb)` faults whatever the context carries, so the map would buy
 * it nothing.
 *
 * A non-CEL dialect, or a source that does not parse, answers `false`: the
 * evaluator runs the same parser and cannot evaluate what this cannot read, so
 * the map could not change its outcome.
 *
 * [#20082] Exported for the engine's two VALUE sites that bind `current_user`
 * — a `formula` field and a CEL `defaultValue` — so "does this expression need
 * the permission map?" has one answer for predicates and values alike.
 */
export function readsPermissionPredicate(cond: string | Expression): boolean {
  const expr = toExpression(cond);
  if (expr.dialect !== 'cel') return false;
  const source = typeof expr.source === 'string' ? expr.source : '';
  if (!source) return false;
  const cached = permissionPredicateCache.get(source);
  if (cached !== undefined) return cached;
  const answer = callsReceiverMethod(parseCelToAst(source), 'can');
  permissionPredicateCache.set(source, answer);
  return answer;
}

/** Walk a cel-js AST for a receiver call (`op: 'rcall'`, `args[0]` = method name) named `method`. */
function callsReceiverMethod(node: unknown, method: string): boolean {
  if (Array.isArray(node)) return node.some((child) => callsReceiverMethod(child, method));
  if (typeof node !== 'object' || node === null) return false;
  const { op, args } = node as { op?: unknown; args?: unknown };
  if (typeof op !== 'string') return false;
  if (op === 'rcall' && Array.isArray(args) && args[0] === method) return true;
  return callsReceiverMethod(args, method);
}

/**
 * [#18783] Does this write need the acting subject's effective object
 * permissions — does it PICK an option whose `visibleWhen` calls
 * `current_user.can(…)`?
 *
 * The engine asks this before resolving the map, so the map is resolved only
 * for a write it can change the verdict of: a write whose gates never mention
 * `can` pays nothing, and — the part that matters more — cannot be refused by a
 * resolution failure it never depended on. Selection is
 * {@link pickedGatedOptions}, the evaluator's own, so the two agree on every
 * pick by construction.
 */
export function optionVisibilityReadsPermissions(
  fields: Record<string, ConditionalFieldDef> | undefined | null,
  data: Record<string, unknown> | undefined | null,
): boolean {
  if (!fields || !data) return false;
  for (const { opt } of pickedGatedOptions(fields, data)) {
    if (readsPermissionPredicate(opt.visibleWhen!)) return true;
  }
  return false;
}

/**
 * The object's name, for an advisory group's key. Read off the schema rather
 * than taken as a parameter: every caller already passes the registry's own
 * object definition, and widening this module's signature for a diagnostic
 * would put a reporting concern on a published surface.
 */
function advisoryObjectName(objectSchema: unknown): string {
  const name = (objectSchema as { name?: unknown } | null | undefined)?.name;
  return typeof name === 'string' && name.length > 0 ? name : '(unknown)';
}

/**
 * One example row reference for an advisory group, when the write carries one.
 *
 * The `name` fallback is not a nicety. On the path this exists for — a seed
 * INSERT — the driver has not issued an id yet when rules are evaluated, so an
 * id-only reference is `undefined` for exactly the rows the summary is about,
 * and the 「详见…」 half of the ruling's shape would always be empty. `name` is
 * this framework's canonical row handle (and the seed loader's own errors
 * already name a row that way: `Failed to write sd_acct record #1
 * (name=bad_row)`), so the spelling is the loader's, not a new convention.
 */
function advisoryRecordRef(
  merged: Record<string, unknown>,
  data: Record<string, unknown>,
): string | undefined {
  const id = merged.id ?? data.id;
  if (typeof id === 'string' || typeof id === 'number') return String(id);
  const name = merged.name ?? data.name;
  if (typeof name === 'string' && name.length > 0) return `name=${name}`;
  return undefined;
}

/**
 * [#13889] Whether this UPDATE writes nothing but platform-injected columns —
 * i.e. no business field moved, so the row's advisory rules have nothing new to
 * say about it.
 *
 * The membership question is NOT answered by a list kept here. It is answered
 * by `resolveInjectedSystemColumns` (`@objectstack/spec/data`), the declared
 * per-object authority for *"which columns does the platform provision on THIS
 * object without the author declaring them?"* — the same derivation
 * `applySystemFields` injects from. That matters for correctness, not just for
 * tidiness: the answer is per-object (`ownership: 'org'` carries no `owner_id`;
 * `systemFields: false` carries nothing at all), so a hand-kept literal would be
 * wrong on exactly the objects that differ, and would drift the moment a column
 * like ADR-0117's `owning_company_id` is added.
 *
 * INSERT is deliberately excluded: a row being born is precisely when its
 * advisory rules SHOULD speak, and that is the one ring 「按行不按写入」
 * preserves.
 *
 * ### What this does not see — stated, because a skip nobody expects is worse
 * than a warning nobody wanted
 *
 *  - **Soft delete.** `is_deleted` / `deleted_at` are not injected columns in
 *    this plan, so a soft-delete write still re-evaluates advisories. Left that
 *    way on purpose: retiring a row is a business event, not a stamp.
 *  - **A business field rewritten to the value it already held.** The payload
 *    names a business column, so this returns false and the advisory reports
 *    as it does today. Detecting "written but unchanged" would need a
 *    value-equality pass over `previous`, which is absent on the bulk-update
 *    seam (`previous: null`) and would change what an ordinary interactive
 *    re-PUT reports — a behaviour change the ruling did not ask for.
 *  - **An author who declares their own field named `owner_id`** on an
 *    ownership-eligible object. The plan reports the column either way (the
 *    registry lets the author's definition win, but the name is addressable
 *    regardless), so a write moving only that field skips its advisories. The
 *    row's advisories already rang when its content was written, so this
 *    under-reports by at most the second ring — the defect's own direction,
 *    not a new one.
 */
function writesOnlyInjectedSystemColumns(
  objectSchema: unknown,
  data: Record<string, unknown>,
  mode: Mode,
): boolean {
  if (mode !== 'update') return false;
  const keys = Object.keys(data);
  // An empty payload is not a system write-back — it is a write that names
  // nothing. Fail toward today's behaviour rather than widening the skip to a
  // shape this was not reasoned about.
  if (keys.length === 0) return false;
  const injected = resolveInjectedSystemColumns(objectSchema).names;
  return keys.every((key) => injected.has(key));
}

/**
 * The `previous` root of a rule's CEL scope: a row, `null`, or unbound
 * (`undefined`). See {@link previousBinding}. Package-internal export: a
 * declarative hook condition binds the same root (`pickPreviousPayload`,
 * `hook-wrappers.ts`).
 */
export type PreviousBinding = Record<string, unknown> | null | undefined;

/**
 * [#23910] What `previous` IS for one evaluation — decided here, once, by
 * {@link evaluateValidationRules}, and handed unchanged to every predicate that
 * evaluation runs (a `script` / `cross_field` condition, a `conditional`'s
 * `when`, a field's `requiredWhen`, an option's `visibleWhen`) through
 * {@link ruleScope}. One decision, so no seam can answer the question
 * differently from its neighbour.
 *
 *  - **INSERT → `null`.** There is no prior row, and that is a FACT the rule may
 *    read: `previous == null` is how a rule says "this write creates the row" —
 *    the binding the flow engine gives a record-after-write start condition on
 *    its create leg. Until #23910 an insert left it unbound, and the scope
 *    builder omits an `undefined` root (`buildScope`, `@objectstack/formula`),
 *    so ANY reference to it — the guard `previous == null` included — faulted
 *    `Unknown variable: previous`. A rule written "on insert, or on an update
 *    that moves a bound" then refused every violating insert as
 *    `unevaluable`, naming the fault, and its own message never reached the
 *    caller. A read of a COLUMN off it (`previous.x`) still has no value on an
 *    insert and still refuses the write — see {@link nullPreviousReadDetail}.
 *  - **UPDATE with the prior row in hand → that row**, made total over the
 *    declared fields (#4649: a declared column the driver did not return reads
 *    as `null` instead of faulting). Copied, never mutated in place — the same
 *    object is the engine's `hookContext.previous`, which after-hooks observe.
 *  - **UPDATE without it → unbound.** The row exists; its state is not in hand
 *    (the bulk seam's `previous: null`, an update-mode preview naming no row).
 *    `null` there would answer `previous == null` with "this is an insert" — a
 *    fabricated fact that would ADMIT a write a rule like
 *    `previous != null && …` exists to refuse. Unbound, such a predicate fails
 *    closed. `ruleNeedsPrior` keeps every rule that reads the prior state off
 *    the bulk seam, so this arm is a guard, not a path.
 */
function previousBinding(
  mode: Mode,
  priorRecord: Record<string, unknown> | undefined,
  fields: Record<string, ConditionalFieldDef> | undefined,
): PreviousBinding {
  if (mode === 'insert') return null;
  return priorRecord ? materializeDeclaredFields({ ...priorRecord }, fields) : undefined;
}

/**
 * [#23910] The CEL scope a rule predicate is evaluated in: `record`, the
 * `previous` {@link previousBinding} decided, and the caller's `extra` roots
 * (`parent`). Every rule-evaluation `ExpressionEngine.evaluate` in this file
 * builds its scope here, so the `previous` binding cannot be dropped at one
 * seam and kept at another — the `previous ?? undefined` each seam used to
 * spell turned an explicit `null` back into "unbound".
 *
 * `null` rides `extra`, the bag `buildScope` merges onto the variable scope —
 * the channel the flow engine binds its own `previous: null` through —
 * because `EvalContext.previous` is typed for a row. `undefined` is simply
 * omitted, which is what leaves the root unbound.
 *
 * `timezone` is the reference zone `today()`, `daysFromNow()` and `daysAgo()`
 * name the calendar day of (ADR-0053 item 6): the write's
 * `ExecutionContext.timezone`, handed over as it is, which is how a formula
 * field and a default read it. A required argument, so a caller says
 * `undefined` rather than leave it out: with no zone the engine names the UTC
 * day, and so it does for a name it does not know.
 *
 * Package-internal export: a declarative hook condition is evaluated in this
 * same scope (`hook-wrappers.ts`), so the two surfaces cannot drift apart on
 * what `previous` is or on which day it is.
 */
export function ruleScope(
  record: Record<string, unknown>,
  previous: PreviousBinding,
  timezone: string | undefined,
  extra?: Record<string, unknown>,
): EvalContext {
  const zone = timezone === undefined ? {} : { timezone };
  if (previous === null) return { record, ...zone, extra: { ...extra, previous: null } };
  return { record, ...zone, ...(previous ? { previous } : {}), ...(extra ? { extra } : {}) };
}

/**
 * [#23910] The trailing sentence for a predicate that read a column off
 * `previous` where `previous` is `null` — an insert — or `undefined` when the
 * fault is anything else.
 *
 * CEL answers `null.x` with `No such key: x`, the same fault an undeclared key
 * raises, so the generic sentences would mislead twice over: "this object does
 * not declare" is false for a declared column, and "its value was not
 * supplied" sends the author to a payload that did supply it. On insert the
 * record is total over the declared fields, so a declared key that faults can
 * only have been read off `previous`. The repair is a guard, either way round.
 *
 * Package-internal export: a declarative hook condition's refusal words the
 * same read the same way (`unevaluableConditionError`, `hook-wrappers.ts`).
 */
export function nullPreviousReadDetail(
  error: { kind: string; message: string },
  pred: string | Expression,
  previous: PreviousBinding,
  fields: Record<string, unknown> | undefined,
  what: string,
): string | undefined {
  if (previous !== null || !fields) return undefined;
  const key = missingKeyOf(error);
  const source = celSourceOfPredicate(pred);
  if (!key || !source || !Object.prototype.hasOwnProperty.call(fields, key)) return undefined;
  const reads = analyzeRelationshipTraversals(source, 'previous');
  if (!reads || !(reads.bareFields.has(key) || reads.traversals.has(key))) return undefined;
  return ` The ${what} reads 'previous.${key}', and an insert has no prior row: \`previous\` is null there.`
    + ' Guard the read — `previous == null || …` to judge an insert, `previous != null && …` to skip one —'
    + ` so the ${what} decides an insert without it.`;
}

/** The three answers a required field's own `visibleWhen` can give a write. */
type ShownVerdict = 'shown' | 'hidden' | 'fault';

/** Per-source `record` / `previous` member reads for {@link formulaReadsOf}; `null` when unnameable. Bounded like the other parse memos. */
const visibleWhenReadsCache = new Map<string, ReadonlySet<string> | null>();
const VISIBLE_WHEN_READS_CACHE_CAP = 512;

/**
 * The `formula` fields a required field's `visibleWhen` reads through `record`
 * or `previous`, by the platform's one member reader. A predicate whose reads
 * cannot be named counts as reading every formula field the object declares.
 */
function formulaReadsOf(pred: string | Expression, fields: Record<string, ConditionalFieldDef>): string[] {
  const formulaFields = Object.keys(fields).filter((name) => fields[name]?.type === 'formula');
  if (formulaFields.length === 0) return [];
  const expr = toExpression(pred) as { dialect?: string; source?: unknown };
  if (typeof expr?.source !== 'string' || (expr.dialect !== undefined && expr.dialect !== 'cel')) return formulaFields;
  let reads = visibleWhenReadsCache.get(expr.source);
  if (reads === undefined) {
    const named = new Set<string>();
    reads = named;
    for (const root of ['record', 'previous']) {
      const analysis = analyzeRelationshipTraversals(expr.source, root);
      if (!analysis) { reads = null; break; }
      for (const name of analysis.bareFields) named.add(name);
      for (const name of analysis.traversals.keys()) named.add(name);
    }
    if (visibleWhenReadsCache.size < VISIBLE_WHEN_READS_CACHE_CAP) visibleWhenReadsCache.set(expr.source, reads);
  }
  if (reads === null) return formulaFields;
  const known = reads;
  return formulaFields.filter((name) => known.has(name));
}

/**
 * [ADR-0113 D1, as amended] A field that declares `required: true` AND its own
 * `visibleWhen` is required WHEN SHOWN. The engine's write path leaves its
 * presence to this function (`validateRecordInScope`'s `'deferred'` scope), and
 * this function judges it from the field's visibility on the write:
 *
 * - **Hidden** — the predicate evaluates cleanly to anything but TRUE on the
 *   merged record (FALSE, or a `null` such as an unset boolean): the
 *   requirement is waived for this write, as the form hides the field for
 *   exactly those values. A record outside the condition can be created and
 *   edited, and the form's clear-on-hide `null` is accepted.
 * - **Shown** — cleanly TRUE: the non-regression invariant `requiredWhen` uses,
 *   with the visibility predicate as the condition. Refused iff the merged
 *   record is empty AND the prior record complied (hidden there, or holding a
 *   value). So a write that REVEALS the field without filling it is refused —
 *   the narrowing this amendment ships — while a row already shown and empty
 *   rests under unrelated edits, and an explicit `null` onto it is accepted
 *   (the exact rule, not D1's no-prior-read over-approximation).
 * - **Fault** — the predicate could not be evaluated (an undeclared key, a read
 *   through a reference, a root this write does not bind, a system write with
 *   no acting user under a `current_user` predicate, a `formula` field whose
 *   read value the write path cannot know, itself or through the formulas it
 *   reads — a formula reading the acting user on a system write among them):
 *   it COUNTS AS SHOWN, and
 *   the field falls back to exactly the unconditional `required` it carried
 *   before this amendment — an insert must provide it, an update may not clear
 *   it. Never the `requiredWhen` fault arm (ADR-0137 D2 refuses the write):
 *   a fault here costs the waiver, not the write. Logged at `warn`, naming the
 *   field and the fault, so the operator sees the waiver that did not happen
 *   (ADR-0137 D4); a system write, directly or through a formula, is logged
 *   with `reason: 'no-acting-user'`.
 *
 * The scope is the one the client's form binds for a field predicate, as far as
 * the server can bind it: `record` (the merged record), `previous`, the acting
 * user as `current_user` (and its ADR-0068 aliases) with the permission map the
 * option gate reads, and `parent` where the engine resolved a header. A
 * `formula` field the predicate reads is computed over the record first
 * (`opts.formulaValues`, the read path's plan), because it is never on the
 * write path; one that faults for a reason a read shares is judged on the
 * `null` a read serves. That is the value a read of the written record serves,
 * which the form also computes over the record being edited
 * (`planObjectFormulas`, `@object-ui/core`). A role-gated field is judged per writer; the lint refuses
 * `current_user` in a field `visibleWhen` at authoring, so only older stored
 * metadata reaches that binding. `features`, `app` and `page` are never
 * bound server-side; `objectstack validate` and the object save door already
 * refuse them in a field `visibleWhen` (`FIELD_RULE_BOUND_ROOTS` in
 * `@objectstack/lint`), so only older stored metadata reaches the fault arm
 * through them.
 *
 * Only the object field's OWN `visibleWhen`. A field group's `visibleWhen`, a
 * form view's field or section predicate, a hidden tab and static `hidden` are
 * not read: the validator never consumes view metadata (ruled on #13252).
 */
function evaluateRequiredWhenShown(
  fields: Record<string, ConditionalFieldDef>,
  data: Record<string, unknown>,
  merged: Record<string, unknown>,
  previous: PreviousBinding,
  mode: Mode,
  opts: EvaluateRulesOptions,
  errors: FieldValidationError[],
): void {
  const user = (opts.currentUser ?? undefined) as any;
  const parentExtra = opts.parent != null ? { parent: opts.parent } : undefined;
  const prevParent = opts.previousParent !== undefined ? opts.previousParent : opts.parent;
  const prevParentExtra = prevParent != null ? { parent: prevParent } : undefined;
  const verdictOn = (
    pred: string | Expression,
    record: Record<string, unknown>,
    prior: PreviousBinding,
    extra: Record<string, unknown> | undefined,
  ): { verdict: ShownVerdict; error?: { kind: string; message: string }; noActingUser?: boolean } => {
    // A `formula` field is not on the write path: judge the predicate on the
    // computed value. A formula whose read value this path cannot know, itself
    // or through the formulas it reads, is a fault; one that faults for a
    // reason a read shares is judged on the `null` a read serves.
    const formulas = formulaReadsOf(pred, fields);
    if (formulas.length > 0) {
      if (!opts.formulaValues) {
        return { verdict: 'fault', error: { kind: 'formula', message: `reads the formula field ${formulas.map((f) => `'${f}'`).join(', ')}, which this write path does not compute` } };
      }
      const now = opts.formulaValues(record);
      const blocked = formulas.filter((f) => now.unservable.has(f));
      if (blocked.length > 0) {
        return {
          verdict: 'fault',
          error: { kind: 'formula', message: `reads the formula field ${blocked.map((f) => `'${f}', which ${now.unservable.get(f)}`).join('; and ')}` },
          // Every blocked formula is so for the missing acting user alone: the
          // `no-acting-user` arm, as for the direct `current_user` spelling.
          noActingUser: blocked.every((f) => now.noActingUser?.has(f) === true),
        };
      }
      record = now.record;
      prior = prior ? opts.formulaValues(prior).record as PreviousBinding : prior;
    }
    const res = ExpressionEngine.evaluate<boolean>(toExpression(pred), {
      ...ruleScope(record, prior, opts.timezone, extra),
      user,
      permissions: opts.permissions,
    });
    if (!res.ok) return { verdict: 'fault', error: res.error };
    // Only a clean TRUE shows the field, as the form reads it and as the
    // `requiredWhen` loop holds its condition: FALSE, null or any other value
    // hides it.
    return { verdict: res.value === true ? 'shown' : 'hidden' };
  };
  for (const [name, def] of Object.entries(fields)) {
    if (!requiredWhenShown(def)) continue;
    const pred = def.visibleWhen!;
    const now = verdictOn(pred, merged, previous, parentExtra);
    if (now.verdict === 'hidden') continue;
    if (now.verdict === 'fault') {
      const viaFormula = now.noActingUser === true;
      const noActingUser = viaFormula || (user === undefined && readsUserRoot(pred));
      opts.logger?.warn?.(
        `visibleWhen of required field '${name}' could not be evaluated `
          + `(${noActingUser && !viaFormula ? 'no acting user to bind current_user (system write)' : `${now.error!.kind}: ${String(now.error!.message).split('\n')[0]}`})`
          + ' — counted as shown, so the field stays required on this write',
        { field: name, reason: noActingUser ? 'no-acting-user' : 'predicate-fault', error: now.error },
      );
      // The unconditional `required` this field carried before the amendment,
      // exactly: the insert walk's presence check, and the update's clear.
      if (mode === 'insert') {
        if (isEmptyForRequired(def as any, merged[name])) {
          errors.push(buildFieldError({ field: name, code: 'required', def }, opts.messages));
        }
      } else if (Object.prototype.hasOwnProperty.call(data, name) && isEmptyForRequired(def as any, data[name])) {
        errors.push(buildFieldError({ field: name, code: 'required', def, messageKey: 'required_cleared' }, opts.messages));
      }
      continue;
    }
    if (!isEmptyForRequired(def as any, merged[name])) continue;
    // Shown and empty. On update, a prior record that already violated (shown
    // and empty there too) rests; a prior predicate that faults counts as shown
    // there as well, the same answer the write gets. On insert the prior record
    // complies vacuously.
    if (mode === 'update' && previous) {
      const before = verdictOn(pred, previous, previous, prevParentExtra);
      if (before.verdict !== 'hidden' && isEmptyForRequired(def as any, previous[name])) continue;
    }
    // `required_cleared` only for a write that empties a value the row held;
    // revealing a field that was never filled is the plain `required` sentence.
    const clearing = mode === 'update'
      && Object.prototype.hasOwnProperty.call(data, name)
      && !!previous
      && !isEmptyForRequired(def as any, previous[name]);
    errors.push(buildFieldError(
      clearing
        ? { field: name, code: 'required', def, messageKey: 'required_cleared' }
        : { field: name, code: 'required', def },
      opts.messages,
    ));
  }
}

/**
 * Evaluate an object's declared validation rules against an incoming write.
 *
 * Throws `ValidationError` (the same envelope `validateRecord` uses, so REST
 * surfaces a single `400 VALIDATION_FAILED`) when one or more `error`-severity
 * rules are violated. Otherwise returns this evaluation's ADVISORY hits (#22726)
 * — every `warning` / `info` rule whose verdict was "violated", in evaluation
 * order, as `ValidationAdvisoryEvent`s — or `[]` when there is none.
 *
 * Returning the hits changes nothing about how they are reported here: each is
 * still offered to the #13889 seed / boot aggregation and, when no scope takes
 * it, logged per write, exactly as before. The return value is the write
 * answer's channel — the engine hands it to its caller's
 * `onValidationAdvisory` listener (see {@link emitValidationAdvisories}) and
 * the validate-only preview appends it to the row's `warnings`. A rule that
 * could not be EVALUATED (`constraint.reason: 'unevaluable'`) is not a hit: it
 * has no verdict, and its text ("could not be evaluated … write rejected") is
 * the refusal an `error` rule returns, false for a write an advisory never
 * blocks — so it is not a hit, and the log reports it once in its own words
 * ({@link unevaluableAdvisoryMessage}, #24782).
 */
export function evaluateValidationRules(
  objectSchema: { validations?: unknown[]; fields?: Record<string, ConditionalFieldDef> } | undefined | null,
  data: Record<string, unknown> | undefined | null,
  mode: Mode,
  opts: EvaluateRulesOptions = {},
): ValidationAdvisoryEvent[] {
  if (!data) return [];
  const rules = objectSchema?.validations;
  const hasRules = Array.isArray(rules) && rules.length > 0;
  const fields = objectSchema?.fields;
  const hasFieldRules = fieldsNeedPrior(fields);
  if (!hasRules && !hasFieldRules) return [];

  const priorRecord = opts.previous ?? undefined;
  // Is the record's persisted state actually in hand? On insert there is
  // nothing to know (absence genuinely means "no value"); on update we know it
  // only when the engine fetched the prior row. Without it, defaulting a field
  // to `null` would not be materialising an absent value — it would be
  // FABRICATING one that contradicts the stored row, so we leave the record as
  // it is and let the (rare) unevaluable predicate fail closed. `ruleNeedsPrior`
  // makes this path unreachable for every rule that reads the merged record.
  const groundTruth = mode === 'insert' || priorRecord !== undefined;
  // [#23910] The `previous` CEL binding — `null` on insert, the prior row made
  // total on update (#4649), unbound when an update's row is not in hand —
  // decided ONCE here for every predicate below. See {@link previousBinding}.
  const previous = previousBinding(mode, priorRecord, fields);
  // Merged view used by predicate rules: prior state overlaid with the PATCH,
  // so a rule referencing an unchanged field still sees its persisted value.
  const merged: Record<string, unknown> = { ...(previous ?? {}), ...data };
  // #1871 (insert) / #4649 (update) — a field the payload omits is absent from
  // the CEL scope, so `record.x == null` sees a missing key (which does not
  // equal null) and aborts the whole predicate. Default declared-but-absent
  // fields to null so an omitted optional reads as null, identically on insert
  // and update: what a predicate can read is the object's DECLARED shape, not
  // whatever subset of columns this driver happened to return.
  if (groundTruth) materializeDeclaredFields(merged, fields);
  const ctx: RuleContext = { data, merged, previous, mode, logger: opts.logger, fields, messages: opts.messages, related: opts.related, timezone: opts.timezone, advisory: false };

  const errors: FieldValidationError[] = [];
  // [#22726] The advisory hits this evaluation returns — see the doc above.
  const advisories: ValidationAdvisoryEvent[] = [];

  // Field-level conditional rules (B2): a field whose `requiredWhen`
  // predicate is TRUE over the merged record must have a value — enforced
  // server-side so the rule can't be bypassed. (`readonlyWhen` is handled by
  // stripReadonlyWhenFields on the write path, not here.) A predicate that
  // cannot be evaluated REFUSES the write, naming the field and the rule
  // (ADR-0137 D2) — see the fault arm below.
  //
  // ADR-0113 non-regression: reject iff the MERGED state violates AND the
  // PRE state complied. A write may not take the record from compliant to
  // violating — nulling the field, or flipping the condition true without
  // providing it — but a pre-existing violation (a legacy row from before
  // the rule tightened) does not block writes that leave it in place. This
  // is the same invariant `required` enforces, with the condition
  // generalized from "always true"; it is what makes tightening a
  // conditional contract on a deployed object safe (#3929's objection).
  if (hasFieldRules && fields) {
    // [#4977] `parent` — the master-detail header — bound for the field-level
    // `requiredWhen` predicates exactly as #4889 binds it for `readonlyWhen`,
    // and bound ONLY when the engine actually resolved one. An absent binding
    // is left absent rather than bound to `null`: `null.status` would fault as
    // `No such key` and lose the "which root was unbound" diagnostic below.
    const parentExtra = opts.parent != null ? { parent: opts.parent } : undefined;
    // The pre-check's header (see `EvaluateRulesOptions.previousParent`). Same
    // row as `parent` unless this write repoints the detail at another master.
    const prevParent = opts.previousParent !== undefined ? opts.previousParent : opts.parent;
    const prevParentExtra = prevParent != null ? { parent: prevParent } : undefined;
    for (const [name, def] of Object.entries(fields)) {
      const pred = def?.requiredWhen;
      if (!pred) continue;
      const res = ExpressionEngine.evaluate<boolean>(toExpression(pred), ruleScope(merged, previous, opts.timezone, parentExtra));
      if (!res.ok) {
        // [ADR-0137 D2] A `requiredWhen` that cannot be evaluated REFUSES the
        // write and names the field and the rule; nothing is persisted (the
        // caller throws below, before any driver call). Until D2 this arm
        // logged and `continue`d — #4977 kept it fail-OPEN and left the
        // rejection ("option B") to the next review of ADR-0058 D5. ADR-0137 is
        // that review: it writes the field-rule row of D5's table, and its own
        // Context measured this arm ("A record saves with the field empty") as
        // the defect it rules on. A rule that could not run has no verdict, and
        // reading "no verdict" as "not required" is the whole defect.
        //
        // Every fault takes this arm, an unbound `parent` included — a header
        // that could not be resolved for this write is exactly the relationship
        // read #18682's ruling says must fail loudly, never silently true.
        // Refused whatever the write does to the field: D2 refuses the SUBMIT,
        // and a supplied value does not supply the missing verdict. The
        // ADR-0113 pre-check below is not consulted either — it asks whether a
        // legacy row may rest under a verdict, and there is none to rest under.
        opts.logger?.warn?.(
          `requiredWhen for '${name}' failed to evaluate (${res.error.kind}: ${String(res.error.message).split('\n')[0]}) — write rejected`,
        );
        errors.push(unevaluableFieldRuleError('requiredWhen', name, res.error, pred, fields, previous));
        continue;
      }
      if (res.value === true && isMissingForRequiredWhen(def, merged[name])) {
        // Pre-state check (update only; on insert the pre state complies
        // vacuously). If the predicate cannot be evaluated over the previous
        // record, treat the pre state as COMPLIANT — enforcement stays on
        // unless a legacy violation is proven.
        if (mode === 'update' && previous) {
          const pre = ExpressionEngine.evaluate<boolean>(toExpression(pred), ruleScope(previous, previous, opts.timezone, prevParentExtra));
          const preViolated = pre.ok && pre.value === true && isMissingForRequiredWhen(def, previous[name]);
          if (preViolated) continue; // legacy rows rest
        }
        errors.push(buildFieldError({ field: name, code: 'required', def }, opts.messages));
      }
    }
  }

  // [ADR-0113 D1, as amended] `required` + the field's own `visibleWhen`:
  // required WHEN SHOWN. See {@link evaluateRequiredWhenShown}.
  if (hasFieldRules && fields) {
    evaluateRequiredWhenShown(fields, data, merged, previous, mode, opts, errors);
  }

  // Per-option authorization / cascade gating (objectui#2284): reject a written
  // choice value whose option `visibleWhen` resolves cleanly to FALSE against the
  // merged record + `current_user`. Complements the client-side hiding, which is
  // not a security boundary.
  evaluateOptionVisibility(fields, data, merged, previous, opts.timezone, opts.currentUser, opts.permissions, errors, opts.logger, opts.messages);

  // [#13889] Does this write move any BUSINESS field? A system write-back that
  // touches only platform-injected columns does not, so re-running the object's
  // ADVISORY rules over it would report the same row a second time for a change
  // its author never made. Maintainer ruling (2026-09-01):
  // 「同一行清库首启只响一次,按行不按写入」 — one row rings once per clean
  // first boot, counted BY ROW, not by write.
  //
  // The worked case is `claimSeedOwnership` (`@objectstack/plugin-security`),
  // the first-admin handoff that re-owns seeded rows:
  //
  //     ql.update(name, { owner_id: adminUserId },
  //               { where: predicate, multi: true, context: { isSystem: true } })
  //
  // Seeding inserts the row (advisory rings — correctly, once), then the claim
  // scan rewrites `owner_id` and every rule ran again: the same row rang twice
  // on a clean first boot, and anyone counting startup warnings over-estimated
  // by the number of claimed objects.
  //
  // ERROR-severity rules are deliberately NOT gated by this. An invariant is an
  // invariant on every write, whoever issued it and however little it moved;
  // only the ADVISORY half is a report about an authoring decision, and a
  // report about a decision nobody made is the defect.
  const advisoryAlreadyReported = writesOnlyInjectedSystemColumns(objectSchema, data, mode);

  const ordered = (hasRules ? rules! : [])
    .filter((r): r is BaseRule => r != null && typeof r === 'object')
    .filter((r) => r.active !== false)
    // [#13889] `按行不按写入` — see `advisoryAlreadyReported` above. The rule is
    // dropped from the run rather than having its OUTPUT suppressed: the ruling
    // asks for no re-EVALUATION, and a suppressed log would leave the wasted
    // predicate evaluation in place on every system write-back.
    .filter((r) => !(advisoryAlreadyReported && (r.severity ?? 'error') !== 'error'))
    // Seed writes (#3433) skip `state_machine` entirely: curated seed data is a
    // snapshot of established facts, not a record flowing through its lifecycle,
    // so neither the `initialStates` entry-point (insert) nor the transition
    // (update) guard applies. Every other rule type still runs.
    .filter((r) => !(opts.skipStateMachine && r.type === 'state_machine'))
    .filter((r) => {
      const events = r.events ?? ['insert', 'update'];
      return events.includes(mode);
    })
    .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));

  for (const rule of ordered) {
    const severity = rule.severity ?? 'error';
    let violation: FieldValidationError | null = null;
    try {
      violation = evaluateRule(rule, { ...ctx, advisory: severity !== 'error' });
    } catch (err) {
      // Defensive: a broken rule must never brick a write.
      opts.logger?.warn?.(`Validation rule '${rule.name}' threw — skipped`, err);
      continue;
    }

    if (!violation) continue;

    const unevaluable = violation.constraint?.reason === 'unevaluable';
    if (severity !== 'error' && !unevaluable) {
      advisories.push(advisoryEvent(rule, severity, violation));
    }
    if (severity === 'error') {
      errors.push(violation);
    } else if (
      // [#13889] On a machine load path (seed / bootstrap) the advisory is
      // FOLDED into that run's one summary line instead of being logged per
      // row — 「⛔ 不改规则语义,只改日志形状」: the rule evaluated exactly as
      // it always did, and the hit is still reported, once per rule with its
      // row count and example rows. Off that path no scope is active,
      // `recordAdvisoryHit` returns false, and the per-write line below is
      // emitted verbatim — an ordinary interactive write is untouched.
      //
      // [#24782] An UNEVALUABLE advisory rule is reported through the same two
      // outlets, once, but not with its violation's message: that text is the
      // refusal an `error` rule returns ("… — write rejected."), false for a
      // write this rule does not block. The evaluator logged nothing for it
      // (see `failClosedLogger`), so this is its only line.
      !recordAdvisoryHit({
        object: advisoryObjectName(objectSchema),
        rule: String(rule.name ?? '(unnamed)'),
        severity,
        message: unevaluable ? unevaluableAdvisoryMessage(rule, violation) : violation.message,
        recordRef: advisoryRecordRef(merged, data),
      })
    ) {
      opts.logger?.warn?.(
        `Validation rule '${rule.name}' (${severity}): ${unevaluable ? unevaluableAdvisoryMessage(rule, violation) : violation.message}`,
      );
    }
  }

  if (errors.length > 0) throw new ValidationError(errors);
  return advisories;
}

/**
 * [#24782] What an advisory rule that could not be EVALUATED reports, in place
 * of its violation's message: the fault, and that the write proceeded — the
 * rule is advisory, so having no verdict does not block (#4649 fails closed on
 * `severity: 'error'` only). Names the branch when the fault is a
 * `conditional`'s branch rather than the rule itself.
 */
function unevaluableAdvisoryMessage(rule: BaseRule, violation: FieldValidationError): string {
  const faulted = violation.constraint?.rule;
  const subject = typeof faulted === 'string' && faulted !== rule.name ? `its branch '${faulted}'` : 'the rule';
  return `${subject} could not be evaluated (${String(violation.constraint?.fault)})`
    + ' — write proceeded: the rule is advisory, so it was not applied to this write';
}

/**
 * [#22726] One advisory hit as the event the write reports it through. Every
 * member is copied from the evaluation's own verdict — the violation the rule
 * produced and the rule's declared `name` / `severity` — so the event says
 * exactly what the per-write log line says, in its parts.
 */
function advisoryEvent(
  rule: BaseRule,
  severity: 'warning' | 'info',
  violation: FieldValidationError,
): ValidationAdvisoryEvent {
  return {
    rule: String(rule.name ?? '(unnamed)'),
    severity,
    field: violation.field,
    code: violation.code,
    message: violation.message,
  };
}

/**
 * [#22726] Hand one evaluation's advisory hits to a write's
 * `onValidationAdvisory` listener (`WriteObservabilityOptions`), one call per
 * hit. The engine wraps each `evaluateValidationRules` call on its write paths
 * in this, with the options of THAT write — which is what keeps a nested
 * write's hits out of the outer write's answer: a hook's own write carries its
 * own options.
 *
 * No listener ⇒ nothing happens (the hits were already logged or aggregated by
 * the evaluator). A listener that throws never breaks the write: it is logged
 * and ignored, as `onFieldsDropped` is.
 */
export function emitValidationAdvisories(
  listener: ((event: ValidationAdvisoryEvent) => void) | undefined,
  advisories: readonly ValidationAdvisoryEvent[],
  logger?: EvaluateRulesOptions['logger'],
  object?: string,
): void {
  if (typeof listener !== 'function') return;
  for (const event of advisories) {
    try {
      listener(event);
    } catch (err) {
      logger?.warn?.('onValidationAdvisory listener threw — ignored', { object, rule: event.rule, error: err });
    }
  }
}

/**
 * The author-written rule message in the caller's locale (#14253).
 *
 * `object.validations[].message` is the sentence a rejected write returns, and
 * it used to be emitted verbatim. A deployment with a full `zh-CN` bundle
 * therefore read platform-generated refusals in Chinese and author-written ones
 * in English, side by side in one `400 VALIDATION_FAILED` envelope: the
 * built-in field catalog has resolved through this same context since #3957,
 * and only the authored half had nowhere to look.
 *
 * ## What this is NOT
 *
 * It is not a second i18n path into objectql. [#35384] The message is
 * METADATA (`objects.<o>._validations.<rule>.message`, the key `/meta`'s
 * `translateObjectValidations` reads), so it resolves as `/meta` serves it:
 * `translateObject` (`@objectstack/spec/system`) over
 * `ValidationMessageContext.labelTranslation` — the bundle and the
 * `ResolveOptions` the field, option and object labels of the same refusal
 * read (#34030), ⛔ never a second copy of those options. So a request in the
 * deployment's declared `sourceLocale` reads the sentence as authored, never
 * the `defaultLocale` row `t()` falls back to; `translate` (`t()`) carries the
 * built-in MESSAGES only. What #14253 added was a key shape for an
 * author-written rule, not a channel to resolve one.
 *
 * ## The message is a template — #37909, ruling P3
 *
 * The sentence it picks is then FILLED: a `{{ record.FIELD }}` /
 * `{{ previous.FIELD }}` hole shows the judged record's value
 * (`renderRuleMessage`, `rule-message-render.ts`, which says which holes may
 * show a value and which render empty). Translation first (parameter 7): the
 * translated template is picked and filled; if it does not render, the
 * authored template is filled instead and `messages.rendering.warn` names the
 * translation. An authored message that does not render (one stored before the
 * doors judged it) is shown as written, as every message was before. A message
 * carrying no `{{` is returned as written, translated or not.
 *
 * `rule.name` is the address — including a nested `conditional` branch's own
 * name, since the branch is the rule whose message the caller sees.
 *
 * ## The catalog loses to a tenant's rewrite — ADR-0029 D9.2a
 *
 * The catalog entry translates the PACKAGED rule. A message that diverged from
 * the packaged rule of the same name (`messages.packagedRule`) is a tenant's
 * rewrite and is returned as written, in every locale but one a translation of
 * it is stored in (#46993). The translator that serves the rule on `/meta`
 * judges it (`translateObject`, ⛔ no comparison here), so the served rule and
 * the refusal of the same write keep showing one sentence. A rule the packaged declaration does not carry, or no
 * lookup at all, has nothing to diverge from: the catalog applies.
 *
 * Nothing is translated — the authored sentence stands — without an object
 * name or a locale, with a service that cannot hand its translations over
 * (`labelTranslation` answers `undefined`), and when the translator throws
 * ({@link translatedLabels}: a misbehaving i18n service must not turn a 400
 * into a 500).
 */
function authoredRuleMessage(
  rule: Pick<BaseRule, 'name' | 'message'>,
  messages: ValidationMessageContext | undefined,
  values: RuleMessageValues,
): string {
  const object = messages?.objectName ?? '?';
  const translated = translatedRuleMessage(rule, messages);
  if (translated !== undefined && translated !== rule.message) {
    const translation = `the ${messages?.locale ?? '?'} translation of validation rule '${rule.name}' on object `
      + `'${object}' (objects.${object}._validations.${rule.name}.message)`;
    const filled = renderRuleMessage(translated, values, messages?.rendering, messages?.locale, translation);
    if (filled.ok) return filled.text;
    messages?.rendering?.warn?.(
      `${translation} does not render (${filled.reason}): the authored message is shown instead.`,
    );
  }
  const subject = `the message of validation rule '${rule.name}' on object '${object}'`;
  const authored = renderRuleMessage(rule.message, values, messages?.rendering, messages?.locale, subject);
  if (authored.ok) return authored.text;
  messages?.rendering?.warn?.(
    `${subject} does not render `
    + `(${authored.reason}): it is shown as written. Run \`objectstack validate\`, which names the hole to fix.`,
  );
  return rule.message;
}

/**
 * The translation of a rule's message a refusal picks, or `undefined` when it
 * shows the authored text: no object name or locale, a tenant's rewrite of
 * the packaged rule (ADR-0029 D9.2a) with no stored translation, or no
 * translation.
 */
function translatedRuleMessage(
  rule: Pick<BaseRule, 'name' | 'message'>,
  messages: ValidationMessageContext | undefined,
): string | undefined {
  if (!messages?.objectName || !messages.locale || typeof rule.name !== 'string' || rule.name.length === 0) {
    return undefined;
  }
  // The packaged rule is the base the translator judges the message against.
  const packagedRule = messages.packagedRule?.(rule.name);
  const doc = translatedLabels(
    { name: messages.objectName, validations: [{ name: rule.name, message: rule.message }] },
    packagedRule === undefined ? messages : {
      labelTranslation: (objectName) => {
        const translation = messages.labelTranslation?.(objectName);
        return translation && {
          ...translation,
          options: { ...translation.options, packagedBase: { validations: [packagedRule] } },
        };
      },
    },
  );
  const translated: unknown = doc.validations[0]?.message;
  return typeof translated === 'string' && translated.length > 0 ? translated : undefined;
}

/** [#37909] The values a rule message's holes read in `ctx`: the merged record, and `previous` as bound. */
function ruleMessageValues(ctx: Pick<RuleContext, 'merged' | 'previous'>): RuleMessageValues {
  return { record: ctx.merged, previous: ctx.previous };
}

/**
 * Dispatch a single rule to its checker, returning the violation (or null).
 * Shared by the top-level loop and by `checkConditional`, which recurses into
 * its `then` / `otherwise` branch. Unknown types return null — but the schema
 * (`ValidationRuleSchema`) only admits the types handled below, so in practice
 * every declared rule is covered.
 */
function evaluateRule(rule: BaseRule, ctx: RuleContext): FieldValidationError | null {
  switch (rule.type) {
    case 'state_machine':
      return checkStateMachine(rule as StateMachineRule, ctx.mode, ctx.data, ctx.previous, ctx);
    case 'script':
    case 'cross_field':
      return checkPredicate(rule as PredicateRule, ctx.merged, ctx.previous, ctx.timezone, failClosedLogger(ctx), ctx.messages, ctx.related, ctx.fields, ruleMessageValues(ctx));
    case 'format':
      return checkFormat(rule as FormatRule, ctx.data, ctx.logger, ctx.messages, ruleMessageValues(ctx));
    case 'json_schema':
      return checkJsonSchema(rule as JsonSchemaRule, ctx.data, ctx.logger, ctx.messages, ruleMessageValues(ctx));
    case 'conditional':
      return checkConditional(rule as ConditionalRule, ctx);
    default:
      return null;
  }
}

/**
 * State-machine check.
 *
 * On UPDATE (with a prior record): if the state field changed, the new value
 * must appear in `transitions[oldValue]`, where `oldValue` is the STORED state.
 * Clearing the field is a transition to the empty value `''`, judged the same
 * way, so no sequence of writes leaves a state the machine would refuse to
 * leave in one write. A non-empty state written onto an EMPTY stored state is
 * an entry: when the rule declares `initialStates` it must be one of them, as
 * on insert (`invalid_initial_state`). A machine that declares NO
 * `initialStates` has no entry to judge that later write by, so it refuses
 * emptying a set state at all (`invalid_transition`, `from → ''`), even where
 * the transitions list `''` and whatever the prior state; a state already
 * empty may still be set. Otherwise lenient where it cannot reason (no prior
 * record, unchanged value, or a prior state with no declared transitions) so
 * it never blocks legitimate or legacy data.
 *
 * On INSERT: if the rule declares `initialStates` (#3165), the state field's
 * (defaulted) value must be one of them — the FSM entry point, since a `select`
 * field alone permits ANY declared option as an initial value (a record could
 * otherwise be born already `approved`). Absent `initialStates`, insert is a
 * no-op (legacy behavior); a missing/empty value is left to required-validation.
 */
function checkStateMachine(
  rule: StateMachineRule,
  mode: Mode,
  data: Record<string, unknown>,
  previous: PreviousBinding,
  ctx?: Pick<RuleContext, 'fields' | 'messages' | 'merged'>,
): FieldValidationError | null {
  // An author-written `rule.message` wins over the built-in fallback, and is
  // itself resolved against `objects.<o>._validations.<rule>.message` before it
  // is emitted (#14253) — the authored text is the last resort, not the first.
  // The FALLBACK is localized through the built-in catalog (#3957).
  const fallback = (
    code: 'invalid_initial_state' | 'invalid_transition',
    constraint: Record<string, unknown>,
    value?: string,
    // The built-in sentence's words where they differ from the machine facts —
    // read only on the built-in path, so an authored message costs no lookup.
    wording?: () => Record<string, unknown>,
  ): FieldValidationError => {
    const def = ctx?.fields?.[rule.field];
    if (rule.message) {
      return {
        field: rule.field,
        code,
        message: authoredRuleMessage(rule, ctx?.messages, { record: ctx?.merged ?? data, previous }),
        label: resolveFieldLabel(rule.field, def, ctx?.messages),
        // An authored message replaces the built-in WORDING — not the
        // machine-readable facts beside it. `constraint` and `value` are
        // declared on `FieldValidationError` (mirroring `FieldErrorSchema`) and
        // are what a client ACTS on rather than displays: the legal
        // `initialStates` a create form must offer, or the `from → to` pair a
        // detail page greys out. Emitting them only on the built-in path meant
        // that declaring a message — which the spec REQUIRES on every rule —
        // silently cost the caller the rest of the envelope, so the richer
        // envelope was reachable only by leaving the sentence empty. Nothing
        // about the refusal changes; it gains the location it already declares.
        ...(Object.keys(constraint).length > 0 ? { constraint } : {}),
        ...(value !== undefined ? { value } : {}),
      };
    }
    if (wording) {
      // The sentence is rendered from `wording` over the constraint, and the
      // constraint is shipped as it is: `buildFieldError` interpolates its
      // `constraint` over its `messageParams`, so the two cannot ride one call.
      return {
        ...buildFieldError(
          { field: rule.field, code, def, value, messageParams: { ...constraint, ...wording() } },
          ctx?.messages,
        ),
        ...(Object.keys(constraint).length > 0 ? { constraint } : {}),
      };
    }
    return buildFieldError({ field: rule.field, code, def, constraint, value }, ctx?.messages);
  };
  if (mode === 'insert') {
    const initial = rule.initialStates;
    if (!Array.isArray(initial) || initial.length === 0) return null; // no initial-state contract → legacy no-op
    if (!(rule.field in data)) return null; // absent → required-validation's job
    const value = data[rule.field];
    if (value === undefined || value === null || value === '') return null; // empty → not an initial state to check
    if (!initial.includes(String(value))) {
      return fallback('invalid_initial_state', { allowed: initial.join(', ') }, String(value));
    }
    return null;
  }
  if (!previous) return null;
  // The PATCH didn't touch the state field → no transition to validate.
  if (!(rule.field in data)) return null;

  // Judged from the STORED state (`previous`), never from the payload.
  const from = previous[rule.field];
  const to = data[rule.field];
  // Clearing the field is itself a transition — to the empty value, spelled
  // `''` as a choice field's empty value is — and is judged like any other,
  // so no sequence of writes leaves a state the machine would refuse to leave
  // in one write. A state meant to be clearable lists `''` among its targets,
  // on a machine that declares `initialStates` (see below).
  if (from === to) return null; // no change
  const cleared = isEmptyStateValue(to);
  const fromKey = String(from);
  const toKey = cleared ? '' : String(to);
  // `constraint` carries the raw option values a client acts on; the
  // built-in sentence names the same two states the way the user sees them.
  const refuseTransition = (): FieldValidationError =>
    fallback('invalid_transition', { from: fromKey, to: toKey }, undefined, () => {
      const def = ctx?.fields?.[rule.field];
      return {
        from: resolveOptionLabel(rule.field, def, fromKey, ctx?.messages),
        to: resolveOptionLabel(rule.field, def, toKey, ctx?.messages),
      };
    });

  // The first state written onto an EMPTY stored state is an entry, on update
  // as on insert: when the machine declares `initialStates`, it must be one of
  // them. The transition check below still runs over it.
  const initial = Array.isArray(rule.initialStates) ? rule.initialStates : [];
  const declaresEntry = initial.length > 0;
  if (isEmptyStateValue(from) && !cleared && declaresEntry && !initial.includes(String(to))) {
    return fallback('invalid_initial_state', { allowed: initial.join(', ') }, String(to));
  }
  // A machine with no `initialStates` cannot judge the state a later write
  // puts onto an empty one, so it never lets a set state be emptied: the
  // refusal holds even where the transitions list `''`, and whatever the prior
  // state. A clearable state is declared together with `initialStates`.
  if (cleared && !declaresEntry && !isEmptyStateValue(from)) return refuseTransition();

  const allowed = rule.transitions[fromKey];
  // Prior state not described by the FSM (legacy / external write) — cannot
  // reason about its legal targets, so don't block.
  if (!Array.isArray(allowed)) return null;

  if (!allowed.includes(toKey)) return refuseTransition();
  return null;
}

/** A state field carrying no state: absent, `null`, or the empty string. */
function isEmptyStateValue(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

/**
 * One option of a choice field, named the way the user sees it, in the
 * caller's locale: the field's own translation
 * (`objects.<object>.fields.<field>.options.<value>`) → for a picklist-bound
 * field, the shared list's (`picklists.<name>.options.<value>`) → the option's
 * declared `label` → the raw value.
 *
 * The chain `translateObject` serves a field's options by on `/meta`, and
 * asked of `translateObject` itself, through the same
 * `ValidationMessageContext.labelTranslation` `resolveFieldLabel` reads
 * (#34030), so the refusal names a state with the word the form's dropdown
 * showed — in the declared `sourceLocale`, the authored label. The raw value
 * is the last resort, as the API name is for a field label: it stays
 * available to clients in `constraint`.
 */
function resolveOptionLabel(
  fieldName: string,
  def: ConditionalFieldDef | undefined,
  value: string,
  ctx: ValidationMessageContext | undefined,
): string {
  // A bare scalar option carries no label of its own.
  const option = (Array.isArray(def?.options) ? (def.options as unknown[]) : []).find(
    (o): o is ConditionalFieldOption =>
      typeof o === 'object' && o !== null && String((o as ConditionalFieldOption).value) === value,
  );
  const declared = typeof option?.label === 'string' ? option.label.trim() : '';
  let label: string | undefined = declared;
  if (ctx?.objectName && ctx.locale) {
    const picklist = typeof def?.picklist === 'string' && def.picklist.length > 0 ? def.picklist : undefined;
    const doc = translatedLabels({
      name: ctx.objectName,
      fields: {
        [fieldName]: {
          ...(picklist !== undefined ? { picklist } : {}),
          options: [{ value, ...(declared.length > 0 ? { label: option?.label } : {}) }],
        },
      },
    }, ctx);
    const fields = doc.fields as Record<string, { options?: Array<{ label?: unknown }> }> | undefined;
    const translated = fields?.[fieldName]?.options?.[0]?.label;
    label = typeof translated === 'string' ? translated.trim() : undefined;
  }
  return typeof label === 'string' && label.length > 0 ? label : value;
}

/**
 * The rejection a predicate that CANNOT BE EVALUATED produces (#4649).
 *
 * Not a violation — the rule never got to say yes or no — but it rejects the
 * write all the same, because a validation whose verdict is unknown may not be
 * read as "allowed". The message names the rule and, when the fault is a
 * missing key, that key plus the two ways to fix it; `constraint` carries the
 * same facts machine-readably so a client need not parse prose.
 *
 * The wire `code` stays `rule_violation`: the field-error catalog (ADR-0114,
 * `packages/spec`) is closed and a broken rule is still "a declared rule
 * rejected this write" from every consumer's point of view. `constraint.reason`
 * is what distinguishes the two for anyone who cares.
 *
 * The fault is READ by the shared `cel-fault.ts` helper (#4775), which words
 * the same two sentences for the hook-`condition` surface next door. Two
 * evaluators that reject a write for the same reason must not describe it in
 * two dialects — the same argument that made `materializeDeclaredFields`
 * shared.
 *
 * [ADR-0137 D2] The field-rule predicates (`requiredWhen` / `readonlyWhen`)
 * refuse through this SAME builder — {@link unevaluableFieldRuleError} passes
 * the `subject` that names the field and the slot instead of a rule name, and
 * nothing else about the envelope moves: one refusal shape for every predicate
 * the server could not run. The option gate's write-path refusal is the third
 * caller ({@link unevaluableOptionGateError}), which adds the option as `value`.
 */
function unevaluableRuleError(
  ruleName: string,
  field: string,
  error: { kind: string; message: string },
  what: 'predicate' | 'when-predicate',
  subject: { prose: string; detail?: string } = { prose: `Validation rule '${ruleName}'` },
  isDeclaredColumn?: (key: string) => boolean,
): FieldValidationError {
  const described = describeCelFault(error, {
    what,
    undeclaredKeyFix: "fix the rule's condition, or declare the field",
    // [#22445] A declared column the judged record lacks was not supplied —
    // see {@link declaredColumnRead}.
    ...(isDeclaredColumn ? { isDeclaredColumn } : {}),
  });
  const { summary, nullOverload } = described;
  // A subject that words its own detail has read the fault more precisely than
  // the generic sentence can (a key read THROUGH a reference is not a key this
  // object fails to declare), so the generic `missingKey` does not travel with it.
  const detail = subject.detail ?? described.detail;
  const missingKey = subject.detail === undefined ? described.missingKey : undefined;
  return {
    field,
    code: 'rule_violation',
    message:
      `${subject.prose} could not be evaluated (${summary}) — write rejected.${detail}`,
    constraint: {
      rule: ruleName,
      reason: 'unevaluable',
      fault: summary,
      ...(missingKey ? { missingKey } : {}),
      ...(nullOverload ? { hint: 'null-comparison' } : {}),
    },
  };
}

/** The two field-rule slots the server evaluates on a write (ADR-0137 D2). */
type FieldRuleSlot = 'requiredWhen' | 'readonlyWhen';

/**
 * [ADR-0137 D2] The refusal a field-rule predicate that CANNOT BE EVALUATED at
 * submit produces: it names the field and the rule, and the write is rejected
 * with nothing persisted.
 *
 * Built by {@link unevaluableRuleError}, so the envelope is the one a broken
 * validation rule has produced since #4649 — `code: 'rule_violation'`, and
 * `constraint.reason: 'unevaluable'` — with `constraint.rule` naming the SLOT
 * (`requiredWhen` / `readonlyWhen`). A slot name cannot collide with a
 * validation rule's name: a rule name is a snake_case machine name, and both
 * slot names are camelCase.
 *
 * Two faults get their own sentence, because the generic one would send the
 * author to the wrong repair:
 *
 *  - **A column read THROUGH a reference field** (`record.account.tier`). The
 *    related record is never read for a field-level predicate — only a
 *    validation rule's condition is hydrated one hop — so the reference holds a
 *    bare id and CEL reports `No such key: tier`. "Declare the field" would have
 *    the author add `tier` to the wrong object.
 *  - **An unbound `parent`**: the master-detail header could not be resolved for
 *    this write. The generic sentence lists only `record` / `previous` as
 *    roots, which is the wrong half of the story for a `parent`-scoped rule.
 */
function unevaluableFieldRuleError(
  slot: FieldRuleSlot,
  name: string,
  error: { kind: string; message: string },
  pred: string | Expression,
  fields: Record<string, ConditionalFieldDef> | undefined,
  previous?: PreviousBinding,
): FieldValidationError {
  const source = celSourceOfPredicate(pred);
  let detail: string | undefined;
  const missing = missingKeyOf(error);
  const through = missing && source ? referenceReadThrough(missing, source, fields) : undefined;
  // [#23910] A column read off an insert's `null` previous — see {@link nullPreviousReadDetail}.
  const nullRead = nullPreviousReadDetail(error, pred, previous, fields, 'predicate');
  if (nullRead !== undefined) {
    detail = nullRead;
  } else if (through) {
    detail =
      ` The predicate reads '${missing}' through '${through.ref}', a reference to '${through.target}'. A field-level`
      + ` \`${slot}\` is evaluated against this record alone and never reads the related record`
      + ' (only a `validations[]` rule\'s condition reads one hop through a reference), so the'
      + ` reference holds a bare id there. Express the check as a \`validations[]\` \`script\` rule,`
      + ' or read a column this object declares.';
  }
  if (detail === undefined && unknownVariableOf(error) === PARENT_ROOT) {
    detail =
      ` The predicate reads 'parent', the master-detail header, and no header could be resolved for`
      + ' this write — the record names none, or it was not found or could not be read. The rule has'
      + ' no verdict, so the write is rejected rather than allowed on an unchecked rule.';
  }
  return unevaluableRuleError(slot, name, error, 'predicate', {
    prose: `Field '${name}' ${slot}`,
    ...(detail !== undefined ? { detail } : {}),
  }, declaredColumnRead(fields, source));
}

/**
 * [#22445] The `isDeclaredColumn` answer for one predicate: is `key` a column
 * this object declares (`fields`), read directly off `record` / `previous` by
 * `source`? Both halves, because a `No such key` fault on a key reached any
 * other way (through a reference, a computed key or receiver) is not a column
 * of the judged record, and "its value was not supplied" would be as wrong
 * there as "this object does not declare" is for a declared column.
 *
 * `undefined` — keep the undeclared-key sentence — when there is no field map
 * or no CEL source to read.
 */
function declaredColumnRead(
  fields: Record<string, ConditionalFieldDef> | undefined,
  source: string,
): ((key: string) => boolean) | undefined {
  if (!fields || !source) return undefined;
  return (key) => Object.prototype.hasOwnProperty.call(fields, key) && readsRecordColumn(source, key);
}

/** The CEL source of a predicate, or `''` for a non-CEL dialect or an AST-only envelope. */
function celSourceOfPredicate(pred: string | Expression): string {
  const expr = toExpression(pred);
  return expr.dialect === 'cel' && typeof expr.source === 'string' ? expr.source : '';
}

/**
 * The reference field a `No such key: <missing>` fault was read THROUGH
 * (`record.account.tier` → `account`, a reference to its target), or
 * `undefined`. The field level is never hydrated, so such a read faults on
 * every row and the generic "declare the field" would send the author to the
 * wrong object. Shared by the field-rule and option-gate refusals, which word
 * the repair for their own slot.
 */
function referenceReadThrough(
  missing: string,
  source: string,
  fields: Record<string, ConditionalFieldDef> | undefined,
): { ref: string; target: string } | undefined {
  if (!fields) return undefined;
  for (const [ref, related] of analysisFor(source)?.traversals ?? []) {
    const target = referenceTargetOf(fields[ref]);
    if (target && related.has(missing)) return { ref, target };
  }
  return undefined;
}

/**
 * Does this source read `key` directly as a member of `record` or `previous` —
 * i.e. is a `No such key: <key>` fault about a column of THIS record? False for
 * a key reached through a computed key (`os['o' + 'rg']`), a computed receiver
 * (a comprehension variable, a ternary) or a root the option gate fills only
 * partly (`os.org`, `ctx.locale`), where "declare the field" is the wrong repair.
 */
function readsRecordColumn(source: string, key: string): boolean {
  for (const analysis of [analysisFor(source), analyzeRelationshipTraversals(source, 'previous')]) {
    if (!analysis) continue;
    if (analysis.bareFields.has(key) || analysis.traversals.has(key) || analysis.multiHopFields.has(key)) return true;
  }
  return false;
}

/**
 * [ADR-0137 D2, #22402 ruling A] The refusal an option `visibleWhen` that
 * CANNOT BE EVALUATED on the write path produces: it names the option, the
 * field and the fault, and the write is rejected with nothing persisted.
 *
 * The field-rule envelope, unchanged — built by {@link unevaluableRuleError}:
 * `code: 'rule_violation'`, `constraint.reason: 'unevaluable'`,
 * `constraint.fault` — with `constraint.rule: 'visibleWhen'` and the picked
 * option as `value`, the slot the clean-FALSE `invalid_option` refusal of the
 * same gate carries it in. No new refusal code: a client that already reads
 * `reason: 'unevaluable'` reads this one. `'visibleWhen'` cannot collide with a
 * validation rule's snake_case name, and the server evaluates no other
 * `visibleWhen` on a write.
 *
 * The trailing sentence says what is true for THIS gate, because two generic
 * ones would mislead:
 *
 *  - **A column read through a reference** gets the traversal sentence, worded
 *    for an option (the same repair as the field-rule slots).
 *  - **A key that is not a column of this record** — a computed key, a
 *    computed receiver, an unbound member of `ctx` / `os` — gets no trailing
 *    sentence and no `missingKey`: "declare the field" would be the wrong
 *    repair. The fault itself still travels in the message and `constraint`.
 *  - **An unbound root** (`parent`, `input`, …) names what the gate binds; the
 *    generic sentence lists only `record` / `previous`.
 */
function unevaluableOptionGateError(
  name: string,
  value: unknown,
  error: { kind: string; message: string },
  pred: string | Expression,
  fields: Record<string, ConditionalFieldDef> | undefined,
  previous?: PreviousBinding,
): FieldValidationError {
  const source = celSourceOfPredicate(pred);
  let detail: string | undefined;
  const missing = missingKeyOf(error);
  const unbound = missing ? undefined : unknownVariableOf(error);
  const through = missing && source ? referenceReadThrough(missing, source, fields) : undefined;
  // [#23910] A column read off an insert's `null` previous — see {@link nullPreviousReadDetail}.
  const nullRead = nullPreviousReadDetail(error, pred, previous, fields, 'predicate');
  if (nullRead !== undefined) {
    detail = nullRead;
  } else if (through) {
    detail =
      ` The predicate reads '${missing}' through '${through.ref}', a reference to '${through.target}'. An option's`
      + ' `visibleWhen` is evaluated against this record alone and never reads the related record'
      + ' (only a `validations[]` rule\'s condition reads one hop through a reference), so the'
      + ' reference holds a bare id there. Express the check as a `validations[]` `script` rule,'
      + ' or read a column this object declares.';
  } else if (missing && source && !readsRecordColumn(source, missing)) {
    detail = '';
  } else if (unbound) {
    detail =
      ` The predicate reads '${unbound}', which the option gate does not bind: it binds \`record\`,`
      + ' `previous` and the acting user (`current_user`, and its ADR-0068 aliases), and nothing else.';
  }
  return {
    ...unevaluableRuleError('visibleWhen', name, error, 'predicate', {
      prose: `Option '${String(value)}' of field '${name}' visibleWhen`,
      ...(detail !== undefined ? { detail } : {}),
    }, declaredColumnRead(fields, source)),
    value: String(value),
  };
}

/**
 * CEL predicate check (`script` / `cross_field`). The predicate expresses the
 * *failure* condition: if it evaluates TRUE the rule is violated. A predicate
 * that cannot be evaluated — over a record already made total for every
 * declared field — is a broken rule, and a broken validation is **fail-closed**
 * (#4649): it rejects the write rather than waving it through.
 */
/**
 * [#18682] The parsed hop analysis for one authored source, memoised.
 *
 * Authored predicates are a small closed set per deployment, so this is bounded
 * in practice; the cap is a guard against a caller that synthesises sources,
 * and overflowing it costs a re-parse, never a wrong answer.
 */
const traversalAnalysisCache = new Map<string, RelationshipTraversalAnalysis | null>();
const TRAVERSAL_CACHE_CAP = 512;

function analysisFor(source: string): RelationshipTraversalAnalysis | null {
  const hit = traversalAnalysisCache.get(source);
  if (hit !== undefined) return hit;
  const analysis = analyzeRelationshipTraversals(source);
  if (traversalAnalysisCache.size < TRAVERSAL_CACHE_CAP) {
    traversalAnalysisCache.set(source, analysis);
  }
  return analysis;
}

/** What {@link resolveTraversalScope} decided for one predicate. */
type TraversalScope =
  /** Evaluate against `record` (hydrated where the rule traverses). */
  | { readonly ok: true; readonly record: Record<string, unknown> }
  /** ⛔ Do not evaluate: refuse the write with this sentence. */
  | { readonly ok: false; readonly summary: string; readonly detail: string };

/**
 * [#18682] Decide, BEFORE evaluation, what this one predicate may be evaluated
 * against — or that it may not be evaluated at all.
 *
 * Three outcomes, and the two refusing ones are the point of the function:
 *
 * 1. **Refuse — unserviceable shape.** A reference field read BOTH through the
 *    relationship and as a plain value cannot be served: hydrating it makes the
 *    plain-value comparison compare a map against a string, which CEL answers
 *    `false` WITHOUT faulting, so the rule silently stops firing. That is a
 *    silent verdict flip on a fail-closed seam, so the rule is refused here —
 *    in the ENGINE — and not only in the authoring layer. `@objectstack/lint`
 *    refuses the same shape with the same prescription, but no runtime package
 *    imports lint: metadata authored through Studio, written straight to
 *    `sys_metadata`, or produced by an agent never meets it. ADR-0137 D1 —
 *    a predicate slot accepts only what the engine can actually run — is a
 *    statement about the ENGINE, and ADR-0124's server-enforces/client-is-
 *    courtesy rule says an author-side direction is never the whole answer.
 *
 * 2. **Refuse — the related data is not readable.** The engine already decided
 *    this (see {@link RelatedFieldBinding}); this function only turns the reason
 *    into a sentence that names the RELATED object and field.
 *
 * 3. **Evaluate**, against a shallow COPY carrying the related rows for exactly
 *    the reference fields THIS rule traverses. Per rule, because hydrating a
 *    field replaces its stored id and a sibling rule comparing the bare id must
 *    keep seeing the id. Onto a copy, because the record a rule is handed is the
 *    write payload.
 *
 * A rule that traverses nothing is handed the record untouched — byte-identical
 * to the pre-#18682 input, which is what keeps every existing rule unaffected.
 */
function resolveTraversalScope(
  record: Record<string, unknown>,
  source: string,
  related: RelatedRecordBinding | undefined,
  fields: Record<string, ConditionalFieldDef> | undefined,
): TraversalScope {
  const analysis = analysisFor(source);
  if (!analysis || (analysis.traversals.size === 0 && analysis.multiHopFields.size === 0)) {
    return { ok: true, record };
  }

  // (1) The shapes the engine cannot serve, judged against the SAME arbiter the
  // authoring layer and the `$expand` gate ask — `referenceTargetOf` — so the
  // two layers can never disagree about which fields are references.
  const isReference = (field: string): boolean => !!referenceTargetOf(fields?.[field]);
  const conflicts = findTraversalConflicts(analysis, isReference);
  if (conflicts.length > 0) {
    return {
      ok: false,
      summary: conflicts[0].kind === 'multi-hop'
        ? 'reads more than one relationship hop'
        : 'reads a reference field both through the relationship and as a value',
      detail: ' ' + conflicts.map((c) => c.message).join(' '),
    };
  }

  // [#24468] This rule's own undeclared reads first, before any row: they are a
  // fault of the expression, whatever the record holds. The engine leaves the
  // undeclared columns of every rule out of the shared read and lists them on
  // the binding (`undeclaredFields`); a rule naming none of them is served
  // from the read exactly as it is alone, and one naming any refuses, naming
  // only its own.
  for (const [field, named] of analysis.traversals) {
    if (!isReference(field)) continue;
    const binding = related?.[field];
    const own = binding?.undeclaredFields?.filter((n) => named.has(n)) ?? [];
    if (binding && own.length > 0) {
      return {
        ok: false,
        ...traversalRefusal(field, { object: binding.object, unavailable: 'undeclared-field', undeclaredFields: own }, named),
      };
    }
  }

  // (2)/(3) Hydrate what is available; refuse on the first field that is not.
  let copy: Record<string, unknown> | undefined;
  for (const field of analysis.traversals.keys()) {
    if (!isReference(field)) continue;
    const binding = related?.[field];
    // No binding at all means the engine resolved nothing for this write (an
    // embedding that never called `collectPredicateRelationships`, or the
    // referential FK clear). Leave the record alone and let evaluation meet the
    // bare id as it did before — this function invents no verdict for it.
    if (!binding) continue;
    // ⛔ Only the row this record's own foreign key names; any other is unresolved.
    if (binding.row && binding.row.id != null && String(binding.row.id) === String(record[field])) {
      if (!copy) copy = { ...record };
      copy[field] = binding.row;
      continue;
    }
    const reason = binding.row ? { object: binding.object, unavailable: 'unresolved' as const } : binding;
    return { ok: false, ...traversalRefusal(field, reason, analysis.traversals.get(field)) };
  }
  return { ok: true, record: copy ?? record };
}

/**
 * [#18682 / ADR-0137 D2] The sentence a traversal refusal carries.
 *
 * ⭐ It names the RELATED object and the related field. The generic
 * undeclared-key prescription cannot be reused here: it reads "the predicate
 * reads 'status', which this object does not declare — fix the rule's condition,
 * or declare the field", and on a traversal every clause of that is wrong. The
 * field IS declared, on another object, and an author who follows it adds a
 * bogus column to the object they were editing. ADR-0137 D2 requires a faulting
 * field-rule predicate to name the field and the rule; naming the wrong object
 * sends the author to the wrong file.
 */
function traversalRefusal(
  field: string,
  binding: RelatedFieldBinding,
  named: ReadonlySet<string> | undefined,
): { summary: string; detail: string } {
  const names = [...(named ?? [])].sort();
  const columns = names.length === 1 ? `'${names[0]}'` : names.map((n) => `'${n}'`).join(', ');
  const on = `\`${field}\` (object '${binding.object}')`;
  switch (binding.unavailable) {
    case 'no-reference':
      // Three stored shapes reach this arm and the sentence names all three,
      // because "empty" and "a list" and "already expanded" send an author to
      // different repairs: a null/empty FK has nothing to read; a MULTI-valued
      // reference names no single related record, so one hop is not defined on
      // it at all; and a slot already holding an expanded object is not a
      // foreign key this can resolve from.
      //
      // [#20007] The empty case names the two spellings measured to work for
      // an optional reference, and names the one that does not: an author sent
      // here with `record.<field>.id != null` — which the mixed-shape refusal
      // used to prescribe — reads through `<field>` all the same, and lands
      // back on this refusal. The guard spelling is `referenceGuardRepair`'s.
      return {
        summary: `cannot read ${columns} through ${on}: no single related record`,
        detail:
          ` The rule reads ${columns} through ${on}, but this record holds no single`
          + ' reference there to read — the field is empty, holds MULTIPLE references, or'
          + ' already holds an expanded record rather than an id. A predicate resolves ONE'
          + ` hop through a single reference. To skip the rule while \`${field}\` is empty,`
          + ` guard it on \`${field}\` being set: ${referenceGuardRepair(field)} —`
          + ` \`record.${field}.id != null\` inside the rule is no guard, as it reads through`
          + ` \`${field}\` too. To refuse an empty \`${field}\`, make \`${field}\` required`
          + ' (`required: true`). For a multi-value reference, test it with a macro'
          + ' (`exists`, `size`) instead of reading through it.',
      };
    case 'undeclared-field': {
      const missing = (binding.undeclaredFields ?? []).map((n) => `'${n}'`).join(', ') || columns;
      return {
        summary: `'${binding.object}' declares no ${missing}`,
        detail:
          ` The rule reads ${missing} through ${on}, but '${binding.object}' declares no such`
          + ` field. Fix the rule's condition, or declare ${missing} on '${binding.object}' —`
          + ` ⛔ not on the object carrying this rule.`,
      };
    }
    case 'unresolved':
      return {
        summary: `cannot read ${columns} through ${on}: the related record was not found`,
        detail: '',
      };
    case 'unreadable':
    default:
      return {
        summary: `could not read '${binding.object}'`,
        detail:
          ` The rule reads ${columns} through ${on}, and that row could not be read. The rule has no`
          + ' verdict, so the write is rejected rather than allowed on an unchecked rule.',
      };
  }
}

/**
 * [#20006] The repair that guards a rule on a reference being set, in ONE
 * spelling, so every prescription that names it gives the author the same
 * words. Measured end to end: the wrapped rule is skipped while the reference is
 * empty, and judged exactly as before while it is set.
 *
 * [#20007] `@objectstack/formula`'s mixed-shape refusal names the same repair,
 * and formula may not import this package, so it keeps a copy of these words
 * (`relationship-traversal.ts`, same name). ⛔ Change both or neither:
 * `engine-predicate-relationship.test.ts` asserts one literal in the engine's
 * refusals from each source.
 */
function referenceGuardRepair(field: string): string {
  return `make it the \`then\` of a \`conditional\` rule whose \`when\` is \`record.${field} != null\``;
}

/**
 * [#20006] Does the predicate make an OWN read that faults on this write — a
 * read of the rule's own record, not one through a reference? Then the rule is
 * its author's to fix whatever the cleanup does, and the generic text stands.
 *
 * Answered for EVERY own read the predicate makes, never only for the key a
 * fault reports: when both operands of `&&` / `||` fault, this CEL front end
 * reports the RIGHT one's key (measured), so `record.kind == 'x' &&
 * record.account.status == 'closed'` on an object declaring no `kind` reports
 * the traversal's `status` — and a check keyed on it would blame the cleanup
 * for a rule that faults on `kind` on every write.
 *
 * Each read below faults exactly when its holder lacks the key, so each counts
 * only then:
 *
 *  - `record.KEY` — the record is made total over its DECLARED fields, so this
 *    faults only on an undeclared key, and does so on every write;
 *  - `record.FIELD.KEY` through a field that is not a reference, which nothing
 *    hydrates;
 *  - `previous.KEY`, and `previous.FIELD.KEY` through ANY field, a reference
 *    included — the `previous` root is never hydrated, so a read through a
 *    reference there meets its bare id.
 *
 * ⛔ Not a re-evaluation with the traversals served: measured, CEL's `&&` and
 * `||` absorb an error when the other side decides, so `record.status == 'x'
 * && record.account.status == 'closed'` evaluates to `false` once `account`
 * holds a row, and a counterfactual run would pin the bare fault on the
 * traversal.
 */
function readsAnOwnColumnItLacks(
  source: string,
  record: Record<string, unknown>,
  previous: PreviousBinding,
  fields: Record<string, ConditionalFieldDef> | undefined,
): boolean {
  const lacks = (holder: unknown, key: string): boolean =>
    !(holder && typeof holder === 'object' && key in holder);
  const faultsOn = (
    analysis: RelationshipTraversalAnalysis | null,
    holder: Record<string, unknown> | null | undefined,
    skipReferences: boolean,
  ): boolean => {
    if (!analysis) return false;
    for (const key of analysis.bareFields) if (lacks(holder, key)) return true;
    for (const [through, columns] of analysis.traversals) {
      if (skipReferences && referenceTargetOf(fields?.[through])) continue;
      for (const key of columns) if (lacks(holder?.[through], key)) return true;
    }
    return false;
  };
  return faultsOn(analysisFor(source), record, true)
    || faultsOn(analyzeRelationshipTraversals(source, 'previous'), previous, false);
}

/**
 * [#20006] The refusal a traversing rule gives when it faults on a delete's
 * reference cleanup — or `null` when this fault is not that one, and the
 * generic {@link unevaluableRuleError} text stands unchanged.
 *
 * The generic text is about the rule's OWN object: for `record.account.status`
 * it reads "the predicate reads 'status', which this object does not declare —
 * fix the rule's condition, or declare the field". On the cleanup every clause
 * of that is wrong, and it reaches someone who deleted a record and wrote none
 * of it. So this names what happened instead: the delete that is refused, the
 * reference it clears, the rule and the object carrying it, and the repairs
 * measured to let such a delete through.
 *
 * Only the TEXT changes. The verdict was decided before this is reached — the
 * predicate faulted — and the machine-readable half (`code`, `constraint`) is
 * the generic one, byte for byte.
 *
 * [#44987] Two texts, as `DELETE_RESTRICTED` has two: `message` is the catalog's
 * sentence for whoever deleted the record, in their language, naming the
 * referencing object by its label; the diagnosis above is `developerMessage`.
 * An object with no label of its own takes the sentence that names none.
 *
 * The fault is attributed to the cleanup only when the missing key is a column
 * the rule reads through a reference AND the rule makes no own read that
 * faults — see {@link readsAnOwnColumnItLacks}. `record.status == 'x' &&
 * record.account.status == 'closed'` on an object declaring no `status` is its
 * author's to fix whatever the cleanup does, and so is `record.kind == 'x' &&
 * …` beside it, though CEL reports the traversal's key there. Such a rule, and
 * a fault on any other key, keeps the generic text.
 */
function referentialClearRefusal(
  ruleName: string,
  expr: Expression,
  fault: FieldValidationError,
  record: Record<string, unknown>,
  previous: PreviousBinding,
  related: RelatedRecordBinding | undefined,
  fields: Record<string, ConditionalFieldDef> | undefined,
  messages: ValidationMessageContext | undefined,
): FieldValidationError | null {
  const cause = related ? referentialClearCauses.get(related) : undefined;
  const missingKey = fault.constraint?.missingKey;
  const analysis = cause && typeof missingKey === 'string' && typeof expr.source === 'string'
    ? analysisFor(expr.source)
    : null;
  if (!cause || !analysis) return null;

  const reads: string[] = [];
  const traversed = new Set<string>();
  let named = false;
  for (const [through, columns] of analysis.traversals) {
    if (!referenceTargetOf(fields?.[through])) continue;
    traversed.add(through);
    if (columns.has(missingKey as string)) named = true;
    reads.push(`${[...columns].sort().map((n) => `'${n}'`).join(', ')} through \`${through}\``);
  }
  if (!named || readsAnOwnColumnItLacks(expr.source as string, record, previous, fields)) {
    return null;
  }

  const { object, id, referencingObject, field } = cause;
  const cleared = record[field];
  // The guard skips the rule wherever `field` is empty, so it is offered only
  // where that costs nothing the rule still does: when the rule reads through
  // `field` itself, it already refuses every write that leaves `field` empty
  // ("no single related record"). A rule reading only ANOTHER reference is
  // still judged on those records, and a guard on `field` would stop that. A
  // multi-value reference keeps its other members, so there the guard would
  // not even skip the rule. Both are offered the delete behaviour alone.
  const clears = Array.isArray(cleared) ? `removes it from \`${field}\`` : `clears \`${field}\``;
  const deleteBehavior =
    ` \`deleteBehavior\` on ${referencingObject}.${field}: 'cascade' deletes those records with the ${object},`
    + ` 'restrict' refuses the delete while they exist.`;
  const repair = cleared == null && traversed.has(field)
    ? `Guard the rule on \`${field}\` being set: ${referenceGuardRepair(field)}. Or change${deleteBehavior}`
    : `Change${deleteBehavior}`;
  const dependentObject = objectDisplayLabel(referencingObject, cause.referencingObjectLabel, messages ?? {});
  // A label equal to the API name is a label, and is named (as `DELETE_RESTRICTED` names it).
  const unlabeled = dependentObject === referencingObject && !cause.referencingObjectLabel?.trim();
  return {
    ...fault,
    message: renderOperationMessage(
      unlabeled
        ? { messageKey: 'delete_cleanup_refused_opaque' }
        : { messageKey: 'delete_cleanup_refused', params: { dependentObject } },
      { locale: messages?.locale, translate: messages?.translate },
    ),
    developerMessage:
      `Cannot delete ${object} (${id}): the delete ${clears} on the ${referencingObject} records that`
      + ` reference it, and validation rule '${ruleName}' on ${referencingObject} could not be evaluated on`
      + ` that write — it reads ${reads.join(' and ')}, and a rule is given no related record while a`
      + ` delete clears references. ${repair}`,
  };
}

/**
 * [#18682 / #24512] The refusal a predicate gives when
 * {@link resolveTraversalScope} decides it may not be evaluated: the rule HAS
 * no verdict, so the write is rejected exactly as an unevaluable predicate's is
 * (#4649), with the sentence naming the related object and field it could not
 * read. One builder for both slots that are evaluated on that scope — a
 * `script` / `cross_field` condition ({@link checkPredicate}) and a
 * `conditional`'s `when` ({@link checkConditional}) — so the two cannot word
 * or shape the same refusal differently.
 */
function traversalScopeRefusal(
  ruleName: string,
  field: string,
  scope: Extract<TraversalScope, { ok: false }>,
  what: 'predicate' | 'when-predicate',
  logger: EvaluateRulesOptions['logger'],
): FieldValidationError {
  logger?.warn?.(
    `Validation rule '${ruleName}' ${what} could not be evaluated (${scope.summary}) — write rejected`,
  );
  return {
    field,
    code: 'rule_violation',
    message: `Validation rule '${ruleName}' could not be evaluated (${scope.summary}) — write rejected.${scope.detail}`,
    constraint: { rule: ruleName, reason: 'unevaluable', fault: scope.summary },
  };
}

function checkPredicate(
  rule: PredicateRule,
  record: Record<string, unknown>,
  previous: PreviousBinding,
  timezone: string | undefined,
  logger: EvaluateRulesOptions['logger'],
  messages?: ValidationMessageContext,
  related?: RelatedRecordBinding,
  fields?: Record<string, ConditionalFieldDef>,
  // [#37909] The values the message's holes read: the merged record as judged
  // BEFORE any related row is hydrated into a reference field below, so a
  // `{{ record.account }}` hole shows the stored id, never the related row.
  values: RuleMessageValues = { record, previous },
): FieldValidationError | null {
  const expr = toExpression(rule.condition);
  const field = rule.fields?.[0] ?? '_record';

  // [#18682 / ADR-0137 D2] Decide the relationship question BEFORE evaluation.
  // A refusal here is a rule that HAS no verdict — never a rule whose verdict is
  // `false` — so it rejects the write exactly as an unevaluable predicate does
  // (#4649), but says which RELATED object and field it could not read.
  if (typeof expr.source === 'string' && expr.dialect === 'cel') {
    const scope = resolveTraversalScope(record, expr.source, related, fields);
    if (!scope.ok) return traversalScopeRefusal(rule.name, field, scope, 'predicate', logger);
    record = scope.record;
  }

  const result = ExpressionEngine.evaluate<boolean>(expr, ruleScope(record, previous, timezone));

  if (!result.ok) {
    // Still logged — the operator needs the fault in the log even though the
    // caller now gets it in the response. Note the verb: rejected, not skipped.
    logger?.warn?.(
      `Validation rule '${rule.name}' predicate failed to evaluate (${result.error.kind}: ${result.error.message}) — write rejected: a rule that cannot be evaluated fails closed, it is never skipped`,
    );
    const nullRead = nullPreviousReadDetail(result.error, rule.condition, previous, fields, 'predicate');
    const unevaluable = unevaluableRuleError(
      rule.name, field, result.error, 'predicate',
      nullRead !== undefined ? { prose: `Validation rule '${rule.name}'`, detail: nullRead } : undefined,
      declaredColumnRead(fields, celSourceOfPredicate(rule.condition)),
    );
    // [#20006] Same verdict; on a delete's reference cleanup, a text that names it.
    const onCleanup = expr.dialect === 'cel'
      ? referentialClearRefusal(rule.name, expr, unevaluable, record, previous, related, fields, messages)
      : null;
    return onCleanup ?? unevaluable;
  }

  if (result.value === true) {
    return {
      field,
      code: 'rule_violation',
      message: authoredRuleMessage(rule, messages, values),
    };
  }
  return null;
}

// Linear-time email check. Domain labels exclude '.', so the quantifiers on
// either side of each '.' can't overlap — this avoids the polynomial
// backtracking (ReDoS) of the naive `[^\s@]+\.[^\s@]+` shape while still
// requiring a local part, an '@', and a dotted domain.
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
// Lenient phone matcher: optional leading +, then 7–20 digits with spaces,
// dashes, dots and parens allowed as separators. Intentionally permissive —
// strict national formats belong in a `regex`.
const PHONE_RE = /^\+?[\d\s().-]{7,20}$/;

/**
 * Format check (`format`). Validates a single field's value against an optional
 * `regex` and/or a named `format`. Only runs when the write touches the field
 * (mirrors `state_machine`) and the value is non-empty — requiredness and
 * type-shape are the field-level validator's job, so an absent/blank value is
 * not a *format* violation. A malformed `regex` is a broken rule (logged,
 * fail-open), not a violation.
 */
function checkFormat(
  rule: FormatRule,
  data: Record<string, unknown>,
  logger: EvaluateRulesOptions['logger'],
  messages: ValidationMessageContext | undefined,
  values: RuleMessageValues,
): FieldValidationError | null {
  if (!(rule.field in data)) return null;
  const value = data[rule.field];
  if (value === null || value === undefined || value === '') return null;
  const str = String(value);

  if (rule.regex) {
    let re: RegExp;
    try {
      re = new RegExp(rule.regex);
    } catch {
      logger?.warn?.(`Validation rule '${rule.name}' has an invalid regex — skipped`);
      return null;
    }
    if (!re.test(str)) return formatViolation(rule, messages, values);
  }

  if (rule.format && !matchesNamedFormat(rule.format, str)) {
    return formatViolation(rule, messages, values);
  }
  return null;
}

function matchesNamedFormat(format: FormatRule['format'], str: string): boolean {
  switch (format) {
    case 'email':
      return EMAIL_RE.test(str);
    case 'phone':
      return PHONE_RE.test(str);
    case 'url':
      try {
        new URL(str);
        return true;
      } catch {
        return false;
      }
    case 'json':
      try {
        JSON.parse(str);
        return true;
      } catch {
        return false;
      }
    default:
      return true;
  }
}

function formatViolation(
  rule: FormatRule,
  messages: ValidationMessageContext | undefined,
  values: RuleMessageValues,
): FieldValidationError {
  return { field: rule.field, code: 'invalid_format', message: authoredRuleMessage(rule, messages, values) };
}

/**
 * JSON Schema check (`json_schema`). Validates a JSON field against the rule's
 * schema via ajv. The field value may be a parsed object or a JSON string (a
 * string that fails to parse is itself a violation). Only runs when the write
 * touches the field and the value is non-null. A schema ajv cannot compile is a
 * broken rule (logged, fail-open).
 */
function checkJsonSchema(
  rule: JsonSchemaRule,
  data: Record<string, unknown>,
  logger: EvaluateRulesOptions['logger'],
  messages: ValidationMessageContext | undefined,
  values: RuleMessageValues,
): FieldValidationError | null {
  if (!(rule.field in data)) return null;
  let value = data[rule.field];
  if (value === null || value === undefined) return null;

  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return { field: rule.field, code: 'invalid_json', message: authoredRuleMessage(rule, messages, values) };
    }
  }

  let validate = jsonSchemaCache.get(rule.schema);
  if (!validate) {
    try {
      validate = ajv.compile(rule.schema);
    } catch (err) {
      logger?.warn?.(
        `Validation rule '${rule.name}' has an uncompilable JSON Schema — skipped`,
        err,
      );
      return null;
    }
    jsonSchemaCache.set(rule.schema, validate);
  }

  if (!validate(value)) {
    return { field: rule.field, code: 'json_schema_violation', message: authoredRuleMessage(rule, messages, values) };
  }
  return null;
}

/**
 * Conditional check (`conditional`). Evaluates the `when` predicate against the
 * merged record, then recurses into `then` (true) or `otherwise` (false) via
 * `evaluateRule`. An un-evaluable `when` is **fail-closed** (#4649) for the same
 * reason a `script` predicate is: neither branch ran, so the guard the author
 * declared did not happen, and a validation that did not happen must not read as
 * a pass. The nested rule supplies the violation (field/code/message) when the
 * `when` DOES evaluate; the *outer* conditional's `severity` governs whether
 * either outcome blocks (handled by the caller).
 *
 * [#24512] `when` is evaluated on the scope {@link resolveTraversalScope}
 * decides, exactly as {@link checkPredicate} evaluates a condition: hydrated
 * with the related rows for the references THIS `when` reads through (the
 * collector preloads them), or refused with the sentence naming what it could
 * not read. Before, `when` met the bare foreign key, so `record.account.status`
 * faulted and every write the rule guarded was refused. The hydrated copy is
 * this predicate's alone: the branch is handed `ctx` untouched and decides its
 * own scope, so a branch comparing the bare id keeps seeing the id.
 */
function checkConditional(
  rule: ConditionalRule,
  ctx: RuleContext,
): FieldValidationError | null {
  const expr = toExpression(rule.when);
  let record = ctx.merged;
  if (typeof expr.source === 'string' && expr.dialect === 'cel') {
    const scope = resolveTraversalScope(record, expr.source, ctx.related, ctx.fields);
    if (!scope.ok) return traversalScopeRefusal(rule.name, '_record', scope, 'when-predicate', failClosedLogger(ctx));
    record = scope.record;
  }
  const result = ExpressionEngine.evaluate<boolean>(expr, ruleScope(record, ctx.previous, ctx.timezone));

  if (!result.ok) {
    failClosedLogger(ctx)?.warn?.(
      `Validation rule '${rule.name}' when-predicate failed to evaluate (${result.error.kind}: ${result.error.message}) — write rejected: a rule that cannot be evaluated fails closed, it is never skipped`,
    );
    const nullRead = nullPreviousReadDetail(result.error, rule.when, ctx.previous, ctx.fields, 'when-predicate');
    const unevaluable = unevaluableRuleError(
      rule.name, '_record', result.error, 'when-predicate',
      nullRead !== undefined ? { prose: `Validation rule '${rule.name}'`, detail: nullRead } : undefined,
      declaredColumnRead(ctx.fields, celSourceOfPredicate(rule.when)),
    );
    // [#20006] Same verdict; on a delete's reference cleanup, a text that names
    // it — the `when` reads through a reference as a condition does.
    const onCleanup = expr.dialect === 'cel'
      ? referentialClearRefusal(rule.name, expr, unevaluable, record, ctx.previous, ctx.related, ctx.fields, ctx.messages)
      : null;
    return onCleanup ?? unevaluable;
  }

  const branch = result.value === true ? rule.then : rule.otherwise;
  if (!branch || branch.active === false) return null;
  return evaluateRule(branch, ctx);
}

/**
 * Introspection helper (ADR-0020 D3.3): given an object's schema, a state
 * field, and a current state, return the legal next states declared by the
 * matching `state_machine` rule. Returns `null` when no such rule exists (so
 * callers can distinguish "no FSM governs this field" from "a dead-end state
 * with zero outgoing transitions", which returns `[]`).
 */
export function legalNextStates(
  objectSchema: { validations?: unknown[] } | undefined | null,
  field: string,
  currentState: string,
): string[] | null {
  const rules = objectSchema?.validations;
  if (!Array.isArray(rules)) return null;
  const rule = rules.find(
    (r): r is StateMachineRule =>
      r != null &&
      typeof r === 'object' &&
      (r as BaseRule).type === 'state_machine' &&
      (r as StateMachineRule).field === field,
  );
  if (!rule) return null;
  return rule.transitions[currentState] ?? [];
}
