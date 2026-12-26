// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45882] The rules of an app on a recycle-bin restore: `beforeRestore` and
 * `afterRestore`, through the real `/data` routes on a real HTTP server, over a
 * real `ObjectQL` and `SqlDriver`, with sandboxed bodies and in-process
 * handlers. The PostgreSQL cell runs where `OS_TEST_POSTGRES_URL` is set and is
 * a named skip otherwise.
 *
 * The case is the card's: a meter whose readings may not go down. 900 is
 * deleted, 705 is entered, and 900 is restored.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SysRecycleBin } from '@objectstack/platform-objects/system';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { RestServer } from '@objectstack/rest';
import { HookSchema } from '@objectstack/spec/data';
import { hookBodyRunnerFactory } from './sandbox/body-runner.js';
import { QuickJSScriptRunner } from './sandbox/quickjs-runner.js';

type Row = Record<string, any>;

const READING = 'rhe_reading';
const PEAK = 'rhe_peak';
const ORDER = 'rhe_order';
const LINE = 'rhe_line';
const SYS = { context: { isSystem: true } } as const;
const EN = 'A later reading is already lower than this one.';
const ZH = '已有更晚的读数低于这个读数。';

const text = (name: string, extra: Row = {}) => ({ name, type: 'text', ...extra });
const number = (name: string) => ({ name, type: 'number' });
const OBJECTS: Row[] = [
  { name: READING, label: 'Reading', fields: { value: number('value'), checked: { name: 'checked', type: 'boolean' }, twice: { name: 'twice', type: 'formula', expression: 'record.value * 2', returnType: 'number' } } },
  { name: PEAK, label: 'Peak', fields: { reading_id: text('reading_id'), value: number('value') } },
  { name: ORDER, label: 'Order', fields: { title: text('title'), units: { name: 'units', type: 'summary', summaryOperations: { object: LINE, field: 'qty', function: 'sum', relationshipField: 'order_id' } } } },
  { name: LINE, label: 'Line', fields: { qty: number('qty'), order_id: { name: 'order_id', type: 'master_detail', reference: ORDER } } },
];

