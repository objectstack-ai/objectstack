// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44542] A document saved with its lines on a REMOTE Turso database is stored
// whole or not at all (ADR-0119 D4), over the real HTTP stack: `POST /batch`,
// an atomic `POST /data/:object/batch`, and `ctx.api.transaction` in a
// sandboxed action and in a native handler.
//
// The driver is the shipped one on its remote face, over `@libsql/client` on a
// `file:` database, whose transactions are real. What only a server can show
// (several processes, one write lock, a lost connection) is in
// `remote-unit-sqld.test.ts` of `@objectstack/driver-turso`.

import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Plugin, PluginContext } from '@objectstack/core';
import { TursoDriver } from '@objectstack/driver-turso';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const { createClient } = createRequire(createRequire(import.meta.url).resolve('@objectstack/driver-turso'))('@libsql/client');

const ORDER = 'stx_order';
const LINE = 'stx_line';

/** An order and two lines in one transaction; `fail` throws after them. */
const PLACE = `
  const out = await ctx.api.transaction(async (tx) => {
    const order = await tx.object('${ORDER}').insert({ name: ctx.input.name });
    await tx.object('${LINE}').insert({ order: order.id, amount: 1 });
    await tx.object('${LINE}').insert({ order: order.id, amount: 2 });
    if (ctx.input.fail) throw new Error('no stock');
    return { id: order.id };
  });
  return out;`;

/** A fresh copy each: a configuration serves one live stack at a time. */
const makeApp = (): any => ({
  manifest: { id: 'com.dogfood.short-tx', name: 'Short Transactions', namespace: 'stx', version: '1.0.0', type: 'app' },
  objects: [
    {
      name: ORDER, label: 'Order', nameField: 'name',
      fields: {
        name: { type: 'text', label: 'Name', unique: true },
        total: { type: 'summary', label: 'Total', summaryOperations: { object: LINE, function: 'sum', field: 'amount' } },
        line_count: { type: 'summary', label: 'Lines', summaryOperations: { object: LINE, function: 'count' } },
      },
    },
    {
      name: LINE, label: 'Line', nameField: 'note',
      fields: {
        order: { type: 'master_detail', label: 'Order', reference: ORDER, deleteBehavior: 'cascade', required: true },
        amount: { type: 'number', label: 'Amount' },
        note: { type: 'text', label: 'Note', unique: true },
      },
    },
  ],
  actions: [{
    name: 'stx_place', label: 'Place', objectName: ORDER, type: 'script', locations: ['list_toolbar'],
    params: [{ name: 'name', label: 'Name', type: 'text' }, { name: 'fail', label: 'Fail', type: 'boolean' }],
    body: { language: 'js', source: PLACE, capabilities: ['api.read', 'api.write', 'api.transaction'] },
  }],
});

const isCommit = (statements: any[]) => statements.some((s) => /^\s*COMMIT/i.test(typeof s === 'string' ? s : s.sql));

/** Requests of the call in progress. */
const calling = new AsyncLocalStorage<{ requests: number }>();
let opened = 0;
let loseCommitAnswer = false;
/** Lose the connection at the first statement that names this text. */
let cutAt: string | undefined;

/** A real libSQL client that counts requests and can lose the answer of a COMMIT. */
function countingClient(file: string) {
  const client = createClient({ url: `file:${file}` });
  const count = () => { const call = calling.getStore(); if (call) call.requests += 1; };
  for (const member of ['execute', 'batch']) {
    const send = client[member].bind(client);
    client[member] = (...args: unknown[]) => { count(); return send(...args); };
  }
  const open = client.transaction.bind(client);
  client.transaction = async (mode: string) => {
    opened += 1;
    const tx = await open(mode);
    const [batch, close] = [tx.batch.bind(tx), tx.close.bind(tx)];
    tx.batch = async (statements: any[]) => {
      count();
      if (cutAt && JSON.stringify(statements).includes(cutAt)) throw new TypeError('fetch failed');
      const answer = await batch(statements);
      if (loseCommitAnswer && isCommit(statements)) throw new TypeError('terminated');
      return answer;
    };
    tx.close = () => { count(); return close(); };
    return tx;
  };
  return client;
}

const codeOf = (body: any) => body.code ?? body.error?.code;

const order = (name: string, lines: number, last: Record<string, unknown> = {}) => ({
  operations: [
    { object: ORDER, action: 'create', data: { name } },
    ...Array.from({ length: lines }, (_, i) => ({
      object: LINE, action: 'create', data: { order: { $ref: 0 }, amount: i + 1, ...(i === lines - 1 ? last : {}) },
    })),
  ],
});

