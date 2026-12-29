/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * One rule for a measure whose unit each record names itself: a raw aggregate
 * over it is honest only inside one unit, so it needs the rows grouped by the
 * field holding that unit. Two measures read the rule:
 *
 *   - ADR-0144 D6, a `record`-mode amount (`currencyConfig.currencyMode:
 *     'record'`): the unit is the currency code in its `currencyField`.
 *     Adding 100 USD to 100 EUR answers a number that is no amount at all.
 *     Consolidated totals belong to the home field, an ordinary `dynamic`
 *     amount that totals unchanged.
 *   - ADR-0158 U7 R1, a `record`-mode quantity (a `number` declaring
 *     `unitConfig: { unitMode: 'record', unitField }`): the unit is the code
 *     in its `unitField`. 10 KGM and 10 LBR summed to 20. The engine refuses
 *     such an aggregate unless the query groups by `unitField`
 *     (`record-unit-aggregate-door.ts` in `@objectstack/objectql`), and this
 *     module reads the field exactly as that door's `recordUnitFieldOf` does.
 *
 * It lives here, beside the cells that draw the measure, because every face
 * that totals one asks it: a list's footer and group headers
 * (`@object-ui/plugin-grid`) and a board's lanes (`@object-ui/plugin-kanban`).
 */
import { quantityUnitCode, quantityUnitReadField, type UnitBearingField } from '@object-ui/core';
import { recordCurrencyField, resolveFieldCurrency } from '@object-ui/i18n';

/** The aggregates that read the measure itself: ADR-0144 Open item 10, ADR-0158 Open item 12. */
const MEASURE_AGGREGATES = new Set(['sum', 'avg', 'min', 'max']);

/** Whether `type` aggregates the measure itself (not a count of rows). */
export function isMeasureAggregate(type: string): boolean {
  return MEASURE_AGGREGATES.has(type);
}

/** Any object field def; only its `type`, `currencyConfig` and `unitConfig` are read. */
export type MeasureFieldLike = object | null | undefined;

type CurrencyFieldLike = Parameters<typeof recordCurrencyField>[0];

/**
 * The field naming each record's unit of `def`'s measure — a `record`-mode
 * amount's code field, or a `record`-mode quantity's unit field — or
 * `undefined` when every row of `def` is in one unit: a `fixed`-mode quantity
 * has one unit for every row, and a number with no `unitConfig` has none to
 * mix.
 */
export function recordMeasureUnitField(def: MeasureFieldLike): string | undefined {
  return recordCurrencyField(def as CurrencyFieldLike) ?? quantityUnitReadField(def as UnitBearingField | null | undefined);
}

/**
 * The unit `record` holds `def`'s measure in, as the measure's own cell reads
 * it, or `undefined` when the record names none. Read it only for a `def` that
 * {@link recordMeasureUnitField} answers for.
 */
export function recordMeasureUnit(
  def: MeasureFieldLike,
  record: Readonly<Record<string, unknown>> | null | undefined,
): string | undefined {
  return recordCurrencyField(def as CurrencyFieldLike) !== undefined
    ? resolveFieldCurrency(def as CurrencyFieldLike, undefined, record)
    : quantityUnitCode(def as UnitBearingField | null | undefined, record);
}

/**
 * The field a measure aggregate over `field` needs to be grouped by, or
 * `undefined` when `type` reads no measure or `field` is in one unit (any
 * aggregate over it is honest as it stands).
 */
export function requiredAggregateGrouping(
  field: string,
  type: string,
  objectFields: Readonly<Record<string, MeasureFieldLike>> | undefined,
): string | undefined {
  if (!isMeasureAggregate(type)) return undefined;
  return recordMeasureUnitField(objectFields?.[field]);
}
