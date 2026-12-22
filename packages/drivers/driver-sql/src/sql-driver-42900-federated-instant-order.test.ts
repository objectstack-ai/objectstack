// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42900] A page walk ordered by a `datetime` column returns each row once on
 * a federated SQL Server or Oracle table, whose column stores finer than the
 * millisecond a read presents (`sql-driver-instant-order-federated.ts`).
 *
 * The first half needs no server: the catalog is answered by the test and the
 * statement `find` sends is compared whole, so the shape that keeps the index
 * is pinned in CI. The second half runs on the live cells, which no CI job
 * provisions; there every page is compared with the plain order by the
 * millisecond, spelled another way (the instant's text, cut after 3 digits).
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DriverOptions, FilterCondition, QueryAST } from '@objectstack/spec/data';
import { SqlDriver, type SqlDriverConfig } from './sql-driver.js';
import {
  EXPECT_MSSQL_FEDERATION, LIVE_CELL_TIMEOUT_MS, MSSQL_FEDERATION_CELL, ORACLE_CELL, currentLiveSchema, declareDialectCell,
} from './live-dialect-matrix.testkit.js';

type Row = Record<string, any>;
type Direction = 'asc' | 'desc';
type Dialect = 'mssql' | 'oracle';

const BYPASS = { bypassTenantAudit: true } as DriverOptions;

// ── Without a server: which columns, and the statement ───────────────────────

const CONFIG: Record<Dialect, SqlDriverConfig> = {
  mssql: { client: 'mssql', connection: { server: 'nowhere.invalid' }, schemaMode: 'external' } as unknown as SqlDriverConfig,
  oracle: { client: 'oracledb', connection: { connectString: 'nowhere.invalid' }, schemaMode: 'external' } as SqlDriverConfig,
};

/** The two catalog reads this order adds; the driver's own (key types, the primary key) are spelled another way. */
const CATALOG = /dm_exec_describe_first_result_set|all_tab_columns/;

/** A driver over a remote `EVT` whose catalog answers `catalog` and whose reads are recorded, not sent. */
class RecordingDriver extends SqlDriver {
  readonly sent: string[] = [];
  /** The parameters of the last statement. */
  bound = 0;
  constructor(dialect: Dialect, public catalog: Row[] | Error) {
    super(CONFIG[dialect]);
    this.registerExternalObject({
      name: 'evt',
      fields: { at: { type: 'datetime' }, status: { type: 'text' } },
      external: { remoteName: 'EVT', columnMap: { ID: 'id', AT: 'at', STATUS: 'status' } },
    } as any);
    const client = this.getKnex().client;
    client.acquireConnection = async () => ({});
    client.releaseConnection = async () => undefined;
    client._query = async (_connection: unknown, query: any) => {
      this.sent.push(query.sql);
      this.bound = query.bindings.length;
      if (CATALOG.test(query.sql) && this.catalog instanceof Error) throw this.catalog;
      const rows = CATALOG.test(query.sql) ? (this.catalog as Row[]) : [];
      // tedious hands a row over as its list of columns.
      query.response = dialect === 'oracle' ? rows
        : rows.map((row) => Object.entries(row).map(([colName, value]) => ({ metadata: { colName }, value })));
      query.rowsAffected = 0;
      return query;
    };
  }

  async read(query: Partial<QueryAST>): Promise<string> {
    await this.find('evt', { object: 'evt', ...query } as QueryAST, BYPASS);
    return this.sent[this.sent.length - 1].replace(/\s+/g, ' ');
  }

  catalogReads(): number {
    return this.sent.filter((sql) => CATALOG.test(sql)).length;
  }
}

const column = (type_name: string, digits: number | null): Row[] => [{ column_name: 'AT', type_name, digits }];
const byAt = (order: Direction): QueryAST['orderBy'] => [{ field: 'at', order }];

