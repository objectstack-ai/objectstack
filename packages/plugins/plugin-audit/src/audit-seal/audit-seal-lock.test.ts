// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { databaseSessionLockMysqlName } from '@objectstack/objectql';
import {
  AUDIT_SEAL_LOCK_NAME,
  AUDIT_SEAL_LOCK_WAIT_MS,
  AUDIT_SEAL_PG_LOCK_KEY,
  holdAuditSealLock,
  trySealPassLocks,
  type AuditSealLockEngine,
} from './seal-lock.js';
import { SLICE_MS, type PacedLoop } from './seal-pace.js';
import { AuditSealer } from './sealer.js';
import { LocalCheckpointSigner } from './signer.js';
import { bindingCrypto, lockableStore, memoryEngine, MemoryStore, recordingLogger, SESSION_LOCK_MYSQL_DATABASE, sessionLockDatabase } from './seal-store.testkit.js';

/**
 * ADR-0154 D3 as amended (seat ruling 6885005594, E + B): what an
 * `os migrate audit-* --apply` run holds for its whole run so that no sealer
 * pass seals a row it rewrites — the audit seal lock, a database session lock
 * on the datasource that holds the audit rows — and what it does where the
 * database offers no such lock. The sealer's side (each pass try-locks it and
 * skips while it is held) is pinned with the sealer, in
 * `audit-seal-sealer.test.ts`; the two meet here, on one database.
 */

const SEALED = {
  name: 'sys_audit_log',
  fields: { id: { type: 'text' }, created_at: { type: 'datetime' }, tenant_id: { type: 'lookup' }, new_value: { type: 'textarea' } },
  lifecycle: { class: 'audit', seal: { valueFields: ['new_value'] } },
};
const PLAIN = { name: 'sys_activity', fields: {}, lifecycle: { class: 'audit' } };

/** An engine whose registry holds `objects`, each routed to the datasource `routes` names. */
const engineOf = (objects: ReadonlyArray<{ name: string; lifecycle?: unknown }>, routes: Record<string, unknown>): AuditSealLockEngine => ({
  registry: { getAllObjects: () => objects },
  getDriverForObject: (name: string) => routes[name],
});

const RUN = ['sys_audit_log', 'sys_activity'] as const;

/** The lock's `GET_LOCK` name on the database a MySQL `sessionLockDatabase()` is on. */
const MYSQL_LOCK_NAME = databaseSessionLockMysqlName(AUDIT_SEAL_LOCK_NAME, SESSION_LOCK_MYSQL_DATABASE);

describe('the lock: one name, one key, one wait (D3 amended)', () => {
  it('is pinned, so every version that seals or rewrites a sealed object takes the SAME lock', () => {
    expect(AUDIT_SEAL_LOCK_NAME).toBe('objectstack:audit-seal');
    expect(AUDIT_SEAL_PG_LOCK_KEY).toBe('-5564991198496822599');
  });

  it('waits ten minutes by default (ruling item 6)', () => {
    expect(AUDIT_SEAL_LOCK_WAIT_MS).toBe(10 * 60_000);
  });
});

