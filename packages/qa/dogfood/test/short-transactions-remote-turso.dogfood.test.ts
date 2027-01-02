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
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { saveReceiptFor, saveUnitOf, storedSaveRecordsOf, type Plugin, type PluginContext } from '@objectstack/core';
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

/** [#48213] A line for an order that is still open: the order is read and held, then the line is written. */
const ADD_LINE = (api: string) => `
  const order = await ${api}.object('${ORDER}').findOne({ where: { name: ctx.input.name }, lockRows: true });
  if (order.line_count >= 1) throw new Error('order is full');
  const line = await ${api}.object('${LINE}').insert({ order: order.id, amount: 5 });
  return { id: line.id };`;
const script = (name: string, source: string) => ({
  name, label: name, objectName: ORDER, type: 'script', locations: ['list_toolbar'],
  params: [{ name: 'name', label: 'Name', type: 'text' }],
  body: { language: 'js', source, capabilities: ['api.read', 'api.write', 'api.transaction'] },
});
/** A `before*` hook that reads the order of its line and holds it, in a transaction of its own or not. */
const guard = (object: string, source: string) => ({
  name: `${object}_guard`, object, events: ['beforeInsert'],
  body: { language: 'js', source, capabilities: ['api.read', 'api.write', 'api.transaction'] },
});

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
    { name: 'stx_log', label: 'Log', nameField: 'name', enable: { apiMethods: ['get', 'list'] }, fields: { name: { type: 'text', label: 'Name' } } },
    { name: 'stx_bare', label: 'Bare', nameField: 'name', fields: { name: { type: 'text', label: 'Name' } } },
    { name: 'stx_own', label: 'Own', nameField: 'name', fields: { name: { type: 'text', label: 'Name' } } },
  ],
  hooks: [
    guard('stx_bare', `await ctx.api.object('${ORDER}').findOne({ where: { name: ctx.input.name }, lockRows: true });`),
    guard('stx_own', `await ctx.api.transaction(async (tx) => { await tx.object('${ORDER}').findOne({ where: { name: ctx.input.name }, lockRows: true }); });`),
  ],
  actions: [script('stx_add_line', `return await ctx.api.transaction(async (tx) => {${ADD_LINE('tx')}});`), script('stx_add_line_bare', ADD_LINE('ctx.api')), {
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
/** Lose a COMMIT on its way to the database. */
let dropCommit = false;
/** Lose the question that follows a COMMIT without an answer. */
let cutAsking = false;
/** Lose the connection at the first statement that names this text. */
let cutAt: string | undefined;

/** A real libSQL client that counts requests and can lose the answer of a COMMIT. */
function countingClient(file: string) {
  const client = createClient({ url: `file:${file}` });
  const count = () => { const call = calling.getStore(); if (call) call.requests += 1; };
  for (const member of ['execute', 'batch']) {
    const send = client[member].bind(client);
    client[member] = async (...args: unknown[]) => {
      count();
      if (cutAsking && JSON.stringify(args).includes('sys_write_receipt')) throw new TypeError('fetch failed');
      return send(...args);
    };
  }
  const open = client.transaction.bind(client);
  client.transaction = async (mode: string) => {
    opened += 1;
    const tx = await open(mode);
    const [batch, close] = [tx.batch.bind(tx), tx.close.bind(tx)];
    tx.batch = async (statements: any[]) => {
      count();
      if (cutAt && JSON.stringify(statements).includes(cutAt)) throw new TypeError('fetch failed');
      if (dropCommit && isCommit(statements)) throw new TypeError('fetch failed');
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
  /** The same request with a caller's key for the save. */
  const postAs = async (key: string, path: string, body: unknown, on = { stack, token }) => {
    const res = await on.stack.api(path, {
      method: 'POST', body: JSON.stringify(body),
      headers: { Authorization: `Bearer ${on.token}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
    });
    return { status: res.status, body: (await res.json()) as any, repeated: res.headers.get('Idempotent-Replayed') };
  };
  /** Save an item and answer where the held-read warnings of the answer point. */
  const warned = async (on: { stack: VerifyStack; token: string }, type: string, item: { name: string }) => {
    // A new item needs a writable package. Made once per stack; a second request for it is refused, and changes nothing.
    await on.stack.apiAs(on.token, 'POST', '/packages', {
      manifest: { id: 'app.stxn', name: 'New code', namespace: 'stxn', version: '1.0.0', type: 'app', dependencies: { 'com.dogfood.short-tx': '*' } },
    });
    const res = await on.stack.apiAs(on.token, 'PUT', `/meta/${type}/${item.name}?package=app.stxn`, { ...item, locations: ['list'] });
    const body = (await res.json()) as any;
    expect(res.status, JSON.stringify(body)).toBe(200);
    return ((body.data ?? body).advisories ?? []).filter((a: any) => a.rule === 'held-read-unsupported').map((a: any) => a.where);
  };
  const advertised = async (on = stack) => {
    const { capabilities, data } = (await (await on.api('/discovery')).json()) as any;
    const { transactionalBatch, idempotentBatch } = capabilities ?? data.capabilities;
    return [transactionalBatch.enabled, idempotentBatch.enabled];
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
  afterEach(() => { loseCommitAnswer = false; dropCommit = false; cutAsking = false; cutAt = undefined; });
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
    expect(refused.body.failedOperation ?? refused.body.error?.details?.failedOperation).toMatchObject({ index: 3 });
    expect([await stored('refused'), await lines()]).toEqual([0, count]);
    // One for the save, and two for the refused one: its lines, refused in one
    // insert, are run again one by one, so the answer names the line (#32500).
    expect(opened - before).toBe(3);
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

  it('[#48213] a sandboxed action holds the order it reads, inside ctx.api.transaction only', async () => {
    await stack.apiAs(token, 'POST', `/data/${ORDER}`, { name: 'held' });
    const add = (action: string) => post(`/actions/${ORDER}/${action}`, { params: { name: 'held' } });
    const bare = await add('stx_add_line_bare');
    expect(JSON.stringify(bare.body)).toContain('ctx.api.transaction()');
    expect(await stack.rows(ORDER, { name: 'held' })).toMatchObject([{ line_count: 0 }]);
    // Both read the order before either has written; the second finds it full.
    const answers = await Promise.all([add('stx_add_line'), add('stx_add_line')]);
    expect(answers.map(({ status }) => status === 200).sort(), JSON.stringify(answers)).toEqual([false, true]);
    expect(JSON.stringify(answers)).toContain('order is full');
    expect(await stack.rows(ORDER, { name: 'held' })).toMatchObject([{ total: 5, line_count: 1 }]);
  });

  it('[#48213] a before hook of a record saved alone is refused, in its own transaction too, and answered in an atomic batch', async () => {
    for (const object of ['stx_bare', 'stx_own']) {
      const alone = await post(`/data/${object}`, { name: 'held' });
      expect(alone.status, JSON.stringify(alone.body)).toBe(501);
      expect(await stack.rows(object, {})).toEqual([]);
      const batch = await post(`/data/${object}/batch`, { operation: 'create', records: [{ data: { name: 'held' } }], options: { atomic: true } });
      expect(batch.body, JSON.stringify(batch.body)).toMatchObject({ success: true });
    }
  });

  it('[#44543] a COMMIT whose answer is lost: the receipt says that it is stored, on every road, and the work that waited for it runs', async () => {
    const announced: string[] = [];
    ql.registerHook('afterInsert', async (ctx: any) => {
      const { name } = ctx.result;
      ql.runAfterOpenUnitsCommit(() => { announced.push(name); });
    }, { object: ORDER, packageId: 'dogfood.announce' });
    loseCommitAnswer = true;
    const answers = [
      await post('/batch', order('lost-batch', 1)),
      await post(`/data/${ORDER}/batch`, { operation: 'create', records: [{ data: { name: 'lost-atomic' } }], options: { atomic: true } }),
      await post(`/actions/${ORDER}/stx_place`, { params: { name: 'lost-action' } }),
    ];
    await ql.createContext({ isSystem: true }).transaction(async (tx: any) => { await tx.object(ORDER).insert({ name: 'lost-native' }); });
    loseCommitAnswer = false;
    expect(answers.map(({ status }) => status), JSON.stringify(answers)).toEqual([200, 200, 200]);
    const names = ['lost-batch', 'lost-atomic', 'lost-action', 'lost-native'];
    for (const name of names) expect(await stored(name), name).toBe(1);
    await expect.poll(() => announced).toEqual(names);

    // Lost before the database ran it: nothing is stored, and nothing is announced.
    dropCommit = true;
    const dropped = await post('/batch', order('dropped', 1));
    dropCommit = false;
    expect([dropped.status, codeOf(dropped.body)], JSON.stringify(dropped.body)).toEqual([409, 'ERR_TRANSACTION_ENDED']);
    expect(await stored('dropped')).toBe(0);
    await post('/batch', order('after-dropped', 1));
    await expect.poll(() => announced).toEqual([...names, 'after-dropped']);
    ql.unregisterHooksByPackage('dogfood.announce');
  });

  it('[#44543] and when the database cannot be asked either, it reads as unknown, never as rolled back', async () => {
    loseCommitAnswer = true;
    cutAsking = true;
    const { status, body } = await post('/batch', order('unknown', 1));
    loseCommitAnswer = false;
    cutAsking = false;
    expect([status, codeOf(body)], JSON.stringify(body)).toEqual([500, 'ERR_TRANSACTION_OUTCOME_UNKNOWN']);
    expect(JSON.stringify(body)).not.toMatch(/rolled.?back/i);
    // It was stored: "rolled back" would have been false.
    expect(await stored('unknown')).toBe(1);
  }, 60_000);

  it('[#44543] a save sent twice under one key, at the same time and later: one document, and every answer names it', async () => {
    const send = async (name: string, content: unknown = 'one') => {
      const records: Array<{ object: string; id: string; action: string }> = [];
      const receipt = { ...saveReceiptFor({ userId: 'u' }, 'key-0001', content), records: () => records };
      try {
        return await saveUnitOf(ql, receipt)!(async (ctx: any) => {
          const { id } = await ql.insert(ORDER, { name }, { context: { ...ctx, isSystem: true } });
          records.push({ object: ORDER, id, action: 'create' });
          return id;
        }, { isSystem: true });
      } catch (error) {
        const first = storedSaveRecordsOf(error);
        if (first) return first[0]!.id;
        throw error;
      }
    };
    const ids = [...(await Promise.all([send('once'), send('once')])), await send('once')];
    expect(await stack.rows(ORDER, { name: 'once' })).toMatchObject([{ id: ids[0] }]);
    expect(new Set(ids).size).toBe(1);
    await expect(send('twice', 'two')).rejects.toMatchObject({ code: 'ERR_IDEMPOTENCY_KEY_REUSED', status: 422 });
    expect(await stored('twice')).toBe(0);
    expect((await stack.apiAs(token, 'GET', '/data/sys_write_receipt')).status).toBeGreaterThanOrEqual(400);
  });

  it('[#44544] over HTTP: a batch sent twice under one key is stored once, and the repeat names the records of the first', async () => {
    expect(await advertised()).toEqual([true, true]);
    const twins = await Promise.all([1, 2].map(() => postAs('order-form-1', '/batch', order('form', 2))));
    const later = await postAs('order-form-1', '/batch', order('form', 2));
    const ids = twins[0]!.body.results.map((row: any) => row.id);
    expect(ids).toHaveLength(3);
    for (const { status, body } of [...twins, later]) expect([status, body.results.map((row: any) => row.id)]).toEqual([200, ids]);
    expect(twins.map(({ repeated }) => repeated).sort()).toEqual([null, 'true'].sort());
    expect(later).toMatchObject({ repeated: 'true', body: { results: ids.map((id: string) => ({ id })) } });
    expect(await stack.rows(ORDER, { name: 'form' })).toMatchObject([{ id: ids[0], line_count: 2 }]);

    const atomic = (...names: string[]) => ({ operation: 'create', records: names.map((name) => ({ data: { name } })), options: { atomic: true } });
    const [first, second] = [await postAs('rows-form-1', `/data/${ORDER}/batch`, atomic('r1', 'r2')), await postAs('rows-form-1', `/data/${ORDER}/batch`, atomic('r1', 'r2'))];
    expect([first.repeated, second.repeated]).toEqual([null, 'true']);
    expect(second.body).toEqual({
      success: true, operation: 'create', total: 2, succeeded: 2, failed: 0,
      results: first.body.results.map(({ id }: any, index: number) => ({ id, success: true, index })),
    });

    // A save whose answer was lost with the connection is found again.
    loseCommitAnswer = true;
    cutAsking = true;
    expect((await postAs('order-form-2', '/batch', order('lost-form', 1))).status).toBe(500);
    loseCommitAnswer = false;
    cutAsking = false;
    expect(await postAs('order-form-2', '/batch', order('lost-form', 1))).toMatchObject({ status: 200, repeated: 'true' });
    expect(await stored('lost-form')).toBe(1);
  }, 60_000);

  it('[#44544] a refused key: other content under it, or not the shape of a key', async () => {
    await postAs('shared-key-1', '/batch', order('mine', 1));
    const other = await postAs('shared-key-1', '/batch', order('mine-changed', 1));
    expect([other.status, codeOf(other.body), other.repeated]).toEqual([422, 'ERR_IDEMPOTENCY_KEY_REUSED', null]);
    // The other door is other content too.
    expect((await postAs('shared-key-1', `/data/${ORDER}/batch`, { operation: 'create', records: [{ data: { name: 'mine-2' } }], options: { atomic: true } })).status).toBe(422);
    for (const key of ['short', 'with a space', 'x'.repeat(129)]) {
      const { status, body } = await postAs(key, '/batch', order('bad-key', 1));
      expect([status, codeOf(body)], key).toEqual([400, 'VALIDATION_FAILED']);
    }
    expect([await stored('mine-changed'), await stored('mine-2'), await stored('bad-key')]).toEqual([0, 0, 0]);
  });

  it('[#44544] an operation of its own that is not found, not allowed or not supported is answered 422, never as "no transactions here"', async () => {
    const withLast = (name: string, last: Record<string, unknown>) => ({ operations: [...order(name, 1).operations, last] });
    const answerOf = ({ status, body }: { status: number; body: any }) => [status, codeOf(body)];
    // 404 and 405 elsewhere: a record that is gone, and an object that is closed to saves.
    expect(answerOf(await post('/batch', withLast('gone', { object: LINE, action: 'update', id: 'no-such-line', data: { amount: 1 } })))).toEqual([422, 'RECORD_NOT_FOUND']);
    expect(answerOf(await post('/batch', withLast('closed', { object: 'stx_log', action: 'create', data: { name: 'x' } })))).toEqual([422, 'OBJECT_API_METHOD_NOT_ALLOWED']);
    const create = vi.spyOn(driver, 'create').mockRejectedValueOnce(Object.assign(new Error('not on this database'), { code: 'NOT_IMPLEMENTED', status: 501 }));
    expect(answerOf(await post('/batch', order('unsupported', 1)))).toEqual([422, 'NOT_IMPLEMENTED']);
    create.mockRestore();
    expect([await stored('gone'), await stored('closed'), await stored('unsupported')]).toEqual([0, 0, 0]);
  });
  it('[#44544] a save too large for a short transaction is refused before it starts', async () => {
    const before = opened;
    const batch = await post('/batch', order('too-large', 50));
    const atomic = await post(`/data/${ORDER}/batch`, { operation: 'create', records: Array.from({ length: 51 }, () => ({ data: {} })), options: { atomic: true } });
    for (const { status, body } of [batch, atomic]) expect([status, body.code, body.max]).toEqual([400, 'BATCH_TOO_LARGE', 50]);
    expect(opened).toBe(before);
  });

  it('[#48213] saving code that holds records answers a warning where this database will refuse the read', async () => {
    const IN_TX = `return await ctx.api.transaction(async (tx) => {${ADD_LINE('tx')}});`;
    expect(await warned({ stack, token }, 'action', script('stxn_bare', ADD_LINE('ctx.api')))).toEqual(['action "stxn_bare" › body']);
    expect(await warned({ stack, token }, 'action', script('stxn_in_tx', IN_TX))).toEqual([]);
    // What the driver declares with `shortTransactions` off: nothing holds, inside a transaction or not.
    const off = new TursoDriver({ url: 'libsql://off.example.turso.io', client: countingClient(join(dir, 'off.db')) });
    const supports = vi.spyOn(driver, 'supports', 'get').mockReturnValue(off.supports);
    try {
      expect(await warned({ stack, token }, 'action', script('stxn_in_tx', IN_TX))).toEqual(['action "stxn_in_tx" › body']);
    } finally {
      supports.mockRestore();
    }
  });

  it('[#44544] a save that takes longer than 5 s is refused with 409, and not offered again', async () => {
    ql.registerHook('beforeInsert', () => new Promise((resolve) => { setTimeout(resolve, 5_500); }), { object: LINE, packageId: 'dogfood.slow' });
    const { status, body } = await post('/batch', order('slow', 1));
    const action = await post(`/actions/${ORDER}/stx_place`, { params: { name: 'slow-action' } });
    ql.unregisterHooksByPackage('dogfood.slow');
    // Not what the check of the line's order made of it: that the order does not exist.
    expect([status, codeOf(body), body.retryable, body.retryAfterSeconds, body.failedOperation], JSON.stringify(body))
      .toEqual([409, 'ERR_TRANSACTION_TIME_LIMIT', undefined, undefined, undefined]);
    expect(codeOf(action.body), JSON.stringify(action.body)).toBe('ERR_TRANSACTION_TIME_LIMIT');
    expect([await stored('slow'), await stored('slow-action')]).toEqual([0, 0]);
  }, 30_000);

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
      expect([body.retryable, body.retryAfterSeconds, body.failedOperation]).toEqual([true, 1, undefined]);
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
    expect(first.body).toMatchObject({ retryable: true, retryAfterSeconds: 2 });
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
      // [#44544] An ordinary transaction keeps no receipt: discovery says so, and the header is not read.
      expect(await advertised(local)).toEqual([true, false]);
      // [#48213] SQLite holds records in every transaction, so the same code is saved without a warning.
      expect(await warned(at, 'action', script('stxn_bare', ADD_LINE('ctx.api')))).toEqual([]);
      for (const key of ['order-form-1', 'order-form-1', 'short']) {
        const answer = await postAs(key, '/batch', { operations: [{ object: ORDER, action: 'create', data: {} }] }, at);
        expect([answer.status, answer.repeated]).toEqual([200, null]);
      }
      expect((await local.rows(ORDER, {})).length).toBe(4);
      expect(remote.order).toMatchObject([{ total: 55, line_count: 10, created_by: 'me' }]);
      expect(requests).toBeGreaterThan(12);
      expect(requests).toBeLessThanOrEqual(50);
      console.info(`[#44542] 1 header and 10 lines through POST /batch: ${requests} requests`);
    } finally {
      await local.stop();
    }
  }, 180_000);
});
