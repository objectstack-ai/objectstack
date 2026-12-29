/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What a paste into a range, or clearing one, writes (objectstack#45404): each
 * covered cell judged on its own, as a paste on one cell is, and gathered into
 * one change per record. A cell that cannot take its value is left out with
 * the reason and never stops the others.
 */
import type { TableColumn } from '@object-ui/types';
import type { GridCellFacts } from '../../context/gridCellSelection';
import type { ClipboardCell } from './dataTableCellClipboard';
import { defaultValueFromText } from './dataTableCellSelection';

/** One covered cell: the record's row, its column, and what goes in (`null`: it is cleared). */
export interface RangeWriteCell<K> {
  rowKey: K;
  row: any;
  column: TableColumn;
  source: ClipboardCell | null;
}

/** The table's own readings of a cell. */
export interface RangeWriteReader {
  factsOf: (row: any, column: TableColumn) => GridCellFacts | null;
  /** Whether the table itself lets the cell be edited; the host's own reason is in its facts. */
  editable: (row: any, column: TableColumn) => boolean;
  /** What the cell holds, a value still being saved included. */
  valueOf: (row: any, column: TableColumn) => unknown;
  sameValue: (a: unknown, b: unknown) => boolean;
  t: (key: string) => string;
}

export interface GatheredRangeWrite<K> {
  rows: Array<{ rowKey: K; row: any; changes: Record<string, unknown> }>;
  skipped: Array<{ rowKey: K; row: any; columnKey: string; reason: string }>;
  /** Covered columns no record's cell can be edited in: named once, not marked cell by cell. */
  readOnlyColumns: string[];
}

/**
 * The value a clipboard cell writes into one cell of the table, or the reason
 * it writes none; the one-cell paste reads it here too. `source` is `null`
 * where the cell is cleared, as an empty clipboard cell clears it.
 */
export function readClipboardCell(
  column: TableColumn,
  facts: GridCellFacts | null,
  source: ClipboardCell | null,
  t: (key: string) => string,
): { value: unknown } | { reason: string } {
  if (source === null || (source.text.trim() === '' && source.token === undefined)) {
    if (facts?.toggles ?? column.type === 'boolean') return { reason: t('table.cellHasNoEmpty') };
    return facts?.clearRefusal ? { reason: facts.clearRefusal } : { value: null };
  }
  const named = source.token === undefined ? undefined : facts?.fromToken?.(source.token);
  const value = named !== undefined ? named
    : facts?.fromText ? facts.fromText(source.text) : defaultValueFromText(column, source.text);
  if (value === undefined) return { reason: facts?.textRefusal || t('table.pasteNotValue') };
  const reason = facts?.validate?.(value);
  return reason ? { reason } : { value };
}

export function gatherRangeWrite<K>(cells: Iterable<RangeWriteCell<K>>, reader: RangeWriteReader): GatheredRangeWrite<K> {
  const rows = new Map<K, GatheredRangeWrite<K>['rows'][number]>();
  const skipped: GatheredRangeWrite<K>['skipped'] = [];
  const readOnlyColumns = new Set<string>();
  for (const { rowKey, row, column, source } of cells) {
    const columnKey = column.accessorKey;
    const facts = reader.factsOf(row, column);
    if (column.editable === false || column.masked || facts?.readOnlyColumn) {
      readOnlyColumns.add(columnKey);
      continue;
    }
    const readOnly = facts?.readOnlyReason || (reader.editable(row, column) ? null : reader.t('table.cellReadOnly'));
    const read = readOnly ? { reason: readOnly } : readClipboardCell(column, facts, source, reader.t);
    if ('reason' in read) {
      skipped.push({ rowKey, row, columnKey, reason: read.reason });
      continue;
    }
    // A record already named by the copied token is the value the cell holds.
    const holds = reader.valueOf(row, column);
    if ((source?.token !== undefined && facts?.toToken?.(holds) === source.token) || reader.sameValue(read.value, holds)) continue;
    const held = rows.get(rowKey);
    if (held) held.changes[columnKey] = read.value;
    else rows.set(rowKey, { rowKey, row, changes: { [columnKey]: read.value } });
  }
  return { rows: Array.from(rows.values()), skipped, readOnlyColumns: Array.from(readOnlyColumns) };
}
