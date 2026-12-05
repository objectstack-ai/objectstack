// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// An assignment rule picks who owns a new record; a flow tells that person.
//
// The platform does not tell the person an assignment rule hands a record to:
// the rule writes `owner_id` and `queue` and nothing else (ADR-0142 D5), and
// who is told, in what words and on which channel is the organization's policy,
// written as a flow. This file proves the two features work together on a
// booted stack, the way an organization sets them up:
//
//  - the organization's own queue (`sys_queue` + `sys_queue_member`) and its
//    own round-robin assignment rule (`sys_assignment_rule`), all three
//    written by the administrator through the data door Setup uses;
//  - a record-change flow on the object's creation whose start condition is
//    "there is an owner, and the owner is not the person who created it", and
//    whose one step notifies `record.owner_id` on the inbox channel.
//
// Pinned, per writer:
//
//  1. A public-form submission (no owner, no queue) is routed by the rule to
//     one member of the queue, and that member gets exactly one inbox message
//     for that record; the other member gets none. A second submission goes to
//     the other member (round robin), who in turn gets exactly one. This also
//     runs the premise that an after-create flow sees the owner the rule wrote
//     before the insert.
//  2. A signed-in writer's create through the data door is owned by the writer
//     (the owner-anchor stamp, ADR-0142 D5: "a middleware-stamped owner is the
//     acting user's own record"), so the rule never runs and no member is
//     picked. The flow's condition skips it: nobody is told, the writer
//     included, and the round-robin cursor does not move.
//
// Messaging runs with reliable delivery OFF so the inbox row is written inside
// the notify step: once the create answers, the count is final, and "exactly
// one" is a count rather than a race with a background dispatcher.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { MessagingServicePlugin, INBOX_OBJECT } from '@objectstack/service-messaging';
import { defineForm, defineStack, defineView, defineFlow } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { definePermissionSet } from '@objectstack/spec/security';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';

const SYS = { context: { isSystem: true } } as const;
const OBJECT = 'rrn_repair';
const QUEUE = 'rrn_repair_team';
const RULE = 'rrn_repair_round_robin';
const FLOW = 'rrn_repair_tell_owner';
const TOPIC = 'rrn.repair.assigned';
const FORM_SLUG = 'rrn-repair-intake';

const Repair = ObjectSchema.create({
  name: OBJECT,
  label: 'Repair request',
  pluralLabel: 'Repair requests',
  sharingModel: 'private',
  fields: { name: Field.text({ label: 'Subject', required: true }) },
});

/** Every signed-in member may create repair requests (and read their own). */
const RepairMember = definePermissionSet({
  name: 'rrn_member',
  label: 'Repair member',
  isDefault: true,
  objects: { [OBJECT]: { allowRead: true, allowCreate: true, allowEdit: true } },
});

const RepairViews = defineView({
  list: { label: 'Repair requests', type: 'grid', data: { provider: 'object', object: OBJECT }, columns: [{ field: 'name' }] },
});

/** The public intake form: anyone with the link files a repair request, with no owner. */
const RepairIntake = defineForm({
  name: `${OBJECT}.intake`,
  object: OBJECT,
  type: 'simple',
  sections: [{ name: 'intake', label: 'Intake', columns: 1, fields: [{ field: 'name', required: true }] }],
  sharing: { enabled: true, allowAnonymous: true, publicLink: `/forms/${FORM_SLUG}` },
});

/**
 * The recipe: on create, when there is an owner and it is not the person who
 * created the record, tell the owner. The second half keeps a person from being
 * told about a record they filed for themselves.
 */
