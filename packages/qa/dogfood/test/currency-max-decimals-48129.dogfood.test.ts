// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #48129 (record 8296609929): on a `currency` field declaring
 * `currencyConfig.maxDecimals: 'currency'` every door refuses an amount with
 * more decimals than its currency has, and the same doors store it on a field
 * without the key. Real stack, real HTTP, SQLite.
 *
 * The engine's own cases (batches, hooks, parents, conditions, the preview) are
 * in `packages/objectql/src/validation/currency-decimals.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '@objectstack/objectql';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { MCPServerPlugin } from '@objectstack/mcp';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';

/** `limits` declares the refusal; `plain` is the same object without it. */
const LIMITS = 'cmd_limits', PLAIN = 'cmd_plain', LINE = 'cmd_line', HOOKED = 'cmd_hooked';
const fields = (maxDecimals?: 'currency') => ({
  name: Field.text({ label: 'Name', required: true }),
  ext: Field.text({ label: 'Ext', unique: true } as never),
  note: Field.text({ label: 'Note' }),
  code: Field.text({ label: 'Code', valueDomain: 'iso_4217_currency' } as never),
  amount: Field.currency({ label: 'Amount', currencyConfig: { currencyMode: 'record', currencyField: 'code', ...(maxDecimals ? { maxDecimals } : {}) } } as never),
});
const BAD = { code: 'JPY', amount: 10.5 };
const GOOD = { code: 'JPY', amount: 10 };
const object = (name: string, maxDecimals?: 'currency') =>
  ObjectSchema.create({ name, label: name, sharingModel: 'public_read_write', fields: fields(maxDecimals) } as never);
const action = (name: string, on: string) => ({
  name, label: name, objectName: on, type: 'script', locations: ['record_page'],
  body: { language: 'js', source: `return await ctx.api.object('${on}').insert({ name: 'action', code: 'JPY', amount: 10.5 });`, capabilities: ['api.read', 'api.write'] },
});
const flow = (name: string, on: string) => ({
  name, label: name, type: 'autolaunched', runAs: 'user',
  nodes: [
    { id: 'start', type: 'start', label: 'S' },
    { id: 'w', type: 'create_record', label: 'W', config: { objectName: on, fields: { name: 'flow', ...BAD } } },
    { id: 'end', type: 'end', label: 'E' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'w' }, { id: 'e2', source: 'w', target: 'end' }],
});
const seed = (on: string) => ({ object: on, mode: 'upsert', externalId: 'ext', records: [{ name: 'seed', ext: 'seed', ...BAD }, { name: 'seed ok', ext: 'seed ok', ...GOOD }] });
const stackDef = defineStack({
  manifest: { id: 'com.dogfood.cmd', namespace: 'cmd', version: '0.0.0', type: 'app', name: 'cmd', description: 'decimals of typed amounts' },
  objects: [
    object(LIMITS, 'currency'), object(PLAIN), object(HOOKED, 'currency'),
    ObjectSchema.create({
      name: LINE, label: 'Line', sharingModel: 'controlled_by_parent',
      fields: {
        name: Field.text({ label: 'N', required: true }),
        doc: Field.masterDetail(LIMITS, { label: 'D', required: true } as never),
        amount: Field.currency({ label: 'U', currencyConfig: { currencyMode: 'record', currencyField: 'doc.code', maxDecimals: 'currency' } } as never),
      },
    } as never),
  ],
  hooks: [{ name: 'cmd_set', object: HOOKED, events: ['beforeInsert'], body: { language: 'js', source: 'ctx.input.amount = ctx.input.amount / 4;' } }],
  actions: [action('cmd_act', LIMITS), action('cmd_act_plain', PLAIN)],
  flows: [flow('cmd_flow', LIMITS), flow('cmd_flow_plain', PLAIN)],
  data: [seed(LIMITS), seed(PLAIN)],
} as never);

describe('an amount with more decimals than its currency has, at every door (#48129)', () => {
  let stack: VerifyStack;
  let token: string;
  let ql: any;
  const SYSTEM = { context: { isSystem: true } };
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token, method, path, body as never);
    const text = await res.text();
    let json: any;
    try { json = JSON.parse(text); } catch { /* no JSON body */ }
    return { status: res.status, text, json };
  };
  const row = (on: string, where: object) => ql.findOne(on, { where, ...SYSTEM });
  const amountOf = async (on: string, name: string) => (await row(on, { name }))?.amount ?? null;
  const put = async (on: string, data: Record<string, unknown>) => {
    const res = await call('POST', `/data/${on}`, data);
    expect(res.status, res.text).toBeLessThan(300);
    return (await row(on, { name: data.name })).id as string;
  };

  beforeAll(async () => {
    stack = await bootStack(stackDef as never, {
      security: new SecurityPlugin(appSecurityPluginOptions(stackDef as never)), automation: true, extraPlugins: [new MCPServerPlugin()],
    } as never);
    token = await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
  }, 180_000);
  afterAll(async () => { await stack?.stop(); });

  const mcp = async (on: string) => {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_record', arguments: { objectName: on, data: { name: 'mcp', ...BAD } } } }),
    } as never);
    return { status: res.status, text: await res.text() };
  };
  /** Each door writes a record named after it. */
  const doors: Record<string, (on: string) => Promise<{ status: number; text: string }>> = {
    create: (on) => call('POST', `/data/${on}`, { name: 'create', ...BAD }),
    createMany: (on) => call('POST', `/data/${on}/createMany`, [{ name: 'createMany', ...BAD }]),
    'batch create': (on) => call('POST', `/data/${on}/batch`, { operation: 'create', records: [{ data: { name: 'batch create', ...BAD } }] }),
    'batch upsert': (on) => call('POST', `/data/${on}/batch`, { operation: 'upsert', matchFields: ['ext'], records: [{ data: { name: 'batch upsert', ext: 'u', ...BAD } }] }),
    '/batch': (on) => call('POST', '/batch', { operations: [{ object: on, action: 'create', data: { name: '/batch', ...BAD } }], atomic: true }),
    import: (on) => call('POST', `/data/${on}/import`, { format: 'json', rows: [{ name: 'import', ext: 'i', ...BAD }] }),
    action: (on) => call('POST', `/actions/${on}/${on === PLAIN ? 'cmd_act_plain' : 'cmd_act'}`, {}),
    flow: (on) => call('POST', `/automation/${on === PLAIN ? 'cmd_flow_plain' : 'cmd_flow'}/trigger`, {}),
    mcp,
  };
  it.each(Object.keys(doors))('%s: refused with the field and its limit, and stored where the key is absent', async (door) => {
    const refused = await doors[door]!(LIMITS);
    expect(refused.text).toMatch(/max_scale|at most 0 decimal places/);
    expect(await amountOf(LIMITS, door)).toBeNull();
    await doors[door]!(PLAIN);
    expect(await amountOf(PLAIN, door)).toBe(10.5);
  });

  it('create answers 400 VALIDATION_FAILED with the limit, the count and the currency', async () => {
    const res = await call('POST', `/data/${LIMITS}`, { name: 'x', ...BAD });
    expect(res.status).toBe(400);
    expect(res.json.code).toBe('VALIDATION_FAILED');
    expect(res.json.fields).toEqual([
      expect.objectContaining({ field: 'amount', code: 'max_scale', constraint: { scale: 0, actual: 1, currency: 'JPY' } }),
    ]);
  });

  it('sample data: the faulty record is left out, the others load', async () => {
    expect([await amountOf(LIMITS, 'seed'), await amountOf(LIMITS, 'seed ok'), await amountOf(PLAIN, 'seed')]).toEqual([null, 10, 10.5]);
  });

  it('a hook\'s own amount is judged', async () => {
    expect((await call('POST', `/data/${HOOKED}`, { name: 'h', code: 'JPY', amount: 10 })).status).toBe(400);
    expect((await call('POST', `/data/${HOOKED}`, { name: 'h', code: 'JPY', amount: 40 })).status).toBeLessThan(300);
  });

  it('updates: one record, many, and a line under its parent\'s currency', async () => {
    const id = await put(LIMITS, { name: 'up', ...GOOD });
    expect((await call('PATCH', `/data/${LIMITS}/${id}`, { amount: 11.5 })).status).toBe(400);
    expect((await call('POST', `/data/${LIMITS}/updateMany`, { records: [{ id, data: { amount: 11.5 } }] })).text).toContain('at most 0 decimal places');
    expect(await amountOf(LIMITS, 'up')).toBe(10);
    expect((await call('POST', `/data/${LINE}`, { name: 'l', doc: id, amount: 1.5 })).status).toBe(400);
    expect((await call('POST', `/data/${LINE}`, { name: 'l', doc: id, amount: 2 })).status).toBeLessThan(300);
  });

  it('a change of only the currency is refused where the stored amount does not fit it', async () => {
    const id = await put(LIMITS, { name: 'kw', code: 'KWD', amount: 10.125 });
    expect((await call('PATCH', `/data/${LIMITS}/${id}`, { code: 'JPY' })).status).toBe(400);
    expect((await row(LIMITS, { name: 'kw' })).code).toBe('KWD');
    expect((await call('PATCH', `/data/${LIMITS}/${id}`, { code: 'JPY', amount: 10 })).status).toBe(200);
    const plain = await put(PLAIN, { name: 'kw', code: 'KWD', amount: 10.125 });
    expect((await call('PATCH', `/data/${PLAIN}/${plain}`, { code: 'JPY' })).status).toBe(200);
  });

  it('a record from before the declaration: other edits, a full save and a restore pass, a copy is refused', async () => {
    const id = await put(LIMITS, { name: 'old', ...GOOD });
    // As an earlier release stored it.
    await ql.getDriver(LIMITS).update(LIMITS, id, { amount: 10.5 });
    const { name, code, amount } = await row(LIMITS, { name: 'old' });
    expect(amount).toBe(10.5);
    expect((await call('PATCH', `/data/${LIMITS}/${id}`, { note: 'a' })).status).toBe(200);
    expect((await call('PATCH', `/data/${LIMITS}/${id}`, { name, code, amount, note: 'b' })).status).toBe(200);
    expect((await call('POST', `/data/${LIMITS}/${id}/clone`, { overrides: { name: 'copy', ext: null } })).text).toContain('max_scale');
    const gone = await call('DELETE', `/data/${LIMITS}/${id}`);
    const entry = (gone.json.data ?? gone.json).recycleBinEntryId;
    const back = await call('POST', `/data/${LIMITS}/recycle-bin/${entry}/restore`);
    expect(back.status, back.text).toBe(200);
    expect(await amountOf(LIMITS, 'old')).toBe(10.5);
  });
});
