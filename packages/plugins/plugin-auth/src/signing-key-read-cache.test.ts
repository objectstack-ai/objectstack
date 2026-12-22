// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#24061] The signing-key read, held across requests under both halves of the
// cross-request caching rule: (a) a write that passes the engine's middleware
// retires the held keyring in the same operation, and (b) a TTL bounds what
// that seam cannot see. The end-to-end pin — a key write through a real engine
// seen on the very next signing — is `auth-prelude-query-count.pin.test.ts`;
// this file pins the reader's own contract, one rule per case.

import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  createSigningFailureKeyringRetirer,
  createSigningKeyReader,
  resolveSigningKeyCacheTtlMs,
  ROTATION_RECHECK_MS,
  ROTATION_SETTLE_MS,
  SIGNING_KEY_CACHE_TTL_ENV,
  SIGNING_KEY_CACHE_TTL_MS,
  UNKNOWN_SIGNING_KEY_REREAD_FLOOR_MS,
} from './signing-key-read-cache.js';

type Middleware = (ctx: { operation?: string }, next: () => Promise<void>) => Promise<void>;

/** An engine double exposing the middleware seam, with a way to drive a write through it. */
function engineWithSeam() {
  const registered: Array<{ fn: Middleware; object?: string }> = [];
  return {
    registered,
    registerMiddleware(fn: Middleware, options?: { object?: string }) {
      registered.push({ fn, object: options?.object });
    },
    /** Run one operation through every middleware registered for `object`. */
    async run(object: string, operation: string, body: () => Promise<void> = async () => {}) {
      const chain = registered.filter((m) => !m.object || m.object === object);
      const step = async (i: number): Promise<void> => {
        if (i === chain.length) return body();
        return chain[i]!.fn({ operation }, () => step(i + 1));
      };
      await step(0);
    },
  };
}

/** A better-auth endpoint context whose adapter answers the keyring and counts the reads. */
function keyring(rows: Array<Record<string, unknown>>) {
  const state = { rows, reads: 0 };
  const ctx = {
    context: {
      adapter: {
        findMany: async ({ model }: { model: string }) => {
          expect(model).toBe('jwks');
          state.reads += 1;
          return state.rows.map((r) => ({ ...r }));
        },
      },
    },
  };
  return { state, ctx };
}

describe('[#24061] createSigningKeyReader', () => {
  it('serves a repeat read from the held keyring', async () => {
    const engine = engineWithSeam();
    const { state, ctx } = keyring([{ id: 'k1' }]);
    const read = createSigningKeyReader({ engine });

    expect(await read(ctx)).toEqual([{ id: 'k1' }]);
    expect(await read(ctx)).toEqual([{ id: 'k1' }]);
    expect(state.reads).toBe(1);
  });

  it('registers ONE observer per engine, on the keyring object only', () => {
    const engine = engineWithSeam();
    createSigningKeyReader({ engine });
    createSigningKeyReader({ engine });
    expect(engine.registered.map((m) => m.object)).toEqual(['sys_jwks']);
  });

  it('(a) a keyring write through the engine retires the held keyring — the next read sees it', async () => {
    const engine = engineWithSeam();
    const { state, ctx } = keyring([{ id: 'k1' }]);
    const read = createSigningKeyReader({ engine });
    await read(ctx);

    await engine.run('sys_jwks', 'insert', async () => {
      state.rows = [...state.rows, { id: 'k2' }];
    });

    expect((await read(ctx)).map((r) => r.id)).toEqual(['k1', 'k2']);
    expect(state.reads).toBe(2);
  });

  it('(a) a read that overlapped a write is answered but never held', async () => {
    const engine = engineWithSeam();
    const { state, ctx } = keyring([{ id: 'k1' }]);
    const read = createSigningKeyReader({ engine });
    let release!: () => void;
    const writing = engine.run('sys_jwks', 'update', () => new Promise<void>((r) => { release = r; }));

    // The write is in flight: answered from the table, not held.
    await read(ctx);
    release();
    await writing;
    await read(ctx);
    expect(state.reads).toBe(2);
    // …and once nothing is in flight, the next read is held again.
    await read(ctx);
    expect(state.reads).toBe(2);
  });

  it('a keyring READ through the engine does not retire the held keyring', async () => {
    const engine = engineWithSeam();
    const { state, ctx } = keyring([{ id: 'k1' }]);
    const read = createSigningKeyReader({ engine });
    await read(ctx);
    await engine.run('sys_jwks', 'find');
    await read(ctx);
    expect(state.reads).toBe(1);
  });

  it('(b) the TTL bounds a keyring held with no write observed', async () => {
    const engine = engineWithSeam();
    const { state, ctx } = keyring([{ id: 'k1' }]);
    let now = 1_000_000;
    const read = createSigningKeyReader({ engine, now: () => now });
    await read(ctx);

    now += SIGNING_KEY_CACHE_TTL_MS - 1;
    await read(ctx);
    expect(state.reads).toBe(1);

    now += 1;
    await read(ctx);
    expect(state.reads).toBe(2);
  });

  it('an engine with no write seam holds nothing — every read goes to the table', async () => {
    const { state, ctx } = keyring([{ id: 'k1' }]);
    const read = createSigningKeyReader({ engine: {} });
    await read(ctx);
    await read(ctx);
    expect(state.reads).toBe(2);
  });

  it('an engine whose registration throws holds nothing', async () => {
    const { state, ctx } = keyring([{ id: 'k1' }]);
    const engine = { registerMiddleware() { throw new Error('no middleware here'); } };
    const read = createSigningKeyReader({ engine });
    await read(ctx);
    await read(ctx);
    expect(state.reads).toBe(2);
  });

  it('the inner read decides the answer — a host-usable reader hides what it hides from the held keyring too', async () => {
    const engine = engineWithSeam();
    const { state, ctx } = keyring([{ id: 'k1' }, { id: 'k2' }]);
    const read = createSigningKeyReader({
      engine,
      read: async (c) => ((await c.context.adapter.findMany({ model: 'jwks' })) as any[]).filter((r) => r.id !== 'k1'),
    });
    expect((await read(ctx)).map((r) => r.id)).toEqual(['k2']);
    expect((await read(ctx)).map((r) => r.id)).toEqual(['k2']);
    expect(state.reads).toBe(1);
  });

  it('hands out copies — a caller mutating its answer does not change the next one', async () => {
    const engine = engineWithSeam();
    const { ctx } = keyring([{ id: 'k1', alg: 'EdDSA' }]);
    const read = createSigningKeyReader({ engine });
    const first = (await read(ctx)) as any[];
    first[0].alg = 'tampered';
    first.push({ id: 'k9' });
    expect(await read(ctx)).toEqual([{ id: 'k1', alg: 'EdDSA' }]);
  });
});