const STATEMENT: Record<Dialect, Record<Direction, string>> = {
  mssql: {
    asc:
      'with [__os_instant_read] as (select * from [EVT] where [STATUS] = @p0)'
      + ' select * from (select [__os_instant_page].* from (select dateadd(nanosecond, 999900 - (datepart(nanosecond, max([__os_instant_part])) % 1000000), max([__os_instant_part])) as [__os_instant], count([__os_instant_part]) as [__os_instant_count]'
      + ' from (select top (@p1) [AT] as [__os_instant_part] from [__os_instant_read] order by [AT] asc) as [__os_instant_part]) as [__os_instant_bound]'
      + ' cross apply (select * from (select top (@p2) * from (select top (cast(1000000000000 as bigint) + [__os_instant_bound].[__os_instant_count]) * from [__os_instant_read]'
      + ' where [AT] <= (select max(v) from (values ([__os_instant_bound].[__os_instant])) s(v)) order by [AT] asc) as [__os_instant_part]'
      + ' order by dateadd(nanosecond, -(datepart(nanosecond, [AT]) % 1000000), [AT]) asc, [ID] asc) as [__os_instant_part]'
      + ' union all select * from (select top (@p3) * from [__os_instant_read] where [AT] is null order by [ID] asc) as [__os_instant_part]) as [__os_instant_page]) as [__os_instant_page]'
      + ' order by dateadd(nanosecond, -(datepart(nanosecond, [AT]) % 1000000), [AT]) asc, [ID] asc offset @p4 rows fetch next @p5 rows only',
    desc:
      'with [__os_instant_read] as (select * from [EVT] where [STATUS] = @p0)'
      + ' select * from (select [__os_instant_page].* from (select dateadd(nanosecond, -(datepart(nanosecond, min([__os_instant_part])) % 1000000), min([__os_instant_part])) as [__os_instant], count([__os_instant_part]) as [__os_instant_count]'
      + ' from (select top (@p1) [AT] as [__os_instant_part] from [__os_instant_read] order by [AT] desc) as [__os_instant_part]) as [__os_instant_bound]'
      + ' cross apply (select * from (select top (@p2) * from (select top (cast(1000000000000 as bigint) + [__os_instant_bound].[__os_instant_count]) * from [__os_instant_read]'
      + ' where [AT] >= (select max(v) from (values ([__os_instant_bound].[__os_instant])) s(v)) order by [AT] desc) as [__os_instant_part]'
      + ' order by dateadd(nanosecond, -(datepart(nanosecond, [AT]) % 1000000), [AT]) desc, [ID] desc) as [__os_instant_part]'
      + ' union all select * from (select top (@p3) * from [__os_instant_read] where [AT] is null and [__os_instant_bound].[__os_instant_count] < @p4 order by [ID] desc) as [__os_instant_part]) as [__os_instant_page]) as [__os_instant_page]'
      + ' order by dateadd(nanosecond, -(datepart(nanosecond, [AT]) % 1000000), [AT]) desc, [ID] desc offset @p5 rows fetch next @p6 rows only',
  },
  oracle: {
    asc:
      'with "__os_instant_read" as (select /*+ INLINE */ * from "EVT" where "STATUS" = :1),'
      + ` "__os_instant_bound" as (select /*+ INLINE */ (max("__os_instant_part") - numtodsinterval(mod(extract(second from max("__os_instant_part")), 0.001), 'SECOND') + interval '0.000999999' second(0, 9)) as "__os_instant", count("__os_instant_part") as "__os_instant_count"`
      + ' from (select * from (select "AT" as "__os_instant_part" from "__os_instant_read" order by "AT" asc) "__os_instant_part" where rownum <= :2) "__os_instant_part")'
      + ' select * from (select * from (select * from (select * from (select * from "__os_instant_read" where "AT" <= (select "__os_instant" from "__os_instant_bound") order by "AT" asc) "__os_instant_part"'
      + ` where rownum <= (select 1000000000000 + "__os_instant_count" from "__os_instant_bound")) "__os_instant_part" order by ("AT" - numtodsinterval(mod(extract(second from "AT"), 0.001), 'SECOND')) asc, "ID" asc) "__os_instant_part" where rownum <= :3`
      + ' union all select * from (select * from "__os_instant_read" where "AT" is null and (select "__os_instant_count" from "__os_instant_bound") < :4 order by "ID" asc) "__os_instant_part" where rownum <= :5) "__os_instant_page"'
      + ` order by ("AT" - numtodsinterval(mod(extract(second from "AT"), 0.001), 'SECOND')) asc, "ID" asc offset :6 rows fetch next :7 rows only`,
    desc:
      'with "__os_instant_read" as (select /*+ INLINE */ * from "EVT" where "STATUS" = :1),'
      + ` "__os_instant_bound" as (select /*+ INLINE */ (min("__os_instant_part") - numtodsinterval(mod(extract(second from min("__os_instant_part")), 0.001), 'SECOND')) as "__os_instant", count("__os_instant_part") as "__os_instant_count"`
      + ' from (select * from (select "AT" as "__os_instant_part" from "__os_instant_read" order by "AT" desc) "__os_instant_part" where rownum <= :2) "__os_instant_part")'
      + ' select * from (select * from (select * from (select * from (select * from "__os_instant_read" where "AT" >= (select "__os_instant" from "__os_instant_bound") order by "AT" desc) "__os_instant_part"'
      + ` where rownum <= (select 1000000000000 + "__os_instant_count" from "__os_instant_bound")) "__os_instant_part" order by ("AT" - numtodsinterval(mod(extract(second from "AT"), 0.001), 'SECOND')) desc, "ID" desc) "__os_instant_part" where rownum <= :3`
      + ' union all select * from (select * from "__os_instant_read" where "AT" is null order by "ID" desc) "__os_instant_part" where rownum <= :4) "__os_instant_page"'
      + ` order by ("AT" - numtodsinterval(mod(extract(second from "AT"), 0.001), 'SECOND')) desc, "ID" desc offset :5 rows fetch next :6 rows only`,
  },
};

