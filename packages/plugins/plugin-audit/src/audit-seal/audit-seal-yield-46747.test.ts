// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { createHash, createPrivateKey, sign } from 'node:crypto';
import type { IAuditCheckpointSigner, IClusterService, ICryptoProvider } from '@objectstack/spec/contracts';
import { describe, expect, it, vi } from 'vitest';
import { checkpointBodyFromRow, signedBodyBytes } from './index.js';
import { merkleRoot, pacedMerkleRoot } from './merkle.js';
import { MAX_RESTED_MS, REST_MS, SealPace, SLICE_MS, type PacedLoop } from './seal-pace.js';
import { memoryEngine, recordingLogger } from './seal-store.testkit.js';
import { AUDIT_SEALER_LOCK, AuditSealer } from './sealer.js';

/**
 * A pass stops for the people its process answers (#46747): it gives the event
 * loop turns while it seals, what it writes stays the same bytes, and what
 * happens during a stop is treated as it was between two of its reads.
 */

/** Every random byte and id of this file, from a counter, so that a pass writes the same bytes each time. */
const drawn = vi.hoisted(() => ({ n: 0 }));
vi.mock('node:crypto', async (original) => {
  const real = await original<typeof import('node:crypto')>();
  const block = (n: number) => real.createHash('sha256').update(`draw ${n}`).digest();
  return { ...real, randomBytes: () => block(drawn.n++), randomUUID: () => `uuid-${drawn.n++}` };
});

const H = 60 * 60 * 1000;
const HOUR = Date.UTC(2026, 10, 10, 11);
const LEDGER = {
  name: 'ledger_probe',
  fields: { id: { type: 'text' }, created_at: { type: 'datetime' }, action: { type: 'text' }, tenant_id: { type: 'lookup' }, payload: { type: 'textarea' } },
  lifecycle: { class: 'audit', retention: { maxAge: '90d' }, archive: { after: '90d', to: 'archive' }, seal: { valueFields: ['payload'] } },
};
const CHAINS = ['org_a', 'org_b', null];
const rowOf = (i: number, tenant: string | null) => ({
  id: `r${String((i * 7919) % 10_007).padStart(5, '0')}`, created_at: new Date(HOUR + Math.floor(i / 3) * 1_000).toISOString(), action: 'update', tenant_id: tenant, payload: `{"v":${i},"s":"Zoë"}`,
});

/** The seed's text as it is, under an id from the counter. */
const openCrypto = { encrypt: async (plain: string) => ({ id: `seed-${drawn.n++}`, kmsKeyId: 'none', alg: 'none', version: 1, ciphertext: plain }) } as unknown as ICryptoProvider;
/** One Ed25519 key, whose signatures are the same each time. */
const KEY = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, 7)]), format: 'der', type: 'pkcs8' });
const fixedSigner = { sign: async (bytes: Uint8Array) => ({ keyId: 'key-7', signature: sign(null, bytes, KEY).toString('base64') }) } as unknown as IAuditCheckpointSigner;

/** A loop on which every step uses the slice up, and `stop` runs at each stop of the pass. */
function countedLoop(stop: (n: number) => void | Promise<void> = () => undefined) {
  const loop = {
    stops: 0,
    clock: 0,
    active: () => (loop.clock += SLICE_MS),
    now: () => loop.clock,
    turn: async () => void (await stop(++loop.stops)),
    rest: () => ({ over: (async () => void (await stop(++loop.stops)))(), end: () => undefined }),
  };
  return loop;
}

function setup(rows: ReadonlyArray<ReturnType<typeof rowOf>>, { onLock, ...options }: { maxLeaves: number; pacedLoop?: PacedLoop; onLock?: () => void }) {
  drawn.n = 0;
  const store = memoryEngine([LEDGER] as never);
  store.hot.table(LEDGER.name).push(...rows);
  const logger = recordingLogger();
  const lease = { held: true, renews: 0 };
  const cluster = { lock: { acquire: async () => { onLock?.(); return { key: AUDIT_SEALER_LOCK, fencingToken: 7n, renew: async () => void (lease.renews += 1), release: async () => {}, isHeld: () => lease.held }; } } };
  const sealer = new AuditSealer({
    engine: store.engine, crypto: openCrypto, signer: () => fixedSigner, cluster: () => cluster as unknown as IClusterService, logger,
    now: () => HOUR + H + 30 * 60_000, ...options,
  });
  const stored = () => store.hot.table('sys_audit_checkpoint');
  return { ...store, sealer, lease, stored, listed: () => stored().flatMap((r) => checkpointBodyFromRow(r).row_ids), errors: () => logger.lines.filter((l) => l.level === 'error').map((l) => l.message) };
}

