// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The field-rule predicate evaluator: one authored field-level CEL predicate
 * (`visibleWhen` / `readonlyWhen` / `uiReadonlyWhen` / `requiredWhen`) judged
 * over a record, with the caller's fallback on a fault and one loud warning
 * per broken predicate text.
 *
 * Moved from `@object-ui/core` (`evaluator/fieldRules.ts`,
 * `evaluator/declaredPredicate.ts`, `evaluator/unevaluablePredicate.ts`),
 * which re-exports every name here, so the field-lock verdict
 * (`field-hand-lock.ts`) runs through the same evaluator on the console and on
 * a server that links this package but no UI package (the in-app assistant's
 * record writes, ruling 「5395 A」 on objectstack-ai/cloud#5395). One
 * evaluator, so a predicate means the same thing on both. The warning text
 * keeps its `[object-ui]` prefix: console pins read it.
 */
import type { Expression } from '@objectstack/spec';

import { ExpressionEngine } from './registry';
import { subjectCapabilitiesOf, subjectPermissionsOf } from './subject-permissions';

// This package compiles against `lib: ES2020` alone — no DOM and no node types
// — and `console` is a host global in every runtime it ships to (browser,
// node, workers). Module-scoped, so it never collides with a program that does
// carry either declaration.
declare const console: { warn(message?: unknown, ...optionalParams: unknown[]): void };

/**
 * Is the predicate TEXT blank — in EITHER spelling? (objectui#3960)
 *
 * `'   '` and `{ dialect: 'cel', source: '   ' }` are the same author mistake
 * written two ways, and `@object-ui/core` `toPredicateInput` folds neither: it wraps a
 * whitespace-only string into `'${   }'`, and it only folds an envelope whose
 * `source` is exactly `''`. So blankness cannot be derived from the normalizer's
 * answer and has to be stated once, here, for both spellings — trimming one and
 * not the other is the asymmetry objectui#3960 measured (`disabled` greyed out,
 * `ActionRunner` refused to execute, for a predicate that says nothing).
 *
 * This is not a fourth dialect of "empty": it is the SAME rule core's evaluation
 * entries already apply on the value side — `evaluateCondition` on both of its
 * routes (which ask THIS function: the CEL route since objectui#8069, the
 * legacy path since objectui#11262), `evalRowPredicate` (`listConditional.ts`,
 * whose blank reaches `evalFieldPredicate`, which asks it too) — brought to the
 * one place that answers "is there a condition at all?", so the two halves
 * cannot disagree about the same blank.
 *
 * Exported since objectui#8069 for its second consumer, `evalFieldPredicate`
 * (`evaluator/fieldRules.ts`), which is the entry this docblock's list did NOT
 * name because it did not apply the rule: it trimmed the STRING spelling only,
 * so `{ dialect: 'cel', source: '   ' }` went to the engine and came back as a
 * parse fault while `'   '` returned the caller's fallback in silence. Reusing
 * this definition rather than writing a fourth `trim()` is the whole point of
 * the paragraph above.
 */
export function isBlankPredicateText(value: unknown): boolean {
  if (typeof value === 'string') return value.trim() === '';
  if (value !== null && typeof value === 'object') {
    const source = (value as { source?: unknown }).source;
    if (typeof source === 'string') return source.trim() === '';
  }
  return false;
}

/**
 * Is this value a gate the author DECLARED but the client cannot EVALUATE?
 * (objectui#11358)
 *
 * A predicate gate (`visible` / `hidden` / `enabled` / `disabled` /
 * `condition`) is in one of three states, and this is the one place the third
 * is told apart from the other two:
 *
 *   - **absent** — `null` / `undefined` / `''` / blank predicate text. Nothing
 *     was declared; `@object-ui/core` `hasDeclaredPredicate` answers "not declared" (and
 *     reports a blank one, objectui#8069).
 *   - **evaluable** — a boolean, a predicate string, or an envelope whose
 *     `source` is a non-blank string.
 *   - **declared but not evaluable** — anything else that is present: an
 *     envelope with no string `source` (the `ast`-only `{ dialect: 'cel', ast }`
 *     an authoring door can admit), a number (`0`, `42`), an object with no
 *     `source` (`{}`), an array. This function answers `true` for exactly
 *     these.
 *
 * Triage's ruling on objectui#11358 makes the third state "declared and
 * faulting": it is a gate, so it is never "no gate", and it cannot be
 * evaluated, so it takes the path every other faulting predicate takes —
 * reported, and answered with the fail direction its key already has. Before
 * that ruling the normalizer folded it to `undefined`, the same answer as
 * "absent", so every reader showed / enabled / ran it in silence: ADR-0137 D4's
 * "a gate predicate that is blank or faulting is diagnosed, never a silent
 * `true`", broken by a fold.
 *
 * Read by the normalizer (`@object-ui/core` `toPredicateInput`, which now keeps the state
 * instead of folding it), the evaluation step
 * (`ExpressionEvaluator.evaluateCondition`, which reports it and answers it as a
 * fault), the canonical predicate helper (`evalFieldPredicate`, which tags its
 * reason) and the dev-mode schema validator (which still refuses it). Exported
 * from this package's entry only because `@object-ui/core` reads it from here;
 * `@object-ui/core` still keeps it off ITS entry — it is the internal
 * definition those four share, not a console API.
 *
 * ⚠️ No client-side reading of what an `ast` MEANT: the client evaluates
 * `source` text only, so an `ast` with no `source` is not evaluable here,
 * whatever it says.
 */
export function isUnevaluablePredicate(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'boolean' || typeof value === 'string') return false;
  if (typeof value === 'object') {
    return typeof (value as { source?: unknown }).source !== 'string';
  }
  // A number (`0` included — it is present, not absent), a function, a symbol
  // or a bigint: nothing a predicate is spelled as.
  return true;
}

