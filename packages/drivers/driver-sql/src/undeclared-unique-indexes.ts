// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43090] The UNIQUE indexes on a driver's managed tables that no metadata
 * declares, read for `os migrate plan`.
 *
 * An index declared under its own `name` keeps that name in the database. Once
 * the declaration is gone it looks like an index an operator made: the drift
 * report offers to drop only indexes with a generated name, and passed this one
 * over in silence while it went on refusing rows.
 *
 * Which of the two it is cannot be read from the database. So this names each
 * one with the statement that removes it, for a person to run, and ⛔ nothing
 * here runs it: the list is not drift and carries no op for `os migrate apply`.
 *
 * Which index is listed is decided by {@link undeclaredUniqueIndexes}, the walk
 * the drift report makes. This module feeds it and spells the statement.
 */

import {
  enforcedIndexKey,
  expectedIndexes,
  indexSignature,
  isHashShadowCarrier,
  legacyUniqueReplacements,
  undeclaredUniqueIndexes,
} from './schema-drift.js';
import type { PhysicalIndex, SqlDialectName } from './schema-drift.js';
import { postgresRelationSpellings } from './sql-driver-introspection-table.js';
import type { SqlDriver } from './sql-driver.js';

/** One UNIQUE index no metadata declares. */
export interface UndeclaredUniqueIndex {
  table: string;
  indexName: string;
  /** The columns whose repeated values it refuses, in key order; empty when the key could not be read. */
  columns: string[];
  /** The key as the drift report prints one: `UNIQUE (a, b)`. */
  definition: string;
  /**
   * The statement that removes it, for a person to run, or `null` when no one
   * statement does (SQLite's automatic index for an inline UNIQUE) or none is
   * known for the dialect.
   */
  dropStatement: string | null;
}

interface DeclaredTable {
  fields: Record<string, any>;
  indexes?: any[];
}

/**
 * The driver members this read uses. Most are `protected` on `SqlDriver`, and a
 * method there would be a public door for one reader, so they are reached
 * structurally. Called on the driver itself, so an override (the Turso REMOTE
 * face's catalog reads) is the one that answers.
 */
interface UndeclaredIndexHost {
  readonly dialectName: SqlDialectName;
  readonly managedObjectFields: ReadonlyMap<string, Record<string, any>>;
  readonly managedObjectIndexes: ReadonlyMap<string, any[]>;
  /** The Turso REMOTE face keeps what it declares here instead, and leaves the two maps above empty. */
  readonly remoteDeclaredSchemas?: ReadonlyMap<string, DeclaredTable>;
  readonly runtimeCreatedIndexes: ReadonlyMap<string, ReadonlySet<string>>;
  resolveTenantField(table: string): string | null;
  introspectColumns(table: string): Promise<Array<{ name: string }>>;
  introspectIndexes(table: string): Promise<PhysicalIndex[]>;
  getKnex: SqlDriver['getKnex'];
}

function declaredTables(host: UndeclaredIndexHost): Map<string, DeclaredTable> {
  const tables = new Map<string, DeclaredTable>(host.remoteDeclaredSchemas ?? []);
  for (const [table, fields] of host.managedObjectFields) {
    tables.set(table, { fields, indexes: host.managedObjectIndexes.get(table) });
  }
  return tables;
}

/**
 * The names of `table`'s UNIQUE constraints. PostgreSQL refuses `DROP INDEX` on
 * the index behind one. The sync builds a constraint, also where it builds the
 * index concurrently first (`pg-concurrent-index.ts`); `CREATE UNIQUE INDEX`, an
 * operator's usual spelling, makes a plain index.
 */
async function postgresUniqueConstraints(host: UndeclaredIndexHost, table: string): Promise<Set<string>> {
  const res: any = await host.getKnex().raw(
    `SELECT conname FROM pg_constraint
      WHERE contype = 'u' AND conrelid = COALESCE(to_regclass(?), to_regclass(?))`,
    postgresRelationSpellings(table),
  );
  return new Set((res.rows as Array<{ conname: string }>).map((r) => r.conname));
}

function dropStatement(
  dialect: SqlDialectName,
  table: string,
  index: PhysicalIndex,
  constraints: ReadonlySet<string>,
): string | null {
  const q = (id: string): string => (dialect === 'mysql' ? `\`${id.replace(/`/g, '``')}\`` : `"${id.replace(/"/g, '""')}"`);
  switch (dialect) {
    case 'postgres':
      return constraints.has(index.name)
        ? `ALTER TABLE ${q(table)} DROP CONSTRAINT ${q(index.name)};`
        : `DROP INDEX ${q(index.name)};`;
    case 'mysql':
      // A carrier's one key column is the generated digest the driver added for
      // it, which nothing else uses.
      return `ALTER TABLE ${q(table)} DROP INDEX ${q(index.name)}` +
        `${isHashShadowCarrier(index) ? `, DROP COLUMN ${q(index.columns[0]!)}` : ''};`;
    case 'sqlite':
      return index.name.startsWith('sqlite_autoindex_') ? null : `DROP INDEX ${q(index.name)};`;
    default:
      return null;
  }
}

/**
 * Every UNIQUE index on `driver`'s managed tables that no metadata declares,
 * sorted by table and name. Reads only. A read that fails throws: an empty
 * answer means the tables were read and hold none.
 */
export async function readUndeclaredUniqueIndexes(driver: SqlDriver): Promise<UndeclaredUniqueIndex[]> {
  const host = driver as unknown as UndeclaredIndexHost;
  const out: UndeclaredUniqueIndex[] = [];
  for (const [table, { fields, indexes: declaredIndexes }] of declaredTables(host)) {
    const physical = await host.introspectIndexes(table);
    if (!physical.some((p) => p.unique && !p.primary)) continue;
    const physicalColumns = new Set((await host.introspectColumns(table)).map((c) => c.name));
    const tenantField = host.resolveTenantField(table);
    const found = undeclaredUniqueIndexes({
      table,
      expected: expectedIndexes({ table, fields, tenantField, declaredIndexes, physicalColumns }),
      legacy: legacyUniqueReplacements({ table, fields, tenantField, physicalColumns, declaredIndexes, physical }),
      physical,
      runtimeCreated: host.runtimeCreatedIndexes.get(table),
      tenantField,
    });
    if (found.length === 0) continue;
    const constraints = host.dialectName === 'postgres' ? await postgresUniqueConstraints(host, table) : new Set<string>();
    for (const index of found) {
      // A digest column whose expression could not be read says nothing about the key.
      const unread = isHashShadowCarrier(index) && !index.shadowKey;
      const key = enforcedIndexKey(index);
      out.push({
        table,
        indexName: index.name,
        columns: unread ? [] : key.columns,
        definition: unread ? 'UNIQUE (key not readable)' : indexSignature(key.columns, true, key.nullSafeColumns),
        dropStatement: dropStatement(host.dialectName, table, index, constraints),
      });
    }
  }
  return out.sort((a, b) => a.table.localeCompare(b.table) || a.indexName.localeCompare(b.indexName));
}
