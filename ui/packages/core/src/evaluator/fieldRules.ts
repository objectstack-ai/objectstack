/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Client-side evaluation of field-level conditional rules
 * (`visibleWhen` / `readonlyWhen` / `requiredWhen`).
 *
 * These predicates are authored as CEL — the *same* dialect the server
 * enforces in `@objectstack/objectql`'s rule-validator (`requiredWhen`) and
 * `stripReadonlyWhenFields` (`readonlyWhen`). To guarantee the client UX and
 * the server enforcement reach the *identical* verdict for a given record we
 * delegate to the canonical engine, `@objectstack/formula`'s
 * `ExpressionEngine`, rather than re-implementing a parallel evaluator. See
 * ADR-0036 (field-level conditional rules) and the framework's
 * `packages/formula` "No private expression DSL" note.
 *
 * A predicate is `string | { dialect, source }`. A bare string is treated as
 * CEL (mirrors the server's `toExpression`). Evaluation is *fail-open* for
 * visibility/required (a broken predicate must not hide a field or wrongly
 * block submit) and *fail-open* for readonly (a broken predicate leaves the
 * field editable).
 *
 * Fail-open agrees with the server for MOST faults — but not for all, and the
 * exception is the half worth knowing. Since objectstack#4889 a `readonlyWhen`
 * predicate that faults because it names a scope ROOT the write never bound —
 * `parent.status == 'paid'` with no master-detail header in hand — is
 * fail-CLOSED on the server: `isReadonlyWhenLocked` warns and then returns
 * TRUE, i.e. LOCKED (a declared lock is not waived merely because it could not
 * be evaluated), and `stripReadonlyWhenFields` — plus
 * `stripReadonlyWhenFieldsMulti` on the bulk path — DELETES that key from the
 * UPDATE payload. This file keeps the same fault fail-OPEN. For that one class
 * the two ends therefore point in OPPOSITE directions, deliberately: the
 * framework's ADR-0124 D1 — server enforces, client is courtesy — makes the
 * server the authority, so the courtesy layer does not get to guess "locked"
 * and grey out a field the server might have accepted.
 *
 * The caller-visible consequence, spelled out because the symptom is silent:
 * the form renders the field EDITABLE, the user edits it, the save reports
 * SUCCESS, and the new value never lands — the server dropped the key and kept
 * the persisted one. Debug that toward the SERVER-side lock (its `… treating
 * the field as LOCKED` warning, and the write response's `droppedFields`), not
 * toward the client predicate, which did exactly what it was asked to. The
 * other two halves carry no such carve-out: `requiredWhen` binds the same
 * `parent` scope but deliberately kept fail-open semantics (objectstack#4977),
 * so an unevaluable requirement is skipped on BOTH ends, and field-level
 * `visibleWhen` is not a server concept at all.
 *
 * Fail-open is **loud**, not silent (objectstack#5149): a predicate that
 * cannot be evaluated — parse error, unbound identifier, engine fault — logs
 * one `console.warn` per predicate text with the source and the failure
 * reason, then still returns the caller's fallback. Without the warning a
 * broken predicate is indistinguishable from an absent one, so
 * conditional-visibility bugs survive inspection indefinitely. This is the
 * client half of the server's "log and allow" convention for the faults where
 * the two ends DO agree (`readonlyWhen for 'x' failed to evaluate — change
 * allowed through` — the GENERIC-fault message; the unbound-root fault above
 * logs `treating the field as LOCKED` instead). The *default* stays
 * fail-open on purpose — flipping it is a shipped-behavior change tracked
 * separately in objectstack#5149 (appeal 1, undecided).
 *
 * A predicate the author DECLARED and left BLANK is loud too, since
 * objectui#8069 — and it did not used to be. It is a third state, not a
 * spelling of either neighbour: the key is present (so it is not "no rule")
 * and nothing evaluates (so no engine fault is raised), and it used to return
 * the caller's permissive fallback before any warning could fire. `''` and
 * `'   '` are authorable — `ExpressionWireSchema` is a bare `z.string()`, and
 * `resolveFieldRuleState`'s own guard is `!= null` — so the one state an author
 * reaches by *starting* a rule and not finishing it was the one state that said
 * nothing at all. Both spellings now report `[blank]` through the same single
 * site as every other fault; the VERDICT is unchanged for every input.
 */
import {
  evalFieldPredicate,
  resolveFieldLockState,
  type FieldPredicateDiagnostic,
  type FieldRulePredicate,
} from '@objectstack/formula';

import { isMissingForRequired } from '../validation/required-presence.js';

/**
 * The field-rule predicate evaluator — {@link evalFieldPredicate}, the
 * predicate type and its diagnostic options — lives in `@objectstack/formula`
 * (`field-predicate.ts`, which carries its fallback-policy census and the
 * one-time-warning dedupe), moved there with the field-lock verdict (ruling
 * 「5395 A」 on objectstack-ai/cloud#5395) so a server that links no UI package
 * judges a lock predicate with the same evaluator. Re-exported here unchanged,
 * so every console import of these names from `@object-ui/core` stands.
 */
export { evalFieldPredicate };
export type { FieldPredicateDiagnostic, FieldRulePredicate };

/**
 * Which params an action asks for and requires, given what was entered: the
 * judge of a param's `visibleWhen` / `requiredWhen` for both param dialogs, and
 * the one the server runs before the action (objectstack#47671).
 */
export { judgeActionParamConditions } from '@objectstack/formula';
export type { ActionParamConditionVerdict } from '@objectstack/formula';

/**
 * The verdict {@link resolveFieldRuleState} applies when a rule's predicate
 * CANNOT BE EVALUATED — parse error, unbound identifier, engine fault, or a
 * predicate the author left blank.
 *
 * ⚠️ These answer **"what should the form do when this rule is BROKEN?"** —
 * *not* "what should the form do when the author declared NO rule?" That
 * second question is answered separately, by the `…_ABSENT` set below. The two
 * sets hold pairwise EQUAL values today, and that equality is a copy, not an
 * implication: each `rules.<key> != null` ternary answers the absent case with
 * its own literal and hands `evalFieldPredicate` the same literal as the fault
 * fallback beside it, so every permissive value is written twice and the "it
 * broke" answer was chosen by aligning it with the "it is absent" answer next
 * to it. Nothing was *inherited* from a shared default — `evalFieldPredicate`'s
 * `fallback` parameter is required and has none (objectui#8069 measured both
 * halves).
 *
 * All three directions are the PERMISSIVE one, so a single mistyped column in
 * one authored predicate yields a form that shows more, locks less and demands
 * less — three faults from one typo, composing rather than cancelling.
 * ADR-0137 answered that without moving any of the three: they stay the RENDER
 * direction (D3 — a faulting `visibleWhen` shows the field), and the composite
 * is closed at SUBMIT instead (D2), from the `faults` report
 * {@link resolveFieldRuleState} returns beside the verdicts.
 *
 * **What the history records** (read on full, unshallowed history — a shallow
 * clone answers this with one commit and no warning): the direction *was*
 * reasoned about, once, when the helper landed (objectui#1578). This module's
 * head and ADR-0036 both record the same rationale — the fallbacks are "chosen
 * so a fault is *safe*: `true` for visibility (don't hide content on error),
 * `false` for required/readonly (don't block submit or lock a field on
 * error)". What no commit records is the COMPOSITION: every recorded argument
 * is per-key, and the case where all three faults arrive from one typo was
 * never put. objectstack#5149 then removed the SILENCE and left the direction
 * explicitly undecided ("appeal 1").
 *
 * ⛔ These values are shipped behaviour, declared by ADR-0137 D3. Changing one
 * is not a refactor — and `6a449fc49` leans on the `visibleWhen` half staying
 * fail-open (a broken predicate must never silently null a stored column).
 */
const VISIBLE_WHEN_FAULTED = true;
// The `readonly` pair — `READONLY_WHEN_FAULTED = false` and the hand lock's
// fail-CLOSED `UI_READONLY_WHEN_FAULTED = true` — lives beside the lock fold in
// `@objectstack/formula` (`resolveFieldLockState`, `field-hand-lock.ts`), which
// this function calls for its `readonly` verdict.
const REQUIRED_WHEN_FAULTED = false;

/**
 * The verdict {@link resolveFieldRuleState} applies when the author declared NO
 * rule for that key at all — the `: <literal>` arm of each `!= null` ternary.
 *
 * Spelled apart from the `…_FAULTED` set above because they answer a different
 * question, not because they differ: changing one of THESE changes what an
 * unconditional field does, which is a louder and quite separate decision.
 */
const VISIBLE_WHEN_ABSENT = true;
const REQUIRED_WHEN_ABSENT = false;

/**
 * Which of {@link resolveFieldRuleState}'s rules could NOT be evaluated, and
 * why — keyed by rule, valued by the reason the one-time warning prints after
 * `Reason:` (`"[kind] message"`). A key is present only for a rule that ran and
 * faulted (objectui#8069).
 *
 * This is the report a SUBMIT path reads — ADR-0137 D2, "at submit time, a
 * field-rule predicate that cannot be evaluated refuses the write and names the
 * field and the rule" — so that the refusal is decided by the very evaluation
 * that drew the verdict, never by a second one with its own record assembly.
 * Which rules a submit path refuses on is that path's ruling, not this
 * function's: under objectui#8069's ruling (Q1 = B, one judge per rule) the
 * client refuses `visibleWhen` only, because no server evaluates it, and leaves
 * `readonlyWhen` / `requiredWhen` to the server's own D2 refusal. The other two
 * keys are reported all the same, so the report does not encode that ruling.
 *
 * A BLANK predicate IS in it, as the `[blank]` reason. ADR-0137 makes a
 * declared-but-blank field rule a third state, not a spelling of "no rule":
 * "A blank predicate takes this path too, wherever one is already stored — D1
 * keeps new ones from being authored, and D2 is what a stored one meets" (D2),
 * and its Alternatives refuse "blank means no rule" for this triad by name. So
 * a stored blank `visibleWhen` is refused at submit like any other fault. The
 * trap that would otherwise make — an authorable value that no submit can ever
 * pass — is closed at AUTHORING: the triad's form wire refuses a blank at parse
 * (`FieldRulePredicateWireSchema` in `@object-ui/types`' `form.zod.ts`, D1).
 * The render verdict of a blank rule is unchanged (D3: the permissive one).
 * A blank GATE is a different thing: `hasDeclaredPredicate` still folds it to
 * "no gate" and only diagnoses it (D4) — it never reaches this function.
 *
 * Deliberately NOT in it: a rule the verdict did not need. `readonlyWhen` under
 * a static `readonly: true`, and `requiredWhen` under `serverOwnedValue` or a
 * static `required: true`, are short-circuited and never run, so they cannot
 * fault.
 */
export interface FieldRuleFaults {
  visibleWhen?: string;
  readonlyWhen?: string;
  /** The hand lock's predicate (`@objectstack/spec` `Field.uiReadonlyWhen`); fails CLOSED (no server judges it). */
  uiReadonlyWhen?: string;
  requiredWhen?: string;
}

/**
 * Resolve the effective `{ visible, readonly, required }` state for a field
 * given its conditional rules and the live record. Each `*When` rule, when
 * present, *overrides* the static flag. A static `true` is never weakened by a
 * `false` predicate result for required/readonly — but `visibleWhen` is
 * authoritative when present (so a field can be conditionally shown/hidden).
 *
 * ## `statics.serverOwnedValue` — the one thing that outranks BOTH
 *
 * A CREATE form leaves a producer-owned control empty on purpose and omits the
 * key, so the server resolves the declared runtime default (#4069). Required-
 * ness is then not the client's question at all, and this is the single place
 * that answers it: `required` resolves to `false` whatever `statics.required`
 * says and whatever `requiredWhen` evaluates to.
 *
 * Both spellings had to land HERE, not in a gate a layer up. Since
 * objectui#4201 the submit-time check and the required marker read one live
 * verdict — this function's — so a suppression applied anywhere else would
 * show a field without an asterisk and still refuse the submit, which is the
 * exact two-layer disagreement #4201 removed. #4085 is the conditional half:
 * `requiredWhen` resolving TRUE on a create form re-required a control the
 * renderer deliberately left empty, with nothing the user could type to
 * unblock it. See `isServerOwnedValue` in `../validation/server-owned-value.js`
 * for who computes the fact and why the mode is the caller's to state.
 *
 * ## `requiredWhen` is a TRANSITION GATE on an update, as the engine judges it
 *
 * `@objectstack/spec` `Field.requiredWhen`: "the write is refused only when the
 * merged record violates the requirement AND the pre-write record complied"
 * (ADR-0113 non-regression). objectql's `evaluateValidationRules` implements
 * exactly that, and it is the contract this client side is bound to. So on an
 * UPDATE — `previous` given, and `statics.name` saying which of its columns is
 * this field's stored value — a stored row that ALREADY violates the rule (the
 * predicate holds over it and its value is missing) is at rest: no write that
 * leaves the field empty is refused by this rule, so `required` is `false` and
 * `requiredWhenAtRest` is `true`. See {@link requiredWhenRestsOnStoredRecord}.
 *
 * A row that complied is judged as before, so the write that moves it INTO the
 * gate and the write that clears a stored value are both still required. An
 * INSERT has no `previous` and complies vacuously, as on the server. A caller
 * that passes no `statics.name` keeps the plain verdict.
 *
 * @param fieldContext  Optional locator for failure warnings — e.g.
 *                      `"field 'amount'"`. The warning then reads
 *                      `visibleWhen of field 'amount' …`; without it, the rule
 *                      kind alone is reported.
 * @returns The three verdicts, plus `faults` — see {@link FieldRuleFaults} for
 *          what a submit path reads from it and what it leaves out — and
 *          `requiredWhenAtRest`, true when the stored row already violates
 *          `requiredWhen` (see above), for a caller that judges another write
 *          against the same stored row.
 */
export function resolveFieldRuleState(
  rules: {
    visibleWhen?: FieldRulePredicate;
    readonlyWhen?: FieldRulePredicate;
    /**
     * The HAND lock's predicate (`@objectstack/spec` `Field.uiReadonlyWhen`,
     * ruling record 7180466652): folded into the same `readonly` verdict, since
     * every caller of this function is a console surface a person edits
     * through. Fails CLOSED on a fault (`UI_READONLY_WHEN_FAULTED`, `@objectstack/formula`): no
     * server judges it, so a fault never opens the field.
     */
    uiReadonlyWhen?: FieldRulePredicate;
    requiredWhen?: FieldRulePredicate;
  },
  record: Record<string, unknown>,
  statics: {
    required?: boolean;
    readonly?: boolean;
    /** The static hand lock (`Field.uiReadonly`): read-only on every console surface. */
    uiReadonly?: boolean;
    serverOwnedValue?: boolean;
    name?: string;
  },
  previous?: Record<string, unknown>,
  scope?: Record<string, unknown>,
  fieldContext?: string,
): {
  visible: boolean;
  readonly: boolean;
  required: boolean;
  faults: FieldRuleFaults;
  requiredWhenAtRest: boolean;
} {
  const faults: FieldRuleFaults = {};
  // `onFault` fires beside the built-in warning, not instead of it (`warn`
  // stays on), so recording the report costs no diagnostic and no second
  // engine call.
  const diag = (rule: keyof FieldRuleFaults): FieldPredicateDiagnostic => ({
    context: fieldContext ? `${rule} of ${fieldContext}` : rule,
    onFault: (reason) => {
      faults[rule] = reason;
    },
  });

  const visible =
    rules.visibleWhen != null
      ? evalFieldPredicate(
          rules.visibleWhen,
          record,
          VISIBLE_WHEN_FAULTED,
          previous,
          scope,
          diag('visibleWhen'),
        )
      : VISIBLE_WHEN_ABSENT;

  // The server lock (`readonly` / `readonlyWhen`) and the hand lock
  // (`uiReadonly` / `uiReadonlyWhen`) answer one question here — "may a person
  // edit this field now" — so they fold into one verdict, the lock half shared
  // with `fieldReadOnlyByHand` (`@objectstack/formula` `resolveFieldLockState`):
  // short-circuited in that order, its faults merged into this report.
  const lock = resolveFieldLockState(
    { readonlyWhen: rules.readonlyWhen, uiReadonlyWhen: rules.uiReadonlyWhen },
    record,
    { readonly: statics.readonly, uiReadonly: statics.uiReadonly },
    previous,
    scope,
    fieldContext,
  );
  Object.assign(faults, lock.faults);
  const readonly = lock.readonly;

  // Short-circuited, not evaluated-and-discarded: the verdict cannot depend on
  // the predicate, so running it would only spend an engine call per field per
  // render. A broken `requiredWhen` still warns wherever it decides something
  // — the same object's EDIT form, and any create form where the field is not
  // server-owned.
  const requiredByRule =
    statics.serverOwnedValue !== true &&
    statics.required !== true &&
    rules.requiredWhen != null &&
    evalFieldPredicate(
      rules.requiredWhen,
      record,
      REQUIRED_WHEN_FAULTED,
      previous,
      scope,
      diag('requiredWhen'),
    );
  // Asked only when the rule would require the field: the stored row's verdict
  // can only relax a TRUE one (the transition-gate section above).
  const requiredWhenAtRest =
    requiredByRule &&
    statics.name !== undefined &&
    requiredWhenRestsOnStoredRecord(rules.requiredWhen, statics.name, previous, scope);
  const required =
    statics.serverOwnedValue === true
      ? false
      : statics.required === true ||
        (rules.requiredWhen != null ? requiredByRule && !requiredWhenAtRest : REQUIRED_WHEN_ABSENT);

  return { visible, readonly, required, faults, requiredWhenAtRest };
}

/**
 * Does the STORED row already violate this field's `requiredWhen` — the
 * predicate holds over it and the field's stored value is missing?
 *
 * The pre-state half of the engine's transition gate (objectql
 * `evaluateValidationRules`, ADR-0113 non-regression): a write is refused only
 * when the merged record violates the rule and the stored row complied, so a
 * row this answers `true` for rests under the rule whatever the write leaves
 * in the field. Judged over the stored row alone, bound as both `record` and
 * `previous`, as the engine binds it.
 *
 * `false` without a stored row (an insert complies vacuously) and `false` when
 * the predicate cannot be evaluated over it: the engine then treats the stored
 * row as COMPLIANT, so enforcement stays on unless a violation is proven. The
 * fault is not reported here; the live evaluation of the same rule reports it.
 *
 * "Missing" is {@link isMissingForRequired}, the same answer the client's
 * required check gives, so a value this calls present is never one that check
 * would refuse.
 */
export function requiredWhenRestsOnStoredRecord(
  pred: FieldRulePredicate | undefined | null,
  name: string,
  stored: Record<string, unknown> | undefined,
  scope?: Record<string, unknown>,
): boolean {
  if (pred == null || stored == null) return false;
  if (!isMissingForRequired(stored[name])) return false;
  return evalFieldPredicate(pred, stored, false, stored, scope, { warn: false });
}
