// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The identity import judges an email row reachable by whether mail actually
 * leaves this deployment — `AuthManager.isEmailDeliveryLive()`, the one
 * deliverability rule the sign-up gate, the served `emailDelivery` flag and
 * the invitation outcome already read — and NOT by whether an email service
 * object is wired, which is true on every default boot (the stock `log`
 * transport is wired and answers `isConfigured() === false`).
 *
 * Judged on the wired accessor, a deployment with no mail transport took the
 * invite path for every email row under `auto`: the user row landed with no
 * credential, an invitation token was minted for a mail that never left, the
 * result reported `delivery: 'email'`, and nobody could sign in.
 *
 * Driven on a real stack (the `admin-import-users-password-length` shape):
 * real `ObjectQL` over `@objectstack/driver-sql` + better-sqlite3, a real
 * `AuthManager`, and the plugin's REAL `POST /admin/import-users` mount, so
 * the pins hold the route's wiring of the reachability dep, not a replica of
 * it. Only the platform-admin gate's session read is a stand-in.
 *
 * Pinned:
 *  ① `auto`, an email service registered whose delivery is not live: the row
 *    answers `delivery: 'temporary'` with a `temporaryPassword`, a credential
 *    row exists, and the user signs in with that password.
 *  ② `auto`, an email service that does not answer `isConfigured` at all:
 *    unknown is not live, so the same fallback.
 *  ③ `invite`, delivery not live: refused up front with
 *    `EMAIL_SERVICE_REQUIRED`, and no user is created.
 *  ④ Control — `auto`, delivery live: the row is invited by email and carries
 *    no temporary password.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
// The SSO discovery egress guard the source loads with a dynamic import, paid
// here, during collection (check-test-source-alias, "The source reach").
import '@objectstack/core/egress';
import { Hono } from 'hono';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { PluginContext } from '@objectstack/core';
import { AuthManager } from './auth-manager.js';
import { AuthPlugin } from './auth-plugin.js';
import { authIdentityObjects } from './manifest.js';

const ORIGIN = 'https://acme.example.com';
const BASE = '/api/v1/auth';
const SECRET = 'test-secret-at-least-32-chars-long-delivery-live';
const ADMIN = { id: 'admin-delivery-live', email: 'ada.admin@acme.example.com' };

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (engines.length) {
    try {
      await (engines.pop() as unknown as { destroy?(): Promise<void> })?.destroy?.();
    } catch {
      /* noop */
    }
  }
});

type EmailWiring = 'not-live' | 'no-member' | 'live';

async function bootStack(email: EmailWiring): Promise<{ manager: AuthManager; engine: ObjectQL; sent: string[] }> {
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  for (const object of authIdentityObjects) engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  await engine.syncSchemas();
  const manager = new AuthManager({
    secret: SECRET,
    baseUrl: ORIGIN,
    dataEngine: engine as never,
    plugins: { admin: true },
  } as never);
  const sent: string[] = [];
  const service: Record<string, unknown> = {
    sendTemplate: async (input: { to?: string | { address?: string } }) => {
      const to = input?.to;
      sent.push(typeof to === 'string' ? to : String(to?.address ?? ''));
      return { status: 'sent' };
    },
  };
  if (email === 'not-live') service.isConfigured = () => false;
  if (email === 'live') service.isConfigured = () => true;
  manager.setEmailService(service as never);
  return { manager, engine, sent };
}

const mockCtx = (): PluginContext =>
  ({
    registerService: vi.fn(),
    getService: vi.fn((name: string) => (name === 'manifest' ? { register: vi.fn() } : undefined)),
    getServices: vi.fn(() => new Map()),
    hook: vi.fn(),
    trigger: vi.fn(),
    logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    getKernel: vi.fn(),
  }) as unknown as PluginContext;

