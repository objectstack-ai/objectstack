// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45343] The part of the boot's `[schema-drift]` report that waits while a
 * host says the declared fields are not complete yet.
 *
 * A served boot syncs the schema in the start phase and registers the apps
 * INSTALLED on the deployment later, on `kernel:ready`. Until then a column or
 * an index such an app adds to another app's table is declared by nothing, and
 * the line about it advises dropping data in use. So a host that will register
 * more opens a hold, and the sync puts exactly those entries in it
 * ({@link isUndeclaredEntry}); every other entry is reported at once, as ever.
 * The host reports the held ones when every app is registered, through the same
 * driver code. With no hold open, which is every host but `os serve` over a
 * deployment with installed apps, nothing waits.
 *
 * ⚠️ The hold is an internal arrangement between this package and the CLI
 * (`packages/cli/src/utils/served-drift-report.ts`), not an API: it is reached
 * through one process-wide symbol, which also makes an ESM and a CJS copy of
 * this package read the same one. The two declarations of its shape change
 * together, and `installed-app-drift-report-45343.integration.test.ts` in the
 * CLI goes red when they part.
 */

import type { ManagedDriftEntry } from './schema-drift.js';

const HOLD_KEY = Symbol.for('objectstack.driverSql.heldDriftReport');

/** What one table's latest sync left for the host to report. */
export interface HeldDriftTable {
  readonly entries: readonly ManagedDriftEntry[];
  /** Report these entries as the sync would have, each once per driver. */
  report(entries: readonly ManagedDriftEntry[]): Promise<void>;
  /** Report `entry` with this text in place of its own, once per driver. */
  say(entry: ManagedDriftEntry, text: string): void;
}

/** Per driver (by the identity of its own warned-set), its tables by name. */
export type DriftReportHold = Map<object, Map<string, HeldDriftTable>>;

function openHold(): DriftReportHold | undefined {
  return (globalThis as Record<symbol, unknown>)[HOLD_KEY] as DriftReportHold | undefined;
}

/**
 * A column or index the database has and no declaration explains: the entries a
 * package that registers later can turn out to declare. An index the platform
 * itself retired is `safe`, and no app declares it.
 */
function isUndeclaredEntry(d: ManagedDriftEntry): boolean {
  return d.category === 'destructive' && (d.op.type === 'drop_column' || d.op.type === 'drop_index');
}

/**
 * Keep back what has to wait, and return the rest. A later sync of the same
 * table replaces what an earlier one held, so what the host finds is each
 * table's latest reading: call this for a table with no drift too.
 */
export function holdUndeclared(
  driver: object,
  table: string,
  drift: ManagedDriftEntry[],
  reporting: Pick<HeldDriftTable, 'report' | 'say'>,
): ManagedDriftEntry[] {
  const hold = openHold();
  if (!hold) return drift;
  const tables = hold.get(driver) ?? new Map<string, HeldDriftTable>();
  hold.set(driver, tables);
  tables.set(table, { entries: drift.filter(isUndeclaredEntry), ...reporting });
  return drift.filter((d) => !isUndeclaredEntry(d));
}
