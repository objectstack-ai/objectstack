// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The unique rules over a column the table does not have yet, judged by the
 * rows as the schema sync will leave them.
 *
 * `detectManagedDrift` reads the table as it is, so it says nothing of an index
 * keyed on a column that is still to come. Two kinds of new column arrive with
 * values in the rows that are already stored, and both can repeat the key:
 *
 * - one with a declared DEFAULT ({@link emitsDeclaredColumnDefault}): the
 *   database writes the same value into every stored row, so two rows that
 *   agree on the rest of the key collide;
 * - one the sync renames from an earlier column (`planDeclaredRenames`): it
 *   arrives with that column's rows, so they are read under the old name.
 *
 * Any other new column is NULL in every stored row, and a unique index takes
 * any number of those.
 *
 * ⛔ One count, the driver's own probe (`probeNullSafeUniqueDuplicates`), over
 * the key the index will have: an answer that differs from the one the sync
 * gives a moment later is worse than none. Counts only, never a key value.
 */

import { StorageNameMapping } from '@objectstack/spec/system';
import { renamedFromOf } from './declared-rename.js';
import { expectedIndexes, fieldHasColumn, UNIQUE_PROBE_GROUP_LIMIT, type ManagedDriftEntry } from './schema-drift.js';
import { emitsDeclaredColumnDefault } from './sql-driver-schema-sync.js';
import { isMultiValuedColumn, type SqlDriver } from './sql-driver.js';

/** An object's fields and declared indexes, as the drift reading takes them. */
export interface UpcomingObject {
  fields?: Record<string, any>;
  indexes?: any[];
}

/** One unique index the stored rows will break: its key, and how many rows stand in the way. */
export interface UpcomingUniqueConflict {
  /** The index's columns, under the names the sync gives them. */
  columns: string[];
  uniqueConflict: NonNullable<ManagedDriftEntry['uniqueConflict']>;
}

/** The `SqlDriver` members {@link upcomingUniqueConflicts} reads, three of them protected on the class. */
interface UpcomingUniqueConflictsHost {
  count: SqlDriver['count'];
  introspectColumns: SqlDriver['introspectColumns'];
  planDeclaredRenames: SqlDriver['planDeclaredRenames'];
  probeNullSafeUniqueDuplicates: SqlDriver['probeNullSafeUniqueDuplicates'];
  resolveTenantField: SqlDriver['resolveTenantField'];
}

/**
 * The body of `SqlDriver#upcomingUniqueConflicts`. Reads only. `rule` is the
 * declaration that carries the rules asked about (`fields` and `indexes`, as
 * `detectManagedDrift` takes them), `object` the whole object as the sync will
 * find it. Every member is called on the driver itself, so a subclass's own
 * (the remote face's) is the one reached.
 */
export async function upcomingUniqueConflicts(
  driver: SqlDriver,
  rule: UpcomingObject & { name: string },
  object: UpcomingObject,
): Promise<UpcomingUniqueConflict[]> {
  const host = driver as unknown as UpcomingUniqueConflictsHost;
  const table = StorageNameMapping.resolveTableName(rule);
  const fields = object.fields ?? {};
  const physical = new Set((await host.introspectColumns(table)).map((column) => column.name));
  if (physical.size === 0) return [];
  const coming = Object.keys(fields).filter((name) => !physical.has(name) && fieldHasColumn(fields[name]));
  if (coming.length === 0) return [];

  const upcoming = expectedIndexes({
    table,
    fields: rule.fields ?? {},
    tenantField: host.resolveTenantField(table),
    declaredIndexes: rule.indexes,
    physicalColumns: new Set([...physical, ...coming]),
  }).filter((index) => index.unique && !index.columns.every((column) => physical.has(column)));
  if (upcoming.length === 0) return [];

  const oldName = new Map<string, string>();
  if (coming.some((name) => renamedFromOf(fields[name]).length > 0)) {
    for (const { from, to } of (await host.planDeclaredRenames(table, object)).carries) oldName.set(to, from);
  }

  const conflicts: UpcomingUniqueConflict[] = [];
  for (const { columns, nullSafeColumns } of upcoming) {
    // The part of the key that can tell two stored rows apart. A column filled
    // with one value cannot, so it is left out (a folded NULL is one value too); a column of NULLs exempts all.
    const telling: string[] = [];
    let holdsNull = false;
    for (const column of columns) {
      const read = physical.has(column) ? column : oldName.get(column);
      if (read !== undefined) telling.push(read);
      else if (!filledWithOneValue(fields[column]) && !nullSafeColumns?.includes(column)) holdsNull = true;
    }
    if (holdsNull) continue;
    if (telling.length === 0) {
      const rows = await host.count(rule.name);
      if (rows > 1) conflicts.push({ columns, uniqueConflict: { groups: 1, rows, atLeast: false } });
      continue;
    }
    const duplicates = await host.probeNullSafeUniqueDuplicates(table, telling, nullSafeColumns ?? []);
    if (duplicates.length === 0) continue;
    conflicts.push({
      columns,
      uniqueConflict: {
        groups: duplicates.length,
        rows: duplicates.reduce((total, group) => total + group.rows, 0),
        atLeast: duplicates.length >= UNIQUE_PROBE_GROUP_LIMIT,
      },
    });
  }
  return conflicts;
}

/** Whether adding this field's column writes one value into every stored row. */
function filledWithOneValue(field: any): boolean {
  return emitsDeclaredColumnDefault(field) && !isMultiValuedColumn(String(field?.type ?? ''), field);
}
