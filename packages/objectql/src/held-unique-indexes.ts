// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46668] The unique indexes a boot does not add yet, because it may still be
 * refused.
 *
 * ## What was wrong
 *
 * The boot's schema sync runs before the ownership guard judges the database
 * (ADR-0131 D10: the ceremony waits for the columns the sync adds), so a boot
 * the guard refuses has already added every declared index the table lacked. On
 * a database 17.x created, two of them are unique over
 * `sys_metadata_history`: `(event_seq)` and `(type, name, version)`. 17.x
 * numbers both per organization, and the environment's own rows apart from
 * them, so on the way back to 17.x the first save in a second scope repeats a
 * number and is refused. Measured with 17.7.0: with two organizations the
 * second one's save answers 409, and with a single organization the
 * environment's own does.
 *
 * ## The rule
 *
 * A unique index is held back while all of these are true:
 *
 *  - the physical table carries an `organization_id` its object no longer
 *    declares. That is the shape the guard refuses and the ceremony ends, by
 *    dropping the column once the rows are unique without it;
 *  - the database has no ownership marker of this release's shape;
 *  - no unique index over the same columns stands there already.
 *
 * What is held back is built at `kernel:ready`, which a refused boot never
 * reaches. A host that composes no guard gets there and builds it then, and
 * after the ceremony the column is gone, so nothing is held back. A one-shot
 * CLI boot (`runPlatformMigrations: false`) composes no guard either, but it
 * serves nothing and can run before the first served boot, so it builds none:
 * `os migrate security-catalog-overlays --apply` is the upgrade guide's first
 * step, ahead of the start that is refused.
 *
 * Columns, tables and plain indexes are never held back: they refuse no row,
 * and the ceremony needs the columns. Nor is a field's own `unique`, which the
 * driver scopes by itself. An index an earlier refused boot already added is
 * left where it is.
 *
 * A database with no such column costs one catalog statement.
 */

import type { ServiceObject } from '@objectstack/spec/data';
import { dialectOfDriver } from '@objectstack/metadata-core';

const RETIRED_COLUMN = 'organization_id';

type Dialect = 'sqlite' | 'postgres' | 'mysql';
type SyncEntry = { obj: ServiceObject; tableName: string };
type DeclaredIndex = NonNullable<ServiceObject['indexes']>[number];

interface CatalogDriver {
  dialectName?: unknown;
  config?: { client?: unknown };
  schemaDdlDeferred?: unknown;
  execute?: (sql: string, params?: unknown[]) => Promise<unknown>;
}

/** The tables that carry the retired column. */
const TABLES_SQL: Record<Dialect, string> = {
  sqlite:
    `SELECT m.name AS table_name FROM sqlite_master m JOIN pragma_table_info(m.name) c ` +
    `WHERE m.type = 'table' AND c.name = '${RETIRED_COLUMN}'`,
  postgres:
    `SELECT table_name AS table_name FROM information_schema.columns ` +
    `WHERE table_schema = ANY (current_schemas(false)) AND column_name = '${RETIRED_COLUMN}'`,
  mysql:
    `SELECT table_name AS table_name FROM information_schema.columns ` +
    `WHERE table_schema = DATABASE() AND column_name = '${RETIRED_COLUMN}'`,
};

/** Every key column of every unique index over the whole table, in key order within its index. */
const UNIQUE_KEYS_SQL: Record<Dialect, string> = {
  sqlite:
    `SELECT m.name AS table_name, i.name AS index_name, k.name AS column_name FROM sqlite_master m ` +
    `JOIN pragma_index_list(m.name) i JOIN pragma_index_info(i.name) k ` +
    `WHERE m.type = 'table' AND i."unique" = 1 AND i.partial = 0 ORDER BY m.name, i.name, k.seqno`,
  postgres:
    `SELECT t.relname AS table_name, c.relname AS index_name, a.attname AS column_name FROM pg_index x ` +
    `JOIN pg_class t ON t.oid = x.indrelid JOIN pg_class c ON c.oid = x.indexrelid ` +
    `JOIN pg_namespace n ON n.oid = t.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid ` +
    `WHERE x.indisunique AND x.indisvalid AND x.indpred IS NULL AND n.nspname = ANY (current_schemas(false)) ORDER BY t.relname, c.relname, a.attnum`,
  mysql:
    `SELECT table_name AS table_name, index_name AS index_name, column_name AS column_name ` +
    `FROM information_schema.statistics WHERE table_schema = DATABASE() AND non_unique = 0 ` +
    `ORDER BY table_name, index_name, seq_in_index`,
};

