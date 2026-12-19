// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42237] The native SQL strategy writes every declared member name into its
 * statement as ONE quoted identifier.
 *
 * A cube's dimension and measure keys, the order keys that name them, the
 * cube's table (`cube.sql`) and a join's table (`cube.joins[alias].name`) are
 * written by the author, and `CubeSchema` admits any string as a member key.
 * Each reaches the statement between ANSI double quotes; a quote character
 * inside the name is doubled, the SQL-standard rule, so the name reads as that
 * one name on every dialect this strategy compiles for — SQLite, PostgreSQL and
 * SQL Server read the doubled form directly, and the MySQL lowering
 * (`sql-identifier-quote.ts`) undoes the doubling and writes a backtick
 * identifier with the quote as a plain character.
 *
 * ## What these pins hold
 *
 * - **The statement text, per dialect** (no database): each site writes the
 *   name with its quote doubled — the dimension alias, the measure alias, the
 *   order key, the `FROM` table, a join's table, and the base table that
 *   qualifies a column and a join's `ON` clause.
 * - **The answer, on a real engine** (SQLite always; PostgreSQL where
 *   `OS_TEST_POSTGRES_URL` is set, MySQL where `OS_TEST_MYSQL_URL` is set —
 *   CI's Temporal Conformance job provisions both): an authored cube whose
 *   keys carry a quote, two quotes, or a space answers rows keyed by exactly
 *   the declared names, no other column, sorted by an odd selected key, and the
 *   native and ObjectQL faces agree.
 * - **The ObjectQL face's echo text, per dialect** (`/analytics/sql` for a cube
 *   served on the engine path): the same rule for the dimension alias, the
 *   measure alias, the `FROM` table and a join path's names, so the echo's exit lowering hands MySQL
 *   a backtick identifier holding the quote; a plain name echoes byte-identical
 *   to before; and a refusal at that exit writes the server line naming the
 *   object and the cube.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { Cube } from '@objectstack/spec/data';
import { AnalyticsServicePlugin } from '../plugin.js';
import { NativeSQLStrategy, orderClauseSql } from '../strategies/native-sql-strategy.js';
import { AnalyticsService } from '../analytics-service.js';
import type { DatasetScopedStrategyContext } from '../strategies/types.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const Q = '"';

const ITEM = 'os42237_item';

const ITEM_OBJECT = {
  name: ITEM,
  label: 'Member name item',
  fields: {
    status: { name: 'status', type: 'text' as const },
    amount: { name: 'amount', type: 'number' as const },
  },
};

const ROWS = [
  { id: 'i1', status: 'open', amount: 2 },
  { id: 'i2', status: 'open', amount: 3 },
  { id: 'i3', status: 'done', amount: 5 },
  { id: 'i4', status: 'blocked', amount: 1 },
] as const;

/** A dimension key with one quote in it. */
const DIM_ONE = `odd${Q}key_1`;
/** A dimension key with two quotes in it. */
const DIM_TWO = `odd_key_2${Q}, ${Q}status`;
/** A dimension key with a space in it. */
const DIM_SPACE = 'spaced name';
/** A measure key with one quote in it. */
const MEASURE_ONE = `odd${Q}total_1`;
/** A measure key with two quotes in it. */
const MEASURE_TWO = `odd_total_2${Q}, ${Q}amount`;

const CUBE_NAME = 'os42237_cube';
const CUBE = {
  name: CUBE_NAME,
  title: 'Member name cube',
  sql: ITEM,
  public: true,
  measures: {
    count: { type: 'count', sql: '*', label: 'Rows' },
    [MEASURE_ONE]: { type: 'sum', sql: 'amount', label: 'Total one' },
    [MEASURE_TWO]: { type: 'sum', sql: 'amount', label: 'Total two' },
  },
  dimensions: {
    status: { type: 'string', sql: 'status', label: 'Status' },
    [DIM_ONE]: { type: 'string', sql: 'status', label: 'Status one' },
    [DIM_TWO]: { type: 'string', sql: 'status', label: 'Status two' },
    [DIM_SPACE]: { type: 'string', sql: 'status', label: 'Status spaced' },
  },
} as unknown as Cube;

