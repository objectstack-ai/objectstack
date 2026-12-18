/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * Whether a served audit row arrived without the details its action records,
 * so a surface can say "Details not shown for now" instead of drawing an empty
 * line or dropping the row.
 *
 * Read from the served row alone: no API or protocol member says it. The
 * server's field redaction (plugin-audit) DELETES the value-bearing columns of
 * a row it serves without them, and a column the writer stored empty arrives
 * as `null`. So the question is PRESENCE, never truthiness:
 *
 *  - a `sys_audit_log` row of a record write (`create` / `update` / `delete`,
 *    the keys of the spec's `RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES`) is
 *    withheld when every value column its action records is absent: `new_value`
 *    for a create, `old_value` for a delete, both for an update. A column that
 *    is present, `null` or an emptied object included, is the row as served
 *    and says nothing here;
 *  - a `sys_activity` row of the type such a write records (`created` /
 *    `updated` / `deleted`, the same constant's values) is withheld when both
 *    its `summary` and its `metadata` are absent.
 *
 * A row of any other action records no values this reads, and is never
 * withheld. The notice says only that the details are not shown, never why.
 */

import { RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES } from '@objectstack/spec/browser-safe';

type LedgerWriteAction = keyof typeof RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES;

/** The value columns each record-write action records on its ledger row. */
const LEDGER_VALUE_COLUMNS: Readonly<Record<LedgerWriteAction, readonly ('old_value' | 'new_value')[]>> = {
  create: ['new_value'],
  update: ['old_value', 'new_value'],
  delete: ['old_value'],
};

/** The activity types a record write records. */
const RECORD_WRITE_ACTIVITY_TYPES: ReadonlySet<string> = new Set(Object.values(RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES));

const isObjectRow = (row: unknown): row is Record<string, unknown> =>
  typeof row === 'object' && row !== null && !Array.isArray(row);

/** Whether `row` carries `key` at all: a `null` value is present, a missing key is not. */
const has = (row: Record<string, unknown>, key: string): boolean => row[key] !== undefined;

/**
 * Whether a served `sys_audit_log` row is a record write whose recorded values
 * were not served (see the module header).
 */
export function auditRowDetailsWithheld(row: unknown): boolean {
  if (!isObjectRow(row) || typeof row.action !== 'string') return false;
  if (!Object.prototype.hasOwnProperty.call(LEDGER_VALUE_COLUMNS, row.action)) return false;
  const columns = LEDGER_VALUE_COLUMNS[row.action as LedgerWriteAction];
  return columns.every((column) => !has(row, column));
}

/**
 * Whether a served `sys_activity` row is a record write's row whose recorded
 * details were not served (see the module header).
 */
export function activityRowDetailsWithheld(row: unknown): boolean {
  if (!isObjectRow(row) || typeof row.type !== 'string') return false;
  if (!RECORD_WRITE_ACTIVITY_TYPES.has(row.type)) return false;
  return !has(row, 'summary') && !has(row, 'metadata');
}
