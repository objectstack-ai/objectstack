// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44245] How many requests a document saved with its lines costs on a REMOTE
// Turso database: one header and ten lines through `POST /batch`, over the real
// HTTP stack (sign-in, permissions, sharing) with the audit plugin on, in at
// most 20, and 35 for the first save after a boot: nothing in this app can tell
// the lines apart, so one insert stores them (#32500). A request is a round
// trip to the database, so the number is what the person who saves waits for.
//
// ## What is counted
//
// Calls of the `@libsql/client` the driver is handed: an `execute` is one
// request and a `batch` is one, however many statements it carries. Only the
// calls the save itself makes: the job queue and the delivery dispatchers read
// on their own timers, and an async context tells their reads from the save's.
//
// ## What is lifted, and why
//
// The remote transport has no transactions yet (#44542), so the route answers
// 501 there and nothing could be counted. The driver under test therefore says
// it has them and hands out a unit that opens and closes nothing. So no request
// that opens or closes a unit is in the number, and nothing here says that a
// failed save is undone. Everything else is the shipped driver.

import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Plugin, PluginContext } from '@objectstack/core';
import { TursoDriver } from '@objectstack/driver-turso';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const ORDER = 'srt_order';
const LINE = 'srt_line';

const app = defineStack({
  manifest: {
    id: 'com.dogfood.save-requests', namespace: 'srt', version: '0.0.0', type: 'app',
    name: 'Save Requests Fixture', description: 'An order with lines, two totals on the order.',
  },
  objects: [
    ObjectSchema.create({
      name: ORDER, label: 'Order',
      fields: {
        name: Field.text({ label: 'Name' }),
        total: Field.summary({ label: 'Total', summaryOperations: { object: LINE, function: 'sum', field: 'amount' } }),
        line_count: Field.summary({ label: 'Lines', summaryOperations: { object: LINE, function: 'count' } }),
      },
    }),
    ObjectSchema.create({
      name: LINE, label: 'Line',
      fields: {
        order: Field.masterDetail(ORDER, { label: 'Order', deleteBehavior: 'cascade' }),
        amount: Field.number({ label: 'Amount' }),
      },
    }),
  ],
} as any);

type Statement = string | { sql: string; args?: unknown[] };
const sqlOf = (statement: Statement): string => (typeof statement === 'string' ? statement : statement.sql);