describe('an --apply run holds it on the datasource that holds the audit rows (E)', () => {
  it('on a sealed object\'s hot store — not the primary, where they differ — until it finishes', async () => {
    const hotDb = sessionLockDatabase();
    const primaryDb = sessionLockDatabase();
    const hot = lockableStore(new MemoryStore(), hotDb);
    const primary = lockableStore(new MemoryStore(), primaryDb);
    const warn = vi.fn();
    const hold = await holdAuditSealLock(engineOf([SEALED, PLAIN], { sys_audit_log: hot, sys_activity: primary }), {
      objects: RUN, sealerStopped: false, warn,
    });
    const taken = hotDb.statements.find((st) => st.sql === 'select pg_try_advisory_lock(?::bigint) as locked')!;
    expect(taken.bindings).toEqual([AUDIT_SEAL_PG_LOCK_KEY]);
    expect(hotDb.holder(AUDIT_SEAL_PG_LOCK_KEY)).toBe(taken.session);
    expect(primaryDb.statements).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
    await expect(hold.finish()).resolves.toEqual({ lost: false });
    expect(hotDb.holder(AUDIT_SEAL_PG_LOCK_KEY)).toBeUndefined();
    expect(hotDb.open()).toEqual([]);
  });

  it('takes one lock per database: two sealed objects on one datasource share a session', async () => {
    const db = sessionLockDatabase();
    const hot = lockableStore(new MemoryStore(), db);
    const both = [SEALED, { ...PLAIN, lifecycle: { class: 'audit', seal: {} } }];
    const hold = await holdAuditSealLock(engineOf(both, { sys_audit_log: hot, sys_activity: hot }), { objects: RUN, sealerStopped: false, warn: vi.fn() });
    // The session's marker of the run, then the one lock.
    expect(db.statements.map((st) => st.sql)).toEqual([
      'select pg_try_advisory_lock(?::bigint) as marked',
      'select pg_try_advisory_lock(?::bigint) as locked',
    ]);
    await hold.finish();
  });

  it('a run whose objects declare no lifecycle.seal takes none and refuses nothing — on any database', async () => {
    const db = sessionLockDatabase();
    const hold = await holdAuditSealLock(
      engineOf([{ ...SEALED, lifecycle: { class: 'audit' } }, PLAIN], { sys_audit_log: lockableStore(new MemoryStore(), db), sys_activity: new MemoryStore() }),
      { objects: RUN, sealerStopped: false, warn: vi.fn() },
    );
    expect(db.statements).toEqual([]);
    await expect(hold.finish()).resolves.toEqual({ lost: false });
  });

  it('⛔ a failure to take it on a database that offers one is handed on — never read as "no lock"', async () => {
    const refused = new Error('postgres: Knex cannot be handed out');
    const hot = { dialectName: 'postgres', getKnex: () => { throw refused; } };
    await expect(holdAuditSealLock(engineOf([SEALED], { sys_audit_log: hot }), { objects: RUN, sealerStopped: true, warn: vi.fn() }))
      .rejects.toBe(refused);
  });

  it('a run whose lock\'s session ended before it finished says it lost it, and why that matters', async () => {
    const db = sessionLockDatabase();
    const hold = await holdAuditSealLock(engineOf([SEALED], { sys_audit_log: lockableStore(new MemoryStore(), db) }), {
      objects: RUN, sealerStopped: false, warn: vi.fn(),
    });
    db.kill(db.holder(AUDIT_SEAL_PG_LOCK_KEY)!);
    const finished = await hold.finish();
    expect(finished.lost).toBe(true);
    expect(finished.lost && finished.line).toMatch(/audit seal lock on the database of 'sys_audit_log' was lost.*os audit verify/);
  });
});