describe('the (b) bound is the OS_AUTH_SIGNING_KEY_CACHE_TTL_MS knob, one hour by default', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('defaults to one hour when the knob is unset or blank', () => {
    expect(SIGNING_KEY_CACHE_TTL_ENV).toBe('OS_AUTH_SIGNING_KEY_CACHE_TTL_MS');
    expect(SIGNING_KEY_CACHE_TTL_MS).toBe(3_600_000);
    expect(resolveSigningKeyCacheTtlMs({})).toBe(3_600_000);
    expect(resolveSigningKeyCacheTtlMs({ OS_AUTH_SIGNING_KEY_CACHE_TTL_MS: '  ' })).toBe(3_600_000);
  });

  it('reads a configured number of milliseconds, and 0 as off', () => {
    expect(resolveSigningKeyCacheTtlMs({ OS_AUTH_SIGNING_KEY_CACHE_TTL_MS: '600000' })).toBe(600_000);
    expect(resolveSigningKeyCacheTtlMs({ OS_AUTH_SIGNING_KEY_CACHE_TTL_MS: '0' })).toBe(0);
  });

  it('a malformed value reads as 0 (off) and warns once, naming the knob', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(resolveSigningKeyCacheTtlMs({ OS_AUTH_SIGNING_KEY_CACHE_TTL_MS: '36OOOOO' })).toBe(0);
    expect(resolveSigningKeyCacheTtlMs({ OS_AUTH_SIGNING_KEY_CACHE_TTL_MS: '36OOOOO' })).toBe(0);
    expect(resolveSigningKeyCacheTtlMs({ OS_AUTH_SIGNING_KEY_CACHE_TTL_MS: '-1' })).toBe(0);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[0]![0])).toContain('OS_AUTH_SIGNING_KEY_CACHE_TTL_MS');
  });

  it('a reader built with no explicit bound holds a keyring for the env-configured bound', async () => {
    vi.stubEnv('OS_AUTH_SIGNING_KEY_CACHE_TTL_MS', '1000');
    const engine = engineWithSeam();
    const { state, ctx } = keyring([{ id: 'k1' }]);
    let now = 1_000_000;
    const read = createSigningKeyReader({ engine, now: () => now });
    await read(ctx);
    now += 999;
    await read(ctx);
    expect(state.reads).toBe(1);
    now += 1;
    await read(ctx);
    expect(state.reads).toBe(2);
  });

  it('with no knob set, a keyring is still held 30 s after it was read, and not past one hour', async () => {
    vi.stubEnv('OS_AUTH_SIGNING_KEY_CACHE_TTL_MS', '');
    const engine = engineWithSeam();
    const { state, ctx } = keyring([{ id: 'k1' }]);
    let now = 1_000_000;
    const read = createSigningKeyReader({ engine, now: () => now });
    await read(ctx);
    now += 30_000;
    await read(ctx);
    expect(state.reads).toBe(1);
    now += 3_600_000 - 30_000;
    await read(ctx);
    expect(state.reads).toBe(2);
  });

  it('0 is off, a real path: nothing is registered on the engine and every read goes to the table', async () => {
    const engine = engineWithSeam();
    const { state, ctx } = keyring([{ id: 'k1' }]);
    const read = createSigningKeyReader({ engine, ttlMs: 0 });
    await read(ctx);
    await read(ctx);
    expect(state.reads).toBe(2);
    expect(engine.registered).toEqual([]);
  });
});

