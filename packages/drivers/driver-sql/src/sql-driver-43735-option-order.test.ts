// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43735] `find` orders a field by its declared option codes when the engine
 * hands them down (`sql-driver-option-order.ts`): ascending is the declared
 * order, descending its reverse, a value no option lists comes after every
 * listed one in both directions, and no value after those.
 *
 * SQLite always runs; PostgreSQL and MySQL where the suite provisions them, and
 * SQL Server and Oracle, which no CI job provisions, where a URL names one.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DriverQuery } from '@objectstack/spec/contracts';
import type { DriverOptions } from '@objectstack/spec/data';
import { SqlDriver } from './sql-driver.js';
import {
  DIALECT_CELLS, EXPECT_MSSQL_FEDERATION, LIVE_CELL_TIMEOUT_MS, MSSQL_FEDERATION_CELL, ORACLE_CELL, declareDialectCell,
  type DialectCell, type FederationDialectCell,
} from './live-dialect-matrix.testkit.js';
import { OPTION_ORDER_DIRECTIVE } from './sql-driver-option-order.js';

type Row = Record<string, unknown>;
type OrderBy = NonNullable<DriverQuery['orderBy']>;

const TABLE = 'os43735_ticket';
const BYPASS = { bypassTenantAudit: true } as DriverOptions;
const PRIORITY = ['low', 'normal', 'high'];
/** `none` is no number: a numeric column compared with it as a number is an error, or a match with 0. */
const LEVEL = ['2', 'none', '0', '1'];
const CODES = new Map([['priority', PRIORITY], ['level_no', LEVEL]]);

/** Three rows to a day; `archived` and `zz_old` are no longer options, and 7 never was. */
const ROWS = [
  { id: 't1', priority: 'high', level_no: 1, opened_at: '2026-01-01' },
  { id: 't2', priority: 'low', level_no: 0, opened_at: '2026-01-01' },
  { id: 't3', priority: 'normal', level_no: 2, opened_at: '2026-01-01' },
  { id: 't4', priority: null, level_no: null, opened_at: '2026-01-02' },
  { id: 't5', priority: 'archived', level_no: 7, opened_at: '2026-01-02' },
  { id: 't6', priority: 'high', level_no: 0, opened_at: '2026-01-02' },
  { id: 't7', priority: 'low', level_no: 2, opened_at: '2026-01-03' },
  { id: 't8', priority: 'zz_old', level_no: 1, opened_at: '2026-01-03' },
  { id: 't9', priority: null, level_no: null, opened_at: '2026-01-03' },
];
/** By priority, then `id` in the same direction: the tie-breaker a paged read is given. */
const ASCENDING = ['t2', 't7', 't3', 't1', 't6', 't5', 't8', 't4', 't9'];
const DESCENDING = ['t6', 't1', 't3', 't7', 't2', 't8', 't5', 't9', 't4'];

const declared = (query: DriverQuery, codes: unknown = CODES): DriverQuery =>
  ({ ...query, [OPTION_ORDER_DIRECTIVE]: codes }) as DriverQuery;

/** A table the driver did not create, as each system writes one; `priority` is a native enum where there is one. */
function remoteTable(cell: DialectCell | FederationDialectCell | typeof MSSQL_FEDERATION_CELL): string[] {
  const text = cell.id === 'oracle' ? 'varchar2(40)' : 'varchar(40)';
  const values = `'low', 'high', 'normal', 'archived', 'zz_old'`;
  const native: Record<string, string> = { pg: `${TABLE}_enum`, mysql: `enum(${values})` };
  const literal = (value: unknown) => (value === null ? 'null' : typeof value === 'number' ? String(value) : `'${value}'`);
  return [
    ...(cell.id === 'pg' ? [`drop type if exists ${TABLE}_enum`, `create type ${TABLE}_enum as enum (${values})`] : []),
    `create table ${TABLE} (id ${text} not null primary key, priority ${native[cell.id] ?? text}, level_no int, opened_at ${text})`,
    ...ROWS.map((row) => `insert into ${TABLE} (id, priority, level_no, opened_at) values (${Object.values(row).map(literal).join(', ')})`),
  ];
}