type Config = ConstructorParameters<typeof SqlDriver>[0];
const sqlite = () => ({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as Config;
const CELLS: Array<{ label: string; env?: string; config: () => Config }> = [
  { label: 'SQLite', config: () => sqlite() },
  { label: 'PostgreSQL (OS_TEST_POSTGRES_URL)', env: 'OS_TEST_POSTGRES_URL', config: () => ({ client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL }) as Config },
];

const closers: Array<() => Promise<unknown> | unknown> = [];
afterEach(async () => { for (const close of closers.splice(0).reverse()) await close(); });

/** The rule of the card, in one body for both events. */
const NEVER_DOWN = {
  name: 'never_down',
  object: READING,
  events: ['beforeInsert', 'beforeRestore'],
  refusals: { READING_GOES_DOWN: { message: EN, status: 409 } },
  source: `
    const lower = await ctx.api.object('${READING}').find({ where: { value: { $lt: ctx.input.value } } });
    const higher = await ctx.api.object('${READING}').find({ where: { value: { $gt: ctx.input.value } } });
    if (ctx.event === 'beforeInsert' ? higher.length > 0 : lower.length > 0) {
      const e = new Error('goes down'); e.code = 'READING_GOES_DOWN'; throw e;
    }`,
  capabilities: ['api.read'],
};

async function boot(config: Config, side?: { objects: string[] }) {
  const logs: string[] = [];
  const logger = { debug() {}, info() {}, warn: (m: string) => void logs.push(m), error: (m: string) => void logs.push(m) };
  const ql = new ObjectQL({ logger } as never);
  const driver = new SqlDriver(config);
  ql.registerDriver(driver as never, true);
  if (side) ql.registerDriver(Object.defineProperty(new SqlDriver(sqlite()), 'name', { value: 'side' }) as never);
  await ql.init();
  const names = [...OBJECTS.map((o) => o.name as string), SysRecycleBin.name];
  if (config.client === 'pg') for (const name of names) await driver.execute(`drop table if exists ${name} cascade`);
  ql.registry.registerObject(SysRecycleBin as never, '@objectstack/platform-objects');
  for (const o of OBJECTS) {
    ql.registry.registerObject({ ...o, tenancy: { enabled: false }, ...(side?.objects.includes(o.name) ? { datasource: 'side' } : {}) } as never, 'com.rhe');
  }
  await ql.syncSchemas();
  const events: Row[] = [];
  ql.setRealtimeService({ publish: async (e: Row) => void events.push({ type: e.type, object: e.object, recordId: e.payload?.recordId }) } as never);

  const i18n = createMemoryI18n();
  i18n.loadTranslations('en', {} as never);
  i18n.loadTranslations('zh-CN', { hooks: { never_down: { refusals: { READING_GOES_DOWN: { message: ZH } } } } } as never);

  let bound = 0;
  /** Bind app hooks: `source` makes a sandboxed body, `handler` an in-process one. */
  const bind = (...hooks: Row[]) => {
    const bodyRunner = hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql, appId: 'rhe', i18n: () => i18n as never, logger } as never);
    const parsed = hooks.map(({ source, capabilities, ...rest }) =>
      HookSchema.parse({ ...rest, ...(source ? { body: { language: 'js', source, capabilities: capabilities ?? ['api.read', 'api.write', 'log'] } } : {}) }));
    expect(bindHooksToEngine(ql, parsed as never, { packageId: `rhe${bound++}`, bodyRunner } as never).errors).toEqual([]);
  };

  const server = new HonoHttpServer(0);
  const rest = new RestServer(
    server as never, new ObjectStackProtocolImplementation(ql as never) as never, { api: { requireAuth: false } } as never,
    undefined, undefined, undefined, undefined, async () => ql,
  );
  // The administrator, with the locale the request asks for.
  (rest as any).resolveExecCtx = async (_env: unknown, req: any) => ({ userId: 'u_admin', tenantId: 'org_1', locale: req.headers?.['accept-language'] ?? 'en' });
  rest.registerRoutes();
  await server.listen(0);
  const base = `http://127.0.0.1:${server.getPort()}/api/v1/data`;
  closers.push(() => server.close(), () => ql.destroy());

  const send = async (method: string, path: string, body?: unknown, locale = 'en') => {
    const res = await fetch(`${base}/${path}`, {
      method, headers: { 'content-type': 'application/json', 'accept-language': locale }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: (await res.json()) as Row };
  };
  const rows = async (object: string) => (await ql.find(object, SYS as never)) as Row[];
  const values = async (object = READING) => (await rows(object)).map((r) => Number(r.value)).sort((a, b) => a - b);
  const entries = () => rows(SysRecycleBin.name);
  /** Create through the route, and delete through it; the entry the delete left. */
  const dropped = async (object: string, id: string) => {
    expect((await send('DELETE', `${object}/${id}`)).status).toBe(200);
    return String((await entries()).find((e) => e.record_id === id)!.id);
  };
  const add = async (object: string, body: Row) => String((await send('POST', object, body)).body.id);
  const restore = (object: string, entry: string, locale?: string) => send('POST', `${object}/recycle-bin/${entry}/restore`, undefined, locale);
  return { ql, driver, bind, send, add, dropped, restore, rows, values, entries, events, logs };
}

for (const cell of CELLS) {
  describe.skipIf(cell.env !== undefined && !process.env[cell.env])(`the hook events of a restore, ${cell.label}`, { timeout: 60_000 }, () => {
    it('CONTROL no hook on the pair: 900 comes back beside 705, and no insert hook runs', async () => {
      const app = await boot(cell.config());
      app.bind({ ...NEVER_DOWN, events: ['beforeInsert'] });
      const id = await app.add(READING, { value: 900 });
      const entry = await app.dropped(READING, id);
      await app.add(READING, { value: 705 });
      expect(await app.restore(READING, entry)).toMatchObject({ status: 200 });
      expect(await app.values()).toEqual([705, 900]);
    });

    it("the app's rule refuses the restore in the caller's language, and the entry stays", async () => {
      const app = await boot(cell.config());
      app.bind(NEVER_DOWN);
      const id = await app.add(READING, { value: 900 });
      const entry = await app.dropped(READING, id);
      await app.add(READING, { value: 705 });

      for (const [locale, sentence] of [['en', EN], ['zh-CN', ZH]] as const) {
        const refused = await app.restore(READING, entry, locale);
        // What an insert that breaks the same rule is answered, field for field.
        const insert = await app.send('POST', READING, { value: 1 }, locale);
        const { code, declaredCode, userMessage, error: message } = insert.body;
        expect({ status: insert.status, declaredCode, userMessage }).toEqual({ status: 409, declaredCode: 'READING_GOES_DOWN', userMessage: sentence });
        expect({ status: refused.status, error: refused.body.error }).toEqual({ status: 409, error: { code, declaredCode, userMessage, message } });
      }
      expect(await app.values()).toEqual([705]);
      expect(await app.entries()).toHaveLength(1);
      expect(app.events.filter((e) => e.type === 'data.record.restored')).toEqual([]);

      // A record that breaks nothing comes back.
      await app.send('DELETE', `${READING}/${(await app.rows(READING))[0].id}`);
      expect(await app.restore(READING, entry)).toMatchObject({ status: 200 });
      expect(await app.values()).toEqual([900]);
      expect(app.events.filter((e) => e.type === 'data.record.restored')).toEqual([{ type: 'data.record.restored', object: READING, recordId: id }]);
    });

    it('a master with its details: each record is judged on its own object, and one refusal restores none', async () => {
      const app = await boot(cell.config());
      const order = await app.add(ORDER, { title: 'one' });
      await app.add(LINE, { qty: 2, order_id: order });
      await app.add(LINE, { qty: 3, order_id: order });
      const entry = await app.dropped(ORDER, order);
      const seen: string[] = [];
      let limit = 2;
      app.bind({
        name: 'order_rule', object: [ORDER, LINE], events: ['beforeRestore', 'afterRestore'],
        handler: async (ctx: any) => {
          seen.push(`${ctx.event} ${ctx.object} ${ctx.input.title ?? ctx.input.qty} ${ctx.dispatch.mode} ${ctx.dispatch.index}`);
          if (ctx.event === 'beforeRestore' && ctx.input.qty > limit) throw Object.assign(new Error('too many'), { code: 'TOO_MANY', status: 422 });
        },
      });
      expect((await app.restore(ORDER, entry)).status).toBe(422);
      expect(seen.some((s) => s.startsWith('after'))).toBe(false);
      expect([await app.rows(ORDER), await app.rows(LINE)]).toEqual([[], []]);

      seen.length = 0;
      limit = 3;
      expect((await app.restore(ORDER, entry)).status).toBe(200);
      expect(seen[0]).toBe(`beforeRestore ${ORDER} one per-row 0`);
      expect(seen[3]).toBe(`afterRestore ${ORDER} one per-row 0`);
      expect(seen.slice(1, 3).sort().map((s) => s.replace(/ \d+ per-row/, ' N per-row'))).toEqual([`beforeRestore ${LINE} N per-row 0`, `beforeRestore ${LINE} N per-row 1`]);
      expect(seen).toHaveLength(6);
      // The roll-up is computed after the hooks, from the records that are back.
      expect(Number((await app.rows(ORDER))[0].units)).toBe(5);
    });

    it('afterRestore puts back what afterDelete took away, in the same transaction', async () => {
      const app = await boot(cell.config());
      app.bind({
        name: 'keep_peak', object: READING, events: ['afterInsert', 'afterRestore', 'afterDelete'], source: `
          const peaks = ctx.api.object('${PEAK}');
          if (ctx.event === 'afterDelete') { await peaks.delete({ where: { reading_id: ctx.previous.id }, multi: true }); return; }
          await peaks.insert({ reading_id: ctx.result.id, value: ctx.result.twice });`,
      });
      const id = await app.add(READING, { value: 900 });
      expect(await app.values(PEAK)).toEqual([1800]);
      const entry = await app.dropped(READING, id);
      expect(await app.values(PEAK)).toEqual([]);
      expect((await app.restore(READING, entry)).status).toBe(200);
      expect(await app.rows(PEAK)).toMatchObject([{ reading_id: id }]);
      expect(await app.values(PEAK)).toEqual([1800]);
    });

    it.each([
      ['a sandboxed body', { source: `await ctx.api.object('${PEAK}').insert({ value: 1 }); throw new Error('no');` }],
      ['an in-process handler', { handler: async (ctx: any) => { await ctx.api.object(PEAK).insert({ value: 1 }); throw new Error('no'); } }],
    ])('an afterRestore that throws undoes the restore and what it wrote: %s', async (_kind, code) => {
      const app = await boot(cell.config());
      const id = await app.add(READING, { value: 900 });
      const entry = await app.dropped(READING, id);
      let ran = 0;
      app.bind(
        { name: 'background', object: READING, events: ['afterRestore'], async: true, priority: 1, handler: async () => { ran++; } },
        { name: 'refuses', object: READING, events: ['afterRestore'], ...code },
      );
      expect((await app.restore(READING, entry)).status).toBeGreaterThanOrEqual(400);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect([await app.values(), await app.values(PEAK)]).toEqual([[], []]);
      expect(await app.entries()).toMatchObject([{ id: entry }]);
      expect(app.events.filter((e) => e.type === 'data.record.restored')).toEqual([]);
      expect(ran).toBe(0);
    });

    it('a beforeRestore that throws undoes what an earlier one wrote', async () => {
      const app = await boot(cell.config());
      const entry = await app.dropped(READING, await app.add(READING, { value: 900 }));
      app.bind(
        { name: 'writes', object: READING, events: ['beforeRestore'], priority: 1, source: `await ctx.api.object('${PEAK}').insert({ value: 1 });` },
        { name: 'refuses', object: READING, events: ['beforeRestore'], source: `throw new Error('no');` },
      );
      expect((await app.restore(READING, entry)).status).toBeGreaterThanOrEqual(400);
      expect(await app.values(PEAK)).toEqual([]);
    });
  });
}

describe('what a restore hook is handed', () => {
  it('a sandboxed body gets the whole record, no previous, and on afterRestore the stored one', async () => {
    const app = await boot(sqlite());
    const id = await app.add(READING, { value: 900, checked: true });
    const [stored] = await app.rows(READING);
    const entry = await app.dropped(READING, id);
    app.bind({
      name: 'looks', object: READING, events: ['beforeRestore', 'afterRestore'],
      source: `ctx.log.warn(JSON.stringify({ event: ctx.event, id: ctx.input.id, value: ctx.input.value, checked: ctx.input.checked, by: ctx.input.created_by, previous: ctx.previous === undefined || ctx.previous === null,
        notice: typeof ctx.notice, user: ctx.user.id, result: ctx.result && { id: ctx.result.id, checked: ctx.result.checked, twice: ctx.result.twice } }));`,
    });
    expect((await app.restore(READING, entry)).status).toBe(200);
    const said = app.logs.filter((l) => l.includes('"event"')).map((l) => JSON.parse(l.slice(l.indexOf('{'))));
    const both = { value: 900, checked: true, by: stored.created_by, previous: true, notice: 'undefined', user: 'u_admin' };
    expect(said).toMatchObject([{ event: 'beforeRestore', ...both }, { event: 'afterRestore', ...both, result: { id, checked: true, twice: 1800 } }]);
  });

  it.each([
    ['a sandboxed body', { source: `ctx.input.value = 1; delete ctx.input.checked;` }],
    ['an in-process handler', { handler: async (ctx: any) => { ctx.input.value = 1; delete ctx.input.checked; } }],
  ])('%s that changes the record is refused, and the fields are named', async (_kind, code) => {
    const app = await boot(sqlite());
    const entry = await app.dropped(READING, await app.add(READING, { value: 900, checked: true }));
    app.bind({ name: 'changes', object: READING, events: ['beforeRestore'], ...code });
    const { status, body } = await app.restore(READING, entry);
    // The hook needs the fix, not the caller: a 500, with the reason in the server's log.
    expect({ status, code: body.error.code }).toEqual({ status: 500, code: 'INTERNAL_ERROR' });
    await expect(app.ql.restore(entry, SYS as never)).rejects.toMatchObject({ code: 'ERR_HOOK_CHANGED_RESTORED_ROW', object: READING, fields: ['value', 'checked'] });
    expect(await app.values()).toEqual([]);
    expect(await app.entries()).toHaveLength(1);
  });

  it('a condition is judged on the restored record, and reads previous as null', async () => {
    const app = await boot(sqlite());
    const seen: string[] = [];
    const watch = (name: string, condition: string) => ({ name, object: READING, events: ['beforeInsert', 'beforeRestore'], condition, handler: async (ctx: any) => { seen.push(`${name} ${ctx.event} ${ctx.input.value}`); } });
    const high = await app.dropped(READING, await app.add(READING, { value: 900 }));
    const low = await app.dropped(READING, await app.add(READING, { value: 5 }));
    app.bind(watch('high', 'previous == null && record.value > 100 && record.checked != true'), watch('off', 'record.value > 5000'));
    for (const entry of [high, low]) expect((await app.restore(READING, entry)).status).toBe(200);
    expect(seen).toEqual(['high beforeRestore 900']);
  });

  it('onError log lets the restore go on, and an async afterRestore runs after it', async () => {
    const app = await boot(sqlite());
    const entry = await app.dropped(READING, await app.add(READING, { value: 900 }));
    let ran!: (values: number[]) => void;
    const background = new Promise<number[]>((resolve) => { ran = resolve; });
    app.bind(
      { name: 'logs', object: READING, events: ['beforeRestore', 'afterRestore'], onError: 'log', source: `throw new Error('logged');` },
      { name: 'background', object: READING, events: ['afterRestore'], async: true, handler: async () => ran(await app.values()) },
    );
    expect((await app.restore(READING, entry)).status).toBe(200);
    expect(await background).toEqual([900]);
  });

  it("runAs 'system' reads as the system, and the default as the person who restores", async () => {
    const app = await boot(sqlite());
    const entry = await app.dropped(READING, await app.add(READING, { value: 900 }));
    const readers: Row[] = [];
    app.ql.registerMiddleware(async (op: any, next: () => Promise<void>) => {
      if (op.object === PEAK && op.operation === 'find') readers.push({ system: op.context?.isSystem === true, user: op.context?.userId });
      await next();
    });
    const read = { object: READING, events: ['beforeRestore'], source: `await ctx.api.object('${PEAK}').find({});` };
    app.bind({ name: 'inherits', priority: 1, ...read }, { name: 'elevated', priority: 2, runAs: 'system', ...read });
    expect((await app.restore(READING, entry)).status).toBe(200);
    expect(readers).toMatchObject([{ system: false, user: 'u_admin' }, { system: true }]);
  });

  it('a hook body has no way to restore an entry itself', async () => {
    const app = await boot(sqlite());
    const entry = await app.dropped(READING, await app.add(READING, { value: 900 }));
    app.bind({ name: 'tries', object: READING, events: ['beforeRestore'], source: `ctx.log.warn('surface ' + [typeof ctx.api.restore, typeof ctx.api.object('${READING}').restore, typeof ctx.ql].join(' '));` });
    expect((await app.restore(READING, entry)).status).toBe(200);
    expect(app.logs.filter((l) => l.includes('surface '))).toEqual([expect.stringContaining('surface undefined undefined undefined')]);
  });
});

describe('an entry over two datasources has no transaction', () => {
  const SPLIT = { objects: [LINE] };

  it.each(['beforeRestore', 'afterRestore'])('a throw from %s takes back every record, and leaves what a hook wrote', async (event) => {
    const app = await boot(sqlite(), SPLIT);
    const order = await app.add(ORDER, { title: 'one' });
    await app.add(LINE, { qty: 2, order_id: order });
    const entry = await app.dropped(ORDER, order);
    const refuses = { value: true };
    app.bind({ name: 'refuses', object: LINE, events: [event], handler: async (ctx: any) => {
      await ctx.api.object(PEAK).insert({ value: 1 });
      if (refuses.value) throw new Error('no');
    } });
    expect((await app.restore(ORDER, entry)).status).toBeGreaterThanOrEqual(400);
    expect([await app.rows(ORDER), await app.rows(LINE)]).toEqual([[], []]);
    expect(await app.entries()).toMatchObject([{ id: entry }]);
    expect(await app.values(PEAK)).toEqual([1]);

    refuses.value = false;
    expect((await app.restore(ORDER, entry)).status).toBe(200);
    expect([await app.rows(ORDER), await app.rows(LINE), await app.entries()]).toMatchObject([[{ id: order }], [{ qty: 2 }], []]);
  });
});
