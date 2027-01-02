// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48296] A write a body was waiting for when it was cut off at its time limit is
 * not stored, once the unit of the save, or the body's own transaction, has been
 * rolled back.
 *
 * In composition: a real `ObjectQL` on a real `SqlDriver` (SQLite, and PostgreSQL
 * where `OS_TEST_POSTGRES_URL` names a server), and bodies in the real
 * `QuickJSScriptRunner`. A middleware holds the write until the save has answered,
 * so that the write always outlives its unit. The rules of the engine, unit by
 * unit, are in `packages/objectql/src/unit-rollback.test.ts`.
 *
 * Named as its siblings `hook-write-unit-real-driver-*` are, so that the live step of
 * `temporal-conformance` (ci.yml) selects it.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { actionBodyRunnerFactory, hookBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const SYS = { context: { isSystem: true, tenantId: 'org_lwr' } } as const;
const object = (name: string) => ({ name, fields: { name: { type: 'text', name: 'name' } } });
const CAPABILITIES = ['api.read', 'api.write', 'api.transaction'];

it.skipIf(PG_URL)('PostgreSQL is not covered here: OS_TEST_POSTGRES_URL names no server', () => {});

describe.each(PG_URL ? (['sqlite', 'pg'] as const) : (['sqlite'] as const))('a write under way when its body is stopped, %s', (database) => {
  const schema = `lwr_${process.pid}_${Date.now()}`;
  const quiet = { debug() {}, info() {}, warn() {}, error() {} };
  let dir: string;
  let driver: SqlDriver;
  let engine: ObjectQL;
  let release: () => void;
  /** How each held write ended. */
  let ended: Array<Promise<unknown>>;

  async function asAdmin(sql: string): Promise<void> {
    const admin = new SqlDriver({ client: 'pg', connection: PG_URL } as any);
    try { await admin.getKnex().raw(sql, [schema]); } finally { await admin.disconnect(); }
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-late-write-'));
    if (database === 'pg') await asAdmin('create schema ??');
    driver = database === 'pg'
      ? new SqlDriver({ client: 'pg', connection: PG_URL, searchPath: [schema] } as any)
      : new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
    engine = new ObjectQL({ logger: quiet } as any);
    engine.registerDriver(driver as any, true);
    await engine.init();
    for (const name of ['lwr_order', 'lwr_line', 'lwr_trail']) engine.registry.registerObject(object(name) as any, 'lwr');
    await engine.syncSchemas();
    ended = [];
    const released = new Promise<void>((r) => { release = r; });
    engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
      if (ctx.object !== 'lwr_line' || ctx.operation !== 'insert') return next();
      const rest = released.then(next);
      ended.push(rest.then(() => 'stored', (e: any) => e.code));
      await rest;
    });
    engine.registerHook('afterInsert', async (ctx: any) => { await ctx.api.object('lwr_trail').insert({ name: 'trail' }); }, { object: 'lwr_line' } as any);
  });

  afterEach(async () => {
    await driver.disconnect();
    if (database === 'pg') await asAdmin('drop schema ?? cascade');
    rmSync(dir, { recursive: true, force: true });
  });

  const runner = () => new QuickJSScriptRunner({ hookTimeoutMs: 150, actionTimeoutMs: 150, wallCeilingMs: 200 });
  const stored = async () => Promise.all(['lwr_order', 'lwr_line', 'lwr_trail'].map((name) => engine.count(name, {}, SYS as any)));
  const hook = (source: string) => bindHooksToEngine(engine, [{
    name: 'lwr_hook', object: 'lwr_order', events: ['afterInsert'], body: { language: 'js', source, capabilities: CAPABILITIES },
  } as any], { packageId: 'lwr', bodyRunner: hookBodyRunnerFactory(runner(), { ql: engine, appId: 'lwr', logger: quiet } as any) } as any);

  /** The save, or the action, has answered with `message`: only now does the write go on. */
  async function refusedThen(run: Promise<unknown>, message: RegExp): Promise<void> {
    await expect(run).rejects.toThrow(message);
    release();
    expect(ended).toHaveLength(1);
    expect(await ended[0]).toBe('ERR_TRANSACTION_ENDED');
    expect(await stored()).toEqual([0, 0, 0]);
  }

  it('a hook cut off at its time limit', async () => {
    hook("await ctx.api.object('lwr_line').insert({ name: 'late' });");
    await refusedThen(engine.insert('lwr_order', { name: 'o' }, SYS as any), /wall-clock ceiling/);
  });

  it('a hook that throws while another of its calls is under way', async () => {
    hook("await Promise.all([ctx.api.object('lwr_line').insert({ name: 'late' }), ctx.api.object('lwr_order').count({}).then(() => { throw new Error('the other one'); })]);");
    await refusedThen(engine.insert('lwr_order', { name: 'o' }, SYS as any), /the other one/);
  });

  it('an action cut off inside its own ctx.api.transaction', async () => {
    const action = actionBodyRunnerFactory(runner(), { ql: engine, appId: 'lwr', logger: quiet } as any)({
      name: 'lwr_action',
      body: { language: 'js', source: "await ctx.api.transaction(async () => { await ctx.api.object('lwr_order').insert({ name: 'o' }); await ctx.api.object('lwr_line').insert({ name: 'late' }); });", capabilities: CAPABILITIES },
    } as any)!;
    await refusedThen(Promise.resolve(action({ input: {}, params: {}, engine, executionContext: SYS.context } as any)), /wall-clock ceiling/);
  });

  it('CONTROL a write the body did not wait for, in a save that succeeds, goes on and is stored', async () => {
    hook("ctx.api.object('lwr_line').insert({ name: 'late' }); await ctx.api.object('lwr_order').count({});");
    await engine.insert('lwr_order', { name: 'o' }, SYS as any);
    release();
    expect(await ended[0]).toBe('stored');
    await expect.poll(stored).toEqual([1, 1, 1]);
  });
});
