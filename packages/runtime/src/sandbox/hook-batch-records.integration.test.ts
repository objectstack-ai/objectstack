// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46004] A hook with `batch: true` gets all records of one insert at once.
 *
 * One source, run both ways it can run: as an in-process handler and as a
 * sandboxed body, over the real engine and SQL driver. Every case below holds
 * for both, so a hook that passes its app's tests does the same when it ships.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { hookBodyRunnerFactory, withInProcessHookTitle } from './body-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const PRODUCT = { name: 'b_product', tenancy: { enabled: false }, nameField: 'name', fields: { name: { type: 'text' }, list_price: { type: 'number' } } };
const LINE = {
  name: 'b_line',
  tenancy: { enabled: false },
  nameField: 'code',
  fields: {
    code: { type: 'text' },
    product: { type: 'lookup', reference: 'b_product' },
    unit_price: { type: 'number' },
    note: { type: 'text' },
    tags: { type: 'json' },
    locked: { type: 'text', readonly: true },
  },
};
const SYSTEM = { context: { isSystem: true } };
const USER = { context: { userId: 'u1' } };

interface HookUnderTest { name?: string; source: string; [key: string]: unknown }

const PRICE = `
  const ids = [...new Set(ctx.records.map((r) => r.input.product))];
  const products = await ctx.api.object('b_product').find({ where: { id: { $in: ids } } });
  for (const record of ctx.records) {
    record.input.unit_price ??= products.find((p) => p.id === record.input.product)?.list_price;
  }
`;

const engines: ObjectQL[] = [];
afterEach(async () => { for (const engine of engines.splice(0)) await engine.destroy().catch(() => {}); });

