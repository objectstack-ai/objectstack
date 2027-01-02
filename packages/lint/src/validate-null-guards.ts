// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `has(x)` is not a null guard — publish-time rejection (#4763).
 *
 * CEL's `has(x)` asks whether the key is **present**. A declared column holding
 * `NULL` is present, and since #4649 every predicate sees a record that is
 * TOTAL over the object's declared fields — so `has(record.end_date)` is
 * uniformly `true` and tells the author nothing about the value. The idiom that
 * reads like a null guard
 *
 * ```text
 * has(record.start_date) && has(record.end_date) && record.end_date < record.start_date
 * ```
 *
 * therefore reaches `null < null`, CEL has no overload for it, the predicate
 * aborts, and (post-#4761) the write is rejected fail-closed. Before #4761 the
 * abort was swallowed: the rule was declared, listed in the metadata, and
 * enforced **nothing** on exactly the rows it was written to catch.
 *
 * The fault is fully decidable from the metadata alone — the predicate's AST
 * plus the object's declared field types say whether an operand can be null —
 * so it belongs at authoring/publish, not at a 400 on production data
 * (AGENTS.md PD #12: reject at authoring, do not tolerate at the consumer).
 * This module is that decision procedure; `validate-expressions.ts` wires it
 * into the gating `validateStackExpressions` rule, which `os build`,
 * `os validate`, `os lint` and the runtime publish gate all run.
 *
 * ## What is rejected
 *
 * An **ordering** (`< <= > >=`) or **arithmetic** (`+ - * / %`, unary `-`)
 * operator applied to an operand that
 *
 *  1. resolves to a declared field of the object (`record.<f>` / `previous.<f>`,
 *     or the same read with a literal name in brackets, `record['<f>']`, #47965),
 *  2. that field is nullable — no `required: true`, no `defaultValue`, no
 *     default option, not an autonumber, and
 *  3. is not dominated by an explicit `!= null` / `== null` / `isBlank()` test
 *     in the same boolean branch, or (#44269), in a validation rule, by the
 *     `when` of an enclosing `conditional` ({@link enclosingGuardKeys}). The
 *     test has to read the field plainly: one spelled on the optional read
 *     `record.?<f>` proves nothing ({@link guardedFieldOf}, #44585).
 *
 * The defaulted read `record.?<f>.orValue(<default>)` is the same operand
 * (#46878): the default stands in only where the KEY is missing, and on a total
 * record it never is, so a stored `null` comes through it and the operator
 * faults as it does on `record.<f>`. Measured on the engine for every operator
 * above; `==`, `!=` and `in` evaluate. Here a null test of the defaulted read
 * does prove something: what it tests is the value the operator gets.
 *
 * `has(x)` deliberately does **not** satisfy (3) — that is the entire point.
 * `has()` over an **undeclared** key is untouched: it never resolves to a
 * declared field, so (1) fails and the legitimate "was this key in the PATCH"
 * use stays legal. Equality (`==` / `!=`) is never flagged: CEL evaluates a
 * heterogeneous equality cleanly to `false` rather than faulting.
 *
 * ## Which surfaces this gate may cover — the totality criterion (#4811)
 *
 * #4763 wired two surfaces and left the rest "to be decided". The deciding
 * property turns out not to be a matter of taste, and it is not "is this
 * predicate CEL?" either. It is whether the record bound at evaluation time is
 * **TOTAL over the object's declared fields** (`materializeDeclaredFields`,
 * #1871/#4649). Measured against `@marcbachmann/cel-js`, the two bindings do
 * not merely differ in wording — they inarguably invert:
 *
 * | predicate                | TOTAL binding (`{a: null}`) | SPARSE binding (`{}`)         |
 * |:-------------------------|:----------------------------|:------------------------------|
 * | `has(record.a)`          | `true`  ← the trap          | `false` ← guards ABSENCE only |
 * | `record.a < record.b`    | FAULT `no such overload`    | FAULT `No such key: a`        |
 * | `record.a != null`       | `false` ← **the fix works** | FAULT `No such key: a`        |
 *
 * So on a total binding `has()` is uniformly true and useless while `!= null`
 * is the cure; on a sparse binding `!= null` **is itself a fault**. That
 * inversion is this module's whole wiring criterion: running this gate over a
 * sparse-bound surface would reject correct metadata and prescribe a "fix"
 * that breaks it — strictly worse than not covering the surface at all.
 *
 * ⚠️ Read the SPARSE column as an argument about THIS GATE's prescription, not
 * as the sparse face's authoring rule. It is not the mirror image: a sparse
 * surface's record can ALSO carry a projected column holding `null`, so
 * `has()` alone is not the cure over there the way `!= null` is the cure here
 * (`has(record.a) && record.a > 1` faults on `{a: null}`). The rule for that
 * face is the CONJUNCTION `has(record.x) && record.x != null`, stated
 * canonically in `materializeDeclaredFields`'s doc comment
 * (`packages/objectql/src/declared-fields.ts`, #8975) and deferred to here.
 * Hence:
 *
 * **This module may only be wired to a surface whose record binding is total.**
 * Necessary, not sufficient — see the `readonlyWhen` row below, where a total
 * binding is still excluded for a reason totality has nothing to say about.
 *
 * Surface ledger (each verdict traced to the code that decides it, so the next
 * author does not have to re-derive it — #4811). `binding` is the measured
 * shape TODAY; `verdict` is whether this gate runs there. Those are two
 * questions, and since #6454 they have come apart on two rows:
 *
 * | surface                        | binding | evidence                                                    | verdict |
 * |:-------------------------------|:--------|:------------------------------------------------------------|:--------|
 * | object validation rules        | TOTAL   | `rule-validator.ts` `materializeDeclaredFields(merged, …)`   | covered; outcome `fail-closed`, or `fail-open` for an advisory rule (#29926) |
 * | lifecycle hook `condition`     | TOTAL   | `hook-wrappers.ts` `materializeDeclaredFields(…)`            | covered |
 * | field `requiredWhen`           | TOTAL   | same `merged` in `evaluateValidationRules` — fail-OPEN, so an unguarded predicate enforces NOTHING in silence | covered (#4811) |
 * | field `readonlyWhen`           | TOTAL   | `rule-validator.ts` `readonlyWhenBindings` materialises BOTH roots (#4953 clause 1, landed in #6454) | excluded — NOT on totality; see below |
 * | action `visible` / `disabled`  | sparse  | evaluated client-side; no materialization exists in `objectui` | excluded (decided — #4953 clause 2) |
 * | flow start / edge / `decision` condition — record-triggered flow | TOTAL | `record-change-trigger.ts` `buildContext` layers `previous` under the payload/after-row then runs BOTH `record` and `previous` through a structural-mirror `materializeDeclaredFields` (#4953 clause 1's other half, services lane); `seedRunVariables` flattens that same total record to bare names | covered (#29026), outcome `run-fails`; the runtime publish gate is stricter on a bare start guard; see below |
 * | the same slots, any other flow | sparse or unknown | the inbound hook hands the request body, an action an empty record carrying at most `id`, a `map` item its own keys; nothing materializes them | excluded |
 * | sharing-rule `condition`       | n/a     | compiled to a SQL filter; `NULL > x` is three-valued, never faults | excluded |
 * | field `expression` (`Field.formula`) | n/a | product judgement, not a wiring gap — see below              | excluded |
 *
 * Which columns a covered site judges is a second question, answered per site
 * in `validate-expressions.ts`. Every covered row above judges the injected
 * system columns a write can hold `null` in (`owner_id`, `created_by`,
 * `updated_by`, `owning_company_id`, `queue`, `organization_id`) besides
 * the declared fields: the flow and hook rows since #33435, the validation-rule
 * and `requiredWhen` rows since #34196, which measured `organization_id` null
 * when the rules run on every create (the driver fills it afterwards) and
 * `owner_id` / `created_by` null on a system write. The six `_sync_`
 * provenance columns of a `managedBy: 'synced'` object are judged at every
 * covered row and none is left out (#41005): `_sync_source`,
 * `_sync_external_id`, `_sync_pulled_at`, `_sync_run_id`, `_sync_deleted_at`
 * and `_sync_source_package` are all kept, measured `null` where a condition reads
 * them — all six on a row a system-context write (not the pull) created,
 * `_sync_run_id` on a pull no ledger keeps the run of, `_sync_deleted_at` on
 * every row no delete has marked.
 *
 * The three exclusions that are *not* self-evident, and the one covered row
 * whose wiring is not either, spelled out because a surface excluded without
 * a reason is indistinguishable from one nobody looked at — the failure mode
 * this whole family of issues is about:
 *
 *  - **Field `readonlyWhen` — the row where `binding` and `verdict` came
 *    apart.** Its binding is no longer sparse. Since #6454 (the engine-core
 *    share of the maintainer's #4953 ruling, clause 1) `rule-validator.ts`
 *    builds the two roots in `readonlyWhenBindings` and runs BOTH — `record`
 *    (the prior row overlaid with the PATCH) and `previous` — through the same
 *    `materializeDeclaredFields`. The totality criterion above is therefore
 *    SATISFIED here, and the evidence this row used to carry
 *    (`stripReadonlyWhenFields` merging `{...previous, ...data}` raw)
 *    describes code that no longer exists. What keeps the row excluded is
 *    clause 3 of the same ruling: the gate widens once BOTH server-side seams
 *    are total. The other one — flow trigger-record seeding, services lane —
 *    is ALSO wired now (#4953 clause 1's other half; see the flow row below),
 *    so both server-side seams the ruling named are total as of that landing.
 *    The gate widening clause 3 promises was tracked separately (#4811,
 *    closed) rather than folded into either seam's own PR; the flow row has
 *    since been widened on its own card (#29026), and this row has not — it
 *    stays excluded until a card widens it, so the `binding` column keeps
 *    meaning a fact about the surface, not a verdict this module renders on
 *    itself.
 *
 *    Two facts to carry into that widening; neither is bookkeeping:
 *
 *      1. **The fail policy is now the SAME as the two surfaces #4763 wired.**
 *         Validation rules and hook `condition`s are fail-CLOSED, and since
 *         ADR-0137 D2 so is a faulting `readonlyWhen`: `isReadonlyWhenLocked`
 *         refuses the write, naming the field and the rule. (Until then it
 *         logged `failed to evaluate — change allowed through` and the field
 *         the author declared frozen was WRITTEN. One exception stands, #4889:
 *         a fault naming an UNBOUND ROOT resolves to LOCKED.) So this face
 *         wants {@link nullGuardMessage}'s `'fail-closed'` outcome, as the
 *         `requiredWhen` row does since the same decision: the damage is a
 *         refused write, not a declared lock that silently enforces nothing.
 *      2. **Making the binding total moved one verdict the OTHER way.** On a
 *         total record `has(record.<declared>)` is uniformly TRUE and
 *         `!has(record.<declared>)` uniformly FALSE, so a lock spelled
 *         `readonlyWhen: !has(record.b)` STOPPED locking when #6454 landed.
 *         That is the `declared-fields.ts` contract since #4649 — `has()`
 *         guards an UNDECLARED key, never an empty value; test emptiness with
 *         `!= null` — and #6454 measured the cell and pinned both spellings in
 *         `rule-validator.test.ts`. It is why "this face is materialized now"
 *         is not, on its own, an accurate summary of what changed here.
 *
 *  - **Action `visible` / `disabled`.** #4811 asked whether the ActionEngine
 *    materializes declared fields before evaluating. It does not: the record
 *    is whatever the client already fetched (a record-detail read, or a LIST
 *    ROW carrying only the view's projected columns), and `objectui` contains
 *    no materialization step on that path. The predicate does reach real CEL
 *    (a bare authored string is normalized to a `{dialect:'cel'}` envelope by
 *    `ExpressionInputSchema`, which the renderers preserve) and a fault IS
 *    fail-closed — the action silently vanishes — so the *trap* is real here.
 *    But with a sparse binding the prescription inverts (see the table), so the
 *    gate cannot be the thing that catches it. That question is now DECIDED
 *    rather than open: #4953 clause 2 defers making this binding total —
 *    it would mean every REST read padding out all declared columns — so the
 *    face stays sparse, is documented as sparse, and an author there guards
 *    with `has(record.x) && record.x != null` — BOTH halves, for the reason
 *    measurement 4 below gives. That sentence is `declared-fields.ts`'s to
 *    state (#8975); this row follows it and does not re-derive it.
 *    The exclusion is permanent under the current decision, not pending one.
 *
 *    **The MIRROR gate the ruling named — flag `!= null` on a sparse binding —
 *    was evaluated (#8881) and DECLINED. Do not build it.** The evaluation is
 *    the ruling's own word for item 2; this is its answer, so the next reader
 *    does not re-open it. Four measurements, taken against current `main` of
 *    BOTH repos (objectui's three-way row binding from objectui#4079 is live,
 *    so a `record.*` predicate does now resolve the namespace and reach the
 *    sparse fault for real — the premise shift is confirmed, not inherited):
 *
 *      1. **`!= null` is not a distinctive fault — it is one spelling of nine.**
 *         On a sparse binding the abort happens at KEY RESOLUTION, before any
 *         operator is reached, so `record.a == 'pending'`, `!record.a`,
 *         `record.a != 'owner'`, `record.a > 1` and `record.a.contains("x")`
 *         all fault identically with `No such key: a`. The mirror table above
 *         reads as though `!= null` were the special case; measured, it is not
 *         special at all. A rule pointed at it targets an arbitrary syntactic
 *         slice of the fault class rather than the class.
 *      2. **Yield: 2 of 34 authored action predicates (5.9%).** Census over
 *         production + examples in both repos: all 34 record-scoped action
 *         predicates are members of the fault class; exactly 2 match
 *         `record.<f> [!=]= null`, and BOTH are in one file
 *         (`examples/app-showcase/.../predicate-matrix.action.ts`). Zero of the
 *         34 use `has()`. The 32 the gate would miss include every platform
 *         object's actions (`sys-user`, `sys-invitation`, `sys-member`,
 *         `sys-approval-request`).
 *      3. **Sparseness is not decidable from the metadata this linter sees.**
 *         It is a property of the VIEW's `$select` projection, not of the action
 *         or the object's field list — and the two hits in (2) prove it from one
 *         file: identical `record.<f> != null` guards on identical `locations`,
 *         where `f_lookup`/`f_lookups` are NOT default-list columns (so the
 *         predicate faults on `record_row`) while `f_textarea` IS one (so it does
 *         not). Nothing in the action's own metadata distinguishes them. `&&`
 *         short-circuiting makes it worse: `record.id == ctx.user.id &&
 *         record.two_factor_enabled != true` never reaches the absent key on a
 *         row whose first conjunct is false, so whether a given predicate faults
 *         depends on row DATA. A sound static rule would have to flag every
 *         `record.*` read on any action reaching `record_row` — 34 of 34, which
 *         is a platform-contract finding, not a lint rule.
 *      4. **The prescription would be wrong.** `has()` guards absence, not
 *         nullness: measured, `has(record.a) && record.a > 1` FAULTS on a
 *         projected-but-null column (`no such overload: dyn<null> > int`). A
 *         list row is both sparse-capable AND null-capable, so both failure
 *         modes are live on this one face and the only idiom safe across all
 *         three bindings is the CONJUNCTION `has(record.a) && record.a != null`.
 *         Telling authors to swap `!= null` for `has()` would trade one silent
 *         fail-closed vanish for another — the exact error this row already
 *         refuses in the opposite direction ("reject working metadata and hand
 *         the author a correction that breaks it"), mirrored.
 *
 *    Consequence for the sentence four lines up: "an author there guards with
 *    `has()`" was correct about SPARSENESS and insufficient on its own. That
 *    authoring contract was corrected in #8975, which is why the row above now
 *    reads `has(record.x) && record.x != null` — and why it points at
 *    `declared-fields.ts` rather than spelling the rule a third time. The
 *    correction was a separate card on purpose: it changes what authors are
 *    TOLD TO WRITE, which is not a lint change, and it does not disturb this
 *    row's verdict (still excluded, still permanently).
 *  - **Flow start / edge / `decision` condition — covered since #29026, on a
 *    record-triggered flow only.** #4811 originally excluded
 *    these for flattened-scope ambiguity ("a bare identifier may be a flow
 *    variable"). That reason never applied to the `record.<f>` /
 *    `previous.<f>` half — the engine binds both roots whenever the run was
 *    handed a record. The real blocker was totality:
 *    the trigger used to seed the record as `{...(inputData ?? {}), ...after}`
 *    — spelled `inputDoc` here until #5671 dropped that alias read — so a
 *    declared column the write never mentioned was an ABSENT key, and the
 *    `!= null` this gate prescribes would fault.
 *
 *    #4953 (services half) closed that gap: `record-change-trigger.ts`
 *    `buildContext` now layers `previous` under the payload/after-row (so an
 *    untouched field reads its REAL persisted value instead of going
 *    missing) and runs the result through a structural-mirror
 *    `materializeDeclaredFields` for whatever is still absent — gated on the
 *    same `groundTruth` rule `evaluateValidationRules` uses (insert always;
 *    update/delete only once the prior row was fetched), so a write whose
 *    prior row genuinely cannot be read is left sparse rather than
 *    fabricating a `null` over an unknown real value. Both `record` and
 *    `previous` are covered. The totality criterion above is therefore
 *    SATISFIED here too, and the evidence this row used to carry (the raw
 *    `{...(inputData ?? {}), ...after}` seed) describes code that no longer
 *    exists.
 *
 *    What the wiring (`validate-expressions.ts`, the flow walk) decides, and
 *    why each part is the way it is:
 *
 *      1. **Which flows.** Trigger kind `record_change` (the spec's
 *         `resolveFlowTriggerKind`) on a declared `objectName` — the one
 *         entrance that materializes. Every other entrance hands a record
 *         nothing makes total (an `api` flow's request body, a `type: 'flow'`
 *         action's empty record, a `map` item), so on a flow with no record
 *         trigger the inversion in the table above is live and the gate stays
 *         off. A record-triggered flow ALSO launched from such an entrance is
 *         still judged: on its trigger runs `has()` alone is the trap, and the
 *         guard safe on both bindings, `has(record.x) && record.x != null`,
 *         passes this gate.
 *      2. **Bare names.** The motivating fault was bare (`budget > 200000`):
 *         `seedRunVariables` spreads the record's fields to top level, nulls
 *         included, wherever no variable holds the name. So a bare name is
 *         judged as `record.<name>` when the flow's bound set is provable
 *         (`flowCelRootScope`) and the name is not one of its declared
 *         variables or node ids (`collectFlowVariableNames`) or a screen's
 *         field names (`collectScreenFieldNames`, which a resume binds) —
 *         those win, and a flow whose nodes can bind names nobody declared
 *         leaves its bare names unjudged. The type verdict reads the same names
 *         and the same judge, on the flow's nodes alone
 *         (`validate-expressions.ts`, `flowBare`): there a bare-name mismatch
 *         stands down to a warning instead (#30025). Guarding either spelling
 *         guards both.
 *      3. **The start condition gates every run.** `execute()` evaluates it
 *         before any node, whatever the entrance, so what it proves non-null
 *         is presumed at every edge and `decision` branch of the flow
 *         ({@link provenNonNullKeys}); an author does not re-guard downstream.
 *         **The two doors disagree on a BARE start guard, and the runtime
 *         publish gate is the stricter one.** `os validate` sees the flow's
 *         entrances, so where the bound set is provable a bare
 *         `budget != null` start condition proves `record.budget` (point 2)
 *         and an edge comparing `record.budget > 200000` passes. The runtime
 *         publish gate judges the written flow alone
 *         (`perWriteSnapshotEntrance`): the bound set is not provable there,
 *         no bare name is judged, the bare guard proves nothing, and the same
 *         edge is refused. The stricter side stands: with the bound set not
 *         provable, a bare name is not provably the field, and deriving the
 *         presumption from it would be unsound. Nobody has measured a sound
 *         way for that door to stand down on such a finding instead, so it
 *         does not. Spell the start guard `record.budget != null` and
 *         both doors accept the flow. Pinned in
 *         `validate-expressions.flow-null-guards.test.ts`.
 *      4. **Outcome `run-fails`, not `fail-closed`.** `evaluateCondition`
 *         throws on the fault (ADR-0032 §1c) and the record-change trigger
 *         isolates the write, so the run fails and the write lands.
 *
 *    Not reached: `previous` is bound to `null` on a create leg
 *    (`seedRunVariables`), so on a `record-after-write` flow
 *    `previous.x != null` itself faults there; the full guard is
 *    `previous != null && previous.x != null`. The gate still reports the
 *    unguarded `previous.x` (it faults on the update leg's null), and
 *    `previous != null` alone is not accepted as guarding `previous.x`. The
 *    message names that full guard for a `previous.` operand
 *    ({@link PREVIOUS_GUARD_CLAUSE}), on every surface: a validation rule
 *    and a hook condition bind `previous` to `null` on an insert too.
 *    Other declared predicate slots (a `screen` field's `visibleWhen`) are
 *    not judged: their fault does not take this outcome, and nobody has
 *    measured what it does take.
 *  - **An operand one hop through a reference** (`record.invoice.amount`), in a
 *    validation rule's `condition` or `when` (#43493). The engine hydrates the
 *    related row and holds a declared column it does not carry as `null`, so
 *    this binding is TOTAL over the target's fields too: measured on the
 *    engine, the operator faults on an empty `amount`, `has()` does not help
 *    and `record.invoice.amount != null` does. The target object's fields
 *    decide it, so {@link findUnguardedNullableHops} judges it, with the
 *    references of the object at hand. No other surface serves a hop into an
 *    operator: a field rule is refused for the read itself, and a formula
 *    `expression` is excluded below. A read of more than one hop is refused
 *    whole by the traversal checks and is not judged here.
 *  - **Field `expression`** (the slot `Field.formula({ expression: … })`
 *    writes; spelled `formula` here until #5026 renamed the read to the key
 *    `FieldSchema` actually declares). Excluded by product judgement, not by
 *    this criterion: a formula is `value`-role and natively nullable, and
 *    `guard ? value : null` is the blessed shape (#3306 rewrites it via
 *    `dyn(...)`). Making guarded arithmetic mandatory there would change what
 *    authors are *allowed to write*, which is a decision for the maintainer,
 *    not a wiring gap to close. Note this exclusion is about the NULL-GUARD
 *    verdict only — since #5026 the slot does carry the syntax /
 *    field-existence / bare-reference verdicts, which it never did before.
 */

import { analyzeRelationshipTraversals, parseCelToAst, printCelAst } from '@objectstack/formula';
import { injectedSystemColumnDefs, isInjectedColumnDefinition, referenceTargetOf } from '@objectstack/spec/data';
import { isStoredMetadataBodyObject } from '@objectstack/spec/kernel';
import type { CelAstNode } from '@objectstack/formula';

/**
 * The corrective sentence, lifted **verbatim** from `unevaluableRuleError` in
 * `packages/objectql/src/validation/rule-validator.ts` so the publish-time and
 * runtime messages read identically — an author who hits one and then the other
 * must not have to reconcile two phrasings of one rule (#4763).
 */
export const NULL_GUARD_HINT =
  `Guard it with '!= null'` +
  ` — 'has(x)' does NOT do that: a declared field holding null is still PRESENT, so has(x) is true.`;

/**
 * The clause {@link nullGuardMessage} adds after {@link NULL_GUARD_HINT} for a
 * `previous.<f>` operand, and only for one. An insert binds `previous` itself to
 * `null` (`previousBinding` in the rule validator, `seedRunVariables` on a
 * flow's create leg), so `previous.<f> != null` faults there too and the guard
 * that holds on both legs names `previous` first. Kept out of the shared hint,
 * which stays verbatim with the runtime's sentence.
 */
const PREVIOUS_GUARD_CLAUSE = (operand: string): string =>
  ` On an insert \`previous\` is itself null, so \`${operand} != null\` alone faults there too:` +
  ` guard it with \`previous != null && ${operand} != null\`.`;

/** Ordering + arithmetic operators — the ones with no `null` overload. */
const FAULTING_BINARY_OPS = new Set(['<', '<=', '>', '>=', '+', '-', '*', '/', '%']);

/** Roots that bind the object's declared record shape (total since #4649). */
const DEFAULT_RECORD_ROOTS = ['record', 'previous'] as const;

export interface NullGuardOptions {
  /** Field names of the object that may hold `null` at evaluation time. */
  nullableFields: ReadonlySet<string>;
  /** Roots bound to the object's record shape. Defaults to `record`/`previous`. */
  roots?: readonly string[];
  /**
   * Names that, read BARE, are the bound record's field of the same name — a
   * flow's flattened scope, where `seedRunVariables` spreads the trigger
   * record's fields to top level wherever no variable already holds the name.
   * The caller decides the set (the flow's declared variables and node ids
   * subtracted, since those win); empty by default, so every other surface
   * keeps judging `record.<f>` / `previous.<f>` alone. A bare `budget` and
   * `record.budget` read the same value there, so a guard on either spelling
   * guards both. A name a comprehension macro or `cel.bind` binds is that
   * binding, never the field, inside the part it is bound in.
   */
  bareFields?: ReadonlySet<string>;
  /**
   * Guard keys already proven non-null before this predicate runs — the
   * flow's start condition, which gates every run ({@link provenNonNullKeys}).
   */
  presumed?: ReadonlySet<string>;
}

/** How operands resolve: the record roots, and the bare names the scope flattens. */
interface Resolver {
  readonly roots: readonly string[];
  readonly bare: ReadonlySet<string>;
  /** [#43493] A one-hop read `record.<reference>.<field>` resolves too ({@link hopFieldOf}). Off unless asked for. */
  readonly hops?: boolean;
}

/** What an operand resolves to; `key` is what a guard is matched on. */
interface ResolvedField {
  operand: string;
  field: string;
  key: string;
  /** [#43493] The reference field the operand is read through; absent for the record's own field. */
  through?: string;
}

const NO_BARE: ReadonlySet<string> = new Set();

export interface NullGuardFinding {
  /** The operand as written, e.g. `record.end_date`. */
  operand: string;
  /** The declared field the operand resolves to, e.g. `end_date`. */
  field: string;
  /** The operator with no null overload, e.g. `<`. */
  operator: string;
  /**
   * True when the predicate "guards" this operand with `has()` and nothing
   * else — the exact trap #4763 exists to reject. Used only to sharpen the
   * message; the verdict is the same either way.
   */
  hasOnlyGuard: boolean;
  /**
   * [#44585] True when a null test of this operand is spelled on the optional
   * read (`!isBlank(record.?end_date)`), which guards nothing. Absent
   * otherwise. Like `hasOnlyGuard`, it only sharpens the message.
   */
  optionalTest?: true;
  /**
   * [#41981] True when {@link operator} is `-` and the predicate negates this
   * operand (`-record.x`), whether or not it also subtracts it. A caller that
   * leaves out a subtraction must still judge the negation.
   */
  negated?: boolean;
}

/**
 * [#46194] What {@link findUnguardedNullableOperands} hands
 * {@link nullGuardMessage}: a finding, and whether its operand was spelled as
 * the optional read `record.?<field>`, which a `!= null` test does not repair,
 * or as that read with a default. Each only picks the message, so both stay out
 * of the published finding type.
 */
type SpelledFinding = NullGuardFinding & {
  optionalRead?: true;
  /** [#46878] The operand as the author spelled it, with its default: `record.?a.orValue(0)`. */
  defaulted?: string;
};

type AnyNode = { op?: string; args?: unknown };

function isNode(v: unknown): v is AnyNode & CelAstNode {
  return !!v && typeof v === 'object' && typeof (v as AnyNode).op === 'string';
}

function isNullLiteral(node: unknown): boolean {
  return isNode(node) && node.op === 'value' && (node as AnyNode).args === null;
}

/**
 * `record.<field>` (or `previous.<field>`), written with `.` or with a literal
 * name in brackets → the field name; a bare name the resolver flattens → that
 * name; anything else — a computed name, an index, any other bare id — → null. A nested path `record.account.region` is a lookup traversal whose
 * nullability this object's field list cannot decide, so it resolves only for
 * a resolver that asks for hops ([#43493], {@link hopFieldOf}).
 *
 * `key` is what a guard is matched on: a bare flattened `budget` IS
 * `record.budget`, so both spellings share the key `record.budget`.
 */
function fieldOf(node: unknown, r: Resolver): ResolvedField | null {
  if (!isNode(node)) return null;
  const hop = r.hops ? hopFieldOf(node, r) : null;
  if (hop) return hop;
  if (node.op === 'id') {
    const name = (node as AnyNode).args;
    if (typeof name !== 'string' || !r.bare.has(name)) return null;
    return { operand: name, field: name, key: `record.${name}` };
  }
  const member = memberOf(node, true);
  if (!member || !isNode(member.receiver) || member.receiver.op !== 'id') return null;
  const root = (member.receiver as AnyNode).args;
  if (typeof root !== 'string' || !r.roots.includes(root)) return null;
  const operand = `${root}.${member.name}`;
  return { operand, field: member.name, key: operand };
}

/**
 * [#44585] The field a null test proves something about: {@link fieldOf},
 * without the optional read `record.?<field>` (or `record[?'<field>']`). Measured on the engine, with the
 * field holding null: `isBlank(record.?a)` is FALSE (the optional itself is not
 * blank), so `!isBlank(record.?a) && record.a > 1` reaches the operator with
 * null and faults; `record.?a != null` and `== null` fault themselves, on every
 * record. An operator's operand still resolves in both spellings, since
 * `record.?a > 1` faults as well.
 */
function guardedFieldOf(node: unknown, r: Resolver): ResolvedField | null {
  return isOptionalRead(node) ? null : fieldOf(node, r);
}

function isOptionalRead(node: unknown): boolean {
  return isNode(node) && (node.op === '.?' || node.op === '[?]');
}

/** [#46878] `<optional read>.orValue(<default>)` → the read and the default; anything else → null. */
function defaultedRead(node: unknown): { read: unknown; fallback: unknown } | null {
  if (!isNode(node) || node.op !== 'rcall' || !Array.isArray(node.args)) return null;
  const [name, read, list] = node.args as [unknown, unknown, unknown];
  return name === 'orValue' && Array.isArray(list) && list.length === 1 ? { read, fallback: list[0] } : null;
}

/** [#46878] The field a defaulted read resolves to, one hop out too where the resolver asks for hops. */
function defaultedFieldOf(node: unknown, r: Resolver): ResolvedField | null {
  const defaulted = defaultedRead(node);
  if (!defaulted || !isNode(defaulted.read)) return null;
  const hop = r.hops ? hopFieldOf(defaulted.read, r, true) : null;
  return hop ?? (isOptionalRead(defaulted.read) ? fieldOf(defaulted.read, r) : null);
}

/** The key of a proof that holds for the defaulted read of a field alone. */
const defaultedKey = (key: string): string => `${key}\u0000default`;

/**
 * What a null test of `node` proves, as guard keys. A plain read proves its
 * field. So does a defaulted read of `record`, which carries every declared
 * key. `previous` is itself null on an insert, where a default other than null
 * answers for the field: that test proves the defaulted read alone.
 */
function provenKeys(node: unknown, r: Resolver): Set<string> {
  const plain = guardedFieldOf(node, r);
  if (plain) return new Set([plain.key]);
  const f = defaultedFieldOf(node, r);
  if (!f) return new Set();
  const provesField = !f.key.startsWith('previous.') || isNullLiteral(defaultedRead(node)?.fallback);
  return new Set([provesField ? f.key : defaultedKey(f.key)]);
}

/**
 * [#43493] `record.<reference>.<field>`, written with `.` or `['…']`, → the
 * related field, or null. The optional spellings (`.?`, `[?]`) are left out:
 * they read an optional value, on which `!= null` itself has no overload, so
 * the guard this module names would not repair one (measured on the engine),
 * unless `optional` asks for them: a default follows, which yields the value.
 * `record` alone: the engine hydrates no hop on `previous`.
 */
function hopFieldOf(node: CelAstNode, r: Resolver, optional = false): ResolvedField | null {
  const outer = memberOf(node, optional);
  const inner = outer && memberOf(outer.receiver, optional);
  if (!outer || !inner || !isNode(inner.receiver) || inner.receiver.op !== 'id') return null;
  if ((inner.receiver as AnyNode).args !== 'record' || !r.roots.includes('record')) return null;
  const operand = `record.${inner.name}.${outer.name}`;
  return { operand, field: outer.name, key: operand, through: inner.name };
}

/** The receiver and the name of `a.b` or `a['b']`; of `a.?b` and `a[?'b']` too with `optional`. */
function memberOf(node: unknown, optional = false): { receiver: unknown; name: string } | null {
  if (!isNode(node) || !Array.isArray(node.args)) return null;
  const [receiver, member] = node.args as [unknown, unknown];
  const op = optional && (node.op === '.?' || node.op === '[?]') ? node.op.replace('?', '') : node.op;
  if (op === '.') return typeof member === 'string' ? { receiver, name: member } : null;
  if (op !== '[]' || !isNode(member) || member.op !== 'value') return null;
  const name = (member as AnyNode).args;
  return typeof name === 'string' ? { receiver, name } : null;
}

/** cel-js's comprehension macros: the receiver calls that bind their first argument in the rest. */
const COMPREHENSION_MACROS: ReadonlySet<string> = new Set(['all', 'exists', 'exists_one', 'map', 'filter']);

/**
 * A comprehension macro (`list.exists(x, …)`) or `cel.bind(x, init, …)`: the
 * name it binds, the parts evaluated OUTSIDE the binding, and the parts the
 * name is bound in. `undefined` for any other node.
 */
function bindingScope(node: AnyNode): { name: string; outside: unknown[]; inside: unknown[] } | undefined {
  if (node.op !== 'rcall' || !Array.isArray(node.args)) return undefined;
  const [name, receiver, list] = node.args as [unknown, unknown, unknown];
  if (typeof name !== 'string' || !Array.isArray(list)) return undefined;
  const first = list[0];
  const bound = isNode(first) && first.op === 'id' && typeof (first as AnyNode).args === 'string'
    ? ((first as AnyNode).args as string)
    : undefined;
  if (!bound) return undefined;
  if (COMPREHENSION_MACROS.has(name) && list.length >= 2) {
    return { name: bound, outside: [receiver], inside: list.slice(1) };
  }
  if (name === 'bind' && isNode(receiver) && receiver.op === 'id' && (receiver as AnyNode).args === 'cel' && list.length === 3) {
    return { name: bound, outside: [list[1]], inside: [list[2]] };
  }
  return undefined;
}

/** The resolver inside a binding of `name`: that name is the binding, not the record. */
function shadow(r: Resolver, name: string): Resolver {
  if (!r.bare.has(name) && !r.roots.includes(name)) return r;
  const bare = new Set(r.bare);
  bare.delete(name);
  return { ...r, roots: r.roots.filter((root) => root !== name), bare };
}

/** Children of a node, whatever its arg shape. */
function childNodes(node: AnyNode): unknown[] {
  const args = node.args;
  if (isNode(args)) return [args];
  if (!Array.isArray(args)) return [];
  const out: unknown[] = [];
  for (const a of args) {
    if (isNode(a)) out.push(a);
    else if (Array.isArray(a)) for (const b of a) if (isNode(b)) out.push(b);
  }
  return out;
}

function callName(node: AnyNode): string | null {
  if (node.op !== 'call') return null;
  const args = node.args;
  if (!Array.isArray(args) || typeof args[0] !== 'string') return null;
  return args[0];
}

function callArgs(node: AnyNode): unknown[] {
  const args = node.args;
  if (!Array.isArray(args) || !Array.isArray(args[1])) return [];
  return args[1] as unknown[];
}

function union(a: ReadonlySet<string>, b: ReadonlySet<string>): Set<string> {
  return new Set([...a, ...b]);
}

function intersect(a: ReadonlySet<string>, b: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const v of a) if (b.has(v)) out.add(v);
  return out;
}

/**
 * Operands proven non-null **when `node` evaluates true**.
 *
 * `has(x)` is conspicuously absent, and its absence is the rule: a present key
 * is not a non-null value. `isBlank(x)` is absent for the mirrored reason —
 * `isBlank` being *true* says nothing about non-nullness (it is true FOR null);
 * it appears in {@link falseGuards} instead.
 */
function truthGuards(node: unknown, roots: Resolver): Set<string> {
  if (!isNode(node)) return new Set();
  switch (node.op) {
    case '!=': {
      const [l, r] = (node.args as [unknown, unknown]) ?? [];
      if (isNullLiteral(r)) return provenKeys(l, roots);
      if (isNullLiteral(l)) return provenKeys(r, roots);
      return new Set();
    }
    case '&&': {
      const [l, r] = node.args as [unknown, unknown];
      return union(truthGuards(l, roots), truthGuards(r, roots));
    }
    case '||': {
      const [l, r] = node.args as [unknown, unknown];
      // Only what BOTH arms prove survives the disjunction.
      return intersect(truthGuards(l, roots), truthGuards(r, roots));
    }
    case '!_':
      return falseGuards(node.args, roots);
    case '?:': {
      const [, t, f] = node.args as [unknown, unknown, unknown];
      return intersect(truthGuards(t, roots), truthGuards(f, roots));
    }
    default:
      return new Set();
  }
}

/** Operands proven non-null **when `node` evaluates false** (the `!`/`||` side). */
function falseGuards(node: unknown, roots: Resolver): Set<string> {
  if (!isNode(node)) return new Set();
  switch (node.op) {
    case '==': {
      const [l, r] = (node.args as [unknown, unknown]) ?? [];
      if (isNullLiteral(r)) return provenKeys(l, roots);
      if (isNullLiteral(l)) return provenKeys(r, roots);
      return new Set();
    }
    case '||': {
      const [l, r] = node.args as [unknown, unknown];
      return union(falseGuards(l, roots), falseGuards(r, roots));
    }
    case '&&': {
      const [l, r] = node.args as [unknown, unknown];
      return intersect(falseGuards(l, roots), falseGuards(r, roots));
    }
    case '!_':
      return truthGuards(node.args, roots);
    case 'call': {
      // `!isBlank(record.x)` / `isBlank(record.x) ? … : <here>` — a false
      // `isBlank` DOES prove non-null (it is the stdlib's blank-or-null test).
      if (callName(node) !== 'isBlank') return new Set();
      return provenKeys(callArgs(node)[0], roots);
    }
    default:
      return new Set();
  }
}

/** Collect the guard key of every `has(record.<f>)` appearing anywhere in the tree. */
function collectHasOperands(node: unknown, roots: Resolver, out: Set<string>): void {
  if (!isNode(node)) return;
  if (callName(node) === 'has') {
    for (const a of callArgs(node)) {
      const f = fieldOf(a, roots);
      if (f) out.add(f.key);
    }
  }
  for (const child of childNodes(node)) collectHasOperands(child, roots, out);
}

/** [#44585] Collect the guard key of every null test spelled on the optional read, anywhere in the tree. */
function collectOptionalTests(node: unknown, roots: Resolver, out: Set<string>): void {
  if (!isNode(node)) return;
  const tested: unknown[] = [];
  if (node.op === '==' || node.op === '!=') {
    const [l, r] = (node.args as [unknown, unknown]) ?? [];
    if (isNullLiteral(r)) tested.push(l);
    if (isNullLiteral(l)) tested.push(r);
  } else if (callName(node) === 'isBlank') {
    tested.push(callArgs(node)[0]);
  }
  for (const t of tested) {
    const f = isOptionalRead(t) ? fieldOf(t, roots) : null;
    if (f) out.add(f.key);
  }
  for (const child of childNodes(node)) collectOptionalTests(child, roots, out);
}

/**
 * The guard keys `source` proves non-null whenever it evaluates TRUE — for a
 * predicate that gates everything after it, such as a flow's start condition
 * (the engine evaluates it before any node, on every run, so a run that
 * reaches an edge is a run on which it held). Empty for a source that does not
 * parse. Feed the result to {@link NullGuardOptions.presumed}.
 */
export function provenNonNullKeys(
  source: string,
  opts: Pick<NullGuardOptions, 'roots' | 'bareFields'>,
): Set<string> {
  if (typeof source !== 'string' || !source.trim()) return new Set();
  const ast = parseCelToAst(source);
  if (!ast) return new Set();
  return truthGuards(ast, { roots: opts.roots ?? DEFAULT_RECORD_ROOTS, bare: opts.bareFields ?? NO_BARE });
}

/**
 * Find every ordering/arithmetic operand that resolves to a nullable declared
 * field and is not dominated by a real null guard. Returns `[]` for anything
 * that does not parse — this pass never invents a second syntax verdict.
 *
 * "Does not parse" is deliberately **not** this module's own opinion (#4812).
 * The AST comes from `@objectstack/formula`'s `parseCelToAst`, the same front
 * end `celEngine.compile`/`evaluate` use, so the set of sources this gate can
 * reason about is exactly the set the platform accepts — rewrite (#3306) and
 * `DEFAULT_LIMITS` included. This module used to build its own bare
 * `new Environment({ unlistedVariablesAreDyn: true, enableOptionalTypes: true })`,
 * which carried **no limits**: it parsed, and then adjudicated, predicates that
 * `compile()` rejects outright at `Exceeded maxAstNodes (256)` / `maxDepth (32)`
 * / `maxListElements (64)`. Two parse entries, two answers to "what can be
 * parsed" — and this gate held the more permissive one.
 *
 * A source the canonical front end will not parse is therefore left entirely to
 * the gate that owns that verdict: `validateExpression` runs at the very same
 * call sites (`validate-expressions.ts` calls `check()` alongside
 * `checkNullGuards()`) and reports the syntax fault or the bounds fault as a
 * blocking error, with a message written for self-correction. Nothing is lost
 * by staying silent here — and once the author fixes the fault the null-guard
 * verdict comes back on the next run.
 */
export function findUnguardedNullableOperands(
  source: string,
  opts: NullGuardOptions,
): NullGuardFinding[] {
  if (typeof source !== 'string' || !source.trim()) return [];
  if (opts.nullableFields.size === 0) return [];
  const top: Resolver = { roots: opts.roots ?? DEFAULT_RECORD_ROOTS, bare: opts.bareFields ?? NO_BARE };
  return unguardedOperands(source, top, (f) => opts.nullableFields.has(f.field), opts.presumed)
    .map(({ finding }) => finding);
}

/** The walk behind {@link findUnguardedNullableOperands}, for whatever operands `top` resolves and `isNullable` names. */
function unguardedOperands(
  source: string,
  top: Resolver,
  isNullable: (f: ResolvedField) => boolean,
  presumed: ReadonlySet<string> | undefined,
): Array<{ finding: NullGuardFinding; through?: string }> {
  const ast = parseCelToAst(source);
  if (!ast) return [];

  const hasOperands = new Set<string>();
  collectHasOperands(ast, top, hasOperands);
  const optionalTests = new Set<string>();
  collectOptionalTests(ast, top, optionalTests);

  const findings: Array<{ finding: NullGuardFinding; through?: string }> = [];
  const seen = new Map<string, NullGuardFinding>();

  const report = (operandNode: unknown, operator: string, guards: ReadonlySet<string>, roots: Resolver, negated = false): void => {
    const withDefault = defaultedFieldOf(operandNode, roots);
    const f = withDefault ?? fieldOf(operandNode, roots);
    if (!f) return;
    if (!isNullable(f)) return;
    if (guards.has(f.key)) return;
    if (withDefault && guards.has(defaultedKey(f.key))) return;
    // NUL separates the composite key's two halves (it can appear in neither a
    // field path nor an operator). Written as the `\u0000` ESCAPE, never as a raw
    // byte: a raw NUL makes grep/ripgrep treat the whole file as binary and
    // silently return ZERO matches, so the file drops out of code search and out
    // of every grep-based lint - and git will not warn you, because it only
    // inspects the first 8000 bytes to decide binary-ness. Same convention as
    // `packages/rest/src/rest-server.ts`. `\u0000` rather than `\0`, which turns
    // into a legacy-octal-escape error the moment a digit follows it.
    // The optional and the defaulted spelling have a finding of their own: each has another message.
    const optionalRead = isOptionalRead(operandNode);
    const defaulted = withDefault ? printCelAst(operandNode as CelAstNode) ?? `${f.operand}, read with a default` : undefined;
    const key = `${f.operand}\u0000${operator}${optionalRead ? '\u0000.?' : defaulted ? '\u0000default' : ''}`;
    const reported = seen.get(key);
    if (reported) {
      if (negated) reported.negated = true;
      return;
    }
    const finding: SpelledFinding = {
      operand: f.operand,
      field: f.field,
      operator,
      hasOnlyGuard: hasOperands.has(f.key),
      ...(optionalTests.has(f.key) ? { optionalTest: true as const } : {}),
      ...(negated ? { negated } : {}),
      ...(optionalRead ? { optionalRead } : {}),
      ...(defaulted ? { defaulted } : {}),
    };
    seen.set(key, finding);
    findings.push({
      finding,
      ...(f.through !== undefined ? { through: f.through } : {}),
    });
  };

  const visit = (node: unknown, guards: ReadonlySet<string>, roots: Resolver): void => {
    if (!isNode(node)) return;
    const op = node.op as string;

    if (op === '&&') {
      const [l, r] = node.args as [unknown, unknown];
      visit(l, guards, roots);
      // Left-to-right: only the LEFT conjunct's proofs reach the right one.
      visit(r, union(guards, truthGuards(l, roots)), roots);
      return;
    }
    if (op === '||') {
      const [l, r] = node.args as [unknown, unknown];
      visit(l, guards, roots);
      // Reaching the right arm means the left one was FALSE.
      visit(r, union(guards, falseGuards(l, roots)), roots);
      return;
    }
    if (op === '?:') {
      const [c, t, f] = node.args as [unknown, unknown, unknown];
      visit(c, guards, roots);
      visit(t, union(guards, truthGuards(c, roots)), roots);
      visit(f, union(guards, falseGuards(c, roots)), roots);
      return;
    }
    if (op === 'call' && callName(node) === 'has') {
      // `has(x)` itself never faults — and it never counts as a guard either.
      return;
    }
    const binding = bindingScope(node);
    if (binding) {
      // The bound name is the macro's element / `cel.bind`'s value inside the
      // part it is bound in — never the record's field of the same name.
      for (const part of binding.outside) visit(part, guards, roots);
      const inner = shadow(roots, binding.name);
      for (const part of binding.inside) visit(part, guards, inner);
      return;
    }
    if (FAULTING_BINARY_OPS.has(op)) {
      const [l, r] = node.args as [unknown, unknown];
      report(l, op, guards, roots);
      report(r, op, guards, roots);
      visit(l, guards, roots);
      visit(r, guards, roots);
      return;
    }
    if (op === '-_') {
      report(node.args, '-', guards, roots, true);
      visit(node.args, guards, roots);
      return;
    }
    for (const child of childNodes(node)) visit(child, guards, roots);
  };

  visit(ast, new Set<string>(presumed ?? []), top);
  return findings;
}

/**
 * What the surface actually DOES once the predicate aborts (#4811).
 *
 * Both outcomes are bugs, but they are *opposite* bugs, and an author needs to
 * be told which one they have: "your write will be refused" and "your rule will
 * never fire" send you to different places. Never guess one — read the
 * surface's runtime and name what it really implements.
 */
export type NullGuardOutcome =
  /** `error` validation rules + hook conditions: the fault propagates, the write is refused (#4761). */
  | 'fail-closed'
  /**
   * A surface whose runtime logs and SKIPS the aborted predicate, so nothing is
   * enforced and the write proceeds: an ADVISORY (`severity: 'warning'` /
   * `'info'`) validation rule, whose unevaluable predicate is logged as "write
   * proceeded: the rule is advisory" and never gives its advisory (#24782,
   * adopted by #29926). Written for the field `requiredWhen` (#4811), which no
   * longer behaves this way: since ADR-0137 D2 a faulting `requiredWhen`
   * refuses the write and takes `'fail-closed'`.
   */
  | 'fail-open'
  /**
   * A record-triggered flow's start, edge or `decision` branch condition:
   * `evaluateCondition` throws on the fault (ADR-0032 §1c, never a quiet
   * `false`), so the RUN fails there, while the record-change trigger
   * isolates the write that fired it — the write lands, the flow's work does
   * not happen.
   */
  | 'run-fails';

/**
 * [#44585] Added where the author's own null test is spelled on the optional
 * read, so the prescription does not read as a test they already wrote.
 */
const optionalTestClause = (operand: string): string => {
  const [root, field] = operand.includes('.') ? operand.split('.') : ['record', operand];
  return (
    ` A null test spelled \`${root}.?${field}\` does not guard it: the optional read is not null or blank ` +
    `when the field is empty. Test \`${root}.${field}\`.`
  );
};

const OUTCOME_CLAUSE: Record<NullGuardOutcome, string> = {
  'run-fails':
    'so the flow run fails at this condition: the write that fired it still lands, and the work ' +
    'the flow exists to do is not done',
  'fail-closed':
    'so the rule enforces nothing and the write is rejected fail-closed (a predicate that cannot ' +
    'evaluate refuses the write rather than being skipped)',
  'fail-open':
    'so the rule is SKIPPED fail-open: it is advisory, so the write proceeds, the rule is never applied ' +
    '(its advisory never fires), and the only trace is a log line saying it could not be evaluated',
};

/**
 * The publish-time message for one finding. Names the rule, the operand and the
 * `!= null` fix (the three things the author needs), then closes with the
 * verbatim runtime sentence so the two gates speak with one voice. An operand
 * spelled as an optional read takes {@link optionalReadMessage} instead, and one
 * with a default {@link defaultedReadMessage}.
 *
 * @param subject  How the site names itself, e.g. `validation rule 'end_after_start'`.
 * @param objectName  The object whose field list decided nullability.
 * @param finding  The unguarded operand to report.
 * @param outcome  What this surface's runtime does with the abort. Defaults to
 *   `fail-closed` — what both #4763 surfaces do.
 */
export function nullGuardMessage(
  subject: string,
  objectName: string | undefined,
  finding: NullGuardFinding,
  outcome: NullGuardOutcome = 'fail-closed',
): string {
  const owner = objectName ? `'${objectName}'` : 'this object';
  const { optionalRead, defaulted } = finding as SpelledFinding;
  if (optionalRead) return optionalReadMessage(subject, owner, finding, outcome);
  if (defaulted) return defaultedReadMessage(subject, owner, finding, defaulted, outcome);
  // A bare operand is a flattened field; its `has()` was spelled on the record.
  const hasOperand = finding.operand.includes('.') ? finding.operand : `record.${finding.operand}`;
  const hasNote = finding.hasOnlyGuard
    ? ` \`has(${hasOperand})\` does not guard it.`
    : '';
  return (
    `${subject} applies \`${finding.operator}\` to \`${finding.operand}\`, which ${owner} declares ` +
    `as nullable (no \`required: true\`, no \`defaultValue\`).${hasNote} At runtime the operand is ` +
    `null, CEL has no \`${finding.operator}\` overload for null, and the whole predicate aborts — ` +
    `${OUTCOME_CLAUSE[outcome]}. ` +
    `The predicate compares a value that is null. ${NULL_GUARD_HINT}` +
    (finding.optionalTest ? optionalTestClause(finding.operand) : '') +
    (finding.operand.startsWith('previous.') ? PREVIOUS_GUARD_CLAUSE(finding.operand) : '')
  );
}

/**
 * The two ways out of an operator on an optional or a defaulted read, which
 * differ on an empty field: the guard answers false, `coalesce()` judges the
 * default. `has(previous.<field>)` is false where `previous` is null, so both
 * hold on an insert too. One hop out the null test stands alone:
 * `has(record.<reference>.…)` guards nothing there and `coalesce()` needs none.
 */
function emptyFieldRepairs(operand: string): string {
  const hop = operand.split('.').length > 2;
  const guard = hop ? `${operand} != null` : `has(${operand}) && ${operand} != null`;
  const coalesced = `coalesce(${operand}, <default>)`;
  const withDefault = operand.startsWith('previous.') ? `(has(${operand}) ? ${coalesced} : <default>)` : coalesced;
  return (
    `Write the plain read \`${operand}\` behind its guard: \`${guard} && (…)\`, with the condition in the ` +
    `parentheses; it is false while the field is empty. Or, to judge an empty field as a default, write ` +
    `\`${withDefault}\` in place of the read: \`coalesce\` takes its default for a null.`
  );
}

/**
 * [#46194] {@link nullGuardMessage} for an operand spelled `record.?<field>`.
 * An operator has no overload for the optional value itself, so the
 * `!= null` hint would lead to a predicate that still aborts. It names
 * `.orValue()` as no way out ([#46878]): this gate refuses that spelling too.
 */
function optionalReadMessage(subject: string, owner: string, finding: NullGuardFinding, outcome: NullGuardOutcome): string {
  const { operand, operator } = finding;
  const written = operand.replace('.', '.?');
  return (
    `${subject} applies \`${operator}\` to \`${written}\`, an optional read of a field ${owner} declares ` +
    `as nullable (no \`required: true\`, no \`defaultValue\`). At runtime the operand is an optional, not the ` +
    `field's value, CEL has no \`${operator}\` overload for one, and the whole predicate aborts — ` +
    `${OUTCOME_CLAUSE[outcome]}. ` +
    `${emptyFieldRepairs(operand)} \`${written}.orValue(<default>)\` does not repair it: that default stands in ` +
    `only where the key is missing, so a stored null still reaches \`${operator}\`.` +
    (finding.optionalTest ? optionalTestClause(operand) : '')
  );
}

/** [#46878] {@link nullGuardMessage} for an operand spelled `record.?<field>.orValue(<default>)`. */
function defaultedReadMessage(
  subject: string, owner: string, finding: NullGuardFinding, written: string, outcome: NullGuardOutcome,
): string {
  const { operand, operator } = finding;
  return (
    `${subject} applies \`${operator}\` to \`${written}\`, a read with a default of a field ${owner} declares ` +
    `as nullable (no \`required: true\`, no \`defaultValue\`). The default of \`orValue\` stands in only where the ` +
    `key is missing. A declared field holding null is still present, so the null reaches \`${operator}\`, CEL has no ` +
    `\`${operator}\` overload for null, and the whole predicate aborts — ${OUTCOME_CLAUSE[outcome]}. ` +
    emptyFieldRepairs(operand) +
    (finding.optionalTest ? optionalTestClause(operand) : '')
  );
}

/**
 * [#41833] A validation rule that reads THROUGH a nullable reference
 * (`record.parent.name`) without a guard the engine honours.
 *
 * The operator null guard above judges a value the predicate compares; a hop
 * faults earlier and wider. ObjectQL resolves every one-hop read a rule makes
 * BEFORE it evaluates the predicate (`resolveTraversalScope` in
 * `rule-validator.ts`), and on a write where the reference is empty there is
 * no related record to read, so the write is refused ("no single related
 * record") whichever operator reads the hop: measured on the engine with an
 * optional lookup empty, `record.parent.name > 'a'`, `== 'x'`, `!= 'x'` and
 * `has(record.parent.name)` all refused, and so did a read through an injected
 * reference a system write leaves empty (`owner_id`, `created_by`) or that the
 * rules read before the driver fills it (`organization_id`).
 *
 * No guard inside the same predicate helps: the hop is resolved before any
 * `&&` / `||` short-circuits, and `record.parent != null && record.parent.name
 * ...` reads `parent` both as a value and through the relationship, which the
 * engine refuses on every write (the shared validator's traversal-conflict
 * finding, so such a reference is left to it here). The guard the engine
 * honours is a `conditional` rule whose `when` proves the reference set on
 * the branch that reads through it: `then` under `when: record.parent !=
 * null`, `otherwise` under `when: record.parent == null`, measured to accept
 * the empty write and judge the set one. {@link enclosingGuardKeys} reads those
 * proofs down the chain of enclosing `conditional`s.
 *
 * Judged only where a hop is served — a validation rule's `condition` and
 * `when`, top level and nested. A field rule (`requiredWhen` and its
 * siblings) is refused for reading through a reference at all, and a formula
 * `expression` reads null through an empty reference rather than refusing.
 */
export interface NullableHopFinding {
  /** The reference field read through, e.g. `parent`. */
  field: string;
  /** The related fields read through it, sorted, e.g. `['name']`. */
  columns: string[];
  /** The reference is a column the platform injects, which the author cannot make required. */
  injected: boolean;
  /** [#44585] An enclosing `when` tests the reference on the optional read, which guards nothing. Absent otherwise. */
  optionalTest?: true;
}

/**
 * [#43493] An ordering or arithmetic operator on a nullable field of the
 * referenced record (`record.amount > record.invoice.amount`), which no
 * `!= null` test guards. The operator null guard one hop out, measured on the
 * engine: with `invoice` set and its `amount` empty the predicate faults ("no
 * such overload") and the write is refused, `has(record.invoice.amount)`
 * guards nothing, and `record.invoice.amount != null && ...` (or
 * `!isBlank(...)`, or an enclosing `conditional` whose `when` makes that test)
 * accepts the write. That test does nothing for an empty `invoice`, which the
 * hop finding above covers; a rule can earn both.
 */
export interface NullableHopOperandFinding {
  operand: NullGuardFinding;
  /** The reference the operand is read through, e.g. `invoice`. */
  through: string;
  /** The object that declares the field, e.g. `crm_invoice`. */
  target: string;
  /** Nothing proves the reference set, so its own guard is owed too. */
  referenceUnguarded: boolean;
}

/** A single-valued reference a validation rule can read one hop through. */
export interface HopReference {
  /** A write can hold it empty when the rule runs. */
  nullable: boolean;
  /** The platform injects the column, so the author cannot make it required. */
  injected: boolean;
  /**
   * [#43493] The object it targets and that object's fields a stored row can
   * hold `null` in. Absent when the objects at hand do not carry the target:
   * its fields are not known, so no operand read through it is judged.
   */
  target?: { object: string; nullableFields: ReadonlySet<string> };
}

/** An enclosing `conditional` rule's `when` source, and the branch the judged predicate sits in. */
export interface EnclosingWhen {
  whenSource: string | undefined;
  branch: 'then' | 'otherwise';
}

/**
 * [#43493] The injected columns the platform writes on every stored row
 * (`PLATFORM_STAMPED_COLUMNS` in `validate-expressions.ts` has the
 * measurement). A related row is a stored row, so neither is `null` on one. A
 * runtime door serves both as `required: false` fields and the build does not
 * carry them, so leaving them out keeps the two doors at one verdict.
 */
const STAMPED_ON_A_RELATED_ROW: ReadonlySet<string> = new Set(['created_at', 'updated_at']);

/**
 * object name → its single-valued references a validation rule can read one
 * hop through, each with whether a write can hold it empty (the `nullable`
 * index the rule site judges, the injected columns included), whether the
 * platform injects it, and ([#43493]) its target's nullable fields. A list-valued
 * reference and a hop into the stored-metadata-body family are refused by
 * their own checks, so neither is here. Read lazily, per object, the first
 * time one of its rules is judged: an object no rule is judged on is never
 * read here, so a carrier the spec cannot read is refused by the pass that
 * owns that verdict.
 */
export function nullableReferenceReader(
  objects: ReadonlyArray<Record<string, unknown>>,
  fieldsOf: (obj: Record<string, unknown>) => Array<[string, Record<string, unknown>]>,
  nullable: ReadonlyMap<string, ReadonlySet<string>>,
  listValued: ReadonlyMap<string, readonly string[]>,
): (objectName: string) => ReadonlyMap<string, HopReference> {
  const nullableOnRelatedRow = (target: string): ReadonlySet<string> | undefined => {
    const obj = objects.find((o) => o.name === target);
    const names = nullable.get(target);
    if (!obj || !names) return undefined;
    const own = new Map(fieldsOf(obj));
    const injectedDefs = injectedSystemColumnDefs(obj);
    return new Set([...names].filter((fname) => {
      const def = own.get(fname);
      const injected = injectedDefs[fname];
      const stamped = STAMPED_ON_A_RELATED_ROW.has(fname) && injected !== undefined
        && (def === undefined || isInjectedColumnDefinition(def, injected));
      return fname !== 'id' && !stamped;
    }));
  };
  const idx = new Map<string, Map<string, HopReference>>();
  return (objectName) => {
    let refs = idx.get(objectName);
    if (refs) return refs;
    refs = new Map();
    idx.set(objectName, refs);
    const obj = objects.find((o) => o.name === objectName);
    const names = nullable.get(objectName);
    if (!obj || !names) return refs;
    const own = new Map(fieldsOf(obj));
    const injectedDefs = injectedSystemColumnDefs(obj);
    for (const fname of new Set([...own.keys(), ...names])) {
      const def = own.get(fname) ?? injectedDefs[fname];
      const target = def ? referenceTargetOf(def)?.trim() : undefined;
      if (!def || !target || isStoredMetadataBodyObject(target) || listValued.get(objectName)?.includes(fname)) continue;
      const injected = injectedDefs[fname];
      const nullableFields = nullableOnRelatedRow(target);
      refs.set(fname, {
        nullable: names.has(fname),
        injected: injected !== undefined && isInjectedColumnDefinition(def, injected),
        ...(nullableFields ? { target: { object: target, nullableFields } } : {}),
      });
    }
    return refs;
  };
}

/**
 * The guard keys (`record.<field>`, and [#43493]
 * `record.<reference>.<field>`) the enclosing `conditional`s prove
 * non-null on the branch the judged predicate sits in: a `then` runs when its
 * `when` is TRUE, an `otherwise` when it is FALSE, and the proofs of every
 * level down the chain hold together.
 *
 * A test spelled on the optional read proves nothing ({@link guardedFieldOf}):
 * under `when: !isBlank(record.?a)` the branch runs with `a` empty, so an
 * operator on `record.a` faults and a hop through it finds no related record.
 */
export function enclosingGuardKeys(enclosing: readonly EnclosingWhen[]): Set<string> {
  const keys = new Set<string>();
  const r: Resolver = { roots: DEFAULT_RECORD_ROOTS, bare: NO_BARE, hops: true };
  for (const { whenSource, branch } of enclosing) {
    const ast = whenSource?.trim() ? parseCelToAst(whenSource) : null;
    if (!ast) continue;
    for (const key of branch === 'then' ? truthGuards(ast, r) : falseGuards(ast, r)) keys.add(key);
  }
  return keys;
}

/** [#44585] The guard keys the enclosing `when`s test on the optional read, for the message alone: none is a proof. */
export function enclosingOptionalTests(enclosing: readonly EnclosingWhen[]): Set<string> {
  const keys = new Set<string>();
  for (const { whenSource } of enclosing) {
    const ast = whenSource?.trim() ? parseCelToAst(whenSource) : null;
    if (ast) collectOptionalTests(ast, { roots: DEFAULT_RECORD_ROOTS, bare: NO_BARE }, keys);
  }
  return keys;
}

/**
 * Every nullable reference in `nullableReferences` the source reads through one
 * hop on the `record` root, unless `presumed` (the enclosing `when`s' proofs)
 * holds `record.<field>`; then ([#43493]) every operator the source applies to
 * a nullable field of a target, unless a test in the same branch or `presumed`
 * holds `record.<reference>.<field>`. The map carries required references too,
 * for the second question alone. A reference also read as a value, or read more than one hop
 * deep, is left to the traversal checks that refuse it on every write.
 * Returns `[]` for a source that does not parse.
 */
export function findUnguardedNullableHops(
  source: string,
  opts: {
    nullableReferences: ReadonlyMap<string, HopReference>;
    presumed?: ReadonlySet<string>;
    /** [#44585] What the enclosing `when`s test on the optional read ({@link enclosingOptionalTests}). */
    optionalTests?: ReadonlySet<string>;
  },
): Array<NullableHopFinding | NullableHopOperandFinding> {
  if (typeof source !== 'string' || !source.trim() || opts.nullableReferences.size === 0) return [];
  const analysis = analyzeRelationshipTraversals(source, 'record');
  if (!analysis) return [];
  const refusedWhole = (field: string) => analysis.bareFields.has(field) || analysis.multiHopFields.has(field);
  const referenceUnguarded = (field: string) =>
    !!opts.nullableReferences.get(field)?.nullable && !opts.presumed?.has(`record.${field}`);
  const findings: Array<NullableHopFinding | NullableHopOperandFinding> = [];
  for (const [field, columns] of analysis.traversals) {
    if (refusedWhole(field) || !referenceUnguarded(field)) continue;
    findings.push({
      field,
      columns: [...columns].sort(),
      injected: opts.nullableReferences.get(field)!.injected,
      ...(opts.optionalTests?.has(`record.${field}`) ? { optionalTest: true as const } : {}),
    });
  }
  const targetOf = (f: { through?: string }) =>
    f.through === undefined || refusedWhole(f.through) ? undefined : opts.nullableReferences.get(f.through)?.target;
  const operands = unguardedOperands(
    source,
    { roots: ['record'], bare: NO_BARE, hops: true },
    (f) => !!targetOf(f)?.nullableFields.has(f.field),
    opts.presumed,
  );
  for (const { finding, through } of operands) {
    findings.push({
      operand: finding,
      through: through!,
      target: targetOf({ through })!.object,
      referenceUnguarded: referenceUnguarded(through!),
    });
  }
  return findings;
}

/**
 * The finding's message: the reference, why it can be empty, what the engine
 * does then, why an in-predicate test is no guard, and the two repairs in the
 * engine's own guard spelling (`referenceGuardRepair`). An injected reference
 * cannot be made required, so only the `conditional` repair is offered for
 * one. `outcome`: an advisory rule (`'fail-open'`) is skipped on that write
 * rather than refusing it, so which repair keeps today's behaviour flips with it.
 * `required` is judged at the field on each write, so it also refuses writes the
 * rule never sees; the message says so wherever it offers that repair.
 *
 * [#43493] An operator on a nullable related field takes the own-field
 * sentence ({@link nullGuardMessage}), naming the target object, and says when
 * the reference needs its own guard besides.
 */
export function nullableHopMessage(
  subject: string,
  objectName: string | undefined,
  finding: NullableHopFinding | NullableHopOperandFinding,
  outcome: Extract<NullGuardOutcome, 'fail-closed' | 'fail-open'>,
): string {
  if ('operand' in finding) {
    const { operand, through, target, referenceUnguarded } = finding;
    return (
      nullGuardMessage(subject, target, operand, outcome) +
      ((operand as SpelledFinding).defaulted ? '' : ` Write \`${operand.operand} != null && ...\`.`) +
      (referenceUnguarded
        ? ` That covers an empty \`${operand.field}\` alone. For an empty \`${through}\`, also make the rule the ` +
          `\`then\` of a \`conditional\` rule whose \`when\` is \`record.${through} != null\`.`
        : '')
    );
  }
  const { field } = finding;
  const owner = objectName ? `'${objectName}'` : 'this object';
  const columns = finding.columns.map((c) => `'${c}'`).join(', ');
  const why = finding.injected
    ? `\`${field}\` is a reference the platform injects on ${owner}, and a write can leave it empty when the rule runs`
    : `${owner} declares \`${field}\` as an optional reference (no \`required: true\`, no \`defaultValue\`)`;
  const consequence = outcome === 'fail-open'
    ? 'the rule is skipped on that write: it is advisory, so the write proceeds and its advisory never fires'
    : 'the write is refused before the rule is evaluated ("no single related record")';
  const keeps = outcome === 'fail-open'
    ? `The \`conditional\` keeps today's behaviour, where that write proceeds${finding.injected ? '' : '; `required: true` starts refusing it'}.`
    : `${finding.injected ? '' : `\`required: true\` keeps today's refusal of an empty \`${field}\`; `}` +
      `${finding.injected ? 'The' : 'the'} \`conditional\` starts accepting that write, with the rule skipped.`;
  const reach = finding.injected
    ? ''
    : ` \`required: true\` is judged at the field, not by this rule, so it also refuses an insert that leaves ` +
      `\`${field}\` empty, or an update that clears it, where this rule does not run (another event, a branch its ` +
      `\`when\` does not pick, an inactive rule).`;
  return (
    `${subject} reads ${columns} through \`record.${field}\`, and ${why}. On a write where \`${field}\` is ` +
    `empty there is no related record to read, so ${consequence} — whichever operator reads it, \`==\` included. ` +
    `A test inside the same predicate is no guard: the hop is resolved before the predicate is evaluated, and ` +
    `\`record.${field} != null && ...\` reads \`${field}\` both as a value and through the relationship, which is ` +
    `refused on every write. To skip the rule while \`${field}\` is empty, make it the \`then\` of a \`conditional\` ` +
    `rule whose \`when\` is \`record.${field} != null\`.` +
    (finding.optionalTest ? optionalTestClause(`record.${field}`) : '') +
    (finding.injected ? '' : ` To refuse an empty \`${field}\`, make \`${field}\` required (\`required: true\`).`) +
    ` ${keeps}${reach}`
  );
}
