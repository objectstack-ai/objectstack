// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42430] The session read cache on a real engine: a real `ObjectQL` over
 * `@objectstack/driver-sql` + better-sqlite3, this plugin's identity objects
 * and a real `AuthManager`, the driver wrapped below the engine so every read
 * is counted by object.
 *
 * Pinned (the card's "How to verify"):
 *  - knob `0`: every request reads `sys_session` and `sys_user`, as before;
 *  - knob on: the second request with the same token reads neither;
 *  - a revoke, a sign-out, a password-change stamp and a ban, written in this
 *    process, make the very next request answer as it does with the cache off;
 *  - the heartbeat write does not cause a miss;
 *  - an entry is not served past the session's `expires_at`;
 *  - a read asking `disableCookieCache: true` reads the store;
 *  - a write made outside the engine is seen once the host evicts.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
// Paid during collection, not inside a case's clocked window (check-test-source-alias).
import '@objectstack/core/egress';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { inProcessSessionReadInput } from '@objectstack/types';
import { AuthManager } from './auth-manager.js';
import { authIdentityObjects } from './manifest.js';
import { SESSION_READ_CACHE_TTL_ENV } from './session-read-cache.js';

const BASE = 'http://localhost:3000';
const AUTH = `${BASE}/api/v1/auth`;
const SECRET = 'test-secret-at-least-32-chars-long-42430';
const SYS = { context: { isSystem: true } } as const;

const engines: ObjectQL[] = [];
const savedEnv = process.env[SESSION_READ_CACHE_TTL_ENV];
afterEach(async () => {
  vi.restoreAllMocks();
  if (savedEnv === undefined) delete process.env[SESSION_READ_CACHE_TTL_ENV];
  else process.env[SESSION_READ_CACHE_TTL_ENV] = savedEnv;
  while (engines.length) {
    try {
      await (engines.pop() as unknown as { destroy?(): Promise<void> })?.destroy?.();
    } catch {
      /* noop */
    }
  }
});

const cookieFrom = (response: Response): string =>
  (response.headers.getSetCookie?.() ?? [response.headers.get('set-cookie') ?? ''])
    .map((c) => c.split(';')[0])
    .filter(Boolean)
    .join('; ');

/** Record the object of every driver read while `on`. */
function countReads(driver: Record<string, any>) {
  const state = { on: false, objects: [] as string[] };
  for (const verb of ['find', 'findOne', 'count', 'aggregate']) {
    const original = driver[verb]?.bind(driver);
    if (!original) continue;
    driver[verb] = async (object: string, ...rest: unknown[]) => {
      if (state.on) state.objects.push(String(object));
      return original(object, ...rest);
    };
  }
  return {
    async measure<T>(run: () => Promise<T>): Promise<{ result: T; sys_session: number; sys_user: number; objects: string[] }> {
      state.objects = [];
      state.on = true;
      try {
        const result = await run();
        const objects = [...state.objects];
        return {
          result,
          objects,
          sys_session: objects.filter((o) => o === 'sys_session').length,
          sys_user: objects.filter((o) => o === 'sys_user').length,
        };
      } finally {
        state.on = false;
      }
    },
  };
}

async function rig(ttl: string | undefined, extra: Record<string, unknown> = {}) {
  if (ttl === undefined) delete process.env[SESSION_READ_CACHE_TTL_ENV];
  else process.env[SESSION_READ_CACHE_TTL_ENV] = ttl;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  const engine = new ObjectQL();
  engines.push(engine);
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of authIdentityObjects) engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  await engine.syncSchemas();
  vi.spyOn((engine as any).logger, 'info').mockImplementation(() => undefined);
  const reads = countReads(driver as unknown as Record<string, any>);
  const manager = new AuthManager({ secret: SECRET, baseUrl: BASE, dataEngine: engine as never, ...extra } as never);
  const signedUp = await manager.handleRequest(new Request(`${AUTH}/sign-up/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: 'cache@example.com', password: 'password-42430-cache', name: 'Cache' }),
  }));
  expect(signedUp.status, await signedUp.clone().text()).toBe(200);
  const cookie = cookieFrom(signedUp);
  const api: any = await manager.getApi();
  const headers = new Headers({ cookie });
  const read = (query?: Record<string, unknown>) =>
    api.getSession(query ? { ...inProcessSessionReadInput(headers), query: { ...(inProcessSessionReadInput(headers).query ?? {}), ...query } } : inProcessSessionReadInput(headers));
  const first: any = await read();
  expect(first?.user?.email).toBe('cache@example.com');
  return { engine, driver, manager, api, reads, cookie, headers, read, userId: first.user.id as string, sessionId: first.session.id as string };
}

describe('[#42430] knob 0 — the uncached path', () => {
  it('every request reads sys_session and sys_user, and getApi() is the vendor api object', async () => {
    const r = await rig('0');
    const auth: any = await (r.manager as any).getOrCreateAuth();
    expect(r.api).toBe(auth.api);
    for (let i = 0; i < 3; i++) {
      const run = await r.reads.measure(() => r.read());
      expect((run.result as any)?.user?.id).toBe(r.userId);
      expect(run.sys_session).toBeGreaterThanOrEqual(1);
      expect(run.sys_user).toBeGreaterThanOrEqual(1);
    }
  }, 60_000);
});

describe('[#42430] knob on (the one-hour default)', () => {
  it('the second request with the same token reads neither sys_session nor sys_user for the caller', async () => {
    const off = await rig('0');
    await off.read();
    const uncached = await off.reads.measure(() => off.read());

    const r = await rig(undefined);
    await r.read();
    const cached = await r.reads.measure(() => r.read());
    expect((cached.result as any)?.user?.id).toBe(r.userId);
    expect(cached.sys_session).toBe(0);
    // The caller's user row is not read; any sys_user read left belongs to a
    // reader other than the session read, and the uncached path pays it too.
    expect(cached.sys_user).toBe(uncached.sys_user - 1);
    expect(uncached.sys_session).toBeGreaterThanOrEqual(1);
  }, 60_000);

  it('HTTP GET /get-session is served from the same entry', async () => {
    const r = await rig(undefined);
    const get = () => r.manager.handleRequest(new Request(`${AUTH}/get-session`, { headers: { cookie: r.cookie } }));
    await get();
    const run = await r.reads.measure(async () => (await get()).json());
    expect((run.result as any)?.user?.id).toBe(r.userId);
    expect(run.sys_session).toBe(0);
  }, 60_000);

  it('a revoke written through the engine fails the very next request', async () => {
    const r = await rig(undefined);
    await r.read();
    await r.engine.update('sys_session', {
      id: r.sessionId, revoked_at: new Date(), expires_at: new Date(Date.now() - 1000), revoke_reason: 'test',
    }, SYS as never);
    expect(await r.read()).toBeNull();
  }, 60_000);

  it('a sign-out fails the very next request', async () => {
    const r = await rig(undefined);
    await r.read();
    const out = await r.manager.handleRequest(new Request(`${AUTH}/sign-out`, {
      method: 'POST', headers: { cookie: r.cookie, origin: BASE, 'Content-Type': 'application/json' }, body: '{}',
    }));
    expect(out.status).toBe(200);
    expect(await r.read()).toBeNull();
  }, 60_000);

  it('a user write (password-change stamp, ban) is seen by the very next request', async () => {
    const r = await rig(undefined);
    await r.read();
    await r.engine.update('sys_user', { id: r.userId, name: 'Renamed' }, SYS as never);
    const run = await r.reads.measure(() => r.read());
    expect((run.result as any)?.user?.name).toBe('Renamed');
    expect(run.sys_user).toBeGreaterThanOrEqual(1);
    await r.engine.update('sys_user', { id: r.userId, name: 'Renamed again' }, SYS as never);
    expect(((await r.read()) as any)?.user?.name).toBe('Renamed again');
  }, 60_000);

  it('the heartbeat write refreshes the entry and does not cause a miss', async () => {
    const r = await rig(undefined);
    await r.read();
    const at = new Date(Date.now() + 60_000);
    await r.engine.update('sys_session', { id: r.sessionId, last_activity_at: at }, SYS as never);
    const run = await r.reads.measure(() => r.read());
    expect((run.result as any)?.user?.id).toBe(r.userId);
    expect(run.sys_session).toBe(0);
  }, 60_000);

  // [#46461] `driver` is below the engine, so its writes stand for another process's.
  const beatAfter = async (end: (r: Awaited<ReturnType<typeof rig>>) => unknown) => {
    const r = await rig(undefined);
    await r.read();
    const start = Date.now();
    vi.setSystemTime(start);
    try {
      await end(r);
      expect(((await r.read()) as any)?.user?.id, 'nothing is known here before the heartbeat').toBe(r.userId);
      vi.setSystemTime(start + 61_000);
      const beat = await r.reads.measure(() => r.read());
      return { beat, next: (await r.read()) as any, userId: r.userId };
    } finally {
      vi.useRealTimers();
    }
  };

  it.each<[string, (r: Awaited<ReturnType<typeof rig>>) => unknown]>([
    ['revoked', (r) => r.driver.update('sys_session', r.sessionId, { revoked_at: new Date() })],
    ['expired', (r) => r.driver.update('sys_session', r.sessionId, { expires_at: new Date(Date.now() - 1000) })],
    ['deleted', (r) => r.driver.delete('sys_session', r.sessionId)],
    ['gave to another user', (r) => r.driver.update('sys_session', r.sessionId, { user_id: 'someone_else' })],
  ])('a session another process %s stops being held at the next heartbeat, at no extra read', async (_label, end) => {
    const live = await beatAfter(() => undefined);
    const ended = await beatAfter(end);
    expect(ended.next?.user?.id).not.toBe(ended.userId);
    expect(ended.beat.sys_session, 'the heartbeat write answers the row').toBe(live.beat.sys_session);
    expect(live.next?.user?.id, 'control: a session that holds goes on').toBe(live.userId);
  }, 60_000);

  it.each<[string, () => Promise<unknown>]>([
    ['answers with a count', async () => 1],
    ['answers with an empty row', async () => ({})],
    ['fails', async () => { throw new Error('store down'); }],
  ])('a heartbeat the driver %s changes nothing', async (_label, answer) => {
    const r = await rig(undefined);
    await r.read();
    vi.spyOn(r.driver, 'update').mockImplementation(answer as never);
    await r.engine.update('sys_session', { id: r.sessionId, last_activity_at: new Date() }, SYS as never).catch(() => undefined);
    const run = await r.reads.measure(() => r.read());
    expect((run.result as any)?.user?.id).toBe(r.userId);
    expect(run.sys_session).toBe(0);
  }, 60_000);

  it('an entry is not served past the session\'s expires_at', async () => {
    const r = await rig(undefined);
    await r.read();
    const realNow = Date.now;
    const session = (await r.engine.findOne('sys_session', { where: { id: r.sessionId }, ...SYS } as never)) as any;
    const expiresAt = new Date(session.expires_at).getTime();
    vi.spyOn(Date, 'now').mockImplementation(() => expiresAt + 1000);
    try {
      const run = await r.reads.measure(() => r.read());
      expect(run.sys_session).toBeGreaterThanOrEqual(1);
    } finally {
      Date.now = realNow;
    }
  }, 60_000);

  it('a read asking disableCookieCache: true reads the store', async () => {
    const r = await rig(undefined);
    await r.read();
    const run = await r.reads.measure(() => r.read({ disableCookieCache: true }));
    expect((run.result as any)?.user?.id).toBe(r.userId);
    expect(run.sys_session).toBeGreaterThanOrEqual(1);
  }, 60_000);

  it('a write outside the engine is seen once the host evicts', async () => {
    const r = await rig(undefined);
    await r.read();
    // An out-of-process write: the row is revoked at the store, below this engine.
    await (r.driver as any).update('sys_session', r.sessionId, {
      revoked_at: new Date().toISOString(), expires_at: new Date(Date.now() - 1000).toISOString(),
    });
    expect(((await r.read()) as any)?.session?.id, 'unseen until evicted: the bound the knob documents').toBe(r.sessionId);
    r.manager.evictSessionReads({ userId: r.userId });
    expect(await r.read()).toBeNull();
  }, 60_000);

  it('a revoke and a user write inside engine.transaction are seen on the first request after the commit', async () => {
    const r = await rig(undefined);
    await r.read();
    await (r.engine as any).transaction(async () => {
      await r.engine.update('sys_user', { id: r.userId, name: 'In a unit' }, SYS as never);
    });
    expect(((await r.read()) as any)?.user?.name).toBe('In a unit');
    await (r.engine as any).transaction(async () => {
      await r.engine.update('sys_session', {
        id: r.sessionId, revoked_at: new Date(), expires_at: new Date(Date.now() - 1000), revoke_reason: 'test',
      }, SYS as never);
    });
    expect(await r.read()).toBeNull();
  }, 60_000);

  it('a user write in a unit that rolls back is never served afterwards, however long the unit stayed open', async () => {
    const r = await rig(undefined);
    const name = ((await r.read()) as any)?.user?.name;
    const realNow = Date.now;
    const t0 = realNow();
    try {
      await (r.engine as any).transaction(async () => {
        await r.engine.update('sys_user', { id: r.userId, name: 'Never committed' }, SYS as never);
        // The unit stays open well past any timer; a request inside it reads the unit's row.
        vi.spyOn(Date, 'now').mockImplementation(() => t0 + 30 * 60_000);
        expect(((await r.read()) as any)?.user?.name).toBe('Never committed');
        throw new Error('roll back');
      }).catch((err: unknown) => {
        if ((err as Error)?.message !== 'roll back') throw err;
      });
      expect(((await r.read()) as any)?.user?.name, 'the rolled-back row is not held').toBe(name);
    } finally {
      Date.now = realNow;
    }
  }, 60_000);

  it('an idle verdict on the held row is confirmed on the store: another instance\'s heartbeat keeps the session', async () => {
    const r = await rig(undefined, { sessionIdleTimeoutMinutes: 30 });
    await r.read();
    const realNow = Date.now;
    const t0 = realNow();
    // 40 minutes on: this process's held row says idle, but another instance
    // stamped the store a minute ago (a driver write, below this engine).
    vi.spyOn(Date, 'now').mockImplementation(() => t0 + 40 * 60_000);
    try {
      await (r.driver as any).update('sys_session', r.sessionId, { last_activity_at: new Date(t0 + 39 * 60_000).toISOString() });
      const answer: any = await r.read();
      expect(answer?.session?.id).toBe(r.sessionId);
      const row: any = await r.engine.findOne('sys_session', { where: { id: r.sessionId }, ...SYS } as never);
      expect(row.revoked_at ?? null).toBeNull();
    } finally {
      Date.now = realNow;
    }
  }, 60_000);

  it('a session idle on the store too is still revoked', async () => {
    const r = await rig(undefined, { sessionIdleTimeoutMinutes: 30 });
    await r.read();
    const realNow = Date.now;
    const t0 = realNow();
    vi.spyOn(Date, 'now').mockImplementation(() => t0 + 40 * 60_000);
    try {
      await r.read();
      const row: any = await r.engine.findOne('sys_session', { where: { id: r.sessionId }, ...SYS } as never);
      expect(row.revoke_reason).toBe('idle_timeout');
    } finally {
      Date.now = realNow;
    }
    expect(await r.read()).toBeNull();
  }, 60_000);
});
