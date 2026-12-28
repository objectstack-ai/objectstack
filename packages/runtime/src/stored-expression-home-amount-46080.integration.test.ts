// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46080, over a real HTTP server and a SQLite file: a stored `expression` that
 * reads a home amount or a base quantity stores the value over the row as it
 * is stored now, through every door that writes a record.
 *
 * `fee` is `amount_home * 2`, `freight` is `weight_kg * 3`. Measured before
 * the fix, on this setup: a new bill of 100 USD (200 CNY) stored `fee` null,
 * an edit of its title stored 400, and an edit of the amount to 300 left 400
 * where 1200 is right. The engine's half, face by face, is
 * `packages/objectql/src/computed-write-steps-46080.test.ts`.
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

const APP = {
  manifest: { id: 'com.pin.homeamount46080', name: 'Home amount', version: '1.0.0' },
  objects: [{
    name: 'hbill',
    label: 'Bill',
    sharingModel: 'public_read_write',
    fields: {
      name: { type: 'text', label: 'Name' },
      code: { type: 'text', label: 'Currency' },
      day: { type: 'date', label: 'Date' },
      unit: { type: 'text', label: 'Unit' },
      fee: { type: 'number', label: 'Fee', required: true, max: 2000, expression: 'coalesce(record.amount_home, 0) * 2' },
      freight: { type: 'number', label: 'Freight', expression: 'coalesce(record.weight_kg, 0) * 3' },
      amount: {
        type: 'currency', label: 'Amount',
        currencyConfig: { currencyMode: 'record', currencyField: 'code', homeAmount: { field: 'amount_home', rateDate: 'day', rateField: 'amount_rate' } },
      },
      amount_home: { type: 'currency', label: 'Home amount', readonly: true },
      amount_rate: { type: 'number', label: 'Rate', readonly: true },
      weight: { type: 'number', label: 'Weight', unitConfig: { unitMode: 'record', unitField: 'unit', baseQuantity: { field: 'weight_kg', factorUsedField: 'weight_factor' } } },
      weight_kg: { type: 'number', label: 'Weight in kg', scale: 3, readonly: true, unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
      weight_factor: { type: 'number', label: 'Factor', scale: 12, readonly: true },
    },
  }],
} as never;

const dir = mkdtempSync(join(tmpdir(), 'os-46080-'));
const file = join(dir, 'data.db');
const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
let kernel: ObjectKernel;
let engine: ObjectQL;
let base: string;
let token = '';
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
  await kernel.use(new AuthPlugin({ secret: 'home-amount-46080-secret-of-the-test' }));
  await kernel.use(new SecurityPlugin(appSecurityPluginOptions(APP)));
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.use(createRestApiPlugin({}));
  await kernel.bootstrap();
  engine = kernel.getService<ObjectQL>('objectql');
  engine.setHomeLocalizationResolver(async () => ({ currency: 'CNY' }));
  await engine.insert('sys_exchange_rate', { currency: 'USD', effective_date: '2026-01-01', rate: 0.5, source: 'manual' }, { context: { isSystem: true } } as never);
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

/** `[fee, freight]` of the bills named, as SQLite holds them, read past every door. */
function stored(...names: string[]): unknown[] {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return names.map((name) => {
      const row = db.prepare('SELECT fee, freight FROM hbill WHERE name = ?').get(name) as { fee: unknown; freight: unknown };
      return [row.fee, row.freight];
    });
  } finally {
    db.close();
  }
}

const bill = (name: string, amount: number, weight = amount * 10) => ({ name, code: 'USD', day: '2026-03-01', unit: 'GRM', amount, weight });
/** What {@link stored} answers for such a bill: a USD is two CNY, and a kilogram a thousand grams. */
const right = (amount: number, weight = amount * 10) => [amount * 2 * 2, (weight / 1000) * 3];

