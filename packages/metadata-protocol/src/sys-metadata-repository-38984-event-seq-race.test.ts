// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #38984 — concurrent writes on a connection with NO transaction never collide
 * on `event_seq`, and never answer "no record was written" of a row that was.
 *
 * `nextEventSeq` reads `MAX(event_seq) + 1`. Remote Turso declares
 * `supports.transactionsUnsupported`, so `withTxn` runs the put/delete body
 * with no transaction (ADR-0119 D1): N concurrent saves read the same MAX,
 * the unique `(event_seq)` index refuses every history row but one, and each
 * refused save answered the engine's `409 DUPLICATE_RECORD` ("No record was
 * written.") while its parent `sys_metadata` row had already landed.
 *
 * The stand-in engine below is that connection: no rollback (`transaction`
 * absent, or present and running the callback with no transaction handle,
 * as `ObjectQL.transaction` does on its declared degrade), and the two unique
 * indexes of `sys_metadata_history` enforced with the engine's refusal
 * envelope, `DUPLICATE_RECORD` naming `object` and, for the one-column key,
 * `field` (`DuplicateRecordError`, `@objectstack/objectql`, which this
 * package cannot import: objectql depends on it). The race is not left to
 * timing: the global history reads are gated so every writer has read the
 * same MAX before any of them inserts.
 */

import { describe, it, expect } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { SysMetadataRepository } from './sys-metadata-repository.js';
import { sortAsAsked, type EngineOrder } from './engine-order.testkit.js';

type Row = Record<string, unknown>;

const HISTORY = 'sys_metadata_history';

/** The engine's unique-constraint refusal, as `engine.insert` throws it. */
function duplicateRecord(field: string | undefined): Error {
  return Object.assign(
    new Error(
      field
        ? `Duplicate record refused on 'Metadata History': a unique constraint on 'Event Seq' already holds this value. No record was written.`
        : `Duplicate record refused on 'Metadata History': a unique constraint on 'Metadata Type', 'Name', 'Version' already holds these values. No record was written.`,
    ),
    { code: 'DUPLICATE_RECORD', status: 409, object: HISTORY, ...(field ? { field } : {}) },
  );
}

type TransactionMode = 'absent' | 'no-rollback' | 'rollback';

