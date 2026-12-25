/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Per-record `visible` eligibility for a bulk action (objectui#3067).
 *
 * ## The rule
 *
 * A bulk def's `visible` is evaluated **once per selected record, with that
 * record in scope** — the same binding and the same fail-closed contract the
 * row kebab uses (`useRowPredicate(..., { fallback: false })`). From that one
 * evaluation both questions are answered:
 *
 *   - **Is the button offered?** Yes when at least one selected record passes.
 *     A record-free predicate (`features.x`, `current_user.y`) returns the same
 *     verdict for every row, so it behaves exactly like a button-level gate —
 *     no need to detect whether the author referenced `record`.
 *   - **Which records does it run on?** The ones that passed. The rest are
 *     reported as skipped rather than silently included.
 *
 * ## What this replaces
 *
 * The bar used to evaluate `visible` against the ambient scope with no record
 * bound, on the lenient path. That does not fail open — it returns `true` for
 * *every* row-scoped predicate, including the ones that should be false:
 * `${record.done}` and `${record.owner == user.id}` both evaluated `true` with
 * no record in scope. So an authored gate was not weakened, it was inverted for
 * half its inputs, and nothing distinguished that from a real verdict.
 *
 * The mechanism predates objectui#3002, but only inline-authored
 * `bulkActionDefs[].visible` used to reach it — written by authors who knew
 * there was no record. #3031 began promoting object actions into the bar, and
 * their `visible` is typically written for a row/record surface, which is what
 * made row-scoped predicates land in a record-free evaluation.
 *
 * ## `disabled` (objectstack#44500)
 *
 * The source action's `disabled` is asked the same way, by the row menu's own
 * rule (`isRowActionDisabled`): a record it holds for is left out and counted
 * as skipped. Where it holds for every record the button is drawn grey, not
 * hidden. The run then leaves the key off its dispatches, because the action
 * runner would judge it again with no selected record in scope. A `disabled`
 * that reads no record is not a per-record question and stays the runner's.
 *
 * ## The record's own edit right (objectstack#45546)
 *
 * A field update (`operation: 'update'`) writes each record as an edit does, so
 * it also asks the per-record `update` answer the row menu's Edit reads
 * (`useRecordCrudVerdicts`). A record the server says the caller may not edit
 * is left out and counted as skipped, declared `visible` or not. An unanswered
 * record stays in: the server judges its write.
 */

import {
  evalRowPredicate,
  hasDeclaredPredicate,
  partitionRowsByPredicate,
  type FieldContainerLike,
} from '@object-ui/core';
import { hasDeclaredVisibilityGate } from '@object-ui/components';
import type { BulkActionDef } from '@object-ui/types';
import { isRowActionDisabled } from './components/RowActionMenu';
import type { RecordCrudVerdictLookup } from './hooks/useRecordCrudVerdicts';
import { rowRecordId } from './objectGridLinkCell';

export interface BulkEligibility<TRow> {
  /** Records whose `visible` and `disabled` passed — the ones the action actually runs on. */
  eligible: TRow[];
  /**
   * How many selected records were filtered out. Surfaced to the user in the
   * dialog: a run over fewer records than they selected must say so.
   */
  skipped: number;
}

/**
 * A def as far as this fold is concerned. `visible` is widened with `boolean`
 * beyond `BulkActionDef`'s `ExpressionInput`: the schema cannot emit one, but
 * hand-written view JSON and in-process callers do, and the fold owes them the
 * same short-circuit every other predicate surface gives (see below).
 */
export type BulkEligibilityDef = Pick<BulkActionDef, 'name'> & {
  visible?: BulkActionDef['visible'] | boolean;
  /** Only `'update'` is read: a field update asks each record's edit answer. */
  operation?: BulkActionDef['operation'];
  /** The source action: a bulk def declares no `disabled` of its own. */
  actionDef?: BulkActionDef['actionDef'];
};

interface BulkPredicateOptions {
  scope?: Record<string, unknown>;
  /**
   * The object's field definitions, so a predicate comparing a relation field
   * sees the stored foreign key rather than the record `$expand` substituted
   * for it — the selection bar's rows come straight off the grid's expanded
   * fetch. See `toPredicateRecord`.
   */
  fields?: FieldContainerLike;
  /** The per-record answers the row menu reads. Absent: nothing was asked, every record is unanswered. */
  recordVerdict?: RecordCrudVerdictLookup;
}

/**
 * Whether the def declares a visibility gate at all. The `def`-shaped door onto
 * the action family's one definition of "declared", `hasDeclaredVisibilityGate`
 * (`@object-ui/components`, a re-export of core's `hasDeclaredPredicate`).
 * {@link partitionBulkRows} asks it too before it hands anything to the fold,
 * so the button and the fold behind it cannot disagree about one def.
 *
 * The bar reads it because "no record qualified" only means "hide me" for a def
 * that gated itself; an ungated def renders regardless. Truthiness cannot
 * answer this: `visible: false` is a declared gate that excludes everything,
 * and testing `def.visible &&` classified it as *ungated* — which rendered the
 * button `false` was written to remove (objectui#3492).
 *
 * Blank is not declared: `''`, a whitespace-only string and an envelope whose
 * `source` is blank are all "no gate", as on the row menu and the toolbars.
 * This used to be a test of its own, `!= null && !== ''`, so a whitespace-only
 * `visible` counted as a gate here, every record failed it, and the selection
 * bar hid an action the rest of the grid showed (objectui#11322).
 */
export function hasVisibilityGate(def: BulkEligibilityDef | null | undefined): boolean {
  return hasDeclaredVisibilityGate(def?.visible);
}

/**
 * Split selected records into the ones this def may act on and a count of the
 * ones it may not.
 *
 * The loop, the boolean short-circuit and the fail-closed posture all live in
 * `@object-ui/core`'s {@link partitionRowsByPredicate} — the ONE per-record
 * fold every bulk surface shares. This function is the bulk ACTION's door onto
 * it: it knows that a bulk def spells its predicate `visible`, labels warnings
 * with the def's name, and decides "is a gate declared?" first.
 *
 * That last part is the action family's question, asked here through
 * {@link hasVisibilityGate} and not left to the fold (objectui#11322). The
 * fold's own opening test (`null` / `undefined` / `''`) is its field-rule
 * callers' answer, and it is narrower: a whitespace-only `visible` or an
 * envelope whose `source` is blank would reach the evaluator there, fail
 * closed for every record, and run the action over nothing, while the row menu
 * and the toolbars read the same value as no gate. A def with no declared gate
 * therefore reaches the fold as `undefined`, and every record qualifies, by
 * reference.
 *
 * The built-in Delete's `userActions.delete.visibleWhen` does NOT come through
 * here. It is a field-rule key, not an action's `visible`, so `ObjectGrid`
 * hands it to the fold directly, as plugin-list's `ListView` does, and a blank
 * one keeps the fold's answer (objectui#4420).
 */
export function partitionBulkRows<TRow extends Record<string, unknown>>(
  def: BulkEligibilityDef | null | undefined,
  rows: readonly TRow[],
  opts: BulkPredicateOptions = {},
): BulkEligibility<TRow> {
  const offered = partitionVisibleRows(def, rows, opts);
  if (!disabledReadsRecord(def?.actionDef)) return offered;
  const eligible = offered.eligible.filter((row) => !isDisabledFor(def!, row, opts));
  return { eligible, skipped: rows.length - eligible.length };
}

/**
 * The half of {@link partitionBulkRows} that decides whether the button is
 * there: `visible`, and for a field update each record's edit answer.
 */
export function partitionVisibleRows<TRow extends Record<string, unknown>>(
  def: BulkEligibilityDef | null | undefined,
  rows: readonly TRow[],
  opts: BulkPredicateOptions = {},
): BulkEligibility<TRow> {
  const visible = partitionRowsByPredicate(hasVisibilityGate(def) ? (def?.visible as never) : undefined, rows, {
    scope: opts.scope,
    fields: opts.fields,
    warnOnError: true,
    label: def?.name,
  });
  const { recordVerdict } = opts;
  if (def?.operation !== 'update' || !recordVerdict) return visible;
  const eligible = visible.eligible.filter((row) => recordVerdict(rowRecordId(row), 'update') !== false);
  return { eligible, skipped: rows.length - eligible.length };
}

/** `record` (or its older spelling `data`) as a root, never as a member such as `ctx.record`. */
const RECORD_ROOT = /(?:^|[^\w.])(?:record|data)\b/;
const STRING_LITERAL = /'[^']*'|"[^"]*"/g;