function declareCell(cell: DialectCell | FederationDialectCell | typeof MSSQL_FEDERATION_CELL): void {
  const shapes = 'hasLegacyStorageForm' in cell ? ['managed', 'external'] as const : ['external'] as const;
  for (const shape of shapes) {
    describe(`[#43735] an option field sorts in its declared order: ${shape} table, ${cell.label}`, () => {
      let driver: SqlDriver;
      const drop = () => driver.getKnex().raw(`drop table if exists ${TABLE}`);

      beforeAll(async () => {
        driver = new SqlDriver(cell.config());
        await drop();
        const fields = {
          priority: { type: 'select' }, level_no: { type: shape === 'managed' ? 'text' : 'select' }, opened_at: { type: 'text' },
        };
        if (shape === 'managed') {
          await driver.initObjects([{ name: TABLE, fields }] as never);
          for (const row of ROWS) {
            await driver.create(TABLE, { ...row, level_no: row.level_no === null ? null : String(row.level_no) }, BYPASS);
          }
          return;
        }
        for (const sql of remoteTable(cell)) await driver.getKnex().raw(sql);
        const oracle = cell.id === 'oracle';
        driver.registerExternalObject({
          name: TABLE,
          fields,
          external: {
            remoteName: oracle ? TABLE.toUpperCase() : TABLE,
            columnMap: oracle ? { ID: 'id', PRIORITY: 'priority', LEVEL_NO: 'level_no', OPENED_AT: 'opened_at' } : { id: 'id' },
          },
        } as never);
      });

      afterAll(async () => {
        await drop();
        await driver.disconnect();
      });

      const read = (query: DriverQuery): Promise<Row[]> => driver.find(TABLE, query, BYPASS);
      const ids = async (query: DriverQuery) => (await read(query)).map((row) => row.id);
      const by = (field: string, order: 'asc' | 'desc'): OrderBy => [{ field, order }];

      it('ascending is the declared order, descending its reverse; unlisted then empty come last in both', async () => {
        const window = { limit: 100 };
        expect(await ids(declared({ orderBy: by('priority', 'asc'), ...window }))).toEqual(ASCENDING);
        expect(await ids(declared({ orderBy: by('priority', 'desc'), ...window }))).toEqual(DESCENDING);
      });

      it('pages are cut from that order, each row once', async () => {
        for (const [order, all] of [['asc', ASCENDING], ['desc', DESCENDING]] as const) {
          const seen: unknown[] = [];
          for (let offset = 0; offset < ROWS.length; offset += 2) {
            seen.push(...await ids(declared({ orderBy: by('priority', order), limit: 2, offset })));
          }
          expect(seen).toEqual(all);
        }
      });

      it('a number column is matched by its text, and a code that is no number matches nothing', async () => {
        const orderBy = by('level_no', 'asc');
        expect(await ids(declared({ orderBy, limit: 100 }))).toEqual(['t3', 't7', 't2', 't6', 't1', 't8', 't5', 't4', 't9']);
      });

      it('as a later key, and two option keys at once', async () => {
        const later: OrderBy = [{ field: 'opened_at', order: 'desc' }, { field: 'priority', order: 'desc' }];
        expect(await ids(declared({ orderBy: later, limit: 100 }))).toEqual(['t7', 't8', 't9', 't6', 't5', 't4', 't1', 't3', 't2']);
        const both: OrderBy = [{ field: 'priority', order: 'asc' }, { field: 'level_no', order: 'desc' }];
        expect(await ids(declared({ orderBy: both, limit: 5 }))).toEqual(['t2', 't7', 't3', 't1', 't6']);
      });

      it('findOne answers the first of that order, and a projection carries no helper column', async () => {
        const last = await driver.findOne(TABLE, declared({ where: { opened_at: '2026-01-01' }, orderBy: by('priority', 'desc') }), BYPASS);
        expect(last?.id).toBe('t1');
        const [row] = await read(declared({ orderBy: by('priority', 'asc'), fields: ['id', 'priority'], limit: 1 }));
        expect(row).toEqual({ id: 't2', priority: 'low' });
      });

      it('a sorted field the directive does not name keeps the stored order', async () => {
        const orderBy = by('opened_at', 'desc');
        expect(await ids(declared({ orderBy, limit: 100 }))).toEqual(await ids({ orderBy, limit: 100 }));
        const stored = await ids({ orderBy: by('priority', 'asc'), where: { priority: { $in: PRIORITY } }, limit: 100 });
        expect(stored).not.toEqual(ASCENDING.slice(0, 5));
      });
    });
  }
}

