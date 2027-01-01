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
 *
 * ## [#46638] The engine's own wait, before the host's
 *
 * A boot syncs the schema twice: the first pass creates `sys_metadata`, and only
 * then are the fields people saved in Studio read from it. The first pass
 * therefore found their columns declared by nothing. `ObjectQLPlugin` marks each
 * driver for the time between ({@link AuthoredFieldsHold}), on every host and
 * with no app installed. Both waits can be open: what the engine releases goes to
 * the host's hold when there is one. The mark is on the driver's own warned-set,
 * never process-wide, because several kernels can boot in one process at once.
 * The other declaration of its shape is `authored-fields-drift-hold.ts` in
 * `@objectstack/objectql`; `studio-field-drift-advice-46638.integration.test.ts`
 * in the runtime package goes red when they part.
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

/** The property the engine sets on a driver's warned-set while saved fields are not read yet. */
const AUTHORED_FIELDS_KEY = Symbol.for('objectstack.driverSql.authoredFieldsHold');

/** One driver's tables by name, each with the two ways the engine can settle it. */
export type AuthoredFieldsHold = Map<string, {
  /** The saved fields are known: report what the table's latest sync still could not explain. */
  report(): Promise<void>;
  /** They are not known: name each finding with this reason to keep it, and no drop. */
  keep(because: string): void;
}>;

/** How the finding on an undeclared column or index ends: the command this report must not give while unsure. */
const DROP_REMEDY = ' — "os migrate apply --allow-destructive" to drop it.';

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

type Reporting = Pick<HeldDriftTable, 'report' | 'say'>;

/** Put the undeclared entries in the host's hold, when one is open, and return the rest. */
function holdForHost(driver: object, table: string, drift: readonly ManagedDriftEntry[], reporting: Reporting): readonly ManagedDriftEntry[] {
  const hold = openHold();
  if (!hold) return drift;
  const tables = hold.get(driver) ?? new Map<string, HeldDriftTable>();
  hold.set(driver, tables);
  tables.set(table, { entries: drift.filter(isUndeclaredEntry), ...reporting });
  return drift.filter((d) => !isUndeclaredEntry(d));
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
  reporting: Reporting,
): readonly ManagedDriftEntry[] {
  const authored = (driver as Record<symbol, unknown>)[AUTHORED_FIELDS_KEY] as AuthoredFieldsHold | undefined;
  if (!authored) return holdForHost(driver, table, drift, reporting);
  const undeclared = drift.filter(isUndeclaredEntry);
  authored.set(table, {
    report: () => reporting.report(holdForHost(driver, table, undeclared, reporting)),
    keep: (because) => {
      for (const d of undeclared) {
        const finding = d.message.endsWith(DROP_REMEDY) ? d.message.slice(0, -DROP_REMEDY.length) : d.message;
        reporting.say(d, `${finding}. Keep it for now: ${because}`);
      }
    },
  });
  return drift.filter((d) => !isUndeclaredEntry(d));
}
