// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0019 amendment R6, ADR-0054, #40399] The runtime proof of the approval
// node's `restorePriorValues`, through the REST door on a real boot: the real
// record-change trigger, the real automation engine and the real approvals
// plugin.
//
// Two objects, each with one flow started by an UPDATE of its record and one
// approval node. The submitter edits a record (the save that starts the
// approval), the approver rejects it, and the record is read back through the
// data door:
//
//   ⭐ the node that leaves `restorePriorValues` out (on by default) puts the
//      record back to its values before that save, and the request's trail
//      holds one `restore` row with no actor;
//   ⭐ the node that writes `restorePriorValues: false` keeps the proposed
//      values, and its trail holds no `restore` row.

import { describe, it, expect } from 'vitest';
import { bootStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { defineStack, defineFlow } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

/** Its approval node leaves `restorePriorValues` out: on by default. */
const RESTORING = 'rstpv_restoring';
/** Its approval node writes `restorePriorValues: false`. */
const KEEPING = 'rstpv_keeping';
const SYS = { context: { isSystem: true } } as const;

const SUBMITTER = 'rstpv-submitter@verify.test';
const APPROVER = 'rstpv-approver@verify.test';

function sheet(name: string, label: string) {
  return ObjectSchema.create({
    name,
    label,
    pluralLabel: label,
    sharingModel: 'public_read_write',
    fields: {
      name: Field.text({ label: 'Name', required: true }),
      amount: Field.number({ label: 'Amount' }),
      note: Field.text({ label: 'Note' }),
    },
  });
}

function approvalFlow(objectName: string, restore: boolean | undefined) {
  return defineFlow({
    name: `${objectName}_flow`,
    label: `${objectName} flow`,
    description: `Fires on an update of ${objectName} and opens one approval step.`,
    type: 'autolaunched',
    status: 'active',
    nodes: [
      { id: 'start', type: 'start', label: 'On Update', config: { objectName, triggerType: 'record-after-update' } },
      {
        id: 'gate',
        type: 'approval',
        label: 'Gate',
        config: {
          approvers: [{ type: 'user', value: APPROVER }],
          behavior: 'first_response',
          ...(restore === undefined ? {} : { restorePriorValues: restore }),
        },
      },
      { id: 'approved', type: 'end', label: 'Approved' },
      { id: 'rejected', type: 'end', label: 'Rejected' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'gate' },
      { id: 'e2', source: 'gate', target: 'approved', label: 'approve' },
      { id: 'e3', source: 'gate', target: 'rejected', label: 'reject' },
    ],
  });
}

const restoreStack = defineStack({
  manifest: {
    id: 'com.dogfood.approval-restore-prior-values',
    namespace: 'rstpv',
    version: '0.0.0',
    type: 'app',
    name: 'Approval Restore Prior Values Fixture',
    description: 'Two update-started approval flows, one restoring on a reject and one not.',
  },
  // ADR-0097: the `record-after-update` start nodes need the trigger capability.
  requires: ['automation', 'triggers'],
  objects: [sheet(RESTORING, 'Restoring Sheet'), sheet(KEEPING, 'Keeping Sheet')],
  flows: [approvalFlow(RESTORING, undefined), approvalFlow(KEEPING, false)],
});

const crud = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false };

/** Everyone's baseline: create, read and edit on both objects. */
const baselineSet: PermissionSet = PermissionSetSchema.parse({
  name: 'rstpv_baseline',
  label: 'Restore Prior Values Baseline — both fixture objects',
  objects: { [RESTORING]: crud, [KEEPING]: crud },
});