const GRAIN: Record<Dialect, { finer: Row[][]; presented: Row[][] }> = {
  mssql: {
    finer: [column('datetime2', 7), column('datetime2', 4), column('datetimeoffset', 7)],
    presented: [column('datetime2', 3), column('datetime2', 0), column('datetime', 3), column('date', 0), column('nvarchar', 0)],
  },
  oracle: {
    finer: [
      column('TIMESTAMP(6)', 6), column('TIMESTAMP(9)', 9), column('TIMESTAMP(6) WITH TIME ZONE', 6),
      column('TIMESTAMP(6) WITH LOCAL TIME ZONE', 6),
    ],
    presented: [column('TIMESTAMP(3)', 3), column('TIMESTAMP(0)', 0), column('DATE', null), column('VARCHAR2', null)],
  },
};

for (const dialect of ['mssql', 'oracle'] as const) {
  describe(`[#42900] the statement a page is read by — ${dialect}, no server`, () => {
    const query = { where: { status: 'open' }, limit: 5, offset: 10 } as Partial<QueryAST>;

    for (const direction of ['asc', 'desc'] as const) {
      it(`${direction}: bounded on the stored order, then ordered at the millisecond`, async () => {
        const driver = new RecordingDriver(dialect, GRAIN[dialect].finer[0]);
        expect(await driver.read({ ...query, orderBy: byAt(direction) })).toBe(STATEMENT[dialect][direction]);
      });
    }

    it('the catalog is asked once, and which columns it calls finer decides', async () => {
      for (const catalog of GRAIN[dialect].finer) {
        const driver = new RecordingDriver(dialect, catalog);
        expect(await driver.read({ ...query, orderBy: byAt('asc') }), JSON.stringify(catalog)).toContain('__os_instant_bound');
        await driver.read({ ...query, orderBy: byAt('desc') });
        expect(driver.catalogReads()).toBe(1);
      }
      for (const catalog of GRAIN[dialect].presented) {
        const driver = new RecordingDriver(dialect, catalog);
        expect(await driver.read({ ...query, orderBy: byAt('asc') }), JSON.stringify(catalog)).not.toMatch(/__os_instant|dateadd|extract/);
      }
    });

    it('a read ordered by no datetime asks the catalog nothing', async () => {
      const driver = new RecordingDriver(dialect, GRAIN[dialect].finer[0]);
      await driver.read({ orderBy: [{ field: 'status', order: 'asc' }], limit: 5 });
      expect(driver.catalogReads()).toBe(0);
    });

    it('a catalog that fails or does not know the table: the stored order, and it is asked again', async () => {
      for (const catalog of [new Error('refused'), []]) {
        const driver = new RecordingDriver(dialect, catalog);
        expect(await driver.read({ ...query, orderBy: byAt('asc') })).not.toContain('__os_instant');
        driver.catalog = GRAIN[dialect].finer[0];
        expect(await driver.read({ ...query, orderBy: byAt('asc') })).toContain('__os_instant_bound');
      }
    });

    // SQL Server serves 2,098 parameters in one statement, Oracle 65,535 (both
    // measured). The cut carries the filter once and at most six of its own.
    const longest = (dialect === 'mssql' ? 2_098 : 65_535) - 6;
    it(`a list of up to ${longest} values in the filter is bound once; one more is read by the plain order`, async () => {
      const list = (length: number) => ({ status: { $in: Array.from({ length }, (_, i) => `s${i}`) } }) as FilterCondition;
      for (const direction of ['asc', 'desc'] as const) {
        const driver = new RecordingDriver(dialect, GRAIN[dialect].finer[0]);
        expect(await driver.read({ where: list(longest), orderBy: byAt(direction), limit: 5, offset: 10 })).toContain('__os_instant_bound');
        expect(driver.bound).toBeLessThanOrEqual(longest + 6);
        const over = await driver.read({ where: list(longest + 1), orderBy: byAt(direction), limit: 5, offset: 10 });
        expect(over).not.toContain('__os_instant');
        expect(over).toMatch(/order by .*(% 1000000|, 0\.001)/);
        expect(driver.bound).toBe(longest + 1 + 2);
      }
    });

    it('no limit, an instant that is not the first key: the plain order by the millisecond', async () => {
      const driver = new RecordingDriver(dialect, GRAIN[dialect].finer[0]);
      const whole = await driver.read({ orderBy: byAt('asc') });
      const second = await driver.read({ orderBy: [{ field: 'status', order: 'asc' }, { field: 'at', order: 'desc' }], limit: 5 });
      for (const sql of [whole, second]) {
        expect(sql).not.toContain('__os_instant');
        expect(sql).toMatch(/order by .*(% 1000000|, 0\.001)/);
      }
    });
  });
}

