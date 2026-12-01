// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  ENGINE_DELETE_DISPATCH_CASES,
  ENGINE_DELETE_REJECT_MESSAGE,
  assertEngineDeleteDispatch,
  resolveEngineDeleteDispatch,
} from '@objectstack/objectql';
import { SysJobQueue } from '@objectstack/platform-objects/audit';
import { DbQueueAdapter } from './db-queue-adapter.js';

/**
 * In-memory engine that mimics objectql's `where:`-based find and
 * `(table, {id, ...patch})` update signature.
 */
function makeFakeEngine() {
  const tables = new Map<string, any[]>();
  function row(table: string, id: string) {
    const t = tables.get(table) ?? [];
    return t.find((r) => r.id === id);
  }
  /**
   * [#17612] One comparison, NULL-safe like SQL: a row with no value satisfies
   * `null` and nothing else — `NULL <= x` is NULL, never true. Same reading the
   * sibling fake in `job-queue-retention.test.ts` takes for `$lt`.
   */
  function compare(cell: any, v: any): boolean {
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      for (const [op, target] of Object.entries(v)) {
        switch (op) {
          case '$lte': if (cell == null || !(String(cell) <= String(target))) return false; break;
          case '$lt': if (cell == null || !(String(cell) < String(target))) return false; break;
          case '$ne': if (cell === target) return false; break;
          case '$in': if (!(target as unknown[]).includes(cell)) return false; break;
          default: throw new Error(`fake driver: unsupported operator ${op}`);
        }
      }
      return true;
    }
    // `where: { k: null }` is IS NULL — an absent column and an explicit null
    // are the same absence, which `row[k] !== v` could not say.
    if (v === null) return cell == null;
    return cell === v;
  }
  function matches(row: any, where: Record<string, any>): boolean {
    for (const [k, v] of Object.entries(where)) {
      // [#17612] `$or` is the one top-level combinator the claim path uses; any
      // OTHER `$` key is still a loud failure rather than a silent pass, which
      // is the whole point of a double that cannot be looser than the engine.
      if (k === '$or') {
        if (!(v as Array<Record<string, any>>).some((leg) => matches(row, leg))) return false;
        continue;
      }
      if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
      if (!compare(row[k], v)) return false;
    }
    return true;
  }
  return {
    tables,
    async find(table: string, opts: any = {}) {
      const t = tables.get(table) ?? [];
      let out = opts.where ? t.filter((r) => matches(r, opts.where)) : [...t];
      if (opts.orderBy) {
        for (const ord of [...opts.orderBy].reverse()) {
          // Canonical SortNode key only (spec/data/query.zod.ts): the real
          // engine strips an unknown `direction:` key and defaults to asc,
          // so the mock must too — honoring both keys masks wrong-key sorts.
          out.sort((a, b) => {
            const av = a[ord.field], bv = b[ord.field];
            if (av === bv) return 0;
            const cmp = av > bv ? 1 : -1;
            return ord.order === 'desc' ? -cmp : cmp;
          });
        }
      }
      if (opts.offset) out = out.slice(opts.offset);
      if (opts.limit) out = out.slice(0, opts.limit);
      return out;
    },
    async insert(table: string, data: any) {
      const t = tables.get(table) ?? [];
      t.push({ ...data });
      tables.set(table, t);
      return { id: data.id };
    },
    async update(table: string, patch: any, options?: any) {
      // A predicate write (`multi: true`) rewrites the rows its `where`
      // matches and reports how many — the compare-and-set the batch claim,
      // the batch settle and the lease renewal ride on; a by-id write is
      // unconditional, as the engine's by-id path is.
      if (options?.multi) {
        const hit = (tables.get(table) ?? []).filter((r) => matches(r, options.where ?? {}));
        for (const r of hit) Object.assign(r, patch);
        return hit.length;
      }
      const r = row(table, patch.id);
      if (!r) throw new Error(`row ${patch.id} not found in ${table}`);
      Object.assign(r, patch);
      return r;
    },
    async delete(table: string, opts: any) {
      // [#4550/#5198] Opened with ObjectQL.delete's OWN dispatch predicate.
      // What stood here was a hand-mirrored `if (opts?.where?.id == null)` —
      // written for #4371 to stop the mock accepting the top-level `{ id }`
      // bags the real engine rejects, and correct about that. But a mirror is a
      // second copy of the contract, and it was looser than the producer in
      // both directions: `where: { id: { $in: [...] } }` only LOOKS like an id
      // (a multi-row predicate the engine refuses without `multi`) and the
      // mirror waved it through, while `{ multi: true }` with no `where` is a
      // shape the engine ACCEPTS and the mirror threw on. A double that imports
      // the decision cannot drift from it; the same predicate already opens the
      // sibling `job-queue-retention.test.ts` fake in this package.
      const dispatch = assertEngineDeleteDispatch(opts);
      const t = tables.get(table) ?? [];
      if (dispatch.kind === 'multi') {
        const keep = t.filter((r) => !matches(r, opts?.where ?? {}));
        tables.set(table, keep);
        return t.length - keep.length; // drivers report a deleted count
      }
      tables.set(table, t.filter((r) => r.id !== dispatch.id));
      return { id: dispatch.id };
    },
  };
}

