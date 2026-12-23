// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40269] Signing-key rotation across two replicas, on real engines.
 *
 * Two `AuthManager`s, each on its own `ObjectQL` over `@objectstack/driver-sql`,
 * share one SQLite file: neither sees the other's writes pass its engine, which
 * is what two processes on one database are to each other. Only `Date` is faked.
 *
 * What is pinned, one consequence per case:
 *
 *  1. A key signs for the interval, and its successor signs at once after it.
 *     The other replica publishes the successor on its next `/jwks`, although it
 *     held a keyring read before the rotation and saw no write.
 *     So it does when the system was idle at the boundary, and it re-read the
 *     keyring there before anyone had minted the successor.
 *  2. The old key stays published, and verifies its tokens, for the grace period.
 *  3. Replicas that cross the boundary together may each mint a key; both
 *     publish every one, and both verify what the other signed.
 *  4. A key minted before rotation is on, however old, keeps signing and
 *     verifying across the start that gives it an expiry, and rotates one
 *     interval after that start. The next start leaves it alone.
 */

import { describe, it, expect, afterAll, afterEach, beforeEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { compactVerify, createRemoteJWKSet, customFetch } from 'jose';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AuthManager } from './auth-manager.js';
import { AuthPlugin } from './auth-plugin.js';
// The SSO discovery egress guard the source loads with a dynamic import, paid
// here, during collection (check-test-source-alias, "The source reach").
import '@objectstack/core/egress';
import { authIdentityObjects } from './manifest.js';
import {
  SIGNING_KEY_GRACE_PERIOD_SECONDS,
  SIGNING_KEY_ROTATION_INTERVAL_SECONDS,
} from './signing-key-expiry-backfill.js';

const BASE = 'http://localhost:3000';
const JWKS_URL = `${BASE}/api/v1/auth/jwks`;
const SYS = { context: { isSystem: true } } as const;
const USER = 'usr_40269';
const CLIENT = 'client_40269';
const INTERVAL = SIGNING_KEY_ROTATION_INTERVAL_SECONDS * 1000;
const GRACE = SIGNING_KEY_GRACE_PERIOD_SECONDS * 1000;
const MINUTE = 60_000;
const DAY = 86_400_000;
const T0 = Date.parse('2027-01-01T00:00:00.000Z');

const ENV_KEYS = ['OS_MCP_SERVER_ENABLED', 'OS_OIDC_PROVIDER_ENABLED', 'OS_AUTH_SIGNING_KEY_CACHE_TTL_MS'] as const;
const savedEnv: Record<string, string | undefined> = {};
const engines: ObjectQL[] = [];
const dir = mkdtempSync(join(tmpdir(), 'signing-key-rotation-'));
let databases = 0;

beforeEach(() => {
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  process.env.OS_MCP_SERVER_ENABLED = 'true';
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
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
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const kidOf = (jwt: string): string =>
  JSON.parse(Buffer.from(jwt.split('.')[0]!, 'base64url').toString('utf8')).kid;

async function replica(filename: string) {
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename }, useNullAsDefault: true }), true);
  await engine.init();
  for (const object of authIdentityObjects) {
    engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  }
  await engine.syncSchemas();
  vi.spyOn((engine as any).logger, 'info').mockImplementation(() => undefined);
  const manager = new AuthManager({
    secret: 'test-secret-at-least-32-chars-long-40269', baseUrl: BASE, dataEngine: engine as never,
  } as never);
  const api: any = await manager.getApi();
  // The deployment's own door to the document: the routes the plugin mounts.
  const app = new Hono();
  const plugin = new AuthPlugin({ secret: 'test-secret-at-least-32-chars-long-40269', baseUrl: BASE } as never);
  (plugin as any).authManager = manager;
  (plugin as any).registerAuthRoutes({ getRawApp: () => app, getPort: () => 0 }, {
    getService: () => undefined, getServices: () => new Map(), hook: () => undefined, trigger: () => undefined,
    logger: { info: () => undefined, warn: () => undefined, debug: () => undefined, error: () => undefined },
  });
  return {
    engine: engine as any,
    /** `/jwks` as the network sees it, headers included. */
    jwks: async (): Promise<Response> => app.request(JWKS_URL),
    /** A token for this deployment's MCP resource, signed by the jwt plugin. */
    sign: async (): Promise<string> => (await api.signJWT({
      body: {
        payload: {
          sub: USER, azp: CLIENT, scope: 'data:read',
          iss: manager.getAuthIssuer(), aud: manager.getMcpResourceUrl(), iat: Math.floor(Date.now() / 1000),
        },
      },
    })).token,
    verifies: async (token: string) => (await manager.verifyMcpAccessToken(token))?.userId === USER,
    /** The key ids the public `/jwks` document publishes. */
    published: async (): Promise<string[]> => {
      const response = await manager.handleRequest(new Request(`${BASE}/api/v1/auth/jwks`));
      return ((await response.json()) as any).keys.map((k: any) => k.kid);
    },
  };
}