describe('two datasources on one database: the run locks it once and never waits on itself (review 6894679963 M1)', () => {
  // Two datasources on ONE database. Each opens its own session; the lock is the database's, not the session's.
  const BOTH_SEALED = [SEALED, { ...PLAIN, lifecycle: { class: 'audit', seal: {} } }];
  const LOCK_KEY = { postgres: AUDIT_SEAL_PG_LOCK_KEY, mysql: MYSQL_LOCK_NAME } as const;

  for (const dialect of ['postgres', 'mysql'] as const) {
    it(`${dialect}: the --apply hold takes the lock on the first datasource, and the second is under it — no wait, no line`, async () => {
      const db = sessionLockDatabase(dialect);
      const audit = lockableStore(new MemoryStore(), db);
      const activity = lockableStore(new MemoryStore(), db);
      const warn = vi.fn();
      const hold = await holdAuditSealLock(engineOf(BOTH_SEALED, { sys_audit_log: audit, sys_activity: activity }), {
        objects: RUN, sealerStopped: false, warn, waitMs: 50,
      });
      expect(warn).not.toHaveBeenCalled();
      expect(db.statements.map((st) => st.sql)).not.toContain('set lock_timeout = 50');
      expect(db.statements.map((st) => st.sql)).not.toContain('select GET_LOCK(?, ?) as locked');
      // One session holds the lock; the second datasource's session was closed once it proved itself covered.
      const holder = db.holder(LOCK_KEY[dialect]);
      expect(holder).toBeDefined();
      expect(db.open()).toEqual([holder]);
      await expect(hold.finish()).resolves.toEqual({ lost: false });
      expect(db.holder(LOCK_KEY[dialect])).toBeUndefined();
      expect(db.open()).toEqual([]);
    });
  }

  it('a lost shared lock is reported for every object it covered', async () => {
    const db = sessionLockDatabase();
    const hold = await holdAuditSealLock(
      engineOf(BOTH_SEALED, { sys_audit_log: lockableStore(new MemoryStore(), db), sys_activity: lockableStore(new MemoryStore(), db) }),
      { objects: RUN, sealerStopped: false, warn: vi.fn(), waitMs: 50 },
    );
    db.kill(db.holder(AUDIT_SEAL_PG_LOCK_KEY)!);
    const finished = await hold.finish();
    expect(finished.lost && finished.line).toMatch(/database of 'sys_audit_log', 'sys_activity' was lost/);
  });

  it('⛔ the run\'s own lock on ANOTHER database is never read as cover: a held lock there is contention, waited for and refused', async () => {
    const mine = sessionLockDatabase();
    const theirs = sessionLockDatabase();
    const sealerPass = await theirs.hold(AUDIT_SEAL_PG_LOCK_KEY);
    const warn = vi.fn();
    const refusal = await holdAuditSealLock(
      engineOf(BOTH_SEALED, { sys_audit_log: lockableStore(new MemoryStore(), mine), sys_activity: lockableStore(new MemoryStore(), theirs) }),
      { objects: RUN, sealerStopped: false, warn, waitMs: 20 },
    ).then(() => null, (e: unknown) => e);
    expect((refusal as Error).message).toMatch(/^Refusing to rewrite 'sys_activity'.*after 20 ms/);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(mine.open()).toEqual([]);
    expect(theirs.open()).toEqual([sealerPass.session]);
  });

  it('a pass of the sealer seals both objects, where the lock per datasource skipped every pass', async () => {
    const H = 60 * 60 * 1000;
    const DAY0 = Date.UTC(2026, 10, 10);
    const store = memoryEngine(BOTH_SEALED.map((o) => ({ ...o, fields: SEALED.fields })));
    const db = sessionLockDatabase();
    lockableStore(store.hot, db);
    // A second datasource over the same tables, on the same database.
    const activity = lockableStore({
      find: (object: string, query: Record<string, unknown>) => store.hot.find(object, query),
      count: (object: string, query?: Record<string, unknown>) => store.hot.count(object, query),
      create: (object: string, data: Record<string, unknown>) => store.hot.create(object, data),
      delete: (object: string, id: string) => store.hot.delete(object, id),
    }, db);
    store.engine.getDriverForObject = (object: string) => (object === 'sys_activity' ? activity : store.hot);
    const crypto = bindingCrypto();
    const logger = recordingLogger();
    const sealer = new AuditSealer({
      engine: store.engine, crypto, signer: () => new LocalCheckpointSigner({ engine: store.engine, crypto }), logger, now: () => DAY0 + 12 * H,
    });
    for (const object of RUN) {
      store.hot.table(object).push({ id: `${object}-r1`, created_at: new Date(DAY0 + 8 * H).toISOString(), tenant_id: 'org_a', new_value: '{}' });
    }
    expect(await sealer.runPass()).toBe(2);
    expect(new Set(store.hot.table('sys_audit_checkpoint').map((r) => r.sealed_object))).toEqual(new Set(RUN));
    expect(logger.lines.filter((l) => /audit seal lock/.test(l.message))).toEqual([]);
    expect(db.open()).toEqual([]);
  });
});

