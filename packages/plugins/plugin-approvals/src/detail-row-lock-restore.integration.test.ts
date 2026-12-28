// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The approval lock on a record's `master_detail` lines covers a restore from
 * the recycle bin as it covers an insert: a line that would come back is judged
 * as the same caller's insert of it, by the record it comes back to.
 *
 * The real approvals plugin on a real {@link ObjectQL} with a recycle bin and
 * driver-sql on better-sqlite3 `:memory:`. The requests are written as an
 * approval leaves them, and where the record itself is deleted its approval is
 * opened, cancelled and recalled by the plugin's own service.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appAuthoredSystemContext } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { RECYCLE_BIN_ENTRY_FIELDS } from '@objectstack/spec/data';
import type { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const text = (name: string) => ({ name, type: 'text' as const });
const ID = { id: { ...text('id'), primaryKey: true } };
const masterDetail = (name: string, reference: string) => ({ name, type: 'master_detail' as const, reference });
const OBJECTS = [
  { name: 'deal', label: 'Deal', fields: { ...ID, name: text('name'), status: text('status'), owner_account: { name: 'owner_account', type: 'lookup' as const, reference: 'account' } }, closedStates: { status: ['approved', 'rejected'] } },
  { name: 'account', label: 'Account', fields: { ...ID, name: text('name') } },
  { name: 'deal_line', label: 'Line', fields: { ...ID, name: text('name'), deal: masterDetail('deal', 'deal') } },
  { name: 'contact', label: 'Contact', fields: { ...ID, name: text('name') } },
  /** A line of a deal and of a contact. */
  { name: 'deal_contact', label: 'Deal Contact', fields: { ...ID, name: text('name'), deal: masterDetail('deal', 'deal'), contact: masterDetail('contact', 'contact') } },
  { name: 'sys_recycle_bin', label: 'Recycle Bin Entry', managedBy: 'engine-owned', fields: { ...RECYCLE_BIN_ENTRY_FIELDS } },
  SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation,
];

const SYS = { isSystem: true };
/** Who inserts or restores. */
const CALLERS: Record<string, any> = {
  'a person': { userId: 'ann' },
  'a run of the approval': { userId: 'ann', runAs: 'user', flowRunId: 'run_approval', flowRootRunId: 'run_approval' },
  'a run of another flow': { userId: 'ann', runAs: 'user', flowRunId: 'run_other', flowRootRunId: 'run_other' },
  'app automation': appAuthoredSystemContext('job', {}),
  'the platform': SYS,
};
const request = (status: string, lockRecord: boolean, more: Record<string, unknown> = {}) =>
  ({ process_name: 'review', status, flow_run_id: 'run_approval', root_run_id: 'run_approval', node_config_json: JSON.stringify({ lockRecord, approvalStatusField: 'status' }), ...more });
/** The approval on the deal, and who it refuses. */
const APPROVALS: Record<string, { row?: Record<string, unknown>; refuses: string[] }> = {
  'no approval': { refuses: [] },
  'a pending request': { row: request('pending', true), refuses: ['a person', 'a run of another flow'] },
  'a pending request of a step that does not lock': { row: request('pending', false), refuses: [] },
  'a decision whose outcome is due': {
    row: request('approved', true, { unjudged_since: '2026-01-01T00:00:00.000Z' }), refuses: ['a person', 'a run of another flow', 'app automation'],
  },
  'an approval that is over': { row: request('approved', true), refuses: [] },
};

let engine: ObjectQL;
let approvals: ApprovalService;
afterEach(async () => { await engine?.destroy(); });
beforeEach(async () => {
  engine = new ObjectQL();
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  await engine.init();
  for (const o of OBJECTS) engine.registry.registerObject(o as any, 'com.example.deals');
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  const services: Record<string, unknown> = { objectql: engine };
  await new ApprovalsServicePlugin().start({
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`Service '${name}' not found`);
      return services[name];
    },
    registerService: (name: string, service: unknown) => { services[name] = service; },
    hook: () => {}, logger: { debug() {}, info() {}, warn() {}, error() {} },
  } as any);
  approvals = services.approvals as ApprovalService;
  approvals.noteSweepClockScheduled();
  for (const id of ['deal_a', 'deal_b']) await engine.insert('deal', { id, name: id, status: 'pending' }, { context: SYS });
});

