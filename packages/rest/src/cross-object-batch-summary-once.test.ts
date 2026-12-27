// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44239] `POST /batch` recomputes a parent's roll-ups once per batch.
 *
 * The defect: a header saved with ten lines recomputed the header's totals
 * after every line, so the save paid ten recomputes where one was enough (on
 * a remote database each statement is a round trip). The route now runs its
 * operations in the engine's roll-up batch scope, opened with `readsCurrent`.
 *
 * What may change is the number of statements, and nothing a caller, a hook or
 * a stored row can tell. So every behaviour below runs twice, on the real
 * route, engine, protocol and SQL driver: once as shipped, and once on an
 * engine without `deferSummaryRecompute`, where each line recomputes by
 * itself as it did before. The two must answer alike.
 */

import { describe, it, expect } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const ORDER = {
  name: 'b_order',
  label: 'Order',
  fields: {
    name: { type: 'text' },
    memo: { type: 'text' },
    total: { type: 'summary', summaryOperations: { object: 'b_line', function: 'sum', field: 'amount' } },
    line_count: { type: 'summary', summaryOperations: { object: 'b_line', function: 'count' } },
  },
};
const LINE = {
  name: 'b_line',
  label: 'Line',
  fields: {
    order: { type: 'master_detail', reference: 'b_order', deleteBehavior: 'cascade' },
    amount: { type: 'number' },
    note: { type: 'text' },
  },
};
const SYSTEM = { context: { isSystem: true } };

interface Answer { status: number; body: any; sql: string[] }

async function rig(mode: 'once' | 'per line', objects: unknown[] = [ORDER, LINE]) {
  const engine = new ObjectQL() as any;
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any) as any;
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of objects) engine.registry.registerObject(object);
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  // The stamp `ObjectQLPlugin` makes on every update: whoever the write runs as.
  engine.registerHook('beforeUpdate', async (ctx: any) => { ctx.input.data.updated_by = ctx.session?.userId ?? null; }, { object: 'b_order' });
  if (mode === 'per line') engine.deferSummaryRecompute = undefined;
  // Every line by itself, so that its own recompute is what the two modes differ in.
  engine.rowsSavedTogether = undefined;

  const noop = () => {};
  const http = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const rest = new RestServer(
    http as any, new ObjectStackProtocolImplementation(engine) as any, { api: { requireAuth: false } } as any,
    undefined, undefined, undefined, undefined, (async () => engine) as any,
  );
  (rest as any).resolveExecCtx = async () => ({ userId: 'u1' });
  rest.registerRoutes();
  const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/batch')!;

  const sql: string[] = [];
  driver.knex.on('query', (q: { sql: string }) => sql.push(q.sql));
  const batch = async (operations: unknown[]): Promise<Answer> => {
    const answer: Answer = { status: 200, body: undefined, sql: [] };
    const res: any = {
      write: () => true, end: noop, header: () => res,
      status: (code: number) => { answer.status = code; return res; },
      json: (body: unknown) => { answer.body = body; return res; },
    };
    const from = sql.length;
    await route.handler({ method: 'POST', params: {}, query: {}, headers: {}, body: { operations } } as any, res);
    answer.sql = sql.slice(from);
    return answer;
  };
  const order = async () => await engine.findOne('b_order', { where: { name: 'o' } }, SYSTEM);
  const left = async () => [await engine.count('b_order', {}, SYSTEM), await engine.count('b_line', {}, SYSTEM)];
  return { engine, batch, order, left };
}

const header = { object: 'b_order', action: 'create', data: { name: 'o' } };
const line = (amount: number, order: unknown = { $ref: 0 }) => ({ object: 'b_line', action: 'create', data: { order, amount } });
const headerWrites = (sql: string[]) => sql.filter((s) => /^update .b_order./i.test(s)).length;

/** Run `scenario` as shipped and with a recompute per line: the same answer, which is `expected`. */
async function sameEitherWay<T>(expected: T, scenario: (r: Awaited<ReturnType<typeof rig>>) => Promise<T>, objects?: unknown[]): Promise<void> {
  expect(await scenario(await rig('per line', objects))).toEqual(expected);
  expect(await scenario(await rig('once', objects))).toEqual(expected);
}