describe('[#44542] a save on a remote database is stored whole or not at all', () => {
  let stack: VerifyStack;
  let token = '';
  let dir = '';
  let driver: TursoDriver;
  let ql: any;

  const post = async (path: string, body: unknown, on = { stack, token }) => {
    const res = await on.stack.apiAs(on.token, 'POST', path, body);
    return { status: res.status, body: (await res.json()) as any };
  };
  const stored = async (name: string) => (await stack.rows(ORDER, { name })).length;
  const lines = async () => (await stack.rows(LINE, {})).length;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-44542-'));
    driver = new TursoDriver({ url: 'libsql://short-tx.example.turso.io', client: countingClient(join(dir, 'remote.db')), shortTransactions: true });
    const remoteDefault: Plugin = {
      name: 'dogfood.remote-default', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
      async init(ctx: PluginContext) {
        ctx.getService<{ registerDriver(d: unknown, isDefault: boolean): void }>('data').registerDriver(driver, true);
      },
      async start() {},
    };
    stack = await bootStack(makeApp(), { extraPlugins: [remoteDefault] });
    token = await stack.signIn();
    ql = await stack.kernel.getServiceAsync<any>('objectql');
  }, 180_000);
  afterEach(() => { loseCommitAnswer = false; cutAt = undefined; });
  afterAll(async () => {
    await stack?.stop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('nothing but the three saves opens one: not the boot, sign-in, a record saved alone, a file, or a plugin that holds the engine', async () => {
    expect([driver.transportMode, driver.supports.shortTransactions]).toEqual(['remote', true]);
    await post(`/data/${ORDER}`, { name: 'alone' });
    await stack.signIn();
    let ran: unknown;
    await ql.transaction(async (_ctx: unknown, info: unknown) => { ran = info; });
    expect(ran).toEqual({ owned: false });
    await expect(ql.transaction(async () => undefined, undefined, { require: true })).rejects.toMatchObject({ code: 'ERR_TRANSACTION_UNSUPPORTED' });
    for (const verb of ['updateMany', 'deleteMany']) {
      const body = verb === 'updateMany' ? { records: [{ id: 'x', data: { name: 'x' } }] } : { ids: ['x'] };
      expect(await post(`/data/${ORDER}/${verb}`, { ...body, options: { atomic: true } })).toMatchObject({ status: 501 });
    }
    expect(opened).toBe(0);
  });

  it('POST /batch: all of it, or nothing when the last line is refused', async () => {
    const before = opened;
    expect(await post('/batch', order('whole', 3, { note: 'taken' }))).toMatchObject({ status: 200 });
    expect(await stack.rows(ORDER, { name: 'whole' })).toMatchObject([{ total: 6, line_count: 3 }]);
    const count = await lines();
    const refused = await post('/batch', order('refused', 3, { note: 'taken' }));
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect([await stored('refused'), await lines()]).toEqual([0, count]);
    expect(opened - before).toBe(2);
  });

  it('an atomic batch on one object: the same', async () => {
    const records = (...names: string[]) => ({ operation: 'create', records: names.map((name) => ({ data: { name } })), options: { atomic: true } });
    expect(await post(`/data/${ORDER}/batch`, records('b1', 'b2'))).toMatchObject({ status: 200, body: { succeeded: 2, failed: 0 } });
    const refused = await post(`/data/${ORDER}/batch`, records('b3', 'b1'));
    expect(refused.body, JSON.stringify(refused.body)).toMatchObject({ success: false, succeeded: 0, failed: 2 });
    expect([await stored('b2'), await stored('b3')]).toEqual([1, 0]);
  });

  it('ctx.api.transaction in a sandboxed action and in a native handler: the same', async () => {
    const before = opened;
    const placed = await post(`/actions/${ORDER}/stx_place`, { params: { name: 'act' } });
    expect(placed.status, JSON.stringify(placed.body)).toBe(200);
    expect(await stack.rows(ORDER, { name: 'act' })).toMatchObject([{ total: 3, line_count: 2 }]);
    const count = await lines();
    const thrown = await post(`/actions/${ORDER}/stx_place`, { params: { name: 'act-no', fail: true } });
    expect(JSON.stringify(thrown.body)).toContain('no stock');

    const api = ql.createContext({ isSystem: true });
    await api.transaction(async (tx: any) => { await tx.object(ORDER).insert({ name: 'native' }); });
    await expect(api.transaction(async (tx: any) => {
      await tx.object(ORDER).insert({ name: 'native-no' });
      throw new Error('changed my mind');
    })).rejects.toThrow('changed my mind');
    expect([await stored('act-no'), await stored('native'), await stored('native-no'), await lines()]).toEqual([0, 1, 0, count]);
    expect(opened - before).toBe(4);
  });

  it('a COMMIT whose answer is lost reads as unknown on every road, and never as rolled back', async () => {
    loseCommitAnswer = true;
    const answers = {
      batch: await post('/batch', order('lost-batch', 1)),
      atomic: await post(`/data/${ORDER}/batch`, { operation: 'create', records: [{ data: { name: 'lost-atomic' } }], options: { atomic: true } }),
      action: await post(`/actions/${ORDER}/stx_place`, { params: { name: 'lost-action' } }),
    };
    const native = await ql.createContext({ isSystem: true }).transaction(async (tx: any) => { await tx.object(ORDER).insert({ name: 'lost-native' }); })
      .then(() => 'committed', (error: any) => error);
    loseCommitAnswer = false;
    for (const [road, { status, body }] of Object.entries(answers)) {
      expect(status, `${road}: ${JSON.stringify(body)}`).toBeGreaterThanOrEqual(500);
      expect(JSON.stringify(body), road).toContain('ERR_TRANSACTION_OUTCOME_UNKNOWN');
      expect(JSON.stringify(body), road).not.toMatch(/rolled.?back/i);
    }
    expect(native).toMatchObject({ code: 'ERR_TRANSACTION_OUTCOME_UNKNOWN' });
    // It was stored each time: "rolled back" would have been false.
    for (const name of ['lost-batch', 'lost-atomic', 'lost-action', 'lost-native']) expect(await stored(name), name).toBe(1);
  });

  it('a connection lost halfway refuses the whole save with 409, no row to blame, and nothing is stored', async () => {
    const count = await lines();
    cutAt = 'cut-here';
    const answers = [
      await post('/batch', order('cut-batch', 3, { note: 'cut-here' })),
      await post(`/data/${ORDER}/batch`, { operation: 'create', records: [{ data: { name: 'cut-atomic' } }, { data: { name: 'cut-here' } }], options: { atomic: true } }),
    ];
    cutAt = undefined;
    for (const { status, body } of answers) {
      expect([status, codeOf(body), body.results], JSON.stringify(body)).toEqual([409, 'ERR_TRANSACTION_ENDED', undefined]);
    }
    expect([await stored('cut-batch'), await stored('cut-atomic'), await lines()]).toEqual([0, 0, count]);
  });

  it('eleven saves while another is open: ten take their turn, and one is told at once that the database is busy', async () => {
    let finish!: () => void;
    const held = new Promise<void>((resolve) => { finish = resolve; });
    let holds!: () => void;
    const holding = new Promise<void>((resolve) => { holds = resolve; });
    const other = ql.createContext({ isSystem: true }).transaction(async (tx: any) => {
      await tx.object(ORDER).insert({ name: 'holder' });
      holds();
      await held;
    });
    await holding;
    const saves = Array.from({ length: 11 }, (_, i) => post('/batch', order(`rush-${i}`, 2)));
    const first = await Promise.race(saves);
    expect([first.status, codeOf(first.body)]).toEqual([409, 'ERR_TRANSACTION_BUSY']);
    finish();
    await other;
    expect((await Promise.all(saves)).filter(({ status }) => status === 200)).toHaveLength(10);
    const orders = (await stack.rows(ORDER, {})).filter((row: any) => String(row.name).startsWith('rush-'));
    expect(orders.map((row: any) => [row.total, row.line_count])).toEqual(Array(10).fill([3, 2]));
  }, 60_000);

  it('one header and ten lines: at most 50 requests, and the rows and answers local SQLite gives', async () => {
    const local = await bootStack(makeApp());
    try {
      const at = { stack: local, token: await local.signIn() };
      const seen = async (on: { stack: VerifyStack; token: string }) => {
        const me = ((await (await on.stack.apiAs(on.token, 'GET', '/auth/get-session')).json()) as any).user.id;
        const call = { requests: 0 };
        const { status, body } = await calling.run(call, () => post('/batch', order('ten', 10), on));
        const id = body.results[0].id;
        const plain = (row: any) => Object.fromEntries(Object.entries(row).map(([key, value]) => [
          key,
          key === 'id' ? 'id' : value === id ? 'order' : value === me ? 'me' : /_at$/.test(key) ? typeof value : value,
        ]).filter(([key]) => key !== 'organization_id').sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)));
        const byAmount = (a: any, b: any) => a.amount - b.amount;
        return {
          requests: call.requests,
          status,
          answers: body.results.map(plain),
          order: (await on.stack.rows(ORDER, { id })).map(plain),
          lines: (await on.stack.rows(LINE, { order: id })).sort(byAmount).map(plain),
        };
      };
      const { requests, ...remote } = await seen({ stack, token });
      const { requests: _none, ...sqlite } = await seen(at);
      expect(remote).toEqual(sqlite);
      expect(remote.order).toMatchObject([{ total: 55, line_count: 10, created_by: 'me' }]);
      expect(requests).toBeGreaterThan(12);
      expect(requests).toBeLessThanOrEqual(50);
      console.info(`[#44542] 1 header and 10 lines through POST /batch: ${requests} requests`);
    } finally {
      await local.stop();
    }
  }, 180_000);
});
