// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// What submitting and recalling an approval ask of the store: how many
// statements, on the kernel `objectstack serve` composes, and that a grant
// changed in the middle of a request is read again.
//
// ## Why
//
// The statements of one request run one after another, and on a hosted
// environment each is a network round trip, so a press of Submit or Recall takes
// as long as its list is. Before this file a submit sent 101 statements and a
// recall 107, and 26 and 29 of them read the grants of a person the request had
// read already (`@objectstack/core` `request-grant-rows.ts` holds them now).
//
// ## The rig
//
// The showcase, plus what a hosted environment has and the showcase does not
// ask for: the audit plugin and one stored sharing rule on the document. The
// document is an expense report with one line; its flow is
// `showcase_expense_signoff`. Every statement the request's own async context
// sends is counted, at knex's `query` event, on every driver. The numbers are of
// a second report: the first one also reads the flow's definition.
//
// ## When a bound is passed
//
// The failure prints the whole list in order. Find the statement that is new and
// serve it from a read the request made already, or leave it out. Raise a bound
// only for a statement the action cannot do without, and lower it when a change
// takes some away. The bounds are the numbers read here, with no margin.

import { AsyncLocalStorage } from 'node:async_hooks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readAccountRow, resolveAuthzContext, resolveUserAuthzGrants, withRequestGrantRows } from '@objectstack/core';
import { ObjectQL, runInSavepoint, ScopedContext } from '@objectstack/objectql';
import { AuditPlugin } from '@objectstack/plugin-audit';
import type { VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

// `submit` counts the organization's companies once: a position's approvers are
// found by the company of the record where there are several (ADR-0117 D6).
// `recall` counts the organizations once: its bulk writes are announced under the
// install's only organization, which an organization's webhook is delivered by.
// [#47837] Its two updates by id, the request's and the document's, send three
// more each: the record is read again under its lock, in a transaction of its own,
// so `previous` is the row the update replaced in the audit trail and for a flow.
// [#47876] So does the one update by a condition of a recall, which gives the
// document back the values the request had changed.
const MOST_STATEMENTS = { submit: 68, recall: 74 } as const;

const SYSTEM = { context: { isSystem: true } } as const;
const REPORT = 'showcase_expense_report';
/** The tables a person's grants are resolved from. */
const GRANT_TABLES = ['sys_user', 'sys_member', 'sys_user_position', 'sys_user_permission_set', 'sys_metadata_activation'];

/** The statements of the request running now; nothing outside it is recorded. */
const request = new AsyncLocalStorage<string[]>();

const tableOf = (sql: string) => /(?:from|into|update)\s+[`"]([^`"]+)[`"]/i.exec(sql)?.[1] ?? '?';
const listed = (sent: readonly string[]) =>
  sent.map((sql, i) => `${String(i + 1).padStart(3)}  ${sql.trim().split(/\s+/)[0]!.toLowerCase().padEnd(7)} ${tableOf(sql)}`).join('\n');
const onGrantTables = (sent: readonly string[]) => sent.filter((sql) => GRANT_TABLES.includes(tableOf(sql))).length;

async function recorded(call: () => Promise<Response>): Promise<string[]> {
  const sent: string[] = [];
  const response = await request.run(sent, call);
  expect(response.status, await response.clone().text()).toBe(200);
  await response.text();
  return sent;
}

describe('the store statements of an approval', () => {
  let stack: VerifyStack;
  let admin: string;
  let ql: any;

  beforeAll(async () => {
    stack = await bootShowcase({ extraPlugins: [new AuditPlugin()] });
    admin = await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
    await stack.signUp('approval-peer@verify.test');
    const peer = await ql.findOne('sys_user', { where: { email: 'approval-peer@verify.test' }, ...SYSTEM });
    const rule = await stack.apiAs(admin, 'POST', '/sharing/rules', {
      name: 'submitted_reports', label: 'Submitted reports', object: REPORT,
      criteria: { status: { $eq: 'submitted' } }, recipientType: 'user', recipientId: peer.id, accessLevel: 'read',
    });
    expect(rule.status, await rule.clone().text()).toBe(201);
    for (const driver of new Set<any>(ql.drivers.values())) {
      driver.knex?.on?.('query', (query: { sql?: unknown }) => { request.getStore()?.push(String(query?.sql ?? '')); });
    }
  }, 120_000);

  afterAll(async () => { await stack?.stop(); });

  async function newReport(name: string): Promise<string> {
    const created = await stack.apiAs(admin, 'POST', `/data/${REPORT}`, { name, employee: 'Statements', status: 'draft' });
    const body: any = await created.json();
    expect(created.status, JSON.stringify(body)).toBe(201);
    const id = String(body.id ?? body.record?.id);
    const line = await stack.apiAs(admin, 'POST', '/data/showcase_expense_line', {
      expense_report: id, merchant: 'Acme Travel', category: 'travel', amount: 120, status: 'submitted',
    });
    expect(line.status, await line.clone().text()).toBe(201);
    return id;
  }

  async function submitAndRecall(name: string): Promise<{ submit: string[]; recall: string[] }> {
    const id = await newReport(name);
    const submit = await recorded(() => stack.apiAs(admin, 'PATCH', `/data/${REPORT}/${id}`, { status: 'submitted' }));
    const pending = await ql.find('sys_approval_request', { where: { record_id: id, status: 'pending' }, ...SYSTEM });
    expect(pending.length, 'the submit opened one request').toBe(1);
    const recall = await recorded(() => stack.apiAs(admin, 'POST', `/approvals/requests/${pending[0].id}/recall`, {}));
    const after = await ql.findOne('sys_approval_request', { where: { id: pending[0].id }, ...SYSTEM });
    expect(after.status).toBe('recalled');
    return { submit, recall };
  }

  it('submits and recalls within the bound, and an organization with more members costs no more', async () => {
    await submitAndRecall('EXP-first');
    const second = await submitAndRecall('EXP-second');
    for (const action of ['submit', 'recall'] as const) {
      expect(second[action].length, `${action} sent\n${listed(second[action])}`).toBeLessThanOrEqual(MOST_STATEMENTS[action]);
    }
    // The administrators of the organization are looked for among all its members.
    for (const n of [1, 2, 3]) await stack.signUp(`approval-member-${n}@verify.test`);
    const larger = await submitAndRecall('EXP-larger');
    for (const action of ['submit', 'recall'] as const) {
      expect(larger[action].length, `${action} sent\n${listed(larger[action])}`).toBeLessThanOrEqual(MOST_STATEMENTS[action]);
    }
  }, 60_000);

  it('a grant the request itself changes is read again, and what it did not change is not', async () => {
    const id = await newReport('EXP-grant');
    const { id: userId } = await ql.findOne('sys_user', { where: { email: 'approval-peer@verify.test' }, ...SYSTEM });
    const { organization_id: tenantId } = await ql.findOne('sys_member', { where: { user_id: userId }, ...SYSTEM });
    const seen: Array<{ sent: number; positions: string[] }> = [];
    const ask = async () => {
      const sent = request.getStore()!;
      const before = onGrantTables(sent);
      const { positions } = await resolveUserAuthzGrants(ql, userId, { tenantId });
      seen.push({ sent: onGrantTables(sent) - before, positions });
    };
    // A business hook of the document: it gives the peer a position inside the caller's request.
    ql.registerHook('beforeUpdate', async (ctx: any) => {
      if (String(ctx.input?.id) !== id) return;
      await ask();
      await ask();
      await ql.insert('sys_user_position', { user_id: userId, position: 'manager', organization_id: tenantId }, SYSTEM);
      await ask();
      await ask();
    }, { object: REPORT, packageId: 'approval-store-statements' });

    await recorded(() => stack.apiAs(admin, 'PATCH', `/data/${REPORT}/${id}`, { employee: 'Someone else' }));

    expect(seen).toHaveLength(4);
    const [first, again, changed, changedAgain] = seen as [typeof seen[0], typeof seen[0], typeof seen[0], typeof seen[0]];
    expect(first.sent).toBeGreaterThan(0);
    expect(again.sent).toBe(0);
    expect(again.positions).not.toContain('manager');
    expect(changed.sent).toBe(6);
    expect(changed.positions).toContain('manager');
    expect(changedAgain).toEqual({ sent: 0, positions: changed.positions });
  }, 60_000);

  it('a grant a transaction wrote and rolled back is gone for the rest of the request, whichever face opened it', async () => {
    const id = await newReport('EXP-rollback');
    const { id: userId } = await ql.findOne('sys_user', { where: { email: 'approval-peer@verify.test' }, ...SYSTEM });
    const { organization_id: tenantId } = await ql.findOne('sys_member', { where: { user_id: userId }, ...SYSTEM });
    const holds = async () => (await resolveUserAuthzGrants(ql, userId, { tenantId })).positions.includes('contributor');
    const grant = { user_id: userId, position: 'contributor', organization_id: tenantId };
    const seen: Record<string, boolean[]> = { inside: [], after: [] };
    const owned: unknown[] = [];
    // Asked inside the transaction, by a hook of the write: it sees the row that will be rolled back.
    ql.registerHook('afterInsert', async (ctx: any) => {
      if (ctx.result?.position === 'contributor') seen.inside!.push(await holds(), await holds());
    }, { object: 'sys_user_position', packageId: 'approval-store-statements' });
    ql.registerHook('beforeUpdate', async (ctx: any) => {
      if (String(ctx.input?.id) !== id) return;
      seen.after!.push(await holds());
      // The callback face: `POST /batch` and in-process `transaction()`.
      await ql.transaction(async () => {
        await ql.insert('sys_user_position', grant, SYSTEM);
        seen.inside!.push(await holds());
        throw new Error('undo');
      }).catch((err: Error) => { if (err.message !== 'undo') throw err; });
      seen.after!.push(await holds());
      // The begin/rollback face: `ctx.api.transaction` of a stored action or hook body.
      const system = ql.createContext({ isSystem: true });
      const begun = await system.beginTransaction();
      owned.push(begun.owned);
      await begun.ctx.object('sys_user_position').insert(grant);
      await system.rollbackTransaction(begun.handle);
      seen.after!.push(await holds());
    }, { object: REPORT, packageId: 'approval-store-statements' });

    await recorded(() => stack.apiAs(admin, 'PATCH', `/data/${REPORT}/${id}`, { employee: 'Rolled back' }));

    expect(owned).toEqual([true]);
    expect(seen.inside).toEqual([true, true, true, true, true]);
    expect(seen.after).toEqual([false, false, false]);
  }, 60_000);
});

/**
 * On the real engine, over a store where a read outside an open transaction does
 * not wait for it and answers the committed rows, as PostgreSQL and MySQL do.
 * The showcase above runs on SQLite's one connection, where such a read waits.
 */
describe('a grant written in a transaction of the request, on a store that reads beside it', () => {
  const EMAIL = { before: 'before@verify.test', after: 'after@verify.test' };

  /** One committed `sys_user` row, and each open transaction's own version of it. */
  function readCommittedStore() {
    let committed: Record<string, unknown> = { id: 'u1', email: EMAIL.before };
    interface Handle { row?: Record<string, unknown>; transaction: (body: (nested: object) => Promise<unknown>) => Promise<unknown> }
    const open = (): Handle => {
      const handle: Handle = { transaction: (body) => body({ get row() { return handle.row; }, set row(row) { handle.row = row; } }) };
      return handle;
    };
    const seen = (options: any) => ({ ...(options?.transaction?.row ?? committed) });
    const store = {
      name: 'primary', version: '0.0.0', supports: {}, reads: 0,
      async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; }, async syncSchema() {},
      async find(_object: string, _ast: unknown, options: any) { store.reads += 1; return [seen(options)]; },
      async findOne(_object: string, _ast: unknown, options: any) { return seen(options); },
      async count() { return 1; },
      async update(_object: string, _id: string, data: Record<string, unknown>, options: any) {
        const row = { ...seen(options), ...data };
        if (options?.transaction) options.transaction.row = row; else committed = row;
        return row;
      },
      async beginTransaction() { return open(); },
      async commit(handle: Handle) { committed = handle.row ?? committed; },
      async rollback() {},
    };
    return store;
  }

  async function engineOn(store: ReturnType<typeof readCommittedStore>) {
    const log = () => {};
    const engine = new ObjectQL({ logger: { debug: log, info: log, warn: log, error: log } } as any);
    engine.registerDriver(store as any, true);
    await engine.init();
    engine.registry.registerObject({ name: 'sys_user', label: 'User', fields: { email: { name: 'email', label: 'Email', type: 'text' } } } as any, '__test__');
    // A booted kernel's first request registers the write observer.
    await resolveAuthzContext({ ql: engine, headers: {} } as any);
    return engine;
  }

  const change = { id: 'u1', email: EMAIL.after };
  type End = 'commit' | 'rollback';
  /** Each face writes the grant, asks `beside` outside its open transaction, and ends as told. */
  const FACES: Record<string, (engine: ObjectQL, end: End, beside: () => Promise<void>) => Promise<void>> = {
    'the callback face (POST /batch)': async (engine, end, beside) => {
      await engine.transaction(async () => {
        await engine.update('sys_user', change, SYSTEM);
        await engine.runOutsideOpenUnits(beside);
        if (end === 'rollback') throw new Error('undo');
      }).catch((err: Error) => { if (err.message !== 'undo') throw err; });
    },
    'the begin/commit face (ctx.api.transaction of a stored body)': async (engine, end, beside) => {
      const api = new ScopedContext({ isSystem: true } as any, engine as any);
      const begun = (await api.beginTransaction())!;
      await begun.ctx.object('sys_user').update(change);
      await beside();
      await (end === 'commit' ? api.commitTransaction(begun.handle) : api.rollbackTransaction(begun.handle));
    },
    'a savepoint of the transaction': async (engine, end, beside) => {
      await engine.transaction(async () => {
        await runInSavepoint(engine, () => engine.update('sys_user', change, SYSTEM));
        await engine.runOutsideOpenUnits(beside);
        // The savepoint is over and the transaction is not: it reads its own write, not what was read beside it.
        expect((await readAccountRow(engine, 'u1')).email).toBe(EMAIL.after);
        if (end === 'rollback') throw new Error('undo');
      }).catch((err: Error) => { if (err.message !== 'undo') throw err; });
    },
  };

  for (const [face, run] of Object.entries(FACES)) {
    it.each(['commit', 'rollback'] as const)(`${face}: after the %s the request reads the rows as they are`, async (end) => {
      const store = readCommittedStore();
      const engine = await engineOn(store);
      const email = async () => (await readAccountRow(engine, 'u1')).email;
      const beside: unknown[] = [];
      await withRequestGrantRows(async () => {
        expect(await email()).toBe(EMAIL.before);
        await run(engine, end, async () => { beside.push(await email(), await email()); });
        expect(beside, 'read outside the open transaction').toEqual([EMAIL.before, EMAIL.before]);
        expect(await email()).toBe(end === 'commit' ? EMAIL.after : EMAIL.before);
        const reads = store.reads;
        await email();
        expect(store.reads, 'held again once the transaction is over').toBe(reads);
      });
    });
  }
});