describe('what a pass that stops for others writes', () => {
  /** Of the sealer before it stopped for anyone (commit c0521fa01), over the hour below. */
  const BEFORE = '0fc0fe16fc91a4ddd6ae8fca3e4482139cb5c54049fd6069f3acb2080f124fff';
  it.each([['at every step it can', () => countedLoop()], ['as this process has it', () => undefined]])('is the bytes it always wrote, stopping %s', async (_name, loopOf) => {
    // 3,000 rows in three chains; the first one's 2,600 are three parts, the largest past one subtree of the paced root.
    const rows = Array.from({ length: 3_000 }, (_, i) => rowOf(i, i % 10 === 1 ? 'org_b' : i % 30 === 2 ? null : 'org_a'));
    const pacedLoop = loopOf();
    const s = setup(rows, { maxLeaves: 1_100, ...(pacedLoop ? { pacedLoop } : {}) });
    expect(await s.sealer.runPass()).toBe(5);
    expect(s.stored().map((r) => [r.chain_key, r.part_index, r.leaf_count])).toEqual([
      ['deployment', 0, 100], ['org:org_a', 0, 1_100], ['org:org_a', 1, 1_100], ['org:org_a', 2, 400], ['org:org_b', 0, 300],
    ]);
    const written = createHash('sha256');
    for (const row of s.stored()) written.update(JSON.stringify(row)).update(signedBodyBytes(checkpointBodyFromRow(row)));
    expect(written.digest('hex')).toBe(BEFORE);
  });

  it('has the root merkleRoot answers, for a list of any length', async () => {
    const leaves = Array.from({ length: 10_000 }, (_, i) => createHash('sha256').update(String(i)).digest());
    const pace = new SealPace(async () => {}, countedLoop());
    for (const n of [1, 2, 3, 7, 1_023, 1_024, 1_025, 2_047, 2_048, 2_049, 3_073, 5_120, 9_999, 10_000]) {
      expect(await pacedMerkleRoot(leaves.slice(0, n), pace)).toBe(merkleRoot(leaves.slice(0, n)));
    }
  });
});

it('gives this process turns while it hashes one part', async () => {
  const rows = Array.from({ length: 1_500 }, (_, i) => rowOf(i, 'org_a'));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const s = setup(rows, { maxLeaves: 10_000 });
  let turns = 0;
  let sealing = true;
  const beside = () => {
    turns += 1;
    if (sealing) setImmediate(beside);
  };
  // From the last read of the part's rows to the sealing of its seed there is hashing and the tree, and no other wait.
  let read = 0;
  const find = s.hot.find.bind(s.hot);
  s.hot.find = async (object, query) => {
    const ids = (query.where as { id?: { $in: string[] } }).id?.$in;
    if (ids === undefined) return find(object, query);
    read = turns;
    return ids.map((id) => ({ ...byId.get(id)! }));
  };
  let sealed = 0;
  const encrypt = vi.spyOn(openCrypto, 'encrypt').mockImplementationOnce(async (plain) => {
    sealed = turns;
    return { id: 'seed', kmsKeyId: 'none', alg: 'none', version: 1, ciphertext: plain };
  });
  setImmediate(beside);
  try {
    expect(await s.sealer.runPass()).toBe(1);
  } finally {
    sealing = false;
    encrypt.mockRestore();
  }
  expect(sealed - read).toBeGreaterThan(0);
});