describe.each(['in process', 'sandboxed'] as const)('a hook with batch: true, %s', (where) => {
  async function rig(...hooks: HookUnderTest[]) {
    const engine = new ObjectQL() as any;
    engines.push(engine);
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any), true);
    await engine.init();
    for (const object of [PRODUCT, LINE]) engine.registry.registerObject(object, 'app');
    await engine.syncSchemas();
    const [a, b] = await engine.insert('b_product', [{ name: 'Ale', list_price: 3 }, { name: 'Bun', list_price: 5 }], SYSTEM);
    let reads = 0;
    engine.registerHook('beforeFind', () => { reads += 1; }, { object: 'b_product' });
    const said: string[] = [];
    const log = (message: string) => { if (!message.startsWith('[BodyRunner]')) said.push(message.replace(/^\[hook '\w+'\] /, '')); };
    const quiet = { debug() {}, info: log, warn() {}, error() {} };
    const runner = new QuickJSScriptRunner();
    let starts = 0;
    const run = runner.run.bind(runner);
    runner.run = ((...args: Parameters<typeof run>) => { starts += 1; return run(...args); }) as typeof runner.run;
    engine.setDefaultBodyRunner(hookBodyRunnerFactory(runner, { ql: engine, appId: 'app', logger: quiet }));
    const capabilities = ['api.read', 'api.write', 'log'];
    const AsyncFunction = (async () => {}).constructor as new (...parts: string[]) => (ctx: unknown) => Promise<void>;
    bindHooksToEngine(engine, hooks.map(({ source, ...hook }, i) => ({
      name: `h${i}`, object: 'b_line', events: ['beforeInsert'], batch: true, ...hook,
      ...(where === 'sandboxed'
        ? { body: { language: 'js', source, capabilities } }
        : { handler: (ctx: any) => new AsyncFunction('ctx', `'use strict'; ${source}`)(new Proxy(ctx, { get: (t, k) => (k === 'log' ? { info: log } : Reflect.get(t, k)) })) }),
    })) as any, { packageId: 'app', wrapHandler: (handler: any, hook: any) => withInProcessHookTitle(handler, engine, hook) as any });
    const lines = () => engine.find('b_line', { orderBy: [{ field: 'code', order: 'asc' }] }, SYSTEM);
    return { engine, a, b, said, lines, reads: () => reads, starts: () => starts };
  }

  const line = (code: string, product?: { id: string }, more: Record<string, unknown> = {}) => ({ code, product: product?.id, ...more });
  const codes = (n: number) => Array.from({ length: n }, (_, i) => `l${String(i).padStart(3, '0')}`);

  it('one line and ten get the same values, with one read and one run', async () => {
    const r = await rig({ source: PRICE });
    await r.engine.insert('b_line', line('one', r.b), USER);
    const alone = r.reads(); // the hook's one, and what the platform reads to check the reference
    expect(r.starts()).toBe(where === 'sandboxed' ? 1 : 0);
    await r.engine.insert('b_line', codes(10).map((code, i) => line(code, i % 2 ? r.a : r.b, i === 4 ? { unit_price: 9 } : {})), USER);
    expect([r.reads(), r.starts()]).toEqual([2 * alone, where === 'sandboxed' ? 2 : 0]);
    expect((await r.lines()).map((row: any) => row.unit_price)).toEqual([5, 3, 5, 3, 9, 3, 5, 3, 5, 3, 5]);
  });

  it('200 records stay within the default time and memory', async () => {
    const r = await rig({ source: PRICE });
    await r.engine.insert('b_line', codes(200).map((code) => line(code, r.a, { note: 'x'.repeat(200) })), USER);
    expect((await r.lines()).every((row: any) => row.unit_price === 3)).toBe(true);
  });

  it('`condition` is judged per record, `index` keeps its place, and none left is no run', async () => {
    const r = await rig({ condition: 'record.note == "yes"', source: 'ctx.log.info(ctx.records.map((r) => r.index + r.input.code).join());' });
    await r.engine.insert('b_line', [line('a'), line('b', undefined, { note: 'yes' }), line('c', undefined, { note: 'yes' })], USER);
    await r.engine.insert('b_line', [line('d'), line('e')], USER);
    await r.engine.insert('b_line', line('f'), USER);
    expect(r.said).toEqual(['1b,2c']);
  });

  it('per-record hooks before it and after it run for every record, by priority', async () => {
    const each = (tag: string) => ({ batch: undefined, source: `ctx.input.note = (ctx.input.note || '') + '${tag}'; ctx.log.info('${tag}' + ctx.input.code);` });
    const r = await rig(
      { ...each('1'), priority: 10 },
      { ...each('2'), priority: 20 },
      { priority: 30, source: "ctx.log.info('batch'); for (const r of ctx.records) r.input.note += 'b';" },
      { ...each('3'), priority: 40 },
    );
    await r.engine.insert('b_line', [line('x'), line('y')], USER);
    expect(r.said).toEqual(['1x', '2x', '1y', '2y', 'batch', '3x', '3y']);
    expect((await r.lines()).map((row: any) => row.note)).toEqual(['12b3', '12b3']);
  });

  it('a write to one field of one record touches nothing else, nested and deleted values included', async () => {
    const r = await rig({ source: "ctx.records[0].input.tags.push('n'); delete ctx.records[1].input.note; ctx.records[2].input.unit_price = 1;" });
    const row = (code: string) => line(code, undefined, { note: 'n', tags: ['t'] });
    await r.engine.insert('b_line', ['a', 'b', 'c'].map(row), USER);
    expect((await r.lines()).map((row: any) => [row.tags, row.note, row.unit_price]))
      .toEqual([[['t', 'n'], 'n', null], [['t'], null, null], [['t'], 'n', 1]]);
  });

  it('a read-only field the caller sent is dropped and reported for its record alone; one the hook sets is stored', async () => {
    const r = await rig({ source: "ctx.log.info(String(ctx.records[1].input.locked)); ctx.records[0].input.locked = 'hook'; ctx.records[1].input.note = 'n';" });
    const heard: unknown[] = [];
    await r.engine.insert('b_line', [line('a'), line('b', undefined, { locked: 'forged' }), line('c')], {
      ...USER, listenersOfRow: (index: number) => ({ onFieldsDropped: (drop: any) => heard.push([index, drop.fields]) }),
    });
    expect(r.said).toEqual(['undefined']);
    expect(heard).toEqual([[1, ['locked']]]);
    expect((await r.lines()).map((row: any) => row.locked)).toEqual(['hook', null, null]);
  });

  it.each(['input', 'result', 'previous', 'dispatch', 'title', 'notice'])('reading ctx.%s throws a sentence that names ctx.records', async (member) => {
    const r = await rig({ source: `const c = ctx; c.${member};` });
    for (const rows of [line('a'), [line('a'), line('b')]]) {
      await expect(r.engine.insert('b_line', rows, USER)).rejects.toThrow(new RegExp(`\`ctx\\.${member}\` is not there in a hook with \`batch: true\`.*\`ctx\\.records\``));
    }
    expect(await r.lines()).toEqual([]);
  });

  it('a field set on the record itself, or a whole new input, is refused', async () => {
    await expect((await rig({ source: 'ctx.records[0].unit_price = 1;' })).engine.insert('b_line', [line('a')], USER))
      .rejects.toThrow('Write `record.input.unit_price = …`.');
    await expect((await rig({ source: 'ctx.records[0].input = {};' })).engine.insert('b_line', [line('a')], USER))
      .rejects.toThrow('`record.input.<field> = …`');
  });

  it('after the insert each record has its stored result, which cannot be changed', async () => {
    const after = { events: ['afterInsert'] };
    const r = await rig({ ...after, source: 'ctx.log.info(ctx.records.map((r) => typeof r.result.id + r.result.code + r.input.code).join());' });
    await r.engine.insert('b_line', [line('a'), line('b')], USER);
    expect(r.said).toEqual(['stringaa,stringbb']);
    for (const write of ['result.note = "x"', 'result.tags.push("x")', 'input.note = "x"', 'delete.x']) {
      const source = write === 'delete.x' ? 'delete ctx.records[0].result.code;' : `ctx.records[0].${write};`;
      await expect((await rig({ ...after, source })).engine.insert('b_line', [line('a', undefined, { tags: ['t'] })], USER)).rejects.toThrow(/`record\.(input|result)` is read-only/);
    }
  });

  it('record.title and record.notice answer for their record', async () => {
    const r = await rig({ source: "for (const r of ctx.records) r.notice(await r.title() + ' ' + await r.title('product'));" });
    const heard: unknown[] = [];
    await r.engine.insert('b_line', [line('a', r.a), line('b', r.b)], { ...USER, listenersOfRow: (index: number) => ({ onNotice: (m: string) => heard.push([index, m]) }) });
    expect(heard).toEqual([[0, 'a Ale'], [1, 'b Bun']]);
  });

  it('its own refusal refuses the insert and is told to the caller; its time limit and another hook are not', async () => {
    const told = async (...hooks: HookUnderTest[]) => {
      const r = await rig(...hooks);
      let refusals = 0;
      const error: any = await r.engine.insert('b_line', [line('a'), line('a')], { ...USER, onBatchHookRefusal: () => { refusals += 1; } }).catch((e: unknown) => e);
      expect(await r.lines()).toEqual([]);
      return [refusals, error.code, String(error.message)] as const;
    };
    const duplicate = "if (new Set(ctx.records.map((r) => r.input.code)).size < ctx.records.length) throw Object.assign(new Error('Twice'), { code: 'TWICE', status: 422 });";
    expect((await told({ source: duplicate })).slice(0, 2)).toEqual([1, 'TWICE']);
    expect((await told({ batch: undefined, source: "throw Object.assign(new Error('No'), { code: 'NO', status: 422 });" }, { source: '' })).slice(0, 2)).toEqual([0, 'NO']);
    const slow = await told({ timeoutMs: 20, source: "for (let i = 0; i < 100000; i++) await ctx.api.object('b_product').find({});" });
    expect(slow[0]).toBe(0);
    expect(slow[2]).toContain('timed out after 20ms');
  });

  it('is skipped, with the app\'s other hooks, for a write that skips automations', async () => {
    const r = await rig({ source: PRICE });
    await r.engine.insert('b_line', [line('a', r.a), line('b', r.a)], { context: { isSystem: true, skipAutomations: true } });
    expect((await r.lines()).map((row: any) => row.unit_price)).toEqual([null, null]);
  });
});

it('a body stopped at its own limit has refused nothing', async () => {
  const runner = new QuickJSScriptRunner();
  const error: any = await runner.run(
    { language: 'js', source: 'for (;;) {}', capabilities: [] } as any, { input: undefined, records: [], event: 'beforeInsert' },
    { origin: { kind: 'hook', name: 'h' }, timeoutMs: 20 },
  ).catch((e: unknown) => e);
  expect(Symbol.for('objectstack.hookTimeLimit') in error).toBe(true);
});
