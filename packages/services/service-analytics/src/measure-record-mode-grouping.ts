// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0144 "At build", ADR-0158 U7 R1] The compile-time half of the
 * record-mode aggregate rule, `DATASET_INVALID` / 400 at dataset compile,
 * where the author still holds the document (#36083, ruled A on the card:
 * 「保存时就拦下」).
 *
 * ADR-0144's dated "At build" note: a declared aggregate "refuses at
 * registration" (a `summary` roll-up) "and a dataset measure at compile";
 * ADR-0158 U7 R1 asks "a build-time refusal of a raw aggregate over a
 * `record`-mode quantity unless it groups by that quantity's unit field".
 * The per-selection cube doors (`cube-record-currency-door.ts`,
 * `cube-record-unit-door.ts`) stay as they are: they judge each query, and a
 * dataset that passes this file can still be asked an ungrouped selection.
 *
 * ## Guard A — a raw measure no selection can serve
 *
 * A `sum` / `avg` / `min` / `max` measure over a field of the dataset's
 * object, or over a relationship path (`order.amount`) along a declared
 * `include`, that is
 *
 * - a `currencyMode: 'record'` amount, when no dimension the dataset declares
 *   groups by the amount's code field on the object that declares the amount;
 *   or
 * - a `unitMode: 'record'` quantity, when no dimension groups by the
 *   quantity's unit field on that object.
 *
 * "Groups by" is the cube doors' own test: a dimension whose column resolves
 * to the same object and the same column (`order.currency_code` for
 * `order.amount`; `currency_code` for a base `amount`). Each path is resolved
 * to its object by the compile's own hop walk over `include`
 * ({@link ObjectOfPath}).
 *
 * Every selection of such a measure needs that grouping (the cube doors), and
 * a selection can only group by a dimension the dataset declares, so the
 * measure is declared but never servable. An amount whose code follows its
 * parent (`currencyField` is a `MASTER_DETAIL.CODE` pointer) is refused
 * whatever the dataset declares: a dimension over the path groups by the
 * parent's column, not by a code this record stores, and the cube door admits
 * no grouping for it. Its message carries the home-field prescription alone.
 *
 * ## Guard B — the derived-measure unit twin
 *
 * The unit twin of guard 2 in `measure-currency-coherence.ts`: a derived
 * `sum` / `difference` that combines a record-unit quantity with a measure not
 * in that same unit field (another record unit field, a `fixed` unit, or a
 * value that declares no unit). `computeDerived` adds bare numbers, so
 * 10 KGM + 10 LBR answers 20 in no unit. A `ratio` or `product` is not judged:
 * a quantity per item is a legitimate ratio, and its raw operands are already
 * held to their groupings by guard A and the cube doors.
 *
 * Each measure resolves the way guard 2 resolves currencies: a raw
 * `sum` / `avg` / `min` / `max` over a field the hook answers for resolves to
 * its record unit field, or to "no record unit"; a derived `sum` /
 * `difference` resolves to its operands' common record unit field, or to
 * "no record unit" when none of them has one. A record unit is keyed by the
 * relationship path and the unit field (`order.unit_code`): two paths reach
 * two different records, whose units may differ. `count`, `count_distinct`, a
 * duration, a `ratio`, a `product` and a field the hook cannot answer for
 * resolve to nothing and are not compared.
 *
 * ## Not judged ("cannot answer, do not block")
 *
 * - No hook (a host with no `sourceFieldMeta`), or a field it cannot resolve.
 * - A relationship-path field whose path the compile did not resolve to an
 *   object (no {@link ObjectOfPath} answer).
 * - A duration measure, which counts time.
 */

import type { Dataset, DatasetMeasure } from '@objectstack/spec/ui';
import { AMOUNT_AGGREGATES } from './cube-record-currency-door.js';
import { datasetInvalidError } from './dataset-refusal.js';
import type { DeclaredCurrency } from './measure-currency-coherence.js';

/**
 * A field's declared unit, as the host's `sourceFieldMeta` relays it:
 * `unitField` only under `unitMode: 'record'` on a `number`. `{}` is a field
 * the host knows that has no record unit; `undefined` is a field it cannot
 * answer for.
 */
export interface DeclaredRecordUnit {
  readonly unitField?: string;
}

