// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * "May a person edit this field by hand, now?" — the ONE answer every console
 * surface a person edits through reads (ruling record 7180466652, the
 * two-tier field-lock model of `@objectstack/spec` `Field`).
 *
 * Two locks, two tiers each:
 *
 * |             | server lock — no client writes | hand lock — no person edits at the console |
 * |:------------|:-------------------------------|:-------------------------------------------|
 * | always      | `readonly`                     | `uiReadonly`                               |
 * | conditional | `readonlyWhen`                 | `uiReadonlyWhen`                           |
 *
 * Both tiers lock a hand surface, so this verdict folds all four. Only the
 * server lock is read on the write path (objectql); the hand lock is read here
 * and nowhere on the server, so API, import, action and flow writes keep a
 * hand-locked field and the object's validations judge them.
 *
 * The hand surfaces (each reads this module, never `def.readonly` alone): the
 * create and edit dialogs and the payload they submit, the record page's
 * inline edit, the highlight-strip chip, grid inline edit and its multi-row
 * save, kanban drag between columns grouped by the field, calendar drag and
 * quick-create, the Gantt's drag, resize, progress handle, dependency link and in-place edit
 * (`@object-ui/plugin-gantt` `ganttHandLock.ts`), the timesheet cell, and the
 * command palette's create-as prefill. The in-app assistant acting for a
 * person is a hand surface too; its writes run in the AI service, which links
 * this package but does not read this verdict yet: today it applies only the
 * always-on `uiReadonly` lock, with its own check (objectstack-ai/cloud#5396),
 * and the full verdict waits for the cloud pin to read it
 * (objectstack-ai/cloud#5395; see "Why it lives in this package" below).
 * NOT hand surfaces, and so still on the raw `readonly` read: the import
 * wizard's target mapping (an import keeps the write) and the Studio/designer
 * authoring reads (they describe the declaration, not a person's edit).
 *
 * Two levels (the object level of the same ruling): an object's own
 * `uiReadonlyWhen` is the hand-lock DEFAULT for every field of its records, and
 * a field that declares a hand lock of its own — `uiReadonly: true` or a
 * `uiReadonlyWhen` — is judged by that declaration instead
 * ({@link effectiveUiReadonlyWhen}). `uiReadonly: false` is NOT one: it reads as
 * absent and the field follows the object lock (the only opt-out spelling is
 * `uiReadonlyWhen: P\`false\``). So every verdict
 * here takes the object definition beside the field, as a REQUIRED context
 * key: a surface that forgot it would silently open a locked record, so the
 * compiler asks each caller for it (`null` where a surface has no object).
 * A surface that hands a field's lock on to another evaluator (a form field's
 * `uiReadonlyWhen`, a predicate whose operands it fetches) reads the folded
 * predicate from {@link effectiveUiReadonlyWhen} / {@link fieldLockPredicates},
 * never the object key itself.
 *
 * The predicate halves run through {@link resolveFieldLockState} — the lock
 * half of the form's shared verdict (`@object-ui/core` `resolveFieldRuleState`
 * calls it) — and so through {@link evalFieldPredicate}, the one evaluator of
 * field-level CEL, so a predicate here means what it means on the form. A
 * `readonlyWhen` that cannot be evaluated leaves the field editable (the server
 * drops the write); a `uiReadonlyWhen` that cannot be evaluated LOCKS it, since
 * no server judges the hand lock — including a row that does not carry the
 * predicate's operands, so a surface whose row is a projection reads them first
 * (the grid's row load, `@object-ui/plugin-grid`).
 *
 * ## Why it lives in this package
 *
 * Moved here from `@object-ui/core` (`evaluator/handLock.ts`, which re-exports
 * every name, so no console call site changed) by ruling 「5395 A」 on
 * objectstack-ai/cloud#5395: the in-app assistant acting for a person is a hand
 * surface too, and its writes run in a server that links this package and no UI
 * package. One verdict for every hand surface, console and assistant alike —
 * never a second copy of the fold. Nothing here may import a UI or React
 * package.
 */
import { evalFieldPredicate, type FieldPredicateDiagnostic, type FieldRulePredicate } from './field-predicate';

/**
 * The verdict {@link resolveFieldLockState} applies when a lock predicate
 * CANNOT BE EVALUATED — parse error, unbound identifier, engine fault, or a
 * predicate the author left blank. The two lock keys fail in OPPOSITE
 * directions, and that is shipped behaviour (ADR-0137 D3 for `readonlyWhen`).
 *
 * `readonlyWhen` fails OPEN at render: ADR-0137 D2 lets a lock fail open on the
 * client only because a judge stands behind it — the server drops a
 * `readonlyWhen` write the client let through.
 *
 * The hand lock's predicate (`Field.uiReadonlyWhen`, objectstack#36806) fails
 * CLOSED. No server evaluates `uiReadonlyWhen` — it is a hand-surface-only
 * lock — so a fault that opened the field would be a silent edit nobody judges.
 * Closed costs a person the edit (the warning names the fault, and actions,
 * imports and the API still write the field); open would cost the lock. The
 * same verdict covers a row that does not carry the predicate's operands
 * (`No such key`): locked until the row is read in full.
 */
const READONLY_WHEN_FAULTED = false;
const UI_READONLY_WHEN_FAULTED = true;

/**
 * The verdict when the author declared NO lock predicate at all. Spelled apart
 * from the `…_FAULTED` pair above because it answers a different question:
 * changing it changes what an unconditional field does.
 */
const LOCK_WHEN_ABSENT = false;

/**
 * Which lock predicates could NOT be evaluated, and why — keyed by rule, valued
 * by the reason the one-time warning prints after `Reason:` (`"[kind]
 * message"`). A key is present only for a rule that ran and faulted; a rule the
 * verdict did not need (under a static lock, or after an earlier predicate
 * already locked) never runs and so cannot fault. The lock half of
 * `@object-ui/core` `FieldRuleFaults`.
 */
export interface FieldLockFaults {
  readonlyWhen?: string;
  /** The hand lock's predicate; fails CLOSED (no server judges it). */
  uiReadonlyWhen?: string;
}

/**
 * The LOCK half of the form's shared field-rule verdict: "may a person edit
 * this field now", folding the server lock (`readonly` / `readonlyWhen`) and
 * the hand lock (`uiReadonly` / `uiReadonlyWhen`) into one answer, since every
 * caller is a surface a person edits through. Short-circuited in that order: a
 * predicate the verdict no longer needs never runs.
 *
 * `@object-ui/core` `resolveFieldRuleState` calls this for its `readonly`
 * verdict and merges `faults` into its own report, so the form and
 * {@link fieldReadOnlyByHand} cannot fold the two tiers differently.
 *
 * @param rules         The conditional lock predicates, already folded to the
 *                      field's EFFECTIVE `uiReadonlyWhen` by the caller
 *                      ({@link effectiveUiReadonlyWhen}) where an object lock
 *                      applies.
 * @param record        The values the predicates are judged over, bound as `record`.
 * @param statics       The static locks (`readonly: true`, `uiReadonly: true`).
 * @param previous      The stored row an edit starts from, bound as `previous`.
 * @param scope         Extra top-level scope roots (`current_user`, `parent`, …).
 * @param fieldContext  Locator for the one-time fault warning, e.g.
 *                      `"field 'amount'"`; the warning reads
 *                      `readonlyWhen of field 'amount' …`.
 */
export function resolveFieldLockState(
  rules: { readonlyWhen?: FieldRulePredicate; uiReadonlyWhen?: FieldRulePredicate },
  record: Record<string, unknown>,
  statics: { readonly?: boolean; uiReadonly?: boolean },
  previous?: Record<string, unknown>,
  scope?: Record<string, unknown>,
  fieldContext?: string,
): { readonly: boolean; faults: FieldLockFaults } {
  const faults: FieldLockFaults = {};
  // `onFault` fires beside the built-in warning, not instead of it (`warn`
  // stays on), so recording the report costs no diagnostic and no second
  // engine call.
  const diag = (rule: keyof FieldLockFaults): FieldPredicateDiagnostic => ({
    context: fieldContext ? `${rule} of ${fieldContext}` : rule,
    onFault: (reason) => {
      faults[rule] = reason;
    },
  });
  const readonly =
    statics.readonly === true ||
    statics.uiReadonly === true ||
    (rules.readonlyWhen != null
      ? evalFieldPredicate(rules.readonlyWhen, record, READONLY_WHEN_FAULTED, previous, scope, diag('readonlyWhen'))
      : LOCK_WHEN_ABSENT) ||
    (rules.uiReadonlyWhen != null
      ? evalFieldPredicate(
          rules.uiReadonlyWhen,
          record,
          UI_READONLY_WHEN_FAULTED,
          previous,
          scope,
          diag('uiReadonlyWhen'),
        )
      : LOCK_WHEN_ABSENT);
  return { readonly, faults };
}


/** The field-lock keys of a field definition this verdict reads. */
export interface FieldHandLockDef {
  readonly?: unknown;
  readonlyWhen?: unknown;
  uiReadonly?: unknown;
  uiReadonlyWhen?: unknown;
}

/**
 * The object-level key this verdict reads (`@objectstack/spec`
 * `ObjectSchema.uiReadonlyWhen`): the whole-record hand lock, the default of
 * every field that declares no hand lock of its own.
 */
export interface ObjectHandLockDef {
  uiReadonlyWhen?: unknown;
}

/** Evaluation context for the predicate halves. */
export interface FieldHandLockContext {
  /**
   * The definition of the object the field belongs to, whose `uiReadonlyWhen`
   * is the field's default hand lock. REQUIRED on purpose: pass `null` only
   * where the surface truly has no object definition.
   */
  object: ObjectHandLockDef | null | undefined;
  /** The stored row an edit starts from, bound as `previous`. */
  previous?: Record<string, unknown>;
  /** The host shell's predicate scope (`current_user` and friends). */
  scope?: Record<string, unknown>;
  /** Locator for a fault warning, e.g. `"field 'status'"`. */
  fieldContext?: string;
}

/**
 * True when the field declares a hand lock of its own: `uiReadonly: true` or a
 * `uiReadonlyWhen`. ⛔ `uiReadonly: false` is not one (maintainer ruling on the
 * object-level card): `false` is the key's default, and a Studio switch turned
 * on and off again stores it, so counting it would silently open that field on
 * every locked record.
 */
function declaresOwnHandLock(def: FieldHandLockDef | null | undefined): boolean {
  return def?.uiReadonly === true || def?.uiReadonlyWhen != null;
}

/**
 * The field's EFFECTIVE hand-lock predicate: its own `uiReadonlyWhen` when the
 * field declares a hand lock of its own (`uiReadonly: true`, or a
 * `uiReadonlyWhen` — `uiReadonlyWhen: P\`false\`` keeps a field editable inside
 * a locked record), else the object's `uiReadonlyWhen`; `uiReadonly: false`
 * reads as absent. `undefined` when neither
 * applies. The server lock (`readonly` / `readonlyWhen`) is not a hand-lock
 * declaration: it never cancels the object's default, it locks on its own.
 */
export function effectiveUiReadonlyWhen(
  def: FieldHandLockDef | null | undefined,
  object: ObjectHandLockDef | null | undefined,
): unknown {
  if (declaresOwnHandLock(def)) return def?.uiReadonlyWhen ?? undefined;
  return object?.uiReadonlyWhen ?? undefined;
}

/**
 * The conditional lock predicates that judge the field — `readonlyWhen` and the
 * effective `uiReadonlyWhen` — for a surface that must fetch their operands
 * before it judges a row. Absent ones are left out.
 */
export function fieldLockPredicates(
  def: FieldHandLockDef | null | undefined,
  object: ObjectHandLockDef | null | undefined,
): unknown[] {
  return [def?.readonlyWhen ?? undefined, effectiveUiReadonlyWhen(def, object)].filter((p) => p != null);
}

/**
 * The STATIC half: true when the field is read-only by hand on every record —
 * `readonly: true` or `uiReadonly: true`. For a surface that decides before it
 * has a record (which columns a create dialog lists, which fields a payload may
 * carry); a surface that has the record reads {@link fieldReadOnlyByHand}. The
 * object level adds nothing here: it is conditional only.
 */
export function fieldStaticallyReadOnlyByHand(def: FieldHandLockDef | null | undefined): boolean {
  return def?.readonly === true || def?.uiReadonly === true;
}

/** True when the field is judged by a conditional lock of either tier, its own or the object's. */
export function fieldHasConditionalHandLock(
  def: FieldHandLockDef | null | undefined,
  object: ObjectHandLockDef | null | undefined,
): boolean {
  return fieldLockPredicates(def, object).length > 0;
}

/**
 * The FULL verdict over one record: the static half, or `readonlyWhen` / the
 * effective `uiReadonlyWhen` TRUE over `record`. With no record the predicates
 * are judged over an empty one: `readonlyWhen` then answers open,
 * `uiReadonlyWhen` locked (it cannot be judged, and nothing behind it judges
 * the write).
 */
export function fieldReadOnlyByHand(
  def: FieldHandLockDef | null | undefined,
  record: Record<string, unknown> | null | undefined,
  context: FieldHandLockContext,
): boolean {
  if (fieldStaticallyReadOnlyByHand(def)) return true;
  if (!fieldHasConditionalHandLock(def, context.object)) return false;
  return resolveFieldLockState(
    {
      readonlyWhen: (def?.readonlyWhen ?? undefined) as FieldRulePredicate | undefined,
      uiReadonlyWhen: effectiveUiReadonlyWhen(def, context.object) as FieldRulePredicate | undefined,
    },
    record ?? {},
    {},
    context.previous,
    context.scope,
    context.fieldContext,
  ).readonly;
}
