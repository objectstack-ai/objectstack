// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { checkpointBodyFromRow } from './index.js';
import { bindingCrypto, memoryEngine, recordingLogger, type MemoryStore } from './seal-store.testkit.js';
import { AuditSealer } from './sealer.js';
import { LocalCheckpointSigner } from './signer.js';
import { rowsStillToSeal } from './window-walk.js';

/**
 * A pass with nothing to seal reads no row of a sealed window (#46043), and
 * what is sealed, when and in which order does not change: every history here
 * is held against the same one sealed by a sealer that always walks.
 */

const H = 60 * 60 * 1000;
const DAY0 = Date.UTC(2026, 10, 10);
const at = (h: number, m: number) => new Date(DAY0 + h * H + m * 60_000).toISOString();
const LEDGER = {
  name: 'ledger_probe',
  fields: { id: { type: 'text' }, created_at: { type: 'datetime' }, action: { type: 'text' }, tenant_id: { type: 'lookup' }, payload: { type: 'textarea' } },
  lifecycle: { class: 'audit', retention: { maxAge: '90d' }, archive: { after: '90d', to: 'archive' }, seal: { valueFields: ['payload'] } },
};

type Row = Record<string, unknown>;
type Query = { where?: Row; limit?: number; fields?: string[]; orderBy?: unknown[] };
const row = (id: string, created: string, tenant: string | null = 'org_a'): Row => ({ id, created_at: created, action: 'update', tenant_id: tenant, payload: `{"v":"${id}"}` });

/**
 * `where` with `$nin` in the words the store double knows: a `NOT IN` that no
 * NULL matches, as in SQL. `foldCase` compares text without case, as a MySQL
 * table made before the platform named a collation does.
 */
function readable(where: Row, foldCase: boolean): Row {
  const spellings = (list: unknown[]) => (foldCase ? list.flatMap((v) => (typeof v === 'string' ? [v, v.toLowerCase(), v.toUpperCase()] : [v])) : list);
  return Object.fromEntries(Object.entries(where).map(([field, cond]) => {
    if (field === '$and' || field === '$or') return [field, (cond as Row[]).map((w) => readable(w, foldCase))];
    const { $nin, $in } = (cond ?? {}) as { $nin?: unknown[]; $in?: unknown[] };
    if ($nin !== undefined) return [field, { $in: { some: (is: (v: unknown) => boolean) => !spellings($nin).some(is) } }];
    return [field, $in !== undefined ? { $in: spellings($in) } : cond];
  }));
}

interface Shape { foldCase?: boolean; noCount?: boolean; maxLeaves?: number }

