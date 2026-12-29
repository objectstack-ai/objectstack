// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47031] Between the decision of an approval and its outcome, app automation
 * changes a record that the document only sums. That record is stored, so the
 * document's total has to follow, also where the document stores a value computed
 * from the total: the engine's recompute then carries that value beside it.
 *
 * What an author's code puts on the same write is still refused. The real engine
 * and lock hook over the SQL driver; the decided approval is a row that carries
 * the mark of an outcome that is due.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appAuthoredSystemContext } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { bindApprovalLockHook } from './lifecycle-hooks.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';

const ORG = 'org_default';
const SYS = { isSystem: true, tenantId: ORG } as const;
const JOB = appAuthoredSystemContext('job', { tenantId: ORG });
const RECOMPUTE = Symbol.for('objectstack.objectql.summaryRecomputeWrite');
const text = (name: string) => ({ name, type: 'text' as const });
const number = (name: string) => ({ name, label: name, type: 'number' as const });
const computed = (name: string, source: string) => ({ ...number(name), expression: { dialect: 'cel', source } });
const DOC = {
  name: 'app_doc', label: 'Doc', closedStates: { approval_status: ['approved', 'rejected'] },
  fields: {
    name: text('name'), note: text('note'),
    approval_status: { name: 'approval_status', type: 'select' as const, options: ['pending', 'approved', 'rejected'].map((value) => ({ label: value, value })) },
    total: { name: 'total', label: 'Total', type: 'summary' as const, summaryOperations: { object: 'app_item', field: 'amount', function: 'sum' } },
    due: computed('due', 'double(round(record.total * 2.0))'),
    left: computed('left', 'double(round(100.0 - record.due))'),
    shown: { name: 'shown', label: 'Shown', type: 'formula' as const, expression: { dialect: 'cel', source: 'record.total' } },
  },
};
const ITEM = { name: 'app_item', label: 'Item', fields: { amount: number('amount'), doc: { name: 'doc', type: 'lookup' as const, reference: 'app_doc' } } };

let ql: ObjectQL;
let driver: SqlDriver;

beforeEach(async () => {
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  await driver.connect();
  ql = new ObjectQL();
  ql.registerDriver(driver, true);
  for (const def of [DOC, ITEM, SysApprovalRequest]) ql.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
  await ql.init();
  await ql.syncSchemas();
  await ql.insert('app_doc', { id: 'd1', name: 'd1', note: 'as sent', approval_status: 'pending', organization_id: ORG }, { context: SYS } as any);
  for (const amount of [10, 20]) await ql.insert('app_item', { id: `i${amount}`, amount, doc: 'd1', organization_id: ORG }, { context: SYS } as any);
  await driver.create('sys_approval_request', {
    id: 'r1', process_name: 'p', object_name: 'app_doc', record_id: 'd1', status: 'approved', organization_id: ORG, unjudged_since: new Date().toISOString(),
    node_config_json: JSON.stringify({ approvalStatusField: 'approval_status' }), created_at: new Date().toISOString(),
  } as any);
  bindApprovalLockHook(ql as any, { debug() {}, info() {}, warn() {}, error() {} } as any);
});
afterEach(async () => { await driver.disconnect(); });

const doc = async () => {
  const { note, total, due, left } = await ql.findOne('app_doc', { where: { id: 'd1' }, context: SYS } as any) as any;
  return { note, total, due, left };
};
const codeOf = (write: Promise<unknown>) => write.then(() => 'LANDED', (error: any) => String(error?.code ?? error));
const setItem = (amount: number) => codeOf(ql.update('app_item', { id: 'i10', amount } as any, { context: JOB } as any));
/** An app hook on the document, that runs before the lock (`priority: 50`) or after it. */
const appHook = (priority: number, write: (data: any) => void) =>
  ql.registerHook('beforeUpdate', async (ctx: any) => { write(ctx.input.data); }, { object: 'app_doc', packageId: 'com.example.app', priority } as any);

const AS_SENT = { note: 'as sent', total: 30, due: 60, left: 40 };
const FOLLOWED = { note: 'as sent', total: 20, due: 40, left: 60 };

describe('[#47031] the engine\'s recompute of a total, while the outcome of an approval is due', () => {
  it('lands with the stored values computed from it, for one record and for several', async () => {
    expect(await doc()).toEqual(AS_SENT);
    expect(await codeOf(ql.update('app_doc', { id: 'd1', note: 'changed' } as any, { context: JOB } as any)), 'the document is held').toBe('RECORD_LOCKED');
    expect(await setItem(0)).toBe('LANDED');
    expect(await doc()).toEqual(FOLLOWED);
    expect(await codeOf(ql.update('app_item', { amount: 1 } as any, { where: { doc: 'd1' }, multi: true, context: JOB } as any))).toBe('LANDED');
    expect(await doc()).toEqual({ note: 'as sent', total: 2, due: 4, left: 96 });
  });

  it.each([10, 200])('stores the engine\'s value where an app hook (priority %i) writes over a computed one', async (priority) => {
    appHook(priority, (data) => { data.due = 7; data.left = 7; });
    expect(await setItem(0)).toBe('LANDED');
    expect(await doc()).toEqual(FOLLOWED);
  });

  it.each([['a field of the author', 'note', 'by the hook'], ['a formula, which nothing stores', 'shown', 7]])('is refused with %s beside it, and nothing of it is stored', async (_, field, value) => {
    appHook(10, (data) => { data[field] = value; });
    expect(await setItem(0)).toBe('ERR_SUMMARY_RECOMPUTE');
    expect(await doc()).toEqual(AS_SENT);
  });

  it('is known by the engine\'s option: the same fields without it are the automation\'s write', async () => {
    const write = (data: object, more: object = {}) => codeOf(ql.update('app_doc', { id: 'd1', ...data } as any, { context: JOB, ...more } as any));
    expect(await write({ total: 1, due: 2 })).toBe('RECORD_LOCKED');
    expect(await write({ due: 2 })).toBe('RECORD_LOCKED');
    expect(await write({ due: 2, note: 'changed' }, { [RECOMPUTE]: true })).toBe('RECORD_LOCKED');
    expect(await write({ due: 2 }, { [RECOMPUTE]: true }), 'the engine computes it again').toBe('LANDED');
    expect(await doc()).toEqual(AS_SENT);
  });
});