describe('[#44239] POST /batch: one roll-up recompute per parent', () => {
  it('a header with ten lines writes the header\'s totals once', async () => {
    const operations = [header, ...Array.from({ length: 10 }, (_, i) => line(i + 1))];
    const perLine = await rig('per line');
    const before = await perLine.batch(operations);
    const once = await rig('once');
    const after = await once.batch(operations);

    expect([before.status, after.status]).toEqual([200, 200]);
    expect(headerWrites(before.sql)).toBe(10);
    expect(headerWrites(after.sql)).toBe(1);
    // Nine recomputes less, each of them several statements.
    expect(after.sql.length).toBeLessThanOrEqual(before.sql.length - 9 * 4);
    // The rows it saved hold the same values, and the same person last wrote the header.
    const [a, b] = [await perLine.order(), await once.order()];
    expect(b).toMatchObject({ total: 55, line_count: 10, updated_by: 'u1' });
    expect([b.total, b.line_count, b.updated_by]).toEqual([a.total, a.line_count, a.updated_by]);
    expect(await once.left()).toEqual([1, 10]);
  });

  it('two parents in one batch are recomputed once each', async () => {
    const r = await rig('once');
    const second = { object: 'b_order', action: 'create', data: { name: 'p' } };
    const answer = await r.batch([header, second, line(1), line(2, { $ref: 1 }), line(3), line(4, { $ref: 1 })]);
    expect(answer.status).toBe(200);
    expect(headerWrites(answer.sql)).toBe(2);
    expect((await r.order()).total).toBe(4);
    expect((await r.engine.findOne('b_order', { where: { name: 'p' } }, SYSTEM)).total).toBe(6);
  });
});

