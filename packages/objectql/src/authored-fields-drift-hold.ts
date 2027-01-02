// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46638] The boot's `[schema-drift]` report, until the fields saved in Studio
 * are known.
 *
 * `ObjectQLPlugin.start()` syncs the schema, reads `sys_metadata`, and syncs
 * again what that changed. The SQL driver reports a column no metadata declares
 * from the first of the two, so every start named the columns of the fields
 * people had added in Studio, with the command that drops them.
 *
 * While this is open, such a finding waits in the driver
 * (`held-drift-report.ts` in `@objectstack/driver-sql`), where the second sync
 * of a table replaces what the first one found. {@link settle} then has it
 * reported. Where the saved fields could not be read, or the table's second sync
 * failed, nobody knows what uses the column: the line says so and advises to
 * keep it.
 *
 * ⚠️ An internal arrangement with that package, not an API: it is reached
 * through the driver's `driftWarned` set, by name. A driver without one reports
 * nothing of the kind and is left alone. Change both sides together.
 */

const AUTHORED_FIELDS_KEY = Symbol.for('objectstack.driverSql.authoredFieldsHold');

type HeldTables = Map<string, { report(): Promise<void>; keep(because: string): void }>;
type Marked = Record<symbol, HeldTables | undefined>;

/**
 * Whether the changes saved in Studio are in the registry now: all of them, not
 * all of them (the store or a row could not be read), or this kernel does not
 * read them and there are some.
 */
export type SavedChangesReading = 'read' | 'failed' | 'not-asked';

const WHY_KEEP: Record<Exclude<SavedChangesReading, 'read'> | 'sync-failed' | 'not-served', string> = {
  failed: 'this start could not read all the changes saved in Studio (the log above says why), and a field added there may use it.',
  'not-asked': 'this run does not read the changes saved in Studio, and a field added there may use it.',
  'sync-failed': 'the schema sync of this table failed (the log above says why), and a field added in Studio may use it.',
  'not-served': 'an earlier release saved fields on this object in a record that no longer takes effect, and this may belong to one of '
    + 'them. "os migrate plan" names those fields and how to use them again.',
};

export class AuthoredFieldsDriftHold {
  private readonly held = new Map<Marked, HeldTables>();
  private readonly failedTables = new Set<string>();

  /** Mark these drivers. One that another boot has marked already stays that boot's. */
  constructor(drivers: Iterable<unknown>) {
    for (const driver of drivers) {
      const mark = (driver as { driftWarned?: unknown } | undefined)?.driftWarned as Marked | undefined;
      if (typeof mark !== 'object' || mark === null || mark[AUTHORED_FIELDS_KEY]) continue;
      const tables: HeldTables = new Map();
      mark[AUTHORED_FIELDS_KEY] = tables;
      this.held.set(mark, tables);
    }
  }

  /** A sync pass could not finish this table, so what is held for it is an earlier reading. */
  syncFailed(table: string): void {
    this.failedTables.add(table);
  }

  /** The second pass starts: it asks again for every table the first one failed on. */
  secondPass(): void {
    this.failedTables.clear();
  }

  /**
   * Report what is still held, as a drop or, where the saved fields are not
   * known, as something to keep. `notServed`: the tables with a field that only
   * a saved record no read serves declares.
   */
  async settle(saved: SavedChangesReading, notServed: ReadonlySet<string> = new Set()): Promise<void> {
    const held = [...this.held.values()];
    this.release();
    for (const [table, findings] of held.flatMap((tables) => [...tables])) {
      if (saved !== 'read') findings.keep(WHY_KEEP[saved]);
      else if (this.failedTables.has(table)) findings.keep(WHY_KEEP['sync-failed']);
      else if (notServed.has(table)) findings.keep(WHY_KEEP['not-served']);
      else await findings.report();
    }
  }

  /** Take the marks off. A boot that stops before {@link settle} leaves none behind. */
  release(): void {
    for (const mark of this.held.keys()) delete mark[AUTHORED_FIELDS_KEY];
    this.held.clear();
  }
}
