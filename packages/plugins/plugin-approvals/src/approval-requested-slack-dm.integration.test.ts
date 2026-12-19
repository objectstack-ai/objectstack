// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#34730 step 2] An approval request also reaches an approver who connected
 * Slack, by DM, carrying the e-mail's deep link.
 *
 * The real composition, end to end, as `approval-email-notification` drives
 * it: a real `ObjectQL` over `SqlDriver` (better-sqlite3) with the `secret`
 * channel wired, the real `MessagingServicePlugin` with its durable outbox and
 * dispatcher, the real `ApprovalsServicePlugin`, a recording `email`
 * transport, and connector-slack's real client service with Slack stubbed at
 * the HTTP boundary (`fetchImpl`). The organization installs its Slack app
 * and the approver links their Slack user through the link store.
 *
 *  - a confirmed link: a `slack` delivery reaches `success`, and Slack is
 *    asked for a DM with the linked user whose text links the request page at
 *    the same absolute URL the e-mail carries;
 *  - the approver muted `slack`, or is in quiet hours: no DM is sent;
 *  - a proposed link only, or none: inbox and e-mail only — no `slack` row at
 *    all, so nothing to dead-letter;
 *  - no connector-slack composed: the request does not ask for `slack`, so no
 *    refusal is logged on every request.
 *
 * [#35844] The e-mail and the DM are built under ONE origin — the deployment's
 * public origin, which this plugin's `publicBaseUrl` option registers with the
 * kernel's resolver and the Slack channel reads at send time:
 *
 *  - a host that sets only `publicBaseUrl` (no address in the environment):
 *    the DM links the request page at the e-mail's absolute URL, where it used
 *    to carry the title with no link at all;
 *  - `publicBaseUrl` beside a different address in the environment: both carry
 *    the option's origin, where the DM used to carry the environment's;
 *  - the option in another spelling (upper-case host, trailing slash): one
 *    normalised origin in both.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysSecret } from '@objectstack/platform-objects';
import { createSlackClientService } from '@objectstack/connector-slack';
import { MessagingServicePlugin, SlackLinkStore, type MessagingService } from '@objectstack/service-messaging';
import type { CryptoHandle, ICryptoProvider } from '@objectstack/spec/contracts';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { SysApprovalToken } from './sys-approval-token.object.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization, installMemberships } from './default-organization.testkit.js';

const OBJECT = 'slackdm_invoice';
const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const asUser = (userId: string) => ({ userId, positions: [], permissions: [] }) as any;
const SUBMITTER = 'u_submitter';
const APPROVER = 'u_approver';
const ORIGIN = 'https://app.example.test';
const TOKEN = 'xoxb-acme';

type Setup = 'confirmed' | 'proposed' | 'none' | 'muted' | 'quiet' | 'uncomposed';

