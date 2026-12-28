// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A line restored from the recycle bin is judged as an insert of it, through
// the real doors of a booted stack: while an approval holds the document, the
// restore is refused with the answer the insert gets and the entry stays in the
// bin; once the approval is over, the same restore writes the line back.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { defineStack } from '@objectstack/spec';
import type { IAutomationService } from '@objectstack/spec/contracts';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const SYS = { isSystem: true } as const;
const APPROVER = 'lockrestore-approver@verify.test';
/** Runs between the decision and the outcome. */
let meanwhile: () => Promise<void> = async () => undefined;

const app = defineStack({
  manifest: { id: 'com.dogfood.lockrestore', namespace: 'lockrestore', version: '0.0.0', type: 'app', name: 'Lock and restore fixture' },
  requires: ['automation'],
  objects: [
    {
      name: 'lockrestore_invoice', label: 'Invoice', sharingModel: 'public_read_write', closedStates: { approval_status: ['approved'] },
      fields: {
        name: { type: 'text', label: 'Name', required: true },
        approval_status: {
          type: 'select', label: 'Approval', defaultValue: 'draft',
          options: ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'].map((value) => ({ label: value, value })),
        },
      },
    },
    {
      name: 'lockrestore_line', label: 'Line', sharingModel: 'controlled_by_parent',
      fields: {
        name: { type: 'text', label: 'Name', required: true },
        invoice: { type: 'master_detail', label: 'Invoice', reference: 'lockrestore_invoice', required: true },
      },
    },
  ],
  functions: { lockrestore_wait: async () => { await meanwhile(); return true; } },
  flows: [{
    name: 'lockrestore_approval', label: 'Approval', type: 'autolaunched', status: 'active', runAs: 'system',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'gate', type: 'approval', label: 'Gate', config: { approvers: [{ type: 'user', value: APPROVER }], approvalStatusField: 'approval_status' } },
      { id: 'wait', type: 'script', label: 'Wait', config: { function: 'lockrestore_wait' } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'gate' }, { id: 'e2', source: 'gate', target: 'wait', label: 'approve' },
      { id: 'e3', source: 'gate', target: 'wait', label: 'reject' }, { id: 'e4', source: 'wait', target: 'end' },
    ],
  }],
} as never);

let stack: VerifyStack;
let ql: any;
let admin = '';
let approver = '';

beforeAll(async () => {
  stack = await bootStack(app, { extraPlugins: [new ApprovalsServicePlugin()] } as any);
  admin = await stack.signIn();
  approver = await stack.signUp(APPROVER);
  ql = await stack.kernel.getServiceAsync('objectql');
}, 180_000);
afterAll(async () => { await stack?.stop(); });

const call = async (token: string, method: string, path: string, body?: unknown) => {
  const res = await stack.apiAs(token, method, path, body);
  return { status: res.status, body: await res.json().catch(() => null) as any };
};
const linesOf = async (invoice: string) => (await ql.find('lockrestore_line', { where: { invoice }, context: SYS })).map((l: any) => l.name).sort();

describe('a person restores a deleted line of a document in approval', () => {
  it('is refused as their insert is, while a request is pending and until the outcome is on the record, and lands after it', async () => {
    const invoice = String((await ql.insert('lockrestore_invoice', { name: 'Invoice' }, { context: SYS })).id);
    const line = String((await ql.insert('lockrestore_line', { name: 'deleted', invoice }, { context: SYS })).id);
    const deleted = await call(admin, 'DELETE', `/data/lockrestore_line/${line}`);
    const entry = deleted.body?.data?.recycleBinEntryId ?? deleted.body?.recycleBinEntryId;
    expect(entry, JSON.stringify(deleted)).toEqual(expect.any(String));
    const restore = () => call(admin, 'POST', `/data/lockrestore_line/recycle-bin/${entry}/restore`, {});
    const insert = () => call(admin, 'POST', '/data/lockrestore_line', { name: 'added', invoice });
    const told = ({ status, body }: Awaited<ReturnType<typeof call>>) => ({ status, code: body?.error?.code ?? body?.code, message: body?.error?.message ?? body?.error });

    const [owner] = await ql.find('sys_user', { where: { email: APPROVER }, context: SYS });
    await (stack.kernel.getService('automation') as IAutomationService)
      .execute('lockrestore_approval', { object: 'lockrestore_invoice', record: await ql.findOne('lockrestore_invoice', { where: { id: invoice }, context: SYS }), userId: owner.id });
    const [request] = await ql.find('sys_approval_request', { where: { record_id: invoice, status: 'pending' }, context: SYS });

    const pending = [told(await insert()), told(await restore())];
    let due: unknown[] = [];
    meanwhile = async () => { due = [told(await insert()), told(await restore())]; };
    expect((await call(approver, 'POST', `/approvals/requests/${request.id}/reject`, { comment: 'no' })).status).toBe(200);

    for (const [inserted, restored] of [pending, due] as any[]) {
      expect(restored).toMatchObject({ status: 409, code: 'RECORD_LOCKED' });
      expect(restored.message).toBe(inserted.message);
    }
    expect(await linesOf(invoice)).toEqual([]);

    expect((await restore()).status).toBe(200);
    expect(await linesOf(invoice)).toEqual(['deleted']);
  });
});