describe('a computed field that reads a home amount or a base quantity (#46080)', () => {
  it('a new bill, an edit of another field, an edit of the amount and the weight', async () => {
    const { record } = await call('POST', '/data/hbill', bill('a', 100));
    expect([record.fee, record.freight]).toEqual(right(100));
    expect(stored('a')).toEqual([right(100)]);
    await call('PATCH', `/data/hbill/${record.id}`, { day: '2026-03-02' });
    expect(stored('a')).toEqual([right(100)]);
    await call('PATCH', `/data/hbill/${record.id}`, { amount: 300, weight: 5000 });
    expect(stored('a')).toEqual([right(300, 5000)]);
    expect((await call('GET', `/data/hbill/${record.id}`)).record.fee).toBe(1200);
  });

  it('a batch, by each door that takes one', async () => {
    const { records } = await call('POST', '/data/hbill/createMany', [bill('m1', 1), bill('m2', 2)]);
    await call('POST', '/data/hbill/batch', { operation: 'create', records: [{ data: bill('b1', 3) }, { data: bill('b2', 4) }] });
    await call('POST', '/batch', { operations: [{ action: 'create', object: 'hbill', data: bill('x1', 5) }] });
    expect(stored('m1', 'm2', 'b1', 'b2', 'x1')).toEqual([1, 2, 3, 4, 5].map((n) => right(n)));
    await call('POST', '/data/hbill/batch', { operation: 'update', records: records.map((r: any) => ({ id: r.id, data: { amount: 7, weight: 70 } })) });
    expect(stored('m1', 'm2')).toEqual([right(7), right(7)]);
  });

  it('an import: the dry run passes what the import stores, and an update by import is right too', async () => {
    const send = (rows: unknown[], how: object) => call('POST', '/data/hbill/import', { format: 'json', rows, ...how });
    const rows = [bill('i1', 10), bill('i2', 20)];
    expect(await send(rows, { dryRun: true })).toMatchObject({ ok: 2, errors: 0 });
    expect(await send(rows, {})).toMatchObject({ ok: 2, created: 2, errors: 0 });
    expect(stored('i1', 'i2')).toEqual([right(10), right(20)]);
    const again = [{ name: 'i1', amount: 30 }, bill('i3', 40)];
    const upsert = { writeMode: 'upsert', matchFields: ['name'] };
    expect(await send(again, { ...upsert, dryRun: true })).toMatchObject({ ok: 2, errors: 0 });
    expect(await send(again, upsert)).toMatchObject({ ok: 2, updated: 1, created: 1, errors: 0 });
    expect(stored('i1', 'i3')).toEqual([right(30, 100), right(40)]);
  });

  it('an import that takes the field over its own limit is refused, as its dry run says', async () => {
    const send = (rows: unknown[], how: object) => call('POST', '/data/hbill/import', { format: 'json', rows, writeMode: 'upsert', matchFields: ['name'], ...how });
    await call('POST', '/data/hbill/createMany', [bill('l1', 100), bill('l2', 100)]);
    await driver.execute("UPDATE hbill SET amount = 600, amount_home = 1200, fee = 2400 WHERE name = 'l2'");
    // 600 USD is a fee of 2400. The second bill is over the limit already, and its row changes the date alone.
    const rows = [{ name: 'l1', amount: 600 }, { name: 'l2', day: '2026-03-05' }, bill('l3', 600)];
    for (const how of [{ dryRun: true }, {}]) {
      const answer = await send(rows, how);
      expect(answer).toMatchObject({ ok: 1, errors: 2 });
      expect(answer.results.map((r: any) => r.ok)).toEqual([false, true, false]);
    }
    expect(stored('l1', 'l2')).toEqual([right(100), right(600, 1000)]);
  });

  it('a bill brought back from the recycle bin holds what it held', async () => {
    const { record } = await call('POST', '/data/hbill', bill('r1', 50));
    await call('DELETE', `/data/hbill/${record.id}`);
    const { data } = await call('GET', '/data/hbill/recycle-bin');
    await call('POST', `/data/hbill/recycle-bin/${data.entries.find((e: any) => e.recordId === record.id).id}/restore`, {});
    expect(stored('r1')).toEqual([right(50)]);
  });

  it('rows stored before the fix are repaired by `os migrate stored-expressions --changed`', async () => {
    await call('POST', '/data/hbill/createMany', [bill('o1', 100), bill('o2', 300)]);
    // Past the engine, on the server's own connection.
    await driver.execute("UPDATE hbill SET fee = 1, freight = NULL WHERE name = 'o1'");
    await driver.execute("UPDATE hbill SET fee = 400, freight = 3 WHERE name = 'o2'");
    expect(stored('o1', 'o2')).toEqual([[1, null], [400, 3]]);
    const log = { info: () => {}, warn: () => {} };
    const repair = () => backfillStoredExpressions(engine as never, log, { objects: ['hbill'], changed: true, apply: true });
    expect(await repair()).toMatchObject({ writtenRows: 2, failures: [] });
    expect(stored('o1', 'o2')).toEqual([right(100), right(300)]);
    expect(await repair()).toMatchObject({ writtenRows: 0, nullRows: 0, staleRows: 0 });
  });
});