/** Slack's Web API, stubbed at the HTTP boundary: every request it is sent, and Slack's answers. */
function slackHttp() {
  const requests: Array<{ method: string; auth: string; body: Record<string, any> }> = [];
  const answers: Record<string, Record<string, unknown>> = {
    'auth.test': { team_id: 'T1', team: 'Acme', user_id: 'UBOT' },
    'users.lookupByEmail': { user: { id: 'UAPPROVER', real_name: 'Ada Approver' } },
    'conversations.open': { channel: { id: 'D1' } },
    'chat.postMessage': { ts: '1700.1' },
  };
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const method = String(url).replace('https://slack.com/api/', '').split('?')[0];
    requests.push({ method, auth: String((init.headers as Record<string, string>).Authorization), body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ ok: true, ...answers[method] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { fetchImpl, requests };
}

/** Reversible test crypto: the stored form is a transform, never the token. */
const crypto: ICryptoProvider = {
  async encrypt(plain: string): Promise<CryptoHandle> {
    return { id: `sec_${plain.length}`, kmsKeyId: 'local', alg: 'test', version: 1, ciphertext: Buffer.from(plain).toString('base64') };
  },
  async decrypt(handle: CryptoHandle) { return Buffer.from(handle.ciphertext, 'base64').toString(); },
  async rotateKey(handle: CryptoHandle) { return handle; },
  digest: (plain: string) => `d:${plain.length}`,
  async keyedDigest(plain: string) { return `k:${plain.length}`; },
};

const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);

let stop: (() => Promise<void>) | undefined;
afterEach(async () => {
  try { await stop?.(); } catch { /* noop */ }
  stop = undefined;
  vi.unstubAllEnvs();
});

/**
 * `origin.publicBaseUrl` is the plugin's option, as a host passes it; `origin.env` is the address the
 * environment names (`OS_BASE_URL`; `null`: none at all), {@link ORIGIN} when not said. `origin.startOnly`
 * starts the plugin without its `init()`, as a harness that builds the service alone does. `origin.plugin`
 * composes an instance the caller built (and may have composed before) in place of a new one.
 * `origin.mount` mounts further channels on the real messaging service before the request opens.
 */
async function boot(
  setup: Setup,
  origin: {
    publicBaseUrl?: string; env?: string | null; startOnly?: boolean; plugin?: ApprovalsServicePlugin; request?: false;
    mount?: (messaging: MessagingService) => void;
  } = {},
) {
  vi.stubEnv('OS_AUTH_URL', undefined);
  vi.stubEnv('BETTER_AUTH_URL', undefined);
  vi.stubEnv('OS_BASE_URL', origin.env === null ? undefined : origin.env ?? ORIGIN);

  const engine = new ObjectQL();
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine.registerDriver(driver, true);
  await engine.init();
  engine.setCryptoProvider(crypto);
  const sysUser = {
    name: 'sys_user', label: 'User',
    fields: {
      id: { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true },
      name: { name: 'name', label: 'Name', type: 'text' as const },
      email: { name: 'email', label: 'Email', type: 'text' as const },
      email_verified: { name: 'email_verified', label: 'Email Verified', type: 'boolean' as const },
      locale: { name: 'locale', label: 'Locale', type: 'text' as const },
    },
  };
  const invoice = { name: OBJECT, label: 'Invoice', fields: { id: { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true }, title: { name: 'title', label: 'Title', type: 'text' as const } } };
  const register = (def: any) => engine.registry.registerObject(def, 'approvals-slack-test', 'approvals-slack-test');
  for (const def of [sysUser, invoice, SysSecret, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) register(def);

  const slack = slackHttp();
  const sent: Array<Record<string, any>> = [];
  const warnings: string[] = [];
  const logger = { info: () => {}, debug: () => {}, warn: (m: string) => { warnings.push(String(m)); }, error: () => {}, child: () => logger };
  const services: Record<string, unknown> = {
    objectql: engine,
    data: engine,
    manifest: { register: (m: any) => { for (const def of m.objects ?? []) register(def); } },
    email: { async send(input: any) { sent.push(input); return { id: `mail_${sent.length}` }; } },
  };
  // connector-slack's client service, as ConnectorSlackPlugin registers it.
  if (setup !== 'uncomposed') services.slack = createSlackClientService({ fetchImpl: slack.fetchImpl });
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
  // The kernel's order: every plugin's `init()` before any `start()`. The plugin registers its
  // `publicBaseUrl` option as the deployment's public origin in `init()`.
  const approvalsPlugin = origin.plugin
    ?? new ApprovalsServicePlugin(origin.publicBaseUrl === undefined ? {} : { publicBaseUrl: origin.publicBaseUrl });
  if (!origin.startOnly) await approvalsPlugin.init(ctx);
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  for (const fn of readyHooks.splice(0)) await fn();
  stop = async () => { await messagingPlugin.destroy?.(); await engine.destroy(); };

  for (const [id, name] of [[SUBMITTER, 'Sam Submitter'], [APPROVER, 'Ada Approver']]) {
    await engine.insert('sys_user', { id, name, email: `${id}@example.com`, email_verified: true, locale: 'en' }, { context: SYSTEM } as any);
  }
  // An in-app message reaches members of its own organization only.
  await installMemberships(engine, [SUBMITTER, APPROVER]);
  await engine.insert(OBJECT, { id: 'inv_1', title: 'March invoice' }, { context: SYSTEM } as any);

  // The organization's administrator installs Slack; the approver links their Slack user.
  const links = new SlackLinkStore({ getData: () => engine as any, getSlack: () => services.slack as any, notify: async () => undefined, logger });
  if (setup !== 'uncomposed') await links.install(DEFAULT_ORGANIZATION_ID, TOKEN, 'u_admin');
  if (setup !== 'none' && setup !== 'uncomposed') await links.propose(DEFAULT_ORGANIZATION_ID, APPROVER);
  if (setup !== 'none' && setup !== 'uncomposed' && setup !== 'proposed') await links.confirm(DEFAULT_ORGANIZATION_ID, APPROVER);
  const preference = (row: Record<string, unknown>) => engine.insert('sys_notification_preference',
    { id: `pref_${setup}`, organization_id: DEFAULT_ORGANIZATION_ID, user_id: APPROVER, ...row }, { context: SYSTEM } as any);
  if (setup === 'muted') await preference({ topic: '*', channel: 'slack', enabled: false });
  if (setup === 'quiet') await preference({ topic: '*', channel: '*', enabled: true, quiet_hours: { start: hhmm(Date.now() - 3_600_000), end: hhmm(Date.now() + 7_200_000) } });
  slack.requests.length = 0;
  origin.mount?.(services.messaging as MessagingService);

  await approvalsPlugin.start(ctx);
  // `origin.request: false` boots and opens nothing: no approval e-mail is sent.
  const opened: any = origin.request === false ? null : await (services.approvals as any).openNodeRequest({
    object: OBJECT, recordId: 'inv_1', runId: 'run_1', nodeId: 'signoff', flowName: 'slack_signoff',
    config: { approvers: [{ type: 'user', value: APPROVER }], behavior: 'first_response' } as any,
    submitterId: SUBMITTER, record: { id: 'inv_1', title: 'March invoice' },
  }, asUser(SUBMITTER));

  const deliveries = async () => (await driver.getKnex()('sys_notification_delivery').where({ topic: 'approval.requested' }).select('*')) as any[];
  const page = opened ? `/system/approvals?request=${encodeURIComponent(String(opened.id))}` : '';
  // A further request on the same service, for a second record, as a later run opens one.
  const openAnother = async () => {
    await engine.insert(OBJECT, { id: 'inv_2', title: 'April invoice' }, { context: SYSTEM } as any);
    return (services.approvals as any).openNodeRequest({
      object: OBJECT, recordId: 'inv_2', runId: 'run_2', nodeId: 'signoff', flowName: 'slack_signoff',
      config: { approvers: [{ type: 'user', value: APPROVER }], behavior: 'first_response' } as any,
      submitterId: SUBMITTER, record: { id: 'inv_2', title: 'April invoice' },
    }, asUser(SUBMITTER));
  };
  return { slack, sent, deliveries, link: `${ORIGIN}${page}`, page, warnings, openAnother };
}

/** The deliveries once none is waiting in the outbox. */
async function settled(deliveries: () => Promise<any[]>) {
  let rows: any[] = [];
  await vi.waitFor(async () => {
    rows = await deliveries();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((d) => d.status === 'pending' || d.status === 'in_flight')).toEqual([]);
  }, { timeout: 5000, interval: 25 });
  return rows.map((d) => `${d.channel}:${d.recipient_id}:${d.status}`).sort();
}

describe('an approval request reaches a linked approver by Slack DM (#34730)', () => {
  it('a confirmed link: a DM to the linked user, with the organization\'s token, linking the e-mail\'s link', async () => {
    const t = await boot('confirmed');
    expect(await settled(t.deliveries)).toEqual([`email:${APPROVER}:success`, `inbox:${APPROVER}:success`, `slack:${APPROVER}:success`]);
    expect(t.slack.requests.map((r) => r.method)).toEqual(['conversations.open', 'chat.postMessage']);
    expect(t.slack.requests.every((r) => r.auth === `Bearer ${TOKEN}`)).toBe(true);
    expect(t.slack.requests[0].body).toEqual({ users: 'UAPPROVER' });
    const dm = t.slack.requests[1].body;
    expect(dm).toMatchObject({ channel: 'D1', unfurl_links: false });
    expect(dm.text).toMatch(new RegExp(`^\\*<${t.link.replace(/[.?]/g, '\\$&')}\\|Approval requested>\\*\\nA decision on Invoice .+ is waiting on you\\.$`));
    // The same link the e-mail carries.
    const mail = t.sent.find((m) => m.to === `${APPROVER}@example.com`);
    // The built-in mail is html (ruling 7473784420): the link line is element text, escaped.
    expect(String(mail?.html)).toContain(`<p>Open the approval: ${t.link.replace(/&/g, '&amp;')}</p>`);
  });

  it('the approver muted slack: inbox and e-mail, no DM', async () => {
    const t = await boot('muted');
    expect(await settled(t.deliveries)).toEqual([`email:${APPROVER}:success`, `inbox:${APPROVER}:success`]);
    expect(t.slack.requests).toEqual([]);
  });

  it('the approver is in quiet hours: the DM is held, not sent', async () => {
    const t = await boot('quiet');
    await vi.waitFor(async () => expect((await t.deliveries()).map((d) => d.channel).sort()).toEqual(['email', 'inbox', 'slack']));
    await new Promise((resolve) => setTimeout(resolve, 200));
    const slackRow = (await t.deliveries()).find((d) => d.channel === 'slack');
    expect(slackRow.status).toBe('pending');
    expect(Number(slackRow.next_attempt_at)).toBeGreaterThan(Date.now());
    expect(t.slack.requests).toEqual([]);
  });

  it.each(['proposed', 'none'] as const)('a %s link: inbox and e-mail only — no slack row, nothing dead-lettered', async (setup) => {
    const t = await boot(setup);
    expect(await settled(t.deliveries)).toEqual([`email:${APPROVER}:success`, `inbox:${APPROVER}:success`]);
    expect(t.slack.requests).toEqual([]);
  });

  it('a composition without connector-slack: the request does not ask for slack, so nothing is refused or logged', async () => {
    const t = await boot('uncomposed');
    expect(await settled(t.deliveries)).toEqual([`email:${APPROVER}:success`, `inbox:${APPROVER}:success`]);
    expect(t.warnings.filter((w) => w.includes("'slack'"))).toEqual([]);
  });
});

describe('the approval e-mail and the Slack DM link the request under one origin (#35844)', () => {
  const OPTION_ORIGIN = 'https://approvals.example.test';

  /** The request page's link in the DM's text, and in the e-mail's html. */
  async function links(t: Awaited<ReturnType<typeof boot>>) {
    expect(await settled(t.deliveries)).toEqual([`email:${APPROVER}:success`, `inbox:${APPROVER}:success`, `slack:${APPROVER}:success`]);
    const dm = String(t.slack.requests.find((r) => r.method === 'chat.postMessage')?.body.text);
    const mail = String(t.sent.find((m) => m.to === `${APPROVER}@example.com`)?.html);
    return {
      dm: /^\*<([^|>]+)\|Approval requested>\*/.exec(dm)?.[1] ?? `no link: ${dm.split('\n')[0]}`,
      mail: /<p>Open the approval: ([^<]+)<\/p>/.exec(mail)?.[1].replace(/&amp;/g, '&') ?? 'no link',
    };
  }

  it('only the plugin\'s publicBaseUrl is set: the DM carries the e-mail\'s absolute link', async () => {
    const t = await boot('confirmed', { publicBaseUrl: OPTION_ORIGIN, env: null });
    const got = await links(t);
    expect(got.mail).toBe(`${OPTION_ORIGIN}${t.page}`);
    expect(got.dm).toBe(got.mail);
    // Nothing was missing: the plugin does not warn of a relative link.
    expect(t.warnings.filter((w) => w.includes('public base URL') || w.includes('publicBaseUrl'))).toEqual([]);
  });

  it('publicBaseUrl beside a different address in the environment: the boot fails naming both, and no link is sent', async () => {
    // One deployment, one origin: the option may not silently outrank the
    // variable the sign-in and invitation links are built under.
    await expect(boot('confirmed', { publicBaseUrl: OPTION_ORIGIN })).rejects.toMatchObject({
      name: 'PublicOriginRegistrationError',
      reason: 'environment',
      origin: OPTION_ORIGIN,
      standing: { source: 'OS_BASE_URL', origin: ORIGIN },
    });
  });

  it('publicBaseUrl naming the environment\'s own address: both carry it', async () => {
    const t = await boot('confirmed', { publicBaseUrl: `${OPTION_ORIGIN}/`, env: OPTION_ORIGIN });
    const got = await links(t);
    expect(got.mail).toBe(`${OPTION_ORIGIN}${t.page}`);
    expect(got.dm).toBe(got.mail);
  });

  it('the option in another spelling: one normalised origin in both', async () => {
    const t = await boot('confirmed', { publicBaseUrl: ' HTTPS://Approvals.Example.test:443/ ', env: null });
    const got = await links(t);
    expect(got.mail).toBe(`${OPTION_ORIGIN}${t.page}`);
    expect(got.dm).toBe(got.mail);
  });

  it('a composition that starts the plugin without its init(): the option is registered at start, not dropped', async () => {
    const t = await boot('confirmed', { publicBaseUrl: OPTION_ORIGIN, env: null, startOnly: true });
    const got = await links(t);
    expect(got.mail).toBe(`${OPTION_ORIGIN}${t.page}`);
    expect(got.dm).toBe(got.mail);
  });

  it('one plugin instance composed into a second kernel registers there too: its e-mail and DM links do not part ways', async () => {
    const plugin = new ApprovalsServicePlugin({ publicBaseUrl: OPTION_ORIGIN });
    const first = await boot('confirmed', { plugin, env: null });
    expect((await links(first)).dm).toBe(`${OPTION_ORIGIN}${first.page}`);
    await stop?.();
    await plugin.destroy();
    // A new kernel: its own service registry, so its own resolver.
    const second = await boot('confirmed', { plugin, env: null });
    const got = await links(second);
    expect(got.mail).toBe(`${OPTION_ORIGIN}${second.page}`);
    expect(got.dm).toBe(got.mail);
  });

  it('CONTROL: neither the option nor the environment names an address — a relative e-mail link, a DM with no link, and one warning', async () => {
    const t = await boot('confirmed', { env: null });
    const got = await links(t);
    expect(got.mail).toBe(t.page);
    expect(got.dm).toBe('no link: *Approval requested*');
    expect(t.warnings.filter((w) => w.includes('no public base URL'))).toHaveLength(1);
  });

  it('[#40628] nothing configured and no request opened: no warning, since no approval e-mail is sent', async () => {
    const t = await boot('none', { env: null, request: false });
    expect(t.warnings.filter((w) => w.includes('public base URL') || w.includes('publicBaseUrl'))).toEqual([]);
  });

  it('[#40628] nothing configured: the one warning comes with the first approval e-mail, not before it', async () => {
    const t = await boot('none', { env: null });
    // A second request on the same service: still one warning.
    await t.openAnother();
    expect(t.warnings.filter((w) => w.includes('no public base URL'))).toEqual([
      expect.stringContaining('this approval e-mail'),
    ]);
  });

  it('[#40628] an address set but unusable is still warned of at boot, naming the variable, before any request', async () => {
    const t = await boot('none', { env: 'not-a-url', request: false });
    expect(t.warnings.filter((w) => w.includes('no public base URL'))).toEqual([
      expect.stringContaining('OS_BASE_URL is set, but not to an absolute http(s) URL'),
    ]);
  });
});

describe('an approval request reaches every mounted chat channel, named by no vendor (#41627)', () => {
  /**
   * A chat channel some package mounts: it declares `kind: 'chat'`, reaches only the approver (the
   * person who linked an account there) and records each DM it is asked to send.
   */
  function fakeChat(id: string, kind: 'chat' | null = 'chat') {
    const sent: Array<{ recipient: string; title: string; topic?: string }> = [];
    const channel = {
      id,
      ...(kind ? { kind } : {}),
      async reachableRecipients(_ctx: unknown, query: { recipients: readonly string[] }) {
        return new Set(query.recipients.filter((r) => r === APPROVER));
      },
      async send(_ctx: unknown, delivery: any) {
        sent.push({ recipient: delivery.recipient, title: delivery.notification.title, topic: delivery.notification.topic });
        return { ok: true };
      },
    };
    return { channel, sent };
  }

  it('a chat channel mounted directly receives approval.requested for the linked approver', async () => {
    const chat = fakeChat('im_fake');
    const t = await boot('uncomposed', { mount: (m) => m.registerChannel(chat.channel as any) });
    expect(await settled(t.deliveries)).toEqual([`email:${APPROVER}:success`, `im_fake:${APPROVER}:success`, `inbox:${APPROVER}:success`]);
    expect(chat.sent).toEqual([{ recipient: APPROVER, title: 'Approval requested', topic: 'approval.requested' }]);
  });

  it('a chat channel mounted through a lazy provider is asked while it resolves, beside slack', async () => {
    const chat = fakeChat('im_lazy');
    const t = await boot('confirmed', { mount: (m) => m.registerChannelProvider('im_lazy', () => chat.channel as any) });
    expect(await settled(t.deliveries)).toEqual([
      `email:${APPROVER}:success`, `im_lazy:${APPROVER}:success`, `inbox:${APPROVER}:success`, `slack:${APPROVER}:success`,
    ]);
    expect(chat.sent.map((d) => d.recipient)).toEqual([APPROVER]);
    expect(t.slack.requests.map((r) => r.method)).toEqual(['conversations.open', 'chat.postMessage']);
  });

  it('a provider that answers no channel (its transport absent): not asked, nothing refused or logged', async () => {
    const t = await boot('uncomposed', { mount: (m) => m.registerChannelProvider('im_absent', () => undefined) });
    expect(await settled(t.deliveries)).toEqual([`email:${APPROVER}:success`, `inbox:${APPROVER}:success`]);
    expect(t.warnings.filter((w) => w.includes('im_absent'))).toEqual([]);
  });

  it('CONTROL: a mounted channel that declares no kind is not a chat channel, so the request does not ask it', async () => {
    const plain = fakeChat('im_plain', null);
    const t = await boot('uncomposed', { mount: (m) => m.registerChannel(plain.channel as any) });
    expect(await settled(t.deliveries)).toEqual([`email:${APPROVER}:success`, `inbox:${APPROVER}:success`]);
    expect(plain.sent).toEqual([]);
  });
});
