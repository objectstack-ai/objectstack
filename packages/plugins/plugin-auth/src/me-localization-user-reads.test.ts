// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42403] `GET /auth/me/localization` reads no `sys_user` row its own identity
 * round has already read — on a real `ObjectQL` over `@objectstack/driver-sql`
 * + better-sqlite3, this plugin's identity objects, a real `AuthManager` and
 * the real endpoint, with every read counted at the driver.
 *
 * The control in each case is `GET /me/apps` in the same state: the same
 * identity round with nothing of its own to read from `sys_user`. So
 * "localization reads as many as apps" is "the route adds none", whatever the
 * round itself costs under that configuration.
 *
 * Where both process caches answer the round (grants and session read), the
 * round reads no `sys_user` row, and the route's one read is the first of the
 * request: it must stay, because a cached row may be as old as the cache's TTL
 * for a write another instance made. That case is pinned too, with the write.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
// Paid during collection, not inside a case's clocked window (check-test-source-alias).
import '@objectstack/core/egress';
import { Hono } from 'hono';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMetadataActivation } from '@objectstack/platform-objects/system';
import { registerCurrentUserEndpoints } from '@objectstack/plugin-hono-server';
import { securityObjects } from '@objectstack/plugin-security';
import { AuthManager } from './auth-manager.js';
import { authIdentityObjects } from './manifest.js';
import { SESSION_READ_CACHE_TTL_ENV } from './session-read-cache.js';

const BASE = 'http://localhost:3000';
const AUTH = `${BASE}/api/v1/auth`;
const GRANTS_CACHE_TTL_ENV = 'OS_AUTHZ_GRANTS_CACHE_TTL_MS';
const SYS = { context: { isSystem: true } } as const;

const engines: ObjectQL[] = [];
const savedEnv = Object.fromEntries([SESSION_READ_CACHE_TTL_ENV, GRANTS_CACHE_TTL_ENV].map((k) => [k, process.env[k]]));
afterEach(async () => {
  vi.restoreAllMocks();
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  while (engines.length) {
    try {
      await (engines.pop() as unknown as { destroy?(): Promise<void> })?.destroy?.();
    } catch {
      /* noop */
    }
  }
});

async function rig(ttl: { session: string; grants: string }) {
  process.env[SESSION_READ_CACHE_TTL_ENV] = ttl.session;
  process.env[GRANTS_CACHE_TTL_ENV] = ttl.grants;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  const engine = new ObjectQL();
  engines.push(engine);
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of authIdentityObjects) engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  // The tables the grant resolution reads beside this plugin's own.
  for (const object of [...securityObjects, SysMetadataActivation]) engine.registry.registerObject(object as never, '@objectstack/plugin-security');
  await engine.syncSchemas();
  const reads: string[] = [];
  for (const verb of ['find', 'findOne'] as const) {
    const original = (driver as any)[verb].bind(driver);
    (driver as any)[verb] = async (object: string, ...rest: unknown[]) => {
      reads.push(String(object));
      return original(object, ...rest);
    };
  }
  const manager = new AuthManager({ secret: 'test-secret-at-least-32-chars-long-42403', baseUrl: BASE, dataEngine: engine as never } as never);
  const signedUp = await manager.handleRequest(new Request(`${AUTH}/sign-up/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: 'locale@example.com', password: 'password-42403-locale', name: 'Locale' }),
  }));
  expect(signedUp.status, await signedUp.clone().text()).toBe(200);
  const userId = ((await signedUp.json()) as any).user.id as string;
  const cookie = signedUp.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

  const services: Record<string, unknown> = { auth: manager, objectql: engine };
  const app = new Hono();
  registerCurrentUserEndpoints({
    rawApp: app,
    ctx: {
      logger: { debug() {}, warn() {} },
      getService: <T,>(name: string): T => {
        if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
        return services[name] as T;
      },
    },
  });
  const get = async (path: string) => {
    reads.length = 0;
    const response = await app.request(`${BASE}/api/v1${path}`, { headers: { cookie, 'accept-language': 'ja-JP' } });
    expect(response.status).toBe(200);
    return { body: (await response.json()) as any, userReads: reads.filter((o) => o === 'sys_user').length };
  };
  return {
    driver,
    localization: () => get('/auth/me/localization'),
    apps: () => get('/me/apps'),
    setLocale: (locale: string | null) => engine.update('sys_user', { id: userId, locale } as never, SYS as never),
    userId,
  };
}

const HOUR = '3600000';

describe('[#42403] /auth/me/localization adds no sys_user read to an identity round that read the row', () => {
  it.each([
    ['the shipped defaults: session read cached, grants resolved per request', { session: HOUR, grants: '0' }],
    ['no cache at all', { session: '0', grants: '0' }],
    ['grants cached, session read per request', { session: '0', grants: HOUR }],
  ])('%s', async (_name, ttl) => {
    const r = await rig(ttl);
    await r.setLocale('zh-CN');
    // Warm: the first request of a process also writes (its signing key).
    await r.localization();
    await r.localization();

    const round = await r.apps();
    expect(round.userReads).toBeGreaterThan(0);
    const answer = await r.localization();
    expect(answer.userReads).toBe(round.userReads);
    expect(answer.body).toEqual({ authenticated: true, currency: null, locale: 'zh-CN', timezone: 'UTC', organizationLocale: null });

    // The language the user just changed is the next answer, unset included.
    await r.setLocale('fr-FR');
    expect((await r.localization()).body.locale).toBe('fr-FR');
    // Unset: the request's own language answers.
    await r.setLocale(null);
    expect((await r.localization()).body.locale).toBe('ja-JP');
  }, 60_000);

  it('both caches answer the round: the route\'s own read is the only one, and it sees a write made outside this process', async () => {
    const r = await rig({ session: HOUR, grants: HOUR });
    await r.setLocale('zh-CN');
    await r.localization();
    await r.localization();
    expect((await r.apps()).userReads).toBe(0);

    const answer = await r.localization();
    expect([answer.userReads, answer.body.locale]).toEqual([1, 'zh-CN']);

    // Below the engine, as another instance's write is: neither cache sees it.
    await (r.driver as any).knex('sys_user').where({ id: r.userId }).update({ locale: 'fr-FR' });
    expect((await r.localization()).body.locale).toBe('fr-FR');
  }, 60_000);
});
