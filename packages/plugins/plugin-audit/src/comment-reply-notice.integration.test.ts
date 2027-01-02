// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#36074] A reply in a comment thread notifies the thread's starter and its
 * earlier repliers — inbox and e-mail, the mention notice's shape under the
 * `collab.reply` topic (`audit-writers.ts`, `writeCommentReplyNotices`).
 *
 * ## What is real
 *
 * The rig of `mention-email.integration.test.ts`: `ObjectQL` over a real
 * SQLite driver (so the participants' grouped read runs as SQL), the real
 * writers firing from the real `afterInsert` / `afterUpdate` on `sys_comment`,
 * and the real `MessagingServicePlugin` with its outbox, dispatcher,
 * preference filter and template tier holding both template sets.
 *
 * ## The stand-ins
 *
 *  - the `email` service: a transport that records what it is handed;
 *  - the recipient gate admits every candidate (who it withholds is pinned in
 *    `mention-recipient-gate.integration.test.ts`, which asks the reply of the
 *    real gate);
 *  - the auth service's `getConsoleUrl`.
 *
 * The clock is pinned (`Date` alone is faked) inside one 10-minute window.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { MessagingServicePlugin, interpolate } from '@objectstack/service-messaging';
import { COLLAB_NOTIFICATION_TOPICS, registerCollabNotificationTopics } from './collab-notification-topics.js';
import { installAuditWriters, type MessagingEmitSurface } from './audit-writers.js';
import { MENTION_EMAIL_TEMPLATES, MENTION_EMAIL_WINDOW_MS, REPLY_EMAIL_TEMPLATES } from './mention-email.js';
import { SysActivity, SysAuditLog, SysComment } from './objects/index.js';
import { AuditTranslations } from './translations/index.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization, installMemberships } from './default-organization.testkit.js';

/**
 * The built-in mail as a reader sees it: the body paragraph, a blank line, the
 * link line. The built-in is html since ruling 7473784420 (the text part is
 * derived by the mail service, not by the channel this rig records).
 */
function readText(mail: any): string {
  const html = String(mail?.html ?? '');
  const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map((m) => decode(m[1])).join('\n\n');
}


const HARNESS_PACKAGE = 'com.objectstack.audit.test.reply-notice';
const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const TASK = 'rn_task';
const ORIGIN = 'https://app.example.test';
const ALICE = 'u_alice';
const CAROL = 'u_carol';
const DAVE = 'u_dave';
const BOB = 'u_bob';
/** A participant who reads in Simplified Chinese (`sys_user.locale`). */
const MEI = 'u_mei';
/** A person who reads in Japanese. */
const KEN = 'u_ken';
/** A person who chose no language. */
const NIA = 'u_nia';
/** Each rig user's `sys_user.locale`, which the title and the e-mail template both follow; NIA has none. */
const LOCALES: Record<string, string> = { [ALICE]: 'en', [BOB]: 'en', [CAROL]: 'en', [DAVE]: 'en', [MEI]: 'zh-CN', [KEN]: 'ja-JP' };
/** A moment in the middle of a window, so a burst within a minute stays in it. */
const WINDOW_START = Math.ceil(Date.UTC(2026, 10, 17, 9, 0) / MENTION_EMAIL_WINDOW_MS) * MENTION_EMAIL_WINDOW_MS;
const IN_WINDOW = WINDOW_START + 3 * 60_000;

interface Rig {
  engine: ObjectQL;
  sent: Array<Record<string, any>>;
  /** Every `emit()` input the writers handed the messaging service, as handed. */
  emitted: Array<Parameters<MessagingEmitSurface['emit']>[0]>;
  messaging: { registerBuiltinTemplates(t: readonly unknown[]): void };
  /** The messaging service's topic registry. */
  topics: { render(i18n: unknown, locale: string | undefined): Array<Record<string, any>> };
  i18n: ReturnType<typeof createMemoryI18n>;
  stop: () => Promise<void>;
}

let rig: Rig | undefined;

afterEach(async () => {
  try { await rig?.stop(); } catch { /* noop */ }
  rig = undefined;
  vi.useRealTimers();
});

/** `appLocale`: the app's declared `i18n.defaultLocale`, which nobody overrode: the organization's language. `recordName`: the title every recipient may see of the record. */
async function boot(appLocale = 'en', recordName?: string): Promise<Rig> {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(IN_WINDOW);

  const engine = new ObjectQL();
  const driver = new SqliteWasmDriver({ filename: ':memory:' });
  await driver.connect();
  engine.registerDriver(driver, true);
  await engine.init();

  const register = (def: any) => engine.registry.registerObject(def, HARNESS_PACKAGE, HARNESS_PACKAGE);
  register({
    name: 'sys_user',
    label: 'User',
    fields: {
      id: { name: 'id', label: 'Id', type: 'text', primaryKey: true },
      name: { name: 'name', label: 'Name', type: 'text' },
      email: { name: 'email', label: 'Email', type: 'text' },
      locale: { name: 'locale', label: 'Locale', type: 'text' },
    },
  });
  register({
    name: TASK,
    enable: { files: true },
    label: 'Task',
    fields: {
      id: { name: 'id', label: 'Id', type: 'text', primaryKey: true },
      title: { name: 'title', label: 'Title', type: 'text' },
    },
  });
  register({
    name: 'sys_attachment',
    label: 'Attachment',
    fields: {
      id: { name: 'id', label: 'Id', type: 'text', primaryKey: true },
      parent_object: { name: 'parent_object', label: 'Parent object', type: 'text' },
      parent_id: { name: 'parent_id', label: 'Parent', type: 'text' },
    },
  });
  // The ledger and timeline the same writers fill on every write here.
  register(SysComment);
  register(SysAuditLog);
  register(SysActivity);

  const sent: Array<Record<string, any>> = [];
  const logger: any = { info: () => {}, debug: () => {}, warn: () => {}, error: () => {} };
  logger.child = () => logger;
  const i18n = createMemoryI18n();
  for (const [locale, data] of Object.entries(AuditTranslations)) i18n.loadTranslations(locale, data as Record<string, unknown>);
  i18n.setDefaultLocale?.(appLocale);
  const services: Record<string, unknown> = {
    i18n,
    objectql: engine,
    data: engine,
    manifest: { register: (m: any) => { for (const def of m.objects ?? []) register(def); } },
    email: { async send(input: any) { sent.push(input); return { id: `mail_${sent.length}` }; } },
  };
  const readyHooks: Array<() => Promise<void> | void> = [];
  const ctx: any = {
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
      return services[name];
    },
    registerService: (name: string, svc: unknown) => { services[name] = svc; },
    hook: (event: string, fn: () => Promise<void> | void) => { if (event === 'kernel:ready') readyHooks.push(fn); },
    logger,
  };

  const messagingPlugin = new MessagingServicePlugin({ dispatchIntervalMs: 10, dispatchMaxIdleIntervalMs: 20 });
  await messagingPlugin.init(ctx);
  await engine.syncSchemas();
  await installDefaultOrganization(engine as any);
  for (const fn of readyHooks) await fn();

  const messaging = services.messaging as MessagingEmitSurface & { registerBuiltinTemplates(t: readonly unknown[]): void };
  // What AuditPlugin registers at kernel:ready.
  messaging.registerBuiltinTemplates(MENTION_EMAIL_TEMPLATES);
  messaging.registerBuiltinTemplates(REPLY_EMAIL_TEMPLATES);
  expect(registerCollabNotificationTopics(messaging, logger)).toBe(true);

  // The writers' messaging service, recording each emit before handing it on.
  const emitted: Rig['emitted'] = [];
  const recording: MessagingEmitSurface = {
    emit: (input) => {
      emitted.push(input);
      return messaging.emit(input);
    },
  };
  installAuditWriters(engine as any, HARNESS_PACKAGE, {
    getMessaging: () => recording,
    getI18n: () => i18n as any,
    // The organization's language, as AuditPlugin answers it: nobody's own.
    getLocale: async () => appLocale,
    admitMentionRecipients: async ({ mentions, named }) => {
      if (recordName) for (const uid of mentions) named?.onName(uid, recordName);
      return [...mentions];
    },
    getConsoleUrl: (path) => `${ORIGIN}/_console${path}`,
  });

  for (const [id, name] of [[ALICE, 'Alice'], [BOB, 'Bob'], [CAROL, 'Carol'], [DAVE, 'Dave'], [MEI, 'Mei'], [KEN, 'Ken'], [NIA, 'Nia']]) {
    await engine.insert('sys_user', { id, name, email: `${id}@example.com`, locale: LOCALES[id] }, { context: SYSTEM });
  }
  // An in-app message reaches members of its own organization only.
  await installMemberships(engine as any, [ALICE, BOB, CAROL, DAVE, MEI, KEN, NIA]);
  await engine.insert(TASK, { id: 't1', title: 'Launch plan' }, { context: SYSTEM });
  await engine.insert(TASK, { id: 't2', title: 'Budget' }, { context: SYSTEM });

  return {
    engine,
    sent,
    emitted,
    messaging,
    topics: (messaging as any).notificationTopics,
    i18n,
    stop: async () => { await messagingPlugin.destroy?.(); },
  };
}

