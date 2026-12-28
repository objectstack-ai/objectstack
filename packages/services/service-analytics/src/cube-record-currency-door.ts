// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0144 D6] The cube door's record-currency judgment: a `sum` / `avg` /
 * `min` / `max` measure over a `currencyMode: 'record'` amount is refused
 * `INVALID_FIELD` / 400 unless the same query groups by that amount's code
 * field (`currencyConfig.currencyField`), ahead of strategy selection.
 *
 * ## The shape this closes
 *
 * A record-mode amount is a bare number (ADR-0104 D1) whose currency lives in a
 * sibling code field, one per row. An aggregate that does not group by the code
 * adds, averages or orders numbers in different currencies: the measurement
 * round on #8345 (probe A) saw a USD row of 100 and an EUR row of 100 answer
 * `200`, labelled with the tenant currency. Grouped by the code, every group
 * holds one currency and the answer is right (probe C); the per-row label is
 * the result column's `currencyField` (`AnalyticsResult.fields`,
 * `@objectstack/spec/contracts`).
 *
 * ## Where it stands
 *
 * In `AnalyticsService.ensureCube`, on every path out of it (the inferred,
 * augmented and declared cubes), right after the #21044 measure × field-type
 * door (`cube-measure-field-type-door.ts`): ahead of both strategies, for
 * `query()` and `generateSql()` alike. The ADR-0037 draft-preview branch of
 * `queryDataset` evaluates in memory and never reaches `ensureCube`, so its
 * per-query gate calls the same judgment. A dataset
 * selection reaches it through `DatasetExecutor`, so its primary grid and the
 * `compareTo` pass are judged one by one. A `totals` grouping (the grand total
 * `[]` included) that drops the code is a sum across currencies like any other;
 * it is judged by the same rule before its query is built, and the measure is
 * left out of that query and answered `null` (#46447).
 *
 * ## What it judges
 *
 * - Every `measures` entry that resolves to a cube measure of type `sum`,
 *   `avg`, `min` or `max` (ADR-0144 open item 10). `count` and
 *   `count_distinct` read no amount and are not judged.
 * - The measure's column, located on the object that declares it by the
 *   caller's resolver (`declaredMeasureColumn`, the one the #21044 door reads).
 * - "Grouped by the code" means a `dimensions` entry whose column is the code
 *   field on that SAME object. A time dimension is no currency group, and a
 *   `where` that happens to pin one code is not judged: the rule is the
 *   grouping, so an answer's label never depends on what a filter selected.
 *
 * ## Not judged — "cannot answer, do not block"
 *
 * - A host that wires no `sourceFieldMeta`, or a cube whose `sql` is not a
 *   bare object name (the caller stands down for both).
 * - A member that resolves to no declared measure, a `sql` that is not a
 *   column reference, or a column whose declaration names no `record` mode.
 *
 * ## The envelope
 *
 * `INVALID_FIELD` / 400 through `invalidMemberError` (ADR-0112), with the
 * column and its object attached, as the #21044 door attaches them: a verdict
 * about one member the request named. The words carry both prescriptions
 * (#27195): for one consolidated total, aggregate the stored home field
 * instead (ADR-0144 D6), which the write-time projection (D5) fills — named
 * when the amount declares `currencyConfig.homeAmount`, and the declaration
 * to add when it does not — or group by the code field for one row per
 * currency. An amount following its parent's code (a `MASTER_DETAIL.CODE`
 * pointer) reads the home-field prescription alone: no grouping makes it one
 * currency — a dimension over the path groups by the parent's column — and
 * the engine door (`record-currency-aggregate-door.ts` in
 * `@objectstack/objectql`) admits none either. A measure over the home field
 * is no record-mode amount (the home field is `dynamic`), so this door never
 * judges it: it is served unchanged.
 */

import type { AnalyticsQuery } from '@objectstack/spec/contracts';
import type { MeasureColumn } from './cube-measure-field-type-door.js';
import { invalidMemberError } from './dataset-refusal.js';

/** The aggregates that read the amount itself (ADR-0144 open item 10). */
export const AMOUNT_AGGREGATES: ReadonlySet<string> = new Set(['sum', 'avg', 'min', 'max']);

/** A measure over a record-mode amount whose query does not group by its code field. */
export interface UngroupedRecordCurrency {
  member: string;
  aggregate: string;
  target: MeasureColumn;
  codeField: string;
  homeField?: string;
}

/**
 * The first `measures` entry of `query` that aggregates a record-mode amount
 * without grouping by its code field, or `undefined`. The one judge of the
 * rule: {@link assertRecordCurrencyAggregatesGrouped} refuses what it finds, and
 * a dataset total leaves it empty (#46447, `totals-not-added.ts`).
 *
 * @param measureOf - The cube measure a `measures` entry resolves to: its
 *   `type`, and the column it aggregates (`null` when its `sql` is not a column
 *   reference) — or `undefined` when it resolves to no declared measure.
 * @param dimensionColumnOf - The column a `dimensions` entry groups by, located
 *   the same way, or `null` when this door cannot pin one.
 * @param recordCurrencyOf - For a column declared `currencyMode: 'record'`, its
 *   `currencyConfig.currencyField` and, when it declares `homeAmount`, the
 *   home field (`homeAmount.field`) on the same object; `undefined` for any
 *   other column.
 */
export function ungroupedRecordCurrency(
  query: Pick<AnalyticsQuery, 'measures' | 'dimensions'>,
  measureOf: (member: string) => { type: unknown; column: MeasureColumn | null } | undefined,
  dimensionColumnOf: (member: string) => MeasureColumn | null,
  recordCurrencyOf: (object: string, field: string) => { codeField: string; homeField?: string } | undefined,
): UngroupedRecordCurrency | undefined {
  let grouped: Array<MeasureColumn | null> | undefined;
  for (const member of query.measures ?? []) {
    const measure = measureOf(member);
    if (!measure?.column || typeof measure.type !== 'string' || !AMOUNT_AGGREGATES.has(measure.type)) continue;
    const target = measure.column;
    const declared = recordCurrencyOf(target.object, target.column);
    if (declared === undefined) continue;
    grouped ??= (query.dimensions ?? []).map(dimensionColumnOf);
    if (grouped.some((d) => d?.object === target.object && d.column === declared.codeField)) continue;
    return { member, aggregate: measure.type, target, ...declared };
  }
  return undefined;
}

/**
 * Refuse the first `measures` entry of `query` that aggregates a record-mode
 * amount without grouping by its code field — `INVALID_FIELD` / 400. See the
 * module header; the parameters are {@link ungroupedRecordCurrency}'s.
 */
export function assertRecordCurrencyAggregatesGrouped(
  query: AnalyticsQuery,
  cubeName: string,
  measureOf: (member: string) => { type: unknown; column: MeasureColumn | null } | undefined,
  dimensionColumnOf: (member: string) => MeasureColumn | null,
  recordCurrencyOf: (object: string, field: string) => { codeField: string; homeField?: string } | undefined,
): void {
  const found = ungroupedRecordCurrency(query, measureOf, dimensionColumnOf, recordCurrencyOf);
  if (!found) return;
  const { member, aggregate, target, codeField, homeField } = found;
  const prefix = target.path === target.column ? '' : target.path.slice(0, target.path.lastIndexOf('.') + 1);
  const codePath = `${prefix}${codeField}`;
  const homeRemedy = homeField !== undefined
    ? `point the measure at '${prefix}${homeField}', the home-currency amount object '${target.object}' `
      + `declares for '${target.column}' (\`homeAmount.field\`), for one total in the home currency`
    : `for one total in the home currency, point the measure at the home field of '${target.column}' `
      + `(the field its \`currencyConfig.homeAmount.field\` names on object '${target.object}'; declare `
      + '`homeAmount` there first if it has none)';
  // A `MASTER_DETAIL.CODE` pointer: no grouping remedy (module header, the envelope).
  const verdict = codeField.includes('.')
    ? `so the query was NOT run: no grouping makes it one currency (a dimension over '${codePath}' groups `
      + `by the parent's column, not by a code this record stores), and the ${aggregate} would combine `
      + `amounts in different currencies into one number. Instead, ${homeRemedy}.`
    : `but the query does not group by '${codePath}', so the query was NOT run. Without the grouping the `
      + `${aggregate} would combine amounts in different currencies into one number. Either `
      + `${homeRemedy}; or add the dimension over '${codePath}' to the query, which answers one row per currency.`;
  const err = invalidMemberError(
    `Measure '${member}' on cube '${cubeName}' takes the ${aggregate} of field '${target.path}', `
    + `a record-currency amount whose currency is each record's '${codeField}', ${verdict}`,
    { member, param: 'measures', cube: cubeName },
  ) as Error & { field?: string; object?: string };
  err.field = target.path;
  err.object = target.object;
  throw err;
}
