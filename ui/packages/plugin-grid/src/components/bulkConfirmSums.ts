/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48142: the text of a bulk confirm's `{{ sum.<field> }}` hole, the
 * total of one numeric field over the records the run covers.
 *
 * ⛔ Never a wrong number. Amounts in different currencies, or quantities in
 * different units, are never added: each gets its own total (`$100.00 +
 * €50.00`). A field that cannot be totalled prints a dash, and the console
 * says which field and why.
 */
import {
  declaresQuantityUnit, quantityUnitCode, quantityUnitReadField, resolveQuantityUnit,
  type UnitBearingField, type UnitCatalog,
} from '@object-ui/core';
import { formatQuantity, recordMeasureUnit, recordMeasureUnitField } from '@object-ui/fields';
import { recordCurrencyReadField } from '@object-ui/i18n';
import { isAggregateCompatibleWithFieldType } from '@objectstack/spec/browser-safe';
import { fieldTotal } from '../useColumnSummary';

type Row = Record<string, unknown>;
type FieldDef = NonNullable<Parameters<typeof fieldTotal>[2]>;

/** What a total is read from and written with. */
export interface BulkConfirmSumSource {
  /** The records the run covers. */
  rows: readonly Row[];
  /** The object's field definitions, by name. */
  objectFields?: Readonly<Record<string, unknown>>;
  /** The organization's unit rows, and the platform's name for a standard unit. */
  unitCatalog?: UnitCatalog;
  standardUnitLabel?: (code: string) => string | undefined;
}

/** What a total that cannot be given prints. */
export const NO_TOTAL = '\u2014';

const BOOLEAN_TYPES: ReadonlySet<string> = new Set(['boolean', 'toggle']);

/**
 * Does `def` hold numbers that may be added? The spec's own table for a `sum`,
 * without its booleans (which it counts as 0 / 1), and a formula by the type it
 * returns. A percent is a rate, which no total adds.
 */
function isAdditive(def: FieldDef): boolean {
  if (def.type === 'formula') return def.returnType === 'number' || def.returnType === 'currency';
  return typeof def.type === 'string' && !BOOLEAN_TYPES.has(def.type) && isAggregateCompatibleWithFieldType('sum', def.type);
}

/** Does any row carry the key? A field the read left out is on none of them. */
function carried(rows: readonly Row[], key: string): boolean {
  return rows.some((row) => row[key] !== undefined);
}

const warned = new Set<string>();

/** One warning per field and reason: the dialog fills its sentence on every render. */
function cannotTotal(field: string, reason: string): string {
  const message = `[bulk confirm] {{ sum.${field} }} shows no total: ${reason}`;
  if (!warned.has(message)) {
    warned.add(message);
    console.warn(message);
  }
  return NO_TOTAL;
}

/** The text a `{{ sum.<field> }}` hole prints. */
export function bulkConfirmSumText(
  field: string,
  { rows, objectFields, unitCatalog, standardUnitLabel }: BulkConfirmSumSource,
  displayLocale: string,
  tenantCurrency: string | undefined,
): string {
  const def = objectFields && Object.prototype.hasOwnProperty.call(objectFields, field)
    ? (objectFields[field] as FieldDef | null | undefined)
    : undefined;
  if (!def) return cannotTotal(field, 'the object has no such field.');
  if (!isAdditive(def)) return cannotTotal(field, `a '${def.type}' field holds no numbers to add up.`);
  if (rows.length === 0) return NO_TOTAL;
  if (!carried(rows, field)) return cannotTotal(field, 'no selected record carries the field (the user may not read it).');

  const unitBearing = def as UnitBearingField;
  const isQuantity = declaresQuantityUnit(unitBearing);
  // Only the rows that hold an amount: an empty one adds nothing, and its
  // currency or unit is no part of the total.
  const filled = rows.filter((row) => fieldTotal([row], field, def, { tenantCurrency, displayLocale }) !== undefined);
  if (filled.length === 0) return NO_TOTAL;

  if (recordMeasureUnitField(def) !== undefined) {
    const read = recordCurrencyReadField(def);
    const unitKey = read?.field ?? quantityUnitReadField(unitBearing);
    // A parent's currency is on the expanded parent; a bare id says nothing.
    const known = unitKey !== undefined && (read?.expand
      ? filled.every((row) => row[unitKey] == null || typeof row[unitKey] === 'object') && carried(filled, unitKey)
      : carried(filled, unitKey));
    if (!known) return cannotTotal(field, `the records do not say which currency or unit each amount is in ('${unitKey}').`);
  }

  const groups = new Map<string | undefined, Row[]>();
  for (const row of filled) {
    const unit = isQuantity ? quantityUnitCode(unitBearing, row)
      : recordMeasureUnitField(def) !== undefined ? recordMeasureUnit(def, row) : undefined;
    const group = groups.get(unit);
    if (group) group.push(row);
    else groups.set(unit, [row]);
  }

  return [...groups].map(([unit, group]) => {
    const total = fieldTotal(group, field, def, { tenantCurrency, displayLocale })!;
    if (!isQuantity || unit === undefined) return total.text;
    // A quantity as its own cell writes it, its unit beside the number.
    const resolved = resolveQuantityUnit(unit, unitCatalog ?? {}, group[0], standardUnitLabel?.(unit));
    return formatQuantity(total.value, def as Parameters<typeof formatQuantity>[1], resolved, displayLocale).text;
  }).join(' + ');
}
