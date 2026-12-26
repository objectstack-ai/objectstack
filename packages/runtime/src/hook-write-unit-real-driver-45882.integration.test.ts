// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45882] The hooks of a recycle-bin restore run in the restore's transaction:
 * the cases where one undoes the other's work, through the real `/data` routes
 * over a real `SqlDriver`. The PostgreSQL cell runs where
 * `OS_TEST_POSTGRES_URL` is set and is a named skip otherwise. The file is
 * named as its sibling `hook-write-unit-real-driver-44854` is, so that the live
 * step of `temporal-conformance` (ci.yml) selects both.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { SysRecycleBin } from '@objectstack/platform-objects/system';
import { LINE, ORDER, PEAK, READING, bootApp, sqlite, type Config, type Row, type Serve } from './restore-hook-events.test-support.js';

/** The routes, called in this process: the HTTP server is judged in `restore-hook-events.integration.test.ts`. */
const inProcess: Serve = async (register) => {
  const routes: Array<{ method: string; pattern: RegExp; keys: string[]; handler: (req: Row, res: Row) => unknown }> = [];
  const on = (method: string) => (path: string, handler: (req: Row, res: Row) => unknown) => {
    const keys = [...path.matchAll(/:(\w+)/g)].map((m) => m[1]!);
    routes.push({ method, pattern: new RegExp(`^${path.replace(/:\w+/g, '([^/]+)')}$`), keys, handler });
  };
  register({ get: on('GET'), post: on('POST'), put: on('PUT'), patch: on('PATCH'), delete: on('DELETE'), use() {} });
  return {
    close: () => {},
    send: async (method, path, body, locale = 'en') => {
      const url = `/api/v1/data/${path}`;
      const route = routes.find((r) => r.method === method && r.pattern.test(url))!;
      const values = route.pattern.exec(url)!.slice(1);
      const answer = { status: 200, body: {} as Row };
      const res: Row = {
        status: (code: number) => { answer.status = code; return res; },
        json: (data: Row) => { answer.body = data; return res; },
        header: () => res, setHeader: () => res, send: () => res, end: () => res,
      };
      await route.handler({ method, path: url, url, body: body ?? {}, query: {}, headers: { 'accept-language': locale }, params: Object.fromEntries(route.keys.map((k, i) => [k, values[i]])) }, res);
      return answer;
    },
  };
};

const CELLS: Array<{ label: string; env?: string; config: () => Config }> = [
  { label: 'SQLite', config: () => sqlite() },
  { label: 'PostgreSQL (OS_TEST_POSTGRES_URL)', env: 'OS_TEST_POSTGRES_URL', config: () => ({ client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL }) as Config },
];

const running: Array<() => Promise<void>> = [];
afterEach(async () => { for (const stop of running.splice(0)) await stop(); });

for (const cell of CELLS) {
  describe.skipIf(cell.env !== undefined && !process.env[cell.env])(`the hooks of a restore and its transaction, ${cell.label}`, { timeout: 60_000 }, () => {
    const boot = async () => {
      const app = await bootApp(inProcess, cell.config(), { recycleBin: SysRecycleBin });
      running.push(app.stop);
      return app;
    };

    it('a master with its details: each record is judged on its own object, and one refusal restores none', async () => {
      const app = await boot();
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
      const app = await boot();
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
      const app = await boot();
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
      const app = await boot();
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
