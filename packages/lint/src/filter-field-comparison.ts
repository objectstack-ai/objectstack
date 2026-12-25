// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45477] A view filter rule that compares two fields of one record,
 * `{ field: 'left', operator: 'greater_than', value: { $field: 'ordered' } }`:
 * may the two be compared?
 *
 * ## Two reasons to refuse
 *
 * 1. **The query engine refuses the pair.** It compiles a comparison only
 *    between two columns of one comparison class, and the class table is the
 *    spec's (`crossFieldComparisonVerdict`), the one `driver-sql` reads. A text
 *    field against a number, or a formula, a file or a list on either side,
 *    answers `400 INVALID_FILTER` on every open of the view.
 * 2. **The numbers do not mean the same.** The engine compares two amounts, or
 *    two quantities, as bare numbers: 100 JPY is greater than 2 USD to it. No
 *    read says so, the view only shows the wrong records. So a pair is refused
 *    unless both sides are known to be in one currency or one unit.
 *
 * A plain number (no currency, no unit) is comparable with either: the author
 * has not said what it counts.
 *
 * ## What it does not judge
 *
 * A name the graph cannot answer for, a column with no declared type (`id`) and
 * a name that does not exist: the last is the calling rule's own existence
 * finding, and the others are the skips of this whole family (ADR-0072 D1).
 */

import { crossFieldComparisonVerdict } from '@objectstack/spec/data';
import { resolveFieldPath, type FieldMeasure, type GraphField, type ObjectGraph } from './object-graph.js';
import { sidePhrase } from './validate-rls-predicate-enforceability.js';

/** Stable diagnostic id: a filter rule compares two fields that cannot be compared. */
export const FILTER_FIELD_COMPARISON_REFUSED = 'filter-field-comparison-refused';

/** Are the numbers of both fields in one currency, or one unit, on every record? */
function sameMeasure(a: FieldMeasure, b: FieldMeasure): boolean {
  if (a.mode !== b.mode) return false;
  // Two `dynamic` amounts are both in the organization's own currency.
  return a.mode === 'dynamic' || (a.by !== undefined && a.by === b.by);
}

function measurePhrase(measure: FieldMeasure): string {
  const noun = measure.kind === 'currency' ? 'currency' : 'unit';
  if (measure.mode === 'dynamic') return "in the organization's currency";
  if (measure.mode === 'fixed') return `in the fixed ${noun} ${measure.by ?? '(none given)'}`;
  return `in each record's own ${noun} ("${measure.by ?? '?'}")`;
}

/**
 * The way out of two numbers in two currencies or units. `homeAmount` and
 * `baseQuantity` are declared on a `record`-mode field alone (the field schema
 * refuses them on the others), so a pair without one is told to declare both
 * alike or to store the converted number itself. A fixed code MAY be the
 * organization's own currency, so that hint claims no difference.
 */
function measureHint(a: FieldMeasure, b: FieldMeasure): string {
  const money = a.kind === 'currency';
  if (a.mode === 'record' || b.mode === 'record') {
    return money
      ? 'Declare `currencyConfig.homeAmount` on each amount kept in its own currency, and compare the home amount ' +
        "(in the organization's currency) with another amount in the organization's currency"
      : 'Declare `unitConfig.baseQuantity` on each quantity kept in its own unit, and compare the base quantity ' +
        'with a quantity in that same base unit';
  }
  const [noun, one] = money ? ['amount', 'currency'] : ['quantity', 'unit'];
  return `The build cannot tell that the two are in one ${one}. Declare both the same way, or store one ${noun} ` +
    `converted to the other's ${one}, in a field written when its source changes, and compare that`;
}

/**
 * Why `field` cannot be compared with `other` on `object`, or `undefined` when
 * it can, or when the graph cannot say.
 */
export function fieldComparisonRefusal(
  graph: ObjectGraph,
  object: string,
  field: string,
  other: string,
): { message: string; hint: string } | undefined {
  const typed = (name: string): (GraphField & { type: string }) | undefined => {
    const verdict = resolveFieldPath(graph, object, name);
    return verdict?.kind === 'ok' && typeof verdict.meta?.type === 'string'
      ? { ...verdict.meta, type: verdict.meta.type }
      : undefined;
  };
  const left = typed(field);
  const right = typed(other);
  if (!left || !right) return undefined;

  const verdict = crossFieldComparisonVerdict(left, right);
  if (verdict.verdict === 'cross-class' || verdict.verdict === 'no-class') {
    const [l, r] = verdict.verdict === 'cross-class'
      ? [{ kind: 'class', class: verdict.left } as const, { kind: 'class', class: verdict.right } as const]
      : [verdict.left, verdict.right];
    return {
      message:
        `compares "${field}" (${sidePhrase(l)}) with "${other}" (${sidePhrase(r)}); the query engine ` +
        'compares two stored fields of one kind only and refuses the read (400 INVALID_FILTER)',
      hint:
        `Compare "${field}" with a stored field of "${object}" that holds the same kind of value` +
        ([l, r].some((side) => side.kind === 'no-class' && side.reason === 'formula')
          ? '; store the formula\'s value in a field written when its sources change, and name that'
          : ''),
    };
  }

  const a = left.measure;
  const b = right.measure;
  if (!a || !b || a.kind !== b.kind || sameMeasure(a, b)) return undefined;
  return {
    message:
      `compares "${field}" (${measurePhrase(a)}) with "${other}" (${measurePhrase(b)}); the query engine converts ` +
      'nothing, so wrong records would match',
    hint: measureHint(a, b),
  };
}
