// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Who "Send test email" sends to, driven through the SERVED door: a real
// `SettingsService` holding the real `mail` manifest, its real REST routes, and
// the real `mail/test` handler that `EmailServicePlugin` registers at
// `kernel:ready`.
//
// The served form has no recipient input, so the console's request body is its
// unsaved edits — `{}` on a page nobody has edited — and carries no `to`. The
// handler used to fall back to `from_email`, the sender address: a "success"
// mailed to a no-reply box, or, with From empty, a refusal asking for a field
// the page does not have. The pins: with no `to`, the test goes to the signed-in
// admin's own address, read from their own `sys_user` row; an explicit `to`
// still wins; and every refusal that remains carries the ADR-0112 envelope.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { IHttpServer, IHttpRequest, IHttpResponse, RouteHandler } from '@objectstack/spec/contracts';
import { assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/objectql';
import { SettingsService, mailSettingsManifest, registerSettingsRoutes } from '@objectstack/service-settings';
import { EmailServicePlugin } from './email-plugin.js';
import { MAIL_TEST_COPY } from './mail-test-copy.js';
import { MAIL_DELIVERY_COPY } from './live-transport-status.js';

const nm = vi.hoisted(() => ({ createTransport: vi.fn(), sendMail: vi.fn() }));
vi.mock('nodemailer', () => ({
  default: { createTransport: nm.createTransport },
  createTransport: nm.createTransport,
}));

class MockHttp implements IHttpServer {
  routes = new Map<string, RouteHandler>();
  private add(method: string, path: string, handler: RouteHandler) {
    this.routes.set(`${method} ${path}`, handler);
  }
  get(path: string, h: RouteHandler) { this.add('GET', path, h); return this as any; }
  post(path: string, h: RouteHandler) { this.add('POST', path, h); return this as any; }
  put(path: string, h: RouteHandler) { this.add('PUT', path, h); return this as any; }
  delete(path: string, h: RouteHandler) { this.add('DELETE', path, h); return this as any; }
  patch(path: string, h: RouteHandler) { this.add('PATCH', path, h); return this as any; }
  use() { return this as any; }
  listen() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
  getInstance() { return null; }
}

const ADMIN_ID = 'usr_admin';
const ADMIN_EMAIL = 'admin@acme.test';
const FROM_EMAIL = 'no-reply@acme.test';

type UserRow = { id: string; email?: string | null };

/** The engine double: `update` and `findOne` held to ObjectQL's own dispatch contract. */
function fakeEngine(users: UserRow[], opts: { userReadFails?: boolean } = {}) {
  return {
    insert: vi.fn(async (_object: string, row: any) => ({ id: row?.id })),
    update: vi.fn(async (_object: string, data: any, options?: any) => {
      assertEngineUpdateDispatch(data, options);
      return undefined;
    }),
    find: vi.fn(async () => []),
    findOne: vi.fn(async (object: string, query: any) => {
      assertEngineFindOnePredicate(object, query);
      if (object !== 'sys_user') return null;
      if (opts.userReadFails) throw new Error('sys_user is unavailable');
      return users.find((u) => u.id === query?.where?.id) ?? null;
    }),
  };
}

function fakeCtx(services: Record<string, unknown>) {
  const hooks: Record<string, Array<() => Promise<void> | void>> = {};
  return {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    getService: <T,>(name: string): T => {
      if (!(name in services)) throw new Error(`service '${name}' not registered`);
      return services[name] as T;
    },
    registerService: (name: string, svc: unknown) => { services[name] = svc; },
    hook: (name: string, fn: () => Promise<void> | void) => { (hooks[name] ??= []).push(fn); },
    fire: async (name: string) => { for (const fn of hooks[name] ?? []) await fn(); },
  };
}

/** Boot the served `mail/test` door: real settings service + routes, the plugin's real action. */
async function serve(users: UserRow[], opts: { userReadFails?: boolean } = {}) {
  const settings = new SettingsService({ env: {} });
  settings.registerManifest(mailSettingsManifest);
  await settings.setMany('mail', { provider: 'smtp', smtp_host: 'smtp.acme.test', from_email: FROM_EMAIL });
  const engine = fakeEngine(users, opts);
  const services: Record<string, unknown> = { manifest: { register: () => {} }, objectql: engine, settings };
  const ctx = fakeCtx(services);
  const plugin = new EmailServicePlugin();
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
  await ctx.fire('kernel:ready');

  const http = new MockHttp();
  registerSettingsRoutes(http, settings, {
    contextFromRequest: () => ({
      enforced: true,
      permissions: ['manage_platform_settings'],
      userId: ADMIN_ID,
    }),
  });

  /** POST /api/settings/mail/test with the body the console sends (and its headers, e.g. `accept-language`). */
  const pressSendTest = async (body: unknown, headers: Record<string, string> = {}) => {
    const handler = http.routes.get('POST /api/settings/:namespace/:actionId');
    if (!handler) throw new Error('the settings action route is not mounted');
    const captured: { status: number; body: any } = { status: 200, body: undefined };
    const res: IHttpResponse = {
      json: vi.fn((data: any) => { captured.body = data; }) as any,
      send: vi.fn() as any,
      status: vi.fn((code: number) => { captured.status = code; return res; }) as any,
      header: vi.fn(() => res) as any,
    };
    const req: IHttpRequest = {
      params: { namespace: 'mail', actionId: 'test' },
      query: {},
      body,
      headers,
      method: 'POST',
      path: '/api/settings/mail/test',
    };
    await handler(req, res);
    return captured;
  };
  return { engine, settings, pressSendTest };
}

/** The `to` of the one message nodemailer was handed, as text. */
const sentTo = () => JSON.stringify(nm.sendMail.mock.calls[0]?.[0]?.to);

beforeEach(() => {
  nm.createTransport.mockReset();
  nm.sendMail.mockReset();
  nm.createTransport.mockImplementation(() => ({ sendMail: nm.sendMail, close: vi.fn() }));
  nm.sendMail.mockResolvedValue({ messageId: '<wire-1@smtp>', response: '250 2.0.0 Ok' });
});

describe('served mail/test — the recipient', () => {
  it('with no "to", sends to the signed-in admin\'s own address, not to From', async () => {
    const { engine, pressSendTest } = await serve([{ id: ADMIN_ID, email: ADMIN_EMAIL }]);

    const answer = await pressSendTest({});

    expect(answer.status).toBe(200);
    expect(answer.body?.data).toMatchObject({ ok: true });
    expect(nm.sendMail).toHaveBeenCalledTimes(1);
    expect(sentTo()).toContain(ADMIN_EMAIL);
    expect(sentTo()).not.toContain(FROM_EMAIL);
    // The read is the caller's OWN row, projected to the address alone.
    expect(engine.findOne).toHaveBeenCalledWith(
      'sys_user',
      { where: { id: ADMIN_ID }, fields: ['email'] },
      { context: expect.objectContaining({ isSystem: true }) },
    );
  });

  it('control: an explicit "to" still wins, and no account is read', async () => {
    const { engine, pressSendTest } = await serve([{ id: ADMIN_ID, email: ADMIN_EMAIL }]);

    const answer = await pressSendTest({ to: 'ops@acme.test' });

    expect(answer.status).toBe(200);
    expect(nm.sendMail).toHaveBeenCalledTimes(1);
    expect(sentTo()).toContain('ops@acme.test');
    expect(sentTo()).not.toContain(ADMIN_EMAIL);
    expect(engine.findOne).not.toHaveBeenCalledWith('sys_user', expect.anything(), expect.anything());
  });

  it.each([
    ['an account with no email address', [{ id: ADMIN_ID, email: null }], {}],
    ['an account row that is missing', [], {}],
    ['a failed account read', [{ id: ADMIN_ID, email: ADMIN_EMAIL }], { userReadFails: true }],
  ] as const)('refuses, sending nothing, for %s — ADR-0112 envelope', async (_name, users, opts) => {
    const { pressSendTest } = await serve([...users], opts);

    const answer = await pressSendTest({});

    expect(answer.status).toBe(400);
    expect(answer.body?.success).toBe(false);
    expect(answer.body?.error?.code).toBe('SETTINGS_ACTION_FAILED');
    expect(answer.body?.error?.details).toMatchObject({ ok: false, severity: 'error' });
    expect(nm.sendMail).not.toHaveBeenCalled();
  });

  it('an in-process call with no "to" and no user refuses rather than mailing From', async () => {
    // Not a public door — the routes refuse an anonymous caller before any
    // action runs — but the trusted in-process path reaches the same handler.
    const { settings } = await serve([{ id: ADMIN_ID, email: ADMIN_EMAIL }]);

    const result = await settings.runAction('mail', 'test', {}, {});

    expect(result).toMatchObject({ ok: false, severity: 'error' });
    expect(nm.sendMail).not.toHaveBeenCalled();
  });
});

// Every recipient refusal is admin copy: the settings page shows it beside the
// Send test email button, which has no recipient field. It names what the admin
// does there, never a request field or an endpoint — the `to` override is
// API-caller detail, documented in `resolveMailTestRecipient`'s TSDoc.
describe('served mail/test — the recipient refusals are admin copy', () => {
  const adminCopy = (message: unknown) => {
    expect(typeof message).toBe('string');
    const text = message as string;
    expect(text).toContain('nothing was sent');
    expect(text).toContain('Send test email');
    expect(text).not.toContain('/api/');
    expect(text).not.toMatch(/request body/i);
    expect(text).not.toMatch(/pass "to"/i);
  };

  it.each([
    ['an account with no email address', [{ id: ADMIN_ID, email: null }], {},
      'Your account has no email address', 'signed in as an admin whose account has an email address'],
    ['an account row that is missing', [], {},
      'Your account has no email address', 'signed in as an admin whose account has an email address'],
    ['a failed account read', [{ id: ADMIN_ID, email: ADMIN_EMAIL }], { userReadFails: true },
      'Could not read your account\'s email address', 'once your account can be read'],
  ] as const)('%s', async (_name, users, opts, opening, remedy) => {
    const { pressSendTest } = await serve([...users], opts);

    const answer = await pressSendTest({});

    expect(answer.status).toBe(400);
    expect(answer.body?.error?.code).toBe('SETTINGS_ACTION_FAILED');
    const message = answer.body?.error?.details?.message;
    expect(message).toMatch(new RegExp(`^${opening}`));
    expect(message).toContain(remedy);
    adminCopy(message);
    expect(nm.sendMail).not.toHaveBeenCalled();
  });

  it('no signed-in user (in-process call)', async () => {
    const { settings } = await serve([{ id: ADMIN_ID, email: ADMIN_EMAIL }]);

    const result = await settings.runAction('mail', 'test', {}, {});

    expect(result.message).toMatch(/^No recipient — nothing was sent\./);
    expect(result.message).toContain('Sign in as an admin whose account has an email address');
    adminCopy(result.message);
    expect(nm.sendMail).not.toHaveBeenCalled();
  });
});

// The answers "Send test email" gives before anything is sent are toasts the
// administrator reads, so they come back in the language the console asks in
// (`Accept-Language`, which the console stamps from the page's own language),
// as the answers after a send already did. Without a language they keep their
// English words. Pinned on the served door: the language travels the real
// settings route, and the refusal is read where the console reads it.
describe('served mail/test — the refusals before a send are in the reader\'s language', () => {
  const ZH = { 'accept-language': 'zh-CN' };
  const zh = MAIL_TEST_COPY['zh-CN'];

  it('an SMTP form with no host answers in Chinese, and nothing is sent', async () => {
    const { pressSendTest } = await serve([{ id: ADMIN_ID, email: ADMIN_EMAIL }]);

    const answer = await pressSendTest({ values: { provider: 'smtp', smtp_host: '' } }, ZH);

    expect(answer.status).toBe(400);
    expect(answer.body?.error?.code).toBe('SETTINGS_ACTION_FAILED');
    expect(answer.body?.error?.details).toMatchObject({ ok: false, severity: 'error' });
    expect(answer.body?.error?.details?.message).toBe(zh.smtpHostRequired);
    expect(nm.sendMail).not.toHaveBeenCalled();
  });

  it('an account with no email address answers in Chinese', async () => {
    const { pressSendTest } = await serve([{ id: ADMIN_ID, email: null }]);

    const answer = await pressSendTest({}, ZH);

    expect(answer.body?.error?.code).toBe('SETTINGS_ACTION_FAILED');
    expect(answer.body?.error?.details?.message).toBe(zh.recipientNoAddress);
    expect(nm.sendMail).not.toHaveBeenCalled();
  });

  it('a provider nothing delivers with, and an API provider with no key, answer in Chinese', async () => {
    const { pressSendTest } = await serve([{ id: ADMIN_ID, email: ADMIN_EMAIL }]);

    const retired = await pressSendTest({ values: { provider: 'sendgrid' } }, ZH);
    expect(retired.body?.error?.details?.message).toBe(zh.providerNotDeliverable('sendgrid', zh.providerFix('sendgrid', '')));
    // The SMTP route the fix names survives the translation.
    expect(retired.body?.error?.details?.message).toContain('smtp.sendgrid.net');

    const keyless = await pressSendTest({ values: { provider: 'resend', api_key: '' } }, ZH);
    expect(keyless.body?.error?.details?.message).toBe(zh.apiKeyRequired('resend'));
    expect(nm.sendMail).not.toHaveBeenCalled();
  });

  it('CONTROL — the answer after a log-only send was already in the reader\'s language', async () => {
    const { pressSendTest } = await serve([{ id: ADMIN_ID, email: ADMIN_EMAIL }]);

    const answer = await pressSendTest({ values: { provider: 'log' } }, ZH);

    expect(answer.body?.error?.details).toMatchObject({ ok: false, severity: 'warning' });
    // The zh-CN sentence, around whatever the live transport is called.
    const [head, tail] = MAIL_DELIVERY_COPY['zh-CN'].testLoggedForm('LIVE').split('LIVE');
    const message = String(answer.body?.error?.details?.message);
    expect(message.startsWith(head) && message.endsWith(tail)).toBe(true);
  });

  it('CONTROL — with no language the same refusal keeps its English words', async () => {
    const { pressSendTest } = await serve([{ id: ADMIN_ID, email: ADMIN_EMAIL }]);

    const answer = await pressSendTest({ values: { provider: 'smtp', smtp_host: '' } });

    expect(answer.body?.error?.details?.message).toBe(MAIL_TEST_COPY.en.smtpHostRequired);
  });
});
