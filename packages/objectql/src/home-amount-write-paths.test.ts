// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0144 D5] Import and REST writes reach the home projection through the
// one engine path, on a booted kernel: `ObjectQLPlugin` with its settings
// bridge (the home currency is the `settings` service's
// `localization.currency`, asked for the row's organization), the real
// protocol, and the shared import runner.
//
// The reading this pins: the REST data routes write through the protocol's
// `createData` / `updateData` (`packages/rest/src/crud-routes.ts`), which call
// `engine.insert` / `engine.update`; an import (`POST …/import` and the
// import-job worker, both `runImport`) writes through the protocol's
// `insertManyData` (batched, `engine.insertMany` → `engine.insert`) or
// `createData` / `updateData` (per row). Every one of them lands in the same
// insert or update seam, so every one of them converts, and refuses, alike.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ObjectKernel, runImport, type ImportProtocolLike } from '@objectstack/core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQLPlugin } from './plugin.js';
import { ObjectQL } from './engine.js';
import { applyDriverQueryInMemory } from './driver-query-in-memory.js';

function makeStubDriver() {
  const stores = new Map<string, Map<string, Record<string, any>>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  const select = (o: string, ast: any) =>
    applyDriverQueryInMemory(Array.from(storeFor(o).values()), { where: ast?.where, orderBy: ast?.orderBy, limit: ast?.limit, offset: ast?.offset });
  let n = 0;
  const driver: any = {
    name: 'fx-store', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async syncSchema() {},
    async find(o: string, ast: any) { return select(o, ast).map((r) => ({ ...r })); },
    async findOne(o: string, ast: any) { const [r] = select(o, { ...ast, limit: 1 }); return r ? { ...r } : null; },
    async create(o: string, data: Record<string, unknown>) {
      n += 1;
      const id = (data.id as string) ?? `rec_${n}`;
      const row = { ...data, id };
      storeFor(o).set(id, row);
      return { ...row };
    },
    async update(o: string, id: string, data: Record<string, unknown>) {
      const row = { ...storeFor(o).get(id), ...data, id };
      storeFor(o).set(id, row);
      return { ...row };
    },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async count(o: string, ast: any) { return select(o, ast).length; },
  };
  return { driver, storeFor };
}