/** The rows of a raw `execute`, whatever shape the dialect hands back. */
function rowsOf(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return (Array.isArray(result[0]) ? result[0] : result) as Record<string, unknown>[];
  const rows = (result as { rows?: unknown } | null)?.rows;
  if (Array.isArray(rows)) return rows as Record<string, unknown>[];
  throw new Error('the driver answered a catalog read with no rows');
}

/** Every truthy `unique` is a scope word, or a stored `true` from before the words. */
const uniqueIndexesOf = (obj: ServiceObject): DeclaredIndex[] =>
  (Array.isArray(obj.indexes) ? obj.indexes : []).filter((i) => !!i?.unique);

const keyOf = (table: string, columns: readonly string[]): string => JSON.stringify([table, ...columns]);

/** `table` → the keys its unique indexes hold, each as {@link keyOf} spells it. */
async function uniqueKeysOf(driver: CatalogDriver, dialect: Dialect): Promise<Set<string>> {
  const byIndex = new Map<string, { table: string; columns: string[] }>();
  for (const row of rowsOf(await driver.execute!(UNIQUE_KEYS_SQL[dialect]))) {
    const table = String(row.table_name);
    const id = JSON.stringify([table, row.index_name]);
    const index = byIndex.get(id) ?? { table, columns: [] };
    index.columns.push(String(row.column_name));
    byIndex.set(id, index);
  }
  return new Set([...byIndex.values()].map((i) => keyOf(i.table, i.columns)));
}

export class HeldUniqueIndexes {
  private readonly held = new Set<string>();
  private bootWentOn = false;

  constructor(private readonly isCertified: () => Promise<boolean>) {}

  /**
   * `entries` as the driver should sync them now: the same ones, with the
   * unique indexes the module doc's rule holds back left out of a copy.
   *
   * A catalog that cannot be read holds every candidate back: `kernel:ready`
   * builds them, so a wrong guess costs time, while building on a guess is the
   * fault this module is about.
   */
  async withhold(driver: unknown, entries: readonly SyncEntry[]): Promise<SyncEntry[]> {
    const same = [...entries];
    if (this.bootWentOn) return same;
    const d = driver as CatalogDriver;
    // DDL held back whole (`os migrate plan` / `apply`): an operator's act, and
    // the plan it prints has to show every index.
    if (d.schemaDdlDeferred === true || typeof d.execute !== 'function') return same;
    const dialect = dialectOfDriver(d);
    if (dialect === 'none' || dialect === 'unresolved') return same;
    const candidates = entries.filter(
      ({ obj }) => !Object.prototype.hasOwnProperty.call(obj.fields ?? {}, RETIRED_COLUMN) && uniqueIndexesOf(obj).length > 0,
    );
    if (candidates.length === 0) return same;

    let legacy: Set<string> | undefined;
    let standing = new Set<string>();
    try {
      legacy = new Set(rowsOf(await d.execute(TABLES_SQL[dialect])).map((r) => String(r.table_name)));
      if (!candidates.some((c) => legacy!.has(c.tableName))) return same;
      if (await this.isCertified()) return same;
      standing = await uniqueKeysOf(d, dialect);
    } catch {
      // Unread: hold back what could not be judged (the docblock above).
    }

    const waiting = new Set(candidates.filter((c) => !legacy || legacy.has(c.tableName)));
    return entries.map((entry) => {
      if (!waiting.has(entry)) return entry;
      const hold = new Set(
        uniqueIndexesOf(entry.obj).filter((i) => !standing.has(keyOf(entry.tableName, i.fields as string[]))),
      );
      if (hold.size === 0) return entry;
      this.held.add(entry.obj.name);
      return { ...entry, obj: { ...entry.obj, indexes: entry.obj.indexes!.filter((i) => !hold.has(i)) } };
    });
  }

  /** The boot went on: nothing is held back from here, and these objects are owed a full sync. */
  release(): string[] {
    this.bootWentOn = true;
    const owed = [...this.held];
    this.held.clear();
    return owed;
  }
}