/** The plugin's REAL route registration; only the gate's session read is a stand-in. */
async function mountImport(manager: AuthManager): Promise<Hono> {
  const app = new Hono();
  const ctx = mockCtx();
  const plugin = new AuthPlugin({ secret: SECRET, plugins: { oidcProvider: false } });
  await plugin.init(ctx);
  const realApi = await manager.getApi();
  const gated = new Proxy(manager, {
    get(target, key) {
      if (key === 'getApi') {
        return async () => ({ ...realApi, getSession: async () => ({ user: { ...ADMIN, isPlatformAdmin: true } }) });
      }
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  (plugin as unknown as { authManager: unknown }).authManager = gated;
  (plugin as unknown as {
    registerAuthRoutes(server: unknown, ctx: PluginContext): void;
  }).registerAuthRoutes({ getRawApp: () => app, getPort: () => 0 }, ctx);
  return app;
}

async function postImport(
  app: Hono,
  email: string,
  passwordPolicy: 'auto' | 'invite',
): Promise<{ status: number; body: any }> {
  const res = await app.request(`${ORIGIN}${BASE}/admin/import-users`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify({ format: 'json', mode: 'insert', passwordPolicy, rows: [{ email, name: 'Imported' }] }),
  });
  return { status: res.status, body: await res.json() };
}

async function signIn(manager: AuthManager, email: string, password: string): Promise<Response> {
  return manager.handleRequest(
    new Request(`${ORIGIN}${BASE}/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ email, password }),
    }),
  );
}

async function userIdOf(engine: ObjectQL, email: string): Promise<string | undefined> {
  const rows = (await engine.find('sys_user', { where: { email } } as never)) as Array<{ id: string }>;
  return rows[0]?.id;
}

async function credentialRowsOf(engine: ObjectQL, userId: string): Promise<Array<Record<string, unknown>>> {
  const rows = (await engine.find('sys_account', { where: { user_id: userId } } as never)) as Array<Record<string, unknown>>;
  return rows.filter((r) => r.provider_id === 'credential');
}

describe('the identity import judges email reachability by live delivery, not by a wired service', () => {
  it('① auto, email service registered but delivery not live: a temporary password the user signs in with', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { manager, engine, sent } = await bootStack('not-live');
    const app = await mountImport(manager);
    const email = 'no-mail@acme.example.com';

    const { status, body } = await postImport(app, email, 'auto');

    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.data.summary).toMatchObject({ created: 1, errors: 0 });
    const row = body.data.rows[0];
    expect(row.delivery).toBe('temporary');
    expect(typeof row.temporaryPassword).toBe('string');
    expect(String(row.temporaryPassword).length).toBeGreaterThanOrEqual(16);
    expect(sent, 'no invitation mail is attempted on a deployment whose mail does not leave').toEqual([]);

    const userId = await userIdOf(engine, email);
    expect(userId).toBeTruthy();
    const credentials = await credentialRowsOf(engine, userId!);
    expect(credentials, 'the fallback leaves a credential row').toHaveLength(1);

    const res = await signIn(manager, email, String(row.temporaryPassword));
    expect(res.status, await res.clone().text()).toBe(200);
  });

  it('② auto, an email service that does not answer isConfigured: unknown is not live, the same fallback', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { manager, sent } = await bootStack('no-member');
    const app = await mountImport(manager);
    const email = 'unknown-mail@acme.example.com';

    const { status, body } = await postImport(app, email, 'auto');

    expect(status, JSON.stringify(body)).toBe(200);
    const row = body.data.rows[0];
    expect(row.delivery).toBe('temporary');
    expect(sent).toEqual([]);
    const res = await signIn(manager, email, String(row.temporaryPassword));
    expect(res.status, await res.clone().text()).toBe(200);
  });

  it('③ invite, delivery not live: refused up front with EMAIL_SERVICE_REQUIRED, no user created', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { manager, engine, sent } = await bootStack('not-live');
    const app = await mountImport(manager);
    const email = 'refused@acme.example.com';

    const { status, body } = await postImport(app, email, 'invite');

    expect(status).toBe(400);
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('EMAIL_SERVICE_REQUIRED');
    expect(await userIdOf(engine, email)).toBeUndefined();
    expect(sent).toEqual([]);
  });

  it('④ control: auto, delivery live: the row is invited by email and carries no temporary password', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const { manager, sent } = await bootStack('live');
    const app = await mountImport(manager);
    const email = 'mailed@acme.example.com';

    const { status, body } = await postImport(app, email, 'auto');

    expect(status, JSON.stringify(body)).toBe(200);
    const row = body.data.rows[0];
    expect(row.delivery).toBe('email');
    expect(row.temporaryPassword).toBeUndefined();
    expect(sent).toContain(email);
  });
});
