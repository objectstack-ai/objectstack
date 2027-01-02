// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47724] The `approval_reassign` flow step moves a request only where the
 * run itself can reach it.
 *
 * The whole stack over HTTP under the `isolated` posture, with two
 * organizations founded through the product's own doors. A flow that runs as
 * the system is started by a person, who creates an order that names a record
 * by id. Where the run cannot reach that record, the step answers
 * what it answers for a record that does not exist, whatever `from` and `to`
 * name, and writes nothing. In the record's own organization, and for a run
 * that nobody started, it moves the request.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { defineFlow, defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const SHEET = 'reach_sheet';
/** Names a record whose approval is to move. */
const ORDER = 'reach_order';
const SYS = { context: { isSystem: true } } as const;
const OWNER_A = 'reach-owner-a@verify.test';
const APPROVER = 'reach-approver@verify.test';
const NEXT = 'reach-next@verify.test';
const OWNER_B = 'reach-owner-b@verify.test';

const cel = (source: string) => ({ dialect: 'cel' as const, source });

/** A system flow with one reassign step on the record an order names, which writes the step's answer onto the order. */
const moving = (name: string, condition: string, from?: unknown) => defineFlow({
  name, label: name, type: 'autolaunched', status: 'active', runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'On Create', config: { objectName: ORDER, triggerType: 'record-after-create', condition } },
    { id: 'hand', type: 'approval_reassign', label: 'Hand over', config: { to: cel('record.next'), ...(from ? { from } : {}), objectName: SHEET, recordId: cel('record.target') } },
    { id: 'tell', type: 'update_record', label: 'Tell', config: { objectName: ORDER, filter: { id: cel('record.id') }, fields: { answer: cel('vars.hand.reassigned ? "moved" : vars.hand.reason') } } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'hand' }, { id: 'e2', source: 'hand', target: 'tell' }, { id: 'e3', source: 'tell', target: 'end' }],
} as never);
const text = (label: string) => Field.text({ label });

const app = defineStack({
  manifest: { id: 'com.dogfood.approval-reassign-step-reach', namespace: 'reach', version: '0.0.0', type: 'app', name: 'Reassign Step Reach Fixture' },
  requires: ['automation', 'triggers'],
  objects: [
    ObjectSchema.create({ name: SHEET, label: 'Sheet', pluralLabel: 'Sheets', sharingModel: 'private', fields: { name: Field.text({ label: 'Name', required: true }) } }),
    ObjectSchema.create({
      name: ORDER, label: 'Order', pluralLabel: 'Orders', sharingModel: 'private',
      fields: { name: text('Name'), target: text('Target'), whose: text('Whose'), next: text('Next'), answer: text('Answer') },
    }),
  ],
  flows: [
    defineFlow({
      name: 'reach_ask', label: 'Ask', type: 'autolaunched', status: 'active',
      nodes: [
        { id: 'start', type: 'start', label: 'On Create', config: { objectName: SHEET, triggerType: 'record-after-create' } },
        { id: 'gate', type: 'approval', label: 'Gate', config: { approvers: [{ type: 'user', value: APPROVER }], behavior: 'first_response' } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'gate' }, { id: 'e2', source: 'gate', target: 'end', label: 'approve' },
        { id: 'e3', source: 'gate', target: 'end', label: 'reject' },
      ],
    }),
    moving('reach_move', 'record.whose != null', cel('record.whose')),
    moving('reach_move_no_from', 'record.whose == null'),
  ],
});

const baseline = PermissionSetSchema.parse({
  name: 'reach_baseline', label: 'Own rows of the sheet',
  objects: Object.fromEntries([SHEET, ORDER].map((name) => [name, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false }])),
});

