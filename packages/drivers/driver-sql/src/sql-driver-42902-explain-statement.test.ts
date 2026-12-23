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

function measure(label: string, config: () => SqlDriverConfig): void {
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
  });
}

for (const cell of DIALECT_CELLS) declareDialectCell(cell, 'explain and find send one statement', () => measure(cell.label, cell.config));
