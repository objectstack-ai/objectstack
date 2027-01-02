// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42430] The session read cache's own rules, on a fake engine whose
 * middleware chain is the one the real engine runs (`registerMiddleware` with
 * an object filter, a write passing through every middleware around the
 * driver step).
 */

import { describe, expect, it, vi } from 'vitest';

import {
  SESSION_READ_CACHE_TTL_ENV,
  SESSION_READ_CACHE_TTL_MS,
  asksFreshSessionRead,
  createSessionReadCache,
  inCacheableSessionRead,
  resolveSessionReadCacheTtlMs,
  runCacheableSessionRead,
  runFreshSessionRead,
  sessionTokenHash,
} from './session-read-cache.js';

type Mw = (ctx: any, next: () => Promise<void>) => Promise<void>;

/** A write seam shaped like ObjectQL's: middlewares per object or for all of them, run around the driver step. */
function fakeEngine() {
  const registered: Array<{ fn: Mw; object?: string }> = [];
  return {
    registered,
    registerMiddleware(fn: Mw, options?: { object?: string }) {
      registered.push({ fn, object: options?.object });
    },
    async write(object: string, ctx: Record<string, unknown>, driver: () => Promise<void> = async () => {}) {
      const list = registered.filter((m) => !m.object || m.object === object).map((m) => m.fn);
      const run = (i: number): Promise<void> => (i < list.length ? list[i]!({ object, ...ctx }, () => run(i + 1)) : driver());
      await run(0);
    },
  };
}

const future = () => new Date(Date.now() + 86_400_000);

function row(over: Record<string, unknown> = {}) {
  return {
    id: 's1',
    token: 'tok-1',
    user_id: 'u1',
    expires_at: future(),
    created_at: new Date(Date.now() - 1000),
    last_activity_at: new Date(Date.now() - 1000),
    revoked_at: null,
    sys_user: { id: 'u1', email: 'a@example.com' },
    ...over,
  };
}

function seeded(ttlMs = 60_000) {
  const engine = fakeEngine();
  const cache = createSessionReadCache({ engine, ttlMs })!;
  const store = (token = 'tok-1', value: Record<string, unknown> = row(), sessionId = 's1', userId = 'u1') => {
    const opening = cache.open(token);
    cache.store(opening, value, sessionId, userId);
  };
  return { engine, cache, store };
}

