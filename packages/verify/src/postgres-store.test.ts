// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `bootStack(config, { databaseDriver: 'postgres', databaseUrl })`.
 *
 * The option refusals need no server. The rest runs only with
 * `OS_TEST_POSTGRES_URL` set and is a named skip without it. It creates a
 * database of its own on that server, because the harness takes only an empty
 * one, and removes it at the end:
 *
 *  - the reason the option exists: 40 users take 3 each from 50 at the same
 *    moment, and a plain read-then-write oversells while a conditional update
 *    does not;
 *  - the boundary: a database that is not empty is refused and left as it was, a
 *    managed datasource the app declares still runs on an in-memory stand-in,
 *    and no `os_verify_…` schema is left after `stop()` or a failed boot.
 */

import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { createDefaultDatasourceDriverFactory } from '@objectstack/service-datasource';
// Paid at collection: the harness's boot loads it lazily (check:test-source-alias).
import '@objectstack/service-automation';

import { bootStack, type BootOptions, type VerifyStack } from './harness.js';
import { resolvePostgresStore, VERIFY_SCHEMA_PREFIX } from './postgres-store.js';
import { warmUpBoot } from './boot-warm-up.testkit.js';

const SERVER_URL = process.env.OS_TEST_POSTGRES_URL;
if (SERVER_URL) await warmUpBoot();

const BOOT_TIMEOUT = 120_000;
const STOCK = 'pgs_stock';
const ELSEWHERE = 'pgs_elsewhere';

const ISSUE_NAIVE = `
  const stock = await ctx.api.object('${STOCK}').findOne({ where: { id: input.stock } });
  if (stock.on_hand < input.quantity) throw { code: 'NOT_ENOUGH_STOCK' };
  await ctx.api.object('${STOCK}').update({ id: stock.id, on_hand: stock.on_hand - input.quantity });
  return { issued: input.quantity };
`;

/** Writes only where the quantity still is what was read, and reads again when it is not. */
const ISSUE_CONDITIONAL = `
  for (let attempt = 0; attempt < 60; attempt++) {
    const stock = await ctx.api.object('${STOCK}').findOne({ where: { id: input.stock } });
    if (stock.on_hand < input.quantity) throw { code: 'NOT_ENOUGH_STOCK' };
    const changed = await ctx.api.object('${STOCK}').update(
      { on_hand: stock.on_hand - input.quantity },
      { multi: true, where: { id: stock.id, on_hand: stock.on_hand } },
    );
    if (changed === 1) return { issued: input.quantity };
  }
  throw { code: 'STOCK_BUSY' };
`;

const issueAction = (name: string, source: string) => ({
  name,
  label: name,
  objectName: STOCK,
  type: 'script' as const,
  locations: [],
  params: [
    { name: 'stock', label: 'Stock', type: 'text' as const, required: true },
    { name: 'quantity', label: 'Quantity', type: 'number' as const, required: true },
  ],
  refusals: {
    NOT_ENOUGH_STOCK: { message: 'There is not enough stock.', status: 409 },
    STOCK_BUSY: { message: 'Try again.', status: 409 },
  },
  body: { language: 'js' as const, source, capabilities: ['api.read', 'api.write'] as ('api.read' | 'api.write')[] },
});

/** A configuration of its own per call: the instance rule keys on identity. */
const app = () =>
  defineStack({
    manifest: { id: 'com.example.postgres-store', namespace: 'pgs', version: '0.0.1', type: 'app', name: 'Postgres Store' },
    datasources: [
      {
        name: 'pgs_declared',
        label: 'A real database the app declares',
        driver: 'postgres',
        config: { url: 'postgres://nobody@declared.invalid:5432/real' },
      },
    ],
    objects: [
      {
        name: STOCK,
        label: 'Stock',
        sharingModel: 'public_read_write',
        fields: {
          name: { type: 'text', label: 'Item', required: true },
          on_hand: { type: 'number', label: 'On Hand', required: true },
        },
      },
      {
        name: ELSEWHERE,
        label: 'Elsewhere',
        datasource: 'pgs_declared',
        sharingModel: 'public_read_write',
        fields: { name: { type: 'text', label: 'Name', required: true } },
      },
    ],
    actions: [issueAction('pgs_issue_naive', ISSUE_NAIVE), issueAction('pgs_issue_conditional', ISSUE_CONDITIONAL)],
  } as Parameters<typeof defineStack>[0]);

