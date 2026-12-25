// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A queue an app declares reads in the reader's language at every door that
// serves its label, on a real boot:
//
//   - `GET /meta/queue` and `GET /meta/queue/:name`, which the change-owner
//     dialog, the queue pickers and the sharing-rule recipient read;
//   - `GET /approvals/requests`, whose rows name the queue a pending slot was
//     expanded from. That label is recorded in the authored language when the
//     step opens, so the recorded copy is overlaid as the row is read.
//
// CONTROLS: an English reader reads the authored text at each door, and an app
// whose bundle carries no `queues` group answers a Chinese reader the bytes it
// answers an English one.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';

const SYS = { isSystem: true } as const;
const OBJECT = 'dql_contract';
const POSITION = 'dql_counsel';
const QUEUE = 'dql_legal_intake';
const REF = `queue:${QUEUE}`;
const EN = { label: 'Legal intake', description: 'Contracts waiting for a reviewer' };
const ZH = { label: '法务受理队列', description: '等待审核人的合同' };

const stackWith = (translations: unknown[]) => defineStack({
  manifest: {
    id: 'com.dogfood.declared-queue-label',
    namespace: 'dql',
    version: '0.0.0',
    type: 'app',
    name: 'Declared Queue Label Fixture',
    description: 'One declared queue, and one approval step that waits on it.',
  },
  requires: ['automation', 'triggers'],
  objects: [{
    name: OBJECT,
    label: 'Contract',
    sharingModel: 'public_read_write',
    fields: { name: { type: 'text', label: 'Name', required: true } },
  }],
  positions: [{ name: POSITION, label: 'Counsel' }],
  queues: [{ name: QUEUE, ...EN, members: [{ type: 'position', value: POSITION }] }],
  flows: [{
    name: 'dql_contract_review',
    label: 'Contract review',
    type: 'autolaunched',
    status: 'active',
    nodes: [
      { id: 'start', type: 'start', label: 'On create', config: { objectName: OBJECT, triggerType: 'record-after-create' } },
      { id: 'gate', type: 'approval', label: 'Legal', config: { approvers: [{ type: 'queue', value: QUEUE }], behavior: 'first_response' } },
      { id: 'approved', type: 'end', label: 'Approved' },
      { id: 'rejected', type: 'end', label: 'Rejected' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'gate' },
      { id: 'e2', source: 'gate', target: 'approved', label: 'approve' },
      { id: 'e3', source: 'gate', target: 'rejected', label: 'reject' },
    ],
  }],
  translations,
} as never);

/** Boots the fixture, staffs the queue's position and opens one request on it. */
async function bootWith(translations: unknown[]) {
  const stack = await bootStack(stackWith(translations), {
    automation: true,
    extraPlugins: [new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin()],
  });
  const token = await stack.signIn();
  const readText = async (locale: string, path: string): Promise<string> => {
    const res = await stack.api(path, { headers: { Authorization: `Bearer ${token}`, 'Accept-Language': locale } });
    const text = await res.text();
    expect(res.status, `GET ${path}: ${text.slice(0, 300)}`).toBe(200);
    return text;
  };
  const ql: any = await stack.kernel.getServiceAsync('objectql');
  const user = (await ql.find('sys_user', { fields: ['id'], limit: 1, context: SYS }))[0];
  const member = (await ql.find('sys_member', { where: { user_id: user.id }, context: SYS }))[0];
  await ql.insert('sys_user_position', {
    user_id: user.id, position: POSITION, organization_id: member?.organization_id,
  }, { context: SYS });
  const created = await stack.apiAs(token, 'POST', `/data/${OBJECT}`, { name: 'NDA' });
  expect(created.status, await created.clone().text()).toBe(201);
  return { stack, readText, readJson: async (locale: string, path: string) => JSON.parse(await readText(locale, path)) };
}

/** The served queue, whichever envelope the door answers in. */
const queueOf = (body: any): any => {
  const data = body?.data ?? body;
  const items = Array.isArray(data) ? data : data?.items;
  return Array.isArray(items) ? items.find((q: any) => q?.name === QUEUE) : data?.item ?? data;
};

describe('a declared queue\'s label in the reader\'s language', () => {
  let app: Awaited<ReturnType<typeof bootWith>>;
  beforeAll(async () => {
    app = await bootWith([{ 'zh-CN': { queues: { [QUEUE]: ZH } } }]);
  }, 300_000);
  afterAll(async () => { await app?.stack.stop(); });

  for (const [locale, expected] of [['zh-Hans', ZH], ['en-US', EN]] as const) {
    it(`GET /meta/queue, list and item: a ${locale} reader`, async () => {
      expect(queueOf(await app.readJson(locale, '/meta/queue'))).toMatchObject({ name: QUEUE, ...expected });
      expect(queueOf(await app.readJson(locale, `/meta/queue/${QUEUE}`))).toMatchObject({ name: QUEUE, ...expected });
    });

    it(`GET /approvals/requests, list and item: the queue the slot came from, for a ${locale} reader`, async () => {
      const row = (await app.readJson(locale, '/approvals/requests?status=pending')).data[0];
      expect(Object.values(row.pending_approver_origins)).toEqual([[REF]]);
      expect(row.pending_approver_origin_labels).toEqual({ [REF]: expected.label });
      const one = await app.readJson(locale, `/approvals/requests/${row.id}`);
      expect((one.data ?? one).pending_approver_origin_labels).toEqual({ [REF]: expected.label });
    });
  }
});

describe('CONTROL: an app whose bundle carries no `queues` group', () => {
  let app: Awaited<ReturnType<typeof bootWith>>;
  beforeAll(async () => {
    app = await bootWith([{ 'zh-CN': { positions: { [POSITION]: { label: '法务' } } } }]);
  }, 300_000);
  afterAll(async () => { await app?.stack.stop(); });

  it('answers a Chinese reader the bytes it answers an English one, the authored label', async () => {
    for (const path of ['/meta/queue', `/meta/queue/${QUEUE}`]) {
      const zh = await app.readText('zh-Hans', path);
      expect(zh, path).toBe(await app.readText('en-US', path));
      expect(queueOf(JSON.parse(zh))).toMatchObject(EN);
    }
    // The pack is read: the position beside the queue is translated.
    const positions = await app.readText('zh-Hans', '/meta/position');
    expect(positions).toContain('法务');
    const row = (await app.readJson('zh-Hans', '/approvals/requests?status=pending')).data[0];
    expect(row.pending_approver_origin_labels).toEqual({ [REF]: EN.label });
  });
});
