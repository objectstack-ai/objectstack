// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46052, over a real HTTP server and a SQLite file: a line created without
 * its discount stores its amount.
 *
 * `amount` handles a blank discount itself (`coalesce(record.discount, 0)`).
 * Measured before the fix, on this setup:
 *
 * | request | `amount` stored |
 * |:--|:--|
 * | create `{ quantity: 3, price: 25.5 }` | `null` |
 * | create `{ quantity: 3, price: 25.5, discount: null }` | 76.5 |
 * | the first record, then update `{ name: 'x' }` | 76.5 |
 *
 * The header's roll-up added the first line as nothing. Now all three rows
 * hold 76.5 from the start, one record or a batch. The engine's half, face by
 * face, is `packages/objectql/src/stored-expression-blank-field-46052.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ObjectKernel, type IHttpServer } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQLPlugin } from '@objectstack/objectql';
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
  manifest: { id: 'com.pin.blankfield46052', name: 'Blank field', version: '1.0.0' },
  objects: [
    {
      name: 'norder',
      label: 'Order',
      sharingModel: 'public_read_write',
      fields: {
        name: { type: 'text', label: 'Name' },
        total: { type: 'summary', label: 'Total', summaryOperations: { object: 'nline', field: 'amount', function: 'sum' } },
      },
    },
    {
      name: 'nline',
      label: 'Line',
      sharingModel: 'public_read_write',
      fields: {
        name: { type: 'text', label: 'Name' },
        order: { type: 'master_detail', label: 'Order', reference: 'norder' },
        quantity: { type: 'number', label: 'Quantity' },
        price: { type: 'number', label: 'Price', scale: 2 },
        discount: { type: 'number', label: 'Discount' },
        amount: {
          type: 'number', label: 'Amount', scale: 2,
          expression: 'double(round(record.quantity * record.price * (100 - coalesce(record.discount, 0)))) / 100',
        },
      },
    },
  ],
} as never;

const dir = mkdtempSync(join(tmpdir(), 'os-46052-'));
const file = join(dir, 'data.db');
let kernel: ObjectKernel;
let base: string;
let token = '';
let prevNodeEnv: string | undefined;

beforeAll(async () => {
  prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development'; // the seeded admin, as `os dev` has it
  kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  await kernel.use(new DriverPlugin(new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true }) as never));
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new HonoServerPlugin({ port: 0 }));
  await kernel.use(new AppPlugin(APP));
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new AuthPlugin({ secret: 'blank-field-46052-secret-of-the-test' }));
  await kernel.use(new SecurityPlugin(appSecurityPluginOptions(APP)));
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.use(createRestApiPlugin({}));
  await kernel.bootstrap();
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

/** The columns as SQLite holds them, read past every door. */
function column(name: 'amount' | 'discount', ids: string[]): unknown[] {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return ids.map((id) => (db.prepare(`SELECT ${name} AS v FROM nline WHERE id = ?`).get(id) as { v: unknown }).v);
  } finally {
    db.close();
  }
}

const SHORT = { quantity: 3, price: 25.5 };

describe('a line created without its discount stores its amount (#46052)', () => {
  it('one record: the answer, the column, the next read, and an unrelated update agree', async () => {
    const left = (await call('POST', '/data/nline', SHORT)).record;
    const sent = (await call('POST', '/data/nline', { ...SHORT, discount: null })).record;
    expect([left.amount, sent.amount]).toEqual([76.5, 76.5]);
    expect(column('amount', [left.id, sent.id])).toEqual([76.5, 76.5]);
    expect(column('discount', [left.id, sent.id])).toEqual([null, null]);
    expect(Object.keys(left).sort()).toEqual(Object.keys(sent).sort());
    expect((await call('GET', `/data/nline/${left.id}`)).record.amount).toBe(76.5);
    await call('PATCH', `/data/nline/${left.id}`, { name: 'x' });
    expect(column('amount', [left.id])).toEqual([76.5]);
  });

  it('a batch, by each door that takes one, and the header adds every line', async () => {
    const order = (await call('POST', '/data/norder', { name: 'o' })).record.id;
    const records = [{ ...SHORT, order }, { ...SHORT, order, discount: 50 }];
    const many = await call('POST', '/data/nline/createMany', records);
    expect(many.records.map((r: any) => r.amount)).toEqual([76.5, 38.25]);
    await call('POST', '/data/nline/batch', { operation: 'create', records: records.map((data) => ({ data })) });
    await call('POST', '/batch', { operations: records.map((data) => ({ action: 'create', object: 'nline', data })) });

    const lines = (await call('GET', `/data/nline?order=${order}`)).records;
    expect(lines.map((r: any) => r.amount).sort()).toEqual([38.25, 38.25, 38.25, 76.5, 76.5, 76.5]);
    expect((await call('GET', `/data/norder/${order}`)).record.total).toBe(344.25);
  });
});