/** `always`: the sealer that always walks — its read for a row still to seal is answered with one, whatever it holds. */
function setup({ always = false, foldCase = false, noCount = false, maxLeaves }: Shape & { always?: boolean } = {}) {
  const store = memoryEngine([LEDGER] as never);
  const crypto = bindingCrypto();
  const logger = recordingLogger();
  const signer = new LocalCheckpointSigner({ engine: store.engine, crypto });
  const clock = { now: DAY0 + 12 * H + 30 * 60_000 }; // windows up to 11:00–12:00 are due
  const read = { rows: 0, finds: 0, unordered: 0 };
  /** A text a row's `created_at` reads back as, in the place its own value sorts to. */
  const spelt = new Map<unknown, string>();
  for (const one of [store.hot, store.archive] as MemoryStore[]) {
    const find = one.find.bind(one);
    one.find = async (object, query: Query) => {
      if (object !== LEDGER.name) return find(object, query as Row);
      if (always && query.limit === 1 && query.fields !== undefined) return [{ id: 'any' }];
      const rows = await find(object, { ...query, where: readable(query.where ?? {}, foldCase) });
      read.finds += 1;
      if (query.limit !== 1) read.rows += rows.length;
      else if (query.orderBy === undefined) read.unordered += 1;
      return rows.map((r) => (spelt.has(r.id) ? { ...r, created_at: spelt.get(r.id) } : r));
    };
    // A pass counts each hour of the last seven days. Every time stored here is an ISO text, and those sort as the
    // times they name, so the count compares the texts: for each hour the store double would parse three dates a row.
    const count = one.count.bind(one);
    one.count = async (object, query = {}) => {
      if (object !== LEDGER.name) return count(object, query);
      const { $gte, $lt } = (query.where as { created_at: { $gte: string; $lt: string } }).created_at;
      return one.table(object).filter(({ created_at }) => (created_at as string) >= $gte && (created_at as string) < $lt).length;
    };
    if (noCount) (one as { count?: unknown }).count = undefined;
  }
  const sealer = new AuditSealer({ engine: store.engine, crypto, signer: () => signer, logger, now: () => clock.now, ...(maxLeaves === undefined ? {} : { maxLeaves }) });
  return {
    ...store, clock, logger, sealer, read, spelt,
    ledger: store.hot.table(LEDGER.name),
    cold: store.archive.table(LEDGER.name),
    checkpoints: () => store.hot.table('sys_audit_checkpoint').map((r) => checkpointBodyFromRow(r)),
    errors: () => logger.lines.filter((l) => l.level === 'error').map((l) => l.message),
    /** One pass, and how many rows of the ledger it read but by reads for one row. */
    async pass() {
      read.rows = 0;
      read.finds = 0;
      return { written: await sealer.runPass(), rows: read.rows };
    },
    remove(id: string) {
      for (const t of [store.hot.table(LEDGER.name), store.archive.table(LEDGER.name)]) {
        const i = t.findIndex((r) => r.id === id);
        if (i >= 0) t.splice(i, 1);
      }
    },
  };
}
type Setup = ReturnType<typeof setup>;

/** The checkpoints from `from` on, as the kind, window, chain and rows of each. */
const sealed = (s: Setup, from = 0) => s.checkpoints().slice(from).map((c) => [c.kind, c.window_start, c.tenant_id, c.row_ids]);

describe('a pass with nothing to seal reads no row of a sealed window', () => {
  it('whatever the newest window holds: three reads a store, of one row at most', async () => {
    const s = setup();
    // One row more than the sealer reads at a time (`PAGE_SIZE`), so the window is more than one of its reads.
    for (let i = 0; i < 501; i++) s.ledger.push(row(`r${String(i).padStart(4, '0')}`, new Date(DAY0 + 11 * H + i * 1_000).toISOString(), ['org_a', 'org_b', null][i % 3]));
    s.cold.push(row('cold', at(11, 40), 'org_c'));
    expect((await s.pass()).written).toBe(4);
    // Now; three hours later, with no row since; and once the window is older than the late horizon.
    for (const later of [0, 3 * H, 30 * 24 * H]) {
      s.clock.now += later;
      expect(await s.pass()).toEqual({ written: 0, rows: 0 });
      expect(s.read.finds).toBe(6); // a store: any row to seal, a row's chain, that row by another spelling
    }
    expect(s.read.unordered).toBe(0); // a database reads the hour by its index only when it is asked for the first row
    expect(s.errors()).toEqual([]);
  });

  it('where the watermark stayed behind at a chain that has nothing left to seal', async () => {
    const s = setup();
    s.ledger.push(row('a8', at(8, 10)), { ...row('c8', at(8, 20), 'org_c'), payload: 42 }, row('a9', at(9, 10)), row('a10', at(10, 10)));
    expect((await s.pass()).written).toBe(3);
    s.remove('c8');
    expect(await s.pass()).toEqual({ written: 0, rows: 0 });
  });

  it("reads the window's rows once more after a late row was sealed there, then none", async () => {
    const s = setup();
    s.ledger.push(row('a', at(11, 10)), row('b', at(11, 20)));
    await s.pass();
    s.ledger.push(row('late', at(11, 30)));
    expect((await s.pass()).written).toBe(1);
    expect(sealed(s, 1)).toEqual([['late', at(11, 0), 'org_a', ['late']]]);
    expect(await s.pass()).toEqual({ written: 0, rows: 0 });
  });
});

