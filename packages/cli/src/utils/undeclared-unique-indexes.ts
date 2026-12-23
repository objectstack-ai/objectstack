// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43090] The UNIQUE indexes no metadata declares, as `os migrate plan` lists
 * them.
 *
 * An app declares a UNIQUE index under its own `name`; the app is removed or
 * changed, and the index stays. The drift report offers to drop only indexes
 * with a generated name, so the plan said "nothing to migrate" while the index
 * went on refusing rows with no message that named it.
 *
 * ## ⛔ A list, never drift
 *
 * The database does not record who created an index, and an operator may have
 * made this one on purpose. So each is named with the statement that removes it,
 * for a person to run: nothing here is an entry `os migrate apply` could take,
 * the change count does not move, and neither does the exit code. The same
 * reason `unmanaged-tables.ts` proposes no drop for a table.
 *
 * ## "Could not look" is never "none"
 *
 * A failed read, and a composition that is not the one the deployment serves,
 * answer {@link UndeclaredUniqueIndexesUnreadable}. The second matters because
 * the section tells a person what they may drop by hand: against a partial
 * object set, an index a declaration this plan never loaded still wants would
 * be listed.
 */

import type { UndeclaredUniqueIndex } from '@objectstack/driver-sql';
import type { SchemaMigrationComposition } from './schema-migration-plugins.js';

export interface UndeclaredUniqueIndexFinding extends UndeclaredUniqueIndex {
  /** Which database holds it, when it is not the primary. */
  database?: string;
}

/** Every table the plan covers was read. `indexes: []` means none is undeclared. */
export interface UndeclaredUniqueIndexesRead {
  status: 'read';
  indexes: UndeclaredUniqueIndexFinding[];
}

/** The read gave no answer. ⛔ Never to be rendered as "none found". */
export interface UndeclaredUniqueIndexesUnreadable {
  status: 'unreadable';
  detail: string;
}

export type UndeclaredUniqueIndexesReport = UndeclaredUniqueIndexesRead | UndeclaredUniqueIndexesUnreadable;

/**
 * Read every planned driver's list. Never throws: the section informs, and must
 * not turn a working plan into a failing one. One driver that cannot be read
 * makes the report `unreadable`, since a `read` answer covers every database.
 *
 * @param drivers every driver the plan composed, the primary first. Two drivers
 *   on one file each manage their own objects, so neither may be left out.
 * @param databaseOf how the plan names a driver's database.
 * @param read `readUndeclaredUniqueIndexes` of `@objectstack/driver-sql`, which
 *   the command loads lazily.
 */
export async function collectUndeclaredUniqueIndexes<D>(opts: {
  drivers: readonly D[];
  databaseOf: (driver: D) => string | null;
  composition: Pick<SchemaMigrationComposition, 'servedBoot'>;
  read: (driver: D) => Promise<UndeclaredUniqueIndex[]>;
}): Promise<UndeclaredUniqueIndexesReport> {
  if (!opts.composition.servedBoot.mirrored) {
    return {
      status: 'unreadable',
      detail: 'this plan did not compose the object set the deployment serves, so which indexes are declared is not known',
    };
  }
  if (opts.drivers.length === 0) return { status: 'unreadable', detail: 'the plan holds no SQL driver, so no index was read' };
  const primary = opts.databaseOf(opts.drivers[0]!);
  const indexes: UndeclaredUniqueIndexFinding[] = [];
  for (const driver of opts.drivers) {
    const name = opts.databaseOf(driver);
    const database = name !== null && name !== primary ? name : undefined;
    try {
      for (const index of await opts.read(driver)) indexes.push({ ...index, ...(database ? { database } : {}) });
    } catch (error: unknown) {
      const detail = `the index read failed: ${error instanceof Error ? error.message : String(error)}`;
      return { status: 'unreadable', detail: database ? `${database}: ${detail}` : detail };
    }
  }
  return { status: 'read', indexes };
}

/** How many undeclared UNIQUE indexes the report names; 0 when it could not read. */
export function undeclaredUniqueIndexCount(report: UndeclaredUniqueIndexesReport): number {
  return report.status === 'read' ? report.indexes.length : 0;
}

/** The section as `os migrate plan` prints it, or `[]` when it read and found none. */
export function renderUndeclaredUniqueIndexes(report: UndeclaredUniqueIndexesReport): string[] {
  if (report.status === 'unreadable') return [`Undeclared UNIQUE index check did not run: ${report.detail}.`];
  if (report.indexes.length === 0) return [];
  return [
    `${report.indexes.length} UNIQUE index(es) in the database are declared by no metadata. `
      + 'Each one refuses rows that repeat its columns:',
    ...report.indexes.flatMap((i) => [
      `  • ${i.database ? `${i.database}: ` : ''}${i.table} [${i.indexName}] ${i.definition}`,
      `      ${i.dropStatement ?? 'no single statement removes it: it is part of the table\'s own definition'}`,
    ]),
    'ObjectStack cannot tell who created them, so this plan proposes no change for them. If you made one, leave it. '
      + 'If an app you removed or changed declared it, drop it by hand with the statement under it.',
  ];
}