const TellOwner = defineFlow({
  name: FLOW,
  label: 'Tell the owner of a new repair request',
  description: 'Notifies the owner an assignment rule picked when a repair request is created.',
  type: 'autolaunched',
  status: 'active',
  nodes: [
    {
      id: 'start',
      type: 'start',
      label: 'On create',
      config: {
        objectName: OBJECT,
        triggerType: 'record-after-create',
        condition: '!isBlank(record.owner_id) && record.owner_id != record.created_by',
      },
    },
    {
      id: 'tell_owner',
      type: 'notify',
      label: 'Tell the owner',
      config: {
        topic: TOPIC,
        recipients: [{ dialect: 'cel', source: 'record.owner_id' }],
        channels: ['inbox'],
        title: 'New repair request: {{ record.name }}',
        message: 'A repair request was assigned to you: "{{ record.name }}".',
        actionUrl: `/${OBJECT}/{{ record.id }}`,
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'tell_owner' },
    { id: 'e2', source: 'tell_owner', target: 'end' },
  ],
});

const fixtureStack = defineStack({
  manifest: {
    id: 'com.dogfood.assignment-rule-flow-notifies-owner',
    namespace: 'rrn',
    version: '0.0.0',
    type: 'app',
    name: 'Assignment Rule Notifies Owner Fixture',
    description: 'An organization round-robin rule picks the owner; a record-change flow tells the owner.',
  },
  // ADR-0097: the `record-after-create` start node needs the trigger pair declared.
  requires: ['automation', 'triggers'],
  objects: [Repair],
  views: [RepairViews],
  forms: [RepairIntake],
  flows: [TellOwner],
  permissions: [RepairMember],
} as any);

let stack: VerifyStack;
let ql: IObjectQLEngine;
let adminToken: string;
let writerToken: string;
let writerId: string;
let memberIds: string[];

/** One authored row through the data door, as the administrator: 201, or the door's answer in the failure. */
async function authorAsAdmin(object: string, row: Record<string, unknown>): Promise<void> {
  const res = await stack.apiAs(adminToken, 'POST', `/data/${object}`, row);
  expect(res.status, `${object}: ${await res.clone().text()}`).toBe(201);
}

async function submitForm(name: string): Promise<string> {
  const res = await stack.api(`/forms/${FORM_SLUG}/submit`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  const text = await res.text();
  expect(res.status, text).toBe(201);
  const id = (JSON.parse(text) as { id?: unknown }).id;
  expect(typeof id, text).toBe('string');
  return id as string;
}

async function stored(id: string): Promise<Record<string, unknown>> {
  const rows = (await ql.find(OBJECT, { where: { id }, limit: 2, ...SYS })) as Array<Record<string, unknown>>;
  expect(rows, `exactly one ${OBJECT} row under ${id}`).toHaveLength(1);
  return rows[0];
}

/** The inbox messages the flow wrote for one record, by recipient. */
async function noticesFor(id: string): Promise<Array<Record<string, unknown>>> {
  const rows = (await ql.find(INBOX_OBJECT, { where: { topic: TOPIC }, limit: 500, ...SYS })) as Array<Record<string, unknown>>;
  return rows.filter((r) => r.action_url === `/${OBJECT}/${id}`);
}

/** The round-robin cursor rows of the rule (one per entry and organization). */
async function cursorRows(): Promise<Array<Record<string, unknown>>> {
  return (await ql.find('sys_assignment_cursor', { limit: 50, ...SYS })) as Array<Record<string, unknown>>;
}

beforeAll(async () => {
  stack = await bootStack(fixtureStack, {
    automation: true,
    extraPlugins: [new RecordChangeTriggerPlugin(), new MessagingServicePlugin({ reliableDelivery: false })],
  });
  ql = stack.kernel.getService<IObjectQLEngine>('objectql');
  adminToken = await stack.signIn();

  // Two engineers staff the queue; a third person only files requests.
  memberIds = [];
  for (const email of ['rrn-engineer-a@example.test', 'rrn-engineer-b@example.test']) {
    const token = await stack.signUp(email);
    memberIds.push(String((await stack.contextFor(token)).userId));
  }
  writerToken = await stack.signUp('rrn-writer@example.test');
  writerId = String((await stack.contextFor(writerToken)).userId);

  // The organization's own queue, its members and its round-robin rule —
  // authored through the data door, where the rule's save-time guard runs,
  // each naming the organization the administrator is signed in to.
  const organization_id = String((await stack.contextFor(adminToken)).tenantId ?? '');
  expect(organization_id, 'the administrator is bound to the default organization').not.toBe('');
  await authorAsAdmin('sys_queue', { name: QUEUE, label: 'Repair team', organization_id });
  for (const id of memberIds) {
    await authorAsAdmin('sys_queue_member', { queue: QUEUE, recipient_type: 'user', recipient_id: id, organization_id });
  }
  await authorAsAdmin('sys_assignment_rule', {
    organization_id,
    name: RULE,
    label: 'Repair requests to the repair team',
    object_name: OBJECT,
    recipient_type: 'queue',
    recipient_id: QUEUE,
    strategy: 'round_robin',
    active: true,
  });
}, 180_000);

afterAll(async () => {
  await stack?.stop();
});

describe('a public-form submission: the rule picks a member, and the flow tells exactly that member once', () => {
  it('two submissions go to the two members in turn, each told exactly once, the other not at all', async () => {
    const picked: string[] = [];
    for (const name of ['rrn: the boiler is leaking', 'rrn: the lift is stuck']) {
      const id = await submitForm(name);
      const row = await stored(id);
      expect(row.queue, 'the rule routed the row into the queue').toBe(QUEUE);
      const owner = String(row.owner_id ?? '');
      expect(memberIds, `the rule picked a member of the queue (owner ${owner || 'none'})`).toContain(owner);
      picked.push(owner);

      const notices = await noticesFor(id);
      expect(
        notices.map((n) => n.user_id),
        'exactly one inbox message for this record, to the member the rule picked',
      ).toEqual([owner]);
      expect(notices[0].title).toBe(`New repair request: ${name}`);
    }
    expect(new Set(picked).size, `round robin: two submissions, two different members (${picked.join(', ')})`).toBe(2);
    expect(await cursorRows(), 'the rule kept its round-robin cursor').not.toHaveLength(0);
  });
});

describe('a signed-in writer: the record is the writer\'s own, the rule leaves it alone, and nobody is told', () => {
  it('the data-door create is owned by the writer, no member is picked, and no inbox message is written', async () => {
    const before = JSON.stringify(await cursorRows());
    const res = await stack.apiAs(writerToken, 'POST', `/data/${OBJECT}`, { name: 'rrn: filed by a signed-in writer' });
    const text = await res.clone().text();
    expect(res.status, text).toBe(201);
    const body = (await res.json()) as { id?: unknown; data?: { id?: unknown } };
    const id = String(body.id ?? body.data?.id ?? '');
    expect(id, text).not.toBe('');

    const row = await stored(id);
    expect(row.owner_id, 'the owner-anchor stamp made the writer the owner').toBe(writerId);
    expect(row.queue ?? null, 'the rule did not route the row').toBeNull();
    expect(JSON.stringify(await cursorRows()), 'the round-robin cursor did not move').toBe(before);
    expect(await noticesFor(id), 'nobody is told about a record its owner filed').toEqual([]);
  });

  it('control: the flow is bound and live — a later public-form submission is still told to its picked member', async () => {
    const id = await submitForm('rrn: control after the signed-in writer');
    const owner = String((await stored(id)).owner_id ?? '');
    expect(memberIds).toContain(owner);
    expect((await noticesFor(id)).map((n) => n.user_id)).toEqual([owner]);
  });
});