/**
 * The `reason` reported for a gate that is declared but cannot be evaluated,
 * tagged like an engine reason (`[parse]`, `[type]`, `[blank]`) because it
 * travels the same two channels — `evalFieldPredicate`'s one-time warning and
 * its `onFault` passback — and a caller that routes on the tag must tell it
 * apart from a predicate that faulted with text in it: the fix is to give the
 * gate a `source` (or delete it), never to debug CEL syntax.
 */
export const UNEVALUABLE_PREDICATE_REASON =
  '[unevaluable] the gate is declared but has no `source` to evaluate (an ' +
  '`ast`-only envelope, a number, an object or an array) — it fails in the ' +
  'direction its key fails on any fault';

/** A field-rule predicate as authored in metadata. */
export type FieldRulePredicate = string | { dialect?: string; source: string };

/** Normalize a predicate into the `Expression` shape the engine expects. */
function toExpression(pred: FieldRulePredicate): Expression {
  if (typeof pred === 'string') return { dialect: 'cel', source: pred };
  return { dialect: (pred.dialect ?? 'cel') as Expression['dialect'], source: pred.source };
}

/** Diagnostic options for {@link evalFieldPredicate} evaluation failures. */
export interface FieldPredicateDiagnostic {
  /**
   * Human-readable locator included in the one-time failure warning — e.g.
   * `"visibleWhen of field 'amount'"`. Pass whatever the call site knows; the
   * predicate source text and failure reason are always included.
   */
  context?: string;
  /**
   * Set `false` when the caller deliberately probes for faults (evaluating
   * twice with both fallbacks) and surfaces its own diagnostic — prevents two
   * warnings for one broken predicate. Defaults to `true`.
   */
  warn?: boolean;
  /**
   * Called with the engine's failure reason (`"[kind] message"`, the exact text
   * the built-in warning prints after `Reason:`) when the predicate cannot be
   * evaluated. This is the passback for callers that set `warn: false` and
   * report the fault themselves — without it, silencing the built-in warning
   * also discards the only description of *why* the predicate failed, which is
   * how the fail-closed row-predicate path ended up the least debuggable one
   * (objectui#3792).
   *
   * Independent of `warn` and of the one-time-warning dedupe: it fires on every
   * fault, so a caller doing its own warn-once bookkeeping keeps control of it.
   * The returned verdict is unaffected. Must not throw — it is invoked outside
   * the engine guard, so an exception here propagates to the caller rather than
   * being reported as an engine fault.
   */
  onFault?: (reason: string) => void;
}

const warnedPredicates = new Set<string>();

/**
 * The `reason` reported for a predicate the author DECLARED and left blank.
 *
 * Tagged like an engine reason (`[parse]`, `[type]`, `[throw]`) because it
 * travels the same two channels — the built-in warning and the `onFault`
 * passback — and a caller that routes on the tag must be able to tell this
 * apart from a predicate that faulted with text in it: the fix for a blank one
 * is to finish it or delete the key, never to debug its syntax.
 */
const BLANK_PREDICATE_REASON = '[blank] the predicate is declared but empty — nothing to evaluate';

