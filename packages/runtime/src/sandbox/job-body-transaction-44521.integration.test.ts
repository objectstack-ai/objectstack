// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44521] `ctx.api.transaction` in a job body opens a database transaction, as
 * it does in an action body.
 *
 * A job body's api was built from its execution envelope alone and had no
 * transaction seam, so a job that threw half way kept the first half, and its
 * conditional write held no lock for the statements after it.
 *
 * Measured in composition: a real `ObjectQL` on a real `SqlDriver` (SQLite, and
 * PostgreSQL where `OS_TEST_POSTGRES_URL` names a server), the real job-body
 * factory and the real `QuickJSScriptRunner`, on the job's worker thread as it
 * ships and on the server's own thread, where a host without the worker entry
 * runs it.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL } from '@objectstack/objectql';
import { build, type Options } from 'tsup';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { actionBodyRunnerFactory, jobBodyRunnerFactory } from './body-runner.js';
import { configureJobWorkerEntry, jobWorkersStarted } from './quickjs-job-worker-host.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const ORG = 'org_jtx';
const SYS = { context: { isSystem: true, tenantId: ORG } } as const;

const ROW = { name: 'jtx_row', fields: { key: { type: 'text', name: 'key' }, state: { type: 'text', name: 'state' } } };

let workdir: string;
beforeAll(async () => {
  // As `shared-related-record.integration.test.ts`: the package runs from source
  // here, with no built job worker beside it, so the one it ships is bundled.
  workdir = mkdtempSync(fileURLToPath(new URL('../../node_modules/.job-transaction-test-', import.meta.url)));
  const { jobWorkerConfig } = (await import(new URL('../../tsup.config.ts', import.meta.url).href)) as { jobWorkerConfig: Options };
  await build({ ...jobWorkerConfig, outDir: workdir, format: ['esm'], sourcemap: false, config: false, silent: true });
}, 60_000);
afterAll(() => rmSync(workdir, { recursive: true, force: true }));

const THREADS = ['on its worker thread', "on the server's thread"] as const;
const DATABASES = PG_URL ? (['sqlite', 'pg'] as const) : (['sqlite'] as const);
const CASES = DATABASES.flatMap((database) => THREADS.map((thread) => [database, thread] as const));

it.skipIf(PG_URL)('PostgreSQL is not covered here: OS_TEST_POSTGRES_URL names no server', () => {});