type DeclaredCurrencyOf = ((objectName: string, field: string) => DeclaredCurrency | undefined) | undefined;
type DeclaredRecordUnitOf = ((objectName: string, field: string) => DeclaredRecordUnit | undefined) | undefined;

/**
 * The object a declared relationship PATH (`order`, `order.account`) reaches,
 * as the compile's hop walk over `include` resolved it; `undefined` when it
 * did not resolve one. The base object is the empty path.
 */
export type ObjectOfPath = (path: string) => string | undefined;

/** A column a dataset member reads: the object that declares it, the column, and the path prefix it was written with. */
interface MemberColumn {
  readonly object: string;
  readonly column: string;
  /** `''` for a base column, `'order.'` for `order.amount`. */
  readonly prefix: string;
}

/** Locate a member's `field` on the object it lives on, or `undefined` when its path did not resolve. */
function columnOf(dataset: Dataset, field: string, objectOfPath: ObjectOfPath | undefined): MemberColumn | undefined {
  const dot = field.lastIndexOf('.');
  if (dot < 0) return { object: dataset.object, column: field, prefix: '' };
  const object = objectOfPath?.(field.slice(0, dot));
  return object ? { object, column: field.slice(dot + 1), prefix: field.slice(0, dot + 1) } : undefined;
}

/** The column a raw amount aggregate reads, or `undefined` when the measure is not one or its path did not resolve. */
const rawAggregateColumn = (
  dataset: Dataset,
  m: DatasetMeasure,
  objectOfPath: ObjectOfPath | undefined,
): MemberColumn | undefined =>
  !m.derived && !m.duration && m.field && AMOUNT_AGGREGATES.has(m.aggregate ?? '')
    ? columnOf(dataset, m.field, objectOfPath)
    : undefined;

/**
 * Guard A (module header): refuse the first raw measure over a record-mode
 * amount or quantity that no dimension the dataset declares can group.
 */
export function assertRecordModeMeasuresGroupable(
  dataset: Dataset,
  declaredCurrency: DeclaredCurrencyOf,
  declaredRecordUnit: DeclaredRecordUnitOf,
  objectOfPath?: ObjectOfPath,
): void {
  const grouped = new Set(
    dataset.dimensions.flatMap((d) => {
      const c = columnOf(dataset, d.field, objectOfPath);
      return c ? [`${c.object}\u0000${c.column}`] : [];
    }),
  );
  const groups = (object: string, column: string): boolean => grouped.has(`${object}\u0000${column}`);
  for (const m of dataset.measures) {
    const target = rawAggregateColumn(dataset, m, objectOfPath);
    if (!target) continue;
    const { object, column, prefix } = target;
    const field = `${prefix}${column}`;

    const currency = declaredCurrency?.(object, column);
    const codeField = currency?.currencyField;
    if (codeField !== undefined && (codeField.includes('.') || !groups(object, codeField))) {
      const home = currency?.homeAmountField;
      const codePath = `${prefix}${codeField}`;
      const homeRemedy = home !== undefined
        ? `point the measure at "${prefix}${home}", the home-currency amount object "${object}" declares for `
          + `"${column}" (\`homeAmount.field\`), for one total in the home currency`
        : `for one total in the home currency, point the measure at the home field of "${field}" (the field its `
          + `\`currencyConfig.homeAmount.field\` names on object "${object}"; declare \`homeAmount\` there `
          + 'first if it has none)';
      const head = `[dataset-compiler] dataset "${dataset.name}" measure "${m.name}" takes the ${m.aggregate} of `
        + `field "${field}", a record-currency amount of object "${object}" whose currency is `;
      throw datasetInvalidError(
        codeField.includes('.')
          ? `${head}its parent's "${codeField}" (a \`MASTER_DETAIL.CODE\` pointer). No dimension makes it one `
            + `currency: a dimension over "${codePath}" groups by the parent's column, not by a code this record `
            + `stores, so every query of this measure would combine amounts in different currencies and is `
            + `refused. Instead, ${homeRemedy}.`
          : `${head}each record's "${codeField}", and the dataset declares no dimension over "${codePath}", so `
            + 'every query of this measure would combine amounts in different currencies and is refused. Either '
            + `${homeRemedy}; or add a dimension over "${codePath}" to the dataset, and select it with the `
            + 'measure for one row per currency.',
      );
    }

    const unitField = declaredRecordUnit?.(object, column)?.unitField;
    if (unitField !== undefined && !groups(object, unitField)) {
      const unitPath = `${prefix}${unitField}`;
      throw datasetInvalidError(
        `[dataset-compiler] dataset "${dataset.name}" measure "${m.name}" takes the ${m.aggregate} of field `
        + `"${field}", a quantity of object "${object}" whose unit is each record's "${unitField}" `
        + `(unitMode: 'record'), and the dataset declares no dimension over "${unitPath}", so every query of `
        + 'this measure would combine quantities in different units (10 KGM and 10 LBR summed to 20) and is '
        + `refused. Add a dimension over "${unitPath}" to the dataset, and select it with the measure for one `
        + 'row per unit.',
      );
    }
  }
}