describe('each row still to seal is found on the very next pass', () => {
  const cases: Record<string, { before: Row[]; change: (s: Setup) => void; then: unknown[] }> = {
    // One row gone, one row of a new chain: the count of the window is what its checkpoints list.
    'a new chain in the newest window, a deleted row hiding it by count': {
      before: [row('a', at(11, 10)), row('b', at(11, 20))],
      change: (s) => { s.remove('b'); s.ledger.push(row('new', at(11, 30), 'org_new')); },
      then: [['window', at(11, 0), 'org_new', ['new']]],
    },
    'the deployment chain, new beside an organization, hidden by count': {
      before: [row('a', at(11, 10)), row('b', at(11, 20))],
      change: (s) => { s.remove('b'); s.ledger.push(row('new', at(11, 30), null)); },
      then: [['window', at(11, 0), null, ['new']]],
    },
    'an organization, new beside the deployment chain, hidden by count': {
      before: [row('a', at(11, 10), null), row('b', at(11, 20), null)],
      change: (s) => { s.remove('b'); s.ledger.push(row('new', at(11, 30), 'org_new')); },
      then: [['window', at(11, 0), 'org_new', ['new']]],
    },
    'a new chain whose only row is in the archive, hidden by count': {
      before: [row('a', at(11, 10)), row('b', at(11, 20))],
      change: (s) => { s.remove('b'); s.cold.push(row('new', at(11, 30), 'org_new')); },
      then: [['window', at(11, 0), 'org_new', ['new']]],
    },
    'the next window, once it is due': {
      before: [row('a', at(11, 10))],
      change: (s) => { s.clock.now += H; s.ledger.push(row('next', at(12, 30))); },
      then: [['window', at(12, 0), 'org_a', ['next']]],
    },
    // org_c's refused row held the watermark at 08:00, so org_b's cursor is 09:00 while org_a's is 11:00.
    'a chain whose own cursor is behind the newest window, hidden by count': {
      before: [row('a8', at(8, 10)), row('b8', at(8, 15), 'org_b'), { ...row('c8', at(8, 20), 'org_c'), payload: 42 }, row('a9', at(9, 10)), row('x9', at(9, 15)), row('a10', at(10, 10))],
      change: (s) => { s.remove('c8'); s.remove('x9'); s.ledger.push(row('b9', at(9, 20), 'org_b')); },
      then: [['window', at(9, 0), 'org_b', ['b9']]],
    },
    'the deployment chain, its own cursor behind the newest window, hidden by count': {
      before: [row('a8', at(8, 10)), row('d8', at(8, 15), null), { ...row('c8', at(8, 20), 'org_c'), payload: 42 }, row('a9', at(9, 10)), row('x9', at(9, 15)), row('a10', at(10, 10))],
      change: (s) => { s.remove('c8'); s.remove('x9'); s.ledger.push(row('d9', at(9, 20), null)); },
      then: [['window', at(9, 0), null, ['d9']]],
    },
  };
  it.each(Object.entries(cases))('%s', async (_name, { before, change, then }) => {
    const s = setup();
    s.ledger.push(...before);
    await s.pass();
    const held = s.checkpoints().length;
    expect((await s.pass()).written).toBe(0);
    change(s);
    await s.pass();
    expect(sealed(s, held)).toEqual(then);
  });

  it('a new chain a database that compares text without case takes for a sealed one, hidden by count: there every pass walks', async () => {
    const s = setup({ foldCase: true });
    s.ledger.push(row('a', at(11, 10), 'site-a'), row('b', at(11, 20), 'site-a'));
    await s.pass();
    s.remove('b');
    s.ledger.push(row('new', at(11, 30), 'SITE-A'));
    expect((await s.pass()).written).toBe(1);
    expect(sealed(s, 1)).toEqual([['window', at(11, 0), 'SITE-A', ['new']]]);
  });

  it('a chain a stopped pass never reached (S4), and a window whose newest part is not final (S7)', async () => {
    for (const stop of [2, 3]) { // the second chain's first part, then its second
      const s = setup({ maxLeaves: 2 });
      s.ledger.push(row('a', at(11, 10)), ...['b1', 'b2', 'b3'].map((id, i) => row(id, at(11, 20 + i), 'org_b')));
      const insert = s.engine.insert.bind(s.engine);
      let n = 0;
      s.engine.insert = async (object, r, o) => {
        if (object === 'sys_audit_checkpoint' && ++n === stop) throw new Error('connection reset');
        return insert(object, r, o);
      };
      expect((await s.pass()).written).toBe(stop - 1);
      expect((await s.pass()).written).toBe(4 - stop);
      expect(s.checkpoints().map((c) => [c.kind, c.tenant_id, c.row_ids, c.part_index, c.final_part])).toEqual([
        ['window', 'org_a', ['a'], 0, true], ['window', 'org_b', ['b1', 'b2'], 0, false], ['window', 'org_b', ['b3'], 1, true],
      ]);
      expect(await s.pass()).toEqual({ written: 0, rows: 0 });
    }
  });

  it('the only chain there is, its newest part not final (S7)', async () => {
    const s = setup({ maxLeaves: 2 });
    s.ledger.push(...['b1', 'b2', 'b3'].map((id, i) => row(id, at(11, 20 + i))));
    const insert = s.engine.insert.bind(s.engine);
    let n = 0;
    s.engine.insert = async (object, r, o) => {
      if (object === 'sys_audit_checkpoint' && ++n === 2) throw new Error('connection reset');
      return insert(object, r, o);
    };
    await s.pass();
    s.remove('b1'); // so the window counts what its one part lists
    expect((await s.pass()).written).toBe(1);
    expect(sealed(s, 1)).toEqual([['window', at(11, 0), 'org_a', ['b3']]]);
  });

  it('a chain skipped by a fault: its rows are met on every pass, and reported again after an hour', async () => {
    const s = setup();
    s.ledger.push(row('a', at(11, 10)), { ...row('b', at(11, 20), 'org_b'), payload: 42 });
    await s.pass();
    for (let i = 0; i < 3; i++) expect((await s.pass()).rows).toBeGreaterThan(0);
    expect(s.errors()).toHaveLength(1);
    s.clock.now += H;
    await s.pass();
    expect(s.errors()).toEqual([expect.stringMatching(/chain 'org:org_b' is skipped \(.*b\.payload/), expect.stringMatching(/chain 'org:org_b' is skipped/)]);
  });

  it("a sealed row whose time was rewritten outside the platform to no time: the pass that seals the next hour still meets it, and skips its chain", async () => {
    const s = setup();
    s.ledger.push(row('a', at(11, 10)), row('b', at(11, 20), 'org_b'));
    await s.pass();
    s.spelt.set('b', '2026-11-10T11:20 or so'); // the count does not move
    s.ledger.push(row('a2', at(12, 10)), row('b2', at(12, 20), 'org_b'));
    s.clock.now += H;
    expect((await s.pass()).written).toBe(1);
    expect(sealed(s, 2)).toEqual([['window', at(12, 0), 'org_a', ['a2']]]);
    expect(s.errors()).toEqual([expect.stringMatching(/chain 'org:org_b' is skipped \(b\.created_at/)]);
  });
});

describe('what is sealed does not depend on the read: random histories, beside a sealer that always walks', () => {
  /** Each seed is a test of its own, with its own time limit: together they take seconds on a busy machine. */
  const HISTORIES = Array.from({ length: 20 }, (_, i) => i + 1);
  /**
   * The histories where some passes read no row while the sealer that always
   * walks reads some, so that the comparison is about those passes. Counted from
   * the runs: a change to `history` counts them again.
   */
  const SOME_PASSES_DO_NOT_WALK = [1, 5, 6, 8, 13, 15, 16, 17, 20];
  /** A seeded generator (mulberry32), so a failing history is named by its seed. */
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const chains = ['org_a', 'org_b', 'ORG_B', null, 'org_c'];

  /** One history: rows added, removed, moved to the archive, refused and mended, passes stopped, hours gone by. */
  async function history(seed: number, shape: Shape & { always: boolean }) {
    const s = setup(shape);
    const next = random(seed);
    const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)];
    let stopIn = 0;
    const insert = s.engine.insert.bind(s.engine);
    s.engine.insert = async (object, r, o) => {
      if (object === 'sys_audit_checkpoint' && stopIn > 0 && --stopIn === 0) throw new Error('connection reset');
      return insert(object, r, o);
    };
    let id = 0;
    const seen: unknown[] = [];
    let idle = 0;
    for (let step = 0; step < 14; step++) {
      for (let n = Math.floor(next() * 5); n > 0; n--) {
        const what = next();
        const hour = Math.floor((s.clock.now - DAY0) / H) - Math.floor(next() * next() * 5);
        const any = pick([...s.ledger, ...s.cold, undefined]);
        if (what < 0.6) {
          const made = row(`r${id++}`, at(hour, Math.floor(next() * 60)), pick(chains));
          if (next() < 0.06) made.payload = 42;
          (next() < 0.1 ? s.cold : s.ledger).push(made);
          // A text the store orders in one hour and that names another.
          if (next() < 0.04) s.spelt.set(made.id, at(hour + pick([-2, -1, 1, 2]), 5));
        } else if (what < 0.8 && any) s.remove(String(any.id));
        else if (what < 0.86 && any) any.payload = '"mended"';
        else if (what < 0.9 && any) any.tenant_id = pick(chains);
        else if (what < 0.95 && s.ledger.length > 0) s.cold.push(...s.ledger.splice(0, 1));
        else stopIn = 1 + Math.floor(next() * 3);
      }
      if (next() < 0.4) s.clock.now += H;
      const { written, rows } = await s.pass();
      if (written === 0 && rows === 0 && s.ledger.length > 0) idle += 1;
      // Everything a checkpoint holds but its seed and what hangs on it: the root, the links and the signature.
      seen.push(s.checkpoints().map((c) => [c.sequence, c.kind, c.window_start, c.tenant_id, c.row_ids, c.part_index, c.final_part, c.sealed_through, c.sealed_at]), s.errors());
    }
    return { seen, idle };
  }

  describe.each<[string, Shape]>([
    ['one part a window', {}],
    ['windows cut into parts of two rows', { maxLeaves: 2 }],
    ['a store without count', { noCount: true }], // its late-row check reads the sealed windows, so both sealers read rows on the same passes
  ])('%s', (_name, shape) => {
    it.each(HISTORIES)('history %i', async (seed) => {
      const mine = await history(seed, { ...shape, always: false });
      const walked = await history(seed, { ...shape, always: true });
      expect(mine.seen).toEqual(walked.seen);
      if (!shape.noCount && SOME_PASSES_DO_NOT_WALK.includes(seed)) expect(mine.idle, 'passes that did not walk').toBeGreaterThan(walked.idle);
    });
  });
});

describe('the filter for the rows still to seal', () => {
  it('names at most as many chains as one request takes on every database; past it the sealer walks', async () => {
    const cursors = (n: number) => new Map(Array.from({ length: n }, (_, i) => [`org_${i}`, DAY0 + H] as const));
    expect(rowsStillToSeal('tenant_id', DAY0, DAY0 + H, DAY0 + 2 * H, cursors(2_000))).not.toBeNull();
    expect(rowsStillToSeal('tenant_id', DAY0, DAY0 + H, DAY0 + 2 * H, cursors(2_001))).toBeNull();
    // A chain behind the newest window is named twice.
    expect(rowsStillToSeal('tenant_id', DAY0, DAY0 + 2 * H, DAY0 + 3 * H, cursors(1_001))).toBeNull();
  });
});