/**
 * One-time warning for a predicate that could not be evaluated. Deduped per
 * predicate TEXT (dialect + source): a broken predicate is re-evaluated on
 * every render/keystroke, and the point is one loud line, not a scrolling
 * wall. The dedupe key is JSON-encoded — never a control-character separator
 * (objectstack#5450 made a sibling of this file binary to grep that way).
 *
 * ⚠️ One class joins the LOCATOR to that key: a BLANK predicate. The text is
 * what identifies the authoring site for every other fault — it carries the
 * typo — but every blank predicate in an app shares the key `""`, so text
 * alone would let the first blank rule silence every other author's. Non-blank
 * keys are unchanged (objectui#8069).
 */
function warnPredicateFailure(
  expr: Expression,
  fallback: boolean,
  reason: string,
  context?: string,
): void {
  // `Expression['source']` is optional in the spec; an absent source is blank
  // by the same rule as a whitespace-only one, and lands in the same key shape.
  const key = expr.source?.trim()
    ? JSON.stringify([expr.dialect, expr.source])
    : JSON.stringify([expr.dialect, expr.source, context ?? '']);
  if (warnedPredicates.has(key)) return;
  warnedPredicates.add(key);
  console.warn(
    '[object-ui] A conditional predicate failed to evaluate' +
      (context ? ` (${context})` : '') +
      ` and was treated as its safe default (${String(fallback)}): ` +
      JSON.stringify(expr.source) +
      `. Reason: ${reason}. ` +
      "Values are bound under 'record.' (e.g. record.status) — check the field names and CEL syntax.",
  );
}

/**
 * Evaluate a field-rule CEL predicate against a record.
 *
 * ## `fallback` is a per-CALL-SITE policy, not a default this helper owns
 *
 * The parameter is required and carries no default value, so every call site
 * states a direction of its own — and the directions in this repo do not
 * agree. Five distinct fault policies share this one helper today, which is
 * readable nowhere but here (objectui#8069):
 *
 * 1. **Fixed permissive, paired with an equal "no rule" literal.**
 *    `@object-ui/core` `resolveFieldRuleState` (`true` / `false` / `false`) and
 *    `resolveVisibleOptions` (`evaluator/optionRules.ts`, `true`). A fault
 *    produces the permissive verdict, indistinguishable from the verdict for
 *    "the author wrote no rule" — see the `…_FAULTED` / `…_ABSENT` note below.
 * 2. **Fixed permissive, unguarded — ONE literal answers absent *and*
 *    faulted.** Every visibility call site outside core: the form renderer
 *    (`components/renderers/form/form.tsx`), console's `FormPage`, app-shell's
 *    `ScreenView`, `plugin-form`'s `WizardForm`. All of them pass `true`, and
 *    none has a separate absent branch at all.
 * 3. **Caller-parameterised.** `evalRowPredicate`'s single-eval fast route
 *    (`evaluator/listConditional.ts`) forwards `opts.fallback`, so the
 *    direction is the mounting surface's to state.
 * 4. **Divergence probe → fault FLAG.** `evalCel`
 *    (`evaluator/listConditional.ts`) calls this helper once per direction with
 *    `warn: false` + `onFault`: a verdict that tracks the fallback in BOTH runs
 *    is a fault, and the caller emits its own labelled warning and returns its
 *    own fallback.
 * 5. **Divergence probe → THROW.** `ExpressionEvaluator.evaluateCelCondition`
 *    under `throwOnError` runs the same two-call trick and converts the
 *    disagreement into `throw new Error('CEL predicate failed to evaluate: …')`.
 *
 * ⚠️ The last two policies exist **because** `fallback` is free to specify: they
 * detect a fault by disagreeing with themselves. Fixing a direction *inside*
 * this helper would remove the mechanism they are built on, which is why
 * ADR-0137 D5 keeps `fallback` free and declares the direction at the
 * field-rule and gate layer instead.
 *
 * @param pred      The `visibleWhen` / `readonlyWhen` / `requiredWhen` predicate.
 * @param record    The live form values (overlays prior persisted record).
 * @param fallback  Value to return when the predicate is ABSENT (`null` /
 *                  `undefined`), and — separately — the value returned when a
 *                  present predicate cannot be evaluated. ⚠️ Those are two
 *                  questions this one parameter answers with one value; a
 *                  caller that wants different answers must branch before the
 *                  call, as `@object-ui/core` `resolveFieldRuleState` does. The historic
 *                  advice is to pick the *safe* default (`false` for
 *                  readonly/required — don't lock/block on error; `true` for
 *                  visibility — don't hide on error). ADR-0137 kept those
 *                  directions for RENDER (D3) and put the answer to a broken
 *                  field rule at SUBMIT (D2) — see `@object-ui/core` `FieldRuleFaults`.
 * @param previous  The prior persisted record, if any (for `previous.*` refs).
 * @param scope     Extra top-level scope variables bound alongside `record` —
 *                  e.g. `{ parent }` so an inline line-item cell can reference
 *                  its header (`parent.status == 'paid'`) as well as its own
 *                  row (`record.quantity`). Bound via the engine's `extra`.
 * @param diagnostic  Failure-warning options: a `context` locator for the
 *                  one-time warning, and `warn: false` for callers that probe
 *                  for faults and report them themselves. The returned value
 *                  is unaffected either way.
 * @param timezone  The IANA zone whose calendar day `today()`, `daysFromNow()`
 *                  and `daysAgo()` name (ADR-0053). Absent, empty or unknown is
 *                  the UTC day. Beside `scope`, never in it, so a variable
 *                  named `timezone` stays an ordinary variable.
 */
