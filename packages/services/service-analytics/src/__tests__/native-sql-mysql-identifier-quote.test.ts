// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41875] The analytics SQL runs on MySQL: identifiers leave the compilers in
 * the executing dialect's quote.
 *
 * ## The shape this closes
 *
 * Every compiler in this package writes identifiers ANSI-quoted (`"name"`).
 * MySQL's stock `sql_mode` has no `ANSI_QUOTES`, so there `"name"` is a string
 * literal: measured on MySQL 8.0.46, `POST /api/v1/analytics/query`
 * `{ cube, measures: ['count'] }` and `POST /api/v1/analytics/dataset/query`
 * answered 500 `DATABASE_ERROR` (`ER_PARSE_ERROR … near '"showcase_task"
 * GROUP BY "status"'`), and `/api/v1/analytics/sql` echoed
 * `SELECT COUNT(*) AS "count" FROM "showcase_task"`.
 *
 * ## The cells, and what each one's evidence is
 *
 *   - **sqlite → EXECUTED**, every run: the bytes are unchanged (ANSI quotes).
 *   - **postgres → EXECUTED** where `OS_TEST_POSTGRES_URL` is set, a named skip
 *     otherwise: the bytes are unchanged (ANSI quotes).
 *   - **mysql → EXECUTED** where `OS_TEST_MYSQL_URL` is set, a named skip
 *     otherwise: the statement carries backtick identifiers and no `"`, and
 *     answers the rows the other engines answer. CI provisions both URLs for
 *     this package in the Temporal Conformance job (`.github/workflows/ci.yml`).
 *
 * Each executed cell drives the issue's two doors through the plugin — a cube
 * query and a dataset query — plus the `/analytics/sql` dry run, and through
 * the strategy directly: a read scope (the read-scope compiler's `quoteIdent`
 * fragment), a relationship join, and a group-count window, whose alias the
 * strategy finds again in the statement it ran.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { Cube } from '@objectstack/spec/data';
import type { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { NativeSQLStrategy } from '../strategies/native-sql-strategy.js';
import type { DatasetScopedStrategyContext } from '../strategies/types.js';
import { compileScopedFilterToSql } from '../read-scope-sql.js';
import { lowerIdentifierQuotes, quoteSqlIdentifier } from '../sql-identifier-quote.js';
import { withGroupCountRequest, type GroupCountRequest } from '../dataset-group-count.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const TASK = 'os41875_task';
const OWNER = 'os41875_owner';

const OWNER_OBJECT = {
  name: OWNER,
  label: 'Identifier quote owner',
  fields: { region: { name: 'region', type: 'text' as const } },
};

const TASK_OBJECT = {
  name: TASK,
  label: 'Identifier quote task',
  fields: {
    status: { name: 'status', type: 'text' as const },
    est_hours: { name: 'est_hours', type: 'number' as const },
    owner: { name: 'owner', type: 'lookup' as const, reference: OWNER },
  },
};

const OWNERS = [
  { id: 'o1', region: 'east' },
  { id: 'o2', region: 'west' },
] as const;

const TASKS = [
  { id: 't1', status: 'open', est_hours: 2, owner: 'o1' },
  { id: 't2', status: 'open', est_hours: 3, owner: 'o2' },
  { id: 't3', status: 'done', est_hours: 5, owner: 'o1' },
  { id: 't4', status: 'blocked', est_hours: 1, owner: 'o2' },
] as const;

const CUBE = TASK;
const CUBES = [
  {
    name: CUBE,
    title: 'Identifier quote cube',
    sql: TASK,
    public: true,
    measures: {
      count: { type: 'count', sql: 'id', label: 'Count' },
      est_hours: { type: 'sum', sql: 'est_hours', label: 'Hours' },
    },
    dimensions: {
      status: { type: 'string', sql: 'status', label: 'Status' },
      'owner.region': { type: 'string', sql: 'owner.region', label: 'Owner region' },
    },
    joins: { owner: { name: OWNER, relationship: 'many_to_one', sql: '{CUBE}.owner = {owner}.id' } },
  },
] as unknown as Cube[];

const DATASET = {
  name: 'os41875_task_metrics',
  label: 'Identifier quote dataset',
  object: TASK,
  dimensions: [{ name: 'status', field: 'status', type: 'string' }],
  measures: [{ name: 'est_hours', aggregate: 'sum', field: 'est_hours' }],
};

/** The card's step 2 body. */
const CUBE_COUNT = { cube: CUBE, measures: ['count'] };
/** The card's step 3 selection. */
const DATASET_SELECTION = { dimensions: ['status'], measures: ['est_hours'], order: { status: 'asc' } };
const HOURS_BY_STATUS = [['blocked', 1], ['done', 5], ['open', 5]];

type Row = Record<string, unknown>;
const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } };

/** Rows as tuples of the named columns; a numeric cell reads as a number on every dialect. */
const tuples = (rows: unknown, columns: readonly string[]) =>
  (rows as Row[]).map((row) => columns.map((c) => (typeof row[c] === 'number' || /^-?\d+(\.\d+)?$/.test(String(row[c])) ? Number(row[c]) : row[c])));

type Refusal = Error & { code?: string; status?: number };

/** The error `run` throws; fails the test when it returns. */
const refusalOf = (run: () => unknown): Refusal => {
  try {
    run();
  } catch (e) {
    return e as Refusal;
  }
  throw new Error('expected a refusal, got a result');
};

/** The refusal's message and fields name the token, not the statement. */
const expectBoundedMessage = (err: Refusal, names: readonly string[]) => {
  const carried = `${err.message}\n${JSON.stringify(err)}`;
  for (const name of names) expect(carried, name).not.toContain(name);
  expect(carried).not.toMatch(/SELECT|WHERE|DATE\(/);
  expect(err.message, 'no quoted identifier in the message').not.toMatch(/["`]/);
};

describe('[#41875] quoteSqlIdentifier / lowerIdentifierQuotes — the identifier quote per dialect', () => {
  it('MySQL takes a backtick identifier; every other dialect the ANSI one', () => {
    expect(quoteSqlIdentifier('status', 'mysql')).toBe('`status`');
    for (const dialect of ['sqlite', 'postgres', 'mssql', 'unknown', undefined] as const) {
      expect(quoteSqlIdentifier('status', dialect), String(dialect)).toBe('"status"');
    }
  });

  it('a whole statement is lowered on MySQL, literals, comments and backtick identifiers untouched', () => {
    const ansi = `SELECT "t"."status" AS "status", COUNT(*) AS "count" FROM "task" "t" WHERE "t"."note" <> '' `
      + `AND "t"."tags" = '["a"]' AND "t"."x" = 'it''s "q"' AND \`t\`.\`y\` = 'a\\'"b' /* "c" */ GROUP BY "t"."status"`;
    expect(lowerIdentifierQuotes(ansi, 'mysql')).toBe(
      'SELECT `t`.`status` AS `status`, COUNT(*) AS `count` FROM `task` `t` WHERE `t`.`note` <> \'\' '
        + 'AND `t`.`tags` = \'["a"]\' AND `t`.`x` = \'it\'\'s "q"\' AND `t`.`y` = \'a\\\'"b\' /* "c" */ GROUP BY `t`.`status`',
    );
  });

  it('CONTROL: every dialect but MySQL gets its input back byte for byte', () => {
    const ansi = 'SELECT COUNT(*) AS "count" FROM "task" WHERE "x" = \'"y"\'';
    for (const dialect of ['sqlite', 'postgres', 'mssql', 'unknown'] as const) {
      expect(lowerIdentifierQuotes(ansi, dialect), dialect).toBe(ansi);
    }
  });

  it('an embedded quote is re-escaped for the target quote, and an unterminated token is refused', () => {
    expect(lowerIdentifierQuotes('SELECT "a""b", "c`d"', 'mysql')).toBe('SELECT `a"b`, `c``d`');
    expect(() => lowerIdentifierQuotes('SELECT "a FROM t', 'mysql')).toThrow(/unterminated quoted identifier/);
    expect(() => lowerIdentifierQuotes("SELECT \"a\" FROM t WHERE x = 'y", 'mysql')).toThrow(/unterminated string literal/);
  });

  it('a lowering failure on a statement answers INTERNAL_ERROR / 500', () => {
    const statement = 'SELECT "os41875_secret_col" FROM "os41875_secret_table" WHERE "os41875_secret_col = 1';
    const err = refusalOf(() => lowerIdentifierQuotes(statement, 'mysql'));
    expect(err.code).toBe('INTERNAL_ERROR');
    expect(err.status).toBe(500);
    expectBoundedMessage(err, ['os41875_secret_col', 'os41875_secret_table']);
  });

  it('a lowering failure on a read scope answers READ_SCOPE_COMPILE_FAILED / 500', () => {
    const scope = { os41875_policy_due: { $gt: '2026-01-01' }, os41875_policy_region: 'east' } as never;
    // A host column repair that leaves a quote open: the scope is unlowerable on MySQL.
    const broken = (field: string, col: string) => (field === 'os41875_policy_due' ? `DATE(${col}, "` : col);
    const err = refusalOf(() => compileScopedFilterToSql(scope, TASK, { dialect: 'mysql', coerceTemporalFilterColumn: broken }));
    expect(err.code).toBe('READ_SCOPE_COMPILE_FAILED');
    expect(err.status).toBe(500);
    expectBoundedMessage(err, ['os41875_policy_due', 'os41875_policy_region', TASK]);
    // CONTROL: the same scope lowers once the repair is well formed, and on a dialect that is not lowered.
    expect(compileScopedFilterToSql(scope, TASK, { dialect: 'mysql' }).sql).toContain('`os41875_policy_due`');
    expect(compileScopedFilterToSql(scope, TASK, { dialect: 'postgres', coerceTemporalFilterColumn: broken }).sql).toContain('DATE(');
  });

  it('the read-scope compiler returns its scope in the dialect it is told will run it', () => {
    const scope = { owner: { $in: ['o1'] }, status: { $ne: 'done' } } as never;
    const mysql = compileScopedFilterToSql(scope, TASK, { dialect: 'mysql' });
    expect(mysql.sql).not.toContain('"');
    expect(mysql.sql).toContain('`os41875_task`.`owner`');
    const pg = compileScopedFilterToSql(scope, TASK, { dialect: 'postgres' });
    expect(pg.sql).toContain('"os41875_task"."owner"');
    expect(pg.params).toEqual(mysql.params);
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

for (const cell of CELLS) {
  const config = cell.config();
  describe.skipIf(!config)(
    `[#41875] the analytics statement runs in its dialect's identifier quote (${cell.id})${config ? '' : ` (skipped: set ${cell.env} to run this cell)`}`,
    () => {
      let driver: any;
      let engine: ObjectQL;
      let analytics: AnalyticsService;
      /** Every raw statement the engine ran, in order. */
      const executed: string[] = [];

      /** The identifier quote this cell's statements must carry, and the one they must not. */
      const ident = (name: string) => (cell.id === 'mysql' ? `\`${name}\`` : `"${name}"`);
      const expectDialectQuotes = (sql: string) => {
        if (cell.id === 'mysql') expect(sql, sql).not.toContain('"');
        else expect(sql, sql).not.toContain('`');
      };

      const dropTables = async () => {
        if (cell.id === 'sqlite') return;
        for (const table of [TASK, OWNER]) await driver?.execute(`drop table if exists ${table}`).catch(() => {});
      };

      const ran = async <T>(fn: () => Promise<T>) => {
        const before = executed.length;
        const res = await fn();
        return { res, statements: executed.slice(before) };
      };

      /** A strategy context over this engine, the plugin's raw-SQL bridge restated, with an optional read scope. */
      const strategyCtx = (readScope?: (object: string) => unknown) => ({
        getCube: (name: string) => (name === CUBE ? CUBES[0] : undefined),
        queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: false, inMemory: false }),
        sqlDialect: () => driver.dialectName,
        ...(readScope ? { getReadScope: readScope } : {}),
        executeRawSql: async (object: string, sql: string, params: unknown[]) => {
          const result = await (engine as any).execute(sql.replace(/\$(\d+)/g, '?'), { args: params, object });
          if (Array.isArray(result)) return Array.isArray(result[0]) ? result[0] : result; // mysql2: [rows, fields]
          return (result as { rows: Row[] }).rows;
        },
      }) as unknown as DatasetScopedStrategyContext;

      beforeAll(async () => {
        driver = new SqlDriver(config as any);
        await dropTables();
        engine = new ObjectQL({ logger: quiet } as any);
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject(OWNER_OBJECT as any);
        engine.registry.registerObject(TASK_OBJECT as any);
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        for (const row of OWNERS) await engine.insert(OWNER, { ...row } as any);
        for (const row of TASKS) await engine.insert(TASK, { ...row } as any);

        const realExecute = (engine as any).execute.bind(engine);
        (engine as any).execute = (sql: unknown, opts?: unknown) => {
          executed.push(String(sql));
          return realExecute(sql, opts);
        };

        const registered: Record<string, unknown> = {};
        await new AnalyticsServicePlugin({ cubes: CUBES, debugSql: true } as any).init({
          getService: (name: string) => (name === 'data' ? engine : registered[name]),
          registerService: (name: string, svc: unknown) => { registered[name] = svc; },
          replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
          hook: () => {},
          logger: quiet,
        } as never);
        analytics = registered.analytics as AnalyticsService;
      });

      afterAll(async () => {
        await dropTables();
        try { await engine?.destroy(); } catch { /* noop */ }
      });

      it("the card's step 2: a cube count answers the rows, in ONE statement quoted for the dialect", async () => {
        const { res, statements } = await ran(() => analytics.query(CUBE_COUNT as any));
        expect(statements, 'the native face ran ONE statement').toHaveLength(1);
        expect(statements[0]).toBe(`SELECT COUNT(${ident('id')}) AS ${ident('count')} FROM ${ident(TASK)}`);
        expectDialectQuotes(statements[0]);
        expect(tuples(res.rows, ['count'])).toEqual([[4]]);
      });

      it("the card's step 4: the /analytics/sql dry run echoes the statement that ran, byte for byte", async () => {
        const { res, statements } = await ran(() => analytics.query(CUBE_COUNT as any));
        const dryRun = await analytics.generateSql!(CUBE_COUNT as any);
        expect(res.sql).toBe(statements[0]);
        expect(dryRun.sql).toBe(statements[0]);
      });

      it("the card's step 3: a dataset query groups and orders by its dimension", async () => {
        const { res, statements } = await ran(() => analytics.queryDataset(DATASET as any, DATASET_SELECTION as any));
        expect(tuples(res.rows, ['status', 'est_hours'])).toEqual(HOURS_BY_STATUS);
        expect(statements.length).toBeGreaterThan(0);
        for (const sql of statements) expectDialectQuotes(sql);
        expect(statements.some((sql) => sql.includes(`GROUP BY ${ident('status')}`)), statements.join('\n')).toBe(true);
      });

      it('a read scope (the read-scope compiler) and a relationship join run in the same quote', async () => {
        const strategy = new NativeSQLStrategy();
        const ctx = strategyCtx((object) => (object === TASK ? { status: { $ne: 'done' } } : undefined));
        const query = { cube: CUBE, measures: ['est_hours'], dimensions: ['owner.region'], order: { 'owner.region': 'asc' } };
        const { res, statements } = await ran(() => strategy.execute(query as any, ctx));
        expect(statements).toHaveLength(1);
        expectDialectQuotes(statements[0]);
        expect(statements[0]).toContain(`LEFT JOIN ${ident(OWNER)} ${ident('owner')}`);
        expect(statements[0]).toContain(`${ident(TASK)}.${ident('status')}`);
        // The scope binds a parameter: the bridge's `$N` → `?` is the only difference.
        expect(res.sql!.replace(/\$(\d+)/g, '?')).toBe(statements[0]);
        expect(tuples(res.rows, ['owner.region', 'est_hours'])).toEqual([['east', 2], ['west', 4]]);
      });

      it('a group-count window is found again in the statement that ran: the count is taken off the rows', async () => {
        const strategy = new NativeSQLStrategy();
        const request: GroupCountRequest = {};
        const query = withGroupCountRequest(
          { cube: CUBE, measures: ['est_hours'], dimensions: ['status'], order: { status: 'asc' }, limit: 2 } as any,
          request,
        );
        const { res, statements } = await ran(() => strategy.execute(query, strategyCtx()));
        expect(statements).toHaveLength(1);
        expectDialectQuotes(statements[0]);
        expect(request.outcome).toEqual({ groupCount: 3 });
        for (const row of res.rows as Row[]) expect(Object.keys(row).sort()).toEqual(['est_hours', 'status']);
        expect(tuples(res.rows, ['status', 'est_hours'])).toEqual(HOURS_BY_STATUS.slice(0, 2));
      });
    },
  );
}