/** Sum of `amount` per `status`, ascending by status. */
const SUM_BY_STATUS: Array<[string, number]> = [['blocked', 1], ['done', 5], ['open', 5]];

/** The name doubled-quoted, the ANSI identifier. */
const ansi = (name: string) => `"${name.replace(/"/g, '""')}"`;

type Row = Record<string, unknown>;
const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } };

/** Rows as tuples of the named columns; a numeric cell reads as a number on every dialect. */
const tuples = (rows: unknown, columns: readonly string[]) =>
  (rows as Row[]).map((row) =>
    columns.map((c) => (typeof row[c] === 'number' || /^-?\d+(\.\d+)?$/.test(String(row[c])) ? Number(row[c]) : row[c])),
  );

/** A statement-only context: the strategy compiles for `dialect` and runs nothing. */
const textCtx = (cube: Cube, dialect: string) =>
  ({
    getCube: (name: string) => (name === cube.name ? cube : undefined),
    queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: false, inMemory: false }),
    sqlDialect: () => dialect,
    executeRawSql: async () => [],
  }) as unknown as DatasetScopedStrategyContext;

const sqlFor = async (cube: Cube, query: Record<string, unknown>, dialect = 'sqlite') =>
  (await new NativeSQLStrategy().generateSql({ cube: cube.name, ...query } as any, textCtx(cube, dialect))).sql;

