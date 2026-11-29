// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A sandboxed body persists through `ctx.api.object(X).updateById(id, patch)`,
 * the id-first single-record write the spec contract declares
 * (`HookObjectApi.updateById`, `IScopedObjectRepository.updateById`) and
 * `content/docs/automation/hook-bodies.mdx` teaches for action bodies.
 *
 * Measured before the leaf was installed: on this harness the call threw
 * `TypeError: not a function` in an action body and in a hook body, and the
 * row kept its value; `update({ id, … })` wrote.
 *
 * The id argument is judged at the crossing, before the host is called. The
 * host repository puts it into `where: { id }`, where an object, an array or a
 * missing value is a filter shape, not a record address. Measured on the host
 * repository directly, every such shape was refused there too (no row moved),
 * but with a message about filters or `options.multi`, and some with no code.
 * At the crossing each is one coded refusal, `VALIDATION_ERROR` / 400, and the
 * engine is never reached. `0` and `''` are of the declared type and are
 * refused as the contract says they are: they identify no row.
 *
 * Measured in composition: a real `ObjectQL` on a real better-sqlite3
 * `SqlDriver`, the real `QuickJSScriptRunner` behind the real action and hook
 * body factories. An engine middleware on the target object counts the update
 * operations that reach the engine.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { actionBodyRunnerFactory, hookBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const DEAL = { name: 'ubi_deal', fields: { name: { type: 'text', name: 'name' }, stage: { type: 'text', name: 'stage' } } };
const TASK = { name: 'ubi_task', fields: { title: { type: 'text', name: 'title' }, deal: { type: 'text', name: 'deal' } } };
const SYS = { context: { isSystem: true } } as const;

type Booted = { e: ObjectQL; won: string; other: string; updates: string[] };

describe('a sandboxed body writes through ctx.api.object(X).updateById(id, patch)', () => {
  let engine: ObjectQL | null = null;
  let dir: string | null = null;

  afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = null;
    if (dir) { rmSync(dir, { recursive: true, force: true }); dir = null; }
  });

  async function boot(): Promise<Booted> {
    dir = mkdtempSync(join(tmpdir(), 'os-body-update-by-id-'));
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
    await driver.initObjects([DEAL, TASK]);
    const e = new ObjectQL();
    engine = e;
    e.registerDriver(driver as any, true);
    await e.init();
    for (const o of [DEAL, TASK]) e.registry.registerObject(o as any);
    const won = (await e.insert('ubi_deal', { name: 'A', stage: 'open' }, SYS as any)) as { id: string };
    const other = (await e.insert('ubi_deal', { name: 'B', stage: 'open' }, SYS as any)) as { id: string };
    const updates: string[] = [];
    e.registerMiddleware(
      async (op, next) => {
        if (op.operation === 'update') updates.push(op.operation);
        await next();
      },
      { object: 'ubi_deal' },
    );
    return { e, won: won.id, other: other.id, updates };
  }

  async function stages(e: ObjectQL): Promise<Record<string, string>> {
    const rows = (await e.find('ubi_deal', { context: { isSystem: true } })) as Array<{ name: string; stage: string }>;
    return Object.fromEntries(rows.map((r) => [r.name, r.stage]));
  }

  /** Run `source` as a script action body on `ubi_deal`, for the record `recordId`. */
  async function runAction(e: ObjectQL, recordId: string, source: string, capabilities = ['api.write']) {
    const handler = actionBodyRunnerFactory(new QuickJSScriptRunner(), { ql: e, appId: 'ubi' })({
      name: 'ubi_close',
      objectName: 'ubi_deal',
      type: 'script',
      body: { language: 'js', source, capabilities },
    });
    expect(handler, 'the action body must bind').toBeTypeOf('function');
    return handler!({ recordId, record: {}, executionContext: { userId: 'u_ubi', isSystem: true } });
  }

  /** Bind `source` as an `afterInsert` hook body on `ubi_task`, then insert a task pointing at `deal`. */
  async function runHook(e: ObjectQL, deal: string, source: string) {
    const bodyRunner = hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql: e, appId: 'ubi' });
    bindHooksToEngine(
      e,
      [{ name: 'ubi_win', object: 'ubi_task', events: ['afterInsert'], body: { language: 'js', source, capabilities: ['api.write'] } } as any],
      { packageId: 'ubi', bodyRunner },
    );
    return e.insert('ubi_task', { title: 'Close it', deal }, { context: { userId: 'u_ubi', isSystem: true } } as any);
  }

  it('an action body: updateById(ctx.recordId, patch) writes that row, and only that row', async () => {
    const { e, won } = await boot();
    expect(await stages(e)).toEqual({ A: 'open', B: 'open' });
    const value = await runAction(e, won, `
      const row = await ctx.api.object('ubi_deal').updateById(ctx.recordId, { stage: 'won' });
      return { stage: row && row.stage };`);
    expect(await stages(e)).toEqual({ A: 'won', B: 'open' });
    expect(value).toMatchObject({ stage: 'won' });
  }, 30_000);

  it('a hook body: updateById(id, patch) writes that row, and only that row', async () => {
    const { e, won } = await boot();
    expect(await stages(e)).toEqual({ A: 'open', B: 'open' });
    await runHook(e, won, `await ctx.api.object('ubi_deal').updateById(ctx.input.deal, { stage: 'won' });`);
    expect(await stages(e)).toEqual({ A: 'won', B: 'open' });
  }, 30_000);

  it('CONTROL: update({ id, … }) still writes, on both faces', async () => {
    const { e, won, other } = await boot();
    await runAction(e, won, `await ctx.api.object('ubi_deal').update({ id: ctx.recordId, stage: 'won' });`);
    expect(await stages(e)).toEqual({ A: 'won', B: 'open' });
    await runHook(e, other, `await ctx.api.object('ubi_deal').update({ id: ctx.input.deal, stage: 'lost' });`);
    expect(await stages(e)).toEqual({ A: 'won', B: 'lost' });
  }, 30_000);

  it('sits behind the same api.write gate as every write leaf', async () => {
    const { e, won, updates } = await boot();
    const err: any = await runAction(
      e, won, `await ctx.api.object('ubi_deal').updateById(ctx.recordId, { stage: 'won' });`, ['api.read'],
    ).then(() => null, (x) => x);
    expect(err?.code).toBe('INSUFFICIENT_PRIVILEGES');
    expect(err?.status).toBe(403);
    expect(updates).toEqual([]);
    expect(await stages(e)).toEqual({ A: 'open', B: 'open' });
  }, 30_000);

  // One case per refused id shape. Each is refused at the crossing with the
  // ADR-0112 envelope, no update reaches the engine, and no row moves.
  it.each([
    ['an operator object', `{ $ne: null }`],
    ['an array', `[ctx.recordId]`],
    ['null', `null`],
    ['undefined', `undefined`],
    ['an empty string', `''`],
    ['0', `0`],
  ])('refuses %s as the id before the host is called', async (_shape, idSource) => {
    const { e, won, updates } = await boot();
    const err: any = await runAction(
      e, won, `await ctx.api.object('ubi_deal').updateById(${idSource}, { stage: 'won' });`,
    ).then(() => null, (x) => x);
    expect(err, 'the refused call must fail the action').not.toBeNull();
    expect(err.code).toBe('VALIDATION_ERROR');
    expect(err.status).toBe(400);
    expect(updates).toEqual([]);
    expect(await stages(e)).toEqual({ A: 'open', B: 'open' });
  }, 30_000);

  it('refuses a non-scalar id in a hook body too, and the body sees the coded refusal', async () => {
    const { e, won, updates } = await boot();
    await runHook(e, won, `
      try {
        await ctx.api.object('ubi_deal').updateById({ $in: [ctx.input.deal] }, { stage: 'won' });
      } catch (err) {
        if (err.code === 'VALIDATION_ERROR' && err.status === 400) {
          await ctx.api.object('ubi_deal').updateById(ctx.input.deal, { stage: 'refused' });
          return;
        }
        throw err;
      }`);
    expect(updates).toEqual(['update']);
    expect(await stages(e)).toEqual({ A: 'refused', B: 'open' });
  }, 30_000);
});
