// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46215] How many round trips a document saved with its lines makes while it
// holds the write lock of a REMOTE Turso database: one header and its lines
// through `POST /batch`, over the real HTTP stack, with approvals, the audit
// plugin, a hook of the app and two totals of the lines on the header. While
// one save holds the lock every other write to the database waits, so with a
// few people saving at once this number is what the last of them waits for.
//
// Counted are the requests of the short transaction itself (#44542): each `batch`
// of the `@libsql/client` transaction is one, however many statements it
// carries. What a save reads before it opens the transaction holds up nobody.
//
// Fewer requests is only half of it: the second half has two saves at once,
// where the one that waits must not answer with what the first has changed.

import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveUnitOf } from '@objectstack/core';
import { TursoDriver } from '@objectstack/driver-turso';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

// The driver's own client: this package does not depend on it.
const { createClient } = createRequire(createRequire(import.meta.url).resolve('@objectstack/driver-turso'))('@libsql/client');

const ACCOUNT = 'rtx_account';
const QUOTE = 'rtx_quote';
const LINE = 'rtx_line';
const NOTE = 'rtx_note';
const REQUEST = 'sys_approval_request';

/** Names each line after its header, for all lines of the save at once. */
const TITLES = `
  const ids = [...new Set(ctx.records.map((row) => row.input.quote))];
  const quotes = await ctx.api.object('${QUOTE}').find({ where: { id: { $in: ids } }, fields: ['id', 'name'] });
  for (const row of ctx.records) row.input.title += ' of ' + quotes.find((quote) => quote.id === row.input.quote).name;`;

const app = {
  requires: ['settings', 'approvals'],
  manifest: { id: 'com.dogfood.round-trips', name: 'Round Trips', namespace: 'rtx', version: '1.0.0', type: 'app' },
  objects: [
    { name: ACCOUNT, label: 'Account', nameField: 'name', fields: { name: { type: 'text', label: 'Name' } } },
    {
      name: QUOTE, label: 'Quote', nameField: 'name',
      fields: {
        name: { type: 'text', label: 'Name' },
        status: { type: 'text', label: 'Status' },
        number: { type: 'autonumber', label: 'Number', autonumberFormat: 'Q-{0000}' },
        account: { type: 'master_detail', label: 'Account', reference: ACCOUNT, required: true },
        total: { type: 'summary', label: 'Total', summaryOperations: { object: LINE, function: 'sum', field: 'amount' } },
        top_discount: { type: 'summary', label: 'Top discount', summaryOperations: { object: LINE, function: 'max', field: 'discount' } },
      },
    },
    {
      name: LINE, label: 'Line', nameField: 'title',
      fields: {
        title: { type: 'text', label: 'Title' },
        quote: { type: 'master_detail', label: 'Quote', reference: QUOTE, required: true },
        amount: { type: 'number', label: 'Amount' },
        discount: { type: 'number', label: 'Discount' },
      },
    },
    {
      name: NOTE, label: 'Note', nameField: 'name',
      fields: { name: { type: 'text', label: 'Name' }, day: { type: 'date', label: 'Day', defaultValue: { dialect: 'cel', source: 'today()' } } },
    },
  ],
  hooks: [{ name: 'rtx_line_title', object: LINE, events: ['beforeInsert'], batch: true, body: { language: 'js', source: TITLES, capabilities: ['api.read'] } }],
};

/** The steps of the transaction itself, which ride with the statements of a save. */
const OWN_STEP = /^(?:RELEASE|SAVEPOINT|ROLLBACK TO) |^SELECT 1 FROM sqlite_master /;

/** The round trips under the lock of the save in progress, each the statements it carried. */
const saving = new AsyncLocalStorage<string[][]>();

function countingClient(file: string) {
  const client = createClient({ url: `file:${file}` });
  const open = client.transaction.bind(client);
  client.transaction = async (mode: string) => {
    const tx = await open(mode);
    const batch = tx.batch.bind(tx);
    tx.batch = async (statements: Array<string | { sql: string }>) => {
      saving.getStore()?.push(statements.map((one) => (typeof one === 'string' ? one : one.sql)).filter((sql) => !OWN_STEP.test(sql)));
      return batch(statements);
    };
    return tx;
  };
  return client;
}

const SYSTEM = { isSystem: true, positions: [], permissions: [] };
const request = (object: string, record: string, organization: string) => ({
  process_name: 'flow:review', object_name: object, record_id: record, status: 'pending',
  organization_id: organization, flow_run_id: 'run_elsewhere', node_config_json: '{"lockRecord":true}',
});

