// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A notification from a body reaches the people who hold a position now, and
 * commits or rolls back with the write that runs the body.
 *
 * In composition: a real `ObjectQL` and SQLite driver, the real body runners
 * and sandbox, and the real messaging service with its queue of deliveries.
 */

import '@objectstack/metadata';
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysNotification } from '@objectstack/platform-objects';
import {
  createInboxChannel, DELIVERY_OBJECT, InboxMessage, MessagingService, NotificationDelivery, NotificationPreference, NotificationReceipt, SqlNotificationOutbox,
} from '@objectstack/service-messaging';
import { hookBodyRunnerFactory, jobBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const text = (name: string) => ({ type: 'text', name });
const object = (name: string, fields: string[], datetimes: string[] = []) => ({
  name,
  fields: Object.fromEntries([...fields.map((f) => [f, text(f)]), ...datetimes.map((f) => [f, { type: 'datetime', name: f }])]),
});
const TASK = object('ntd_task', ['title']);
const SYSTEM = { context: { isSystem: true } } as any;
const YESTERDAY = new Date(Date.now() - 86_400_000).toISOString();

describe('ctx.notification.send from a body, over a real engine and messaging service', () => {
  let engine: ObjectQL | null = null;
  let dir: string | null = null;

  afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = null;
    if (dir) { rmSync(dir, { recursive: true, force: true }); dir = null; }
  });

  async function boot(opts: { queue?: boolean } = {}) {
    dir = mkdtempSync(join(tmpdir(), 'os-body-notification-'));
    const people = object('sys_user', ['name', 'email', 'locale'], ['ban_expires']);
    const objects = [
      TASK,
      { ...object('sys_organization', ['name']), managedBy: 'better-auth' },
      { ...people, managedBy: 'better-auth', fields: { ...people.fields, banned: { type: 'boolean', name: 'banned' } } },
      object('sys_member', ['user_id', 'organization_id', 'role']),
      object('sys_user_position', ['user_id', 'position', 'organization_id'], ['valid_from', 'valid_until']),
    ];
    const all = [...objects, SysNotification, NotificationDelivery, NotificationPreference, InboxMessage, NotificationReceipt] as any[];
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
    const e = new ObjectQL();
    engine = e;
    e.registerDriver(driver as any, true);
    await e.init();
    for (const o of all) e.registry.registerObject(o);
    await e.syncSchemas();
    e.setTenancyPostureProvider(() => 'single');
    const knex = (driver as any).knex;
    const put = (table: string, rows: Array<Record<string, unknown>>) => knex(table).insert(rows);
    await put('sys_organization', [{ id: 'org_acme', name: 'Acme' }]);
    await put('sys_user', ['usr_ann', 'usr_kim', 'usr_lee', 'usr_old', 'usr_ban'].map((id) => ({ id, name: id, email: `${id}@acme.test`, banned: id === 'usr_ban' ? 1 : 0 })));
    await put('sys_member', ['usr_ann', 'usr_kim', 'usr_lee', 'usr_old', 'usr_ban'].map((id) => ({ id: `m_${id}`, user_id: id, organization_id: 'org_acme', role: 'member' })));
    await put('sys_user_position', [
      { id: 'p1', user_id: 'usr_kim', position: 'finance_approver', organization_id: 'org_acme' },
      { id: 'p2', user_id: 'usr_lee', position: 'finance_approver', organization_id: 'org_acme' },
      { id: 'p3', user_id: 'usr_old', position: 'finance_approver', organization_id: 'org_acme', valid_until: YESTERDAY },
      { id: 'p4', user_id: 'usr_ban', position: 'finance_approver', organization_id: 'org_acme' },
    ].map((row) => ({ valid_until: null, ...row })));

    const service = new MessagingService({ logger: { info() {}, warn() {}, error() {} }, getData: () => e, mandatoryTopics: ['security.'] } as any);
    service.registerChannel(createInboxChannel({ getData: () => e as any }));
    const mailed: unknown[] = [];
    service.registerChannel({ id: 'email', async send(_ctx: unknown, delivery: unknown) { mailed.push(delivery); return { ok: true }; } } as any);
    if (opts.queue !== false) service.setOutbox(new SqlNotificationOutbox(e as any, { partitionCount: 1 }));
    const options = { ql: e, appId: 'ntd', getService: (name: string) => (name === 'messaging' ? service : undefined) };
    const told = async () => ((await e.find(DELIVERY_OBJECT, {}, SYSTEM)) as any[]).map((d) => d.recipient_id).sort();
    const notices = async () => (await e.find('sys_notification', {}, SYSTEM)) as any[];
    const channels = async () => [...new Set(((await e.find(DELIVERY_OBJECT, {}, SYSTEM)) as any[]).map((d) => d.channel))];
    const inbox = async () => ((await e.find('sys_inbox_message', {}, SYSTEM)) as any[]).map((m) => m.user_id).sort();
    return { e, options, told, notices, channels, inbox, mailed };
  }

  const SOURCE = "return await ctx.notification.send({ recipients: 'position:finance_approver', title: 'Payout needs approval' });";

  async function withHook(source = SOURCE, opts: { queue?: boolean } = {}) {
    const w = await boot(opts);
    const bound = bindHooksToEngine(w.e, [{
      name: 'on_task', object: 'ntd_task', events: ['afterInsert'],
      body: { language: 'js', source, capabilities: ['notification.send'] },
    } as any], { packageId: 'ntd', bodyRunner: hookBodyRunnerFactory(new QuickJSScriptRunner(), w.options as any) });
    expect(bound.errors).toEqual([]);
    return w;
  }
  const ann = { userId: 'usr_ann', tenantId: 'org_acme', permissions: ['reader'] };

  it('a job tells the people who hold the position now, and learns how many, not who', async () => {
    const { options, told, notices } = await boot();
    const lines: unknown[] = [];
    const logger = { debug() {}, info: (_m: string, d?: unknown) => { lines.push(d); }, warn() {}, error() {} };
    const run = jobBodyRunnerFactory(new QuickJSScriptRunner(), { ...options, logger } as any)({
      name: 'remind', organization: 'org_acme',
      body: {
        language: 'js', capabilities: ['notification.send', 'log'],
        source: "const sent = await ctx.notification.send({ recipients: 'position:finance_approver', title: 'Payout needs approval' });"
          + " const none = await ctx.notification.send({ recipients: 'position:nobody_has_it', title: 'x' });"
          + " ctx.log.info('sent', { sent: [sent.delivered, sent.enqueued, sent.failed], none: [none.delivered, none.enqueued, none.failed] });",
      },
    } as any);
    await run!({ jobId: 'remind' } as any);
    expect(await told()).toEqual(['usr_kim', 'usr_lee']);
    expect(lines).toContainEqual({ sent: [0, 2, 0], none: [0, 0, 0] });
    for (const row of await notices()) expect([row.organization_id, row.actor_id ?? null]).toEqual(['org_acme', null]);
  }, 30_000);

  it('a hook\'s notification carries the writing user, and is kept or dropped with the engine\'s transaction', async () => {
    const { e, told, notices } = await withHook();
    await e.insert('ntd_task', { title: 'Alone' }, { context: ann } as any);
    expect(await told()).toEqual(['usr_kim', 'usr_lee']);
    expect((await notices()).map((n) => [n.actor_id, n.organization_id])).toEqual([['usr_ann', 'org_acme']]);

    await e.transaction(async (trx: any) => {
      await e.insert('ntd_task', { title: 'Dropped' }, { context: trx } as any);
      throw new Error('the caller gives up');
    }, ann).catch(() => undefined);
    expect([(await notices()).length, (await told()).length]).toEqual([1, 2]);

    await e.transaction(async (trx: any) => { await e.insert('ntd_task', { title: 'Kept' }, { context: trx } as any); }, ann);
    expect([(await notices()).length, (await told()).length]).toEqual([2, 4]);
  }, 30_000);

  it('a hook run by a write under another body\'s transaction joins that transaction', async () => {
    const { e, told, notices } = await withHook();
    const open = () => e.createContext(ann as any).beginTransaction();
    const dropped = await open();
    expect(dropped, 'precondition: the driver opens transactions').not.toBeNull();
    await dropped!.ctx.object('ntd_task').insert({ title: 'Dropped' });
    await e.createContext(ann as any).rollbackTransaction(dropped!.handle);
    expect([await told(), await notices()]).toEqual([[], []]);

    const kept = await open();
    await kept!.ctx.object('ntd_task').insert({ title: 'Kept' });
    await e.createContext(ann as any).commitTransaction(kept!.handle);
    expect(await told()).toEqual(['usr_kim', 'usr_lee']);
    expect(await e.find('ntd_task', {}, SYSTEM)).toHaveLength(1);
  }, 30_000);

  it('reaches the inbox and no other channel, from a hook that names none', async () => {
    const queued = await withHook();
    await queued.e.insert('ntd_task', { title: 'Queued' }, { context: ann } as any);
    expect([await queued.told(), await queued.channels(), queued.mailed]).toEqual([['usr_kim', 'usr_lee'], ['inbox'], []]);
  }, 30_000);

  it('where no delivery queue is kept, writes the inbox in the transaction of the write and drops it with that', async () => {
    const { e, notices, inbox, mailed } = await withHook(SOURCE, { queue: false });
    await e.transaction(async (trx: any) => {
      await e.insert('ntd_task', { title: 'Dropped' }, { context: trx } as any);
      throw new Error('the caller gives up');
    }, ann).catch(() => undefined);
    expect([await inbox(), await notices()]).toEqual([[], []]);
    await e.transaction(async (trx: any) => { await e.insert('ntd_task', { title: 'Kept' }, { context: trx } as any); }, ann);
    expect([await inbox(), mailed]).toEqual([['usr_kim', 'usr_lee'], []]);
  }, 30_000);

  it('refuses another channel and a mandatory topic to a hook, and tells nobody', async () => {
    for (const [over, says] of [["channels: ['email']", 'sends to the inbox only'], ["topic: 'security.breach'", 'mandatory topic']]) {
      const { e, notices, mailed } = await withHook(`await ctx.notification.send({ recipients: 'position:finance_approver', title: 'x', ${over} });`);
      await expect(e.insert('ntd_task', { title: 'Refused' }, { context: ann } as any), over).rejects.toThrow(says);
      expect([await notices(), mailed]).toEqual([[], []]);
      await e.destroy();
      engine = null;
      rmSync(dir!, { recursive: true, force: true });
      dir = null;
    }
  }, 30_000);
});