describe('DbQueueAdapter', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let adapter: DbQueueAdapter;

  beforeEach(() => {
    engine = makeFakeEngine();
    adapter = new DbQueueAdapter({
      engine,
      options: { pollIntervalMs: 60_000, autoStart: false, defaultMaxAttempts: 3 },
    });
  });

  it('publishes message persisted with status=pending', async () => {
    const id = await adapter.publish('email.retry', { to: 'a@b.c' });
    const rows = engine.tables.get('sys_job_queue') ?? [];
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(id);
    expect(rows[0].status).toBe('pending');
    expect(rows[0].queue).toBe('email.retry');
    expect(JSON.parse(rows[0].payload_json)).toEqual({ to: 'a@b.c' });
  });

  it('dedups by idempotencyKey within window', async () => {
    const a = await adapter.publish('q', { x: 1 }, { idempotencyKey: 'k1' });
    const b = await adapter.publish('q', { x: 2 }, { idempotencyKey: 'k1' });
    expect(b).toBe(a);
    const rows = engine.tables.get('sys_job_queue') ?? [];
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0].payload_json)).toEqual({ x: 1 });
  });

  it('processes pending messages via subscribed handler', async () => {
    const received: any[] = [];
    await adapter.subscribe('jobs', async (msg) => { received.push(msg.data); });
    await adapter.publish('jobs', { hello: 'world' });

    const n = await adapter.pollOnce();
    expect(n).toBe(1);
    expect(received).toEqual([{ hello: 'world' }]);
    const row = (engine.tables.get('sys_job_queue') ?? [])[0];
    expect(row.status).toBe('completed');
    expect(row.attempts).toBe(1);
  });

  it('retries with backoff on handler failure', async () => {
    let calls = 0;
    await adapter.subscribe('flaky', async () => {
      calls++;
      if (calls < 2) throw new Error('first attempt fails');
    });
    await adapter.publish('flaky', {}, { maxAttempts: 3, backoff: { type: 'fixed', delayMs: 1 } });

    await adapter.pollOnce();
    const row1 = (engine.tables.get('sys_job_queue') ?? [])[0];
    expect(row1.status).toBe('pending');
    expect(row1.attempts).toBe(1);
    expect(row1.last_error).toContain('first attempt fails');

    // Wait past backoff
    await new Promise((r) => setTimeout(r, 10));
    await adapter.pollOnce();
    const row2 = (engine.tables.get('sys_job_queue') ?? [])[0];
    expect(row2.status).toBe('completed');
    expect(row2.attempts).toBe(2);
    expect(calls).toBe(2);
  });

  it('moves to dlq after maxAttempts exhausted', async () => {
    await adapter.subscribe('always-fail', async () => { throw new Error('boom'); });
    await adapter.publish('always-fail', {}, {
      maxAttempts: 2,
      backoff: { type: 'fixed', delayMs: 1 },
    });

    await adapter.pollOnce();
    expect((engine.tables.get('sys_job_queue') ?? [])[0].status).toBe('pending');

    await new Promise((r) => setTimeout(r, 5));
    await adapter.pollOnce();
    const final = (engine.tables.get('sys_job_queue') ?? [])[0];
    expect(final.status).toBe('dlq');
    expect(final.attempts).toBe(2);
    expect(final.last_error).toContain('boom');
  });

  it('respects scheduled_for delay', async () => {
    await adapter.subscribe('later', async () => {});
    await adapter.publish('later', {}, { delay: 10_000 });

    const n = await adapter.pollOnce();
    expect(n).toBe(0);
    expect((engine.tables.get('sys_job_queue') ?? [])[0].status).toBe('pending');
  });

  it('listFailed returns only dlq rows', async () => {
    await adapter.subscribe('dlq-q', async () => { throw new Error('x'); });
    await adapter.publish('dlq-q', { a: 1 }, { maxAttempts: 1 });
    await adapter.pollOnce();

    const failed = await adapter.listFailed('dlq-q');
    expect(failed).toHaveLength(1);
    expect(failed[0].status).toBe('dlq');
    expect(failed[0].data).toEqual({ a: 1 });
    expect(failed[0].lastError).toContain('x');
  });

  it('listFailed returns the newest message first', async () => {
    // Regression: the query sorted with the non-canonical `direction: 'desc'`
    // key, which SortNode strips — so it sorted ascending (oldest first).
    engine.tables.set('sys_job_queue', [
      { id: 'm_old', queue: 'q', status: 'dlq', payload_json: '{}', created_at: '2026-01-01T00:00:00Z' },
      { id: 'm_new', queue: 'q', status: 'dlq', payload_json: '{}', created_at: '2026-02-01T00:00:00Z' },
    ]);
    const failed = await adapter.listFailed('q');
    expect(failed.map((f) => f.id)).toEqual(['m_new', 'm_old']);
  });

  it('replay resets dlq message back to pending and re-processes', async () => {
    let attempts = 0;
    await adapter.subscribe('replay-q', async () => {
      attempts++;
      if (attempts < 3) throw new Error('still failing');
    });
    await adapter.publish('replay-q', { v: 1 }, { maxAttempts: 1 });
    await adapter.pollOnce();
    const id = (engine.tables.get('sys_job_queue') ?? [])[0].id;
    expect((engine.tables.get('sys_job_queue') ?? [])[0].status).toBe('dlq');

    await adapter.replay(id);
    expect((engine.tables.get('sys_job_queue') ?? [])[0].status).toBe('pending');
    expect((engine.tables.get('sys_job_queue') ?? [])[0].attempts).toBe(0);

    await adapter.pollOnce(); // attempts++ → still failing, back to dlq (maxAttempts=1)
    await adapter.replay(id);
    await adapter.pollOnce(); // success on third call
    expect((engine.tables.get('sys_job_queue') ?? [])[0].status).toBe('completed');
    expect(attempts).toBe(3);
  });

  it('purgeFailed deletes dlq row', async () => {
    await adapter.subscribe('purge-q', async () => { throw new Error(); });
    await adapter.publish('purge-q', {}, { maxAttempts: 1 });
    await adapter.pollOnce();
    const id = (engine.tables.get('sys_job_queue') ?? [])[0].id;

    await adapter.purgeFailed(id);
    expect(engine.tables.get('sys_job_queue')).toEqual([]);
  });

  it('replay rejects non-dlq messages', async () => {
    await adapter.publish('q', {});
    const id = (engine.tables.get('sys_job_queue') ?? [])[0].id;
    await expect(adapter.replay(id)).rejects.toThrow(/INVALID_STATE/);
  });

  it('getQueueSize counts pending only', async () => {
    await adapter.subscribe('mix', async () => {});
    await adapter.publish('mix', { x: 1 });
    await adapter.publish('mix', { x: 2 });
    await adapter.publish('mix', { x: 3 });
    expect(await adapter.getQueueSize('mix')).toBe(3);
    await adapter.pollOnce();
    expect(await adapter.getQueueSize('mix')).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The double itself, measured against the producer (#4550 / #5198)
// ---------------------------------------------------------------------------
//
// Every assertion above is only worth what this fake's fidelity is worth: a
// double that accepts a call the real engine refuses turns a green suite into
// no suite at all, on exactly the path the double was introduced for (#4434).
// So the fake is driven against ObjectQL.delete's OWN published case-set here,
// rather than trusted because its `delete` now names the right function.
//
// This is what the deleted `scripts/engine-double-contract.baseline.json` DEBT
// entry bought, and why the entry could go: the gate proves the predicate is
// CALLED, and these two tests prove the call is answered — the by-id and multi
// branches route by verdict, and every shape the engine rejects the fake
// rejects, with the producer's own message.

describe('makeFakeEngine().delete conforms to ObjectQL.delete (#4550)', () => {
  it.each(ENGINE_DELETE_DISPATCH_CASES.map((c) => [c.what, c] as const))(
    'agrees with the engine on %s',
    async (_what, c) => {
      const engine = makeFakeEngine();
      engine.tables.set('sys_job_queue', [{ id: 'rec_1', rule_id: 'r1' }]);
      const call = engine.delete('sys_job_queue', c.options as any);
      if (c.expect === 'reject') {
        // Not merely "throws": the same message a real server answers with, so
        // the fake's rejection surface cannot drift from the producer's.
        // [#11009] `reject` no longer has one spelling — the unhonoured-
        // predicate refusal composes its message from the dropped keys — so
        // the expected words are read from the PREDICATE itself, per case,
        // instead of from the one classic constant.
        const predicted = resolveEngineDeleteDispatch(c.options);
        if (predicted.kind !== 'reject') throw new Error(`case-set drift: ${_what} is not a reject`);
        await expect(call).rejects.toThrow(predicted.message);
        // …and a refused call must not have deleted anything on its way out.
        expect(engine.tables.get('sys_job_queue')).toHaveLength(1);
        return;
      }
      await expect(call).resolves.toBeDefined();
    },
  );

  it('routes by the verdict, not by guessing at `where`', async () => {
    const engine = makeFakeEngine();
    const rows = () => engine.tables.get('sys_job_queue') ?? [];

    // by-id: the scalar id is the ONLY row removed, siblings survive.
    engine.tables.set('sys_job_queue', [{ id: 'a' }, { id: 'b' }]);
    expect(await engine.delete('sys_job_queue', { where: { id: 'a' } })).toEqual({ id: 'a' });
    expect(rows().map((r: any) => r.id)).toEqual(['b']);

    // multi: the predicate matches many, and the fake reports the count a
    // driver's `deleteMany` reports.
    engine.tables.set('sys_job_queue', [
      { id: 'a', status: 'completed' },
      { id: 'b', status: 'completed' },
      { id: 'c', status: 'pending' },
    ]);
    expect(
      await engine.delete('sys_job_queue', { where: { status: 'completed' }, multi: true }),
    ).toBe(2);
    expect(rows().map((r: any) => r.id)).toEqual(['c']);

    // `where: { id: { $in: […] } }` only LOOKS like an id: it is a multi-row
    // predicate, so without `multi` the engine rejects it — the exact case a
    // hand-mirrored `if (opts?.where?.id == null)` waves through, and the reason
    // the mirror had to go rather than be corrected in place. (What is pinned
    // here is the DISPATCH verdict, not `$in` matching: the refusal happens in
    // `assertEngineDeleteDispatch` before `matches` is ever reached, so it
    // holds whether or not this fake understands the operator — and since
    // #17612 it does understand a few, `$in` among them.)
    engine.tables.set('sys_job_queue', [{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    await expect(
      engine.delete('sys_job_queue', { where: { id: { $in: ['a', 'b'] } } }),
    ).rejects.toThrow(ENGINE_DELETE_REJECT_MESSAGE);
    expect(rows()).toHaveLength(3);

    // The property the removed mirror was ORIGINALLY written for (#4371): a
    // top-level `{ id }` bag is not an address — the id lives at `where.id`.
    // It is not one of ENGINE_DELETE_DISPATCH_CASES, so it is asserted here
    // rather than left to lapse with the code that used to carry it.
    await expect(
      engine.delete('sys_job_queue', { id: 'a' } as any),
    ).rejects.toThrow(ENGINE_DELETE_REJECT_MESSAGE);
    expect(rows()).toHaveLength(3);
  });
});

/**
 * [#17612] Head-of-line starvation: the due bound was applied in JS AFTER the
 * SQL `LIMIT`, so a window full of not-yet-due high-priority rows hid every
 * already-due row behind them — indefinitely, not just for one tick.
 *
 * The numbers below are the reproduction the card carries, re-measured here.
 * Default `batchSize` is 10, so the candidate window is `10 * 3 = 30`.
 */
describe('DbQueueAdapter — the due bound is a predicate, not a post-LIMIT filter', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let adapter: DbQueueAdapter;

  beforeEach(() => {
    engine = makeFakeEngine();
    adapter = new DbQueueAdapter({
      engine,
      options: { pollIntervalMs: 60_000, autoStart: false, defaultMaxAttempts: 3 },
    });
  });

  /** `n` not-yet-due priority-1 rows, then one already-due priority-100 row. */
  async function seedStarvation(n: number): Promise<string> {
    for (let i = 0; i < n; i++) {
      await adapter.publish('starve', { i }, { priority: 1, delay: 600_000 });
    }
    return adapter.publish('starve', { due: true }, { priority: 100 });
  }

  it('claims the due low-priority row even when the whole candidate window is future-dated work', async () => {
    const handled: any[] = [];
    await adapter.subscribe('starve', async (msg) => { handled.push(msg.data); });
    const dueId = await seedStarvation(30);

    // Was 0 — the 30 priority-1 rows filled the window and the due row was
    // never a candidate. The queue looked healthy and drained nothing.
    expect(await adapter.pollOnce()).toBe(1);
    expect(handled).toEqual([{ due: true }]);
    expect((engine.tables.get('sys_job_queue') ?? []).find((r: any) => r.id === dueId).status)
      .toBe('completed');
  });

  it('CONTROL — one row short of filling the window, the same claim already worked before the fix', async () => {
    const handled: any[] = [];
    await adapter.subscribe('starve', async (msg) => { handled.push(msg.data); });
    await seedStarvation(29);

    // 29 future-dated rows + the due one is exactly 30 = the window, so the due
    // row rode in on the last slot. This case read 1 before the fix too — which
    // is what makes the case above a measurement rather than a coincidence.
    expect(await adapter.pollOnce()).toBe(1);
    expect(handled).toEqual([{ due: true }]);
  });

  it('LIMIT now sees the DUE set — the engine hands back one candidate, not a window of thirty', async () => {
    const claims: Array<{ where: any; limit: number; rows: number }> = [];
    const inner = engine.find.bind(engine);
    engine.find = async (table: string, opts: any = {}) => {
      const rows = await inner(table, opts);
      if (opts?.orderBy?.[0]?.field === 'priority') {
        claims.push({ where: opts.where, limit: opts.limit, rows: rows.length });
      }
      return rows;
    };

    await adapter.subscribe('starve', async () => {});
    await seedStarvation(30);
    await adapter.pollOnce();

    expect(claims).toHaveLength(1);
    expect(claims[0].limit).toBe(30);
    // The over-fetch window is unchanged; what changed is WHICH rows fill it.
    expect(claims[0].rows).toBe(1);
    expect(claims[0].where.$or).toEqual([
      { scheduled_for: null },
      { scheduled_for: { $lte: expect.any(String) } },
    ]);
  });

  it('a row with no `scheduled_for` at all is due — `NULL <= now` is NULL, so it needs its own leg', async () => {
    const handled: any[] = [];
    await adapter.subscribe('nulls', async (msg) => { handled.push(msg.data); });
    await adapter.publish('nulls', { a: 1 });
    // Not a shape `publish` writes — `sys_job_queue.scheduled_for` is nullable
    // and a row can reach this table from a migration or a hand-written insert.
    (engine.tables.get('sys_job_queue') ?? [])[0].scheduled_for = null;

    expect(await adapter.pollOnce()).toBe(1);
    expect(handled).toEqual([{ a: 1 }]);
  });

  it('priority still decides the order among DUE rows — the fork this card did NOT take', async () => {
    const handled: any[] = [];
    await adapter.subscribe('ordered', async (msg) => { handled.push(msg.data); });
    await adapter.publish('ordered', { p: 100 }, { priority: 100 });
    await adapter.publish('ordered', { p: 1 }, { priority: 1 });
    await adapter.publish('ordered', { p: 50 }, { priority: 50 });

    expect(await adapter.pollOnce()).toBe(3);
    // Lower number = higher priority (`sys_job_queue.priority`'s own description).
    // Dropping `priority` from the claim sort — the card's option 2 — would have
    // made this read in insert order and left the declared field inert.
    expect(handled).toEqual([{ p: 1 }, { p: 50 }, { p: 100 }]);
  });
});

/**
 * [#17612] The guard for the whole class, not for one instance.
 *
 * The defect was a DRIFT between two files that never referenced each other:
 * `claimBatch` sorted by `priority, scheduled_for` while `sys_job_queue`
 * declared `['queue','status','scheduled_for']`, so the sort's first key was in
 * no declared index and every poll built a temp B-tree. Nothing failed — each
 * file was internally consistent. This pin reads the claim query the adapter
 * ACTUALLY emits and holds it against the declaration `platform-objects`
 * ACTUALLY ships, so the next edit to either one has to move both.
 */
describe('DbQueueAdapter — the claim query and the declared index are held together', () => {
  /**
   * The extra ORDER BY term the driver appends to every PAGED read and the
   * caller never writes: the unique tie-breaker of ADR-0053 D-A1 /
   * objectstack#4363 (`SqlDriver.orderKeysFor`), which for this object is its
   * primary key.
   *
   * ⚠️ It is deliberately NOT part of what the index must cover. `id` is an
   * unbounded `Field.text`, and `pnpm check:keyed-text-bounds` refuses a
   * text-family column a declared index keys on without a `maxLength` —
   * MySQL rejects the index DDL outright (ER_BLOB_KEY_WITHOUT_LENGTH). So the
   * plan keeps a sorter bounded to rows tying on the WHOLE indexed prefix; the
   * two-face pin in
   * `driver-turso/src/turso-local-remote-declared-index-parity.test.ts` is where
   * that residue is measured, and `sys-job-queue.object.ts` carries the reason.
   */
  const PAGING_TIE_BREAKER = 'id';

  /** Does `index` begin with `want`, in that order? */
  const startsWith = (index: string[], want: string[]) => want.every((f, i) => index[i] === f);

  it('one declared index begins with the claim\'s equality keys and then its sort keys, in order', async () => {
    const engine = makeFakeEngine();
    const adapter = new DbQueueAdapter({
      engine,
      options: { pollIntervalMs: 60_000, autoStart: false },
    });

    let claim: { where: any; orderBy: Array<{ field: string }> } | undefined;
    const inner = engine.find.bind(engine);
    engine.find = async (table: string, opts: any = {}) => {
      if (opts?.orderBy?.[0]?.field === 'priority') claim = { where: opts.where, orderBy: opts.orderBy };
      return inner(table, opts);
    };

    await adapter.subscribe('any-queue', async () => {});
    await adapter.publish('any-queue', {});
    await adapter.pollOnce();
    if (!claim) throw new Error('[#17612] the claim query never reached the engine — this pin measured nothing');

    // Equality keys seek; sort keys order.
    const equality = Object.keys(claim.where).filter((k) => !k.startsWith('$'));
    const required = [...equality, ...claim.orderBy.map((o) => o.field)];
    expect(required).toEqual(['queue', 'status', 'priority', 'scheduled_for']);

    const declared = (SysJobQueue.indexes ?? []).map((i: any) => i.fields as string[]);
    expect(declared.some((index) => startsWith(index, required))).toBe(true);

    // NEGATIVE CONTROL — the same predicate, asked for the shape this table
    // declared BEFORE #17612. It must read false, or `startsWith` is answering
    // true for everything and the assertion above is vacuous.
    expect(declared.some((index) => startsWith(index, ['queue', 'status', 'scheduled_for']))).toBe(false);

    // ⛔ And the tie-breaker stays OUT of the declaration — on purpose, and not
    // by oversight. Appending it is what `check:keyed-text-bounds` refuses.
    expect(declared.some((index) => index.includes(PAGING_TIE_BREAKER))).toBe(false);
  });
});

/**
 * [#38413] `IQueueService.subscribeBatch` on the database adapter: a
 * batch-consumed queue is claimed up to its `maxBatch`, handed over in one
 * call, settled message by message, and drained on a loop of its own — while
 * every per-message queue keeps one message per handler call and its
 * `batchSize`-per-`pollIntervalMs` pace.
 */
describe('DbQueueAdapter — batch consumption (subscribeBatch)', () => {
  const rowsOf = (engine: ReturnType<typeof makeFakeEngine>, queue: string) =>
    (engine.tables.get('sys_job_queue') ?? []).filter((r) => r.queue === queue);

  it('hands up to maxBatch claimed messages to ONE call and settles each by its own outcome', async () => {
    const engine = makeFakeEngine();
    const adapter = new DbQueueAdapter({ engine, options: { pollIntervalMs: 60_000, autoStart: false, defaultMaxAttempts: 2 } });
    for (let i = 0; i < 7; i++) await adapter.publish('kb', { i });
    const calls: number[][] = [];
    await adapter.subscribeBatch('kb', async (messages) => {
      calls.push(messages.map((m) => (m.data as { i: number }).i));
      return messages.map((m) => ((m.data as { i: number }).i === 3 ? { ok: false as const, error: new Error('poisoned') } : { ok: true as const }));
    }, { maxBatch: 5 });

    expect(await adapter.pollBatchOnce('kb')).toBe(5);
    expect(calls).toEqual([[0, 1, 2, 3, 4]]);
    const byI = (i: number) => rowsOf(engine, 'kb').find((r) => JSON.parse(r.payload_json).i === i)!;
    expect(byI(0).status).toBe('completed');
    expect(byI(4).status).toBe('completed');
    // The failed one alone: back to pending on its backoff, one attempt spent, its error kept.
    expect(byI(3).status).toBe('pending');
    expect(byI(3).attempts).toBe(1);
    expect(byI(3).last_error).toBe('poisoned');
    expect(byI(5).status).toBe('pending');
    expect(byI(5).attempts).toBe(0);

    // Its last attempt makes it a dead letter; its neighbours are untouched.
    byI(3).scheduled_for = new Date(0).toISOString();
    await adapter.pollBatchOnce('kb');
    expect(byI(3).status).toBe('dlq');
    expect(byI(3).attempts).toBe(2);
    expect(byI(5).status).toBe('completed');
    expect(byI(6).status).toBe('completed');
    expect((await adapter.listFailed('kb')).map((r) => (r.data as { i: number }).i)).toEqual([3]);
  });

  it('a batch handler that throws, or answers the wrong number of outcomes, fails every message of the batch', async () => {
    const engine = makeFakeEngine();
    const adapter = new DbQueueAdapter({ engine, options: { pollIntervalMs: 60_000, autoStart: false } });
    for (let i = 0; i < 3; i++) await adapter.publish('kb', { i });
    let mode: 'throw' | 'short' = 'throw';
    await adapter.subscribeBatch('kb', async (messages) => {
      if (mode === 'throw') throw new Error('store down');
      return messages.slice(1).map(() => ({ ok: true as const }));
    }, { maxBatch: 10 });
    await adapter.pollBatchOnce('kb');
    expect(rowsOf(engine, 'kb').map((r) => [r.status, r.attempts, r.last_error])).toEqual([
      ['pending', 1, 'store down'], ['pending', 1, 'store down'], ['pending', 1, 'store down'],
    ]);
    for (const r of rowsOf(engine, 'kb')) r.scheduled_for = new Date(0).toISOString();
    mode = 'short';
    await adapter.pollBatchOnce('kb');
    expect(rowsOf(engine, 'kb').map((r) => [r.status, r.attempts])).toEqual([['pending', 2], ['pending', 2], ['pending', 2]]);
    expect(rowsOf(engine, 'kb')[0].last_error).toBe('batch handler answered 2 outcome(s) for 3 message(s)');
  });

  it('a queue takes either per-message handlers or one batch handler; maxBatch must be a positive integer', async () => {
    const adapter = new DbQueueAdapter({ engine: makeFakeEngine(), options: { autoStart: false } });
    await adapter.subscribe('mail', async () => {});
    await expect(adapter.subscribeBatch('mail', async (m) => m.map(() => ({ ok: true as const })), { maxBatch: 10 }))
      .rejects.toThrow("queue 'mail' already has per-message handlers");
    await adapter.subscribeBatch('kb', async (m) => m.map(() => ({ ok: true as const })), { maxBatch: 10 });
    await expect(adapter.subscribe('kb', async () => {})).rejects.toThrow("queue 'kb' already has a batch handler");
    await expect(adapter.subscribeBatch('kb', async (m) => m.map(() => ({ ok: true as const })), { maxBatch: 10 }))
      .rejects.toThrow('a queue takes one');
    await expect(adapter.subscribeBatch('other', async (m) => m.map(() => ({ ok: true as const })), { maxBatch: 0 }))
      .rejects.toThrow('maxBatch must be a positive integer, got 0');
    // unsubscribe removes the batch handler: the queue takes per-message handlers again.
    await adapter.unsubscribe('kb');
    await adapter.subscribe('kb', async () => {});
  });

  it('renews every claimed row of a running batch in one compare-and-set write', async () => {
    const engine = makeFakeEngine();
    const adapter = new DbQueueAdapter({ engine, options: { pollIntervalMs: 60_000, autoStart: false, leaseMs: 30 } });
    for (let i = 0; i < 3; i++) await adapter.publish('kb', { i });
    const renewals: any[] = [];
    const inner = engine.update.bind(engine);
    engine.update = async (table: string, patch: any, opts?: any) => {
      // A renewal moves no status; the batch claim and settle do.
      if (opts?.multi && patch?.status === undefined) { renewals.push(opts.where); return 3; }
      return inner(table, patch, opts);
    };
    await adapter.subscribeBatch('kb', async (messages) => {
      await new Promise((r) => setTimeout(r, 60));
      return messages.map(() => ({ ok: true as const }));
    }, { maxBatch: 10 });
    await adapter.pollBatchOnce('kb');
    expect(renewals.length).toBeGreaterThan(0);
    const ids = rowsOf(engine, 'kb').map((r) => r.id);
    expect(renewals[0]).toMatchObject({ id: { $in: ids }, status: 'running' });
    expect(rowsOf(engine, 'kb').every((r) => r.status === 'completed')).toBe(true);
  });

  it('drains a backlog without waiting out the poll interval while each claim comes back full', async () => {
    const engine = makeFakeEngine();
    const adapter = new DbQueueAdapter({ engine, options: { pollIntervalMs: 1000 } });
    for (let i = 0; i < 250; i++) await adapter.publish('kb', { i });
    const calls: number[] = [];
    await adapter.subscribeBatch('kb', async (messages) => {
      calls.push(messages.length);
      return messages.map(() => ({ ok: true as const }));
    }, { maxBatch: 100 });
    // Three claims (100, 100, 50) in well under one poll interval.
    await vi.waitFor(() => expect(calls).toEqual([100, 100, 50]), { timeout: 800, interval: 5 });
    await adapter.stop();
    expect(rowsOf(engine, 'kb').every((r) => r.status === 'completed')).toBe(true);
  });

  it('a per-message queue keeps one message per handler call and batchSize per poll interval while a batch queue drains', async () => {
    const engine = makeFakeEngine();
    const adapter = new DbQueueAdapter({ engine, options: { pollIntervalMs: 1000 } });
    for (let i = 0; i < 200; i++) await adapter.publish('mail', { i });
    for (let i = 0; i < 1000; i++) await adapter.publish('kb', { i });
    let inFlight = 0;
    let maxInFlight = 0;
    let mailDone = 0;
    await adapter.subscribe('mail', async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setImmediate(r));
      inFlight--;
      mailDone++;
    });
    let kbDone = 0;
    await adapter.subscribeBatch('kb', async (messages) => {
      kbDone += messages.length;
      return messages.map(() => ({ ok: true as const }));
    }, { maxBatch: 100 });
    await new Promise((r) => setTimeout(r, 2_500));
    await adapter.stop();
    // Today's pace for the per-message queue: 10 at t=0, 10 at 1 s, 10 at 2 s.
    expect(mailDone).toBe(30);
    expect(maxInFlight).toBe(1);
    expect(kbDone).toBe(1000);
  }, 10_000);

  it('getQueueSize counts through the engine when it can count, past the 10,000-row read', async () => {
    const engine = makeFakeEngine();
    const adapter = new DbQueueAdapter({ engine, options: { autoStart: false } });
    const rows = Array.from({ length: 12_000 }, (_, i) => ({ id: `m${i}`, queue: 'kb', status: 'pending' }));
    engine.tables.set('sys_job_queue', [...rows, { id: 'done', queue: 'kb', status: 'completed' }, { id: 'x', queue: 'mail', status: 'pending' }]);
    // Without `count`, the read stops at 10,000 (the engine double has none).
    expect(await adapter.getQueueSize('kb')).toBe(10_000);
    const counted: any[] = [];
    (engine as any).count = async (table: string, query: any, opts: any) => {
      counted.push({ table, query, opts });
      return (engine.tables.get(table) ?? []).filter((r) => r.queue === query.where.queue && r.status === query.where.status).length;
    };
    expect(await adapter.getQueueSize('kb')).toBe(12_000);
    expect(counted[0]).toMatchObject({ table: 'sys_job_queue', query: { where: { queue: 'kb', status: 'pending' } }, opts: { context: { isSystem: true } } });
  });

  it('a sole writer keeps the lease entry of every batch row claimed while a main-loop reclaim reads', async () => {
    const engine = makeFakeEngine();
    const adapter = new DbQueueAdapter({ engine, options: { pollIntervalMs: 60_000, autoStart: false, soleWriter: true } });
    for (let i = 0; i < 3; i++) await adapter.publish('kb', { i });
    const internals = adapter as unknown as { reclaimExpired(): Promise<number>; unsettledLeases: Map<string, number> };
    const inner = engine.update.bind(engine);
    let claims = 0;
    engine.update = async (table: string, patch: any, opts?: any) => {
      // The batch's one claim write: a main-loop reclaim runs its read meanwhile.
      if (patch?.status === 'running') { claims++; await internals.reclaimExpired(); }
      return inner(table, patch, opts);
    };
    const heldDuringBatch: boolean[] = [];
    await adapter.subscribeBatch('kb', async (messages) => {
      for (const m of messages) heldDuringBatch.push(internals.unsettledLeases.has(m.id));
      return messages.map(() => ({ ok: true as const }));
    }, { maxBatch: 10 });

    expect(await adapter.pollBatchOnce('kb')).toBe(3);
    expect(claims).toBe(1);
    expect(heldDuringBatch).toEqual([true, true, true]);
    expect(internals.unsettledLeases.size).toBe(0);
  });

  it('one settling write that throws does not stop the rest of the batch from settling', async () => {
    const engine = makeFakeEngine();
    const adapter = new DbQueueAdapter({ engine, options: { pollIntervalMs: 60_000, autoStart: false } });
    for (let i = 0; i < 3; i++) await adapter.publish('kb', { i });
    const second = rowsOf(engine, 'kb')[1]!.id;
    const inner = engine.update.bind(engine);
    engine.update = async (table: string, patch: any, opts?: any) => {
      // The completed set's one write is refused, and so is the second row's
      // own write when the batch falls back to settling each row.
      if (patch?.status === 'completed' && (opts?.multi || patch.id === second)) throw new Error('write refused');
      return inner(table, patch, opts);
    };
    await adapter.subscribeBatch('kb', async (messages) => messages.map(() => ({ ok: true as const })), { maxBatch: 10 });

    await adapter.pollBatchOnce('kb');
    expect(rowsOf(engine, 'kb').map((r) => r.status)).toEqual(['completed', 'running', 'completed']);
  });
});

/**
 * The batch path's claim and settle writes (the database queue's batch loop).
 *
 * A batch used to cost two single-row writes per message: one claim write per
 * row, matched by id alone, and one settling write per row. On a remote store
 * that is two sequential round trips per message, and a claim matched by id
 * alone lets two adapters over one store both claim a row they both read as
 * pending. The batch path now claims its rows with ONE compare-and-set write
 * over the id set, matched on the unclaimed state too, and settles its
 * completed rows with one write per attempt count, matched as the lease
 * renewal is. A failed row still settles alone: its own backoff, its own
 * error, its own dead letter.
 */
describe('DbQueueAdapter — the batch path claims and settles with set writes', () => {
  const QUEUE = 'sys_job_queue';
  const rowsOf = (engine: ReturnType<typeof makeFakeEngine>, queue: string) =>
    (engine.tables.get(QUEUE) ?? []).filter((r) => r.queue === queue);

  /** Tallies the queue's writes by what they do: claim, settle, or renew (a write that moves no status). */
  function countWrites(engine: ReturnType<typeof makeFakeEngine>) {
    const writes = { claim: 0, settle: 0, renew: 0 };
    const inner = engine.update.bind(engine);
    engine.update = async (table: string, patch: any, opts?: any) => {
      if (table === QUEUE) {
        if (patch?.status === 'running') writes.claim++;
        else if (patch?.status === undefined) writes.renew++;
        else writes.settle++;
      }
      return inner(table, patch, opts);
    };
    return writes;
  }

  /**
   * Holds every claim read (the due `pending` candidate read) until `parties`
   * adapters have made theirs, so they all read the same rows before any of
   * them writes — the interleaving two nodes draining one store at once can
   * meet. Each read answers copies, as a driver answers rows, not the stored
   * objects a later write mutates.
   */
  function raceClaimReads(engine: ReturnType<typeof makeFakeEngine>, parties: number) {
    const inner = engine.find.bind(engine);
    const waiting: Array<() => void> = [];
    let armed = true;
    engine.find = async (table: string, opts: any = {}) => {
      const rows = (await inner(table, opts)).map((r: any) => ({ ...r }));
      if (armed && table === QUEUE && opts?.where?.status === 'pending' && opts?.where?.$or) {
        await new Promise<void>((resolve) => {
          waiting.push(resolve);
          if (waiting.length === parties) {
            armed = false;
            for (const go of waiting) go();
          }
        });
      }
      return rows;
    };
  }

  it('drains N batch messages with O(N / maxBatch) claim and settle writes, not 2N', async () => {
    const engine = makeFakeEngine();
    const adapter = new DbQueueAdapter({ engine, options: { pollIntervalMs: 60_000, autoStart: false, leaseMs: 600_000 } });
    for (let i = 0; i < 250; i++) await adapter.publish('kb', { i });
    const writes = countWrites(engine);
    await adapter.subscribeBatch('kb', async (messages) => messages.map(() => ({ ok: true as const })), { maxBatch: 100 });

    expect(await adapter.pollBatchOnce('kb')).toBe(100);
    expect(await adapter.pollBatchOnce('kb')).toBe(100);
    expect(await adapter.pollBatchOnce('kb')).toBe(50);
    expect(await adapter.pollBatchOnce('kb')).toBe(0);

    expect(rowsOf(engine, 'kb').every((r) => r.status === 'completed' && r.attempts === 1 && r.locked_by === null)).toBe(true);
    // One claim write and one settle write per batch of 100: 3 + 3, where the
    // per-row writes were 250 + 250.
    expect(writes).toEqual({ claim: 3, settle: 3, renew: 0 });
  });

  it('a failed row still settles alone, and completed rows settle with the attempt count each one reached', async () => {
    const engine = makeFakeEngine();
    const adapter = new DbQueueAdapter({ engine, options: { pollIntervalMs: 60_000, autoStart: false, leaseMs: 600_000, defaultMaxAttempts: 3 } });
    for (let i = 0; i < 6; i++) await adapter.publish('kb', { i });
    const byI = (i: number) => rowsOf(engine, 'kb').find((r) => JSON.parse(r.payload_json).i === i)!;
    // Message 5 already failed once: it completes on its second attempt.
    byI(5).attempts = 1;
    const writes = countWrites(engine);
    await adapter.subscribeBatch('kb', async (messages) =>
      messages.map((m) => ((m.data as { i: number }).i === 2 ? { ok: false as const, error: new Error('poisoned') } : { ok: true as const })),
    { maxBatch: 10 });

    expect(await adapter.pollBatchOnce('kb')).toBe(6);
    expect([0, 1, 3, 4].map((i) => [byI(i).status, byI(i).attempts])).toEqual([
      ['completed', 1], ['completed', 1], ['completed', 1], ['completed', 1],
    ]);
    expect([byI(5).status, byI(5).attempts]).toEqual(['completed', 2]);
    expect([byI(2).status, byI(2).attempts, byI(2).last_error, byI(2).locked_by]).toEqual(['pending', 1, 'poisoned', null]);
    // One claim; completed rows by attempt count (1 and 2); the failed row alone.
    expect(writes).toEqual({ claim: 1, settle: 3, renew: 0 });
  });

  it('two adapters over one store that read the same pending rows hand each batch message to one handler call', async () => {
    const engine = makeFakeEngine();
    const a = new DbQueueAdapter({ engine, options: { pollIntervalMs: 60_000, autoStart: false, leaseMs: 600_000, workerId: 'node-a' } });
    const b = new DbQueueAdapter({ engine, options: { pollIntervalMs: 60_000, autoStart: false, leaseMs: 600_000, workerId: 'node-b' } });
    for (let i = 0; i < 20; i++) await a.publish('kb', { i });
    const handled = new Map<string, number>();
    const handler = async (messages: Array<{ id: string }>) => {
      for (const m of messages) handled.set(m.id, (handled.get(m.id) ?? 0) + 1);
      return messages.map(() => ({ ok: true as const }));
    };
    await a.subscribeBatch('kb', handler, { maxBatch: 50 });
    await b.subscribeBatch('kb', handler, { maxBatch: 50 });
    raceClaimReads(engine, 2);

    const [claimedA, claimedB] = await Promise.all([a.pollBatchOnce('kb'), b.pollBatchOnce('kb')]);
    expect(claimedA + claimedB).toBe(20);
    expect(handled.size).toBe(20);
    expect([...handled.values()].every((n) => n === 1)).toBe(true);
    expect(rowsOf(engine, 'kb').every((r) => r.status === 'completed')).toBe(true);
  });

  it('the main loop claims a tick\'s rows with one compare-and-set write, so two adapters over one store hand each per-message message to one handler call', async () => {
    // [#38578] The same race over the per-message path. Its claim used to be
    // one write per row matched by id alone, and both adapters claimed and ran
    // every row they both read (each message handled twice). It now takes the
    // tick's rows with the batch path's claim: one write over the id set,
    // matched on `pending` and due, so the loser of each row matches nothing.
    const engine = makeFakeEngine();
    const a = new DbQueueAdapter({ engine, options: { pollIntervalMs: 60_000, autoStart: false, leaseMs: 600_000, workerId: 'node-a' } });
    const b = new DbQueueAdapter({ engine, options: { pollIntervalMs: 60_000, autoStart: false, leaseMs: 600_000, workerId: 'node-b' } });
    for (let i = 0; i < 5; i++) await a.publish('mail', { i });
    const handled = new Map<string, number>();
    const handlerCalls: number[] = [];
    const handler = async (m: { id: string; data: unknown }) => {
      handlerCalls.push((m.data as { i: number }).i);
      handled.set(m.id, (handled.get(m.id) ?? 0) + 1);
    };
    await a.subscribe('mail', handler);
    await b.subscribe('mail', handler);
    const writes = countWrites(engine);
    raceClaimReads(engine, 2);

    const [movedA, movedB] = await Promise.all([a.pollOnce(), b.pollOnce()]);
    expect(movedA + movedB).toBe(5);
    expect(handled.size).toBe(5);
    expect([...handled.values()]).toEqual([1, 1, 1, 1, 1]);
    // One message per handler call, as before.
    expect(handlerCalls).toHaveLength(5);
    // One claim write per adapter tick, not one per row.
    expect(writes.claim).toBe(2);
    expect(rowsOf(engine, 'mail').every((r) => r.status === 'completed')).toBe(true);
  });

  it('the main loop keeps its pacing: at most batchSize messages per tick, in claim order', async () => {
    const engine = makeFakeEngine();
    const adapter = new DbQueueAdapter({ engine, options: { pollIntervalMs: 60_000, autoStart: false, leaseMs: 600_000, batchSize: 2 } });
    for (let i = 0; i < 5; i++) await adapter.publish('mail', { i });
    const seen: number[] = [];
    await adapter.subscribe('mail', async (m: { data: unknown }) => { seen.push((m.data as { i: number }).i); });
    const writes = countWrites(engine);

    expect(await adapter.pollOnce()).toBe(2);
    expect(await adapter.pollOnce()).toBe(2);
    expect(await adapter.pollOnce()).toBe(1);
    expect(await adapter.pollOnce()).toBe(0);
    expect(seen).toEqual([0, 1, 2, 3, 4]);
    expect(writes.claim).toBe(3);
  });
});
