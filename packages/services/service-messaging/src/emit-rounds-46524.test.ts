// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46524] What one `emit` through the durable outbox asks the store.
 *
 *  - A delivery of an event `emit` has just written cannot be stored yet, so
 *    its insert is not preceded by a look for it. A repeated
 *    `(recipient, channel)` pair, an outbox without that door, and a repeated
 *    emit keep theirs.
 *  - The preference rows of the event's topic and of `*` are one read.
 *
 * On a real `ObjectQL` over `SqlDriver` (better-sqlite3), so the unique index
 * and the `$or` are the ones the product runs.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SysNotification } from '@objectstack/platform-objects';
import { MessagingService } from './messaging-service.js';
import { createInboxChannel } from './inbox-channel.js';
import type { INotificationOutbox } from './outbox.js';
import type { MessagingChannel } from './channel.js';
import { DELIVERY_OBJECT, SqlNotificationOutbox } from './sql-outbox.js';
import { NotificationDelivery, NotificationPreference } from './objects/index.js';
import { PreferenceResolver, setPreferencePageSizeForTests } from './preference-resolver.js';
import { installMemberships } from './default-organization.testkit.js';

const SYSTEM = { context: { isSystem: true } as ExecutionContext };
const PREFERENCE = 'sys_notification_preference';
const ORG = 'org_a';
const SYS_ORGANIZATION = { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' } } };
const SYS_USER = { name: 'sys_user', label: 'User', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' }, email: { type: 'text', label: 'Email' } } };
const silent: any = { info() {}, warn() {}, error() {}, debug() {}, child: () => silent };

let current: ObjectQL | undefined;
afterEach(async () => {
  try { await current?.destroy(); } catch { /* noop */ }
  current = undefined;
});

async function boot() {
  const engine = new ObjectQL({ logger: silent });
  current = engine;
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  await engine.init();
  for (const def of [SYS_ORGANIZATION, SYS_USER, SysNotification, NotificationDelivery, NotificationPreference]) {
    engine.registry.registerObject(def as any, '@objectstack/service-messaging');
  }
  await engine.syncSchemas();
  engine.setTenancyPostureProvider(() => 'isolated');
  await engine.insert('sys_organization', { id: ORG, name: ORG }, SYSTEM);
  for (const id of ['u1', 'u2']) await engine.insert('sys_user', { id, name: id }, SYSTEM);
  await installMemberships(engine as never, ['u1', 'u2'], ORG);

  /** `find` / `findOne` / `insert` calls that reached the engine, as `verb:object`. */
  const calls: string[] = [];
  const data = new Proxy(engine, {
    get(target, key) {
      const value = (target as any)[key];
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        if (key === 'find' || key === 'findOne' || key === 'insert') calls.push(`${key}:${String(args[0])}`);
        return value.apply(target, args);
      };
    },
  }) as any;
  const on = (object: string) => calls.filter((call) => call.endsWith(`:${object}`));
  const service = (outbox: INotificationOutbox = new SqlNotificationOutbox(data, { partitionCount: 1 })) => {
    const messaging = new MessagingService({ logger: silent, getData: () => data, outbox });
    messaging.registerChannel(createInboxChannel({ getData: () => data }));
    messaging.registerChannel({ id: 'email', send: async () => ({ ok: true }) } as unknown as MessagingChannel);
    return messaging;
  };
  const deliveries = async () => ((await engine.find(DELIVERY_OBJECT, {}, SYSTEM)) as Array<Record<string, unknown>>);
  return { engine, data, calls, on, service, deliveries };
}

const EMIT = { topic: 'lead.converted', audience: ['u1', 'u2'], channels: ['inbox', 'email'], payload: { title: 'Converted' }, organizationId: ORG };

describe('[#46524] deliveries of an event just written', () => {
  it('are inserted without a look first: one call each', async () => {
    const { on, service, deliveries } = await boot();
    const result = await service().emit(EMIT);
    expect(result.enqueued).toBe(4);
    expect(on(DELIVERY_OBJECT)).toEqual(Array(4).fill(`insert:${DELIVERY_OBJECT}`));
    const rows = await deliveries();
    expect(rows.map((row) => `${row.recipient_id}/${row.channel}`).sort()).toEqual(['u1/email', 'u1/inbox', 'u2/email', 'u2/inbox']);
    expect(new Set(result.deliveries.map((d) => d.externalId))).toEqual(new Set(rows.map((row) => row.id)));
  });

  it('a channel named twice is looked up the second time and stores one row', async () => {
    const { on, service, deliveries } = await boot();
    const result = await service().emit({ ...EMIT, audience: ['u1'], channels: ['inbox', 'inbox'] });
    const rows = await deliveries();
    expect(rows).toHaveLength(1);
    expect(result.deliveries.every((d) => d.ok && d.externalId === rows[0]!.id)).toBe(true);
    const calls = on(DELIVERY_OBJECT);
    expect(calls[0]).toBe(`insert:${DELIVERY_OBJECT}`);
    expect(calls.filter((call) => call.startsWith('insert'))).toHaveLength(1);
  });

  it('the same event emitted again under its dedup key adds no delivery', async () => {
    const { service, deliveries } = await boot();
    const messaging = service();
    const first = await messaging.emit({ ...EMIT, dedupKey: 'lead:1' });
    const again = await messaging.emit({ ...EMIT, dedupKey: 'lead:1' });
    expect(again).toMatchObject({ deduped: true, notificationId: first.notificationId, enqueued: 0 });
    expect(await deliveries()).toHaveLength(4);
  });

  it('an outbox without that door is asked through `enqueue`', async () => {
    const { data, service } = await boot();
    const real = new SqlNotificationOutbox(data, { partitionCount: 1 });
    const asked: string[] = [];
    const plain = { enqueue: (input: any) => { asked.push(`${input.recipientId}/${input.channel}`); return real.enqueue(input); } } as unknown as INotificationOutbox;
    expect((await service(plain).emit(EMIT)).enqueued).toBe(4);
    expect(asked).toEqual(['u1/inbox', 'u1/email', 'u2/inbox', 'u2/email']);
  });

  it('a delivery that is stored after all is answered its own id, from either door', async () => {
    const { data, deliveries } = await boot();
    const outbox = new SqlNotificationOutbox(data, { partitionCount: 1 });
    const input = { notificationId: 'n_1', recipientId: 'u1', channel: 'inbox', payload: {}, organizationId: ORG };
    const id = await outbox.enqueueNew(input);
    expect(await outbox.enqueueNew(input)).toBe(id);
    expect(await outbox.enqueue(input)).toBe(id);
    expect(await deliveries()).toHaveLength(1);
  });
});

describe('[#46524] the preference rows of an emit', () => {
  const preference = (engine: ObjectQL, row: Record<string, unknown>, organization = ORG) =>
    engine.insert(PREFERENCE, { enabled: false, ...row }, { context: { isSystem: true, tenantId: organization } as ExecutionContext });

  it('are one read, and a row of the topic and a row of `*` both decide', async () => {
    const { engine, on, service, deliveries } = await boot();
    await preference(engine, { user_id: 'u1', topic: 'lead.converted', channel: 'email' });
    await preference(engine, { user_id: 'u2', topic: '*', channel: 'inbox' });
    await preference(engine, { user_id: 'u2', topic: 'lead.lost', channel: 'email' });
    await service().emit(EMIT);
    expect(on(PREFERENCE)).toEqual([`find:${PREFERENCE}`]);
    expect((await deliveries()).map((row) => `${row.recipient_id}/${row.channel}`).sort()).toEqual(['u1/inbox', 'u2/email']);
  });

  it('are read to the end over several pages, and another organization\'s row is not among them', async () => {
    const { engine, data } = await boot();
    await engine.insert('sys_organization', { id: 'org_b', name: 'org_b' }, SYSTEM);
    // Ids interleave the two topics, so each page of two holds rows of both.
    await preference(engine, { id: 'p1', user_id: 'u2', topic: 'lead.converted', channel: 'inbox' });
    await preference(engine, { id: 'p2', user_id: 'u2', topic: '*', channel: 'email' });
    await preference(engine, { id: 'p3', user_id: 'u2', topic: 'lead.converted', channel: 'sms' });
    await preference(engine, { id: 'p4', topic: '*', channel: 'sms' });
    await preference(engine, { id: 'p5', user_id: 'u1', topic: 'lead.converted', channel: 'email' });
    await preference(engine, { id: 'p6', user_id: 'u1', topic: 'lead.converted', channel: 'inbox' }, 'org_b');
    const resolver = new PreferenceResolver({ getData: () => data, logger: silent });
    setPreferencePageSizeForTests(resolver, 2);
    expect(await resolver.filter(['u1'], ['inbox', 'email', 'sms'], { topic: 'lead.converted', organizationId: ORG }))
      .toEqual([{ recipient: 'u1', channels: ['inbox'] }]);
  });

  it('an emit on the `*` topic itself reads that topic alone', async () => {
    const wheres: unknown[] = [];
    const data = { find: async (_object: string, query: any) => { wheres.push(query.where); return []; } } as any;
    await new PreferenceResolver({ getData: () => data, logger: silent }).filter(['u1'], ['inbox'], { topic: '*', organizationId: ORG });
    expect(wheres).toEqual([{ organization_id: ORG, topic: '*' }]);
  });
});