// ── Live ─────────────────────────────────────────────────────────────────────

/** What the two remote systems spell differently. */
interface Remote {
  dialect: Dialect;
  label: string;
  config: () => SqlDriverConfig;
  /** Run before the first table. */
  prepare: string[];
  table: (name: string) => string;
  external: (name: string, columns: string[]) => Row;
  drop: (kind: 'table' | 'view' | 'synonym', name: string) => string;
  instant: string;
  zoned: string;
  text: (length: number) => string;
  /** A literal of `instant`, or of `zoned` when an offset is given. */
  literal: (at: string, offset?: string) => string;
  /** The column's UTC text, cut (not rounded) at the millisecond. */
  presented: (column: string, zoned: boolean) => string;
  window: (limit: number, offset: number) => string;
  ids: (raw: any) => string[];
}

const SCHEMA = currentLiveSchema();

const REMOTES: Record<Dialect, Remote> = {
  mssql: {
    dialect: 'mssql',
    label: MSSQL_FEDERATION_CELL.label,
    config: MSSQL_FEDERATION_CELL.config,
    prepare: [`if schema_id('${SCHEMA}') is null exec('create schema [${SCHEMA}]')`],
    table: (name) => `[${SCHEMA}].[${name}]`,
    external: (name) => ({ remoteName: name, remoteSchema: SCHEMA }),
    drop: (kind, name) => `drop ${kind} if exists [${SCHEMA}].[${name}]`,
    instant: 'datetime2(7)',
    zoned: 'datetimeoffset(7)',
    text: (length) => `nvarchar(${length})`,
    literal: (at, offset) => `cast('${at}${offset ?? ''}' as ${offset === undefined ? 'datetime2(7)' : 'datetimeoffset(7)'})`,
    presented: (column, zoned) => `convert(char(23), ${zoned ? `convert(datetime2(7), switchoffset(${column}, '+00:00'))` : column}, 121)`,
    window: (limit, offset) => `offset ${offset} rows fetch next ${limit} rows only`,
    ids: (raw) => raw.map((row: Row) => row.id),
  },
  oracle: {
    dialect: 'oracle',
    label: ORACLE_CELL.label,
    config: ORACLE_CELL.config,
    prepare: [],
    table: (name) => name.toUpperCase(),
    external: (name, columns) => ({
      remoteName: name.toUpperCase(),
      columnMap: Object.fromEntries(columns.map((column) => [column === TENANT ? column : column.toUpperCase(), column])),
    }),
    drop: (kind, name) => `drop ${kind} ${name.toUpperCase()}`,
    instant: 'timestamp(7)',
    zoned: 'timestamp(7) with time zone',
    text: (length) => `varchar2(${length})`,
    literal: (at, offset) => `timestamp '${at}${offset === undefined ? '' : ` ${offset}`}'`,
    presented: (column, zoned) => `substr(to_char(${zoned ? `sys_extract_utc(${column})` : column}, 'YYYY-MM-DD HH24:MI:SS.FF9'), 1, 23)`,
    window: (limit, offset) => `offset ${offset} rows fetch next ${limit} rows only`,
    ids: (raw) => raw.map((row: Row) => row.ID),
  },
};