describe('[#46215] the round trips of one save under the write lock', () => {
  let stack: VerifyStack;
  let token = '';
  let dir = '';
  let ql: any;
  let account = '';
  let organization = '';
  /** Run `told` after each new header, in this test. Such a hook, in process and on the header, has the lines stored one by one. */
  const onQuote = (told: (ctx: any) => Promise<unknown>) => ql.registerHook('afterInsert', told, { object: QUOTE, packageId: 'com.dogfood.round-trips.test' });
  let names = 0;

  const save = async (lines: number, under = account) => {
    const trips: string[][] = [];
    const res = await saving.run(trips, () => stack.apiAs(token, 'POST', '/batch', {
      operations: [
        { object: QUOTE, action: 'create', data: { name: `Quote ${(names += 1)}`, status: 'draft', account: under } },
        ...Array.from({ length: lines }, (_, i) => ({
          object: LINE, action: 'create', data: { quote: { $ref: 0 }, title: `Line ${i}`, amount: i + 1, discount: i * 5 },
        })),
      ],
    }));
    const body: any = await res.json();
    return { status: res.status, code: body.code ?? body.error?.code, body, trips, quote: String(body.results?.[0]?.id ?? '') };
  };
  const count = (object: string, where: Record<string, unknown> = {}) => ql.count(object, { where, context: SYSTEM });
  const newAccount = async (name: string) =>
    String((await ql.insert(ACCOUNT, { name, organization_id: organization }, { context: SYSTEM })).id);
  /** The trips with a statement that matches `text`. */
  const naming = (trips: string[][], text: RegExp) => trips.filter((trip) => trip.some((sql) => text.test(sql)));

  /**
   * One save holds the lock while `second` arrives and waits for it; `change`
   * is the first save's work, committed before the second gets its turn.
   */
  async function waitingFor<T>(change: (context: any) => Promise<unknown>, second: () => Promise<T>): Promise<T> {
    let waiting!: Promise<T>;
    await saveUnitOf(ql)!(async (context: any) => {
      await change(context);
      waiting = second();
      // All it does before its transaction is done well within this time.
      await new Promise((resolve) => setTimeout(resolve, 500));
    }, SYSTEM as never, { require: true });
    return waiting;
  }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-round-trips-'));
    const driver = new TursoDriver({ url: 'libsql://round-trips.example.turso.io', client: countingClient(join(dir, 'remote.db')), shortTransactions: true } as never);
    stack = await bootStack(app as never, {
      extraPlugins: [{
        name: 'dogfood.remote-default', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
        async init(ctx: any) { ctx.getService('data').registerDriver(driver, true); },
        async start() {},
      } as never, new AuditPlugin()],
    } as never);
    token = await stack.signIn();
    ql = await stack.kernel.getServiceAsync<any>('objectql');
    expect(driver.transportMode).toBe('remote');
    organization = String((await ql.find('sys_organization', { limit: 1, context: SYSTEM }))[0].id);
    account = await newAccount('Main');
    expect((await save(2)).status).toBe(200);
  }, 180_000);
  afterEach(() => { ql.unregisterHooksByPackage('com.dogfood.round-trips.test'); });
  afterAll(async () => {
    await stack?.stop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('at most 20 for five lines, and no more for ten', async () => {
    const [five, ten] = [await save(5), await save(10)];
    for (const { status, body } of [five, ten]) expect(status, JSON.stringify(body)).toBe(200);
    const told = JSON.stringify(ten.trips.map(([first]) => first?.slice(0, 120)), null, 1);
    expect(five.trips.length, told).toBeLessThanOrEqual(20);
    expect(ten.trips.length, told).toBe(five.trips.length);

    // The settings are read before the lock, the lines are stored together, and
    // both totals are one question.
    expect(naming(ten.trips, /sys_(platform_)?setting|sys_organization/)).toEqual([]);
    expect(naming(ten.trips, new RegExp(`^INSERT INTO "${LINE}"`))).toHaveLength(1);
    expect(naming(ten.trips, /^SELECT (sum|max)\(/)).toHaveLength(1);

    // And what they stored is what more round trips would have.
    expect(await stack.rows(QUOTE, { id: ten.quote })).toMatchObject([{ total: 55, top_discount: 45 }]);
    const lines = await stack.rows(LINE, { quote: ten.quote });
    expect(lines).toHaveLength(10);
    expect(lines.every((line: any) => /^Line \d of Quote \d+$/.test(line.title))).toBe(true);
  });

  it('no settings under the lock either when the remembered ones have run out', async () => {
    const ttl = process.env.OS_LOCALIZATION_CACHE_TTL_MS;
    process.env.OS_LOCALIZATION_CACHE_TTL_MS = '2000';
    try {
      await save(1);
      await new Promise((resolve) => setTimeout(resolve, 2_100));
      const { status, trips } = await save(5);
      expect(status).toBe(200);
      expect(naming(trips, /sys_(platform_)?setting|sys_organization/)).toEqual([]);
      expect(trips.length).toBeLessThanOrEqual(20);
    } finally {
      if (ttl === undefined) delete process.env.OS_LOCALIZATION_CACHE_TTL_MS; else process.env.OS_LOCALIZATION_CACHE_TTL_MS = ttl;
    }
  });

  it.each([
    ['through the engine', (ctx: any) => ql.insert(REQUEST, request(QUOTE, ctx.result.id, organization), { context: { ...SYSTEM, transaction: ctx.transaction } })],
    ['with SQL of its own', (ctx: any) => ql.getDriverForObject(REQUEST).execute(
      `INSERT INTO ${REQUEST} (id, process_name, object_name, record_id, status, organization_id, flow_run_id, node_config_json) VALUES (?, 'flow:review', ?, ?, 'pending', ?, 'run_elsewhere', '{"lockRecord":true}')`,
      [`rtx_${ctx.result.id}`, QUOTE, ctx.result.id, organization], { transaction: ctx.transaction })],
  ])('a header that a hook submits for approval in the same save, %s, is held against its lines', async (_how, submit) => {
    onQuote(submit);
    const before = await count(QUOTE);
    const { status, code } = await save(3);
    expect({ status, code }).toEqual({ status: 409, code: 'RECORD_LOCKED' });
    expect([await count(QUOTE), await count(REQUEST, { object_name: QUOTE })]).toEqual([before, 0]);
  });

  describe('two saves at once: the one that waited answers with what the first left', () => {
    it('an approval opened meanwhile refuses it, and one ended meanwhile does not', async () => {
      const held = await newAccount('Held');
      let opened: any;
      const refused = await waitingFor(
        async (context) => { opened = await ql.insert(REQUEST, request(ACCOUNT, held, organization), { context }); },
        () => save(2, held),
      );
      expect({ status: refused.status, code: refused.code }).toEqual({ status: 409, code: 'RECORD_LOCKED' });
      expect(await count(QUOTE, { account: held })).toBe(0);

      const stored = await waitingFor((context) => ql.update(REQUEST, { id: opened.id, status: 'approved' }, { context }), () => save(2, held));
      expect(stored.status, JSON.stringify(stored.body)).toBe(200);
      expect(await count(QUOTE, { account: held })).toBe(1);
    });

    it('a parent deleted meanwhile refuses it', async () => {
      const gone = await newAccount('Gone');
      const before = await count(LINE);
      const { status } = await waitingFor((context) => ql.delete(ACCOUNT, { where: { id: gone }, context }), () => save(2, gone));
      expect(status).toBeGreaterThanOrEqual(400);
      expect(status).toBeLessThan(500);
      expect([await count(QUOTE, { account: gone }), await count(LINE)]).toEqual([0, before]);
    });

    it('a time zone changed meanwhile is the one its system work uses', async () => {
      const settings = await stack.kernel.getServiceAsync<any>('settings');
      const dayIn = (timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
      // 25 hours apart: at no moment the same day.
      const [west, east] = ['Pacific/Pago_Pago', 'Pacific/Kiritimati'];
      const zone = (value: string, context: any = SYSTEM) => settings.set('localization', 'timezone', value, { ...context, scope: 'tenant', tenantId: organization });
      await zone(west);
      const noted: string[] = [];
      onQuote(async (ctx) => {
        const note = await ql.insert(NOTE, { name: 'by the system', organization_id: organization }, { context: { isSystem: true, tenantId: organization, transaction: ctx.transaction } });
        noted.push(String(note.day).slice(0, 10));
      });
      expect((await save(1)).status).toBe(200);
      const changed = await waitingFor((context) => zone(east, context), () => save(1));
      expect(changed.status, JSON.stringify(changed.body)).toBe(200);
      expect(noted).toEqual([dayIn(west), dayIn(east)]);
    });
  });
});