describe('the approval_reassign step moves a request only where the run itself can reach it', () => {
  let stack: VerifyStack;
  let ql: any;
  const tokens: Record<string, string> = {};

  const post = async (token: string, path: string, body: unknown) => {
    const res = await stack.apiAs(token, 'POST', path, body);
    return { status: res.status, body: (await res.json().catch(() => undefined)) as any };
  };
  const requestOn = async (recordId: string) =>
    (await ql.find('sys_approval_request', { where: { object_name: SHEET, record_id: recordId }, context: SYS.context }))[0];
  const open = async (token: string) => {
    const created = await post(token, `/data/${SHEET}`, { name: 'Sheet' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const recordId = String(created.body.id ?? created.body.record?.id);
    expect(await requestOn(recordId)).toMatchObject({ status: 'pending' });
    return recordId;
  };
  /** What the step answered on an order with `fields`, created by `token`. */
  const order = async (token: string, fields: Record<string, unknown>) => {
    const { status, body } = await post(token, `/data/${ORDER}`, { name: 'Order', ...fields });
    expect(status, JSON.stringify(body)).toBe(201);
    const id = String(body.id ?? body.record?.id);
    return (await ql.findOne(ORDER, { where: { id }, context: SYS.context }))?.answer;
  };

  beforeAll(async () => {
    stack = await bootStack(app as never, {
      automation: true, multiTenant: 'posture-only',
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, baseline], fallbackPermissionSet: baseline.name }),
      extraPlugins: [new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin()],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    for (const email of [OWNER_A, APPROVER, NEXT, OWNER_B]) tokens[email] = await stack.signUp(email);
    const setActive = async (email: string, organizationId: string) =>
      expect((await post(tokens[email]!, '/auth/organization/set-active', { organizationId })).status).toBe(200);
    const orgs: Record<string, string> = {};
    for (const [email, slug] of [[OWNER_A, 'reach-a'], [OWNER_B, 'reach-b']] as const) {
      orgs[slug] = String((await post(tokens[email]!, '/auth/organization/create', { name: slug, slug })).body.id);
      await setActive(email, orgs[slug]!);
    }
    for (const email of [APPROVER, NEXT]) {
      const user = await ql.findOne('sys_user', { where: { email }, context: SYS.context });
      await ql.insert('sys_member', { user_id: user.id, organization_id: orgs['reach-a'], role: 'member' }, SYS);
      await setActive(email, orgs['reach-a']!);
    }
    const tenancy = await stack.kernel.getServiceAsync<{ posture: string; degraded: boolean }>('tenancy');
    expect(tenancy).toMatchObject({ posture: 'isolated', degraded: false });
  }, 180_000);

  afterAll(async () => { await stack?.stop(); });

  it('answers a record it cannot reach as one that does not exist, and writes nothing', async () => {
    const target = await open(tokens[OWNER_A]!);
    const before = await requestOn(target);
    const orders = [
      { whose: APPROVER, next: NEXT }, { whose: NEXT, next: NEXT }, { whose: APPROVER, next: APPROVER },
      { whose: APPROVER, next: 'nobody@verify.test' }, { next: NEXT },
    ];
    for (const fields of orders) {
      const label = JSON.stringify(fields);
      expect(await order(tokens[OWNER_B]!, { ...fields, target }), label).toBe('no_pending_request');
      expect(await order(tokens[OWNER_B]!, { ...fields, target: 'no-such-record' }), label).toBe('no_pending_request');
    }
    expect(await requestOn(target)).toEqual(before);
    expect(await ql.find('sys_approval_action', { where: { request_id: before.id, action: 'reassign' }, context: SYS.context })).toEqual([]);
  }, 60_000);

  it('moves the request for a person of its organization, and for a run that nobody started', async () => {
    const mine = await open(tokens[OWNER_A]!);
    expect(await order(tokens[OWNER_A]!, { whose: APPROVER, next: NEXT, target: mine })).toBe('moved');
    const unattended = await open(tokens[OWNER_A]!);
    const automation: any = await stack.kernel.getServiceAsync('automation');
    await automation.execute('reach_move', { object: ORDER, record: { id: 'no-such-order', whose: APPROVER, next: NEXT, target: unattended } });
    for (const id of [mine, unattended]) {
      const request = await requestOn(id);
      const [move] = await ql.find('sys_approval_action', { where: { request_id: request.id, action: 'reassign' }, context: SYS.context });
      expect(request.pending_approvers).toBe(move.reassign_to);
      expect(move.reassign_to).not.toBe(move.reassign_from);
    }
  }, 60_000);
});