const ROWS = 120;
const FIELDS = {
  organization_id: { type: 'text' }, owner_id: { type: 'text' }, rank_no: { type: 'number' },
  updated_at: { type: 'datetime' }, due_at: { type: 'datetime' }, early_at: { type: 'datetime' },
};
/** Quoted in every statement below, so that Oracle keeps its case: the tenant wall is not mapped through `columnMap`. */
const TENANT = 'organization_id';
const COLUMNS = ['id', ...Object.keys(FIELDS)];
const EVENTS = 'os42900_events';

/** The id order and the stored order disagree inside every millisecond. */
const idAt = (i: number) => `r${String((i * 37) % ROWS).padStart(3, '0')}`;
/** 230 µs apart, off the microsecond: four or five rows to a millisecond, across a second's end. */
const stampAt = (i: number, day: string) => {
  const ticks = 9_900_000 + i * 2_301;
  return `${day} 10:00:0${Math.floor(ticks / 1e7)}.${String(ticks % 1e7).padStart(7, '0')}`;
};

function measureLive(remote: Remote): void {
  describe(`[#42900] paging a federated table by a datetime column — ${remote.label}`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
    let driver: SqlDriver;
    const sent: string[] = [];
    const quiet = (sql: string) => driver.getKnex().raw(sql).then(() => {}, () => {});
    const bind = (name: string, remoteName: string, columns = COLUMNS, fields: Row = FIELDS) => driver.registerExternalObject({
      name, fields, tenancy: { enabled: true, tenantField: 'organization_id' }, external: remote.external(remoteName, columns),
    } as any);
    const find = (query: Partial<QueryAST>, options: DriverOptions = BYPASS, object = EVENTS): Promise<Row[]> =>
      driver.find(object, { object, ...query } as QueryAST, options);
    const idsOf = async (query: Partial<QueryAST>, options?: DriverOptions, object?: string) => (await find(query, options, object)).map((r) => r.id);
    const bounded = () => sent.filter((sql) => sql.includes('__os_instant_bound')).length;

    beforeAll(async () => {
      driver = new SqlDriver(remote.config());
      driver.getKnex().on('query', (query: { sql: string }) => { sent.push(query.sql); });
      for (const sql of remote.prepare) await driver.getKnex().raw(sql);
      for (const kind of ['view', 'synonym'] as const) await quiet(remote.drop(kind, `${EVENTS}_${kind}`));
      await quiet(remote.drop('table', EVENTS));
      await driver.getKnex().raw(`create table ${remote.table(EVENTS)} (
        id ${remote.text(40)} not null primary key, "${TENANT}" ${remote.text(40)}, owner_id ${remote.text(40)}, rank_no int,
        updated_at ${remote.zoned}, due_at ${remote.instant}, early_at ${remote.instant})`);
      const rows = Array.from({ length: ROWS }, (_, i) => {
        // `updated_at` never NULL, its offsets alternate; every third `due_at`
        // is NULL; `early_at` lies before 1970. Another tenant holds the
        // earliest and the latest milliseconds, another owner every other row.
        const at = stampAt(i, '2026-02-01');
        const zoned = i % 2 === 0 ? remote.literal(at, '+00:00') : remote.literal(at.replace(' 10:', ' 15:'), '+05:00');
        return `select '${idAt(i)}' as id, '${i < 30 || i >= 90 ? 'org_b' : 'org_a'}' as o, '${i % 2 ? 'other' : 'me'}' as w, ${i % 4} as r, ${zoned} as u,`
          + ` ${i % 3 === 0 ? 'null' : remote.literal(at)} as d, ${remote.literal(stampAt(i, '1931-07-04'))} as e${remote.dialect === 'oracle' ? ' from dual' : ''}`;
      });
      await driver.getKnex().raw(`insert into ${remote.table(EVENTS)} (${COLUMNS.map((c) => (c === TENANT ? `"${c}"` : c)).join(', ')}) ${rows.join(' union all ')}`);
      bind(EVENTS, EVENTS);
    }, LIVE_CELL_TIMEOUT_MS);

    afterAll(async () => {
      for (const kind of ['view', 'synonym'] as const) await quiet(remote.drop(kind, `${EVENTS}_${kind}`));
      await quiet(remote.drop('table', EVENTS));
      await driver.disconnect();
    });

    /** The plain order by the presented millisecond; NULLs where the database puts them. */
    const reference = async (field: string, where: string, direction: Direction, before = ''): Promise<string[]> => {
      const at = remote.presented(field, field === 'updated_at');
      return remote.ids(await driver.getKnex().raw(
        `select id from ${remote.table(EVENTS)} where ${where} order by ${before} ${at} ${direction}, id ${direction}`));
    };
    const orderBy = (field: string, order: Direction): QueryAST['orderBy'] => [{ field, order }, { field: 'id', order }];

    const walk = async (field: string, direction: Direction, size: number): Promise<string[]> => {
      const past = direction === 'asc' ? '$gt' : '$lt';
      const seen: string[] = [];
      let where: FilterCondition | undefined;
      for (let page = 0; page <= ROWS; page++) {
        const rows = await find({ where, orderBy: orderBy(field, direction), limit: size });
        if (rows.length === 0) break;
        seen.push(...rows.map((r) => r.id));
        const last = rows[rows.length - 1];
        const at = new Date(last[field]).toISOString();
        where = { $or: [{ [field]: { [past]: at } }, { [field]: at, id: { [past]: last.id } }] } as FilterCondition;
      }
      return seen;
    };

    for (const field of ['updated_at', 'early_at']) {
      for (const size of [1, 5]) {
        for (const direction of ['asc', 'desc'] as const) {
          it(`${field}, page size ${size}, ${direction}: ${ROWS} rows, each once`, async () => {
            const seen = await walk(field, direction, size);
            expect({ rows: seen.length, distinct: new Set(seen).size }).toEqual({ rows: ROWS, distinct: ROWS });
          });
        }
      }
    }

    it('non-vacuity: the stored order is another one', async () => {
      const stored = remote.ids(await driver.getKnex().raw(`select id from ${remote.table(EVENTS)} order by updated_at, id`));
      expect(stored).not.toEqual(await reference('updated_at', '1 = 1', 'asc'));
    });

    const windows: Array<[number, number]> = [
      // Every split point of a millisecond, a NULL run and the end of the set.
      ...Array.from({ length: 10 }, (_, i): [number, number] => [i + 1, 0]),
      ...Array.from({ length: 18 }, (_, i): [number, number] => [7, i * 7]),
      [ROWS, 0], [ROWS + 10, 0], [5, ROWS - 2], [5, ROWS], [5, ROWS + 50],
    ];

    for (const field of ['updated_at', 'due_at', 'early_at']) {
      for (const direction of ['asc', 'desc'] as const) {
        it(`${field}, ${direction}: every window equals the plain order, short and empty pages included`, async () => {
          const all = await reference(field, '1 = 1', direction);
          const before = bounded();
          for (const [limit, offset] of windows) {
            expect(await idsOf({ orderBy: orderBy(field, direction), limit, offset }), `limit ${limit} offset ${offset}`).toEqual(all.slice(offset, offset + limit));
          }
          expect(bounded() - before).toBe(windows.length);
        });

        // The reverse pin: a bound cut over MORE rows than the page may show (one
        // condition fewer in the inner read) lands too early and the page is short.
        it(`${field}, ${direction}: the tenant wall and the read's filter bind the inner reads too`, async () => {
          const all = await reference(field, `"${TENANT}" = 'org_a' and owner_id = 'me'`, direction);
          for (const [limit, offset] of windows.filter(([, skip]) => skip <= 42)) {
            const ids = await idsOf({ where: { owner_id: 'me' }, orderBy: orderBy(field, direction), limit, offset }, { tenantId: 'org_a' } as DriverOptions);
            expect(ids, `limit ${limit} offset ${offset}`).toEqual(all.slice(offset, offset + limit));
          }
        });
      }
    }

    it('a range on the ordered column itself, from either side', async () => {
      const at = '2026-02-01T10:00:01.000Z';
      for (const [op, sql] of [['$gte', '>='], ['$lt', '<']] as const) {
        for (const direction of ['asc', 'desc'] as const) {
          const all = await reference('updated_at', `updated_at ${sql} ${remote.literal('2026-02-01 10:00:01', '+00:00')}`, direction);
          expect(all.length).toBeGreaterThan(10);
          expect(await idsOf({ where: { updated_at: { [op]: at } } as FilterCondition, orderBy: orderBy('updated_at', direction), limit: 9, offset: 2 }))
            .toEqual(all.slice(2, 11));
        }
      }
    });

    it('a filter with a list of 1,000 values, as a condition on a related record is lowered to', async () => {
      const all = await reference('updated_at', `owner_id = 'me'`, 'desc');
      const list = ['me', ...Array.from({ length: 999 }, (_, i) => `nobody${i}`)];
      expect(await idsOf({ where: { owner_id: { $in: list } } as FilterCondition, orderBy: orderBy('updated_at', 'desc'), limit: 9, offset: 2 }))
        .toEqual(all.slice(2, 11));
    });

    it('nothing matches, and a limit of zero: an empty page', async () => {
      expect(await find({ where: { owner_id: 'nobody' }, orderBy: orderBy('due_at', 'asc'), limit: 5 })).toEqual([]);
      expect(await find({ orderBy: orderBy('due_at', 'asc'), limit: 0 })).toEqual([]);
    });

    it('a projection, an unknown projected column, no limit, and an instant that is not the first key', async () => {
      const all = await reference('updated_at', '1 = 1', 'asc');
      const page = { orderBy: orderBy('updated_at', 'asc'), limit: 4 };
      expect(await find({ ...page, fields: ['id'] })).toEqual(all.slice(0, 4).map((id) => ({ id })));
      expect(await idsOf({ ...page, fields: ['id', 'no_such_column'] })).toEqual(all.slice(0, 4));
      expect(await idsOf({ orderBy: orderBy('updated_at', 'asc') })).toEqual(all);
      expect(await idsOf({ orderBy: [{ field: 'rank_no', order: 'asc' }, ...orderBy('updated_at', 'desc')!], limit: 30 }))
        .toEqual((await reference('updated_at', '1 = 1', 'desc', 'rank_no,')).slice(0, 30));
    });

    it('in a transaction, and with a row lock: the same order', async () => {
      const all = await reference('updated_at', '1 = 1', 'asc');
      const transaction = await driver.beginTransaction();
      try {
        const inTrx = { ...BYPASS, transaction } as DriverOptions;
        expect(await idsOf({ orderBy: orderBy('updated_at', 'asc'), limit: 9 }, inTrx)).toEqual(all.slice(0, 9));
        // Oracle has no row lock on a windowed read (ORA-02014 / ORA-03049), so the locked read is the whole one.
        expect(await idsOf({ orderBy: orderBy('updated_at', 'asc') }, { ...inTrx, lockRows: true } as DriverOptions)).toEqual(all);
      } finally {
        await driver.rollback(transaction);
      }
    });

    it('through a view and a synonym', async () => {
      const all = await reference('updated_at', '1 = 1', 'desc');
      const seen: Row = {};
      for (const kind of ['view', 'synonym'] as const) {
        const name = `${EVENTS}_${kind}`;
        const made = await driver.getKnex().raw(`create ${kind} ${remote.table(name)} ${kind === 'view' ? 'as select * from' : 'for'} ${remote.table(EVENTS)}`)
          .then(() => true, (error: Error) => error.message);
        expect(made, `create ${kind}`).toBe(true);
        bind(name, name);
        seen[kind] = await idsOf({ orderBy: orderBy('updated_at', 'desc'), limit: 6 }, BYPASS, name);
      }
      expect(seen).toEqual({ view: all.slice(0, 6), synonym: all.slice(0, 6) });
    });

    it('the last and the first instant the column can hold', async () => {
      const name = 'os42900_edge';
      await quiet(remote.drop('table', name));
      await driver.getKnex().raw(`create table ${remote.table(name)} (id ${remote.text(40)} not null primary key, noted ${remote.instant})`);
      try {
        const values = { a: '0001-01-01 00:00:00.0000000', b: '9999-12-31 23:59:59.9999999', c: '9999-12-31 23:59:59.9990000' };
        for (const [id, at] of Object.entries(values)) {
          await driver.getKnex().raw(`insert into ${remote.table(name)} (id, noted) values ('${id}', ${remote.literal(at)})`);
        }
        bind(name, name, ['id', 'noted'], { noted: { type: 'datetime' } });
        for (const limit of [1, 2, 3]) {
          expect(await idsOf({ orderBy: orderBy('noted', 'asc'), limit }, BYPASS, name)).toEqual(['a', 'b', 'c'].slice(0, limit));
          expect(await idsOf({ orderBy: orderBy('noted', 'desc'), limit }, BYPASS, name)).toEqual(['c', 'b', 'a'].slice(0, limit));
        }
      } finally {
        await quiet(remote.drop('table', name));
      }
    });

    it('a column retyped to text on the remote system: the read answers, in the stored order', async () => {
      const name = 'os42900_retyped';
      const make = async (type: string, value: (at: string) => string) => {
        await quiet(remote.drop('table', name));
        await driver.getKnex().raw(`create table ${remote.table(name)} (id ${remote.text(40)} not null primary key, noted ${type})`);
        for (const [id, at] of [['a', '2026-02-01 10:00:00.0009000'], ['b', '2026-02-01 10:00:00.0001000']]) {
          await driver.getKnex().raw(`insert into ${remote.table(name)} (id, noted) values ('${id}', ${value(at)})`);
        }
      };
      try {
        bind(name, name, ['id', 'noted'], { noted: { type: 'datetime' } });
        const read = () => idsOf({ orderBy: [{ field: 'noted', order: 'asc' }], limit: 5 }, BYPASS, name);
        await make(remote.instant, (at) => remote.literal(at));
        expect(await read()).toEqual(['a', 'b']);
        await make(remote.text(40), (at) => `'${at}'`);
        expect(await read()).toEqual(['b', 'a']);

        // In a transaction the error stands, because SQL Server has rolled the
        // transaction back by then and a second read would run outside it. The
        // reading is dropped all the same, so the next read is right.
        await make(remote.instant, (at) => remote.literal(at));
        const again = new SqlDriver(remote.config());
        try {
          again.registerExternalObject({ name, fields: { noted: { type: 'datetime' } }, external: remote.external(name, ['id', 'noted']) } as any);
          const query = { object: name, orderBy: [{ field: 'noted', order: 'asc' }], limit: 5 } as QueryAST;
          expect((await again.find(name, query, BYPASS)).map((r: Row) => r.id)).toEqual(['a', 'b']);
          await make(remote.text(40), (at) => `'${at}'`);
          const transaction = await again.beginTransaction();
          await expect(again.find(name, query, { ...BYPASS, transaction } as DriverOptions)).rejects.toMatchObject({ status: 500 });
          await again.rollback(transaction).catch(() => {});
          expect((await again.find(name, query, BYPASS)).map((r: Row) => r.id)).toEqual(['b', 'a']);
        } finally {
          await again.disconnect();
        }
      } finally {
        await quiet(remote.drop('table', name));
      }
    });
  });
}

if (MSSQL_FEDERATION_CELL.available) {
  measureLive(REMOTES.mssql);
} else {
  describe(`[#42900] paging a federated table by a datetime column — ${MSSQL_FEDERATION_CELL.label}`, () => {
    it.skipIf(!EXPECT_MSSQL_FEDERATION)(`is provisioned — set ${MSSQL_FEDERATION_CELL.env} to run it`, () => {
      expect.fail(`${MSSQL_FEDERATION_CELL.env} is unset while OS_EXPECT_MSSQL_FEDERATION=1`);
    });
  });
}

declareDialectCell(ORACLE_CELL, 'federated instant order', () => measureLive(REMOTES.oracle));