for (const cell of DIALECT_CELLS) declareDialectCell(cell, 'option order (#43735)', declareCell);
declareDialectCell(ORACLE_CELL, 'option order (#43735)', declareCell);
// SQL Server answers to its own expectation flag: the job that provisions PostgreSQL and MySQL does not provision it.
if (MSSQL_FEDERATION_CELL.available) {
  describe('[#43735] on a live SQL Server', { timeout: LIVE_CELL_TIMEOUT_MS }, () => declareCell(MSSQL_FEDERATION_CELL));
} else {
  it.skipIf(!EXPECT_MSSQL_FEDERATION)(`[#43735] option order: set ${MSSQL_FEDERATION_CELL.env} to run the SQL Server cell`, () => {
    expect.fail(`OS_EXPECT_MSSQL_FEDERATION=1 but ${MSSQL_FEDERATION_CELL.env} is unset`);
  });
}

describe('[#43735] an option key beside an instant key', () => {
  const TIMES = ['2026-02-01T10:00:00.123Z', '2026-02-01T10:00:00.124Z', null];

  for (const cell of DIALECT_CELLS) {
    declareDialectCell(cell, 'option order beside an instant (#43735)', () => {
      it(`${cell.label}: pages by the instant, then the declared order`, async () => {
        const driver = new SqlDriver(cell.config());
        const table = `${TABLE}_at`;
        try {
          await driver.getKnex().raw(`drop table if exists ${table}`);
          await driver.initObjects([{ name: table, fields: { priority: { type: 'select' }, at: { type: 'datetime' } } }] as never);
          for (const [i, at] of TIMES.entries()) {
            for (const priority of ['high', 'low', 'normal']) await driver.create(table, { id: `${i}-${priority}`, priority, at }, BYPASS);
          }
          for (const order of ['asc', 'desc'] as const) {
            const orderBy: OrderBy = [{ field: 'at', order }, { field: 'priority', order: 'desc' }];
            const all = await driver.find(table, declared({ orderBy }), BYPASS);
            const stamps = [...new Set(all.map((row) => String(row.id).slice(0, 1)))];
            expect(all.map((row) => row.id)).toEqual(stamps.flatMap((i) => [`${i}-high`, `${i}-normal`, `${i}-low`]));
            const paged: unknown[] = [];
            for (let offset = 0; offset < all.length; offset += 2) {
              paged.push(...(await driver.find(table, declared({ orderBy, limit: 2, offset }), BYPASS)).map((row) => row.id));
            }
            expect(paged).toEqual(all.map((row) => row.id));
          }
        } finally {
          await driver.getKnex().raw(`drop table if exists ${table}`);
          await driver.disconnect();
        }
      });
    });
  }
});

describe('[#43735] a malformed directive', () => {
  it.each([
    ['a plain object', { priority: PRIORITY }],
    ['no codes', new Map([['priority', []]])],
    ['a code that is not text', new Map([['priority', [1]]])],
  ])('%s is refused, never half-read', async (_what, directive) => {
    const driver = new SqlDriver(DIALECT_CELLS[0].config());
    try {
      await driver.initObjects([{ name: TABLE, fields: { priority: { type: 'select' } } }] as never);
      await expect(driver.find(TABLE, declared({ orderBy: [{ field: 'priority', order: 'asc' }] }, directive), BYPASS))
        .rejects.toThrow('option-order directive is malformed');
    } finally {
      await driver.disconnect();
    }
  });
});
