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
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { createRestApiPlugin } from '@objectstack/rest';
// The protocol implementation loads this on its first request: paid here, not inside a clocked test.
import '@objectstack/metadata';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { DriverPlugin } from './driver-plugin.js';

const PACKAGE = 'objectstack-test';
const ORDER = {
  name: 'norder',
  label: 'Order',
  fields: {
    name: { type: 'text', label: 'Name' },
    total: { type: 'summary', label: 'Total', summaryOperations: { object: 'nline', field: 'amount', function: 'sum' } },
  },
};
const LINE = {
  name: 'nline',
  label: 'Line',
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
};

const dir = mkdtempSync(join(tmpdir(), 'os-46052-'));
const file = join(dir, 'data.db');
let kernel: ObjectKernel;
let base: string;

beforeAll(async () => {
  const engine = new ObjectQL();
  engine.registry.registerObject(ORDER as never, PACKAGE);
  engine.registry.registerObject(LINE as never, PACKAGE);
  kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  await kernel.use(new DriverPlugin(new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true }) as never));
  await kernel.use(new ObjectQLPlugin({ ql: engine }));
  await kernel.use(new HonoServerPlugin({ port: 0 }) as never);
  await kernel.use(createRestApiPlugin({ api: { requireAuth: false } } as never) as never);
  await kernel.bootstrap();
  await installDefaultOrganization(engine as never);
  base = `http://127.0.0.1:${kernel.getService<IHttpServer>('http.server').getPort!()}/api/v1`;
}, 60_000);

afterAll(async () => {
  await kernel?.shutdown();
  rmSync(dir, { recursive: true, force: true });
});

async function call(method: string, path: string, body?: unknown): Promise<any> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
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
