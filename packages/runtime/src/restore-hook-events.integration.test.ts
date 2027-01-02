// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45882] The rules of an app on a recycle-bin restore: `beforeRestore` and
 * `afterRestore`, over a real HTTP server on SQLite.
 *
 * The case is the card's: a meter whose readings may not go down. 900 is
 * deleted, 705 is entered, and 900 is restored. What the restore's unit of work
 * undoes is in `hook-write-unit-real-driver-45882.integration.test.ts`.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { SysRecycleBin } from '@objectstack/platform-objects/system';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { LINE, ORDER, PEAK, READING, SYS, bootApp, sqlite, type AppOptions, type Row, type Serve } from './restore-hook-events.test-support.js';

const EN = 'A later reading is already lower than this one.';
const ZH = '已有更晚的读数低于这个读数。';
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

const overHttp: Serve = async (register) => {
  const server = new HonoHttpServer(0);
  register(server);
  await server.listen(0);
  return {
    close: () => server.close(),
    send: async (method, path, body, locale = 'en') => {
      const res = await fetch(`http://127.0.0.1:${server.getPort()}/api/v1/data/${path}`, {
        method, headers: { 'content-type': 'application/json', 'accept-language': locale }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      return { status: res.status, body: (await res.json()) as Row };
    },
  };
};

const running: Array<() => Promise<void>> = [];
afterEach(async () => { for (const stop of running.splice(0)) await stop(); });
const boot = async (opts: Partial<AppOptions> = {}) => {
  const app = await bootApp(overHttp, sqlite(), { recycleBin: SysRecycleBin, zhHooks: { never_down: { refusals: { READING_GOES_DOWN: { message: ZH } } } }, ...opts });
  running.push(app.stop);
  return app;
};

describe('the rule of an app on a restore', () => {
  it('CONTROL no hook on the pair: 900 comes back beside 705, and no insert hook runs', async () => {
    const app = await boot();
    app.bind({ ...NEVER_DOWN, events: ['beforeInsert'] });
    const id = await app.add(READING, { value: 900 });
    const entry = await app.dropped(READING, id);
    await app.add(READING, { value: 705 });
    expect(await app.restore(READING, entry)).toMatchObject({ status: 200 });
    expect(await app.values()).toEqual([705, 900]);
  });

  it("the app's rule refuses the restore in the caller's language, and the entry stays", async () => {
    const app = await boot();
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

  it.each([
    ['VALIDATION_FAILED', 'beforeRestore', { code: 'VALIDATION_FAILED', details: { fields: [] } }],
    ['VALIDATION_FAILED', 'afterRestore', { code: 'VALIDATION_FAILED', details: { fields: [] } }],
    ['NO_WAY_BACK', 'beforeRestore', { code: 'VALIDATION_ERROR', declaredCode: 'NO_WAY_BACK' }],
    ['NO_WAY_BACK', 'afterRestore', { code: 'VALIDATION_ERROR', declaredCode: 'NO_WAY_BACK' }],
  ])('[#48178] a refusal declared as %s and thrown from %s arrives with its sentence', async (thrown, event, answer) => {
    const app = await boot();
    const entry = await app.dropped(READING, await app.add(READING, { value: 900 }));
    app.bind({
      name: 'no_way_back', object: READING, events: [event, 'beforeInsert'],
      refusals: { [thrown]: { message: EN, status: 400 } },
      source: `const e = new Error(); e.code = '${thrown}'; throw e;`,
    });
    const refused = await app.restore(READING, entry);
    expect(refused).toEqual({ status: 400, body: { success: false, error: { ...answer, message: EN, userMessage: EN } } });
    // A create that the same hook refuses is answered with the same words.
    const insert = await app.send('POST', READING, { value: 1 });
    expect(insert).toMatchObject({ status: 400, body: { code: answer.code, error: EN, userMessage: EN } });
    expect(await app.values()).toEqual([]);
    expect(await app.entries()).toHaveLength(1);
  });

  it('[#48178] a VALIDATION_FAILED declared with another status is answered as a create answers it', async () => {
    const app = await boot();
    const entry = await app.dropped(READING, await app.add(READING, { value: 900 }));
    app.bind({
      name: 'no_way_back', object: READING, events: ['beforeRestore', 'beforeInsert'],
      refusals: { VALIDATION_FAILED: { message: EN, status: 422 } },
      source: `const e = new Error(); e.code = 'VALIDATION_FAILED'; throw e;`,
    });
    const insert = await app.send('POST', READING, { value: 1 });
    const refused = await app.restore(READING, entry);
    expect({ status: refused.status, message: refused.body.error.message }).toEqual({ status: insert.status, message: insert.body.error });
    expect(insert).toMatchObject({ status: 400, body: { error: EN } });
  });
});

describe('what a restore hook is handed', () => {
  it('a sandboxed body gets the whole record, no previous, and on afterRestore the stored one', async () => {
    const app = await boot();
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
    // The body's input is the record without its id: `toMatchObject` below cannot tell that a key is absent.
    expect(said.map((line) => 'id' in line)).toEqual([false, false]);
    const both = { value: 900, checked: true, by: stored.created_by, previous: true, notice: 'undefined', user: 'u_admin' };
    expect(said).toMatchObject([{ event: 'beforeRestore', ...both }, { event: 'afterRestore', ...both, result: { id, checked: true, twice: 1800 } }]);
  });

  it.each([
    ['a sandboxed body', { source: `ctx.input.value = 1; delete ctx.input.checked;` }],
    ['an in-process handler', { handler: async (ctx: any) => { ctx.input.value = 1; delete ctx.input.checked; } }],
  ])('%s that changes the record is refused, and the fields are named', async (_kind, code) => {
    const app = await boot();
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
    const app = await boot();
    const seen: string[] = [];
    const watch = (name: string, condition: string) => ({ name, object: READING, events: ['beforeInsert', 'beforeRestore'], condition, handler: async (ctx: any) => { seen.push(`${name} ${ctx.event} ${ctx.input.value}`); } });
    const high = await app.dropped(READING, await app.add(READING, { value: 900 }));
    const low = await app.dropped(READING, await app.add(READING, { value: 5 }));
    app.bind(watch('high', 'previous == null && record.value > 100 && record.checked != true'), watch('off', 'record.value > 5000'));
    for (const entry of [high, low]) expect((await app.restore(READING, entry)).status).toBe(200);
    expect(seen).toEqual(['high beforeRestore 900']);
  });

  it('onError log lets the restore go on, and an async afterRestore runs after it', async () => {
    const app = await boot();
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
    const app = await boot();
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
    const app = await boot();
    const entry = await app.dropped(READING, await app.add(READING, { value: 900 }));
    app.bind({ name: 'tries', object: READING, events: ['beforeRestore'], source: `ctx.log.warn('surface ' + [typeof ctx.api.restore, typeof ctx.api.object('${READING}').restore, typeof ctx.ql].join(' '));` });
    expect((await app.restore(READING, entry)).status).toBe(200);
    expect(app.logs.filter((l) => l.includes('surface '))).toEqual([expect.stringContaining('surface undefined undefined undefined')]);
  });
});

describe('an entry over two datasources has no transaction', () => {
  const SPLIT = { side: [LINE] };

  it.each(['beforeRestore', 'afterRestore'])('a throw from %s takes back every record, and leaves what a hook wrote', async (event) => {
    const app = await boot(SPLIT);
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
