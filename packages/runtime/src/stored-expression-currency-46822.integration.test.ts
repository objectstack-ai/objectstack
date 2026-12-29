// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46822, over a real HTTP server and a SQLite file: a stored computed
 * `currency` value is rounded to its currency's decimal places before it is
 * stored, so the total of a document is the sum of the amounts printed on it.
 *
 * Measured before the fix, on this setup: a line of 1.05 x 1.05 stored 1.1025,
 * three of them made a total of 3.3075 under printed lines of 1.10, and a save
 * that sent the 1.1 the line grid shows was told its amount did not stand.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ObjectKernel, type IHttpServer } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQLPlugin, backfillStoredExpressions, type ObjectQL } from '@objectstack/objectql';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { AuthPlugin } from '@objectstack/plugin-auth';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { createRestApiPlugin } from '@objectstack/rest';
// Paid at collection, not inside a test's clock: the source under test loads it dynamically.
import '@objectstack/metadata';
import { AppPlugin } from './app-plugin.js';
import { DriverPlugin } from './driver-plugin.js';

const following = { currencyMode: 'record', currencyField: 'invoice.currency_code' };
const APP = {
  manifest: { id: 'com.pin.storedcurrency46822', name: 'Stored currency', version: '1.0.0' },
  objects: [
    {
      name: 'cinvoice', label: 'Invoice', sharingModel: 'public_read_write',
      fields: {
        name: { type: 'text', label: 'Name' },
        currency_code: { type: 'text', label: 'Currency', valueDomain: 'iso_4217_currency' },
        total: { type: 'summary', label: 'Total', summaryOperations: { object: 'cline', field: 'amount', function: 'sum', relationshipField: 'invoice' }, currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
      },
    },
    {
      name: 'cline', label: 'Line', sharingModel: 'controlled_by_parent',
      fields: {
        name: { type: 'text', label: 'Name' },
        invoice: { type: 'master_detail', label: 'Invoice', reference: 'cinvoice', required: true },
        qty: { type: 'number', label: 'Quantity' },
        price: { type: 'number', label: 'Price' },
        amount: { type: 'currency', label: 'Amount', expression: 'record.qty * record.price', currencyConfig: following },
      },
    },
    {
      // One amount of each kind of currency, and a header of its own by another door.
      name: 'cmodes', label: 'Modes', sharingModel: 'public_read_write',
      fields: {
        name: { type: 'text', label: 'Name' },
        raw: { type: 'number', label: 'Raw' },
        code: { type: 'text', label: 'Code', valueDomain: 'iso_4217_currency' },
        // Declared before the amount it reads.
        twice: { type: 'number', label: 'Twice', expression: 'record.own * 2' },
        own: { type: 'currency', label: 'Own code', expression: 'record.raw * 1.0', currencyConfig: { currencyMode: 'record', currencyField: 'code' } },
        org: { type: 'currency', label: 'Organization', expression: 'record.raw * 1.0' },
        yen: { type: 'currency', label: 'Yen', expression: 'record.raw * 1.0', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'JPY' } },
        btc: { type: 'currency', label: 'Bitcoin', expression: 'record.raw * 1.0', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'BTC' } },
      },
    },
    {
      // A header amount computed from a roll-up, which a rule of its lines reads.
      name: 'tinvoice', label: 'Taxed invoice', sharingModel: 'public_read_write',
      fields: {
        name: { type: 'text', label: 'Name' },
        net: { type: 'summary', label: 'Net', summaryOperations: { object: 'tline', field: 'amount', function: 'sum', relationshipField: 'invoice' } },
        tax: { type: 'currency', label: 'Tax', expression: 'record.net * 0.0825', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } },
      },
    },
    {
      name: 'tline', label: 'Taxed line', sharingModel: 'controlled_by_parent',
      fields: {
        name: { type: 'text', label: 'Name' },
        invoice: { type: 'master_detail', label: 'Invoice', reference: 'tinvoice', required: true },
        amount: { type: 'number', label: 'Amount' },
        capped: { type: 'boolean', label: 'Capped' },
      },
      validations: [{ name: 'tax_cap', type: 'script', severity: 'error', message: 'tax over the cap', condition: 'record.capped == true && record.invoice.tax > 0.08' }],
    },
    {
      // A code that is itself computed, declared after the amount it decides.
      name: 'cderived', label: 'Derived code', sharingModel: 'public_read_write',
      fields: {
        region: { type: 'text', label: 'Region' },
        amount: { type: 'currency', label: 'Amount', expression: '1.0 * 1.2345', currencyConfig: { currencyMode: 'record', currencyField: 'code' } },
        code: { type: 'text', label: 'Code', valueDomain: 'iso_4217_currency', expression: "record.region == 'jp' ? 'JPY' : 'KWD'" },
      },
    },
  ],
} as never;