describe('[#42237] the statement text: every declared name is one quoted identifier', () => {
  it('a dimension key is its own select alias, its quote doubled', async () => {
    const sql = await sqlFor(CUBE, { dimensions: [DIM_ONE, DIM_TWO, DIM_SPACE], measures: ['count'] });
    expect(sql).toBe(
      `SELECT "status" AS ${ansi(DIM_ONE)}, "status" AS ${ansi(DIM_TWO)}, "status" AS ${ansi(DIM_SPACE)}, `
        + `COUNT(*) AS "count" FROM "${ITEM}" GROUP BY "status", "status", "status"`,
    );
  });

  it('a measure key is its own select alias, its quote doubled', async () => {
    const sql = await sqlFor(CUBE, { measures: [MEASURE_ONE, MEASURE_TWO] });
    expect(sql).toBe(
      `SELECT COALESCE(SUM("amount"), 0) AS ${ansi(MEASURE_ONE)}, COALESCE(SUM("amount"), 0) AS ${ansi(MEASURE_TWO)} `
        + `FROM "${ITEM}"`,
    );
  });

  it('an order key names the select alias, its quote doubled', () => {
    expect(orderClauseSql({ [DIM_ONE]: 'asc', [MEASURE_TWO]: 'desc' }, 'sqlite')).toBe(
      ` ORDER BY ${ansi(DIM_ONE)} ASC NULLS LAST, ${ansi(MEASURE_TWO)} DESC NULLS LAST`,
    );
  });

  it('the cube table is the FROM identifier, its quote doubled', async () => {
    const table = `odd${Q}table`;
    const cube = { ...CUBE, name: 'os42237_table_cube', sql: table } as unknown as Cube;
    expect(await sqlFor(cube, { measures: ['count'] })).toBe(`SELECT COUNT(*) AS "count" FROM ${ansi(table)}`);
  });

  it('a join table, the base table that qualifies a column and the ON clause carry the quote doubled', async () => {
    const table = `odd${Q}base`;
    const joined = `odd${Q}owner`;
    const cube = {
      name: 'os42237_join_cube',
      title: 'Member name join cube',
      sql: table,
      public: true,
      measures: { amount: { type: 'sum', sql: 'amount', label: 'Amount' } },
      dimensions: {
        status: { type: 'string', sql: 'status', label: 'Status' },
        'owner.region': { type: 'string', sql: 'owner.region', label: 'Owner region' },
      },
      joins: { owner: { name: joined, relationship: 'many_to_one', sql: '{CUBE}.owner = {owner}.id' } },
    } as unknown as Cube;
    const sql = await sqlFor(cube, { dimensions: ['status', 'owner.region'], measures: ['amount'] });
    expect(sql).toBe(
      `SELECT ${ansi(table)}."status" AS "status", "owner"."region" AS "owner.region", `
        + `COALESCE(SUM(${ansi(table)}."amount"), 0) AS "amount" FROM ${ansi(table)} `
        + `LEFT JOIN ${ansi(joined)} "owner" ON ${ansi(table)}."owner" = "owner"."id" `
        + `GROUP BY ${ansi(table)}."status", "owner"."region"`,
    );
  });

  it('PostgreSQL and SQL Server get the same ANSI text; MySQL a backtick identifier holding the quote', async () => {
    const query = { dimensions: [DIM_ONE], measures: [MEASURE_TWO], order: { [DIM_ONE]: 'asc' } };
    const sqlite = await sqlFor(CUBE, query, 'sqlite');
    expect(sqlite).toContain(`AS ${ansi(DIM_ONE)}`);
    expect(await sqlFor(CUBE, query, 'postgres')).toBe(sqlite);
    expect(await sqlFor(CUBE, query, 'mssql')).toBe(sqlite.replace(' NULLS LAST', ''));
    const mysql = await sqlFor(CUBE, query, 'mysql');
    expect(mysql).toBe(
      `SELECT \`status\` AS \`${DIM_ONE}\`, COALESCE(SUM(\`amount\`), 0) AS \`${MEASURE_TWO}\` FROM \`${ITEM}\` `
        + `GROUP BY \`status\` ORDER BY \`${DIM_ONE}\` ASC`,
    );
  });

  it('CONTROL: an authored expression `sql` is still written verbatim, so an unlowerable one is still refused on MySQL', async () => {
    const cube = {
      name: 'os42237_expression_cube',
      title: 'Member name expression cube',
      sql: ITEM,
      public: true,
      measures: { count: { type: 'count', sql: '*', label: 'Rows' } },
      dimensions: { odd_key_3: { type: 'string', sql: 'status /*', label: 'Open comment' } },
    } as unknown as Cube;
    const query = { dimensions: ['odd_key_3'], measures: ['count'] };
    expect(await sqlFor(cube, query, 'sqlite')).toBe(
      `SELECT status /* AS "odd_key_3", COUNT(*) AS "count" FROM "${ITEM}" GROUP BY status /*`,
    );
    const err = await sqlFor(cube, query, 'mysql').then(
      () => { throw new Error('expected a refusal, got a statement'); },
      (e) => e as Error & { code?: string; status?: number },
    );
    expect(err.code).toBe('INTERNAL_ERROR');
    expect(err.status).toBe(500);
  });

  it('CONTROL: a plain name compiles byte-identical to the undoubled spelling', async () => {
    expect(await sqlFor(CUBE, { dimensions: ['status'], measures: ['count'], order: { status: 'asc' } })).toBe(
      `SELECT "status" AS "status", COUNT(*) AS "count" FROM "${ITEM}" GROUP BY "status" ORDER BY "status" ASC NULLS LAST`,
    );
  });
});

/** A logger that keeps every line it is handed, by level. */
interface RecordingLogger {
  lines: { level: string; message: string }[];
  debug(): void;
  info(): void;
  warn(message: string): void;
  error(message: string): void;
  child(): RecordingLogger;
}
const recordingLogger = (): RecordingLogger => {
  const lines: RecordingLogger['lines'] = [];
  const logger: RecordingLogger = {
    lines,
    debug() {},
    info() {},
    warn(message: string) { lines.push({ level: 'warn', message }); },
    error(message: string) { lines.push({ level: 'error', message }); },
    child() { return logger; },
  };
  return logger;
};

/**
 * The ObjectQL face's echo for `dialect`, through the service a host builds
 * from authored cubes; the engine is never asked to run anything.
 */
const echoFor = async (
  cube: Cube,
  query: Record<string, unknown>,
  dialect: string,
  logger = recordingLogger(),
  relationships?: Set<string>,
) => {
  const svc = new AnalyticsService({
    cubes: [cube],
    queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }),
    sqlDialect: () => dialect as never,
    executeAggregate: async () => [],
    ...(relationships ? { getAllowedRelationships: () => relationships } : {}),
    logger,
  } as any);
  return (await svc.generateSql({ cube: cube.name, ...query } as any)).sql;
};