function makeEngine(mode: TransactionMode) {
  const rows = new Map<string, Row>();
  const history: Row[] = [];
  let nextRowId = 0;
  /** Every history insert the repository attempted, landed or not. */
  const historyAttempts: Row[] = [];
  /** Test hooks run before a history insert is judged. */
  let beforeHistoryInsert: ((row: Row, attempt: number) => void | Promise<void>) | null = null;
  let failUndo = false;
  /** The gate: the first `n` global history reads wait until all `n` arrived. */
  let gate: { waiting: number; release: () => void; ready: Promise<void> } | null = null;

  const keyOf = (w: Row) => `${String(w.type)}|${String(w.name)}|${String(w.state ?? 'active')}`;
  const findRow = (where: Row) => {
    if (where.id !== undefined) {
      for (const [k, r] of rows) if (r.id === where.id) return { key: k, row: r };
      return null;
    }
    const k = keyOf(where);
    const r = rows.get(k);
    return r ? { key: k, row: r } : null;
  };
  const matches = (h: Row, where: Row) =>
    Object.entries(where).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`stand-in engine: unsupported operator ${k}`);
      return v === undefined || h[k] === v;
    });
  /** One hop through the event loop, so concurrent callers interleave at every engine call. */
  const hop = () => new Promise<void>((resolve) => setImmediate(resolve));

  const engine: Record<string, unknown> = {
    async find(table: string, opts: { where: Row; orderBy?: EngineOrder; limit?: number }) {
      await hop();
      let found: Row[];
      if (table === 'sys_metadata_history') {
        if (gate && Object.keys(opts.where).length === 0 && gate.waiting > 0) {
          gate.waiting -= 1;
          if (gate.waiting === 0) gate.release();
          await gate.ready;
        }
        found = history.filter((h) => matches(h, opts.where));
        sortAsAsked(found, opts.orderBy);
      } else {
        found = Array.from(rows.values()).filter((r) => {
          if (opts.where.type && r.type !== opts.where.type) return false;
          if (opts.where.state && r.state !== opts.where.state) return false;
          return true;
        });
      }
      return (typeof opts.limit === 'number' ? found.slice(0, opts.limit) : found).map((r) => ({ ...r }));
    },
    async findOne(table: string, opts: { where: Row }) {
      assertEngineFindOnePredicate(table, opts);
      await hop();
      if (table === HISTORY) {
        const h = history.find((r) => matches(r, opts.where));
        return h ? { ...h } : null;
      }
      const found = findRow(opts.where);
      return found ? { ...found.row } : null;
    },
    async insert(table: string, data: Row) {
      await hop();
      if (table === HISTORY) {
        historyAttempts.push({ ...data });
        if (beforeHistoryInsert) await beforeHistoryInsert(data, historyAttempts.length);
        if (history.some((h) => h.event_seq === data.event_seq)) throw duplicateRecord('event_seq');
        if (history.some((h) => h.type === data.type && h.name === data.name && h.version === data.version)) {
          throw duplicateRecord(undefined);
        }
        history.push({ ...data });
        return { id: data.id as string };
      }
      if (failUndo && historyAttempts.length > 0) throw new Error('connection lost');
      const row: Row = { id: `r_${++nextRowId}`, ...data };
      rows.set(keyOf(row), row);
      return { id: row.id as string };
    },
    async update(_table: string, data: Row, opts: { where: Row }) {
      assertEngineUpdateDispatch(data, opts);
      await hop();
      const found = findRow(opts.where);
      if (!found) throw new Error('not found');
      if (failUndo && historyAttempts.length > 0) throw new Error('connection lost');
      rows.set(found.key, { ...found.row, ...data });
      return { id: found.row.id as string };
    },
    async delete(_table: string, opts: { where: Row }) {
      assertEngineDeleteDispatch(opts);
      await hop();
      if (failUndo && historyAttempts.length > 0) throw new Error('connection lost');
      const found = findRow(opts.where);
      if (!found) return { deleted: 0 };
      rows.delete(found.key);
      return { deleted: 1 };
    },
  };
  if (mode === 'no-rollback') {
    // `ObjectQL.transaction`'s declared degrade: the callback, with no transaction handle.
    engine.transaction = async <T>(cb: (ctx: unknown, info: { owned: boolean }) => Promise<T>) => cb(undefined, { owned: false });
  } else if (mode === 'rollback') {
    // A driver that rolls back: the callback gets the handle, and a throw commits nothing.
    engine.transaction = async <T>(cb: (ctx: unknown, info: { owned: boolean }) => Promise<T>) => {
      const rowsBefore = new Map(Array.from(rows, ([k, r]) => [k, { ...r }] as const));
      const historyBefore = history.map((h) => ({ ...h }));
      try {
        return await cb({ transaction: { id: 'trx_1' } }, { owned: true });
      } catch (err) {
        rows.clear();
        for (const [k, r] of rowsBefore) rows.set(k, r);
        history.length = 0;
        history.push(...historyBefore);
        throw err;
      }
    };
  }

  return {
    engine,
    rows,
    history,
    historyAttempts,
    gateSeqReads(n: number) {
      let release!: () => void;
      const ready = new Promise<void>((resolve) => { release = resolve; });
      gate = { waiting: n, release, ready };
    },
    onHistoryInsert(hook: typeof beforeHistoryInsert) { beforeHistoryInsert = hook; },
    failUndo() { failUndo = true; },
    row(name: string, state = 'draft') { return rows.get(`view|${name}|${state}`); },
  };
}

const ORG = 'org_alpha';
const ref = (name: string) => ({ org: ORG, type: 'view' as const, name });
const view = (name: string, label: string) => ({ name, label, object: 'case', columns: [{ field: 'name' }] });
const NAMES = ['grid_a', 'grid_b', 'grid_c', 'grid_d', 'grid_e', 'grid_f'];

/** Takes `event_seq` 1 for itself on every insert, as N writers ahead of this one would. */
const seqAlwaysTaken = (h: ReturnType<typeof makeEngine>) =>
  h.onHistoryInsert((row) => {
    if (!h.history.some((r) => r.event_seq === row.event_seq)) {
      h.history.push({ id: `foreign_${String(row.event_seq)}`, event_seq: row.event_seq, type: 'view', name: `foreign_${String(row.event_seq)}`, version: 1 });
    }
  });