/** The requests of the save in progress, each the statements it carried. */
const saving = new AsyncLocalStorage<string[][]>();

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
      saving.getStore()?.push([sqlOf(statement)]);
      return run(statement);
    },
    async batch(statements: Statement[]) {
      saving.getStore()?.push(statements.map(sqlOf));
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

/** The shipped driver on its remote face, with the unit lifted (see the header). */
function remoteDriverWithUnits(file: string): TursoDriver {
  const driver = new TursoDriver({ url: 'libsql://save-requests.example.turso.io', client: countingClient(file) as never });
  const supports = { ...driver.supports, transactions: true, transactionsUnsupported: false };
  Object.defineProperties(driver, {
    supports: { value: supports },
    assertRemoteTransactionUnsupported: { value: () => {} },
    beginTransaction: { value: async () => ({}) },
    commit: { value: async () => {} },
    rollback: { value: async () => {} },
  });
  return driver;
}

/** `INSERT srt_line`, `SELECT sys_member`, … : what a request does, by its first statement. */
const kindOf = ([first = '']: string[]): string => {
  const verb = first.trim().split(/\s/)[0]!.toUpperCase();
  // The activity table is rotated: its physical name may carry a date.
  const table = /(?:FROM|INTO|UPDATE)\s+"?([a-z_]+)/i.exec(first)?.[1] ?? '';
  return `${verb} ${table}`;
};

describe('[#44245] the requests of one POST /batch on a remote database', () => {
  let stack: VerifyStack;
  let token = '';
  let dir = '';
  let driver: TursoDriver;

  const save = async (name: string) => {
    const requests: string[][] = [];
    const res = await saving.run(requests, () => stack.apiAs(token, 'POST', '/batch', {
      operations: [
        { object: ORDER, action: 'create', data: { name } },
        ...Array.from({ length: 10 }, (_, i) => ({ object: LINE, action: 'create', data: { order: { $ref: 0 }, amount: i + 1 } })),
      ],
    }));
    const answer: any = await res.json();
    expect(res.status, JSON.stringify(answer)).toBe(200);
    const kinds: Record<string, number> = {};
    for (const request of requests) kinds[kindOf(request)] = (kinds[kindOf(request)] ?? 0) + 1;
    return { ids: answer.results.map((row: any) => String(row.id)) as string[], count: requests.length, kinds };
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-save-requests-'));
    driver = remoteDriverWithUnits(join(dir, 'remote.db'));
    const remoteDefault: Plugin = {
      name: 'dogfood.remote-default',
      version: '1.0.0',
      dependencies: ['com.objectstack.engine.objectql'],
      async init(ctx: PluginContext) {
        ctx.getService<{ registerDriver(d: unknown, isDefault: boolean): void }>('data').registerDriver(driver, true);
      },
      async start() {},
    };
    stack = await bootStack(app, { extraPlugins: [remoteDefault, new AuditPlugin()] });
    token = await stack.signIn();
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('one header and ten lines, audit on: at most 35 for the first save after a boot, and 20 for a later one', async () => {
    const ql = await stack.kernel.getServiceAsync<any>('objectql');
    for (const object of [ORDER, LINE, 'sys_audit_log', 'sys_activity', 'sys_member']) {
      expect(ql.getDriverForObject(object), object).toBe(driver);
    }
    expect(driver.transportMode).toBe('remote');

    const first = await save('first');
    const later = await save('later');
    expect(first.count, JSON.stringify(first.kinds, null, 2)).toBeLessThanOrEqual(35);
    expect(later.count, JSON.stringify(later.kinds, null, 2)).toBeLessThanOrEqual(20);

    // The lines are one request, and the audit rows one per table.
    for (const { kinds } of [first, later]) {
      expect(kinds).toMatchObject({ [`INSERT ${LINE}`]: 1, 'INSERT sys_audit_log': 1, 'INSERT sys_activity': 1 });
    }
  });

  // [#44313] The insert sample data, an import and `createMany` make: many rows, no unit of work.
  it('forty rows in one insert outside any unit: one request for the rows, one per audit table', async () => {
    const ql = await stack.kernel.getServiceAsync<any>('objectql');
    const rows = Array.from({ length: 40 }, (_, i) => ({ id: `srt_many_${i}`, name: `Order ${i}` }));
    const requests: string[][] = [];
    await saving.run(requests, () => ql.insert(ORDER, rows, { context: { isSystem: true } }));
    const inserts = requests.map(kindOf).filter((kind) => kind.startsWith('INSERT'));
    expect(inserts.sort()).toEqual([`INSERT ${ORDER}`, 'INSERT sys_activity', 'INSERT sys_audit_log']);
    for (const table of ['sys_audit_log', 'sys_activity']) {
      expect(await stack.rows(table, { record_id: { $in: rows.map((row) => row.id) } }), table).toHaveLength(40);
    }
  });

  it('and what those requests stored: the lines, the totals, and a ledger row for every record', async () => {
    const { ids } = await save('stored');
    const [order, ...lines] = ids;
    expect(await stack.rows(ORDER, { id: order })).toMatchObject([{ name: 'stored', total: 55, line_count: 10 }]);
    const stored = await stack.rows(LINE, { order });
    expect(stored.map((line: any) => line.amount).sort((a: number, b: number) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(stored.map((line: any) => line.id).sort()).toEqual([...lines].sort());
    for (const table of ['sys_audit_log', 'sys_activity']) {
      const recorded = await stack.rows(table, { record_id: { $in: ids } });
      expect([...new Set(recorded.map((row: any) => row.record_id))].sort(), table).toEqual([...ids].sort());
    }
  });
});
