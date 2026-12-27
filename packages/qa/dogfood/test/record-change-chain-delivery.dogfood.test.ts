// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A chain of record-change flows keeps its limit through a delivery queue, in
 * the assembled product. A flow that starts from an inbox message is the next
 * run after the one that sent it, and a flow that starts from a webhook
 * delivery is the next run after the one that wrote the record. At the limit
 * that run is refused and recorded, and the message or the delivery is stored.
 *
 * Reliable delivery is on, so every message goes through the stored queue and
 * its dispatcher. The webhook's flow starts when the dispatcher takes the
 * delivery up, and its receiver answers at once, so each is taken up once.
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { INBOX_OBJECT, MessagingServicePlugin } from '@objectstack/service-messaging';
import { WebhookOutboxPlugin } from '@objectstack/plugin-webhooks';
import { defineFlow, defineStack, defineWebhook } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';

const SYS = { context: { isSystem: true } } as const;
const LIMIT = 16;
/** Stops a chain whose limit does not hold, so that a red run ends. */
const RUNAWAY = 40;

const task = ObjectSchema.create({
  name: 'relay_task', label: 'Task', pluralLabel: 'Tasks', sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name' }), person: Field.text({ label: 'Person' }) },
});

const item = ObjectSchema.create({
  name: 'relay_item', label: 'Item', pluralLabel: 'Items', sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name' }) },
});

const onRecord = (name: string, start: Record<string, unknown>, step: Record<string, unknown>) => defineFlow({
  name, label: name, type: 'record_change', status: 'active', runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: start },
    { id: 'step', label: 'Step', ...step },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'step' }, { id: 'e2', source: 'step', target: 'end' }],
} as never);

/** Tells `person` when a record of `objectName` is created. */
const tellOnCreate = (name: string, objectName: string, person: string) => onRecord(name, { objectName, triggerType: 'record-after-create' }, {
  type: 'notify',
  config: { topic: 'relay.told', recipients: [{ dialect: 'cel', source: person }], channels: ['inbox'], title: 'Told', message: 'Told' },
});

const app = (receiver: string) => defineStack({
  manifest: { id: 'com.dogfood.relay', namespace: 'relay', version: '0.0.0', type: 'app', name: 'Relay' },
  requires: ['automation', 'triggers', 'realtime', 'webhooks'],
  objects: [task, item],
  webhooks: [defineWebhook({ name: 'relay_item_created', label: 'Item created', object: 'relay_item', triggers: ['create'], url: receiver })],
  flows: [
    tellOnCreate('relay_first', 'relay_task', 'record.person'),
    tellOnCreate('relay_next', INBOX_OBJECT, 'record.user_id'),
    onRecord('relay_after_delivery', {
      objectName: 'sys_http_delivery', triggerType: 'record-after-update',
      condition: "record.status == 'in_flight' && previous.status == 'pending'",
    }, { type: 'create_record', config: { objectName: 'relay_item', fields: { name: 'Next' } } }),
  ],
} as never);

interface Data {
  registerHook(event: string, handler: () => void, options: { object: string }): void;
  insert(object: string, row: Record<string, unknown>, options: unknown): Promise<{ id: string }>;
  find(object: string, query: Record<string, unknown>, options: unknown): Promise<Array<{ id: string }>>;
}
interface Runs {
  listRuns(flow: string, options?: { limit?: number }): Promise<Array<{ status: string; error?: unknown }>>;
}

describe('a chain of record-change flows that goes through a delivery queue', () => {
  let stack: VerifyStack;
  let data: Data;
  let automation: Runs;
  let member: string;
  let receiver: Server;

  beforeAll(async () => {
    receiver = createServer((req, res) => { req.resume(); res.end('ok'); });
    await new Promise<void>((resolve) => { receiver.listen(0, '127.0.0.1', resolve); });
    vi.stubEnv('OS_EGRESS_ALLOWED_TARGETS', '127.0.0.1');
    stack = await bootStack(app(`http://127.0.0.1:${(receiver.address() as AddressInfo).port}/relay`), {
      automation: true,
      extraPlugins: [new RecordChangeTriggerPlugin(), new MessagingServicePlugin({ dispatchIntervalMs: 50 }), new WebhookOutboxPlugin()],
    } as never);
    data = stack.kernel.getService<Data>('objectql');
    automation = stack.kernel.getService<Runs>('automation');
    for (const object of [INBOX_OBJECT, 'sys_http_delivery']) {
      let stored = 0;
      data.registerHook('beforeInsert', () => {
        if (++stored > RUNAWAY) throw new Error(`${object}: the chain did not stop`);
      }, { object });
    }
    member = await stack.signUp('member@relay.test');
  }, 120_000);

  afterAll(async () => {
    await stack?.stop();
    vi.unstubAllEnvs();
    receiver?.closeAllConnections();
    receiver?.close();
  });

  const runs = async (flow: string, status: string) =>
    (await automation.listRuns(flow, { limit: 100 })).filter((run) => run.status === status);

  async function refusedRun(flow: string): Promise<string> {
    await vi.waitFor(async () => expect(await runs(flow, 'failed')).not.toHaveLength(0), { timeout: 20_000, interval: 200 });
    return JSON.stringify(await runs(flow, 'failed'));
  }

  it('stops at its limit through notifications, and every message is in the inbox', async () => {
    const person = (await stack.contextFor(member)).userId;

    await data.insert('relay_task', { name: 'Start', person }, SYS);

    expect(await refusedRun('relay_next')).toContain('Record-change chain limit reached');
    // `relay_first` is the first run of the chain, so `relay_next` had the rest.
    expect(await runs('relay_next', 'completed')).toHaveLength(LIMIT - 1);
    expect(await data.find(INBOX_OBJECT, { where: { user_id: person }, limit: 100 }, SYS)).toHaveLength(LIMIT);
  }, 60_000);

  it('stops at its limit through webhook deliveries, and every delivery is stored', async () => {
    const res = await stack.apiAs(await stack.signIn(), 'POST', '/data/relay_item', { name: 'Start' });
    expect(res.status, await res.clone().text()).toBe(201);

    expect(await refusedRun('relay_after_delivery')).toContain('Record-change chain limit reached');
    expect(await runs('relay_after_delivery', 'completed')).toHaveLength(LIMIT);
    // The first delivery is for the administrator's own record; each run's record has one more.
    expect(await data.find('sys_http_delivery', { limit: 100 }, SYS)).toHaveLength(LIMIT + 1);
  }, 60_000);
});
