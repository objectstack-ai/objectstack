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
//
// [#46325] The third half is who saves. A person whose reads sharing narrows
// has questions of their own under the lock, first of all which queues they are
// in. They may cost a few trips and no more, and a save that changes the answer
// is judged by the new one from there on.

import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveUnitOf } from '@objectstack/core';
import { TursoDriver } from '@objectstack/driver-turso';
import { AuditPlugin } from '@objectstack/plugin-audit';
import type { ISharingRuleService } from '@objectstack/spec/contracts';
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
    { name: ACCOUNT, label: 'Account', nameField: 'name', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } },
    {
      name: QUOTE, label: 'Quote', nameField: 'name', sharingModel: 'controlled_by_parent',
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
      name: LINE, label: 'Line', nameField: 'title', sharingModel: 'controlled_by_parent',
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
  positions: [{ name: 'rtx_rep', label: 'Representative' }, { name: 'rtx_agent', label: 'Agent' }],
  queues: [
    { name: 'rtx_intake', label: 'Intake', members: [{ type: 'position', value: 'rtx_agent' }] },
    { name: 'rtx_desk', label: 'Desk', members: [{ type: 'position', value: 'rtx_rep' }] },
  ],
  permissions: [{
    name: 'rtx_seller', label: 'Seller', isDefault: true,
    objects: Object.fromEntries([ACCOUNT, QUOTE, LINE].map((object) => [object, { allowRead: true, allowCreate: true, allowEdit: true }])),
  }],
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

  const save = async (lines: number, under = account, by = token, also: object[] = []) => {
    const trips: string[][] = [];
    const res = await saving.run(trips, () => stack.apiAs(by, 'POST', '/batch', {
      operations: [
        { object: QUOTE, action: 'create', data: { name: `Quote ${(names += 1)}`, status: 'draft', account: under } },
        ...Array.from({ length: lines }, (_, i) => ({
          object: LINE, action: 'create', data: { quote: { $ref: 0 }, title: `Line ${i}`, amount: i + 1, discount: i * 5 },
        })),
        ...also,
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
    expect(naming(ten.trips, /^SELECT (round\()?(sum|max)\(/)).toHaveLength(1);

    // And what they stored is what more round trips would have.
    expect(await stack.rows(QUOTE, { id: ten.quote })).toMatchObject([{ total: 55, top_discount: 45 }]);
    const lines = await stack.rows(LINE, { quote: ten.quote });
    expect(lines).toHaveLength(10);
    expect(lines.every((line: any) => /^Line \d of Quote \d+$/.test(line.title))).toBe(true);
  });

  describe('[#46325] saved by a person whose reads sharing narrows', () => {
    const DESK = 'rtx_own_desk';
    const inOrg = (): any => ({ ...SYSTEM, tenantId: organization });
    const insert = async (object: string, data: Record<string, unknown>, context = inOrg()) => String((await ql.insert(object, { organization_id: organization, ...data }, { context })).id);
    const person = async (name: string) => {
      const email = `${name}@verify.test`;
      const as = await stack.signUp(email);
      const id = String((await ql.find('sys_user', { where: { email }, limit: 1, context: SYSTEM }))[0].id);
      await insert('sys_user_position', { user_id: id, position: 'rtx_rep' });
      return { as, id, own: await insert(ACCOUNT, { name: `Of ${name}`, owner_id: id }) };
    };
    const atDesk = () => insert(ACCOUNT, { name: 'At the desk', owner_id: null, queue: DESK });
    const seat = (user: string, context?: any) => insert('sys_queue_member', { queue: DESK, recipient_type: 'user', recipient_id: user }, context);
    let rep: Awaited<ReturnType<typeof person>>;

    beforeAll(async () => {
      await insert('sys_queue', { name: DESK, label: 'Own desk' });
      rep = await person('rep');
      expect((await save(2, rep.own, rep.as)).status).toBe(200);
    });

    /** The trips of one save by `by`, next to the administrator's of the same size. */
    const besideAdmin = async (lines: number, under: string, by: string) => {
      const [admin, own] = [await save(lines), await save(lines, under, by)];
      for (const { status, body } of [admin, own]) expect(status, JSON.stringify(body)).toBe(200);
      return { admin: admin.trips.length, own: own.trips.length, trips: own.trips };
    };

    it.each([5, 10])('at most 6 more than the administrator for %i lines, and the queues are asked for once', async (lines) => {
      const { admin, own, trips } = await besideAdmin(lines, rep.own, rep.as);
      expect(own - admin, JSON.stringify(trips.map((trip) => trip.map((sql) => sql.slice(0, 90))), null, 1)).toBeLessThanOrEqual(6);
      expect(own).toBeLessThanOrEqual(60);
      for (const table of ['sys_queue', 'sys_queue_member', 'sys_user_position']) {
        expect(naming(trips, new RegExp(`^SELECT .* FROM "${table}"`)), table).toHaveLength(1);
      }
    });

    it('no more than that for a person who sees the account through a business unit and a sharing rule only', async () => {
      const inUnit = await person('unit');
      const unit = await insert('sys_business_unit', { name: 'RTX Unit', kind: 'department' });
      await insert('sys_business_unit_member', { business_unit_id: unit, user_id: inUnit.id });
      await insert('sys_queue_member', { queue: DESK, recipient_type: 'unit_and_subordinates', recipient_id: unit });
      const rules = stack.kernel.getService('sharingRules') as ISharingRuleService;
      const shared = await insert(ACCOUNT, { name: 'Shared', owner_id: rep.id });
      const rule = await rules.defineRule({
        name: 'rtx_shared', label: 'Shared', object: ACCOUNT, criteria: { name: 'Shared' }, recipientType: 'business_unit', recipientId: unit, accessLevel: 'edit',
      }, inOrg());
      expect((await save(1, shared, (await person('stranger')).as)).status).toBeGreaterThanOrEqual(400);
      await rules.evaluateRule(rule.id, inOrg());
      await save(1, shared, inUnit.as);
      const counted = [await besideAdmin(5, shared, inUnit.as), await besideAdmin(10, shared, inUnit.as)];
      const more = counted.map(({ admin, own }) => own - admin);
      expect(more[1]).toBe(more[0]);
      expect(more[0]).toBeLessThanOrEqual(6);
    });

    it('taken out of the queue by the save itself, the rest of it is refused; left in, it is stored', async () => {
      const desk = await atDesk();
      const membership = await seat(rep.id);
      const kept = await save(1, desk, rep.as);
      expect(kept.status, JSON.stringify(kept.body)).toBe(200);
      onQuote((ctx) => ql.delete('sys_queue_member', { where: { id: membership }, context: { ...inOrg(), transaction: ctx.transaction } }));
      const refused = await save(1, desk, rep.as);
      expect([403, 404], JSON.stringify(refused.body)).toContain(refused.status);
      // Refused whole, so the membership is back too, and so is the access.
      expect([await count(QUOTE, { account: desk }), await count('sys_queue_member', { id: membership })]).toEqual([1, 1]);
      ql.unregisterHooksByPackage('com.dogfood.round-trips.test');
      expect((await save(1, desk, rep.as)).status).toBe(200);
      await ql.delete('sys_queue_member', { where: { id: membership }, context: inOrg() });
      expect([403, 404]).toContain((await save(1, desk, rep.as)).status);
    });

    it('put into the queue by the save itself, the rest of it is let in; not put in, it is refused', async () => {
      const desk = await atDesk();
      const second = [{ object: QUOTE, action: 'create', data: { name: 'At the desk', status: 'draft', account: desk } }];
      const refused = await save(1, rep.own, rep.as, second);
      expect([403, 404], JSON.stringify(refused.body)).toContain(refused.status);
      expect(await count(QUOTE, { account: desk })).toBe(0);
      let seated = false;
      onQuote(async (ctx) => {
        if (seated) return;
        seated = true;
        await seat(rep.id, { ...inOrg(), transaction: ctx.transaction });
      });
      const stored = await save(1, rep.own, rep.as, second);
      expect(stored.status, JSON.stringify(stored.body)).toBe(200);
      expect(await count(QUOTE, { account: desk })).toBe(1);
    });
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