const send = async (row: Record<string, unknown> | undefined, record_id = 'deal_a') => {
  if (row) await engine.insert('sys_approval_request', { id: `request_${record_id}`, object_name: 'deal', record_id, ...row }, { context: SYS });
};
/** Delete a record as `ann`, and answer its entry in the bin. */
const remove = async (object: string, id: string, context: any = { userId: 'ann' }) => {
  await engine.delete(object, { where: { id }, context });
  const [entry] = await engine.find('sys_recycle_bin', { where: { record_id: id }, context: SYS }) as any[];
  return String(entry.id);
};
const ids = async (object: string) => (await engine.find(object, { context: SYS }) as any[]).map((r) => String(r.id)).sort();
/** `LANDED`, or how the write was refused. */
const settle = async (write: Promise<unknown>) => {
  try { await write; return 'LANDED'; } catch (err: any) { return { code: err.code, status: err.statusCode, said: err.userMessage }; }
};

describe('a line that comes back from the recycle bin', () => {
  describe.each(Object.entries(APPROVALS))('under %s', (_approval, { row, refuses }) => {
    it.each(Object.entries(CALLERS))('is answered as an insert of it by %s', async (who, context) => {
      await engine.insert('deal_line', { id: 'line', name: 'line', deal: 'deal_a' }, { context: SYS });
      const entry = await remove('deal_line', 'line');
      await send(row);

      const inserted = await settle(engine.insert('deal_line', { id: 'other', name: 'line', deal: 'deal_a' }, { context }));
      const restored = await settle(engine.restore(entry, { context }));

      expect(restored).toEqual(inserted);
      if (refuses.includes(who)) expect(restored).toMatchObject({ code: 'RECORD_LOCKED', status: 409, said: expect.stringContaining('Deal') });
      else expect(restored).toBe('LANDED');
      expect(await ids('deal_line')).toEqual(refuses.includes(who) ? [] : ['line', 'other']);
    });
  });

  it('is judged by the record it comes back to, not by one it left before', async () => {
    await engine.insert('deal_line', { id: 'line', name: 'line', deal: 'deal_a' }, { context: SYS });
    await engine.update('deal_line', { id: 'line', deal: 'deal_b' }, { context: SYS });
    const entry = await remove('deal_line', 'line');
    await send(APPROVALS['a pending request']!.row);
    expect(await settle(engine.restore(entry, { context: CALLERS['a person'] }))).toBe('LANDED');
  });

  it('comes back once the approval is over', async () => {
    await engine.insert('deal_line', { id: 'line', name: 'line', deal: 'deal_a' }, { context: SYS });
    const entry = await remove('deal_line', 'line');
    await send(APPROVALS['a pending request']!.row);
    expect(await settle(engine.restore(entry, { context: CALLERS['a person'] }))).toMatchObject({ code: 'RECORD_LOCKED' });
    await engine.update('sys_approval_request', { id: 'request_deal_a', status: 'approved' }, { context: SYS });
    expect(await settle(engine.restore(entry, { context: CALLERS['a person'] }))).toBe('LANDED');
  });
});

