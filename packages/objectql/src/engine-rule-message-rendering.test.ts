// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#37909, ruling P3, parameters 5–6] The engine's half of a rule message's
 * holes: what they may show on a write (`attachRuleMessageRendering`), asked
 * of the registered security service, and the tenant default currency they
 * format in. Driven through real `insert` / `update` / `validate` calls on a
 * real engine; the security service is a double in the engine's
 * security-service source slot, as `ObjectQLPlugin` fills it.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from './index.js';

const OBJ = 'rm_order';
const SLOT = Symbol.for('objectstack.objectql.securityServiceSource');

const MESSAGE = 'Total {{ record.total_price | currency }} · note {{ record.note }} · code {{ record.code }} '
  + '· key {{ record.api_key }} · hash {{ record.hash }}';

const body = (message = MESSAGE) => ({
  name: OBJ,
  label: 'Order',
  fields: {
    total_price: { type: 'currency', label: 'Total' },
    note: { type: 'text', label: 'Note' },
    code: { type: 'text', label: 'Code', maskingRule: { strategy: 'partial', pattern: '****' } },
    api_key: { type: 'password', label: 'API key' },
    hash: { type: 'text', label: 'Hash', internal: true },
    status: { type: 'text', label: 'Status' },
  },
  validations: [{
    type: 'script',
    name: 'too_low',
    message,
    condition: 'record.total_price < 100',
  }],
});

function makeDriver() {
  const rows = new Map<string, any>();
  return {
    name: 'com.objectstack.driver.memory.rm',
    version: '1.0.0',
    async connect() { /* noop */ },
    async disconnect() { /* noop */ },
    async initObjects() { /* noop */ },
    async find() { return [...rows.values()]; },
    async findOne(_o: string, options?: any) { return rows.get(String(options?.where?.id)) ?? null; },
    async count() { return rows.size; },
    async create(_o: string, data: any) { rows.set(String(data.id), data); return data; },
    async update(_o: string, id: any, data: any) { const next = { ...(rows.get(String(id)) ?? {}), ...data }; rows.set(String(id), next); return next; },
    async delete() { return false; },
  } as any;
}

type Security = {
  getReadableFields?: (object: string, context?: unknown) => Promise<string[] | undefined>;
  getQueryableFields?: (object: string, context?: unknown) => Promise<string[] | undefined>;
};

let engine: ObjectQL;

async function boot(security?: Security | (() => never), message?: string) {
  engine = new ObjectQL();
  engine.registerDriver(makeDriver(), true);
  await engine.init();
  engine.registry.registerObject(body(message) as any, 'com.objectstack.test.rule-message');
  if (security !== undefined) {
    (engine as any)[SLOT] = typeof security === 'function' ? security : () => security;
  }
}

afterEach(async () => {
  try { await engine?.destroy(); } catch { /* noop */ }
});

const ROW = { id: 'o1', total_price: 42, note: 'rush', code: 'ABC-123', api_key: 'sk_live_1', hash: 'h4sh', status: 'open' };

async function refused(write: () => Promise<unknown>): Promise<string> {
  try {
    await write();
  } catch (e: any) {
    const fields: Array<{ message?: unknown }> = Array.isArray(e?.fields) ? e.fields : [];
    if (fields.length > 0) return fields.map((f) => String(f.message)).join(' | ');
    throw e;
  }
  throw new Error('expected the write to be refused');
}

const ctx = (over: Record<string, unknown> = {}) => ({ context: { locale: 'en-US', currency: 'USD', isSystem: true, ...over } } as any);

describe('a rule message shows what the caller may read, unmasked (#37909)', () => {
  it('⭐ LIT — the readable, unmasked fields show; masked, secret and internal fields render empty', async () => {
    await boot({
      getReadableFields: async () => ['total_price', 'note', 'code', 'api_key', 'hash', 'status'],
      getQueryableFields: async () => ['total_price', 'note', 'api_key', 'hash', 'status'],
    });
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx())))
      .toBe('Total $42.00 · note rush · code  · key  · hash ');
  });

  it('⭐ LIT — a field the caller cannot read renders empty', async () => {
    await boot({ getReadableFields: async () => ['total_price'], getQueryableFields: async () => ['total_price'] });
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx())))
      .toBe('Total $42.00 · note  · code  · key  · hash ');
  });

  it('⭐ LIT — a service with no `getQueryableFields` cannot say who sees a mask: a `maskingRule` field renders empty', async () => {
    await boot({ getReadableFields: async () => ['total_price', 'note', 'code'] });
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx())))
      .toBe('Total $42.00 · note rush · code  · key  · hash ');
  });

  it('⭐ LIT — a mask lifted for this caller (the field is queryable) shows the value', async () => {
    await boot({
      getReadableFields: async () => ['total_price', 'note', 'code'],
      getQueryableFields: async () => ['total_price', 'note', 'code'],
    });
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx())))
      .toBe('Total $42.00 · note rush · code ABC-123 · key  · hash ');
  });

  it('⭐ LIT — a service that answers nothing, or throws, renders every hole empty; the write is still refused', async () => {
    const empty = 'Total  · note  · code  · key  · hash ';
    await boot({ getReadableFields: async () => undefined });
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx()))).toBe(empty);
    await engine.destroy();
    await boot({ getReadableFields: async () => { throw new Error('down'); } });
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx()))).toBe(empty);
    await engine.destroy();
    await boot({
      getReadableFields: async () => ['total_price', 'note'],
      getQueryableFields: async () => { throw new Error('down'); },
    });
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx()))).toBe(empty);
    await engine.destroy();
    await boot((() => { throw new Error('no security service'); }) as () => never);
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx()))).toBe(empty);
    await engine.destroy();
    await boot({});
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx()))).toBe(empty);
  });

  it('⭐ LIT — with no security service registered, every served field shows, less masked, secret and internal ones', async () => {
    await boot();
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx())))
      .toBe('Total $42.00 · note rush · code  · key  · hash ');
  });
});

describe('the currency and the paths (#37909)', () => {
  it('⭐ LIT — `| currency` formats in the write\'s tenant default currency, in the refusal\'s locale', async () => {
    await boot();
    expect(await refused(() => engine.insert(OBJ, { ...ROW }, ctx({ currency: 'EUR', locale: 'de-DE' }))))
      .toMatch(/^Total 42,00\s€ · note rush/u);
  });

  it('⭐ LIT — an update fills `previous` with the stored row', async () => {
    await boot(undefined, 'Total was {{ previous.total_price }}, now {{ record.total_price }} ({{ record.status }}).');
    await engine.insert(OBJ, { ...ROW, total_price: 500 }, ctx());
    expect(await refused(() => engine.update(OBJ, { total_price: 10 }, { where: { id: 'o1' }, ...ctx() } as any)))
      .toBe('Total was 500, now 10 (open).');
  });

  it('⭐ LIT — a dry run (`validate`) refuses with the same filled sentence', async () => {
    await boot(undefined, 'Total {{ record.total_price | currency }} is too low.');
    const result: any = await engine.validate(OBJ, { ...ROW }, ctx());
    const messages = JSON.stringify(result);
    expect(messages).toContain('Total $42.00 is too low.');
  });
});