/** The backtick identifier MySQL reads, its own quote doubled. */
const tick = (name: string) => `\`${name.replace(/`/g, '``')}\``;

describe('[#42237] the ObjectQL echo: every declared name is one quoted identifier', () => {
  const query = { dimensions: [DIM_ONE], measures: [MEASURE_ONE], order: { [DIM_ONE]: 'asc' } };

  it.each(['sqlite', 'postgres'])('%s: the dimension and measure aliases carry the quote doubled', async (dialect) => {
    expect(await echoFor(CUBE, query, dialect)).toBe(
      `SELECT status AS ${ansi(DIM_ONE)}, SUM(amount) AS ${ansi(MEASURE_ONE)} FROM "${ITEM}" `
        + `GROUP BY status ORDER BY ${ansi(DIM_ONE)} ASC NULLS LAST`,
    );
  });

  it('mysql: each alias is a backtick identifier holding the quote as a plain character', async () => {
    expect(await echoFor(CUBE, query, 'mysql')).toBe(
      `SELECT status AS ${tick(DIM_ONE)}, SUM(amount) AS ${tick(MEASURE_ONE)} FROM ${tick(ITEM)} `
        + `GROUP BY status ORDER BY ${tick(DIM_ONE)} ASC`,
    );
  });

  it('mysql: one odd key alone echoes text, for a dimension and for a measure', async () => {
    expect(await echoFor(CUBE, { dimensions: [DIM_ONE], measures: ['count'] }, 'mysql')).toBe(
      `SELECT status AS ${tick(DIM_ONE)}, COUNT(*) AS \`count\` FROM ${tick(ITEM)} GROUP BY status`,
    );
    expect(await echoFor(CUBE, { dimensions: ['status'], measures: [MEASURE_TWO] }, 'mysql')).toBe(
      `SELECT status AS \`status\`, SUM(amount) AS ${tick(MEASURE_TWO)} FROM ${tick(ITEM)} GROUP BY status`,
    );
  });

  it('the cube table is the FROM identifier, its quote doubled', async () => {
    const table = `odd${Q}table`;
    const cube = { ...CUBE, name: 'os42237_echo_table_cube', sql: table } as unknown as Cube;
    expect(await echoFor(cube, { measures: ['count'] }, 'sqlite')).toBe(`SELECT COUNT(*) AS "count" FROM ${ansi(table)}`);
    expect(await echoFor(cube, { measures: ['count'] }, 'mysql')).toBe(`SELECT COUNT(*) AS \`count\` FROM ${tick(table)}`);
  });

  it('CONTROL: plain names echo byte-identical to the undoubled spelling', async () => {
    const plain = { dimensions: ['status'], measures: ['count'], order: { status: 'asc' } };
    expect(await echoFor(CUBE, plain, 'sqlite')).toBe(
      `SELECT status AS "status", COUNT(*) AS "count" FROM "${ITEM}" GROUP BY status ORDER BY "status" ASC NULLS LAST`,
    );
    expect(await echoFor(CUBE, plain, 'mysql')).toBe(
      `SELECT status AS \`status\`, COUNT(*) AS \`count\` FROM \`${ITEM}\` GROUP BY status ORDER BY \`status\` ASC`,
    );
  });

  it('CONTROL: a cross-object dimension echoes its join byte-identical to the undoubled spelling', async () => {
    const cube = {
      name: 'os42237_echo_join_cube',
      title: 'Echo join cube',
      sql: 'opportunity',
      public: true,
      measures: { revenue: { type: 'sum', sql: 'amount', label: 'Revenue' } },
      dimensions: { region: { type: 'string', sql: 'account.region', label: 'Region' } },
    } as unknown as Cube;
    expect(await echoFor(cube, { dimensions: ['region'], measures: ['revenue'] }, 'sqlite', undefined, new Set(['account']))).toBe(
      `SELECT "account"."region" AS "region", SUM(amount) AS "revenue" FROM "opportunity" `
        + `LEFT JOIN "account" ON "opportunity"."account" = "account"."id" GROUP BY "account"."region"`,
    );
  });

  it('a cross-object column named with a quote is one identifier in the join path', async () => {
    const attr = `odd${Q}attr`;
    const cube = {
      name: 'os42237_echo_join_attr_cube',
      title: 'Echo join attribute cube',
      sql: 'opportunity',
      public: true,
      measures: { revenue: { type: 'sum', sql: 'amount', label: 'Revenue' } },
      dimensions: { region: { type: 'string', sql: `account.${attr}`, label: 'Region' } },
    } as unknown as Cube;
    const query = { dimensions: ['region'], measures: ['revenue'] };
    const join = new Set(['account']);
    expect(await echoFor(cube, query, 'sqlite', undefined, join)).toBe(
      `SELECT "account".${ansi(attr)} AS "region", SUM(amount) AS "revenue" FROM "opportunity" `
        + `LEFT JOIN "account" ON "opportunity"."account" = "account"."id" GROUP BY "account".${ansi(attr)}`,
    );
    expect(await echoFor(cube, query, 'mysql', undefined, join)).toBe(
      `SELECT \`account\`.${tick(attr)} AS \`region\`, SUM(amount) AS \`revenue\` FROM \`opportunity\` `
        + `LEFT JOIN \`account\` ON \`opportunity\`.\`account\` = \`account\`.\`id\` GROUP BY \`account\`.${tick(attr)}`,
    );
  });

  it('a refusal at the echo exit writes the server line naming the object and the cube', async () => {
    const cube = {
      name: 'os42237_echo_expression_cube',
      title: 'Echo expression cube',
      sql: ITEM,
      public: true,
      measures: { count: { type: 'count', sql: '*', label: 'Rows' } },
      dimensions: { odd_key_3: { type: 'string', sql: 'status /*', label: 'Open comment' } },
    } as unknown as Cube;
    const logger = recordingLogger();
    const err = await echoFor(cube, { dimensions: ['odd_key_3'], measures: ['count'] }, 'mysql', logger).then(
      () => { throw new Error('expected a refusal, got a statement'); },
      (e) => e as Error & { code?: string; status?: number },
    );
    expect(err.code).toBe('INTERNAL_ERROR');
    expect(err.status).toBe(500);
    const refusals = logger.lines.filter((l) => l.message.includes('identifier-quote refusal'));
    expect(refusals).toHaveLength(1);
    expect(refusals[0].level).toBe('error');
    expect(refusals[0].message).toContain(`object "${ITEM}" (cube "os42237_echo_expression_cube")`);
    expect(refusals[0].message).toContain('has an unterminated comment');
  });
});