describe('an entry of more than one record', () => {
  it.each(['a person', 'app automation'])('is refused whole to %s where one of its lines belongs to a held record', async (who) => {
    await engine.insert('contact', { id: 'contact', name: 'contact' }, { context: SYS });
    for (const deal of ['deal_b', 'deal_a']) await engine.insert('deal_contact', { id: `on_${deal}`, name: deal, deal, contact: 'contact' }, { context: SYS });
    const entry = await remove('contact', 'contact');
    await send(APPROVALS['a decision whose outcome is due']!.row);

    expect(await settle(engine.restore(entry, { context: CALLERS[who] }))).toMatchObject({ code: 'RECORD_LOCKED' });
    expect([await ids('contact'), await ids('deal_contact'), await ids('sys_recycle_bin')]).toEqual([[], [], [entry]]);

    await engine.update('sys_approval_request', { id: 'request_deal_a', unjudged_since: null }, { context: SYS });
    expect(await settle(engine.restore(entry, { context: CALLERS[who] }))).toBe('LANDED');
    expect(await ids('deal_contact')).toEqual(['on_deal_a', 'on_deal_b']);
  });

  it('is refused whole where it would give a held record its link back', async () => {
    await engine.insert('account', { id: 'account', name: 'account' }, { context: SYS });
    await engine.update('deal', { id: 'deal_a', owner_account: 'account' }, { context: SYS });
    const entry = await remove('account', 'account');
    await send(APPROVALS['a pending request']!.row);
    expect(await settle(engine.restore(entry, { context: CALLERS['a person'] }))).toMatchObject({ code: 'RECORD_LOCKED' });
    expect([await ids('account'), await ids('sys_recycle_bin')]).toEqual([[], [entry]]);
  });
});

describe('a record deleted with its lines while its approval is pending', () => {
  const requests = async () => await engine.find('sys_approval_request', { where: { record_id: 'deal_a' }, context: SYS }) as any[];
  /** Send the deal and its line for approval, as `ann`. */
  const submit = async () => {
    await engine.insert('deal_line', { id: 'line', name: 'line', deal: 'deal_a' }, { context: SYS });
    await approvals.openNodeRequest({
      object: 'deal', recordId: 'deal_a', runId: 'run_approval', nodeId: 'review', flowName: 'review', submitterId: 'ann',
      config: { approvers: [{ type: 'user', value: 'bob' }], behavior: 'first_response', lockRecord: true, approvalStatusField: 'status' },
      record: { id: 'deal_a', name: 'deal_a' },
    } as any, { userId: 'ann' } as any);
  };

  it('comes back with them where the delete ended the approval', async () => {
    await submit();
    // The app has put the status back, so the record does not come back in approval.
    await engine.update('deal', { id: 'deal_a', status: 'draft' }, { context: SYS });
    const entry = await remove('deal', 'deal_a');
    expect(await requests()).toMatchObject([{ status: 'cancelled', cancel_reason: 'record_deleted' }]);

    expect(await settle(engine.restore(entry, { context: CALLERS['a person'] }))).toBe('LANDED');
    expect([await ids('deal'), await ids('deal_line')]).toEqual([['deal_a', 'deal_b'], ['line']]);
  });

  it.each([
    ['its submitter', { userId: 'ann' }],
    ['an administrator', { userId: 'boss', posture: 'PLATFORM_ADMIN' }],
  ])('comes back with them once %s recalls the request, where the delete could not end it', async (_who, recaller: any) => {
    await submit();
    engine.registerHook('beforeUpdate', async (ctx: any) => {
      if (ctx.input?.data?.status === 'cancelled') throw new Error('the store did not answer');
    }, { object: 'sys_approval_request' } as any);
    const entry = await remove('deal', 'deal_a');
    const [request] = await requests();
    expect(request.status).toBe('pending');
    expect(await settle(engine.restore(entry, { context: CALLERS['a person'] }))).toMatchObject({ code: 'RECORD_LOCKED' });
    expect([await ids('deal'), await ids('deal_line'), await ids('sys_recycle_bin')]).toEqual([['deal_b'], [], [entry]]);

    await approvals.recall(request.id, { actorId: recaller.userId }, recaller);
    expect(await settle(engine.restore(entry, { context: CALLERS['a person'] }))).toBe('LANDED');
    expect([await ids('deal'), await ids('deal_line')]).toEqual([['deal_a', 'deal_b'], ['line']]);
  });
});