describe('MySQL: one lock per database, where GET_LOCK names are server-wide (#42927)', () => {
  const engineOn = (db: Parameters<typeof lockableStore>[1]) => engineOf([SEALED], { sys_audit_log: lockableStore(new MemoryStore(), db) });
  const run = { objects: RUN, sealerStopped: false, waitMs: 20 };

  it('a run on one database neither waits for a run on another database of the server, nor does a sealer pass skip behind them', async () => {
    const server = sessionLockDatabase('mysql');
    const warn = vi.fn();
    const first = await holdAuditSealLock(engineOn(server), { ...run, warn });
    const second = await holdAuditSealLock(engineOn(server.faceOn('other_app')), { ...run, warn });
    const pass = await trySealPassLocks(engineOn(server.faceOn('third_app')), ['sys_audit_log']);
    expect(pass.held).toBe(false);
    expect(warn).not.toHaveBeenCalled();
    expect(server.open()).toHaveLength(3);
    for (const hold of [first, second]) await expect(hold.finish()).resolves.toEqual({ lost: false });
  });

  it('⛔ on ONE database the try and the wait take the same name: a pass skips behind a run, and a run refuses behind it, naming the lock', async () => {
    const server = sessionLockDatabase('mysql');
    const hold = await holdAuditSealLock(engineOn(server), { ...run, warn: vi.fn() });
    expect(server.holder(MYSQL_LOCK_NAME)).toBeDefined();
    expect(server.holder(AUDIT_SEAL_LOCK_NAME)).toBeUndefined();
    await expect(trySealPassLocks(engineOn(server), ['sys_audit_log'])).resolves.toEqual({ held: true, objects: ['sys_audit_log'] });
    const warn = vi.fn();
    await expect(holdAuditSealLock(engineOn(server), { ...run, warn })).rejects.toThrow(`the audit seal lock ('${MYSQL_LOCK_NAME}')`);
    expect(warn).toHaveBeenCalledTimes(1);
    await hold.finish();
    // The wait takes the name it waited for: once free, the next run holds it.
    const next = await holdAuditSealLock(engineOn(server), { ...run, warn: vi.fn() });
    expect(server.holder(MYSQL_LOCK_NAME)).toBeDefined();
    await next.finish();
    expect(server.open()).toEqual([]);
  });

  it('a run over two databases of one server locks each, and a lock lost on one is reported for that one alone', async () => {
    const server = sessionLockDatabase('mysql');
    const both = [SEALED, { ...PLAIN, lifecycle: { class: 'audit', seal: {} } }];
    const hold = await holdAuditSealLock(
      engineOf(both, { sys_audit_log: lockableStore(new MemoryStore(), server), sys_activity: lockableStore(new MemoryStore(), server.faceOn('other_app')) }),
      { ...run, warn: vi.fn() },
    );
    expect(server.open()).toHaveLength(2);
    server.kill(server.holder(MYSQL_LOCK_NAME)!);
    const finished = await hold.finish();
    expect(finished.lost && finished.line).toMatch(/the database of 'sys_audit_log' was lost/);
  });
});

describe('N2: a database that offers no lock is refused before any wait on another', () => {
  it('⛔ refuses at once, with no wait line, when one sealed object is lockless and another\'s lock is held', async () => {
    const held = sessionLockDatabase();
    const sealerPass = await held.hold(AUDIT_SEAL_PG_LOCK_KEY);
    const lockless = lockableStore(new MemoryStore(), { ...sessionLockDatabase(), face: { dialectName: 'sqlite', getKnex: () => { throw new Error('never asked'); } } });
    const warn = vi.fn();
    const refusal = await holdAuditSealLock(
      engineOf([SEALED, { ...PLAIN, lifecycle: { class: 'audit', seal: {} } }], { sys_audit_log: lockableStore(new MemoryStore(), held), sys_activity: lockless }),
      { objects: RUN, sealerStopped: false, warn },
    ).then(() => null, (e: unknown) => e);
    expect((refusal as Error).message).toMatch(/^Refusing to rewrite 'sys_activity'.*--sealer-stopped/);
    expect(warn).not.toHaveBeenCalled();
    expect(held.statements.map((st) => st.sql)).not.toContain(`set lock_timeout = ${AUDIT_SEAL_LOCK_WAIT_MS}`);
    expect(held.open()).toEqual([sealerPass.session]);
  });
});