describe('the pace', () => {
  /** A loop a test moves by hand: `others` is what the process does for others during each stop. */
  function handLoop() {
    const loop = {
      clock: 0, others: 0, turns: 0, rests: [] as number[], end: () => {}, held: false,
      active: () => loop.clock,
      now: () => loop.clock,
      turn: async () => { loop.turns += 1; loop.clock += loop.others; },
      rest: (ms: number) => {
        loop.rests.push(ms);
        loop.clock += loop.others;
        return { over: loop.held ? new Promise<void>((resolve) => { loop.end = resolve; }) : Promise.resolve(), end: () => loop.end() };
      },
    };
    return loop;
  }
  const stops = async (pace: SealPace, n: number) => { for (let i = 0; i < n; i++) await pace.pause(); };

  it('is due once a slice is worked, and again only after the next', async () => {
    const loop = handLoop();
    const pace = new SealPace(async () => {}, loop);
    loop.clock += SLICE_MS - 1;
    expect(pace.due()).toBe(false);
    loop.clock += 1;
    expect(pace.due()).toBe(true);
    loop.others = 50; // what others did during the stop is not this pass's work
    await pace.pause();
    expect(pace.due()).toBe(false);
  });

  it('rests while others are at work, and only gives turns once a whole rest passed without them', async () => {
    const loop = handLoop();
    const pace = new SealPace(async () => {}, loop);
    await stops(pace, 3);
    expect([loop.turns, loop.rests]).toEqual([3, []]);
    loop.others = 20;
    await stops(pace, 3); // the turn that shows them, then two rests
    expect([loop.turns, loop.rests]).toEqual([4, [REST_MS, REST_MS]]);
    loop.others = 0;
    await stops(pace, 3); // the rest that shows nobody, then two turns
    expect([loop.turns, loop.rests.length]).toEqual([6, 3]);
  });

  it('rests until MAX_RESTED_MS have passed over its rests, which end late, and gives turns after that', async () => {
    const loop = handLoop();
    const pace = new SealPace(async () => {}, loop);
    loop.others = REST_MS + 30; // each rest takes this long, not the REST_MS it asked for
    const most = Math.ceil(MAX_RESTED_MS / loop.others);
    await stops(pace, 1 + most + 5);
    expect([loop.turns, loop.rests.length]).toEqual([6, most]);
  });

  it('ends the rest it is in when it is hurried, and rests no more', async () => {
    const loop = handLoop();
    const pace = new SealPace(async () => {}, loop);
    loop.others = 20;
    loop.held = true;
    await pace.pause();
    const resting = pace.pause();
    pace.hurry();
    await resting;
    await stops(pace, 2);
    expect([loop.turns, loop.rests.length]).toEqual([3, 1]);
  });

  it('renews the lease as it stops, well within the minute the lease stands', async () => {
    const loop = handLoop();
    const renews: number[] = [];
    const pace = new SealPace(async () => void renews.push(loop.clock), loop);
    for (let i = 0; i < 60; i++) {
      loop.clock += 1_000;
      await pace.pause();
    }
    expect(renews.length).toBeGreaterThanOrEqual(5);
    expect(Math.max(...renews.map((t, i) => t - (renews[i - 1] ?? 0)))).toBeLessThan(30_000);
    const refused = new SealPace(async () => { throw new Error('the lease went to another'); }, loop);
    loop.clock += 60_000;
    await expect(refused.pause()).rejects.toThrow('the lease went to another');
  });
});