describe('restorePriorValues on a record-update approval, through the REST door (ADR-0054, #40399)', () => {
  it(
    'a reject puts the record back to its values before the save; `restorePriorValues: false` keeps the proposed values',
    async () => {
      const stack = await bootStack(restoreStack as unknown as Parameters<typeof bootStack>[0], {
        automation: true,
        security: new SecurityPlugin({
          defaultPermissionSets: [...securityDefaultPermissionSets, baselineSet],
          fallbackPermissionSet: baselineSet.name,
        }),
        extraPlugins: [new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin()],
      });
      try {
        const ql: any = await stack.kernel.getServiceAsync('objectql');
        const submitterToken = await stack.signUp(SUBMITTER);
        const approverToken = await stack.signUp(APPROVER);

        /** A record created at `{ amount: 100, note: 'first' }`, then edited: the edit starts the approval. */
        const proposeOn = async (object: string) => {
          const created = await stack.apiAs(submitterToken, 'POST', `/data/${object}`, { name: `${object} one`, amount: 100, note: 'first' });
          expect(created.status, await created.clone().text()).toBe(201);
          const body = (await created.json()) as { id?: string; record?: { id?: string }; data?: { id?: string } };
          const id = String(body.id ?? body.record?.id ?? body.data?.id ?? '');
          // A create starts no run: the flow is bound to an update.
          expect(await ql.find('sys_approval_request', { where: { object_name: object, record_id: id }, ...SYS })).toEqual([]);
          const edited = await stack.apiAs(submitterToken, 'PATCH', `/data/${object}/${id}`, { amount: 900, note: 'proposed' });
          expect(edited.status, await edited.clone().text()).toBe(200);
          const [request] = await ql.find('sys_approval_request', {
            where: { object_name: object, record_id: id, status: 'pending' }, ...SYS,
          });
          expect(request, `the edit of ${object} opened a pending request`).toBeTruthy();
          return { id, requestId: String(request.id) };
        };
        const readBack = async (object: string, id: string) => {
          const res = await stack.apiAs(submitterToken, 'GET', `/data/${object}/${id}`);
          expect(res.status, await res.clone().text()).toBe(200);
          const body = (await res.json()) as Record<string, any>;
          const row = body.record ?? body.data ?? body;
          return { amount: row.amount, note: row.note };
        };
        const reject = async (requestId: string) => {
          const res = await stack.apiAs(approverToken, 'POST', `/approvals/requests/${requestId}/reject`, { comment: 'no' });
          expect(res.status, await res.clone().text()).toBe(200);
          return (await res.json()) as any;
        };
        const restoreRows = async (requestId: string) =>
          ql.find('sys_approval_action', { where: { request_id: requestId, action: 'restore' }, ...SYS });

        // ⭐ 1 — on by default: the reject puts back the values before the edit.
        const restoring = await proposeOn(RESTORING);
        expect(await readBack(RESTORING, restoring.id)).toEqual({ amount: 900, note: 'proposed' });
        const answer = await reject(restoring.requestId);
        const restore = answer?.data?.restore ?? answer?.restore;
        expect(restore?.status, JSON.stringify(answer)).toBe('restored');
        expect([...(restore?.restored ?? [])].sort()).toEqual(['amount', 'note']);
        expect(await readBack(RESTORING, restoring.id)).toEqual({ amount: 100, note: 'first' });
        const rows = await restoreRows(restoring.requestId);
        expect(rows).toHaveLength(1);
        expect(rows[0].actor_id ?? null).toBeNull();
        // The restore is the approval's own write: it opened no second request.
        expect(await ql.find('sys_approval_request', {
          where: { object_name: RESTORING, record_id: restoring.id, status: 'pending' }, ...SYS,
        })).toEqual([]);

        // ⭐ 2 — `restorePriorValues: false`: the proposed values stay.
        const keeping = await proposeOn(KEEPING);
        const kept = await reject(keeping.requestId);
        expect(kept?.data?.restore ?? kept?.restore, JSON.stringify(kept)).toBeUndefined();
        expect(await readBack(KEEPING, keeping.id)).toEqual({ amount: 900, note: 'proposed' });
        expect(await restoreRows(keeping.requestId)).toEqual([]);
      } finally {
        await stack.stop();
      }
    },
    120_000,
  );
});