interface Cell {
  id: 'sqlite' | 'pg' | 'mysql';
  env: string | null;
  config: () => Record<string, unknown> | null;
}

const CELLS: readonly Cell[] = [
  {
    id: 'sqlite',
    env: null,
    config: () => ({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
  },
  {
    id: 'pg',
    env: 'OS_TEST_POSTGRES_URL',
    config: () => (process.env.OS_TEST_POSTGRES_URL ? { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } : null),
  },
  {
    id: 'mysql',
    env: 'OS_TEST_MYSQL_URL',
    config: () => (process.env.OS_TEST_MYSQL_URL ? { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL } : null),
  },
];

const FACES = ['native', 'objectql'] as const;
type Face = (typeof FACES)[number];

for (const cell of CELLS) {
  const config = cell.config();
  describe.skipIf(!config)(
    `[#42237] declared member names answer under their own names (${cell.id})${config ? '' : ` (skipped: set ${cell.env} to run this cell)`}`,
    () => {
      let driver: any;
      let engine: ObjectQL;
      const services: Partial<Record<Face, AnalyticsService>> = {};

      const dropTables = async () => {
        if (cell.id === 'sqlite') return;
        await driver?.execute(`drop table if exists ${ITEM}`).catch(() => {});
      };

      const query = (face: Face, body: Record<string, unknown>) =>
        services[face]!.query({ cube: CUBE_NAME, ...body } as any);

      beforeAll(async () => {
        driver = new SqlDriver(config as any);
        await dropTables();
        engine = new ObjectQL({ logger: quiet } as any);
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject(ITEM_OBJECT as any);
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        for (const row of ROWS) await engine.insert(ITEM, { ...row } as any);

        for (const [face, caps] of [
          ['native', undefined],
          ['objectql', () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false })],
        ] as const) {
          const registered: Record<string, unknown> = {};
          await new AnalyticsServicePlugin({ cubes: [CUBE], ...(caps ? { queryCapabilities: caps } : {}) } as any).init({
            getService: (name: string) => (name === 'data' ? engine : registered[name]),
            registerService: (name: string, svc: unknown) => { registered[name] = svc; },
            replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
            hook: () => {},
            logger: quiet,
          } as never);
          services[face] = registered.analytics as AnalyticsService;
        }
      });

      afterAll(async () => {
        await dropTables();
        try { await engine?.destroy(); } catch { /* noop */ }
      });

      for (const face of FACES) {
        it(`${face}: a dimension key with a quote answers under that key`, async () => {
          const res = await query(face, { dimensions: [DIM_ONE], measures: ['count'], order: { [DIM_ONE]: 'asc' } });
          for (const row of res.rows as Row[]) expect(Object.keys(row).sort()).toEqual([DIM_ONE, 'count'].sort());
          expect(tuples(res.rows, [DIM_ONE, 'count'])).toEqual([['blocked', 1], ['done', 1], ['open', 2]]);
        });

        it(`${face}: a measure key with a quote answers under that key`, async () => {
          const res = await query(face, { dimensions: ['status'], measures: [MEASURE_ONE], order: { status: 'asc' } });
          for (const row of res.rows as Row[]) expect(Object.keys(row).sort()).toEqual([MEASURE_ONE, 'status'].sort());
          expect(tuples(res.rows, ['status', MEASURE_ONE])).toEqual(SUM_BY_STATUS);
        });

        it(`${face}: keys with two quotes answer exactly the declared columns, no other`, async () => {
          const res = await query(face, { dimensions: [DIM_TWO], measures: [MEASURE_TWO], order: { [DIM_TWO]: 'asc' } });
          expect(res.rows.length).toBe(3);
          for (const row of res.rows as Row[]) expect(Object.keys(row).sort()).toEqual([DIM_TWO, MEASURE_TWO].sort());
          expect(tuples(res.rows, [DIM_TWO, MEASURE_TWO])).toEqual(SUM_BY_STATUS);
        });

        it(`${face}: an order key on a selected odd key sorts by it`, async () => {
          const res = await query(face, {
            dimensions: [DIM_SPACE],
            measures: [MEASURE_ONE],
            order: { [MEASURE_ONE]: 'desc', [DIM_SPACE]: 'asc' },
          });
          for (const row of res.rows as Row[]) expect(Object.keys(row).sort()).toEqual([DIM_SPACE, MEASURE_ONE].sort());
          expect(tuples(res.rows, [DIM_SPACE, MEASURE_ONE])).toEqual([['done', 5], ['open', 5], ['blocked', 1]]);
        });
      }

      it('the native and ObjectQL faces answer the same rows for every odd key at once', async () => {
        const body = {
          dimensions: [DIM_ONE, DIM_TWO, DIM_SPACE],
          measures: [MEASURE_ONE, MEASURE_TWO],
          order: { [DIM_ONE]: 'asc' },
        };
        const columns = [DIM_ONE, DIM_TWO, DIM_SPACE, MEASURE_ONE, MEASURE_TWO];
        const native = await query('native', body);
        const objectql = await query('objectql', body);
        expect(tuples(native.rows, columns)).toEqual(tuples(objectql.rows, columns));
        expect(tuples(native.rows, columns)).toEqual(SUM_BY_STATUS.map(([s, n]) => [s, s, s, n, n]));
        for (const row of native.rows as Row[]) expect(Object.keys(row).sort()).toEqual([...columns].sort());
      });
    },
  );
}