const OBJECT = 'fx_invoice';
const HOME_AMOUNT = { field: 'amount_home', rateDate: 'invoice_date', rateField: 'amount_rate' };
const FIELDS = {
  ref: { name: 'ref', type: 'text' },
  currency_code: { name: 'currency_code', type: 'text', valueDomain: 'iso_4217_currency' },
  invoice_date: { name: 'invoice_date', type: 'date' },
  amount: { name: 'amount', type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code', homeAmount: HOME_AMOUNT } },
  amount_home: { name: 'amount_home', type: 'currency', readonly: true },
  amount_rate: { name: 'amount_rate', type: 'number', readonly: true },
};

describe('import and REST writes convert through the same engine path', () => {
  let kernel: ObjectKernel;
  let objectql: ObjectQL;
  let stub: ReturnType<typeof makeStubDriver>;
  /** What the settings service was asked, and what it answers. */
  let settingsAsked: Array<{ ns: string; key: string | string[]; tenantId?: unknown }>;
  let home: string | undefined;
  /** One organization's own answer, over `home`. */
  let homeOf: Record<string, string>;
  let timezone: string | undefined;

  /** `grouped`: the settings service offers `getMany` (the real one does); otherwise `get` alone. */
  async function bootKernel(withSettings: boolean, grouped = true) {
    settingsAsked = [];
    home = 'CNY';
    homeOf = {};
    timezone = undefined;
    kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    stub = makeStubDriver();
    await kernel.use({
      name: 'fx-store-plugin', type: 'driver', version: '1.0.0',
      init: async (ctx: any) => { ctx.registerService('driver.fx-store', stub.driver); },
    } as any);
    if (withSettings) {
      await kernel.use({
        name: 'fake-settings', type: 'standard', version: '1.0.0',
        init: async (ctx: any) => {
          const value = (key: string, tenantId: unknown) => (key === 'currency' ? homeOf[String(tenantId)] ?? home : key === 'timezone' ? timezone : undefined);
          ctx.registerService('settings', {
            async get(ns: string, key: string, c?: { tenantId?: unknown }) {
              settingsAsked.push({ ns, key, tenantId: c?.tenantId });
              return { value: value(key, c?.tenantId) };
            },
            ...(grouped ? {
              async getMany(ns: string, keys: string[], c?: { tenantId?: unknown }) {
                settingsAsked.push({ ns, key: keys, tenantId: c?.tenantId });
                return Object.fromEntries(keys.map((k) => [k, { value: value(k, c?.tenantId) }]));
              },
            } : {}),
          });
        },
      } as any);
    }
    await kernel.use(new ObjectQLPlugin());
    await kernel.bootstrap();
    objectql = kernel.getService<ObjectQL>('objectql');
    objectql.registry.registerObject({
      name: 'sys_exchange_rate', datasource: 'fx-store',
      fields: {
        currency: { name: 'currency', type: 'text', valueDomain: 'iso_4217_currency' },
        rate: { name: 'rate', type: 'number', scale: 12, precision: 24 },
        effective_date: { name: 'effective_date', type: 'date' },
      },
    } as any, 'test', 'test');
    objectql.registry.registerObject({ name: OBJECT, label: 'FX invoice', datasource: 'fx-store', fields: FIELDS } as any, 'test', 'test');
    stub.storeFor('sys_exchange_rate').set('usd', { id: 'usd', currency: 'USD', effective_date: '2026-01-01', rate: 0.1389 });
  }

  afterEach(async () => {
    if (kernel?.getState() === 'running') await kernel.shutdown();
  });

  const storedByRef = (ref: string) => {
    const hits = Array.from(stub.storeFor(OBJECT).values()).filter((r) => r.ref === ref);
    expect(hits.length, `one stored row for ${ref}`).toBe(1);
    return hits[0]!;
  };
  const protocol = () => new ObjectStackProtocolImplementation(objectql as never) as unknown as ImportProtocolLike & {
    createData(a: unknown): Promise<any>; updateData(a: unknown): Promise<any>;
  };
  const perRow = (): ImportProtocolLike => {
    const impl = protocol();
    return { findData: (a) => impl.findData(a), createData: (a) => impl.createData(a), updateData: (a) => impl.updateData(a) };
  };
  const metaMap = new Map<string, any>(Object.entries(FIELDS));
  const importRows = (p: ImportProtocolLike, rows: Array<Record<string, unknown>>, over: Record<string, unknown> = {}) => runImport({
    p, objectName: OBJECT, metaMap, writeMode: 'insert', matchFields: ['ref'], dryRun: false, runAutomations: false,
    trimWhitespace: true, skipBlankMatchKey: false, context: { userId: 'usr_importer', tenantId: 'org_a' }, rows, ...over,
  } as any);

  describe('with the settings service composed', () => {
    beforeEach(async () => { await bootKernel(true); });

    it('the REST door (protocol createData / updateData) converts on create and on an amount change', async () => {
      const p = protocol();
      await p.createData({ object: OBJECT, data: { ref: 'rest', currency_code: 'USD', invoice_date: '2026-03-15', amount: 10000 }, context: { userId: 'u1', tenantId: 'org_a' } });
      expect(storedByRef('rest')).toMatchObject({ amount_home: 71994.24, amount_rate: 0.1389 });
      await p.updateData({ object: OBJECT, id: storedByRef('rest').id, data: { amount: 1389 }, context: { userId: 'u1', tenantId: 'org_a' } });
      expect(storedByRef('rest')).toMatchObject({ amount_home: 10000, amount_rate: 0.1389 });
      // The home currency and timezone were asked of the settings service in
      // one grouped read, for the row's organization.
      expect(settingsAsked).toContainEqual({ ns: 'localization', key: ['currency', 'timezone'], tenantId: 'org_a' });
      expect(settingsAsked.every((a) => Array.isArray(a.key))).toBe(true);
    });

    for (const [label, p] of [['batched (insertManyData)', protocol], ['per-row (createData)', perRow]] as const) {
      it(`an import, ${label}, converts each row and refuses a row with no rate in force`, async () => {
        const summary = await importRows(p(), [
          { ref: 'a', currency_code: 'USD', invoice_date: '2026-03-15', amount: '10000' },
          { ref: 'b', currency_code: 'CNY', amount: '12.345' },
          { ref: 'c', currency_code: 'USD', invoice_date: '2025-06-30', amount: '1' },
        ]);
        expect(summary.results.map((r: any) => r.ok)).toEqual([true, true, false]);
        expect(JSON.stringify(summary.results[2])).toContain('ERR_EXCHANGE_RATE_MISSING');
        expect(storedByRef('a')).toMatchObject({ amount_home: 71994.24, amount_rate: 0.1389 });
        expect(storedByRef('b')).toMatchObject({ amount_home: 12.35, amount_rate: 1 });
        expect(Array.from(stub.storeFor(OBJECT).values()).some((r) => r.ref === 'c')).toBe(false);
      });
    }

    it('a historical (preserveAudit) update-mode import of the home column is recomputed over, not kept', async () => {
      await importRows(protocol(), [{ ref: 'h', currency_code: 'USD', invoice_date: '2026-03-15', amount: '10000' }]);
      const summary = await importRows(perRow(), [{ ref: 'h', amount_home: '1', amount_rate: '9' }], {
        writeMode: 'update', treatAsHistorical: true,
      });
      expect(summary.results.map((r: any) => r.ok)).toEqual([true]);
      expect(storedByRef('h')).toMatchObject({ amount_home: 71994.24, amount_rate: 0.1389 });
    });

    it('a datetime document date is dated in the organization\'s localization.timezone through the REST door', async () => {
      timezone = 'Asia/Shanghai';
      objectql.registry.registerObject({
        name: 'fx_order', label: 'FX order', datasource: 'fx-store',
        fields: { ...FIELDS, invoice_date: { name: 'invoice_date', type: 'datetime' } },
      } as any, 'test', 'test');
      stub.storeFor('sys_exchange_rate').set('usd_0316', { id: 'usd_0316', currency: 'USD', effective_date: '2026-03-16', rate: 0.15 });
      // 2026-03-15T17:00Z is 01:00 on the 16th in Shanghai.
      const created = await protocol().createData({ object: 'fx_order', data: { ref: 'o', currency_code: 'USD', invoice_date: '2026-03-15T17:00:00Z', amount: 1500 }, context: { userId: 'u1', tenantId: 'org_a' } });
      const stored = Array.from(stub.storeFor('fx_order').values()).find((r) => r.ref === 'o');
      expect(stored, JSON.stringify(created)).toMatchObject({ amount_home: 10000, amount_rate: 0.15 });
    });

    it('an unset localization.currency refuses the REST write ERR_HOME_CURRENCY_UNSET', async () => {
      home = undefined;
      const err = await protocol().createData({ object: OBJECT, data: { ref: 'x', currency_code: 'USD', invoice_date: '2026-03-15', amount: 1 }, context: { userId: 'u1' } })
        .then(() => null, (e: { code?: string }) => e);
      expect(err?.code).toBe('ERR_HOME_CURRENCY_UNSET');
      expect(stub.storeFor(OBJECT).size).toBe(0);
    });
  });

  // [#44741, ADR-0144 D3] A rate is for a foreign currency: a row for the home
  // currency is refused at every door, and never refused for another reason.
  describe('a rate row for the home currency', () => {
    const RATE = 'sys_exchange_rate';
    const CALLER = { userId: 'u1', tenantId: 'org_a' };
    const LEGACY = { id: 'cny', currency: 'CNY', effective_date: '2026-01-01', rate: 1, organization_id: 'org_a', created_by: 'gone' };
    const refusal = {
      code: 'VALIDATION_FAILED',
      fields: [{ field: 'currency', code: 'invalid_value', message: expect.stringContaining("CNY is the organization's home currency") }],
    };
    const rates = () => Array.from(stub.storeFor(RATE).values());
    const create = (data: Record<string, unknown>, context: Record<string, unknown> = CALLER) =>
      protocol().createData({ object: RATE, data: { effective_date: '2026-02-01', rate: 2, ...data }, context });
    const update = (id: string, data: Record<string, unknown>) =>
      protocol().updateData({ object: RATE, id, data, context: CALLER });

    beforeEach(async () => { await bootKernel(true); });

    it('is refused on create, and a foreign currency is accepted', async () => {
      await expect(create({ currency: 'CNY' })).rejects.toMatchObject(refusal);
      await create({ currency: 'EUR' });
      expect(rates().map((r) => r.currency)).toEqual(['USD', 'EUR']);
      // Whose home currency: the organization's the row is written for.
      expect(settingsAsked.every((a) => a.tenantId === 'org_a')).toBe(true);
    });

    it('is refused on an edit that makes a rate one, or that edits the rate of a stored one', async () => {
      await expect(update('usd', { currency: 'CNY' })).rejects.toMatchObject(refusal);
      expect(stub.storeFor(RATE).get('usd')).toMatchObject({ currency: 'USD' });
      stub.storeFor(RATE).set('cny', { ...LEGACY });
      await expect(update('cny', { rate: 1.5 })).rejects.toMatchObject(refusal);
      stub.driver.updateMany = async () => { throw new Error('the driver was reached'); };
      await expect(objectql.update(RATE, { rate: 1.5 }, { where: { currency: 'CNY' }, multi: true, context: CALLER } as any)).rejects.toMatchObject(refusal);
      expect(stub.storeFor(RATE).get('cny')).toMatchObject({ rate: 1 });
    });

    it('stored before the rule can be given a foreign currency, written in its other fields, and deleted', async () => {
      stub.storeFor(RATE).set('cny', { ...LEGACY });
      await objectql.update(RATE, { created_by: null }, { where: { id: 'cny' }, context: { isSystem: true } } as any);
      expect(stub.storeFor(RATE).get('cny')).toMatchObject({ currency: 'CNY' });
      await update('cny', { currency: 'JPY', rate: 21 });
      expect(stub.storeFor(RATE).get('cny')).toMatchObject({ currency: 'JPY' });
      stub.storeFor(RATE).set('cny2', { ...LEGACY, id: 'cny2' });
      await objectql.delete(RATE, { where: { id: 'cny2' }, context: CALLER } as any);
      expect(stub.storeFor(RATE).has('cny2')).toBe(false);
    });

    const metaMap = new Map<string, any>(Object.entries({
      currency: { name: 'currency', type: 'text', valueDomain: 'iso_4217_currency' },
      rate: { name: 'rate', type: 'number' },
      effective_date: { name: 'effective_date', type: 'date' },
    }));
    for (const [label, over] of [
      ['batched', {}], ['per-row', { p: 'perRow' }], ['dry-run', { dryRun: true }],
    ] as const) {
      it(`fails its own line of an import, ${label}`, async () => {
        const p = 'p' in over ? perRow() : protocol();
        const summary = await importRows(p, [
          { currency: 'EUR', rate: '0.13', effective_date: '2026-02-01' },
          { currency: 'CNY', rate: '1', effective_date: '2026-02-01' },
          { currency: 'JPY', rate: '21', effective_date: '2026-02-01' },
        ], { objectName: RATE, metaMap, matchFields: ['currency'], dryRun: 'dryRun' in over });
        expect(summary.results.map((r: any) => r.ok), JSON.stringify(summary.results)).toEqual([true, false, true]);
        expect(JSON.stringify(summary.results[1])).toContain('home currency');
        expect(rates().map((r) => r.currency)).toEqual('dryRun' in over ? ['USD'] : ['USD', 'EUR', 'JPY']);
      });
    }

    it.each([
      ['a system write under isolated', 'isolated', { isSystem: true }],
      ['a caller active in another organization, under single', 'single', CALLER],
    ])('is judged by the organization the row names, for %s', async (_who, posture, context) => {
      objectql.setTenancyPostureProvider(() => posture);
      homeOf = { org_b: 'EUR' };
      await create({ currency: 'CNY', organization_id: 'org_b' }, context);
      await expect(create({ currency: 'EUR', organization_id: 'org_b' }, context)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
      expect(rates().map((r) => r.currency)).toEqual(['USD', 'CNY']);
    });

    it('a system create that names no organization is judged under the single posture only', async () => {
      const bare = { isSystem: true };
      objectql.setTenancyPostureProvider(() => 'isolated');
      // The engine asks for the organization; no organization's home currency is read for it.
      await expect(create({ currency: 'CNY' }, bare)).rejects.toThrow('must carry an organization');
      expect(settingsAsked.filter((a) => a.tenantId === undefined)).toEqual([]);
      objectql.setTenancyPostureProvider(() => 'single');
      await expect(create({ currency: 'CNY', effective_date: '2026-03-01' }, bare)).rejects.toMatchObject(refusal);
    });

    it.each([['isolated'], ['single']])('the preview answers a row that names no organization as the write does, under %s', async (posture) => {
      objectql.setTenancyPostureProvider(() => posture);
      const row = { currency: 'CNY', effective_date: '2026-03-01', rate: 1 };
      const preview = JSON.stringify(await objectql.validate(RATE, row, { context: { userId: 'u1' } } as any));
      expect(preview.includes('home currency')).toBe(posture === 'single');
      const write = await objectql.insert(RATE, row, { context: { userId: 'u1' } } as any).then(() => 'stored', (e: Error) => e.message);
      expect(write.includes('home currency')).toBe(posture === 'single');
    });

    it('with no home currency set, every currency is accepted', async () => {
      home = undefined;
      await create({ currency: 'CNY' });
      expect(rates().map((r) => r.currency)).toEqual(['USD', 'CNY']);
    });
  });

  it('a settings service without getMany is asked key by key, and converts alike', async () => {
    await bootKernel(true, false);
    // The context carries its zone, as a request's does, so the projection's own two reads are all that is asked.
    await protocol().createData({ object: OBJECT, data: { ref: 'k', currency_code: 'USD', invoice_date: '2026-03-15', amount: 10000 }, context: { userId: 'u1', tenantId: 'org_a', timezone: 'UTC' } });
    expect(storedByRef('k')).toMatchObject({ amount_home: 71994.24, amount_rate: 0.1389 });
    expect(settingsAsked).toEqual([
      { ns: 'localization', key: 'currency', tenantId: 'org_a' },
      { ns: 'localization', key: 'timezone', tenantId: 'org_a' },
    ]);
  });

  it('with no settings service composed, the home currency is unset — refused, never defaulted', async () => {
    await bootKernel(false);
    const err = await protocol().createData({ object: OBJECT, data: { ref: 'x', currency_code: 'CNY', amount: 1 }, context: { userId: 'u1' } })
      .then(() => null, (e: { code?: string }) => e);
    expect(err?.code).toBe('ERR_HOME_CURRENCY_UNSET');
  });
});