describe('contention: the run waits for a sealer pass in flight, then refuses (E)', () => {
  it('waits out a sealer pass in flight, with its default wait, and holds the lock only once the pass let it go', async () => {
    const H = 60 * 60 * 1000;
    const DAY0 = Date.UTC(2026, 10, 10);
    const store = memoryEngine([SEALED]);
    const db = sessionLockDatabase();
    lockableStore(store.hot, db);
    const crypto = bindingCrypto();
    const sealer = new AuditSealer({
      engine: store.engine, crypto, signer: () => new LocalCheckpointSigner({ engine: store.engine, crypto }),
      logger: recordingLogger(), now: () => DAY0 + 12 * H,
    });
    store.hot.table('sys_audit_log').push({ id: 'r1', created_at: new Date(DAY0 + 8 * H).toISOString(), tenant_id: 'org_a', new_value: '{}' });
    const events: string[] = [];
    const insert = store.engine.insert.bind(store.engine);
    store.engine.insert = async (...args: Parameters<typeof insert>) => {
      if (args[0] === 'sys_audit_checkpoint') events.push('checkpoint written');
      return insert(...args);
    };
    const warn = vi.fn();
    let holding: Promise<unknown> | undefined;
    const find = store.hot.find.bind(store.hot);
    store.hot.find = async (object, query) => {
      // The pass has the lock and is reading the window: the run starts now.
      if (!holding && object === 'sys_audit_log' && query.limit === 500) {
        holding = holdAuditSealLock(engineOf([SEALED], { sys_audit_log: store.hot }), { objects: RUN, sealerStopped: false, warn })
          .then((hold) => (events.push('run holds the lock'), hold));
      }
      return find(object, query);
    };
    expect(await sealer.runPass()).toBe(1);
    const hold = (await holding) as Awaited<ReturnType<typeof holdAuditSealLock>>;
    expect(events).toEqual(['checkpoint written', 'run holds the lock']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/holds the audit seal lock on the database of 'sys_audit_log'; waiting up to 600 s/);
    expect(db.statements.map((st) => st.sql)).toContain(`set lock_timeout = ${AUDIT_SEAL_LOCK_WAIT_MS}`);
    await hold.finish();
  });

  it('⛔ a wait that runs out refuses, naming the lock, and the run changed nothing', async () => {
    const db = sessionLockDatabase();
    const sealerPass = await db.hold(AUDIT_SEAL_PG_LOCK_KEY);
    const refusal = await holdAuditSealLock(engineOf([SEALED], { sys_audit_log: lockableStore(new MemoryStore(), db) }), {
      objects: RUN, sealerStopped: false, warn: vi.fn(), waitMs: 20,
    }).then(() => null, (e: unknown) => e);
    expect(refusal).toBeInstanceOf(Error);
    expect((refusal as Error).message).toMatch(/^Refusing to rewrite .*'sys_audit_log'.*'objectstack:audit-seal'.*after 20 ms, so this run changed nothing/);
    expect(db.open()).toEqual([sealerPass.session]);
  });

  it('a sealer pass skips while a run holds it, and seals once the run has finished', async () => {
    const H = 60 * 60 * 1000;
    const DAY0 = Date.UTC(2026, 10, 10);
    const store = memoryEngine([SEALED]);
    const db = sessionLockDatabase();
    lockableStore(store.hot, db);
    const crypto = bindingCrypto();
    const sealer = new AuditSealer({
      engine: store.engine, crypto, signer: () => new LocalCheckpointSigner({ engine: store.engine, crypto }),
      logger: recordingLogger(), now: () => DAY0 + 12 * H,
    });
    store.hot.table('sys_audit_log').push({ id: 'r1', created_at: new Date(DAY0 + 8 * H).toISOString(), tenant_id: 'org_a', new_value: '{}' });
    const hold = await holdAuditSealLock(engineOf([SEALED], { sys_audit_log: store.hot }), { objects: RUN, sealerStopped: false, warn: vi.fn() });
    expect(await sealer.runPass()).toBe(0);
    await hold.finish();
    expect(await sealer.runPass()).toBe(1);
  });
});

