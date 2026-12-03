// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The system overview dashboard's audit counts are answered from an index, not
 * from the audit log's wide rows.
 *
 * Its `sys_audit_log_metrics` widgets count a `created_at` window (the board's
 * `last_7_days` date range) grouped by `action` and by `user_id`. With only
 * single-column keys on the ledger, SQLite searched the `created_at` index and
 * then read every matching row from the table to get the group key; a ledger
 * row carries the before/after state (`old_value` / `new_value`), so that read
 * touched one table page per two rows or so, and the synchronous driver held
 * the whole process while it ran.
 *
 * Pinned in three parts, on a real `ObjectQL` over `SqliteWasmDriver`:
 *
 *   1. the declaration carries `(created_at, action)` and `(created_at, user_id)`;
 *   2. schema sync builds both, on a new table and on a table an earlier
 *      declaration created (and filled), which is what an upgrade boots into;
 *   3. the SQL the engine emits for each group-by, captured off the
 *      connection, is planned as a covering-index search: no table lookup.
 */

import { describe, it, expect, afterEach } from 'vitest';
import type { EngineAggregateOptions } from '@objectstack/spec/data';
import { ObjectQL } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { SysAuditLog } from './sys-audit-log.object.js';

const LEDGER = 'sys_audit_log';
const OWNER = '@objectstack/plugin-audit';
const SYS = { isSystem: true } as const;
const silent: any = { debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return silent; } };

const BY_ACTION = 'idx_sys_audit_log_created_at_action';
const BY_USER = 'idx_sys_audit_log_created_at_user_id';

type Declared = { fields?: string[] };
const isDashboardKey = (i: Declared) =>
  i.fields?.length === 2 && i.fields[0] === 'created_at' && (i.fields[1] === 'action' || i.fields[1] === 'user_id');

/** The declaration as it stood before the two keys: the shape an existing deployment's table was built from. */
const earlierDeclaration = () => ({
  ...SysAuditLog,
  indexes: (SysAuditLog.indexes as Declared[]).filter((i) => !isDashboardKey(i)),
});

let engine: ObjectQL | undefined;

afterEach(async () => {
  try { await engine?.destroy(); } catch { /* noop */ }
  engine = undefined;
});

async function boot(declaration: unknown = SysAuditLog): Promise<{ ql: ObjectQL; driver: SqliteWasmDriver }> {
  const driver = new SqliteWasmDriver({ filename: ':memory:' });
  await driver.connect();
  const ql = new ObjectQL({ logger: silent });
  ql.registerDriver(driver, true);
  await ql.init();
  ql.registry.registerObject(declaration as any, OWNER);
  await ql.syncSchemas();
  engine = ql;
  return { ql, driver };
}

async function indexes(driver: SqliteWasmDriver): Promise<Map<string, string>> {
  const rows = (await driver.getKnex().raw(
    "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ?",
    [LEDGER],
  )) as Array<{ name: string; sql: string | null }>;
  return new Map(rows.map((r) => [r.name, r.sql ?? '']));
}

async function seed(driver: SqliteWasmDriver, from: number, count: number): Promise<void> {
  for (let i = from; i < from + count; i++) {
    await driver.create(LEDGER, {
      id: `aud_${i}`,
      action: i % 3 ? 'update' : 'login',
      user_id: `usr_${i % 4}`,
      object_name: 'sys_user',
      record_id: `usr_${i % 4}`,
      old_value: JSON.stringify({ blob: 'x'.repeat(2000) }),
      new_value: JSON.stringify({ blob: 'y'.repeat(2000) }),
      created_at: `2026-11-${String(10 + (i % 15)).padStart(2, '0')}T08:00:00.000Z`,
    });
  }
}

/** Run `read` and return the one SELECT it sent to the ledger, as the connection saw it. */
async function emitted(driver: SqliteWasmDriver, read: () => Promise<unknown>): Promise<{ sql: string; bindings: unknown[] }> {
  const knex = driver.getKnex();
  const seen: Array<{ sql: string; bindings: unknown[] }> = [];
  const listener = (q: { sql: string; bindings: unknown[] }) => {
    if (/^select/i.test(q.sql) && q.sql.includes(`\`${LEDGER}\``)) seen.push({ sql: q.sql, bindings: q.bindings });
  };
  knex.on('query', listener);
  try {
    await read();
  } finally {
    knex.off('query', listener);
  }
  expect(seen, `exactly one SELECT on ${LEDGER}`).toHaveLength(1);
  return seen[0]!;
}