let seq = 0;
/** `author` writes a comment on the task (a reply when `parentId` is given); its id. */
async function say(
  engine: ObjectQL,
  author: string,
  opts: { parentId?: string; mentions?: string[]; body?: string; record?: string; attachment?: string } = {},
): Promise<string> {
  const row: any = await engine.insert('sys_comment', {
    thread_id: opts.attachment ? `sys_attachment:${opts.attachment}` : `${TASK}:${opts.record ?? 't1'}`,
    body: opts.body ?? `note ${++seq}`,
    author_id: author,
    author_name: author.slice(2, 3).toUpperCase() + author.slice(3),
    organization_id: DEFAULT_ORGANIZATION_ID,
    mentions: JSON.stringify(opts.mentions ?? []),
    ...(opts.parentId ? { parent_id: opts.parentId } : {}),
  }, { context: SYSTEM });
  return String(row.id);
}

async function deliveries(engine: ObjectQL, topic: string): Promise<Array<Record<string, any>>> {
  return (await engine.find('sys_notification_delivery', { where: { topic }, context: SYSTEM })) as any[];
}

/** Wait (real time) until every reply and mention delivery left `pending` / `in_flight`. */
async function drained(engine: ObjectQL): Promise<{ reply: Array<Record<string, any>>; mention: Array<Record<string, any>> }> {
  const deadline = performance.now() + 10_000;
  for (;;) {
    const reply = await deliveries(engine, 'collab.reply');
    const mention = await deliveries(engine, 'collab.mention');
    if ([...reply, ...mention].every((r) => r.status !== 'pending' && r.status !== 'in_flight')) return { reply, mention };
    if (performance.now() > deadline) throw new Error('deliveries never drained');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const byChannel = (rows: Array<Record<string, any>>, recipient: string) =>
  rows.filter((r) => r.recipient_id === recipient).map((r) => `${r.channel}:${r.status}`).sort();

describe('a reply notifies the thread\'s starter and earlier repliers', () => {
  it('[#47999] the starter and an earlier replier each read the title in their own language, inbox and e-mail', async () => {
    rig = await boot('zh-CN');
    const root = await say(rig.engine, KEN);
    await say(rig.engine, CAROL, { parentId: root });
    await say(rig.engine, NIA, { parentId: root });
    await drained(rig.engine);
    rig.sent.length = 0;
    vi.setSystemTime(IN_WINDOW + MENTION_EMAIL_WINDOW_MS);
    await say(rig.engine, ALICE, { parentId: root, body: 'last' });

    await drained(rig.engine);
    const inbox = (await rig.engine.find('sys_inbox_message', { where: { topic: 'collab.reply', body_md: 'last' }, context: SYSTEM })) as any[];
    const titles = {
      [KEN]: 'Aliceさんがあなたのコメントに返信しました',
      [CAROL]: 'Alice replied in a comment thread you are in',
      // Chose none: the organization's language.
      [NIA]: 'Alice 回复了你参与的评论',
    };
    expect(Object.fromEntries(inbox.map((r) => [r.user_id, r.title]))).toEqual(titles);
    expect(Object.fromEntries(rig.sent.map((m) => [String(m.to).split('@')[0], m.subject]))).toEqual(titles);
  });

  it('[#47999] a reply title that names the record is in the recipient\'s language whole', async () => {
    rig = await boot('zh-CN', 'Launch plan');
    const root = await say(rig.engine, KEN);
    await say(rig.engine, ALICE, { parentId: root });

    await drained(rig.engine);
    const title = 'Aliceさんがあなたのコメントに返信しました：Launch plan';
    const inbox = (await rig.engine.find('sys_inbox_message', { where: { topic: 'collab.reply', user_id: KEN }, context: SYSTEM })) as any[];
    expect(inbox.map((r) => r.title)).toEqual([title]);
    expect(rig.sent.map((m) => m.subject)).toEqual([title]);
  });

  it('Alice comments, Bob replies: Alice gets one inbox notice and one e-mail that open the record; Bob gets nothing', async () => {
    rig = await boot();
    const root = await say(rig.engine, ALICE, { body: 'Is the launch plan final?' });
    const bobs = await say(rig.engine, BOB, { parentId: root, body: 'Not yet, two items left.' });

    const { reply } = await drained(rig.engine);
    expect(byChannel(reply, ALICE)).toEqual(['email:success', 'inbox:success']);
    expect(byChannel(reply, BOB)).toEqual([]);
    expect(rig.sent).toHaveLength(1);
    expect(rig.sent[0]).toMatchObject({ to: `${ALICE}@example.com`, subject: 'Bob replied to your comment' });
    expect(readText(rig.sent[0])).toBe(`Not yet, two items left.\n\nOpen the comment: ${ORIGIN}/_console/${TASK}/t1?comments=${root}&comment=${bobs}`);
  });

  it('Alice comments, Bob replies, Carol replies: Alice and Bob get one notice each, Carol none', async () => {
    rig = await boot();
    const root = await say(rig.engine, ALICE);
    await say(rig.engine, BOB, { parentId: root });
    await drained(rig.engine);
    rig.sent.length = 0;
    vi.setSystemTime(WINDOW_START + MENTION_EMAIL_WINDOW_MS + 60_000); // a fresh e-mail window

    await say(rig.engine, CAROL, { parentId: root, body: 'Agreed.' });
    const { reply } = await drained(rig.engine);
    // Alice: one from Bob's reply, one from Carol's (two windows → two e-mails).
    expect(byChannel(reply, ALICE)).toEqual(['email:success', 'email:success', 'inbox:success', 'inbox:success']);
    expect(byChannel(reply, BOB)).toEqual(['email:success', 'inbox:success']);
    expect(byChannel(reply, CAROL)).toEqual([]);
    expect(rig.sent.map((m) => [m.to, m.subject]).sort()).toEqual([
      [`${ALICE}@example.com`, 'Carol replied to your comment'],
      [`${BOB}@example.com`, 'Carol replied in a comment thread you are in'],
    ]);
  });

  it('[#44020] a formatted reply reads as plain words in the inbox notice and the e-mail; a typed tag stays text', async () => {
    rig = await boot();
    const root = await say(rig.engine, ALICE);
    await say(rig.engine, BOB, { parentId: root, body: '**Done**, @Alice Moss:\n- [x] the <b>dates</b>\n- `npm run *all*`\n> 90 days in rows[0][1], see __init__\n[Urgent]: call' });

    await drained(rig.engine);
    const words = 'Done, @Alice Moss:\n• [x] the <b>dates</b>\n• npm run *all*\n> 90 days in rows[0][1], see __init__\n[Urgent]: call';
    const inbox = (await rig.engine.find('sys_inbox_message', { where: { topic: 'collab.reply', user_id: ALICE }, context: SYSTEM })) as any[];
    expect(inbox.map((r) => r.body_md)).toEqual([words]);
    expect(rig.sent).toHaveLength(1);
    expect(readText(rig.sent[0]).split('\n\n')[0]).toBe(words);
  });

  it('a reply that mentions the starter gives them the mention notice only, not a second one', async () => {
    rig = await boot();
    const root = await say(rig.engine, ALICE);
    await say(rig.engine, BOB, { parentId: root, mentions: [ALICE] });

    const { reply, mention } = await drained(rig.engine);
    expect(byChannel(mention, ALICE)).toEqual(['email:success', 'inbox:success']);
    expect(byChannel(reply, ALICE)).toEqual([]);
    expect(rig.sent.map((m) => m.subject)).toEqual(['Bob mentioned you']);
  });

  it('a reader of zh-CN gets the zh-CN title and link line', async () => {
    rig = await boot();
    const root = await say(rig.engine, MEI);
    const bobs = await say(rig.engine, BOB, { parentId: root, body: '已更新' });

    await drained(rig.engine);
    expect(rig.sent).toHaveLength(1);
    expect(rig.sent[0]).toMatchObject({ to: `${MEI}@example.com`, subject: 'Bob 回复了你的评论' });
    expect(readText(rig.sent[0])).toBe(`已更新\n\n查看评论：${ORIGIN}/_console/${TASK}/t1?comments=${root}&comment=${bobs}`);
  });

  it('burst: three replies within the window are three inbox notices and one e-mail to the starter', async () => {
    rig = await boot();
    const root = await say(rig.engine, ALICE);
    await say(rig.engine, BOB, { parentId: root, body: 'first' });
    vi.setSystemTime(IN_WINDOW + 60_000);
    await say(rig.engine, BOB, { parentId: root, body: 'second' });
    vi.setSystemTime(IN_WINDOW + 2 * 60_000);
    await say(rig.engine, BOB, { parentId: root, body: 'third' });

    const { reply } = await drained(rig.engine);
    expect(byChannel(reply, ALICE)).toEqual(['email:success', 'inbox:success', 'inbox:success', 'inbox:success']);
    expect(rig.sent.map((m) => readText(m).split('\n')[0])).toEqual(['first']);
  });

  it('the reply e-mail window does not hold back a mention e-mail in the same window', async () => {
    rig = await boot();
    const root = await say(rig.engine, ALICE);
    await say(rig.engine, BOB, { parentId: root });
    vi.setSystemTime(IN_WINDOW + 60_000);
    await say(rig.engine, CAROL, { mentions: [ALICE] });

    await drained(rig.engine);
    expect(rig.sent.map((m) => m.subject).sort()).toEqual(['Bob replied to your comment', 'Carol mentioned you']);
  });

  it('muted: a collab.reply e-mail preference off leaves the inbox notice', async () => {
    rig = await boot();
    await rig.engine.insert('sys_notification_preference', {
      user_id: ALICE,
      topic: 'collab.reply',
      channel: 'email',
      enabled: false,
      organization_id: DEFAULT_ORGANIZATION_ID,
    }, { context: SYSTEM });
    const root = await say(rig.engine, ALICE);
    await say(rig.engine, BOB, { parentId: root });

    const { reply } = await drained(rig.engine);
    expect(byChannel(reply, ALICE)).toEqual(['inbox:success']);
    expect(rig.sent).toEqual([]);
  });

  it('a top-level comment and an edit of a reply notify no participant', async () => {
    rig = await boot();
    const root = await say(rig.engine, ALICE);
    await say(rig.engine, BOB); // a second top-level comment on the same record
    const replyId = await say(rig.engine, CAROL, { parentId: root });
    await drained(rig.engine);
    const before = (await deliveries(rig.engine, 'collab.reply')).length;
    expect(before).toBeGreaterThan(0);

    await rig.engine.update('sys_comment', { body: 'edited' }, { where: { id: replyId }, context: SYSTEM } as any);
    const { reply } = await drained(rig.engine);
    expect(reply).toHaveLength(before);
    // Bob only commented beside the thread, never in it.
    expect(byChannel(reply, BOB)).toEqual([]);
  });

  it('a reply to a reply walks up to the starter: everyone up the chain and every replier is a participant', async () => {
    rig = await boot();
    const root = await say(rig.engine, ALICE);
    const bobs = await say(rig.engine, BOB, { parentId: root });
    await say(rig.engine, DAVE, { parentId: root });
    await drained(rig.engine);
    rig.sent.length = 0;
    vi.setSystemTime(WINDOW_START + MENTION_EMAIL_WINDOW_MS + 60_000);

    await say(rig.engine, CAROL, { parentId: bobs });
    await drained(rig.engine);
    expect(rig.sent.map((m) => [m.to, m.subject]).sort()).toEqual([
      [`${ALICE}@example.com`, 'Carol replied to your comment'],
      [`${BOB}@example.com`, 'Carol replied in a comment thread you are in'],
      [`${DAVE}@example.com`, 'Carol replied in a comment thread you are in'],
    ]);
    expect(byChannel((await drained(rig.engine)).reply, CAROL)).toEqual([]);
  });

  it('a parent on another record\'s thread is not this thread: nobody from that thread is a participant', async () => {
    rig = await boot();
    const root = await say(rig.engine, ALICE, { record: 't2' });
    await say(rig.engine, DAVE, { record: 't2', parentId: root });
    await drained(rig.engine);
    rig.sent.length = 0;
    const before = (await deliveries(rig.engine, 'collab.reply')).length;

    // A reply on t1 whose parent_id names a comment on t2 (written through the API).
    await say(rig.engine, BOB, { parentId: root });
    const { reply } = await drained(rig.engine);
    expect(reply).toHaveLength(before);
    expect(rig.sent).toEqual([]);
  });
});

/** Each inbox row of `topic` for `recipient`, by its link (`sys_inbox_message.action_url`). */
async function inboxLinks(engine: ObjectQL, topic: string, recipient: string): Promise<string[]> {
  const rows = (await engine.find('sys_inbox_message', { where: { topic, user_id: recipient }, context: SYSTEM })) as any[];
  return rows.map((r) => String(r.action_url)).sort();
}

describe('[#36410] a comment notice opens the record with its comment panel at the comment', () => {
  it('a reply: the inbox row links the thread by its top-level comment and the reply to scroll to', async () => {
    rig = await boot();
    const root = await say(rig.engine, ALICE);
    const reply = await say(rig.engine, BOB, { parentId: root });
    await drained(rig.engine);
    expect(await inboxLinks(rig.engine, 'collab.reply', ALICE)).toEqual([`/${TASK}/t1?comments=${root}&comment=${reply}`]);
  });

  it('a reply to a reply links the thread by its top-level comment, not the parent', async () => {
    rig = await boot();
    const root = await say(rig.engine, ALICE);
    const bobs = await say(rig.engine, BOB, { parentId: root });
    await drained(rig.engine);
    const carols = await say(rig.engine, CAROL, { parentId: bobs });
    await drained(rig.engine);
    expect(await inboxLinks(rig.engine, 'collab.reply', BOB)).toEqual([`/${TASK}/t1?comments=${root}&comment=${carols}`]);
  });

  it('a mention in a top-level comment: the comment is its own thread, so the link names no second comment', async () => {
    rig = await boot();
    const id = await say(rig.engine, ALICE, { mentions: [CAROL] });
    await drained(rig.engine);
    expect(await inboxLinks(rig.engine, 'collab.mention', CAROL)).toEqual([`/${TASK}/t1?comments=${id}`]);
  });

  it('[#46129] a comment on an attachment opens the record at that file and its thread', async () => {
    rig = await boot();
    await rig.engine.insert('sys_attachment', { id: 'a1', parent_object: TASK, parent_id: 't1' }, { context: SYSTEM });
    const root = await say(rig.engine, ALICE, { attachment: 'a1', mentions: [CAROL] });
    const reply = await say(rig.engine, BOB, { attachment: 'a1', parentId: root });
    await drained(rig.engine);
    const file = `/${TASK}/t1?attachment=a1`;
    expect(await inboxLinks(rig.engine, 'collab.mention', CAROL)).toEqual([`${file}&comments=${root}`]);
    expect(await inboxLinks(rig.engine, 'collab.reply', ALICE)).toEqual([`${file}&comments=${root}&comment=${reply}`]);
    expect(rig.emitted.map((e) => e.source)).toEqual(rig.emitted.map(() => ({ object: TASK, id: 't1' })));
  });

  it('a mention in a reply: the thread\'s top-level comment and the reply', async () => {
    rig = await boot();
    const root = await say(rig.engine, ALICE);
    const reply = await say(rig.engine, BOB, { parentId: root, mentions: [CAROL] });
    await drained(rig.engine);
    expect(await inboxLinks(rig.engine, 'collab.mention', CAROL)).toEqual([`/${TASK}/t1?comments=${root}&comment=${reply}`]);
    expect(readText(rig.sent.find((m) => m.to === `${CAROL}@example.com`))).toContain(
      `${ORIGIN}/_console/${TASK}/t1?comments=${root}&comment=${reply}`,
    );
  });

  it('CONTROL: a notice that is not a comment\'s keeps the record link messaging derives from its source', async () => {
    rig = await boot();
    await (rig.messaging as unknown as MessagingEmitSurface).emit({
      topic: 'record.assigned',
      audience: [ALICE],
      source: { object: TASK, id: 't1' },
      organizationId: DEFAULT_ORGANIZATION_ID,
      payload: { title: 'Assigned to you' },
    });
    const deadline = performance.now() + 10_000;
    let links: string[] = [];
    while ((links = await inboxLinks(rig.engine, 'record.assigned', ALICE)).length === 0) {
      if (performance.now() > deadline) throw new Error('the control notice never reached the inbox');
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(links).toEqual([`/${TASK}/t1`]);
  });
});

/**
 * [#39644] The two topics as the messaging service's topic registry describes
 * them (`collab-notification-topics.ts`): each declared variable is a payload
 * member the writers really send under that topic, every member they send is
 * declared, and each renders through the template grammar to the value sent.
 * The texts come from this package's catalog in each of its languages.
 */
describe('the collaboration topics the registry describes', () => {
  const declared = (topic: string) => COLLAB_NOTIFICATION_TOPICS.find((d) => d.topic === topic)!.variables.map((v) => v.name);

  it('declare exactly the payload members the mention and reply notices send, and each renders to the value sent', async () => {
    rig = await boot();
    const root = await say(rig.engine, ALICE, { body: 'Is the launch plan final?', mentions: [CAROL] });
    await say(rig.engine, BOB, { parentId: root, body: 'Not yet, two items left.' });
    await drained(rig.engine);

    for (const topic of ['collab.mention', 'collab.reply']) {
      const emits = rig.emitted.filter((e) => e.topic === topic);
      // The inbox notice and the e-mail, one each for the one recipient.
      expect(emits.map((e) => (e.channels ?? ['inbox']).join(',')).sort()).toEqual(['email', 'inbox']);
      const sent = new Set(emits.flatMap((e) => Object.keys(e.payload ?? {})));
      expect([...sent].sort()).toEqual([...declared(topic)].sort());
      for (const e of emits) {
        const payload = e.payload as Record<string, unknown>;
        // The context `renderNotification` builds: the members, and the payload under `payload`.
        const context = { ...payload, payload };
        for (const name of declared(topic).filter((n) => n in payload)) {
          expect(typeof payload[name]).toBe('string');
          expect(String(payload[name]).length).toBeGreaterThan(0);
          expect(interpolate(`{{ ${name} }}`, context)).toBe(payload[name]);
          expect(interpolate(`{{ payload.${name} }}`, context)).toBe(payload[name]);
        }
      }
    }
  });

  it('render their name, description and variables from the catalog in each of its languages', async () => {
    rig = await boot();
    for (const locale of Object.keys(AuditTranslations)) {
      const messages = (AuditTranslations as Record<string, any>)[locale].messages as Record<string, string>;
      // The messaging service registers topics of its own beside these two.
      const rendered = rig.topics.render(rig.i18n, locale).filter((t) => t.topic.startsWith('collab.'));
      expect(rendered.map((t) => t.topic)).toEqual(['collab.mention', 'collab.reply']);
      for (const d of COLLAB_NOTIFICATION_TOPICS) {
        const id = (key: string) => key.replace(/^messages\./, '');
        const t = rendered.find((r) => r.topic === d.topic)!;
        expect(t.label).toBe(messages[id(d.label.key)]);
        expect(t.description).toBe(messages[id(d.description.key)]);
        expect(t.variables).toEqual(d.variables.map((v) => ({ name: v.name, description: messages[id(v.description.key)] })));
        if (locale === 'en') {
          expect(t.label).toBe(d.label.fallback);
        } else {
          // A translated text, not the English fallback served for a missing entry.
          expect(t.label).not.toBe(d.label.fallback);
          expect(t.description).not.toBe(d.description.fallback);
          for (const [i, v] of d.variables.entries()) expect(t.variables[i].description).not.toBe(v.description.fallback);
        }
      }
    }
  });
});