describe('B: where the database offers no session lock, an --apply run on a sealed object needs --sealer-stopped', () => {
  const lockless = () => lockableStore(new MemoryStore(), { ...sessionLockDatabase(), face: { dialectName: 'sqlite', getKnex: () => { throw new Error('never asked'); } } });

  it('⛔ is refused without it, before anything is written, naming the object and the flag', async () => {
    const warn = vi.fn();
    const refusal = await holdAuditSealLock(engineOf([SEALED, PLAIN], { sys_audit_log: lockless(), sys_activity: lockless() }), {
      objects: RUN, sealerStopped: false, warn,
    }).then(() => null, (e: unknown) => e);
    expect(refusal).toBeInstanceOf(Error);
    expect((refusal as Error).message).toMatch(/^Refusing to rewrite 'sys_audit_log'.*no session lock.*--sealer-stopped.*changed nothing/);
    expect(warn).not.toHaveBeenCalled();
  });

  it('a driver with no Knex at all (a memory store) is a database with no session lock too', async () => {
    await expect(holdAuditSealLock(engineOf([SEALED], { sys_audit_log: new MemoryStore() }), { objects: RUN, sealerStopped: false, warn: vi.fn() }))
      .rejects.toThrow(/--sealer-stopped/);
  });

  it('only a SEALED object on such a database needs it: unsealed ones there, with the sealed one locked elsewhere, go ahead', async () => {
    const db = sessionLockDatabase();
    const hold = await holdAuditSealLock(engineOf([SEALED, PLAIN], { sys_audit_log: lockableStore(new MemoryStore(), db), sys_activity: lockless() }), {
      objects: RUN, sealerStopped: false, warn: vi.fn(),
    });
    expect(db.holder(AUDIT_SEAL_PG_LOCK_KEY)).toBeDefined();
    await hold.finish();
  });

  it('with --sealer-stopped it goes ahead, saying once that it rests on the operator\'s word', async () => {
    const warn = vi.fn();
    const hold = await holdAuditSealLock(engineOf([SEALED, PLAIN], { sys_audit_log: lockless(), sys_activity: lockless() }), {
      objects: RUN, sealerStopped: true, warn,
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/^--sealer-stopped: 'sys_audit_log' is rewritten without the audit seal lock/);
    await expect(hold.finish()).resolves.toEqual({ lost: false });
  });
});

describe('a stalled connection cannot hang the hold\'s finish or a sealer pass: each lock step is bounded', () => {
  // A connection stalled half-open — no reply and no reset — never fails a statement, nor finishes a close: it never
  // answers. `stalls()` puts the database's every session in that state from then on.
  const NEVER = () => new Promise<never>(() => {});
  /** The bound, generously: a probe, then a close, each given up on after `DATABASE_SESSION_LOCK_ANSWER_MS` (10 s). */
  const BOUNDED_MS = 60_000;

  /** `stall()` stalls every statement and close from then on; `stall(only)` only the statements `only` matches. */
  function stallingDatabase() {
    const db = sessionLockDatabase();
    let stalled: false | ((sql: string) => boolean) = false;
    const knex = db.face.getKnex() as {
      client: { acquireRawConnection(): Promise<unknown>; destroyRawConnection(c: unknown): Promise<void> };
      raw(sql: string, bindings?: readonly unknown[]): { connection(c: unknown): Promise<unknown> };
    };
    const stalling = {
      client: {
        acquireRawConnection: () => knex.client.acquireRawConnection(),
        destroyRawConnection: (c: unknown) => (stalled && stalled('') ? NEVER() : knex.client.destroyRawConnection(c)),
      },
      raw: (sql: string, bindings: readonly unknown[] = []) => ({
        connection: (c: unknown) => (stalled && stalled(sql) ? NEVER() : knex.raw(sql, bindings).connection(c)),
      }),
    };
    return {
      ...db,
      face: { dialectName: db.face.dialectName, getKnex: () => stalling },
      stall: (only?: RegExp) => { stalled = only ? (sql) => only.test(sql) : () => true; },
    };
  }

  /** What `step` answered by `ms` of fake time from now, or 'still waiting'. */
  async function answerWithin<T>(step: Promise<T>, ms: number): Promise<T | 'still waiting'> {
    let answer: T | 'still waiting' = 'still waiting';
    void step.then((value) => { answer = value; });
    await vi.advanceTimersByTimeAsync(ms);
    return answer;
  }

  /**
   * A busy process on the fake clock: every step of the pass uses its slice up, others are always at work, and a rest
   * is fake time, so it counts within {@link BOUNDED_MS}. The loop a pass is paced on otherwise is this process's own,
   * whose turns and rests are real time: on a busy machine the fake minute is over before the first of them is.
   */
  function busyLoop() {
    const loop = {
      clock: 0,
      stops: 0,
      active: () => (loop.clock += SLICE_MS),
      now: () => loop.clock,
      turn: async () => { loop.stops += 1; },
      rest: (ms: number) => {
        loop.stops += 1;
        return { over: new Promise<void>((resolve) => { setTimeout(resolve, ms); }), end: () => undefined };
      },
    };
    return loop satisfies PacedLoop;
  }

  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('⛔ --apply: finish() on a session that stopped answering reports the lock lost, naming `os audit verify` — the line the command prints at error before it exits non-zero', async () => {
    const db = stallingDatabase();
    const hold = await holdAuditSealLock(engineOf([SEALED], { sys_audit_log: lockableStore(new MemoryStore(), db) }), {
      objects: RUN, sealerStopped: false, warn: vi.fn(),
    });
    const sent = db.statements.length;
    db.stall();
    const finished = await answerWithin(hold.finish(), BOUNDED_MS);
    expect(finished).not.toBe('still waiting');
    expect(finished).toMatchObject({ lost: true });
    expect(finished !== 'still waiting' && finished.lost && finished.line).toMatch(
      /^The audit seal lock on the database of 'sys_audit_log' was lost during this run \(its database session ended, or stopped answering\).*Run `os audit verify`/,
    );
    // The stalled session got its probe and nothing more: no unlock waited on it; its close was given up on too.
    expect(db.statements.length).toBe(sent);
  });

  it('a sealer pass whose lock\'s session stops answering mid-pass ends, writes no checkpoint, and says which lock lapsed', async () => {
    const H = 60 * 60 * 1000;
    const DAY0 = Date.UTC(2026, 10, 10);
    const store = memoryEngine([SEALED]);
    const db = stallingDatabase();
    lockableStore(store.hot, db);
    const crypto = bindingCrypto();
    const logger = recordingLogger();
    const pacedLoop = busyLoop();
    const sealer = new AuditSealer({
      engine: store.engine, crypto, signer: () => new LocalCheckpointSigner({ engine: store.engine, crypto }), logger, now: () => DAY0 + 12 * H, pacedLoop,
    });
    store.hot.table('sys_audit_log').push({ id: 'r1', created_at: new Date(DAY0 + 8 * H).toISOString(), tenant_id: 'org_a', new_value: '{}' });
    const find = store.hot.find.bind(store.hot);
    store.hot.find = async (object, query) => {
      // The pass holds the lock and reads the window: the connection stalls now.
      if (object === 'sys_audit_log' && query.limit === 500) db.stall();
      return find(object, query);
    };
    expect(await answerWithin(sealer.runPass(), BOUNDED_MS)).toBe(0);
    expect(pacedLoop.stops).toBeGreaterThan(1); // it gave a turn and rested on the way, and still ended within the bound
    expect(store.hot.table('sys_audit_checkpoint')).toEqual([]);
    expect(logger.lines.map((l) => l.message)).toContainEqual(
      expect.stringMatching(/sealing 'sys_audit_log' FAILED .*the audit seal lock on the database of 'sys_audit_log' lapsed/),
    );
  });
  /** How `step` settled by `ms` of fake time from now: its value, its error, or 'still waiting'. */
  async function settledWithin<T>(step: Promise<T>, ms: number): Promise<{ value: T } | { error: Error } | 'still waiting'> {
    let settled: { value: T } | { error: Error } | 'still waiting' = 'still waiting';
    step.then((value) => { settled = { value }; }, (error: Error) => { settled = { error }; });
    await vi.advanceTimersByTimeAsync(ms);
    return settled;
  }
  /** The line a taker throws when the lock's session leaves a statement unanswered (#35782). */
  const STALLED_TAKING = /^The Postgres session opened to take the lock 'objectstack:audit-seal' stopped answering: .* had no answer after \d+ ms, so its connection is stalled .*The lock was NOT taken/;

  it('⛔ --apply: a session that never answers the try fails the run within the bound, naming the stalled lock session — the error the command prints before it exits non-zero — and holds nothing', async () => {
    const db = stallingDatabase();
    db.stall(/as (locked|marked)$/);
    const warn = vi.fn();
    const settled = await settledWithin(
      holdAuditSealLock(engineOf([SEALED], { sys_audit_log: lockableStore(new MemoryStore(), db) }), { objects: RUN, sealerStopped: false, warn }),
      BOUNDED_MS,
    );
    expect(settled).not.toBe('still waiting');
    expect(settled).not.toHaveProperty('value');
    expect((settled as { error: Error }).error.message).toMatch(STALLED_TAKING);
    expect(warn).not.toHaveBeenCalled();
    expect(db.holder(AUDIT_SEAL_PG_LOCK_KEY)).toBeUndefined();
    expect(db.open()).toEqual([]);
  });

  it('⛔ --apply: a contended wait the session never answers says its one wait line, then fails once the wait plus the bound runs out — not as the refusal, which would blame a holder', async () => {
    const db = stallingDatabase();
    const other = await db.hold(AUDIT_SEAL_PG_LOCK_KEY);
    db.stall(/^select pg_advisory_lock/);
    const warn = vi.fn();
    const waitMs = 30_000;
    const hold = holdAuditSealLock(engineOf([SEALED], { sys_audit_log: lockableStore(new MemoryStore(), db) }), { objects: RUN, sealerStopped: false, warn, waitMs });
    expect(await settledWithin(hold, waitMs + 9_999)).toBe('still waiting');
    const settled = await settledWithin(hold, BOUNDED_MS);
    expect((settled as { error: Error }).error.message).toMatch(STALLED_TAKING);
    expect((settled as { error: Error }).error.message).toMatch(/the wait for the lock \(up to 30000 ms\)/);
    expect((settled as { error: Error }).error.message).not.toMatch(/still held the audit seal lock/);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(db.holder(AUDIT_SEAL_PG_LOCK_KEY)).toBe(other.session);
    expect(db.open()).toEqual([other.session]);
  });

  it('a sealer pass whose lock session never answers the try writes no checkpoint, and the sealer logs it at error naming the stalled lock session', async () => {
    const H = 60 * 60 * 1000;
    const DAY0 = Date.UTC(2026, 10, 10);
    const store = memoryEngine([SEALED]);
    const db = stallingDatabase();
    lockableStore(store.hot, db);
    db.stall(/as (locked|marked)$/);
    const crypto = bindingCrypto();
    const logger = recordingLogger();
    const sealer = new AuditSealer({
      engine: store.engine, crypto, signer: () => new LocalCheckpointSigner({ engine: store.engine, crypto }), logger, now: () => DAY0 + 12 * H,
    });
    store.hot.table('sys_audit_log').push({ id: 'r1', created_at: new Date(DAY0 + 8 * H).toISOString(), tenant_id: 'org_a', new_value: '{}' });
    const pass = await settledWithin(sealer.runPass(), BOUNDED_MS);
    expect((pass as { error: Error }).error.message).toMatch(STALLED_TAKING);
    expect(store.hot.table('sys_audit_checkpoint')).toEqual([]);
    // The loop the server runs: the pass fails, and the sealer says so at error.
    sealer.start();
    await vi.advanceTimersByTimeAsync(BOUNDED_MS);
    const stopped = sealer.stop();
    await vi.advanceTimersByTimeAsync(BOUNDED_MS);
    await stopped;
    expect(store.hot.table('sys_audit_checkpoint')).toEqual([]);
    expect(logger.lines.filter((l) => l.level === 'error').map((l) => l.message)).toContainEqual(
      expect.stringMatching(/^AuditSealer: a sealing pass FAILED \(The Postgres session opened to take the lock 'objectstack:audit-seal' stopped answering: the (try for the lock|run's marker) had no answer/),
    );
  });

  it('a live session is unchanged: --apply takes the lock and finishes, with no time passing and no timer left', async () => {
    const db = stallingDatabase();
    const hold = await settledWithin(
      holdAuditSealLock(engineOf([SEALED], { sys_audit_log: lockableStore(new MemoryStore(), db) }), { objects: RUN, sealerStopped: false, warn: vi.fn() }),
      0,
    );
    expect(hold).toHaveProperty('value');
    const finished = await settledWithin((hold as { value: Awaited<ReturnType<typeof holdAuditSealLock>> }).value.finish(), 0);
    expect(finished).toEqual({ value: { lost: false } });
    expect(vi.getTimerCount()).toBe(0);
  });
});