async function twoReplicas() {
  databases += 1;
  const filename = join(dir, `${databases}.db`);
  const a = await replica(filename);
  const b = await replica(filename);
  await a.engine.insert('sys_oauth_consent',
    { client_id: CLIENT, user_id: USER, scopes: JSON.stringify(['data:read']), created_at: new Date(T0 - MINUTE) }, SYS);
  await a.engine.insert('sys_oauth_application',
    { id: `app_${CLIENT}`, client_id: CLIENT, name: 'Rotation', redirect_uris: JSON.stringify(['http://localhost:56789/cb']) }, SYS);
  return { a, b, filename };
}

describe('[#40269] signing keys rotate, on two replicas of one database', () => {
  it('the successor signs once the interval passes, and the other replica publishes it at once', async () => {
    const { a, b } = await twoReplicas();
    const first = kidOf(await a.sign());

    vi.setSystemTime(T0 + INTERVAL - 10 * MINUTE);
    expect(kidOf(await a.sign())).toBe(first);
    expect(await b.published(), 'b holds the keyring from here').toEqual([first]);

    vi.setSystemTime(T0 + INTERVAL + 1_000);
    const second = kidOf(await a.sign());
    expect(second).not.toBe(first);
    expect((await b.published()).sort()).toEqual([first, second].sort());
    expect(kidOf(await b.sign()), 'b signs with the key it found, and mints none').toBe(second);
  }, 60_000);

  it('a replica that re-read the keyring after the expiry, before anyone minted, still publishes the late successor', async () => {
    const { a, b } = await twoReplicas();
    const first = kidOf(await a.sign());

    vi.setSystemTime(T0 + INTERVAL + 2 * MINUTE);
    expect(await b.published()).toEqual([first]);

    vi.setSystemTime(T0 + INTERVAL + 5 * MINUTE);
    const token = await a.sign();
    expect(kidOf(token)).not.toBe(first);
    expect((await b.published()).sort()).toEqual([first, kidOf(token)].sort());
    expect(await b.verifies(token)).toBe(true);
  }, 60_000);

  it('the old key stays published, and verifies its tokens, until the grace period ends', async () => {
    const { a, b } = await twoReplicas();
    vi.setSystemTime(T0 + 1);
    const first = kidOf(await a.sign());
    vi.setSystemTime(T0 + INTERVAL - MINUTE);
    const token = await a.sign();
    expect(kidOf(token)).toBe(first);

    vi.setSystemTime(T0 + INTERVAL + 5 * MINUTE);
    const second = kidOf(await a.sign());
    expect(await b.verifies(token)).toBe(true);

    vi.setSystemTime(T0 + INTERVAL + GRACE - MINUTE);
    expect(await b.published()).toContain(first);
    vi.setSystemTime(T0 + INTERVAL + GRACE + MINUTE);
    expect(await b.published()).toEqual([second]);
  }, 60_000);

  it('replicas that cross the boundary together publish and verify every key either of them minted', async () => {
    const { a, b } = await twoReplicas();
    await a.sign();
    await b.published();

    vi.setSystemTime(T0 + INTERVAL + 1_000);
    const tokens = await Promise.all([a.sign(), b.sign()]);
    for (const at of [a, b]) {
      expect(await at.published()).toEqual(expect.arrayContaining(tokens.map(kidOf)));
      for (const token of tokens) expect(await at.verifies(token)).toBe(true);
    }
  }, 60_000);

  it('a key minted before rotation, however old, is not cut off by the start that gives it an expiry', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { a, filename } = await twoReplicas();
    const old = kidOf(await a.sign());
    await a.engine.update('sys_jwks', { id: old, expires_at: null }, SYS);
    const stamps = () => info.mock.calls.filter(([line]) => String(line).includes('had no expiry')).length;

    const upgrade = T0 + 400 * DAY;
    vi.setSystemTime(upgrade);
    const outstanding = await a.sign();
    expect(kidOf(outstanding), 'it never rotated').toBe(old);

    const upgraded = await replica(filename);
    expect(stamps()).toBe(1);
    expect(await upgraded.published()).toEqual([old]);
    expect(await upgraded.verifies(outstanding)).toBe(true);
    expect(kidOf(await upgraded.sign())).toBe(old);

    // A later start finds nothing to stamp, so it does not push the rotation back.
    vi.setSystemTime(upgrade + 30 * DAY);
    const restarted = await replica(filename);
    expect(stamps()).toBe(1);

    vi.setSystemTime(upgrade + INTERVAL - MINUTE);
    expect(kidOf(await restarted.sign())).toBe(old);
    vi.setSystemTime(upgrade + INTERVAL + 1_000);
    expect(kidOf(await restarted.sign())).not.toBe(old);
    expect(error).not.toHaveBeenCalled();
  }, 60_000);
});

