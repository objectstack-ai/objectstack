// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An administrator's create-user stores the phone number it was given.
 *
 * Real `ObjectQL` over `@objectstack/driver-sql` + better-sqlite3, the
 * identity objects from this plugin's own manifest (where
 * `sys_user.phone_number` is `readonly: true`), and a real `AuthManager` with
 * the admin and phoneNumber plugins on. The request goes through the plugin's
 * REAL `POST /admin/create-user` mount, the door the Console's `create_user`
 * action also reaches.
 *
 * Pinned, for an email + phone user and a phone-only user:
 *  - the stored `sys_user` row holds the number in `phone_number`;
 *  - the 200 answers the number that was stored;
 *  - phone + password sign-in succeeds for the created user.
 * Control: with the phoneNumber plugin off the same request is refused, so the
 * cases above judged a deployment where phone sign-in is on.
 *
 * Only the platform-admin gate's session read is a stand-in (the
 * `admin-import-users-invite-link.test.ts` shape); the gate has its own suites.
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

const ORIGIN = 'http://localhost:3000';
const BASE = '/api/v1/auth';
const SECRET = 'test-secret-at-least-32-chars-long-phone-create';
const ADMIN = { id: 'usr_platform_admin_phone', email: 'admin@acme.example.com' };
const PASSWORD = 'A-long-Passw0rd-for-phone-users';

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

async function bootEngine(): Promise<ObjectQL> {
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  for (const object of authIdentityObjects) engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  await engine.syncSchemas();
  return engine;
}

async function bootManager(phoneNumber: boolean): Promise<{ manager: AuthManager; engine: ObjectQL }> {
  const engine = await bootEngine();
  const manager = new AuthManager({
    secret: SECRET,
    baseUrl: ORIGIN,
    dataEngine: engine as never,
    plugins: { admin: true, ...(phoneNumber ? { phoneNumber: true } : {}) },
  } as never);
  return { manager, engine };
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

/** The plugin's REAL routes on a real Hono app; only the gate's session read is a stand-in. */
async function mountRoutes(manager: AuthManager): Promise<Hono> {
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

async function createUser(app: Hono, body: Record<string, unknown>) {
  const res = await app.request(`${ORIGIN}${BASE}/admin/create-user`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify({ mustChangePassword: false, ...body }),
  });
  const answer = (await res.json()) as {
    success?: boolean;
    data?: { user?: { id?: string; email?: string; phoneNumber?: string } };
    error?: { code?: string; message?: string };
  };
  return { status: res.status, answer };
}

async function storedPhone(engine: ObjectQL, userId: string): Promise<unknown> {
  const row = (await engine.findOne('sys_user', { where: { id: userId }, context: { isSystem: true } } as never)) as
    | Record<string, unknown>
    | null;
  return row?.phone_number;
}

async function phoneSignIn(manager: AuthManager, phoneNumber: string) {
  const res = await manager.handleRequest(
    new Request(`${ORIGIN}${BASE}/sign-in/phone-number`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ phoneNumber, password: PASSWORD }),
    }),
  );
  return { status: res.status, text: await res.text() };
}

describe('admin create-user stores the phone number it was given', () => {
  it('email + phone: the row holds the number, the answer is what was stored, phone sign-in succeeds', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { manager, engine } = await bootManager(true);
    const app = await mountRoutes(manager);
    const phone = '+8613700137000';

    const { status, answer } = await createUser(app, {
      email: 'phone2@example.test',
      name: 'Phone Two',
      phoneNumber: phone,
      password: PASSWORD,
    });
    expect(status, JSON.stringify(answer)).toBe(200);
    const userId = answer.data!.user!.id!;
    expect(await storedPhone(engine, userId)).toBe(phone);
    expect(answer.data?.user?.phoneNumber).toBe(phone);

    const signIn = await phoneSignIn(manager, phone);
    expect(signIn.status, signIn.text).toBe(200);
  }, 120_000);

  it('phone only: the row holds the number, the answer is what was stored, phone sign-in succeeds', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { manager, engine } = await bootManager(true);
    const app = await mountRoutes(manager);
    const phone = '+8613600136000';

    const { status, answer } = await createUser(app, { name: 'Phone Only', phoneNumber: phone, password: PASSWORD });
    expect(status, JSON.stringify(answer)).toBe(200);
    const userId = answer.data!.user!.id!;
    expect(await storedPhone(engine, userId)).toBe(phone);
    expect(answer.data?.user?.phoneNumber).toBe(phone);

    const signIn = await phoneSignIn(manager, phone);
    expect(signIn.status, signIn.text).toBe(200);
  }, 120_000);

  it('control: with the phoneNumber plugin off, a phone number is refused and no user is created', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { manager, engine } = await bootManager(false);
    const app = await mountRoutes(manager);

    const { status, answer } = await createUser(app, {
      email: 'phone-off@example.test',
      name: 'Phone Off',
      phoneNumber: '+8613500135000',
      password: PASSWORD,
    });
    expect(status, JSON.stringify(answer)).toBe(400);
    expect(answer.error?.code).toBe('INVALID_REQUEST');
    const rows = (await engine.find('sys_user', {
      where: { email: 'phone-off@example.test' },
      context: { isSystem: true },
    } as never)) as unknown[];
    expect(rows).toHaveLength(0);
  }, 120_000);
});