describe('the knob', () => {
  it('defaults to one hour, reads 0 as off, and turns a malformed value off with one warning', () => {
    expect(SESSION_READ_CACHE_TTL_MS).toBe(3_600_000);
    expect(resolveSessionReadCacheTtlMs({})).toBe(3_600_000);
    expect(resolveSessionReadCacheTtlMs({ [SESSION_READ_CACHE_TTL_ENV]: ' ' })).toBe(3_600_000);
    expect(resolveSessionReadCacheTtlMs({ [SESSION_READ_CACHE_TTL_ENV]: '0' })).toBe(0);
    expect(resolveSessionReadCacheTtlMs({ [SESSION_READ_CACHE_TTL_ENV]: '60000' })).toBe(60_000);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(resolveSessionReadCacheTtlMs({ [SESSION_READ_CACHE_TTL_ENV]: '1h-typo' })).toBe(0);
    expect(resolveSessionReadCacheTtlMs({ [SESSION_READ_CACHE_TTL_ENV]: '1h-typo' })).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('builds no cache at 0, or on an engine with no write seam (the uncached path)', () => {
    expect(createSessionReadCache({ engine: fakeEngine(), ttlMs: 0 })).toBeUndefined();
    expect(createSessionReadCache({ engine: {}, ttlMs: 60_000 })).toBeUndefined();
    expect(createSessionReadCache({ engine: undefined, ttlMs: 60_000 })).toBeUndefined();
    const throwing = { registerMiddleware() { throw new Error('no'); } };
    expect(createSessionReadCache({ engine: throwing, ttlMs: 60_000 })).toBeUndefined();
  });

  it('[#47749] watches its two objects through a registration keyed to none, and passes every other object by', async () => {
    const { engine, cache, store } = seeded();
    expect(engine.registered.map((m) => m.object)).toEqual([undefined]);
    store();
    await engine.write('crm_account', { operation: 'update', data: { id: 'u1' } });
    expect(cache.serve('tok-1')).toBeDefined();
    await engine.write('sys_user', { operation: 'update', data: { id: 'u1', name: 'x' } });
    expect(cache.serve('tok-1')).toBeUndefined();
  });
});

describe('the scope', () => {
  it('is cacheable only inside runCacheableSessionRead, and a fresh scope inside it wins', () => {
    expect(inCacheableSessionRead()).toBe(false);
    runCacheableSessionRead(() => {
      expect(inCacheableSessionRead()).toBe(true);
      runFreshSessionRead(() => expect(inCacheableSessionRead()).toBe(false));
    });
    expect(asksFreshSessionRead({ query: { disableCookieCache: true } })).toBe(true);
    expect(asksFreshSessionRead({ query: { disableCookieCache: 'true' } })).toBe(true);
    expect(asksFreshSessionRead({ query: { disableRefresh: true } })).toBe(false);
    expect(asksFreshSessionRead(undefined)).toBe(false);
  });
});

describe('serving', () => {
  it('serves a clone, keyed by the token hash, never the raw token', () => {
    const { cache, store } = seeded();
    store();
    const a = cache.serve('tok-1')!;
    const b = cache.serve('tok-1')!;
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    (a as any).sys_user.email = 'mutated';
    expect((cache.serve('tok-1') as any).sys_user.email).toBe('a@example.com');
    expect(cache.serve('tok-2')).toBeUndefined();
    expect(sessionTokenHash('tok-1')).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify([...(cache as any).entries.keys()])).not.toContain('tok-1');
  });

  it('does not serve past the TTL', () => {
    let now = 1_000_000;
    const engine = fakeEngine();
    const cache = createSessionReadCache({ engine, ttlMs: 60_000, now: () => now })!;
    cache.store(cache.open('tok-1'), row({ expires_at: new Date(now + 10 * 86_400_000) }), 's1', 'u1');
    now += 59_999;
    expect(cache.serve('tok-1')).toBeDefined();
    now += 1;
    expect(cache.serve('tok-1')).toBeUndefined();
  });

  it('never serves a session past its own expires_at, whatever the TTL', () => {
    let now = 1_000_000;
    const engine = fakeEngine();
    const cache = createSessionReadCache({ engine, ttlMs: 3_600_000, now: () => now })!;
    cache.store(cache.open('tok-1'), row({ expires_at: new Date(now + 5_000) }), 's1', 'u1');
    now += 4_999;
    expect(cache.serve('tok-1')).toBeDefined();
    now += 1;
    expect(cache.serve('tok-1')).toBeUndefined();
  });

  it('is bounded, least recently used first out', () => {
    const engine = fakeEngine();
    const cache = createSessionReadCache({ engine, ttlMs: 60_000, maxEntries: 2 })!;
    cache.store(cache.open('a'), row({ id: 'sa' }), 'sa', 'u1');
    cache.store(cache.open('b'), row({ id: 'sb' }), 'sb', 'u1');
    expect(cache.serve('a')).toBeDefined();
    cache.store(cache.open('c'), row({ id: 'sc' }), 'sc', 'u1');
    expect(cache.size).toBe(2);
    expect(cache.serve('b')).toBeUndefined();
    expect(cache.serve('a')).toBeDefined();
    expect(cache.serve('c')).toBeDefined();
  });
});

describe('eviction by write, through the engine', () => {
  it('a session write by id evicts that session (revoke, sign-out, timeout, cap)', async () => {
    const { engine, cache, store } = seeded();
    store();
    store('tok-2', row({ id: 's2', token: 'tok-2' }), 's2', 'u1');
    await engine.write('sys_session', {
      operation: 'update',
      data: { id: 's1', revoked_at: new Date(), expires_at: new Date(Date.now() - 1000), revoke_reason: 'idle_timeout' },
    });
    expect(cache.serve('tok-1')).toBeUndefined();
    expect(cache.serve('tok-2')).toBeDefined();
    store('tok-2', row({ id: 's2', token: 'tok-2' }), 's2', 'u1');
    await engine.write('sys_session', { operation: 'delete', options: { where: { id: 's2' } } });
    expect(cache.serve('tok-2')).toBeUndefined();
  });

  it("a session write naming a user's sessions evicts that user's entries; an unparsed predicate evicts all", async () => {
    const { engine, cache, store } = seeded();
    store();
    store('tok-9', row({ id: 's9', user_id: 'u9' }), 's9', 'u9');
    await engine.write('sys_session', { operation: 'delete', options: { where: { user_id: 'u1' }, multi: true } });
    expect(cache.serve('tok-1')).toBeUndefined();
    expect(cache.serve('tok-9')).toBeDefined();
    await engine.write('sys_session', { operation: 'update', data: { revoked_at: new Date() }, options: { where: { expires_at: { $lt: 1 } }, multi: true } });
    expect(cache.serve('tok-9')).toBeUndefined();
  });

  it('a user write evicts every entry of that user (password change, ban, deactivation)', async () => {
    const { engine, cache, store } = seeded();
    store();
    store('tok-2', row({ id: 's2' }), 's2', 'u1');
    store('tok-9', row({ id: 's9' }), 's9', 'u9');
    await engine.write('sys_user', { operation: 'update', data: { id: 'u1', banned: true } });
    expect(cache.serve('tok-1')).toBeUndefined();
    expect(cache.serve('tok-2')).toBeUndefined();
    expect(cache.serve('tok-9')).toBeDefined();
  });

  it('an insert evicts nothing (a new row has no cached read)', async () => {
    const { engine, cache, store } = seeded();
    store();
    await engine.write('sys_session', { operation: 'insert', data: { id: 's3', user_id: 'u1' } });
    await engine.write('sys_user', { operation: 'insert', data: { id: 'u3' } });
    expect(cache.serve('tok-1')).toBeDefined();
  });

  it('is not served while a write on it is in flight, and a read that overlapped a write is not stored', async () => {
    const { engine, cache, store } = seeded();
    store();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let opening: ReturnType<typeof cache.open> | undefined;
    const write = engine.write('sys_user', { operation: 'update', data: { id: 'u1', name: 'x' } }, async () => {
      expect(cache.serve('tok-1')).toBeUndefined();
      opening = cache.open('tok-1');
      await gate;
    });
    await Promise.resolve();
    // A read that opened before the write landed: refused while in flight…
    cache.store(cache.open('tok-1'), row(), 's1', 'u1');
    expect(cache.serve('tok-1')).toBeUndefined();
    release();
    await write;
    // …and after it settled, the read that opened during it is still refused.
    cache.store(opening!, row(), 's1', 'u1');
    expect(cache.serve('tok-1')).toBeUndefined();
    // A read that opens after the write settled is stored.
    store();
    expect(cache.serve('tok-1')).toBeDefined();
  });

  it('a write on another session does not block storing this one', async () => {
    const { engine, cache } = seeded();
    const opening = cache.open('tok-1');
    await engine.write('sys_session', { operation: 'update', data: { id: 'other', revoked_at: new Date() } });
    cache.store(opening, row(), 's1', 'u1');
    expect(cache.serve('tok-1')).toBeDefined();
  });
});

describe('the heartbeat', () => {
  it('refreshes the cached last_activity_at instead of evicting, and does not cause a miss', async () => {
    const { engine, cache, store } = seeded();
    store();
    const at = new Date(Date.now() + 5);
    await engine.write('sys_session', { operation: 'update', data: { id: 's1', last_activity_at: at } });
    const served = cache.serve('tok-1') as any;
    expect(served).toBeDefined();
    expect(served.last_activity_at).toEqual(at);
    expect(cache.sessionControlsRow('s1')?.last_activity_at).toEqual(at);
  });

  it('a session write carrying the heartbeat column AND anything else is a write, and evicts', async () => {
    const { engine, cache, store } = seeded();
    store();
    await engine.write('sys_session', { operation: 'update', data: { id: 's1', last_activity_at: new Date(), expires_at: new Date() } });
    expect(cache.serve('tok-1')).toBeUndefined();
  });

  it('a heartbeat whose driver step failed changes nothing', async () => {
    const { engine, cache, store } = seeded();
    store();
    const before = (cache.serve('tok-1') as any).last_activity_at;
    await expect(engine.write('sys_session', { operation: 'update', data: { id: 's1', last_activity_at: new Date(0) } }, async () => {
      throw new Error('refused');
    })).rejects.toThrow('refused');
    expect((cache.serve('tok-1') as any).last_activity_at).toEqual(before);
  });
});

describe('the row enforceSessionControls judges', () => {
  it('is the cached row in the engine spelling, either spelling read', () => {
    const { cache, store } = seeded();
    store();
    expect(cache.sessionControlsRow('s1')).toEqual({
      id: 's1',
      user_id: 'u1',
      created_at: expect.any(Date),
      last_activity_at: expect.any(Date),
      revoked_at: null,
    });
    store('tok-c', { id: 'sc', userId: 'u1', createdAt: 1, lastActivityAt: 2, revokedAt: null, expiresAt: future() }, 'sc', 'u1');
    expect(cache.sessionControlsRow('sc')).toEqual({ id: 'sc', user_id: 'u1', created_at: 1, last_activity_at: 2, revoked_at: null });
  });

  it('is undefined for a row with no heartbeat column (the table is read instead)', () => {
    const { cache, store } = seeded();
    const { last_activity_at: _omit, ...withoutHeartbeat } = row();
    store('tok-1', withoutHeartbeat, 's1', 'u1');
    expect(cache.sessionControlsRow('s1')).toBeUndefined();
    expect(cache.sessionControlsRow(undefined)).toBeUndefined();
  });
});

describe("the host's out-of-process eviction", () => {
  it('evicts by token, token hash, session id, user id, and everything', () => {
    const { cache, store } = seeded();
    const fill = () => {
      store('t1', row({ id: 's1' }), 's1', 'u1');
      store('t2', row({ id: 's2' }), 's2', 'u2');
    };
    fill();
    cache.evict({ token: 't1' });
    expect(cache.serve('t1')).toBeUndefined();
    expect(cache.serve('t2')).toBeDefined();
    fill();
    cache.evict({ tokenHash: sessionTokenHash('t2') });
    expect(cache.serve('t2')).toBeUndefined();
    fill();
    cache.evict({ userId: 'u1' });
    expect(cache.serve('t1')).toBeUndefined();
    fill();
    cache.evict({ sessionId: 's2' });
    expect(cache.serve('t2')).toBeUndefined();
    fill();
    cache.evict();
    expect(cache.size).toBe(0);
  });
});

describe('a write inside a unit of work (the row is final when the unit ends)', () => {
  type Outcome = 'committed' | 'rolled-back' | 'unknown';
  /** The engine's unit-settle seam, as `ObjectQL#runWhenOpenUnitSettles` behaves with a unit open. */
  function unitEngine() {
    const engine = fakeEngine() as ReturnType<typeof fakeEngine> & {
      runWhenOpenUnitSettles(settled: (outcome: Outcome) => void, transaction?: unknown): void;
    };
    let queue: Array<(outcome: Outcome) => void> | undefined;
    const handles: unknown[] = [];
    let foreign: unknown;
    engine.runWhenOpenUnitSettles = (settled, transaction) => {
      handles.push(transaction);
      if (transaction !== undefined && transaction === foreign) return settled('unknown');
      return queue ? void queue.push(settled) : settled('committed');
    };
    const settle = (outcome: Outcome) => { const q = queue ?? []; queue = undefined; for (const b of q) b(outcome); };
    return {
      engine,
      handles,
      open() { queue = []; },
      commit() { settle('committed'); },
      rollback() { settle('rolled-back'); },
      foreignHandle(handle: unknown) { foreign = handle; },
    };
  }

  it('a read between the write and the commit is neither served nor stored; after the commit the next read reads afresh', async () => {
    let now = 1_000_000;
    const unit = unitEngine();
    const cache = createSessionReadCache({ engine: unit.engine, ttlMs: 3_600_000, now: () => now })!;
    cache.store(cache.open('tok-1'), row({ expires_at: new Date(now + 86_400_000) }), 's1', 'u1');
    unit.open();
    // A deactivation written inside a transaction: settled, not committed.
    await unit.engine.write('sys_user', { operation: 'update', data: { id: 'u1', banned: true } });
    expect(cache.serve('tok-1')).toBeUndefined();
    // Another request reads on another connection and still sees the pre-commit row.
    const between = cache.open('tok-1');
    cache.store(between, row({ expires_at: new Date(now + 86_400_000) }), 's1', 'u1');
    expect(cache.serve('tok-1'), 'a pre-commit read is never stored').toBeUndefined();
    unit.commit();
    // A read that opened before the commit and lands after it is refused too.
    cache.store(between, row({ expires_at: new Date(now + 86_400_000) }), 's1', 'u1');
    expect(cache.serve('tok-1')).toBeUndefined();
    // The next read after the commit is stored.
    cache.store(cache.open('tok-1'), row({ expires_at: new Date(now + 86_400_000) }), 's1', 'u1');
    expect(cache.serve('tok-1')).toBeDefined();
  });

  it('a revoke in a unit holds that session only; others keep being served', async () => {
    const unit = unitEngine();
    const cache = createSessionReadCache({ engine: unit.engine, ttlMs: 60_000 })!;
    cache.store(cache.open('tok-1'), row(), 's1', 'u1');
    cache.store(cache.open('tok-2'), row({ id: 's2' }), 's2', 'u1');
    unit.open();
    await unit.engine.write('sys_session', { operation: 'update', data: { id: 's1', revoked_at: new Date() } });
    cache.store(cache.open('tok-1'), row(), 's1', 'u1');
    expect(cache.serve('tok-1')).toBeUndefined();
    expect(cache.serve('tok-2')).toBeDefined();
    unit.commit();
  });

  it('a unit that stays open holds its target for as long as it is open, whatever the clock says', async () => {
    let now = 1_000_000;
    const unit = unitEngine();
    const cache = createSessionReadCache({ engine: unit.engine, ttlMs: 3_600_000, now: () => now })!;
    unit.open();
    await unit.engine.write('sys_user', { operation: 'update', data: { id: 'u1', name: 'x' } });
    for (const step of [60_000, 600_000, 3_600_000]) {
      now += step;
      // A read on the unit's own handle sees the unit's row: never stored while the unit is open.
      cache.store(cache.open('tok-1'), row({ expires_at: new Date(now + 86_400_000) }), 's1', 'u1');
      expect(cache.serve('tok-1')).toBeUndefined();
    }
    unit.commit();
    cache.store(cache.open('tok-1'), row({ expires_at: new Date(now + 86_400_000) }), 's1', 'u1');
    expect(cache.serve('tok-1')).toBeDefined();
  });

  it('a rolled-back unit releases its hold at the rollback and keeps nothing a read inside it saw', async () => {
    let now = 1_000_000;
    const unit = unitEngine();
    const cache = createSessionReadCache({ engine: unit.engine, ttlMs: 3_600_000, now: () => now })!;
    unit.open();
    await unit.engine.write('sys_user', { operation: 'update', data: { id: 'u1', name: 'x' } });
    // A read made inside the unit, before the rollback, lands after it: refused.
    const inside = cache.open('tok-1');
    unit.rollback();
    cache.store(inside, row({ expires_at: new Date(now + 86_400_000) }), 's1', 'u1');
    expect(cache.serve('tok-1')).toBeUndefined();
    // The first read after the rollback reads the store's row and is held.
    cache.store(cache.open('tok-1'), row({ expires_at: new Date(now + 86_400_000) }), 's1', 'u1');
    expect(cache.serve('tok-1')).toBeDefined();
  });

  it('a row inserted inside a unit is held until the unit ends; with no unit open an insert holds nothing', async () => {
    const unit = unitEngine();
    const cache = createSessionReadCache({ engine: unit.engine, ttlMs: 60_000 })!;
    // No unit: an insert is final at once, and an earlier read of another session still stores.
    const earlier = cache.open('tok-0');
    await unit.engine.write('sys_session', { operation: 'insert', data: { id: 's0', token: 'tok-0', user_id: 'u0' } });
    cache.store(earlier, row({ id: 's0', token: 'tok-0', user_id: 'u0' }), 's0', 'u0');
    expect(cache.serve('tok-0')).toBeDefined();
    // In a unit: the new session, read on the unit's handle, is not stored while the unit is open.
    unit.open();
    await unit.engine.write('sys_session', { operation: 'insert', data: { token: 'tok-9', user_id: 'u9' }, result: { id: 's9' } });
    cache.store(cache.open('tok-9'), row({ id: 's9', token: 'tok-9', user_id: 'u9' }), 's9', 'u9');
    expect(cache.serve('tok-9')).toBeUndefined();
    const inside = cache.open('tok-9');
    unit.rollback();
    cache.store(inside, row({ id: 's9', token: 'tok-9', user_id: 'u9' }), 's9', 'u9');
    expect(cache.serve('tok-9'), 'a read made inside the rolled-back unit is not kept').toBeUndefined();
    expect(cache.serve('tok-0'), 'other sessions are untouched').toBeDefined();
  });

  it('an insert in a unit that throws after its driver step still holds the row until the unit ends; nothing is stored mid-insert', async () => {
    const unit = unitEngine();
    const cache = createSessionReadCache({ engine: unit.engine, ttlMs: 60_000 })!;
    unit.open();
    await unit.engine.write('sys_session', { operation: 'insert', data: { token: 'tok-7', user_id: 'u7' } }, async () => {
      // The insert's after-phase: a read of the new row is not stored.
      cache.store(cache.open('tok-7'), row({ id: 's7', token: 'tok-7', user_id: 'u7' }), 's7', 'u7');
      expect(cache.serve('tok-7')).toBeUndefined();
      throw new Error('after-hook refused');
    }).catch(() => undefined);
    // The caller caught it and the unit goes on: still held.
    cache.store(cache.open('tok-7'), row({ id: 's7', token: 'tok-7', user_id: 'u7' }), 's7', 'u7');
    expect(cache.serve('tok-7')).toBeUndefined();
    unit.rollback();
    cache.store(cache.open('tok-7'), row({ id: 's7', token: 'tok-7', user_id: 'u7' }), 's7', 'u7');
    expect(cache.serve('tok-7'), 'after the unit ended a fresh read is held again').toBeDefined();
  });

  it("the write's own transaction handle reaches the engine, and a handle the engine never opened holds for the TTL", async () => {
    let now = 1_000_000;
    const unit = unitEngine();
    const cache = createSessionReadCache({ engine: unit.engine, ttlMs: 60_000, now: () => now })!;
    const handle = { foreign: true };
    unit.foreignHandle(handle);
    await unit.engine.write('sys_session', { operation: 'update', data: { id: 's1', revoked_at: new Date() }, context: { transaction: handle } });
    expect(unit.handles).toEqual([handle]);
    cache.store(cache.open('tok-1'), row({ expires_at: new Date(now + 86_400_000) }), 's1', 'u1');
    expect(cache.serve('tok-1')).toBeUndefined();
    now += 59_999;
    const straddling = cache.open('tok-1');
    cache.store(cache.open('tok-1'), row({ expires_at: new Date(now + 86_400_000) }), 's1', 'u1');
    expect(cache.serve('tok-1')).toBeUndefined();
    now += 1;
    // Released at the TTL: a read that opened before the release is refused, the next one is held.
    cache.store(straddling, row({ expires_at: new Date(now + 86_400_000) }), 's1', 'u1');
    expect(cache.serve('tok-1')).toBeUndefined();
    cache.store(cache.open('tok-1'), row({ expires_at: new Date(now + 86_400_000) }), 's1', 'u1');
    expect(cache.serve('tok-1')).toBeDefined();
  });

  it('with no unit open the seam runs at once and nothing is held', async () => {
    const unit = unitEngine();
    const cache = createSessionReadCache({ engine: unit.engine, ttlMs: 60_000 })!;
    await unit.engine.write('sys_user', { operation: 'update', data: { id: 'u1', name: 'x' } });
    cache.store(cache.open('tok-1'), row(), 's1', 'u1');
    expect(cache.serve('tok-1')).toBeDefined();
  });
});
