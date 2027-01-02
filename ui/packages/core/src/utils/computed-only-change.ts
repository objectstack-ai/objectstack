/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A save refused only because a total of the record was worked out again
 * (objectstack#48347).
 *
 * The server writes a roll-up summary on the parent whenever a child is saved,
 * and that write moves the parent's `updated_at`: the version a save is
 * compared with. So a person who edits an order while somebody adds a line to
 * it is refused `409 CONCURRENT_UPDATE`, though nobody changed the order. The
 * `409` carries the record as it is stored now. Where it differs from the
 * record the person read in totals alone, the save goes out again on the
 * version the `409` names, and nobody is asked.
 *
 * Every other difference is a change a person or the app made, and the refusal
 * stands. So it does wherever the two records cannot prove the opposite. What
 * this cannot see is a change of a field the reader may not read: neither
 * record carries it.
 */

import { declaredUserMessage } from './declared-user-message.js';
import { isExpandableFieldType } from './expand-fields.js';
import { isExpressionComputedField } from './expression-computed-field.js';

type Row = Record<string, unknown>;

/** Columns every write stamps. */
const STAMPS: ReadonlySet<string> = new Set(['updated_at', 'updated_by']);

/** Types whose stored id may be read back as the file it names. */
const FILE_TYPES: ReadonlySet<string> = new Set(['file', 'image', 'avatar', 'video', 'audio']);

/**
 * How often one save follows a total that moves again. Each time needs another
 * child saved between the refusal and the next write; after that the person is
 * asked, as before.
 */
const TOTALS_FOLLOWED = 3;

const isRow = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value);
const typeOf = (def: unknown): string => String((isRow(def) && def.type) || '');
const isTotal = (def: unknown): boolean => typeOf(def) === 'summary';
const isComputed = (def: unknown): boolean => isTotal(def) || typeOf(def) === 'formula' || isExpressionComputedField(def);

/**
 * The fields the engine writes beside an amount (ADR-0144 D5): its value in
 * the home currency and the rate that took, which follow an amount over a
 * total. Both are declared `readonly`, and one that is not is a person's too.
 */
function homeAmountFields(fields: Row): ReadonlySet<string> {
  const names = Object.values(fields).flatMap((def) => {
    const config = isRow(def) && isRow(def.currencyConfig) ? def.currencyConfig : undefined;
    return config?.currencyMode === 'record' && isRow(config.homeAmount) ? [config.homeAmount.field, config.homeAmount.rateField] : [];
  });
  return new Set(names.filter((name): name is string => {
    const def = typeof name === 'string' ? fields[name] : undefined;
    return isRow(def) && def.readonly === true;
  }));
}

/** One spelling for two reads of a value: a reference or a file is its id, and the blanks are one. */
function comparable(value: unknown, byId: boolean): unknown {
  if (value === undefined || value === null || value === '') return null;
  if (value instanceof Date) return value.toISOString();
  if (!byId) return value;
  if (Array.isArray(value)) return value.map((entry) => comparable(entry, true));
  return isRow(value) ? value.id ?? value : value;
}

function sameValue(a: unknown, b: unknown, def: unknown): boolean {
  const byId = isExpandableFieldType(def) || FILE_TYPES.has(typeOf(def));
  return JSON.stringify(comparable(a, byId)) === JSON.stringify(comparable(b, byId));
}

/**
 * Do `read` and `now`, one record at two versions, differ in a total and in
 * nothing a person or the app writes? Formulas, stored expressions and stored
 * home amounts may differ too, since they follow the total. `false` wherever that is not
 * certain: a field only one of the two carries, or a last write made by a
 * person (the server stamps `updated_by: null` when it works a total out).
 */
export function onlyTotalsMoved(read: unknown, now: unknown, fields: unknown): boolean {
  if (!isRow(read) || !isRow(now) || !isRow(fields)) return false;
  if (now.updated_by !== undefined && now.updated_by !== null) return false;
  const homeAmounts = homeAmountFields(fields);
  let totalMoved = false;
  for (const name of new Set([...Object.keys(read), ...Object.keys(now)])) {
    if (STAMPS.has(name)) continue;
    const def = Object.prototype.hasOwnProperty.call(fields, name) ? fields[name] : undefined;
    if (isComputed(def) || homeAmounts.has(name)) {
      totalMoved ||= isTotal(def) && name in read && name in now && !sameValue(read[name], now[name], def);
    } else if (!(name in read) || !(name in now) || !sameValue(read[name], now[name], def)) {
      return false;
    }
  }
  return totalMoved;
}

/**
 * The version to send a refused save on again, when `error` is a
 * `409 CONCURRENT_UPDATE` that only a total brought about; else `undefined`.
 * A `409` an author wrote a message for is never that one. The version and the
 * record are read where each producer puts them: on the error (the adapter's
 * `ConcurrentUpdateError`) or in its `details` (a refused batch).
 */
export async function versionPastMovedTotals(
  error: unknown,
  read: unknown,
  loadFields: () => unknown,
): Promise<string | undefined> {
  if (!isRow(error) || (error.code !== 'CONCURRENT_UPDATE' && error.name !== 'ConcurrentUpdateError')) return undefined;
  const details = isRow(error.details) ? error.details : undefined;
  const version = error.currentVersion ?? details?.currentVersion;
  const now = error.currentRecord ?? details?.currentRecord;
  if (typeof version !== 'string' || !version || !isRow(now) || !isRow(read) || declaredUserMessage(error) !== null) return undefined;
  try {
    return onlyTotalsMoved(read, now, await loadFields()) ? version : undefined;
  } catch {
    return undefined; // The fields are not known, so neither is what changed.
  }
}

/** How a guarded write follows totals that move: {@link writePastMovedTotals}. */
export interface PastMovedTotals<T> {
  /** One attempt, guarded by `version` where there is one. */
  write: (version: string | undefined) => Promise<T>;
  /** The version the record was read at. */
  version: string | undefined;
  /** The record as it was read. */
  read: unknown;
  /** The object's field definitions, by name. */
  loadFields: () => unknown;
}

/**
 * A guarded write of one record that a moved total does not refuse. Any other
 * refusal is thrown as it came, and so is every one where `read` is not the
 * record at `version`: what changed between the two would go unsaid.
 */
export async function writePastMovedTotals<T>({ write, version, read, loadFields }: PastMovedTotals<T>): Promise<T> {
  const atVersion = version !== undefined && isRow(read) && read.updated_at === version;
  let guard = version;
  for (let followed = 0; ; followed++) {
    try {
      return await write(guard);
    } catch (error) {
      const next = atVersion && followed < TOTALS_FOLLOWED ? await versionPastMovedTotals(error, read, loadFields) : undefined;
      if (next === undefined) throw error;
      guard = next;
    }
  }
}