async function plan(driver: SqliteWasmDriver, stmt: { sql: string; bindings: unknown[] }): Promise<string[]> {
  const rows = await driver.getKnex().raw(`EXPLAIN QUERY PLAN ${stmt.sql}`, stmt.bindings as any[]);
  return (rows as Array<{ detail: string }>).map((r) => r.detail);
}

/** The dashboard's widget read: a count of the date-range window, grouped by one dimension. */
const windowCount = (ql: ObjectQL, dimension: 'action' | 'user_id') => () => {
  const options: EngineAggregateOptions = {
    where: { created_at: { $gte: '2026-11-12T00:00:00.000Z', $lt: '2026-11-19T00:00:00.000Z' } },
    groupBy: [dimension],
    aggregations: [{ function: 'count', alias: 'event_count' }],
    context: SYS,
  };
  return ql.aggregate(LEDGER, options);
};

describe('sys_audit_log declares the dashboard group-by keys', () => {
  it('carries (created_at, action) and (created_at, user_id) beside its single-column keys', () => {
    const declared = (SysAuditLog.indexes as Declared[]).map((i) => i.fields);
    expect(declared).toEqual(expect.arrayContaining([['created_at', 'action'], ['created_at', 'user_id']]));
    // The single-column keys stay: other reads filter on action or user_id alone.
    expect(declared).toEqual(expect.arrayContaining([['created_at'], ['action'], ['user_id']]));
  });
});

describe('schema sync builds the dashboard group-by keys on the audit ledger', () => {
  it('a new table gets both, in the declared key order', async () => {
    const { driver } = await boot();
    const built = await indexes(driver);
    expect(built.get(BY_ACTION)).toContain('(`created_at`, `action`)');
    expect(built.get(BY_USER)).toContain('(`created_at`, `user_id`)');
  });

  it('a table an earlier declaration built and filled gains both on the next sync, and keeps its rows', async () => {
    const { ql, driver } = await boot(earlierDeclaration());
    await seed(driver, 0, 12);
    const before = await indexes(driver);
    // CONTROL: the earlier declaration's table has neither key, but has its own.
    expect(before.has(BY_ACTION)).toBe(false);
    expect(before.has(BY_USER)).toBe(false);
    expect(before.has('idx_sys_audit_log_created_at')).toBe(true);

    ql.registry.registerObject(SysAuditLog as any, OWNER);
    await ql.syncSchemas();

    const after = await indexes(driver);
    expect(after.get(BY_ACTION)).toContain('(`created_at`, `action`)');
    expect(after.get(BY_USER)).toContain('(`created_at`, `user_id`)');
    expect(await driver.count(LEDGER)).toBe(12);
  });
});

describe('the dashboard group-by reads are planned on a covering index', () => {
  for (const [dimension, index] of [['action', BY_ACTION], ['user_id', BY_USER]] as const) {
    it(`counts a created_at window grouped by ${dimension} from ${index}, without reading the table`, async () => {
      const { ql, driver } = await boot();
      await seed(driver, 0, 30);
      const stmt = await emitted(driver, windowCount(ql, dimension));
      expect(stmt.sql).toMatch(new RegExp(`group by \`${dimension}\``));
      expect(stmt.sql).toMatch(/`created_at` >= \? and `created_at` < \?/);
      const detail = await plan(driver, stmt);
      expect(detail.join('\n')).toContain(
        `SEARCH sys_audit_log USING COVERING INDEX ${index} (created_at>? AND created_at<?)`,
      );
      // The rows the count reads are the index's; the grouped answer is still right.
      const rows = (await windowCount(ql, dimension)()) as Array<Record<string, unknown>>;
      expect(rows.reduce((n, r) => n + Number(r.event_count), 0)).toBe(14);
    });
  }
});