/**
 * Does this action's `disabled` read the record it is asked about? Only then is
 * it a question per selected record, and only then may a dispatch drop the key.
 */
export function disabledReadsRecord(action: Record<string, unknown> | null | undefined): boolean {
  const gate = action?.disabled;
  if (!hasDeclaredPredicate(gate)) return false;
  const source = typeof gate === 'string' ? gate : (gate as { source?: unknown } | null)?.source;
  return typeof source === 'string' && RECORD_ROOT.test(source.replace(STRING_LITERAL, "''"));
}

function isDisabledFor(def: BulkEligibilityDef, row: unknown, opts: BulkPredicateOptions): boolean {
  return isRowActionDisabled({ name: def.name, disabled: def.actionDef?.disabled }, row, opts.scope ?? {}, opts.fields);
}

/**
 * Is the action off for this selection as a whole, so its button is grey?
 *
 * A `disabled` that reads the record: when it holds for every record `visible`
 * left in. One that reads no record: when it is TRUE here. A fault there is not
 * a verdict, because the runner binds more than this scope does (the page's
 * `ctx`), so the button stays live and the runner answers.
 */
export function isBulkActionDisabled(
  def: BulkEligibilityDef,
  rows: readonly Record<string, unknown>[],
  opts: BulkPredicateOptions = {},
): boolean {
  const gate = def.actionDef?.disabled;
  if (!hasDeclaredPredicate(gate)) return false;
  if (disabledReadsRecord(def.actionDef)) {
    const { eligible } = partitionVisibleRows(def, rows, opts);
    return eligible.length > 0 && eligible.every((row) => isDisabledFor(def, row, opts));
  }
  if (typeof gate === 'boolean') return gate;
  return evalRowPredicate(gate as never, {}, { fallback: false, scope: opts.scope });
}
