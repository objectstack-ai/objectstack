// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The signer heals itself from a keyring it cannot use, inside the re-read
 * floor rather than the (one-hour) keyring bound.
 *
 * The documented fix for an `OS_AUTH_SECRET` change is deleting the `sys_jwks`
 * rows encrypted under the old secret. That delete is made at the database —
 * `sys_jwks` has no data-API door — so the engine's write seam never sees it,
 * and only the bound would retire the held keyring. `buildJwtPlugin` therefore
 * retires it on a signing failure, at most once per
 * `UNKNOWN_SIGNING_KEY_REREAD_FLOOR_MS` (`signing-key-read-cache.ts`).
 *
 * The composition: a real `AuthManager` on a real `ObjectQL` over
 * `@objectstack/driver-sql` + better-sqlite3. One manager mints the key under
 * one secret; a second manager on the same database runs under another secret,
 * so every signature it attempts fails to decrypt that key — the failure the
 * remedy is for. The row is then deleted at the DRIVER, below the engine.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AuthManager } from './auth-manager.js';
// The SSO discovery egress guard the source loads with a dynamic import, paid
// here, during collection (check-test-source-alias, "The source reach").
import '@objectstack/core/egress';
import { authIdentityObjects } from './manifest.js';
import { UNKNOWN_SIGNING_KEY_REREAD_FLOOR_MS } from './signing-key-read-cache.js';

const BASE = 'http://localhost:3000';
const SYS = { context: { isSystem: true } } as const;

const ENV_KEYS = ['OS_MCP_SERVER_ENABLED', 'OS_OIDC_PROVIDER_ENABLED', 'OS_AUTH_SIGNING_KEY_CACHE_TTL_MS'] as const;
const savedEnv: Record<string, string | undefined> = {};
const engines: ObjectQL[] = [];

beforeEach(() => {
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  process.env.OS_MCP_SERVER_ENABLED = 'true';
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  while (engines.length) {
    try {
      await (engines.pop() as unknown as { destroy?(): Promise<void> })?.destroy?.();
    } catch {
      /* noop */
    }
  }
});

async function realEngine() {
  const engine = new ObjectQL();
  engines.push(engine);
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of authIdentityObjects) {
    engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  }
  await engine.syncSchemas();
  vi.spyOn((engine as any).logger, 'info').mockImplementation(() => undefined);
  return { engine, driver };
}

const PASSWORD = 'S3cure!Passw0rd-keyring';

const signUp = (manager: AuthManager, email: string) =>
  manager.handleRequest(
    new Request(`${BASE}/api/v1/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD, name: 'Keyring Heal' }),
    }),
  );

/** A fresh session under `manager`'s own secret — the cookie the old secret signed does not verify there. */
const signIn = (manager: AuthManager, email: string) =>
  manager.handleRequest(
    new Request(`${BASE}/api/v1/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD }),
    }),
  );

const cookieFrom = (response: Response): string =>
  (response.headers.getSetCookie?.() ?? [response.headers.get('set-cookie') ?? ''])
    .map((c) => c.split(';')[0])
    .filter(Boolean)
    .join('; ');

/** Whether an HTTP `/get-session` carried a signed `set-auth-jwt` header. */
const signs = async (manager: AuthManager, cookie: string): Promise<boolean> => {
  const response = await manager.handleRequest(new Request(`${BASE}/api/v1/auth/get-session`, { headers: { cookie } }));
  expect(response.status).toBe(200);
  return Boolean(response.headers.get('set-auth-jwt'));
};

describe('a JWT signing failure retires the held keyring under the re-read floor', () => {
  it('a key deleted below the engine after an auth-secret change stops being served within the floor, not the bound', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-08T01:00:00Z'));
    const { engine, driver } = await realEngine();

    // The key, minted and encrypted under the old secret.
    const before = new AuthManager({ secret: 'old-secret-at-least-32-chars-long-keyring', baseUrl: BASE, dataEngine: engine as never } as never);
    const first = await signUp(before, 'heal@example.com');
    expect(await signs(before, cookieFrom(first))).toBe(true);
    const [stored] = (await engine.find('sys_jwks', { ...SYS })) as Array<{ id: string }>;
    expect(stored).toBeTruthy();

    // The deployment now runs under a new secret: that key cannot be decrypted.
    const after = new AuthManager({ secret: 'new-secret-at-least-32-chars-long-keyring', baseUrl: BASE, dataEngine: engine as never } as never);
    const signedIn = await signIn(after, 'heal@example.com');
    expect(signedIn.status).toBe(200);
    const cookie = cookieFrom(signedIn);
    // The first failure retired the held keyring at once, so the next signing
    // read the table again — the same undecryptable row, held anew — and
    // failed inside the floor, which left it held.
    expect(await signs(after, cookie)).toBe(false);
    expect(await signs(after, cookie)).toBe(false);

    // The remedy: delete the row at the database, where no engine middleware sees it.
    await driver.delete('sys_jwks', stored!.id);
    expect((await engine.find('sys_jwks', { ...SYS })) as unknown[]).toHaveLength(0);

    // Inside the floor the held keyring still names the deleted key.
    vi.setSystemTime(Date.now() + UNKNOWN_SIGNING_KEY_REREAD_FLOOR_MS - 1_000);
    expect(await signs(after, cookie)).toBe(false);

    // Past the floor, the next failure retires it, and the signing after that
    // reads the table, mints a key under the new secret, and signs — long
    // before the one-hour bound would have lapsed.
    vi.setSystemTime(Date.now() + 1_000);
    expect(await signs(after, cookie)).toBe(false);
    expect(await signs(after, cookie)).toBe(true);
  });
});