/**
 * A cache between a relying party and the deployment that uses every permission
 * the response's `Cache-Control` gives it: fresh for `max-age` (RFC 9111), then
 * served stale while it revalidates for `stale-while-revalidate` (RFC 5861).
 */
function httpCache(origin: () => Promise<Response>) {
  let stored: { body: string; at: number; control: string } | undefined;
  const seconds = (control: string, name: string) => Number(new RegExp(`(?:^|[ ,])${name}=(\\d+)`).exec(control)?.[1] ?? 0);
  const refresh = async () => {
    const response = await origin();
    stored = { body: await response.text(), at: Date.now(), control: response.headers.get('cache-control') ?? '' };
  };
  const cache = {
    originReads: 0,
    fetch: async (): Promise<Response> => {
      const ageMs = stored ? Date.now() - stored.at : Infinity;
      const freshMs = stored ? seconds(stored.control, 'max-age') * 1000 : 0;
      const staleMs = stored ? seconds(stored.control, 'stale-while-revalidate') * 1000 : 0;
      if (ageMs < freshMs) return new Response(stored!.body);
      const stale = ageMs < freshMs + staleMs ? stored!.body : undefined;
      cache.originReads += 1;
      await refresh();
      return new Response(stale ?? stored!.body);
    },
  };
  return cache;
}

/** A relying party on `jose`: it holds its key set, and re-fetches it for a key id it does not know. */
function relyingParty(cache: ReturnType<typeof httpCache>) {
  const keys = createRemoteJWKSet(new URL(JWKS_URL), { [customFetch]: cache.fetch, cacheMaxAge: Infinity });
  return async (token: string) => (await compactVerify(token, keys)).protectedHeader.kid === kidOf(token);
}

describe('[#42875] a relying party behind a shared cache verifies the new key as soon as it signs', () => {
  // How long before the rotation the cache last read the document: inside the
  // freshness lifetime, and far enough outside it for a stale answer.
  it.each([['1 minute', MINUTE], ['2 hours', 120 * MINUTE]])(
    'the cache read the document %s before the rotation', async (_, before) => {
      const { a, b } = await twoReplicas();
      const cache = httpCache(b.jwks);
      const verify = relyingParty(cache);

      vi.setSystemTime(T0 + 1);
      const first = await a.sign();
      vi.setSystemTime(T0 + INTERVAL - before);
      expect(await verify(first)).toBe(true);

      vi.setSystemTime(T0 + INTERVAL + 1_000);
      const second = await a.sign();
      expect(kidOf(second)).not.toBe(kidOf(first));
      expect(await verify(second)).toBe(true);
      expect(await verify(first), 'the old key is still published').toBe(true);
    }, 60_000);

  it('the cache read the document after the expiry, before anyone minted the successor', async () => {
    const { a, b } = await twoReplicas();
    const cache = httpCache(b.jwks);
    const verify = relyingParty(cache);
    const first = await a.sign();

    vi.setSystemTime(T0 + INTERVAL + MINUTE);
    expect(await verify(first)).toBe(true);
    vi.setSystemTime(T0 + INTERVAL + 2 * MINUTE);
    expect(await verify(await a.sign())).toBe(true);
  }, 60_000);

  it('away from a rotation the document is still cached for five minutes', async () => {
    const { a } = await twoReplicas();
    const cache = httpCache(a.jwks);
    await a.sign();
    for (const at of [0, MINUTE, 5 * MINUTE - 1]) {
      vi.setSystemTime(T0 + at);
      await cache.fetch();
    }
    expect(cache.originReads).toBe(1);
    vi.setSystemTime(T0 + 5 * MINUTE);
    await cache.fetch();
    expect(cache.originReads).toBe(2);
  }, 60_000);
});