const dir = mkdtempSync(join(tmpdir(), 'os-46822-'));
const file = join(dir, 'data.db');
const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
let kernel: ObjectKernel;
let engine: ObjectQL;
let base: string;
let token = '';
let home: string | undefined = 'CNY';
let prevNodeEnv: string | undefined;

beforeAll(async () => {
  prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development'; // the seeded admin, as `os dev` has it
  kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  await kernel.use(new DriverPlugin(driver as never));
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new HonoServerPlugin({ port: 0 }));
  await kernel.use(new AppPlugin(APP));
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new AuthPlugin({ secret: 'stored-currency-46822-secret-of-the-test' }));
  await kernel.use(new SecurityPlugin(appSecurityPluginOptions(APP)));
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.use(createRestApiPlugin({}));
  await kernel.bootstrap();
  engine = kernel.getService<ObjectQL>('objectql');
  engine.setHomeLocalizationResolver(async () => ({ currency: home }));
  base = `http://127.0.0.1:${kernel.getService<IHttpServer>('http.server').getPort!()}/api/v1`;
  token = (await call('POST', '/auth/sign-in/email', { email: 'admin@objectos.ai', password: 'admin123' })).token;
}, 180_000);

afterAll(async () => {
  await kernel?.shutdown();
  if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = prevNodeEnv;
  rmSync(dir, { recursive: true, force: true });
}, 60_000);

async function call(method: string, path: string, body?: unknown): Promise<any> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const answer = await res.json();
  expect(res.status, JSON.stringify(answer)).toBeLessThan(300);
  return answer;
}

/** `sql`'s rows as SQLite holds them, read past every door. */
function inFile(sql: string, ...values: string[]): Array<Record<string, unknown>> {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare(sql).all(...values).map((row) => ({ ...row }));
  } finally {
    db.close();
  }
}
const amounts = (invoice: string) => inFile('SELECT amount FROM cline WHERE invoice = ? ORDER BY name', invoice).map((r) => r.amount as number);
const totalOf = (invoice: string) => inFile('SELECT total FROM cinvoice WHERE id = ?', invoice)[0]!.total as number;
const invoiceIn = async (code: string): Promise<string> => (await call('POST', '/data/cinvoice', { name: code, currency_code: code })).record.id;
const line = (invoice: string, n: number, over: object = {}) => ({ name: `l${n}`, invoice, qty: 1.05, price: 1.05, ...over });
const modes = async (body: object) => {
  const { record } = await call('POST', '/data/cmodes', body);
  return [record.own, record.org, record.yen, record.btc];
};

