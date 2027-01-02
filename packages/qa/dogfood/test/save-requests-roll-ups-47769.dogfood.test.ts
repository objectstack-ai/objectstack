// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#47769] A save of a line on a REMOTE Turso database stores the totals above it
// too. What each of those writes asks alike is asked once for the whole save: the
// sharing rules of the parents in one read, and the home currency an amount is
// rounded to in none once it is recorded. Counted as `save-requests-remote-turso`
// counts, over the same HTTP stack: a call of the `@libsql/client` is one request.

import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Plugin, PluginContext } from '@objectstack/core';
import { TursoDriver } from '@objectstack/driver-turso';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const PROJECT = 'sru_project';
const ORDER = 'sru_order';
const LINE = 'sru_line';
const amount = (label: string, source: string) => Field.currency({ label, expression: { dialect: 'cel', source } } as any);
const total = (object: string, field: string) => Field.summary({ label: 'Total', summaryOperations: { object, function: 'sum', field } });

const app = defineStack({
  manifest: {
    id: 'com.dogfood.save-requests-roll-ups', namespace: 'sru', version: '0.0.0', type: 'app',
    name: 'Save Requests Roll-ups', description: 'Lines, their orders and the projects above them, each with a stored total.',
  },
  objects: [
    ObjectSchema.create({ name: PROJECT, label: 'Project', fields: { name: Field.text({ label: 'Name' }), total: total(ORDER, 'gross') } }),
    ObjectSchema.create({
      name: ORDER, label: 'Order',
      fields: {
        name: Field.text({ label: 'Name' }),
        project: Field.masterDetail(PROJECT, { label: 'Project', deleteBehavior: 'cascade' }),
        total: total(LINE, 'amount'),
        gross: amount('Gross', 'record.total * 1.13'),
      },
    }),
    ObjectSchema.create({
      name: LINE, label: 'Line',
      fields: {
        order: Field.masterDetail(ORDER, { label: 'Order', deleteBehavior: 'cascade' }),
        qty: Field.number({ label: 'Quantity' }),
        price: Field.number({ label: 'Price', scale: 2 }),
        amount: amount('Amount', 'record.qty * record.price'),
      },
    }),
  ],
} as any);

type Statement = string | { sql: string; args?: unknown[] };
const sqlOf = (statement: Statement): string => (typeof statement === 'string' ? statement : statement.sql);

/** The first statement of each request of the save in progress. */
const saving = new AsyncLocalStorage<string[]>();

/** A SQLite file behind the `@libsql/client` members the remote transport calls. */
function countingClient(file: string) {
  const db = new DatabaseSync(file);
  const run = (statement: Statement) => {
    const args = typeof statement === 'string' ? [] : statement.args ?? [];
    const bound = args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? Number(a) : a)) as SQLInputValue[];
    const prepared = db.prepare(sqlOf(statement));
    const columns = prepared.columns().map((c) => String(c.name));
    if (columns.length > 0) return { rows: prepared.all(...bound), columns, rowsAffected: 0 };
    return { rows: [], columns, rowsAffected: Number(prepared.run(...bound).changes) };
  };
  return {
    async execute(statement: Statement) {
      saving.getStore()?.push(sqlOf(statement));
      return run(statement);
    },
    async batch(statements: Statement[]) {
      saving.getStore()?.push(sqlOf(statements[0]!));
      db.exec('BEGIN');
      try {
        const results = statements.map(run);
        db.exec('COMMIT');
        return results;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    close() { if (db.isOpen) db.close(); },
  };
}

describe('[#47769] what a save of lines asks on a remote database while it stores the totals above them', () => {
  let stack: VerifyStack;
  let token = '';
  let dir = '';
  const orders: string[] = [];

  const send = async (method: string, path: string, body: unknown) => {
    const requests: string[] = [];
    const res = await saving.run(requests, () => stack.apiAs(token, method, path, body));
    const answer: any = await res.json();
    expect(res.status, JSON.stringify(answer)).toBeLessThan(300);
    const reads = (table: RegExp) => requests.filter((sql) => /^\s*select/i.test(sql) && table.test(sql)).length;
    return {
      id: String(answer.id ?? answer.record?.id),
      asked: { rules: reads(/from "?sys_sharing_rule\b/i), settings: reads(/from "?sys_(platform_)?setting\b/i) },
    };
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-save-requests-roll-ups-'));
    const driver = new TursoDriver({ url: 'libsql://save-requests.example.turso.io', client: countingClient(join(dir, 'remote.db')) as never });
    const remoteDefault: Plugin = {
      name: 'dogfood.remote-default',
      version: '1.0.0',
      dependencies: ['com.objectstack.engine.objectql'],
      async init(ctx: PluginContext) {
        ctx.getService<{ registerDriver(d: unknown, isDefault: boolean): void }>('data').registerDriver(driver, true);
      },
      async start() {},
    };
    stack = await bootStack(app, { extraPlugins: [remoteDefault] });
    token = await stack.signIn();
    const project = (await send('POST', `/data/${PROJECT}`, { name: 'P' })).id;
    for (let i = 0; i < 8; i++) orders.push((await send('POST', `/data/${ORDER}`, { name: `O${i}`, project })).id);
    // The first exchange rate records the home currency.
    const organization = (await stack.rows('sys_organization'))[0]?.id as string | undefined;
    const settings = await stack.kernel.getServiceAsync<any>('settings');
    await settings.set('localization', 'currency', 'USD', organization ? { tenantId: organization } : {});
    const ql = await stack.kernel.getServiceAsync<any>('objectql');
    await ql.insert('sys_exchange_rate', {
      currency: 'EUR', rate: 1.1, effective_date: '2026-01-01', ...(organization ? { organization_id: organization } : {}),
    }, { context: { isSystem: true } });
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('the sharing rules are asked for once for the lines and once for all totals, the recorded currency never', async () => {
    const line = { order: orders[0], qty: 3, price: 1.05 };
    await send('POST', `/data/${LINE}`, line);
    const once = { rules: 2, settings: 0 };
    const made = await send('POST', `/data/${LINE}`, line);
    expect(made.asked).toEqual(once);
    expect((await send('PATCH', `/data/${LINE}/${made.id}`, { qty: 5 })).asked).toEqual(once);
    const rows = Array.from({ length: 40 }, (_, i) => ({ order: orders[i % orders.length], qty: 1, price: 1.05 }));
    expect((await send('POST', `/data/${LINE}/import`, { format: 'json', rows })).asked).toEqual(once);

    // And every amount and total is stored, rounded to the cent.
    const [first, ...others] = await Promise.all(orders.map(async (id) => (await stack.rows(ORDER, { id }))[0] as any));
    expect([first.total, first.gross]).toEqual([13.65, 15.42]);
    for (const order of others) expect([order.total, order.gross]).toEqual([5.25, 5.93]);
    expect((await stack.rows(PROJECT))[0]).toMatchObject({ total: 56.93 });
  }, 60_000);
});