describe.each(CASES)('ctx.api.transaction in a job body, %s, %s', (database, thread) => {
  const onWorker = thread === THREADS[0];
  let dir: string;
  let schema: string;
  let drivers: SqlDriver[];
  let server: ObjectQL;
  let lines: string[];

  beforeEach(async () => {
    configureJobWorkerEntry(onWorker ? { url: pathToFileURL(join(workdir, 'quickjs-job-worker.js')) } : 'in-process');
    dir = mkdtempSync(join(tmpdir(), 'os-job-transaction-'));
    schema = `jtx_${process.pid}_${Date.now()}`;
    if (database === 'pg') await asAdmin('create schema ??');
    drivers = [];
    lines = [];
    server = await startServer();
    await server.syncSchemas();
  });

  afterEach(async () => {
    configureJobWorkerEntry(undefined);
    for (const driver of drivers) await driver.disconnect();
    if (database === 'pg') await asAdmin('drop schema ?? cascade');
    rmSync(dir, { recursive: true, force: true });
  });

  async function asAdmin(sql: string): Promise<void> {
    const admin = new SqlDriver({ client: 'pg', connection: PG_URL } as any);
    try { await admin.getKnex().raw(sql, [schema]); } finally { await admin.disconnect(); }
  }

  /** An engine with its own connections to the one database: what a second server is. */
  async function startServer(): Promise<ObjectQL> {
    const driver = database === 'pg'
      ? new SqlDriver({ client: 'pg', connection: PG_URL, searchPath: [schema] } as any)
      : new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
    drivers.push(driver);
    const engine = new ObjectQL();
    engine.registerDriver(driver as any, true);
    await engine.init();
    engine.registry.registerObject(ROW as any, 'jtx');
    return engine;
  }

  /** One run of a job with this body, as the scheduler starts it. */
  async function runJob(source: string, { timeoutMs = 20_000, wallCeilingMs = 20_000 } = {}): Promise<unknown> {
    const say = (level: string) => (line: string) => { lines.push(`${level} ${line}`); };
    const logger = { debug() {}, info: say('info'), warn: say('warn'), error() {} };
    const started = jobWorkersStarted();
    try {
      return await jobBodyRunnerFactory(new QuickJSScriptRunner({ wallCeilingMs }), { ql: server, appId: 'jtx', logger })({
        name: 'jtx_job', organization: ORG, timeoutMs,
        body: { language: 'js', source, capabilities: ['api.read', 'api.write', 'api.transaction', 'log'] },
      })!({ jobId: 'run_1' });
    } finally {
      expect(jobWorkersStarted() - started).toBe(onWorker ? 1 : 0);
    }
  }

  const keys = async (): Promise<string[]> => ((await server.find('jtx_row', SYS)) as any[]).map((row) => row.key).sort();
  /** Connections the server has taken from its pool and not given back. */
  const connectionsHeld = (): number => (drivers[0]!.getKnex() as any).client.pool.numUsed();

  it('commits both rows, under the system and for the job\'s organization, also when a transaction is required', async () => {
    const sessions: unknown[] = [];
    server.registerHook('beforeInsert', async (ctx: any) => {
      sessions.push([ctx.session?.isSystem, ctx.session?.organizationId]);
    }, { object: 'jtx_row', packageId: 'jtx' } as any);

    await runJob(`await ctx.api.transaction(async (tx, { owned }) => {
      await tx.object('jtx_row').insert({ key: 'a' });
      await ctx.api.object('jtx_row').insert({ key: 'b' });
      ctx.log.info('owned ' + owned);
    }, { require: true });`);

    expect(await keys()).toEqual(['a', 'b']);
    expect(sessions).toEqual([[true, ORG], [true, ORG]]);
    expect(lines).toEqual(["info [job 'jtx_job'] owned true"]);
    expect(connectionsHeld()).toBe(0);
  }, 30_000);

  it.each(['', ', { require: true }'])('a throw in it leaves no row: transaction(fn%s)', async (options) => {
    await expect(runJob(`await ctx.api.transaction(async (tx) => {
      await tx.object('jtx_row').insert({ key: 'half' });
      throw new Error('the second half failed');
    }${options});`)).rejects.toThrow('the second half failed');

    expect(await keys()).toEqual([]);
    expect(connectionsHeld()).toBe(0);
  }, 30_000);

  it('keeps every refusal a body\'s api has', async () => {
    const attempt = (call: string) => `try { await ${call}; ctx.log.info('done'); } catch (e) { ctx.log.info(e.code); }`;
    await runJob(`await ctx.api.transaction(async (tx) => {
      ${attempt("tx.object('sys_metadata').find({})")}
      ${attempt("tx.object('sys_metadata').insert({ name: 'x' })")}
      ${attempt("tx.object('jtx_row').delete({ where: { id: 'x' }, permanent: true })")}
    });`);

    expect(lines).toEqual(['PERMISSION_DENIED', 'PERMISSION_DENIED', 'VALIDATION_ERROR'].map((code) => `info [job 'jtx_job'] ${code}`));
  }, 30_000);

  it('a conditional write in it makes a second server wait, so one of the two gets the row', async () => {
    const { id } = (await server.insert('jtx_row', { key: 'r', state: 'open' }, SYS)) as any;
    // SQLite has one connection a server, and a second one would block this whole process: the same server asks again.
    const second = database === 'pg' ? await startServer() : server;
    let taken!: () => void;
    let release!: () => void;
    const jobHasTheRow = new Promise<void>((resolve) => { taken = resolve; });
    const mayGoOn = new Promise<void>((resolve) => { release = resolve; });
    server.registerHook('beforeInsert', async (ctx: any) => {
      if (ctx.input?.data?.key !== 'after' && ctx.input?.key !== 'after') return;
      taken();
      await mayGoOn;
    }, { object: 'jtx_row', packageId: 'jtx' } as any);
    const take = `update({ state: 'STATE' }, { where: { state: 'open' }, multi: true })`;

    const job = runJob(`await ctx.api.transaction(async (tx) => {
      ctx.log.info('job ' + await tx.object('jtx_row').${take.replace('STATE', 'job')});
      await tx.object('jtx_row').insert({ key: 'after' });
    });`);
    await jobHasTheRow;
    let answered = false;
    const other = second.update('jtx_row', { state: 'other' }, { where: { state: 'open' }, multi: true, ...SYS } as any)
      .finally(() => { answered = true; });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const answeredEarly = answered;
    release();
    await job;

    expect(answeredEarly).toBe(false);
    expect(await other).toBe(0);
    expect(lines).toEqual(["info [job 'jtx_job'] job 1"]);
    expect(((await server.findOne('jtx_row', { where: { id }, ...SYS })) as any).state).toBe('job');
  }, 30_000);

  it('on a driver with no transactions: { require: true } refuses before a write, and without it one line says so', async () => {
    Object.defineProperty(drivers[0], 'supports', { value: { ...drivers[0]!.supports, transactionsUnsupported: true } });

    await expect(runJob(`await ctx.api.transaction((tx) => tx.object('jtx_row').insert({ key: 'no' }), { require: true });`))
      .rejects.toMatchObject({ code: 'ERR_TRANSACTION_UNSUPPORTED' });
    expect(await keys()).toEqual([]);
    expect(lines).toEqual([]);

    await runJob(`for (const key of ['a', 'b']) await ctx.api.transaction((tx) => tx.object('jtx_row').insert({ key }));`);
    expect(await keys()).toEqual(['a', 'b']);
    expect(lines).toEqual([expect.stringMatching(/^warn \[job 'jtx_job'\] ctx\.api\.transaction opened no transaction/)]);
  }, 30_000);

  it('stopped by its time limit in it, a job leaves no row and no open connection', async () => {
    await expect(runJob(`await ctx.api.transaction(async (tx) => {
      await tx.object('jtx_row').insert({ key: 'half' });
      for (;;) {}
    });`, { timeoutMs: 300 })).rejects.toThrow(/exceeded/);

    await expect.poll(connectionsHeld).toBe(0);
    expect(await keys()).toEqual([]);
  }, 30_000);

  it('stopped while it waits for a connection, a job gives the connection back when it comes', async () => {
    const api = server.createContext({ isSystem: true } as any);
    const pool = (drivers[0]!.getKnex() as any).client.pool;
    const held = [];
    while (pool.numUsed() < pool.max) held.push((await api.beginTransaction())!.handle);

    await expect(runJob(`await ctx.api.transaction((tx) => tx.object('jtx_row').insert({ key: 'late' }));`, { timeoutMs: 300, wallCeilingMs: 300 }))
      .rejects.toThrow(/exceeded/);
    for (const handle of held) await api.rollbackTransaction(handle);

    await expect.poll(connectionsHeld).toBe(0);
    expect(await keys()).toEqual([]);
  }, 30_000);
});

it('an action that host code runs with an execution context and no api gets the transaction as well', async () => {
  const engine = new ObjectQL();
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  await engine.init();
  engine.registry.registerObject(ROW as any, 'jtx');
  await engine.syncSchemas();
  const action = actionBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'jtx' })({
    name: 'jtx_action', type: 'script',
    body: { language: 'js', capabilities: ['api.write', 'api.transaction'], source: `await ctx.api.transaction(async (tx) => {
      await tx.object('jtx_row').insert({ key: 'half' });
      throw new Error('the second half failed');
    });` },
  } as any)!;

  await expect(action({ params: {}, executionContext: SYS.context })).rejects.toThrow('the second half failed');
  expect(await engine.find('jtx_row', SYS)).toEqual([]);
  await engine.destroy();
});
