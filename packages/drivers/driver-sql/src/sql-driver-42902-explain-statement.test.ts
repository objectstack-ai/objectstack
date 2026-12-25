// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42902] `explain` asks for the plan of the statement `find` runs: for one
 * query the two send the same SQL with the same parameters
 * (`sql-driver-read-statement.ts`).
 *
 * The statement `find` ran is read off the wire, not built a second time.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DriverOptions, QueryAST } from '@objectstack/spec/data';
import { SqlDriver, type SqlDriverConfig } from './sql-driver.js';
import { DIALECT_CELLS, LIVE_CELL_TIMEOUT_MS, declareDialectCell } from './live-dialect-matrix.testkit.js';

type Sent = { sql: string; bindings: readonly unknown[] };

const BYPASS = { bypassTenantAudit: true } as DriverOptions;
const TABLE = 'os42902_task';
const AT = '2026-02-01T10:00:00.003Z';

const QUERIES: Array<[label: string, query: Partial<QueryAST>, options?: DriverOptions]> = [
  ['everything', {}],
  ['a page with no sort, ordered by the tie-breaker', { limit: 5 }],
  ['a page sorted by an instant', { orderBy: [{ field: 'due_at', order: 'asc' }], limit: 5 }],
  ['a later page sorted by an instant, newest first, of a filter', {
    where: { due_at: { $gte: AT }, owner_id: 'me' }, orderBy: [{ field: 'due_at', order: 'desc' }, { field: 'id', order: 'desc' }], limit: 5, offset: 10,
  } as Partial<QueryAST>],
  ['a sort whose instant is not the first key', { orderBy: [{ field: 'owner_id', order: 'asc' }, { field: 'due_at', order: 'desc' }], limit: 3 }],
  ['a sort without a page', { orderBy: [{ field: 'due_at', order: 'asc' }] }],
  ['a limit of zero', { limit: 0 }],
  ['a projection, and an empty one', { fields: ['id', 'due_at'], limit: 2 }],
  ['an empty projection', { fields: [], limit: 2 }],
  ['the tenant wall', { orderBy: [{ field: 'due_at', order: 'asc' }], limit: 5 }, { tenantId: 'org_a' } as DriverOptions],
];

function measure(label: string, config: () => SqlDriverConfig, locksRows: boolean, windowsInstants: boolean): void {
  describe(`[#42902] explain asks for the plan of the statement find runs — ${label}`, () => {
    let driver: SqlDriver;
    const sent: Sent[] = [];

    beforeAll(async () => {
      driver = new SqlDriver(config());
      await driver.getKnex().schema.dropTableIfExists(TABLE);
      await driver.initObjects([{
        name: TABLE, tenancy: { enabled: true, tenantField: 'organization_id' },
        fields: { organization_id: { type: 'text' }, owner_id: { type: 'text' }, due_at: { type: 'datetime' } },
      }] as any);
      driver.getKnex().on('query', ({ sql, bindings }: Sent) => { sent.push({ sql, bindings: bindings ?? [] }); });
    }, LIVE_CELL_TIMEOUT_MS);
    afterAll(async () => {
      await driver.getKnex().schema.dropTableIfExists(TABLE);
      await driver.disconnect();
    });

    it.each(QUERIES)('%s', async (_label, query, options = BYPASS) => {
      const ast = { object: TABLE, ...query } as QueryAST;
      await driver.find(TABLE, ast, options);
      const ran = sent[sent.length - 1];
      const explained = await driver.explain(TABLE, ast, options) as { sql: string; bindings: unknown[]; plan?: unknown; error?: string };
      const asked = sent[sent.length - 1];
      expect(explained.error).toBeUndefined();
      expect(explained.plan).toBeDefined();
      expect(asked.sql.replace(/^EXPLAIN (\(FORMAT JSON, ANALYZE\)|FORMAT=JSON|QUERY PLAN) /, '')).toBe(ran.sql);
      expect(asked.bindings).toEqual(ran.bindings);
    });

    // [#39764] A plan returns no rows to keep still, so `explain` leaves the lock out.
    it('takes no row lock, so it asks for no transaction', async () => {
      const locking = await driver.explain(TABLE, { limit: 5 }, { ...BYPASS, lockRows: true }) as { sql: string; error?: string };
      const plain = await driver.explain(TABLE, { limit: 5 }, BYPASS) as { sql: string };
      expect(locking.error).toBeUndefined();
      expect(locking.sql).toBe(plain.sql);
    });

    // [#39764] `lockRows` reads a page sorted by an instant whole, the plain way
    // (`wholeRead`), not in the windowed shape. The plan keeps that order and
    // leaves out only the lock.
    it('with lockRows, explains the order find runs, without the lock', async () => {
      const ast = { object: TABLE, orderBy: [{ field: 'due_at', order: 'asc' }], limit: 5 } as QueryAST;
      const transaction = await driver.beginTransaction();
      let ran: Sent;
      try {
        await driver.find(TABLE, ast, { ...BYPASS, transaction, lockRows: true } as DriverOptions);
        ran = sent[sent.length - 1];
      } finally {
        await driver.commit(transaction);
      }
      const explained = await driver.explain(TABLE, ast, { ...BYPASS, lockRows: true }) as { error?: string; plan?: unknown };
      const asked = sent[sent.length - 1];
      expect(explained.error).toBeUndefined();
      expect(explained.plan).toBeDefined();
      const unlocked = ran.sql.replace(/ for (no key )?update$/i, '').replace(/ with \(updlock\)/i, '');
      expect(asked.sql.replace(/^EXPLAIN (\(FORMAT JSON, ANALYZE\)|FORMAT=JSON|QUERY PLAN) /, '')).toBe(unlocked);
      expect(asked.bindings).toEqual(ran.bindings);
      // On PostgreSQL that order is not the one a plain read of the same page
      // takes (the windowed shape of #42844), which is what the plan showed before.
      if (windowsInstants) {
        await driver.find(TABLE, ast, BYPASS);
        expect(sent[sent.length - 1].sql).not.toBe(unlocked);
      }
    });

    // SQLite takes no row lock, and its one connection belongs to the open transaction.
    it.runIf(locksRows)('does not wait for the transaction of the caller, which holds the rows', async () => {
      await driver.create(TABLE, { id: 'held', organization_id: 'org_a', owner_id: 'me' }, BYPASS);
      const transaction = await driver.beginTransaction();
      const options = { ...BYPASS, transaction, lockRows: true } as DriverOptions;
      let answered: Promise<unknown> | undefined;
      try {
        expect(await driver.find(TABLE, {}, options)).toHaveLength(1);
        answered = driver.explain(TABLE, {}, options);
        const late = new Promise((resolve) => { setTimeout(resolve, 2000, 'still waiting'); });
        expect(await Promise.race([answered, late])).toMatchObject({ plan: expect.anything() });
      } finally {
        await driver.commit(transaction);
        await answered;
      }
    });
  });
}

for (const cell of DIALECT_CELLS) declareDialectCell(cell, 'explain and find send one statement', () => measure(cell.label, cell.config, cell.id !== 'sqlite', cell.id === 'pg'));