type ResolvedUnit = { readonly kind: 'record'; readonly unitField: string } | { readonly kind: 'none' };

const unitWords = (r: ResolvedUnit): string =>
  r.kind === 'record'
    ? `a quantity in each record's "${r.unitField}" (record unit)`
    : 'a value in no record unit (a `fixed` unit, or no unit declared)';

/**
 * Guard B (module header): refuse the first derived `sum` / `difference` that
 * combines a record-unit quantity with a measure not in that unit field.
 */
export function assertDerivedMeasureUnitsCoherent(
  dataset: Dataset,
  declaredRecordUnit: DeclaredRecordUnitOf,
  objectOfPath?: ObjectOfPath,
): void {
  if (!declaredRecordUnit) return;
  const byName = new Map(dataset.measures.map((m) => [m.name, m]));
  const memo = new Map<string, ResolvedUnit | undefined>();
  const resolving = new Set<string>();
  const adds = (m: DatasetMeasure): boolean => m.derived?.op === 'sum' || m.derived?.op === 'difference';

  const operandsOf = (m: DatasetMeasure): Array<{ name: string; resolved: ResolvedUnit }> =>
    (m.derived?.of ?? []).flatMap((name) => {
      const operand = byName.get(name);
      const resolved = operand ? resolvedOf(operand) : undefined;
      return resolved ? [{ name, resolved }] : [];
    });

  const resolvedOf = (m: DatasetMeasure): ResolvedUnit | undefined => {
    if (memo.has(m.name)) return memo.get(m.name);
    if (resolving.has(m.name)) return undefined;
    resolving.add(m.name);
    let r: ResolvedUnit | undefined;
    if (m.derived) {
      if (adds(m)) {
        const units = operandsOf(m).map((o) => o.resolved);
        const records = new Set(units.flatMap((u) => (u.kind === 'record' ? [u.unitField] : [])));
        if (units.length > 0 && records.size === 0) r = { kind: 'none' };
        else if (records.size === 1 && units.every((u) => u.kind === 'record')) {
          r = { kind: 'record', unitField: [...records][0]! };
        }
      }
    } else {
      const target = rawAggregateColumn(dataset, m, objectOfPath);
      const declared = target ? declaredRecordUnit(target.object, target.column) : undefined;
      if (target && declared) {
        r = declared.unitField !== undefined
          ? { kind: 'record', unitField: `${target.prefix}${declared.unitField}` }
          : { kind: 'none' };
      }
    }
    resolving.delete(m.name);
    memo.set(m.name, r);
    return r;
  };

  const differ = (a: ResolvedUnit, b: ResolvedUnit): boolean =>
    (a.kind === 'record' || b.kind === 'record')
    && !(a.kind === 'record' && b.kind === 'record' && a.unitField === b.unitField);

  for (const m of dataset.measures) {
    if (!m.derived || !adds(m)) continue;
    const operands = operandsOf(m);
    const pair = operands.flatMap((a, i) => operands.slice(i + 1).map((b) => [a, b] as const))
      .find(([a, b]) => differ(a.resolved, b.resolved));
    if (!pair) continue;
    const [first, other] = pair;
    throw datasetInvalidError(
      `[dataset-compiler] dataset "${dataset.name}" derived measure "${m.name}" (${m.derived.op}) combines `
      + `measure "${first.name}", ${unitWords(first.resolved)}, with measure "${other.name}", `
      + `${unitWords(other.resolved)}. A ${m.derived.op} of quantities in different units is not a number in any `
      + 'unit: derive it from measures over the same unit field, or drop the other operand.',
    );
  }
}