describe('a stored computed amount keeps the decimals of its currency (#46822)', () => {
  it('1.05 x 1.05 on several lines: the total is the sum of the stored lines, and the save reports nothing dropped', async () => {
    const invoice = await invoiceIn('USD');
    const made = await call('POST', '/data/cline/createMany', [1, 2, 3].map((n) => line(invoice, n, { amount: 1.1 })));
    expect(made.records.map((r: any) => r.amount)).toEqual([1.1, 1.1, 1.1]);
    const batched = await call('POST', '/batch', { operations: [{ action: 'create', object: 'cline', data: line(invoice, 4, { amount: 1.1 }) }] });
    const edited = await call('PATCH', `/data/cline/${made.records[0].id}`, { name: 'l1', amount: 1.1 });
    expect(JSON.stringify([made, batched, edited])).not.toContain('droppedFields');
    expect(amounts(invoice)).toEqual([1.1, 1.1, 1.1, 1.1]);
    expect(totalOf(invoice)).toBeCloseTo(4.4, 10);
    // The control: a value that is not the amount is still reported.
    const wrong = await call('PATCH', `/data/cline/${made.records[0].id}`, { amount: 1.1025 });
    expect(wrong.droppedFields).toEqual([{ object: 'cline', fields: ['amount'], reason: 'stored_expression' }]);
    expect(amounts(invoice)).toEqual([1.1, 1.1, 1.1, 1.1]);
  });

  it('a line takes the decimals of the code on its header, also when it moves to another header', async () => {
    const [yen, dinar] = [await invoiceIn('JPY'), await invoiceIn('KWD')];
    const { record } = await call('POST', '/data/cline', line(yen, 1, { qty: 1, price: 2.3456 }));
    expect([amounts(yen), totalOf(yen)]).toEqual([[2], 2]);
    await call('PATCH', `/data/cline/${record.id}`, { invoice: dinar });
    expect([amounts(dinar), totalOf(dinar)]).toEqual([[2.346], 2.346]);
  });

  it('halves go away from zero, on the decimal the number spells', async () => {
    // `(1.005).toFixed(2)` is '1.00'.
    expect(await modes({ code: 'USD', raw: 1.005 })).toEqual([1.01, 1.01, 1, 1.005]);
    expect(await modes({ code: 'USD', raw: -2.5 })).toEqual([-2.5, -2.5, -3, -2.5]);
  });

  it('the currency is the code on the record, the one of the organization, or the fixed one', async () => {
    expect(await modes({ code: 'KWD', raw: 1.23456 })).toEqual([1.235, 1.23, 1, 1.23456]);
    home = 'JPY';
    expect(await modes({ code: 'KWD', raw: 1.23456 })).toEqual([1.235, 1, 1, 1.23456]);
    // With no currency known, or a code outside the table (BTC), nothing is rounded.
    home = undefined;
    expect(await modes({ code: 'KWD', raw: 1.23456 })).toEqual([1.235, 1.23456, 1, 1.23456]);
    home = 'CNY';
  });

  it('an edit of the code alone rounds again, and a field that reads the amount reads the rounded one', async () => {
    const { record } = await call('POST', '/data/cmodes', { code: 'KWD', raw: 1.23456 });
    expect([record.own, record.twice]).toEqual([1.235, 2.47]);
    const { record: after } = await call('PATCH', `/data/cmodes/${record.id}`, { code: 'JPY' });
    expect([after.own, after.twice]).toEqual([1, 2]);
  });

  it('an update by condition stores the rounded amount', async () => {
    await call('POST', '/data/cmodes/createMany', [1, 2].map(() => ({ name: 'many', code: 'USD', raw: 1 })));
    await engine.update('cmodes', { raw: 1.1025 }, { where: { name: 'many' }, multi: true, context: { isSystem: true } } as never);
    expect(inFile('SELECT own, org, yen, btc FROM cmodes WHERE name = ?', 'many')).toEqual([1, 2].map(() => ({ own: 1.1, org: 1.1, yen: 1, btc: 1.1025 })));
  });

  it('an update by condition that changes the code alone stores one amount for every row, or is refused', async () => {
    const byName = (name: string) => ({ where: { name }, multi: true, context: { isSystem: true } }) as never;
    await call('POST', '/data/cmodes/createMany', [1.5, 1.5].map((raw) => ({ name: 'same', code: 'USD', raw })));
    await engine.update('cmodes', { code: 'JPY' }, byName('same'));
    expect(inFile('SELECT code, own FROM cmodes WHERE name = ?', 'same')).toEqual([1, 2].map(() => ({ code: 'JPY', own: 2 })));
    // Rows of different amounts go through while no stored amount changes: another code with the same decimals…
    await call('POST', '/data/cmodes/createMany', [1.5, 2.25].map((raw) => ({ name: 'euro', code: 'USD', raw })));
    await engine.update('cmodes', { code: 'EUR' }, byName('euro'));
    expect(inFile('SELECT code, own FROM cmodes WHERE name = ? ORDER BY raw', 'euro')).toEqual([{ code: 'EUR', own: 1.5 }, { code: 'EUR', own: 2.25 }]);
    // …and lines moved to another invoice of the same currency.
    const [from, to] = [await invoiceIn('USD'), await invoiceIn('USD')];
    await call('POST', '/data/cline/createMany', [line(from, 1), line(from, 2, { qty: 2.05 })]);
    await engine.update('cline', { invoice: to }, { where: { invoice: from }, multi: true, context: { isSystem: true } } as never);
    expect([amounts(from), amounts(to)]).toEqual([[], [1.1, 2.15]]);
    // Two amounts cannot be one statement: refused as for any other input, and nothing is written.
    const { records } = await call('POST', '/data/cmodes/createMany', [1.5, 2.5].map((raw) => ({ name: 'differ', code: 'USD', raw })));
    await expect(engine.update('cmodes', { code: 'JPY' }, byName('differ'))).rejects.toMatchObject({
      code: 'VALIDATION_FAILED', fields: expect.arrayContaining([expect.objectContaining({ field: 'own', code: 'invalid_value', message: expect.stringContaining('by id') })]),
    });
    expect(inFile('SELECT code, own FROM cmodes WHERE name = ? ORDER BY raw', 'differ')).toEqual([{ code: 'USD', own: 1.5 }, { code: 'USD', own: 2.5 }]);
    // The remedy the refusal names.
    for (const { id } of records) await call('PATCH', `/data/cmodes/${id}`, { code: 'JPY' });
    expect(inFile('SELECT own FROM cmodes WHERE name = ? ORDER BY raw', 'differ')).toEqual([{ own: 2 }, { own: 3 }]);
  });

  it('a rule that reads a header amount judges a batch as it judges the lines one by one', async () => {
    const lineOf = (invoice: string, capped: boolean) => ({ name: 'x', invoice, amount: 1, capped });
    const taxed = async () => (await call('POST', '/data/tinvoice', { name: 't' })).record.id as string;
    // One line of 1.00: the header stores a tax of 0.08, not 0.0825, so the next line is admitted.
    const single = await taxed();
    await call('POST', '/data/tline', lineOf(single, false));
    await call('POST', '/data/tline', lineOf(single, true));
    const batch = await taxed();
    const made = await call('POST', '/data/tline/createMany', [lineOf(batch, false), lineOf(batch, true)]);
    expect(made.records).toHaveLength(2);
    for (const id of [single, batch]) expect(inFile('SELECT tax FROM tinvoice WHERE id = ?', id)).toEqual([{ tax: 0.17 }]);
    // The control: the rule does refuse a line once the stored tax is over the cap.
    await expect(call('POST', '/data/tline', lineOf(batch, true))).rejects.toThrow(/tax over the cap/);
  });

  it('a code that is itself computed is computed before the amount it decides', async () => {
    const { record } = await call('POST', '/data/cderived', { region: 'jp' });
    expect([record.code, record.amount]).toEqual(['JPY', 1]);
    const { record: moved } = await call('PATCH', `/data/cderived/${record.id}`, { region: 'kw' });
    expect([moved.code, moved.amount]).toEqual(['KWD', 1.235]);
  });

  it('a row stored before keeps its long amount until it is saved again, or the repair is run', async () => {
    const invoice = await invoiceIn('USD');
    const { records } = await call('POST', '/data/cline/createMany', [1, 2].map((n) => line(invoice, n)));
    await driver.execute(`UPDATE cline SET amount = 1.1025 WHERE invoice = '${invoice}'`);
    expect((await call('GET', `/data/cline/${records[0].id}`)).record.amount).toBe(1.1025);
    await call('PATCH', `/data/cline/${records[0].id}`, { qty: 1.05 });
    expect(amounts(invoice)).toEqual([1.1, 1.1025]);
    const repair = (options: object) => backfillStoredExpressions(engine as never, { info() {}, warn() {}, error() {} } as never, { objects: ['cline'], field: 'amount', ...options } as never);
    await repair({ apply: true });
    expect(amounts(invoice)).toEqual([1.1, 1.1025]);
    await repair({ apply: true, changed: true });
    expect(amounts(invoice)).toEqual([1.1, 1.1]);
    expect(totalOf(invoice)).toBeCloseTo(2.2, 10);
  });
});