describe.each(['absent', 'no-rollback'] as const)('#38984 — with no transaction (`transaction` %s)', (mode) => {
  it('lands every one of N concurrent draft saves with its own history row and the seq it stored', async () => {
    const h = makeEngine(mode);
    const repo = new SysMetadataRepository({ engine: h.engine as any, orgLabel: ORG });
    h.gateSeqReads(NAMES.length);

    const settled = await Promise.allSettled(
      NAMES.map((name) => repo.put(ref(name), view(name, 'A'), { parentVersion: null, state: 'draft', actor: 'usr_alice' })),
    );

    expect(settled.map((s) => s.status)).toEqual(NAMES.map(() => 'fulfilled'));
    // Every writer read the same MAX first: the race was really run.
    expect(h.historyAttempts.filter((a) => a.event_seq === 1).length).toBe(NAMES.length);
    // One history row per draft row, each on its own seq.
    expect(h.history.map((r) => r.name).sort()).toEqual([...NAMES].sort());
    expect(new Set(h.history.map((r) => r.event_seq))).toEqual(new Set([1, 2, 3, 4, 5, 6]));
    for (const name of NAMES) expect(h.row(name)).toBeDefined();
    // The seq each save answers is the one its history row stores, not the first one tried.
    settled.forEach((s, i) => {
      const stored = h.history.find((r) => r.name === NAMES[i])!.event_seq;
      const value = (s as PromiseFulfilledResult<{ seq: number; item?: { seq: number } }>).value;
      expect(value.seq).toBe(stored);
      expect(value.item?.seq).toBe(stored);
    });
  });

  it('broadcasts each active save with the seq it stored', async () => {
    const h = makeEngine(mode);
    const repo = new SysMetadataRepository({ engine: h.engine as any, orgLabel: ORG });
    const events = repo.watch({ type: 'view' })[Symbol.asyncIterator]();
    h.gateSeqReads(3);

    await Promise.all(NAMES.slice(0, 3).map((name) => repo.put(ref(name), view(name, 'A'), { parentVersion: null, actor: null })));

    const seen: Array<[string, number]> = [];
    for (let i = 0; i < 3; i++) {
      const { value } = await events.next();
      seen.push([value.ref.name, value.seq]);
    }
    await events.return?.();
    const stored = h.history.map((r) => [r.name, r.event_seq] as [string, number]);
    expect(seen.sort()).toEqual(stored.sort());
  });

  it('lands N concurrent deletes, each tombstone on its own seq', async () => {
    const h = makeEngine(mode);
    const repo = new SysMetadataRepository({ engine: h.engine as any, orgLabel: ORG });
    const hashes: string[] = [];
    for (const name of NAMES.slice(0, 4)) {
      hashes.push((await repo.put(ref(name), view(name, 'A'), { parentVersion: null, actor: null })).version);
    }
    h.gateSeqReads(4);

    const results = await Promise.all(
      NAMES.slice(0, 4).map((name, i) => repo.delete(ref(name), { parentVersion: hashes[i]!, actor: null })),
    );

    const tombstones = h.history.filter((r) => r.operation_type === 'delete');
    expect(tombstones.map((r) => r.name).sort()).toEqual(NAMES.slice(0, 4).sort());
    expect(new Set(h.history.map((r) => r.event_seq)).size).toBe(h.history.length);
    expect(results.map((r) => r.seq).sort()).toEqual(tombstones.map((r) => r.event_seq as number).sort());
    for (const name of NAMES.slice(0, 4)) expect(h.row(name, 'active')).toBeUndefined();
  });

  describe('when the history row cannot land, the answer says what is stored', () => {
    it('undoes a fresh draft once the retries are spent, and says nothing is stored', async () => {
      const h = makeEngine(mode);
      const repo = new SysMetadataRepository({ engine: h.engine as any, orgLabel: ORG });
      seqAlwaysTaken(h);

      const refusal = await repo.put(ref('grid_a'), view('grid_a', 'A'), { parentVersion: null, state: 'draft', actor: null })
        .then(() => null, (e: unknown) => e as { code?: string; status?: number; message: string });

      expect(refusal).toMatchObject({ code: 'CONCURRENT_UPDATE', status: 409 });
      expect(refusal!.message).toMatch(/^The save of view\/grid_a was undone: /);
      expect(h.historyAttempts.length).toBe(8);
      expect(h.row('grid_a')).toBeUndefined();
      expect(h.history.some((r) => r.name === 'grid_a')).toBe(false);
    });

    it('puts an updated row back as it was', async () => {
      const h = makeEngine(mode);
      const repo = new SysMetadataRepository({ engine: h.engine as any, orgLabel: ORG });
      const first = await repo.put(ref('grid_a'), view('grid_a', 'A'), { parentVersion: null, state: 'draft', actor: null });
      const before = { ...h.row('grid_a') };
      seqAlwaysTaken(h);

      await expect(
        repo.put(ref('grid_a'), view('grid_a', 'B'), { parentVersion: first.version, state: 'draft', actor: null }),
      ).rejects.toMatchObject({ code: 'CONCURRENT_UPDATE', status: 409 });

      expect(h.row('grid_a')).toEqual(before);
      expect((await repo.get(ref('grid_a'), { state: 'draft' }))?.body).toMatchObject({ label: 'A' });
    });

    it('puts a deleted row back when its tombstone cannot land', async () => {
      const h = makeEngine(mode);
      const repo = new SysMetadataRepository({ engine: h.engine as any, orgLabel: ORG });
      const first = await repo.put(ref('grid_a'), view('grid_a', 'A'), { parentVersion: null, actor: null });
      const before = { ...h.row('grid_a', 'active') };
      seqAlwaysTaken(h);

      const refusal = await repo.delete(ref('grid_a'), { parentVersion: first.version, actor: null })
        .then(() => null, (e: unknown) => e as { code?: string; status?: number; message: string });

      expect(refusal).toMatchObject({ code: 'CONCURRENT_UPDATE', status: 409 });
      expect(refusal!.message).toMatch(/^The delete of view\/grid_a was undone: /);
      expect(h.row('grid_a', 'active')).toEqual(before);
    });

    it('does not undo a row another writer replaced, and says this write is not stored', async () => {
      const h = makeEngine(mode);
      const repo = new SysMetadataRepository({ engine: h.engine as any, orgLabel: ORG });
      const first = await repo.put(ref('grid_a'), view('grid_a', 'A'), { parentVersion: null, state: 'draft', actor: null });
      seqAlwaysTaken(h);
      // Another writer replaces the row between this save's write and its first history insert.
      let replaced = false;
      const original = (h.engine.insert as (t: string, d: Row) => Promise<unknown>);
      h.engine.insert = async (table: string, data: Row) => {
        if (table === HISTORY && !replaced) {
          replaced = true;
          const row = h.row('grid_a')!;
          h.rows.set('view|grid_a|draft', { ...row, checksum: 'sha256:other-writer', metadata: '{"label":"C"}' });
        }
        return original(table, data);
      };

      const refusal = await repo.put(ref('grid_a'), view('grid_a', 'B'), { parentVersion: first.version, state: 'draft', actor: null })
        .then(() => null, (e: unknown) => e as { code?: string; status?: number; message: string });

      expect(refusal).toMatchObject({ code: 'CONCURRENT_UPDATE', status: 409 });
      expect(refusal!.message).toMatch(/^The save of view\/grid_a is not stored: /);
      expect(h.row('grid_a')!.checksum).toBe('sha256:other-writer');
    });

    it('neither retries nor undoes a lineage conflict, and says the row was written', async () => {
      const h = makeEngine(mode);
      const repo = new SysMetadataRepository({ engine: h.engine as any, orgLabel: ORG });
      // A concurrent save of the SAME item recorded version 1 between this save's reads and its insert.
      h.onHistoryInsert((row) => {
        if (row.name === 'grid_a' && !h.history.some((r) => r.name === 'grid_a')) {
          h.history.push({ id: 'h_other', event_seq: 99, type: 'view', name: 'grid_a', version: row.version });
        }
      });

      const refusal = await repo.put(ref('grid_a'), view('grid_a', 'A'), { parentVersion: null, state: 'draft', actor: null })
        .then(() => null, (e: unknown) => e as { code?: string; status?: number; message: string });

      expect(refusal).toMatchObject({ code: 'CONCURRENT_UPDATE', status: 409 });
      expect(refusal!.message).toMatch(/^view\/grid_a was saved, but its history row was refused: /);
      expect(refusal!.message).not.toMatch(/No record was written/);
      expect(h.historyAttempts.length).toBe(1);
      expect(h.row('grid_a')).toBeDefined();
    });

    it('says the row was written without its history row when the undo fails too', async () => {
      const h = makeEngine(mode);
      const repo = new SysMetadataRepository({ engine: h.engine as any, orgLabel: ORG });
      seqAlwaysTaken(h);
      h.failUndo();

      const refusal = await repo.put(ref('grid_a'), view('grid_a', 'A'), { parentVersion: null, state: 'draft', actor: null })
        .then(() => null, (e: unknown) => e as { code?: string; status?: number; message: string; undoError?: unknown });

      expect(refusal).toMatchObject({ code: 'CONCURRENT_UPDATE', status: 409 });
      expect(refusal!.message).toMatch(/^view\/grid_a was saved without its history row: /);
      expect(refusal!.message).not.toMatch(/No record was written/);
      expect((refusal!.undoError as Error).message).toBe('connection lost');
      expect(h.row('grid_a')).toBeDefined();
    });
  });
});

describe('#38984 — inside a transaction the append is unchanged', () => {
  it('makes one attempt and rethrows the refusal for the transaction to roll back', async () => {
    const h = makeEngine('rollback');
    const repo = new SysMetadataRepository({ engine: h.engine as any, orgLabel: ORG });
    seqAlwaysTaken(h);

    const refusal = await repo.put(ref('grid_a'), view('grid_a', 'A'), { parentVersion: null, state: 'draft', actor: null })
      .then(() => null, (e: unknown) => e as { code?: string; field?: string });

    // The engine's own envelope, unwrapped: no retry and no undo ran inside the transaction.
    expect(refusal).toMatchObject({ code: 'DUPLICATE_RECORD', field: 'event_seq' });
    expect(h.historyAttempts.length).toBe(1);
    // The transaction rolled the draft row back with it.
    expect(h.row('grid_a')).toBeUndefined();
  });
});