describe('[#40269] a rotation is never hidden by the bound', () => {
  const at = (ms: number) => new Date(ms);

  /** A reader over `rows` on a clock the test moves; the bound is far longer than anything here. */
  function rotating(rows: Array<Record<string, unknown>>, start = 1_000_000) {
    const engine = engineWithSeam();
    const { state, ctx } = keyring(rows);
    const clock = { now: start };
    const read = createSigningKeyReader({ engine, now: () => clock.now, ttlMs: 3_600_000_000 });
    return { state, clock, read: async () => (await read(ctx)).map((r) => r.id) };
  }

  it('a held keyring is served until its last live key expires, then re-read every second until a successor is there', async () => {
    const { state, clock, read } = rotating([
      { id: 'k1', createdAt: at(0), expiresAt: at(1_500_000) },
      { id: 'k2', createdAt: at(1), expiresAt: at(2_000_000) },
    ]);
    await read();
    clock.now = 1_999_999;
    await read();
    expect(state.reads, 'k2 still signs, so the keyring is still held').toBe(1);

    // Idle well past the expiry: a burst of reads costs one, and one more each second.
    for (const [second, reads] of [[0, 2], [1, 3], [300, 4]] as const) {
      clock.now = 2_000_000 + second * ROTATION_RECHECK_MS;
      for (let i = 0; i < 20; i += 1) await read();
      expect(state.reads, `${second} s after the last live key expired`).toBe(reads);
    }

    // Another replica minted k3, which nothing in this process observed.
    state.rows = [...state.rows, { id: 'k3', createdAt: at(2_000_000), expiresAt: at(9_000_000) }];
    clock.now += ROTATION_RECHECK_MS;
    expect(await read()).toEqual(['k1', 'k2', 'k3']);
  });

  it('a key minted by another replica at the same boundary is seen: the keyring is held again only once the rotation settled', async () => {
    const minted = 2_000_000;
    const { state, clock, read } = rotating([
      { id: 'k1', createdAt: at(0), expiresAt: at(minted) },
      { id: 'k2', createdAt: at(minted), expiresAt: at(9_000_000) },
    ], minted + 10);
    expect(await read()).toEqual(['k1', 'k2']);

    state.rows = [...state.rows, { id: 'k3', createdAt: at(minted + 20), expiresAt: at(9_000_020) }];
    clock.now += ROTATION_RECHECK_MS;
    expect(await read()).toEqual(['k1', 'k2', 'k3']);

    clock.now = minted + 20 + ROTATION_SETTLE_MS;
    await read();
    const settled = state.reads;
    clock.now += 1;
    await read();
    expect(state.reads).toBe(settled);
  });

  it('a first key is held at once: a keyring with no expired key is not a rotation', async () => {
    const { state, read } = rotating([{ id: 'k1', createdAt: at(1_000_000), expiresAt: at(9_000_000) }]);
    await read();
    await read();
    expect(state.reads).toBe(1);
  });

  it('a key with no expiry holds the keyring for the bound alone', async () => {
    const { state, clock, read } = rotating([{ id: 'k1', createdAt: at(0), expiresAt: null }]);
    await read();
    clock.now += 3_599_000_000;
    await read();
    expect(state.reads).toBe(1);
  });
});

describe('the unknown-key re-read floor is decoupled from the bound', () => {
  it('stays thirty seconds whatever the bound is', () => {
    expect(UNKNOWN_SIGNING_KEY_REREAD_FLOOR_MS).toBe(30_000);
    expect(UNKNOWN_SIGNING_KEY_REREAD_FLOOR_MS).toBeLessThan(SIGNING_KEY_CACHE_TTL_MS);
  });
});

describe('a signing failure retires the held keyring, at most once per floor interval', () => {
  it('the first failure retires at once, the next only once the floor has passed', async () => {
    const engine = engineWithSeam();
    const { state, ctx } = keyring([{ id: 'k1' }]);
    let now = 1_000_000;
    const read = createSigningKeyReader({ engine, now: () => now, ttlMs: SIGNING_KEY_CACHE_TTL_MS });
    const onSigningFailure = createSigningFailureKeyringRetirer({ engine, now: () => now });
    await read(ctx);

    expect(onSigningFailure()).toBe(true);
    await read(ctx);
    expect(state.reads).toBe(2);

    // Inside the floor: the held keyring stands, however many failures arrive.
    now += UNKNOWN_SIGNING_KEY_REREAD_FLOOR_MS - 1;
    expect(onSigningFailure()).toBe(false);
    expect(onSigningFailure()).toBe(false);
    await read(ctx);
    expect(state.reads).toBe(2);

    // At the floor: retired again, so a row deleted below the engine is gone
    // from the next signing's keyring, well inside the one-hour bound.
    state.rows = [];
    now += 1;
    expect(onSigningFailure()).toBe(true);
    expect(await read(ctx)).toEqual([]);
    expect(state.reads).toBe(3);
  });

  it('an engine with nothing held has nothing to retire', () => {
    const onSigningFailure = createSigningFailureKeyringRetirer({ engine: {} });
    expect(onSigningFailure()).toBe(true);
  });
});