describe('bootStack databaseDriver postgres: the options', () => {
  const url = 'postgres://app:s3cret@db.invalid:5432/tests';
  afterEach(() => vi.unstubAllEnvs());

  it.each<[string, BootOptions]>([
    ['no databaseUrl', { databaseDriver: 'postgres' }],
    ['a databaseFile beside it', { databaseDriver: 'postgres', databaseUrl: url, databaseFile: '/tmp/x.db' }],
    ['a databaseUrl on the default driver', { databaseUrl: url }],
    ['a databaseUrl on the memory driver', { databaseDriver: 'memory', databaseUrl: url }],
    ['another protocol', { databaseDriver: 'postgres', databaseUrl: 'mysql://app:s3cret@db.invalid/tests' }],
    ['no host', { databaseDriver: 'postgres', databaseUrl: 'postgres:///tests' }],
    ['no database', { databaseDriver: 'postgres', databaseUrl: 'postgres://app:s3cret@db.invalid:5432' }],
    ['text that is no URL', { databaseDriver: 'postgres', databaseUrl: 'app:s3cret@db.invalid' }],
  ])('refuses %s', async (_label, opts) => {
    // Set, so a refusal shows the environment is not read in its place.
    vi.stubEnv('OS_DATABASE_URL', url);
    vi.stubEnv('PGHOST', 'db.invalid');
    vi.stubEnv('PGDATABASE', 'tests');
    const error = await bootStack(app(), opts).then(() => undefined, (e: unknown) => e as Error);
    expect(error).toMatchObject({ code: 'INVALID_REQUEST', status: 400 });
    expect(error?.message).not.toContain('s3cret');
  });

  it('names the port itself when the URL leaves it out', () => {
    const portOf = (databaseUrl: string) => {
      const config = new URL(resolvePostgresStore({ databaseDriver: 'postgres', databaseUrl })!.config.url);
      return config.port || config.searchParams.get('port');
    };
    expect(portOf('postgres://app@db.invalid/tests')).toBe('5432');
    expect(portOf('postgres://app@db.invalid:6000/tests')).toBe('6000');
  });
});