async function importUsers(app: Hono, body: Record<string, unknown>) {
  const res = await app.request(`${ORIGIN}${BASE}/admin/import-users`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify({ format: 'json', ...body }),
  });
  const answer = (await res.json()) as {
    success?: boolean;
    data?: { rows?: Array<{ ok?: boolean; id?: string; code?: string; field?: string; temporaryPassword?: string }> };
    error?: { code?: string; message?: string };
  };
  return { status: res.status, answer };
}

async function usersWith(engine: ObjectQL, where: Record<string, unknown>): Promise<Array<Record<string, unknown>>> {
  return (await engine.find('sys_user', { where, context: { isSystem: true } } as never)) as Array<
    Record<string, unknown>
  >;
}

async function phoneSignInWith(manager: AuthManager, phoneNumber: string, password: string) {
  const res = await manager.handleRequest(
    new Request(`${ORIGIN}${BASE}/sign-in/phone-number`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ phoneNumber, password }),
    }),
  );
  return { status: res.status, text: await res.text() };
}

describe('admin import-users stores the phone number of an inserted row', () => {
  it('insert: the row holds the number, unverified, and phone + password sign-in succeeds', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { manager, engine } = await bootManager(true);
    const app = await mountRoutes(manager);
    const phoneOnly = '+8613400134000';
    const withEmail = '+8613300133000';

    const { status, answer } = await importUsers(app, {
      mode: 'insert',
      passwordPolicy: 'temporary',
      rows: [
        { name: 'Imported Phone Only', phone_number: phoneOnly },
        { email: 'imported-phone@example.test', name: 'Imported Phone', phone_number: withEmail },
      ],
    });
    expect(status, JSON.stringify(answer)).toBe(200);
    const rows = answer.data!.rows!;
    for (const [index, phone] of [phoneOnly, withEmail].entries()) {
      expect(rows[index]?.ok, JSON.stringify(rows[index])).toBe(true);
      const userId = rows[index]!.id!;
      const [stored] = await usersWith(engine, { id: userId });
      expect(stored?.phone_number).toBe(phone);
      expect(Boolean(stored?.phone_number_verified)).toBe(false);
      const signIn = await phoneSignInWith(manager, phone, rows[index]!.temporaryPassword!);
      expect(signIn.status, signIn.text).toBe(200);
    }
  }, 120_000);

  it('control: upsert matched by email stores the number on the user it matches, as before', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { manager, engine } = await bootManager(true);
    const app = await mountRoutes(manager);
    const email = 'upserted-phone@example.test';
    const phone = '+8613200132000';

    const created = await importUsers(app, { mode: 'insert', passwordPolicy: 'temporary', rows: [{ email, name: 'Up' }] });
    expect(created.answer.data?.rows?.[0]?.ok, JSON.stringify(created.answer)).toBe(true);
    const userId = created.answer.data!.rows![0]!.id!;

    const { status, answer } = await importUsers(app, {
      mode: 'upsert',
      matchBy: 'email',
      passwordPolicy: 'temporary',
      rows: [{ email, name: 'Up', phone_number: phone }],
    });
    expect(status, JSON.stringify(answer)).toBe(200);
    expect(answer.data?.rows?.[0]?.ok, JSON.stringify(answer.data?.rows?.[0])).toBe(true);
    const [stored] = await usersWith(engine, { id: userId });
    expect(stored?.phone_number).toBe(phone);
    expect(await usersWith(engine, { email })).toHaveLength(1);
  }, 120_000);

  it('insert: a number another user signs in with refuses that row only, and creates no user for it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { manager, engine } = await bootManager(true);
    const app = await mountRoutes(manager);
    const held = '+8613100131000';
    const fresh = '+8613000130000';

    const holder = await createUser(app, { email: 'holder@example.test', name: 'Holder', phoneNumber: held, password: PASSWORD });
    expect(holder.status, JSON.stringify(holder.answer)).toBe(200);

    const { status, answer } = await importUsers(app, {
      mode: 'insert',
      passwordPolicy: 'temporary',
      rows: [
        { email: 'second-holder@example.test', name: 'Second', phone_number: held },
        { email: 'fresh-phone@example.test', name: 'Fresh', phone_number: fresh },
      ],
    });
    expect(status, JSON.stringify(answer)).toBe(200);
    const [refused, landed] = answer.data!.rows!;
    expect(refused?.ok, JSON.stringify(refused)).toBe(false);
    expect(refused?.code).toBe('USER_ALREADY_EXISTS');
    expect(refused?.field).toBe('phone_number');
    expect(await usersWith(engine, { email: 'second-holder@example.test' })).toHaveLength(0);
    expect(await usersWith(engine, { phone_number: held })).toHaveLength(1);

    expect(landed?.ok, JSON.stringify(landed)).toBe(true);
    const [stored] = await usersWith(engine, { id: landed!.id! });
    expect(stored?.phone_number).toBe(fresh);
  }, 120_000);
});
