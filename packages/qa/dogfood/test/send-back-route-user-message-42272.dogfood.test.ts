// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#42272] Send back is offered only where the flow takes it, and the send-back
// route's refusal speaks to the approver, on a real boot over HTTP.
//
// A flow whose approval node has only `approve` and `reject` out-edges serves
// its approver `viewer.can_send_back: false`, and `POST
// /approvals/requests/:id/revise` there answers 400 with `VALIDATION_FAILED`
// as its code (ADR-0112), the English developer sentence kept as the message,
// and a `userMessage` in the caller's language (`Accept-Language`).
// CONTROL: a flow with a `revise` edge into an `approval_revise` node serves
// `can_send_back: true` and the same route takes the send-back.
//
// The route lives in `@objectstack/rest`, which `plugin-approvals` does not
// depend on, so this end-to-end pin sits here; the service-level cases are in
// `plugin-approvals/src/approval-revise.test.ts`.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { defineStack, defineFlow } from '@objectstack/spec';

const PLAIN = 'qasb_plain';
const REVISABLE = 'qasb_revisable';
/** The seeded platform administrator: the submitter and the one approver. */
const ADMIN = 'admin@objectos.ai';
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };

const sheet = (name: string) => ({
  name, label: name, sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' } },
});

/** One approval step on insert of `object`; with `revise`, a revise window too. */
const approvalFlow = (object: string, revise: boolean) => defineFlow({
  name: `${object}_flow`, label: `${object} approval`, type: 'autolaunched', status: 'active',
  nodes: [
    { id: 'start', type: 'start', label: 'On Create', config: { objectName: object, triggerType: 'record-after-create' } },
    { id: 'gate', type: 'approval', label: 'Gate', config: { approvers: [{ type: 'user', value: ADMIN }], behavior: 'first_response' } },
    ...(revise ? [{ id: 'rework', type: 'approval_revise', label: 'Awaiting Revision' }] : []),
    { id: 'approved', type: 'end', label: 'Approved' },
    { id: 'rejected', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'gate' },
    { id: 'e2', source: 'gate', target: 'approved', label: 'approve' },
    { id: 'e3', source: 'gate', target: 'rejected', label: 'reject' },
    ...(revise ? [
      { id: 'e4', source: 'gate', target: 'rework', label: 'revise' },
      { id: 'e5', source: 'rework', target: 'gate', label: 'resubmit', type: 'back' },
    ] : []),
  ],
} as never);

const host = defineStack({
  manifest: { id: 'com.qa.sendback', namespace: 'qasb', name: 'qa_send_back', version: '1.0.0', type: 'app' },
  requires: ['automation', 'triggers'],
  objects: [sheet(PLAIN), sheet(REVISABLE)],
  flows: [approvalFlow(PLAIN, false), approvalFlow(REVISABLE, true)],
} as never);

describe('send-back is offered only where the flow takes it, and its route refusal carries a userMessage (#42272)', () => {
  let stack: VerifyStack;
  let admin: string;
  let ql: any;

  const call = async (method: string, path: string, body?: unknown, locale?: string) => {
    const res = await stack.api(path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${admin}`,
        ...(locale ? { 'Accept-Language': locale } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : {}) as any };
  };
  /** Open one pending request: a row whose insert starts `object`'s flow. */
  const open = async (object: string, name: string) => {
    const created = await call('POST', `/data/${object}`, { name });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const recordId = String(created.body?.id ?? created.body?.record?.id ?? created.body?.data?.id ?? '');
    const [request] = await ql.find('sys_approval_request', {
      where: { object_name: object, record_id: recordId, status: 'pending' }, context: SYSTEM_CTX,
    });
    expect(request, `${object}'s flow opened a pending request`).toBeTruthy();
    return String(request.id);
  };
  const stored = async (id: string) => (await ql.find('sys_approval_request', { where: { id }, context: SYSTEM_CTX }))[0];

  beforeAll(async () => {
    stack = await bootStack(host as never, {
      automation: true,
      extraPlugins: [new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin()],
    });
    admin = await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
  }, 300_000);

  afterAll(async () => {
    await stack?.stop().catch(() => undefined);
  });

  it('a flow with no revise edge: the approver is served can_send_back false, and the route refuses with VALIDATION_FAILED and a userMessage in the caller\'s language', async () => {
    const id = await open(PLAIN, 'plain');

    const read = await call('GET', `/approvals/requests/${id}`);
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    expect(read.body.viewer?.can_act).toBe(true);
    expect(read.body.viewer?.can_send_back).toBe(false);

    const zh = await call('POST', `/approvals/requests/${id}/revise`, { comment: 'please fix' }, 'zh-CN');
    const zhError = typeof zh.body?.error === 'object' && zh.body.error ? zh.body.error : zh.body;
    expect(zh.status, JSON.stringify(zh.body)).toBe(400);
    expect(zhError.code ?? zh.body.code).toBe('VALIDATION_FAILED');
    expect(zh.body.userMessage ?? zhError.userMessage).toBe('此审批步骤不支持退回修改。请批准或驳回。');
    expect(JSON.stringify(zh.body)).toContain("has no 'revise' out-edge");

    const en = await call('POST', `/approvals/requests/${id}/revise`, { comment: 'please fix' }, 'en');
    const enError = typeof en.body?.error === 'object' && en.body.error ? en.body.error : en.body;
    expect(en.status, JSON.stringify(en.body)).toBe(400);
    expect(enError.code ?? en.body.code).toBe('VALIDATION_FAILED');
    expect(en.body.userMessage ?? enError.userMessage)
      .toBe('This approval step cannot be sent back for revision. Approve or reject it instead.');

    expect((await stored(id)).status, 'the refusal changed nothing').toBe('pending');
  });

  it('CONTROL: a flow with a revise window serves can_send_back true and the route takes the send-back', async () => {
    const id = await open(REVISABLE, 'revisable');

    const read = await call('GET', `/approvals/requests/${id}`);
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    expect(read.body.viewer?.can_send_back).toBe(true);

    const sent = await call('POST', `/approvals/requests/${id}/revise`, { comment: 'please fix' }, 'zh-CN');
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect((await stored(id)).status).toBe('returned');
  });
});
