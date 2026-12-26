// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What an insert reports about a stored `expression` that reads the record
 * number (#45037).
 *
 * An insert computes its stored expressions three times: before the
 * `beforeInsert` hooks, over the final row, and once more over each row whose
 * number was issued ({@link storedExpressionsReading}, #25073). The first
 * reports nothing (a hook may still fill an input, #45533). In the second the
 * number does not exist yet, so an expression that reads it faults, and that
 * fault says nothing about the value the row stores. Reported, it said the
 * field reads null beside a row that holds the right value, and it used up
 * the one report the field gets per engine instance, so a later real fault on
 * it was never said.
 *
 * Judged per ROW, by whether the row still waits for a number. A row that
 * arrives with its number (a system writer's, an import's) is never computed
 * a third time, so its fault over the final row is the last one and is
 * reported there. Once a number is on the row the same sink reports, so no
 * pass has to say which one it is.
 *
 * A driver that issues the number only inside `create()` never puts it on the
 * row the engine computes over: nothing is reported here for its readers, and
 * `warnAutonumberReadersUnserved` says what they store, at `error`.
 */

import type { FormulaPlanEntry } from './engine-top-level.js';
import { autonumberFieldNames, storedExpressionsReading } from './engine-top-level.js';
import type { FormulaFaultSink } from './engine-top-level.js';

/** Does this row still wait for a record number? Empty as the issuers read it: `applyAutonumbers`, `IDataDriver.issueAutonumbers`. */
export function awaitsRecordNumber(numbers: ReadonlySet<string>, row: Readonly<Record<string, unknown>>): boolean {
  return [...numbers].some((name) => row[name] === undefined || row[name] === null || row[name] === '');
}

/** `report`, without the faults of the plan's record-number readers on a row that still waits for a number. */
export function withoutAwaitedNumberFaults(
  report: FormulaFaultSink,
  plan: FormulaPlanEntry[],
  schema: unknown,
): FormulaFaultSink {
  const numbers = autonumberFieldNames(schema);
  const readers = new Set(storedExpressionsReading(plan, numbers).map((entry) => entry.name));
  if (readers.size === 0) return report;
  return (field, error, row) => {
    if (readers.has(field) && awaitsRecordNumber(numbers, row)) return;
    report(field, error, row);
  };
}
