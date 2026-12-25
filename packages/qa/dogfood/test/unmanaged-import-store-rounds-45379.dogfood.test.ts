// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#45379] What an editable copy asks of a REMOTE database: the requests of one
// `importUnmanagedPackage`, which saves every item of a package through the save
// door, one after another.
//
// ## Why
//
// On a hosted environment a request is a round trip that the person who installs
// waits for. Three parts of the import asked the database once per item for what
// one question answers: the audit rows of the saves, the stored bodies of the
// objects, and the tables of the objects, which each object's own save had
// brought to its definition already.
//
// ## What is counted
//
// Calls of the `@libsql/client` the driver is handed: an `execute` is one request
// and a `batch` is one, however many statements it carries. Only the calls the
// import makes, told from the timers' by an async context.
//
// The counts are the numbers read here, with no margin. The inserts of the audit
// rows are the exception: what is held is written every second, so their number
// follows the clock, and they are bounded by the time the import took.
//
// ## What else is pinned
//
// - What the import leaves: one audit row for every write, in the order of the
//   writes, also when an item in the middle is refused and the copy rolled back.
// - An object whose own save could not register it, or could not make its table,
//   gets both at the end of the import, as it did when every table was asked for
//   twice.

import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Plugin, PluginContext } from '@objectstack/core';
import { TursoDriver } from '@objectstack/driver-turso';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { defineStack } from '@objectstack/spec';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const SYS = { context: { isSystem: true } } as const;

/**
 * All but the inserts of the audit rows. Before #45379 this import sent 441 requests, 72 of them such inserts.
 * Raise it only for a request an import cannot do without, and lower it when a change takes requests away.
 */
const MOST_OTHER_REQUESTS = 328;

type Statement = string | { sql: string; args?: unknown[] };
const sqlOf = (statement: Statement): string => (typeof statement === 'string' ? statement : statement.sql);

/** One request of the import in progress: the statements it carried, and their arguments. */
interface Sent { sql: string[]; args: unknown[] }
const importing = new AsyncLocalStorage<Sent[]>();