describe('[#44239] POST /batch: everything else answers as with a recompute per line', () => {
  it('a hook reads the total of the lines before its own, before and after the row is stored', async () => {
    await sameEitherWay({ status: 200, before: [0, 1, 3], after: [0, 1, 3] }, async (r) => {
      const seen = { before: [] as unknown[], after: [] as unknown[] };
      const total = async (ctx: any, id: unknown) => (await ctx.api.object('b_order').findOne({ where: { id } }))?.total;
      r.engine.registerHook('beforeInsert', async (ctx: any) => { seen.before.push(await total(ctx, ctx.input.data.order)); }, { object: 'b_line' });
      r.engine.registerHook('afterInsert', async (ctx: any) => { seen.after.push(await total(ctx, ctx.result.order)); }, { object: 'b_line', meta: { name: 'after_line' } });
      const { status } = await r.batch([header, line(1), line(2), line(3)]);
      return { status, ...seen };
    });
  });

  it('a hook that writes another line reads a total that holds it', async () => {
    await sameEitherWay({ seen: [101, 203], stored: 203 }, async (r) => {
      const seen: unknown[] = [];
      r.engine.registerHook('afterInsert', async (ctx: any) => {
        if (ctx.result.note === 'fee') return;
        await ctx.api.object('b_line').insert({ order: ctx.result.order, amount: 100, note: 'fee' });
        seen.push((await ctx.api.object('b_order').findOne({ where: { id: ctx.result.order } }))?.total);
      }, { object: 'b_line', meta: { name: 'fee' } });
      await r.batch([header, line(1), line(2)]);
      return { seen, stored: (await r.order()).total };
    });
  });

  it('a line that a hook saves before the line itself is in the total the line answers with', async () => {
    const seen = { type: 'formula', returnType: 'number', expression: 'record.order.total' };
    await sameEitherWay([100, 201], async (r) => {
      r.engine.registerHook('beforeInsert', async (ctx: any) => {
        const { order, note } = ctx.input.data;
        if (note !== 'fee') await ctx.api.object('b_line').insert({ order, amount: 100, note: 'fee' });
      }, { object: 'b_line' });
      const { body } = await r.batch([header, line(1), line(2)]);
      return body.results.slice(1).map((row: any) => row.seen);
    }, [ORDER, { ...LINE, fields: { ...LINE.fields, seen } }]);
  });

  it('a header written after its lines answers the new total, and its hooks get it as the previous one', async () => {
    await sameEitherWay({ status: 200, answered: [3, 2, 'u1'], previous: [3] }, async (r) => {
      const { id } = await r.engine.insert('b_order', { name: 'o' }, SYSTEM);
      const previous: unknown[] = [];
      r.engine.registerHook('beforeUpdate', async (ctx: any) => { if (ctx.input.data.memo) previous.push(ctx.previous?.total); }, { object: 'b_order' });
      const { status, body } = await r.batch([line(1, id), line(2, id), { object: 'b_order', action: 'update', id, data: { memo: 'm' } }]);
      const row = body.results[2];
      return { status, answered: [row.total, row.line_count, row.updated_by], previous };
    });
  });

  it('a line whose formula reads the header\'s total answers the same value', async () => {
    const seen = { type: 'formula', returnType: 'number', expression: 'record.order.total' };
    await sameEitherWay([0, 1, 3], async (r) => {
      const { body } = await r.batch([header, line(1), line(2), line(3)]);
      return body.results.slice(1).map((row: any) => row.seen);
    }, [ORDER, { ...LINE, fields: { ...LINE.fields, seen } }]);
  });

  it('a rule that reads the total judges each line over the lines before it', async () => {
    const cap = { type: 'script', name: 'cap', message: 'Over the cap', condition: 'record.order.total > 5' };
    await sameEitherWay({ status: 400, failedOperation: { index: 3, object: 'b_line' }, left: [0, 0] }, async (r) => {
      const { status, body } = await r.batch([header, line(4), line(4), line(1)]);
      return { status, failedOperation: body.failedOperation ?? body.error?.details?.failedOperation, left: await r.left() };
    }, [ORDER, { ...LINE, validations: [cap] }]);
  });

  it('a required field whose `visibleWhen` reads the total on `parent` judges each line over the lines before it', async () => {
    const reason = { type: 'text', required: true, visibleWhen: 'parent.total > 5' };
    await sameEitherWay({ status: 400, failedOperation: { index: 3, object: 'b_line' }, left: [0, 0] }, async (r) => {
      const { status, body } = await r.batch([header, line(4), line(4), line(1)]);
      return { status, failedOperation: body.failedOperation ?? body.error?.details?.failedOperation, left: await r.left() };
    }, [ORDER, { ...LINE, fields: { ...LINE.fields, reason } }]);
  });

  it.each([
    ['clears such a field', { reason: null }],
    ['moves under the parent that shows it', undefined],
  ])('`updateManyData` refuses the row that %s after an earlier row made it required, as one by one', async (_name, patch) => {
    const reason = { type: 'text', required: true, visibleWhen: 'parent.total > 5' };
    await sameEitherWay([undefined, ['VALIDATION_FAILED']], async (r) => {
      const order = async (name: string) => (await r.engine.insert('b_order', { name }, SYSTEM)).id;
      const saved = async (of: string, more = {}) => (await r.engine.insert('b_line', { order: of, amount: 1, ...more }, SYSTEM)).id;
      const [big, small] = [await order('o'), await order('small')];
      const first = await saved(big);
      const second = patch ? await saved(big, { reason: 'r' }) : await saved(small);
      const answer = await (new ObjectStackProtocolImplementation(r.engine) as any).updateManyData({
        object: 'b_line', ...SYSTEM,
        records: [{ id: first, data: { amount: 10, reason: 'r' } }, { id: second, data: patch ?? { order: big } }],
      });
      return answer.results.map((row: any) => row.errors?.map((e: any) => e.code));
    }, [ORDER, { ...LINE, fields: { ...LINE.fields, reason } }]);
  });

  it.each([
    ['an edit of another field is stored', 'parent.total > 5', [undefined, undefined]],
    ['unless that edit is what makes the row show it', 'parent.total > 5 && record.amount > 1', [undefined, ['VALIDATION_FAILED']]],
  ])('`updateManyData` on a row whose field was already empty under the same parent: %s', async (_name, visibleWhen, answers) => {
    const reason = { type: 'text', required: true, visibleWhen };
    await sameEitherWay(answers, async (r) => {
      const { id } = await r.engine.insert('b_order', { name: 'o' }, SYSTEM);
      const ids: string[] = [];
      for (const amount of [1, 1]) ids.push((await r.engine.insert('b_line', { order: id, amount }, SYSTEM)).id);
      const answer = await (new ObjectStackProtocolImplementation(r.engine) as any).updateManyData({
        object: 'b_line', ...SYSTEM,
        records: [{ id: ids[0], data: { amount: 10, reason: 'r' } }, { id: ids[1], data: { amount: 2 } }],
      });
      return answer.results.map((row: any) => row.errors?.map((e: any) => e.code));
    }, [ORDER, { ...LINE, fields: { ...LINE.fields, reason } }]);
  });

  it('an atomic `updateManyData` is refused when a total on the way shows an empty required field of the header, as one by one', async () => {
    const approver = { type: 'text', required: true, visibleWhen: 'record.total > 5' };
    await sameEitherWay({ codes: ['ERR_SUMMARY_RECOMPUTE', 'NOT_ATTEMPTED'], total: 2 }, async (r) => {
      const { id } = await r.engine.insert('b_order', { name: 'o' }, SYSTEM);
      const ids: string[] = [];
      for (const amount of [1, 1]) ids.push((await r.engine.insert('b_line', { order: id, amount }, SYSTEM)).id);
      const answer = await (new ObjectStackProtocolImplementation(r.engine) as any).updateManyData({
        object: 'b_line', ...SYSTEM, options: { atomic: true },
        records: [{ id: ids[0], data: { amount: 10 } }, { id: ids[1], data: { amount: -9 } }],
      });
      return { codes: answer.results.map((row: any) => row.errors?.[0]?.code), total: (await r.order()).total };
    }, [{ ...ORDER, fields: { ...ORDER.fields, approver } }, LINE]);
  });

  it.each([
    ['its new line', (id: string) => [line(5, id), { object: 'b_order', action: 'delete', id }]],
    ['its deleted line', (id: string, lineId: string) => [{ object: 'b_line', action: 'delete', id: lineId }, { object: 'b_order', action: 'delete', id }]],
    ['no other operation', (id: string) => [{ object: 'b_order', action: 'delete', id }]],
  ])('a header deleted after %s is deleted with its lines', async (_name, operations) => {
    await sameEitherWay({ status: 200, left: [0, 0] }, async (r) => {
      const { id } = await r.engine.insert('b_order', { name: 'o' }, SYSTEM);
      const saved = await r.engine.insert('b_line', { order: id, amount: 3 }, SYSTEM);
      return { status: (await r.batch(operations(id, saved.id))).status, left: await r.left() };
    });
  });

  it('an `expectedVersion` on a header written after its lines is judged against the version the batch began with', async () => {
    await sameEitherWay({ current: 200, stale: 409, total: 3, memo: 'm' }, async (r) => {
      const { id } = await r.engine.insert('b_order', { name: 'o' }, SYSTEM);
      const save = async (expectedVersion: string) =>
        (await r.batch([line(1, id), line(2, id), { object: 'b_order', action: 'update', id, data: { memo: 'm' }, expectedVersion }])).status;
      const version = String((await r.order()).updated_at);
      const stale = await save('2001-01-01T00:00:00.000Z');
      const current = await save(version);
      const { total, memo } = await r.order();
      return { current, stale, total, memo };
    });
  });

  it('an operation that fails in the middle leaves nothing, and is named', async () => {
    await sameEitherWay({ status: 404, failedOperation: { index: 2, object: 'b_line' }, left: [0, 0] }, async (r) => {
      const { status, body } = await r.batch([header, line(1), { object: 'b_line', action: 'update', id: 'nope', data: { amount: 1 } }, line(2)]);
      return { status, failedOperation: body.failedOperation, left: await r.left() };
    });
  });

  it('a recompute that fails leaves nothing and answers the same 500; run for the whole batch, it names no operation', async () => {
    const scenario = async (mode: 'once' | 'per line') => {
      const r = await rig(mode);
      r.engine.registerHook('beforeUpdate', async () => { throw new Error('header refuses'); }, { object: 'b_order' });
      const { status, body } = await r.batch([header, line(1), line(2)]);
      const { failedOperation, ...answer } = body;
      return { status, answer, failedOperation, left: await r.left() };
    };
    const [before, after] = [await scenario('per line'), await scenario('once')];
    expect(before).toMatchObject({ status: 500, answer: { code: 'INTERNAL_ERROR' }, failedOperation: { index: 1, object: 'b_line' }, left: [0, 0] });
    expect(after).toEqual({ ...before, failedOperation: undefined });
  });
});