export function evalFieldPredicate(
  pred: FieldRulePredicate | undefined | null,
  record: Record<string, unknown>,
  fallback: boolean,
  previous?: Record<string, unknown>,
  scope?: Record<string, unknown>,
  diagnostic?: FieldPredicateDiagnostic,
  timezone?: string,
): boolean {
  if (pred == null) return fallback;
  const expr = toExpression(pred);
  // The fault sources — a blank predicate, a not-ok verdict, and a throw that
  // slipped past the engine's "never throws" contract — converge on one reason
  // string and one reporting site below, so the built-in warning and the
  // `onFault` passback can never describe the failure differently.
  let reason: string | undefined;
  let value = fallback;
  if (isBlankPredicateText(pred)) {
    // Declared-and-blank, in EITHER spelling. Answered here rather than by the
    // engine for two reasons: the bare-string spelling never reached the engine
    // at all (this line used to `return fallback` before any warning could
    // fire — objectui#8069), and the envelope spelling reached it and came back
    // with `AST-only evaluation not yet supported; persist \`source\`` for
    // `{ source: '' }`, a reason that sends the author looking for a
    // serialization bug. `isBlankPredicateText` is the repo's one definition of
    // this question (objectui#3960) — a fourth local `trim()` here is exactly
    // the drift it was consolidated to stop.
    reason = BLANK_PREDICATE_REASON;
  } else if (isUnevaluablePredicate(pred)) {
    // Declared, and nothing here can be evaluated: an envelope with no string
    // `source` (an `ast`-only one), a number, `{}`, an array (objectui#11358).
    // Answered here, beside the blank, for the blank's reasons: there is no
    // `source` to hand the engine, and the engine's answer for one —
    // `AST-only evaluation not yet supported; persist \`source\`` — was what
    // a `0` reported too, which sends its author looking for a serializer.
    // One reason, one tag, the same two channels.
    reason = UNEVALUABLE_PREDICATE_REASON;
  } else {
    try {
      // objectui#4421 — the acting subject's effective object permissions, the
      // one input `current_user.can(object, verb)` is answered from. They ride
      // on the subject the scope already carries (`subjectPermissions.ts`),
      // never under a scope key, because every key of `scope` is a CEL root
      // and the engine keeps this map out of the variable namespace. A subject
      // with none passes none, and `can` then refuses loudly: that fault goes
      // through the caller's `fallback` like any other.
      const permissions = subjectPermissionsOf(scope?.current_user);
      // objectui#13006 — the subject's held system capabilities, the one input
      // `current_user.hasCapability(name)` is answered from, carried the same
      // way and for the same reason; absent stays absent, so the call refuses.
      const systemPermissions = subjectCapabilitiesOf(scope?.current_user);
      const res = ExpressionEngine.evaluate<boolean>(expr, {
        record,
        previous,
        ...(scope ? { extra: scope } : {}),
        ...(permissions !== undefined ? { permissions } : {}),
        ...(systemPermissions !== undefined ? { systemPermissions } : {}),
        ...(timezone ? { timezone } : {}),
      });
      // Parse error, type error, unbound identifier, engine fault … — every
      // not-ok verdict resolves to the fallback, but never silently (objectstack-ai/objectstack#5149).
      if (!res.ok) reason = `[${res.error.kind}] ${res.error.message}`;
      else value = res.value === true;
    } catch (err) {
      reason = `[throw] ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  if (reason !== undefined) {
    if (diagnostic?.warn !== false) {
      warnPredicateFailure(expr, fallback, reason, diagnostic?.context);
    }
    // Outside the try on purpose: a throwing callback is a caller bug and must
    // surface as one, not be swallowed and re-reported as an engine fault.
    diagnostic?.onFault?.(reason);
    return fallback;
  }
  return value;
}