/** A SQLite file behind the `@libsql/client` members the remote transport calls. */
function countingClient(db: DatabaseSync) {
  const note = (statements: Statement[]) => importing.getStore()?.push({
    sql: statements.map(sqlOf), args: statements.flatMap((s) => (typeof s === 'string' ? [] : s.args ?? [])),
  });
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
      note([statement]);
      return run(statement);
    },
    async batch(statements: Statement[]) {
      note(statements);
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

/** `INSERT sys_audit_log`, `SELECT sys_metadata`, … : what a request does, by its first statement. */
const kindOf = ({ sql: [first = ''] }: Sent): string => {
  const table = /(?:FROM|INTO|UPDATE|TABLE|ON)\s+(?:IF NOT EXISTS\s+)?"?([a-z_]+)/i.exec(first)?.[1] ?? '';
  return `${first.trim().split(/\s/)[0]!.toUpperCase()} ${table}`;
};

const text = (label: string) => ({ type: 'text', label });
const plain = (ns: string, name: string) => ({
  name: `${ns}_${name}`, label: name, sharingModel: 'private', fields: { title: text('Title'), note: text('Note') },
});
/** A roll-up declared BEFORE the lines it totals; their amount follows the invoice's own currency. */
const invoice = (ns: string) => ({
  name: `${ns}_invoice`, label: 'Invoice', sharingModel: 'private',
  fields: {
    title: text('Title'),
    currency_code: { type: 'text', label: 'Currency', valueDomain: 'iso_4217_currency' },
    total: { type: 'summary', label: 'Total', summaryOperations: { object: `${ns}_line`, field: 'amount', function: 'sum' } },
  },
});
const line = (ns: string) => ({
  name: `${ns}_line`, label: 'Line', sharingModel: 'private',
  fields: {
    title: text('Title'),
    invoice: { type: 'master_detail', reference: `${ns}_invoice`, label: 'Invoice' },
    amount: { type: 'currency', label: 'Amount', currencyConfig: { currencyMode: 'record', currencyField: 'invoice.currency_code' } },
  },
});
const dataset = (name: string, object: string) => ({
  name, label: name, object, measures: [{ name: 'rows', label: 'Rows', aggregate: 'count' }], dimensions: [],
});
/** Six objects and a dataset of each: twelve items. */
const packageBody = (ns: string) => {
  const objects = [invoice(ns), line(ns), ...['a', 'b', 'c', 'd'].map((name) => plain(ns, name))];
  return {
    id: `com.example.${ns}`, name: 'Rounds', version: '1.0.0', type: 'app', namespace: ns, objects,
    datasets: objects.map(({ name }) => dataset(`${name}_count`, name)),
  };
};

describe('[#45379] the requests of one unmanaged import on a remote database', () => {
  let stack: VerifyStack;
  let dir = '';
  let db: DatabaseSync;
  let driver: TursoDriver;
  let engine: any;
  let protocol: any;

  const install = async (manifest: Record<string, unknown>) => {
    const sent: Sent[] = [];
    const started = Date.now();
    const { copied, refusal } = await importing.run(sent, () => protocol.importUnmanagedPackage({ manifest }))
      .then((copied: any) => ({ copied, refusal: undefined }), (refusal: any) => ({ copied: undefined, refusal }));
    return { copied, refusal, sent, seconds: (Date.now() - started) / 1000 };
  };
  const columnsOf = (table: string) => db.prepare(`PRAGMA table_info("${table}")`).all().map((c) => String(c.name));
  /** The audit rows about metadata items whose name starts with `ns`, as `action type/name`, in the order they are read. */
  const auditedItems = async (ns: string): Promise<string[]> => {
    const rows = await engine.find('sys_audit_log', {
      where: { object_name: 'sys_metadata' }, orderBy: [{ field: 'created_at', order: 'asc' }, { field: 'id', order: 'asc' }], limit: 5000,
    }, SYS) as any[];
    return rows
      .map((row) => ({ action: row.action, body: JSON.parse((row.action === 'delete' ? row.old_value : row.new_value) ?? '{}') }))
      .filter(({ body }) => String(body.name).startsWith(`${ns}_`))
      .map(({ action, body }) => `${action} ${body.type}/${body.name}`);
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-import-rounds-'));
    db = new DatabaseSync(join(dir, 'remote.db'));
    driver = new TursoDriver({ url: 'libsql://import-rounds.example.turso.io', client: countingClient(db) as never });
    const remoteDefault: Plugin = {
      name: 'dogfood.remote-default',
      version: '1.0.0',
      dependencies: ['com.objectstack.engine.objectql'],
      async init(ctx: PluginContext) {
        ctx.getService<{ registerDriver(d: unknown, isDefault: boolean): void }>('data').registerDriver(driver, true);
      },
      async start() {},
    };
    const host = defineStack({
      manifest: { id: 'com.dogfood.import-rounds', namespace: 'irh', version: '0.0.0', type: 'app', name: 'Host', description: 'Takes the copy.' },
      objects: [],
    } as any);
    stack = await bootStack(host, { extraPlugins: [remoteDefault, new AuditPlugin()] });
    engine = await stack.kernel.getServiceAsync<any>('objectql');
    protocol = await stack.kernel.getServiceAsync<any>('protocol');
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('twelve items: one table check an object, one read of the stored objects, and the audit rows together', async () => {
    for (const object of ['sys_metadata', 'sys_audit_log', 'sys_activity']) expect(engine.getDriverForObject(object), object).toBe(driver);
    const { copied, refusal, sent, seconds } = await install(packageBody('irp'));
    expect(refusal).toBeUndefined();
    expect(copied.copiedCount).toBe(12);

    const count = (test: (request: Sent) => boolean) => sent.filter(test).length;
    expect(count((r) => kindOf(r) === 'SELECT pragma_table_info'), 'column reads: one for each of the six objects').toBe(6);
    expect(count((r) => /"sys_metadata" WHERE "type" IN \(\?, \?\) AND "state" = \? AND "package_id" = \?$/.test(r.sql[0]!)), 'reads of the stored objects').toBe(1);
    const inserts = (table: string) => count((r) => kindOf(r) === `INSERT ${table}`);
    // One insert at the end, and one more for each full second that passed.
    const most = 1 + Math.floor(seconds);
    expect(inserts('sys_audit_log'), 'inserts of audit rows').toBeLessThanOrEqual(most);
    expect(inserts('sys_activity'), 'inserts of activity rows').toBeLessThanOrEqual(most);
    const others = sent.length - inserts('sys_audit_log') - inserts('sys_activity');
    expect(others, 'every other request').toBeLessThanOrEqual(MOST_OTHER_REQUESTS);

    const names = packageBody('irp').objects.map((o) => o.name);
    expect(await auditedItems('irp'), 'one audit row for every item, in the order of the saves').toEqual([
      ...names.map((name) => `create object/${name}`), ...names.map((name) => `create dataset/${name}_count`),
    ]);
    expect(columnsOf('irp_invoice'), 'the roll-up declared before its lines').toContain('total');
    expect(columnsOf('irp_line')).toContain('amount');
  }, 60_000);

  it('an object its own save could not register, and one whose table it could not make, get both at the end', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const register = engine.registry.registerObject.bind(engine.registry);
    let refused = 0;
    vi.spyOn(engine.registry, 'registerObject').mockImplementation((schema: any, ...rest: any[]) => {
      if (schema.name === 'irf_a' && refused++ === 0) throw new Error('refused until a later object is in');
      return register(schema, ...rest);
    });
    const sync = driver.syncSchema.bind(driver);
    let failed = 0;
    vi.spyOn(driver, 'syncSchema').mockImplementation(async (object, ...rest) => {
      if (object === 'irf_b' && failed++ === 0) throw new Error('the database is busy');
      return sync(object, ...rest);
    });

    const { copied, refusal } = await install(packageBody('irf'));

    expect(refusal).toBeUndefined();
    expect(copied.copiedCount).toBe(12);
    expect(refused, 'the registration was refused and asked again').toBeGreaterThan(1);
    expect(failed, 'the table step failed and ran again').toBe(2);
    for (const object of ['irf_a', 'irf_b']) {
      expect(columnsOf(object), object).toEqual(expect.arrayContaining(['title', 'note']));
      await engine.insert(object, { id: 'r1', title: 'stored' }, SYS);
      expect(await engine.count(object, {}, SYS), object).toBe(1);
    }
  }, 60_000);

  it('an item refused in the middle: the copy is rolled back, and every write of it has its audit row', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const body = packageBody('irr');
    body.datasets[2] = dataset('irr_a_count', 'irr_nobody');
    const { refusal } = await install(body);

    expect(refusal).toMatchObject({ status: 422, details: { failedItem: { name: 'irr_a_count' }, rolledBack: true } });
    expect(db.prepare(`SELECT name FROM sys_metadata WHERE name LIKE 'irr_%'`).all()).toEqual([]);
    const written = [...body.objects.map((o) => `object/${o.name}`), 'dataset/irr_invoice_count', 'dataset/irr_line_count'];
    const audited = await auditedItems('irr');
    expect(audited.slice(0, written.length)).toEqual(written.map((item) => `create ${item}`));
    expect(audited.slice(written.length).sort()).toEqual(written.map((item) => `delete ${item}`).sort());
  }, 60_000);
});