describe.skipIf(!SERVER_URL)('bootStack databaseDriver postgres: on a server (OS_TEST_POSTGRES_URL)', () => {
  type Sql = (statement: string) => Promise<Array<Record<string, unknown>>>;
  const database = `verify_test_${randomBytes(6).toString('hex')}`;
  const databaseUrl = (() => {
    if (!SERVER_URL) return '';
    const url = new URL(SERVER_URL);
    url.pathname = `/${database}`;
    return url.href;
  })();
  const connections: Array<() => Promise<unknown>> = [];
  let server: Sql;
  let sql: Sql;

  const connectTo = async (url: string): Promise<Sql> => {
    const handle = await createDefaultDatasourceDriverFactory().create({
      name: 'postgres-store-test',
      driver: 'postgres',
      config: { url },
      pool: { min: 0, max: 1 },
    });
    await handle.connect?.();
    connections.unshift(async () => handle.disconnect?.());
    const driver = handle.driver as { execute(s: string): Promise<{ rows: Array<Record<string, unknown>> }> };
    return async (statement) => (await driver.execute(statement)).rows;
  };
  const schemas = async () =>
    (await sql(`SELECT nspname FROM pg_namespace WHERE left(nspname, 3) <> 'pg_' ORDER BY 1`))
      .map((row) => String(row.nspname))
      .filter((name) => name.startsWith(VERIFY_SCHEMA_PREFIX));
  const boot = (opts: BootOptions = {}) => bootStack(app(), { databaseDriver: 'postgres', databaseUrl, ...opts });

  beforeAll(async () => {
    server = await connectTo(SERVER_URL!);
    await server(`CREATE DATABASE ${database}`);
    sql = await connectTo(databaseUrl);
  }, BOOT_TIMEOUT);

  afterAll(async () => {
    const [ownDatabase, ...rest] = connections;
    await ownDatabase?.();
    await server(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    for (const disconnect of rest) await disconnect();
  }, BOOT_TIMEOUT);

  describe('40 users take 3 each from 50 at the same moment', () => {
    let stack: VerifyStack;
    let users: string[];

    beforeAll(async () => {
      stack = await boot();
      users = await Promise.all(Array.from({ length: 40 }, (_, i) => stack.signUp(`clerk${i}@verify.test`)));
    }, BOOT_TIMEOUT);
    afterAll(() => stack?.stop(), BOOT_TIMEOUT);

    const race = async (action: string) => {
      const [row] = await stack.seed(STOCK, [{ name: action, on_hand: 50 }]);
      const answers = await Promise.all(
        users.map((token) =>
          stack.apiAs(token, 'POST', `/actions/${STOCK}/${action}`, { params: { stock: row.id, quantity: 3 } }),
        ),
      );
      const refused = await Promise.all(
        answers
          .filter((r) => !r.ok)
          .map(async (r) => ((await r.json()) as { error?: { declaredCode?: string } }).error?.declaredCode),
      );
      const [after] = await stack.rows(STOCK, { id: row.id });
      return { served: answers.length - refused.length, refused, left: Number(after.on_hand) };
    };

    it('a plain read-then-write oversells', async () => {
      const { served } = await race('pgs_issue_naive');
      expect(served * 3).toBeGreaterThan(50);
    }, BOOT_TIMEOUT);

    it('a conditional update serves 16 and leaves 2', async () => {
      const { served, refused, left } = await race('pgs_issue_conditional');
      expect({ served, left }).toEqual({ served: 16, left: 2 });
      expect(new Set(refused)).toEqual(new Set(['NOT_ENOUGH_STOCK']));
    }, BOOT_TIMEOUT);
  });

  it('gives two live boots a schema each, keeps a declared managed datasource in memory, and drops both', async () => {
    const [one, two] = await Promise.all([boot(), boot()]);
    try {
      const live = await schemas();
      expect(live).toHaveLength(2);

      await one.seed(STOCK, [{ name: 'Bolt', on_hand: 1 }]);
      expect(await one.rows(STOCK)).toHaveLength(1);
      expect(await two.rows(STOCK)).toHaveLength(0);

      // The stand-in is SQLite, not a PostgreSQL driver with no connection of
      // its own, which `pg` would take to whatever PGHOST names.
      const engine = await one.kernel.getServiceAsync<{ getDriverByName(name: string): object | undefined }>('objectql');
      expect(engine.getDriverByName('pgs_declared')?.constructor.name).toContain('SqliteWasmDriver');
      await one.seed(ELSEWHERE, [{ name: 'Nut' }]);
      expect(await one.rows(ELSEWHERE)).toHaveLength(1);
      const tables = await sql(`SELECT relname FROM pg_class WHERE relname IN ('${STOCK}', '${ELSEWHERE}')`);
      expect(tables.map((t) => t.relname)).toEqual([STOCK, STOCK]);
    } finally {
      await one.stop();
      await two.stop();
    }
    expect(await schemas()).toEqual([]);
    await one.stop(); // a second stop() is still harmless
  }, BOOT_TIMEOUT);

  it('drops the schema of a boot that fails', async () => {
    let during: string[] = [];
    const failing = {
      name: 'com.example.failing',
      version: '0.0.1',
      async init() {},
      async start() {
        during = await schemas();
        throw new Error('this plugin does not start');
      },
    };
    await expect(boot({ extraPlugins: [failing] })).rejects.toThrow('this plugin does not start');
    expect(during).toHaveLength(1);
    expect(await schemas()).toEqual([]);
  }, BOOT_TIMEOUT);

  it('refuses a database that is not empty, and leaves it as it was', async () => {
    await sql('CREATE TABLE public.customers (id int)');
    try {
      await sql('INSERT INTO public.customers VALUES (1)');
      const error = await boot().then(() => undefined, (e: unknown) => e as Error);
      expect(error).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
      expect(error?.message).toContain('public.customers');
      expect(await schemas()).toEqual([]);
      expect(await sql('SELECT id FROM public.customers')).toEqual([{ id: 1 }]);
    } finally {
      await sql('DROP TABLE public.customers');
    }
  }, BOOT_TIMEOUT);
});
