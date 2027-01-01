// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #47036: what the drift report says of an INVALID index on PostgreSQL.
 *
 * `CREATE INDEX CONCURRENTLY` puts the index in the catalog first and marks it
 * valid last, so one that is INVALID (`pg_index.indisvalid = false`) is either
 *
 *   - LEFT by a build that stopped: no query uses it, and a UNIQUE one does not
 *     hold its rule over the rows that are there. It has to be built again, so
 *     the report lists it as a declared index that is missing; or
 *   - BEING BUILT by another session right now: another replica's start, or an
 *     operator's `psql`. Then nothing is missing and nothing may be dropped, so
 *     the report proposes nothing for it.
 *
 * `introspectIndexes` marks such an index ({@link markInvalidIndexes}), and
 * {@link readInvalidIndexes} turns the marks into what the differ reads and what
 * becomes of its entries. The mark is not on the exported `PhysicalIndex`: every
 * other reader sees an index, as it always has.
 */

import { isManagedIndexName, isRuntimeManagedIndex } from './schema-drift.js';
import type { DriftOp, ManagedDriftEntry, PhysicalIndex } from './schema-drift.js';
import { postgresRelationSpellings } from './sql-driver-introspection-table.js';

type Run = (sql: string, bindings?: readonly unknown[]) => Promise<unknown>;

/** PostgreSQL's `undefined_table`. */
const PG_UNDEFINED_TABLE = '42P01';

/** An INVALID index, as `introspectIndexes` marks it: `'left'` by a build that stopped, or `'building'`. */
interface InvalidMark {
  invalid?: 'left' | 'building';
}

/**
 * The names of the indexes on `table` that some session is building right now.
 *
 * The view shows which index a session builds only to a role that may read that
 * session's statistics. For any other it shows the session alone, so a builder
 * whose index is hidden counts for the table it holds the build's lock on
 * (`pg_locks` is open to every role).
 */
export async function indexesBeingBuilt(run: Run, table: string): Promise<Set<string>> {
  let res: any;
  try {
    res = await run(
      `select c.relname as name
         from pg_index i
         join pg_class c on c.oid = i.indexrelid
        where i.indrelid = coalesce(to_regclass(?), to_regclass(?))
          and not i.indisvalid
          and exists (
            select 1 from pg_stat_progress_create_index p
             where p.datid = (select oid from pg_database where datname = current_database())
               and (p.index_relid = i.indexrelid
                 or (p.index_relid is null and exists (
                   select 1 from pg_locks l
                    where l.pid = p.pid and l.database = p.datid and l.relation = i.indrelid
                      and l.mode = 'ShareUpdateExclusiveLock' and l.granted))))`,
      postgresRelationSpellings(table),
    );
  } catch (e) {
    // PostgreSQL 11 and older have no such view: there a running build cannot
    // be told from a stopped one, and is read as stopped.
    if ((e as { code?: unknown })?.code === PG_UNDEFINED_TABLE) return new Set();
    throw e;
  }
  const rows: Array<{ name?: unknown }> = Array.isArray(res?.rows) ? res.rows : [];
  return new Set(rows.map((r) => String(r.name)));
}

/** Mark those of `table`'s `indexes` named in `invalid`. Sends nothing when none is. */
export async function markInvalidIndexes(run: Run, table: string, indexes: Iterable<PhysicalIndex>, invalid: ReadonlySet<string>): Promise<void> {
  if (invalid.size === 0) return;
  const building = await indexesBeingBuilt(run, table);
  for (const index of indexes) {
    if (invalid.has(index.name)) (index as InvalidMark).invalid = building.has(index.name) ? 'building' : 'left';
  }
}

/** Every index name `op` would create, rebuild or drop. */
function indexNamesOf(op: DriftOp): string[] {
  switch (op.type) {
    case 'create_index':
    case 'recreate_index':
    case 'drop_index':
      return [op.indexName];
    case 'replace_unique_index':
      return [op.createIndexName, ...op.dropIndexNames];
    default:
      return [];
  }
}

/** What the INVALID indexes of one table mean for its drift report. */
export interface InvalidIndexReading {
  /** The indexes the differ reads: a declared one that a stopped build left is not among them. */
  physical: PhysicalIndex[];
  /** The differ's entries, each for a left index said as it is, and none that touches a running build. */
  settle(entries: ManagedDriftEntry[]): ManagedDriftEntry[];
}

/**
 * Read the marks on `read`, the indexes of `table`.
 *
 * `declared` are the names metadata expects. Only those are taken out when a
 * build left them: an INVALID index nothing declares stays what it was, an
 * orphan to drop or an operator's own. So does one the runtime builds itself
 * under a declared name, whose declaration is a weaker stand-in.
 */
export function readInvalidIndexes(
  table: string,
  read: PhysicalIndex[],
  declared: ReadonlySet<string>,
  runtime: { created?: ReadonlySet<string>; tenantField: string | null },
  logger: { warn: (message: string) => void },
): InvalidIndexReading {
  const markOf = (index: PhysicalIndex) => (index as InvalidMark).invalid;
  const building = new Set(read.filter((i) => markOf(i) === 'building').map((i) => i.name));
  const left = new Map(
    read
      .filter((i) => markOf(i) === 'left' && declared.has(i.name) && !isRuntimeManagedIndex(i, runtime.created, runtime.tenantField))
      .map((i) => [i.name, i]),
  );
  return {
    physical: left.size === 0 ? read : read.filter((i) => !left.has(i.name)),
    settle(entries) {
      for (const name of building) {
        if (!declared.has(name)) continue;
        logger.warn(
          `[schema-drift] index '${name}' on '${table}' is being built by another session right now, so it is not ` +
            `reported as missing. Run "os migrate plan" again when that build is done.`,
        );
      }
      const kept = entries.filter((d) => !indexNamesOf(d.op).some((name) => building.has(name)));
      for (const d of kept) {
        if (d.op.type === 'create_index' && left.has(d.op.indexName)) describeLeftIndex(d, d.op);
      }
      return kept;
    },
  };
}

/** Say of a `create_index` entry that its index is there, INVALID, and what builds it. */
function describeLeftIndex(d: ManagedDriftEntry, op: Extract<DriftOp, { type: 'create_index' }>): void {
  const finding =
    `${op.table}: index '${op.indexName}' ${d.expected} is in the database but INVALID: a build of it did not finish, ` +
    (op.unique ? 'so the uniqueness it declares is NOT enforced yet' : 'so no query uses it');
  d.actual = '(invalid)';
  if (isManagedIndexName(op.table, { name: op.indexName, columns: op.columns, unique: op.unique })) {
    d.message = `${finding} — run "os migrate apply" to build it again.`;
    return;
  }
  // The build drops an INVALID index only under a name this driver gives.
  d.applyLimit = 'its name is not one ObjectStack generates, so the INVALID index is left for you to drop first';
  d.message =
    `${finding}. "os migrate apply" does not build it while the INVALID one is there, because its name is not one ` +
    `ObjectStack generates: run DROP INDEX CONCURRENTLY "${op.indexName.replace(/"/g, '""')}"; first, then "os migrate apply".`;
}