describe('what happens while a pass stops', () => {
  const ROWS = Array.from({ length: 24 }, (_, i) => rowOf(i, CHAINS[i % 3 === 2 && i % 2 ? 2 : i % 2]));
  /** How often an undisturbed pass over {@link ROWS} stops; each test below disturbs one at every one of these stops. */
  const stopsOf = async () => {
    const pacedLoop = countedLoop();
    const s = setup(ROWS, { maxLeaves: 4, pacedLoop });
    await s.sealer.runPass();
    expect(s.listed().sort()).toEqual(ROWS.map((r) => r.id).sort());
    return pacedLoop.stops;
  };

  it('a lease that lapses there: no checkpoint is written after it, at whichever stop', async () => {
    const stops = await stopsOf();
    expect(stops).toBeGreaterThan(ROWS.length);
    let refused = 0;
    for (let n = 1; n <= stops; n++) {
      let then = -1;
      const s = setup(ROWS, { maxLeaves: 4, pacedLoop: countedLoop((at) => { if (at === n) { s.lease.held = false; then = s.stored().length; } }) });
      await s.sealer.runPass();
      expect(s.stored()).toHaveLength(then);
      if (s.errors().some((e) => /audit\.sealer lock lapsed before the checkpoint was written/.test(e))) refused += 1;
    }
    expect(refused).toBe(stops - 1); // after the last stop there was nothing left to write
  });

  it('a row that goes there is sealed or left out, and every other row is sealed once', async () => {
    const stops = await stopsOf();
    const gone = ROWS[13].id;
    const outcomes = new Set<boolean>();
    for (let n = 1; n <= stops; n++) {
      const s = setup(ROWS, { maxLeaves: 4, pacedLoop: countedLoop((at) => { if (at === n) void s.hot.delete(LEDGER.name, gone); }) });
      await s.sealer.runPass();
      const listed = s.listed();
      outcomes.add(listed.includes(gone));
      expect(listed.filter((id) => id !== gone).sort()).toEqual(ROWS.map((r) => r.id).filter((id) => id !== gone).sort());
      expect(new Set(listed).size).toBe(listed.length);
      expect(s.errors()).toEqual([]);
    }
    expect(outcomes).toEqual(new Set([true, false]));
  });

  it('a row that is archived there is sealed once', async () => {
    const stops = await stopsOf();
    for (let n = 1; n <= stops; n++) {
      const s = setup(ROWS, {
        maxLeaves: 4,
        pacedLoop: countedLoop((at) => {
          if (at !== n) return;
          s.archive.table(LEDGER.name).push({ ...ROWS[13] });
          void s.hot.delete(LEDGER.name, ROWS[13].id);
        }),
      });
      await s.sealer.runPass();
      expect(s.listed().sort()).toEqual(ROWS.map((r) => r.id).sort());
      expect(s.errors()).toEqual([]);
    }
  });

  /** A loop whose rests end only when they are ended, with others always at work. */
  function endlessLoop() {
    const loop = countedLoop();
    const resting = { now: () => {} };
    const rested = new Promise<void>((resolve) => { resting.now = resolve; });
    let ends = () => {};
    const rest = () => {
      resting.now();
      return { over: new Promise<void>((resolve) => { ends = resolve; }), end: () => ends() };
    };
    return { ...loop, rest, rested };
  }

  it('stop() there ends the rest, and the pass finishes without another one', async () => {
    const pacedLoop = endlessLoop();
    const s = setup(ROWS, { maxLeaves: 4, pacedLoop });
    s.sealer.start();
    await pacedLoop.rested;
    expect(s.listed().length).toBeLessThan(ROWS.length);
    await s.sealer.stop();
    expect(s.listed().sort()).toEqual(ROWS.map((r) => r.id).sort());
  });

  it('stop() while a pass takes its locks: that pass rests not once', async () => {
    let stopped: Promise<void> | undefined;
    const s = setup(ROWS, { maxLeaves: 4, pacedLoop: endlessLoop(), onLock: () => { stopped = s.sealer.stop(); } });
    s.sealer.start();
    await vi.waitFor(() => expect(stopped).toBeDefined());
    await stopped;
    expect(s.listed()).toHaveLength(ROWS.length);
  });
});

it('a pass with nothing to seal never stops', async () => {
  const pacedLoop = countedLoop();
  const s = setup(Array.from({ length: 30 }, (_, i) => rowOf(i, CHAINS[i % 3])), { maxLeaves: 4, pacedLoop });
  expect(await s.sealer.runPass()).toBeGreaterThan(0);
  pacedLoop.stops = 0;
  // The store double does not know the question for a row still to seal (`rowsStillToSeal`), so it is answered here: there is none.
  const find = s.hot.find.bind(s.hot);
  s.hot.find = async (object, query) => (object === LEDGER.name && query.limit === 1 && query.fields !== undefined ? [] : find(object, query));
  expect(await s.sealer.runPass()).toBe(0);
  expect(pacedLoop.stops).toBe(0);
});
