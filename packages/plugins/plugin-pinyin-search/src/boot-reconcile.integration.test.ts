// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 20 — spawns the real producer once per single-cause fixture: real-kernel boots over a SQLite file holding a 2,500-row history, each remaining full walk its case's subject (the shared first walk, a write raced against a held walk, readiness against a held page, a shutdown mid-walk, the ledger-less boots, the forced rebuild); slowest CI reading 15.2 s (scheduled full-battery run 41271604267, Test Core shard log) x 1.25, rounded up; read before the three cases sharing the first walk took a copy of it

/**
 * #25634 — the boot reconcile reads what changed, not the whole table, and
 * readiness does not wait for it.
 *
 * Measured on `main` before this change: `kernel:bootstrapped` awaited
 * `backfillSearchCompanion`, which keyset-walked every row of every
 * companion-bearing object on every boot, and the kernel awaits every
 * `kernel:bootstrapped` handler before `kernel:listening` (the HTTP listen).
 * 6.7 M `sys_inbox_message` rows held a production boot for about 4 min 50 s,
 * and the next, unchanged boot paid the same again.
 *
 * Drives the REAL kernel, the REAL ObjectQL engine and the REAL plugin over a
 * SQLite FILE (so two boots share one database), with the REAL
 * `sys_migration` ledger object. Pages and rows are counted at the engine's
 * `find` for the probe object — the cost a boot actually pays.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel } from '@objectstack/core';
import type { Plugin, PluginContext } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import type { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMigration } from '@objectstack/platform-objects/system';
import { PinyinSearchPlugin } from './pinyin-search-plugin.js';
import { rebuildSearchCompanion } from './companion-projection.js';
import {
  PLACE_SAVE_INTERVAL_MS,
  RECONCILE_WATERMARK_MARGIN_MS,
  SEARCH_COMPANION_RECONCILE_MIGRATION_ID,
  reconcileSearchCompanion,
} from './boot-reconcile.js';

const PROBE = 'pinyin_probe';
const SYSTEM = { isSystem: true } as const;
/** A history older than any watermark this test can write. */
const HISTORIC = '2026-01-01T00:00:00.000Z';
const ROWS = 2_500;
const PAGE = 1_000;
/** SQLite's compound-SELECT ceiling: the most rows one `bulkCreate` can carry. */
const INSERT_BATCH = 500;

const PROBE_OBJECT = {
  name: PROBE,
  label: 'Pinyin probe',
  nameField: 'title',
  systemFields: { tenant: false },
  fields: {
    title: { name: 'title', type: 'text' },
  },
};

/** `queries`: every `find` the walk issued for the probe, an empty one included. */
interface Reads { queries: number; rows: number }

/** One `find` of the probe: what was asked and which rows it answered. */
interface Asked { where: any; orderBy: any; limit?: number; ids: string[] }

/**
 * The deployment under test: ObjectQL over one SQLite file, the probe object
 * and the ledger, and a read counter on the probe's `find`. `gate`, when
 * given, holds the probe reads from the `holdFrom`-th one (0-based, default
 * 0) until it resolves.
 */
class FixturePlugin implements Plugin {
  name = 'test.pinyin-reconcile-fixture';
  version = '1.0.0';
  type = 'standard' as const;
  dependencies = ['com.objectstack.engine.objectql'];
  driver: any;
  engine!: ObjectQL;
  readonly reads: Reads = { queries: 0, rows: 0 };
  readonly asked: Asked[] = [];
  /** Runs after each `find` of the probe, before its rows are handed over. */
  afterFind?: (asked: Asked) => void | Promise<void>;

  constructor(
    private readonly file: string,
    private readonly opts: { ledger?: boolean; gate?: Promise<void>; holdFrom?: number; dialect?: string } = {},
  ) {}

  async init(): Promise<void> {}

  async start(ctx: PluginContext): Promise<void> {
    const engine = ctx.getService<ObjectQL>('objectql');
    this.engine = engine;
    this.driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: this.file }, useNullAsDefault: true });
    await this.driver.connect();
    (engine as any).registerDriver(this.driver, true);
    const objects: any[] = this.opts.ledger === false ? [PROBE_OBJECT] : [PROBE_OBJECT, SysMigration];
    for (const def of objects) (engine as any).registry.registerObject(def, 'pinyin-test', 'pinyin-test');
    await (engine as any).syncSchemas();

    // [#46336] The walk asks the probe's own driver for its dialect. Answering
    // for it runs the PostgreSQL walk over this file: the statements are what
    // is pinned, and SQLite evaluates the same filters.
    if (this.opts.dialect) {
      const driverOf = (engine as any).getDriverForObject.bind(engine);
      (engine as any).getDriverForObject = (object: string) =>
        object === PROBE ? { dialectName: this.opts.dialect } : driverOf(object);
    }

    const find = engine.find.bind(engine);
    const reads = this.reads;
    const gate = this.opts.gate;
    const holdFrom = this.opts.holdFrom ?? 0;
    let issued = 0;
    (engine as any).find = async (object: string, ...rest: any[]) => {
      if (object !== PROBE) return find(object, ...rest);
      if (gate && issued++ >= holdFrom) await gate;
      const rows = await find(object, ...rest);
      reads.queries++;
      reads.rows += rows.length;
      const { where, orderBy, limit } = (rest[0] ?? {}) as any;
      const asked: Asked = { where, orderBy, limit, ids: rows.map((row: any) => row.id) };
      this.asked.push(asked);
      await this.afterFind?.(asked);
      return rows;
    };
  }

  /**
   * A write that bypasses every hook and the audit stamp: an import, a migration.
   * Batched `bulkCreate`, not one awaited `create` per row (#25749): 2,500
   * single-row autocommit inserts timed these cases out under CI load. A batch
   * is one `… UNION ALL SELECT …` statement on SQLite, which refuses more than
   * 500 terms ("too many terms in compound SELECT"), hence the slices. The
   * driver keeps the given `created_at`/`updated_at`, so the history stays older
   * than any watermark.
   */
  async directInsert(rows: Array<Record<string, unknown>>): Promise<void> {
    for (let i = 0; i < rows.length; i += INSERT_BATCH) {
      await this.driver.bulkCreate(PROBE, rows.slice(i, i + INSERT_BATCH));
    }
  }

  async row(id: string): Promise<Record<string, any> | null> {
    return this.engine.findOne(PROBE, { where: { id }, fields: ['id', 'title', '__search'], context: SYSTEM });
  }
}

const kernels: ObjectKernel[] = [];
let dir: string;
let file: string;

beforeEach(() => {
  // The registry decides at construction whether to provision `__search`.
  vi.stubEnv('OS_SEARCH_PINYIN_ENABLED', 'true');
  dir = mkdtempSync(join(tmpdir(), 'pinyin-reconcile-'));
  file = join(dir, 'db.sqlite');
});

afterEach(async () => {
  while (kernels.length) {
    try { await kernels.pop()!.shutdown(); } catch { /* already stopped */ }
  }
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

async function boot(opts: {
  ledger?: boolean;
  gate?: Promise<void>;
  holdFrom?: number;
  before?: (f: FixturePlugin) => Promise<void>;
  /** The database file; the case's own `file` unless named. */
  on?: string;
  /** The `dialectName` the probe's driver answers with; SQLite's own unless named. */
  dialect?: string;
  /** false: the plugin does not reconcile, the case calls it itself. */
  backfill?: boolean;
} = {}) {
  const kernel = new ObjectKernel({ logger: { level: 'silent' } });
  kernels.push(kernel);
  const fixture = new FixturePlugin(opts.on ?? file, opts);
  const plugin = new PinyinSearchPlugin({ enabled: true, backfill: opts.backfill });
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(fixture);
  if (opts.before) {
    await kernel.use({
      name: 'test.pinyin-reconcile-before', version: '1.0.0', type: 'standard',
      dependencies: [fixture.name],
      init: async () => {},
      start: async () => opts.before!(fixture),
    } as Plugin);
  }
  await kernel.use(plugin);
  await kernel.bootstrap();
  return { kernel, fixture, plugin };
}

async function shutdown(kernel: ObjectKernel): Promise<void> {
  await kernel.shutdown();
  kernels.splice(kernels.indexOf(kernel), 1);
}

/** 2,500 historic rows a hook never saw: every 10th one is CJK. */
function history(): Array<Record<string, unknown>> {
  return Array.from({ length: ROWS }, (_, i) => ({
    id: `p${String(i).padStart(5, '0')}`,
    title: i % 10 === 0 ? `张伟${i}` : `Message ${i}`,
    created_at: HISTORIC,
    updated_at: HISTORIC,
  }));
}

// [#25749] Each case pays for real-kernel boots over a SQLite file (two in
// most) and a full 2,500-row walk. Since #23181 the first walk three cases
// share runs once, in the describe's hook; those cases boot over a copy of
// what it left, and the forced-rebuild case still walks every row in its
// explicit rebuild. Idle, the slowest case took about 1 s. On a 4-core box
// with 20 busy loops the boots and walks alone took 6.8 s and 10.1 s (seed
// excluded), past vitest's 5 s default, so the suite carries its own budget.
describe('#25634 the boot reconcile reads what changed since its last completed walk', { timeout: 30_000 }, () => {
  // [#23181] The first boot over the 2,500-row history, walked to completion
  // with the ledger on, is the same setup in three cases. It runs ONCE, here,
  // and its readings are taken while it is up; each of those cases then boots
  // over its own copy of the database that walk left (`fromWalked`).
  let walkedDir: string;
  let walked: string;
  let firstReads: Reads;
  let firstCjkSearch: unknown;
  let firstLatinSearch: unknown;
  let firstReceipt: any;

  beforeAll(async () => {
    vi.stubEnv('OS_SEARCH_PINYIN_ENABLED', 'true');
    walkedDir = mkdtempSync(join(tmpdir(), 'pinyin-reconcile-walked-'));
    walked = join(walkedDir, 'db.sqlite');
    const first = await boot({ on: walked, before: (f) => f.directInsert(history()) });
    try {
      await first.plugin.whenReconciled();
      firstReads = { ...first.fixture.reads };
      firstCjkSearch = (await first.fixture.row('p00010'))?.__search;
      firstLatinSearch = (await first.fixture.row('p00011'))?.__search ?? null;
      firstReceipt = await first.fixture.engine.findOne('sys_migration', {
        where: { id: SEARCH_COMPANION_RECONCILE_MIGRATION_ID }, context: SYSTEM,
      });
    } finally {
      await shutdown(first.kernel);
      vi.unstubAllEnvs();
    }
  }, 30_000);

  afterAll(() => {
    rmSync(walkedDir, { recursive: true, force: true });
  });

  /** This case's database becomes a copy of the one the first walk left. */
  function fromWalked(): void {
    for (const name of readdirSync(walkedDir)) copyFileSync(join(walkedDir, name), join(dir, name));
  }

  it('a first boot walks every row; an unchanged second boot reads none — and a receipt sits in sys_migration', async () => {
    expect(firstReads.rows).toBe(ROWS);
    expect(firstReads.queries).toBe(Math.ceil(ROWS / PAGE));
    // The walk did its job: a CJK history row now carries its companion.
    expect(firstCjkSearch).toBe('zhangwei10 zw10');
    expect(firstLatinSearch).toBeNull();
    expect(firstReceipt?.blocking).toBe(0);
    expect(firstReceipt?.verified_at ?? null).toBeNull();
    expect(JSON.parse(firstReceipt.details).objects[PROBE].sources).toEqual(['title']);

    fromWalked();
    const second = await boot();
    await second.plugin.whenReconciled();
    // THE PIN: the unchanged table is not read again — one filtered query
    // that answers no row.
    expect(second.fixture.reads).toEqual({ queries: 1, rows: 0 });
    console.info(`[#25634] rows/queries read — first boot ${firstReads.rows}/${firstReads.queries}, ` +
      `unchanged second boot ${second.fixture.reads.rows}/${second.fixture.reads.queries}`);
  });

  it('a second boot still fills a row a hook-bypassing writer added since the last walk, reading only that row', async () => {
    fromWalked();
    const second = await boot({
      before: (f) => f.directInsert([{ id: 'p_new', title: '李娜', created_at: new Date().toISOString(), updated_at: new Date().toISOString() }]),
    });
    await second.plugin.whenReconciled();
    expect(second.fixture.reads.rows).toBe(1);
    expect((await second.fixture.row('p_new'))?.__search).toBe('lina ln');
  });

  it('control: a normal ObjectQL write still stamps __search through the hooks, with the reconcile off the boot path', async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    const { fixture, plugin } = await boot({ gate, before: (f) => f.directInsert(history()) });
    // The reconcile is still parked on its first page; the write does not wait for it.
    await fixture.engine.insert(PROBE, { id: 'p_live', title: '王芳' }, { context: SYSTEM });
    expect((await fixture.row('p_live'))?.__search).toBe('wangfang wf');
    open();
    await plugin.whenReconciled();
  });

  it('control: the explicit rebuild (force) still walks every row, and fills a row the watermark cannot see', async () => {
    // Booted over the walked history: the watermark that walk recorded is the
    // one the back-dated write below hides from.
    fromWalked();
    const first = await boot();
    await first.plugin.whenReconciled();
    // A hook- AND stamp-bypassing write that back-dates itself: no watermark
    // can see it. That is what the explicit rebuild is for.
    await first.fixture.directInsert([{ id: 'p_backdated', title: '赵磊', created_at: HISTORIC, updated_at: HISTORIC }]);
    const before = first.fixture.reads.rows;
    const result = await rebuildSearchCompanion(first.fixture.engine as any, undefined, { object: PROBE });
    expect(result.scanned).toBe(ROWS + 1);
    expect(first.fixture.reads.rows - before).toBe(ROWS + 1);
    expect((await first.fixture.row('p_backdated'))?.__search).toBe('zhaolei zl');
  });

  it('readiness does not wait for the reconcile: bootstrap() resolves while its first page is still held', async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    let settled = false;
    const { fixture, plugin } = await boot({ gate, before: (f) => f.directInsert(history()) });
    void plugin.whenReconciled().then(() => { settled = true; });
    // bootstrap() — every boot-phase hook, `kernel:listening` included — has
    // resolved, and the reconcile has not read a single page.
    await new Promise((r) => setTimeout(r, 20));
    expect(fixture.reads.queries).toBe(0);
    expect(settled).toBe(false);
    open();
    await plugin.whenReconciled();
    expect(fixture.reads.rows).toBe(ROWS);
  });

  it('shutdown stops the reconcile between pages, and the next boot goes on from the page it reached', async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    // Page 1 is served, page 2 is held: shutdown arrives mid-walk.
    const first = await boot({ gate, holdFrom: 1, before: (f) => f.directInsert(history()) });
    while (first.fixture.reads.queries < 1) await new Promise((r) => setTimeout(r, 5));
    const stopping = shutdown(first.kernel);
    open();
    await stopping;
    expect(first.fixture.reads.queries).toBe(2);
    expect(first.fixture.reads.rows).toBe(2 * PAGE);

    const second = await boot();
    await second.plugin.whenReconciled();
    // The rest of the full walk, then one query for what was written since it
    // first started: nothing.
    expect(second.fixture.asked.map((q) => q.ids.length)).toEqual([ROWS - 2 * PAGE, 0]);
    expect((await second.fixture.row('p02490'))?.__search).toBe('zhangwei2490 zw2490');

    await shutdown(second.kernel);
    const third = await boot();
    await third.plugin.whenReconciled();
    expect(third.fixture.reads).toEqual({ queries: 1, rows: 0 });
  });

  it('without the sys_migration ledger every boot walks every row (the old cost, never a missed row)', async () => {
    const first = await boot({ ledger: false, before: (f) => f.directInsert(history()) });
    await first.plugin.whenReconciled();
    await shutdown(first.kernel);
    const second = await boot({ ledger: false });
    await second.plugin.whenReconciled();
    expect(second.fixture.reads.rows).toBe(ROWS);
  });
});

describe('#46336 the walk since the last completed one', () => {
  const T0 = Date.parse('2026-06-01T00:00:00.000Z');
  const MINUTE = 60_000;
  const at = (minutes: number) => new Date(T0 + minutes * MINUTE).toISOString();
  /** Ten hours after the watermark. */
  const NOW = at(600);
  const now = () => new Date(NOW);
  const BATCH = 10;

  type Seed = { id: string; title?: string; created: string | null; updated: string };

  async function seed(f: FixturePlugin, rows: Seed[]): Promise<void> {
    await f.directInsert(rows.map(({ id, title, created, updated }) => ({
      id, title: title ?? `Message ${id}`, created_at: created ?? updated, updated_at: updated,
    })));
    // The driver fills an absent `created_at`, so a row without one is made here.
    for (const row of rows) {
      if (row.created === null) await f.driver.knex(PROBE).where({ id: row.id }).update({ created_at: null });
    }
  }

  /** `n` rows, one a minute from `from`, each written when it was created. */
  function minutely(n: number, from: number, prefix: string): Seed[] {
    return Array.from({ length: n }, (_, i) => {
      const t = at(from + i);
      return { id: `${prefix}${String(i).padStart(4, '0')}`, created: t, updated: t };
    });
  }

  async function putReceipt(f: FixturePlugin, details: Record<string, unknown>): Promise<void> {
    await f.engine.insert('sys_migration', {
      id: SEARCH_COMPANION_RECONCILE_MIGRATION_ID,
      last_run_at: at(0), applied_at: at(0), blocking: 0, advisory: 0,
      details: JSON.stringify({ version: 1, ...details }),
    }, { context: SYSTEM });
  }
  const complete = { objects: { [PROBE]: { sources: ['title'], since: at(0) } } };

  async function readReceipt(f: FixturePlugin): Promise<{ row: any; details: any }> {
    const row: any = await f.engine.findOne('sys_migration', {
      where: { id: SEARCH_COMPANION_RECONCILE_MIGRATION_ID }, context: SYSTEM,
    });
    return { row, details: JSON.parse(row.details) };
  }

  /** A served kernel whose plugin does not reconcile; the case runs the passes. */
  async function open(rows: Seed[], details: Record<string, unknown> = complete, dialect: string | undefined = 'postgres') {
    const { fixture } = await boot({ dialect, backfill: false, before: (f) => seed(f, rows) });
    await putReceipt(fixture, details);
    const pass = (options: Parameters<typeof reconcileSearchCompanion>[2] = {}) =>
      reconcileSearchCompanion(fixture.engine as any, undefined, { batchSize: BATCH, now, ...options });
    /** A pass stopped as the server shuts down, once `when` holds for an answered page. */
    const cutOff = async (when: (asked: Asked) => boolean) => {
      const abort = new AbortController();
      fixture.afterFind = (asked) => { if (when(asked)) abort.abort(); };
      const result = await pass({ signal: abort.signal });
      fixture.afterFind = undefined;
      return result;
    };
    return { fixture, pass, cutOff };
  }

  /** The conditions of a statement, whichever `$and` they sit in. */
  function conditions(where: any): any[] {
    return where?.$and ? where.$and.flatMap(conditions) : [where];
  }
  const createdRange = (q: Asked) => conditions(q.where).find((c) => c?.created_at !== undefined)?.created_at;
  const readIds = (f: FixturePlugin) => f.asked.flatMap((q) => q.ids);

  it('on PostgreSQL, reads closed windows of created_at, then one page of older rows written since', async () => {
    const { fixture, pass } = await open([
      ...minutely(50, -100, 'old'),
      ...minutely(300, 5, 'new'),
      { id: 'cjk', title: '李娜', created: at(100), updated: at(100) },
    ]);
    const result = await pass();
    expect(result).toMatchObject({ incremental: 1, resumed: 0, scanned: 301, updated: 1, aborted: false });
    expect((await fixture.row('cjk'))?.__search).toBe('lina ln');

    const windows = fixture.asked.slice(0, -1);
    const older = fixture.asked[fixture.asked.length - 1]!;
    // No statement asks for `updated_at` in `id` order: that is the page
    // PostgreSQL answers by reading the whole table.
    for (const q of windows) {
      expect(createdRange(q)).toHaveProperty('$gte');
      expect(conditions(q.where).some((c) => c?.updated_at !== undefined)).toBe(false);
    }
    // Every window but the last is closed at both ends.
    const last = JSON.stringify(createdRange(windows[windows.length - 1]!));
    for (const q of windows.filter((w) => JSON.stringify(createdRange(w)) !== last)) {
      expect(createdRange(q)).toHaveProperty('$lt');
    }
    expect(older.orderBy[0]).toEqual({ field: 'updated_at', order: 'asc' });
    expect(older.ids).toEqual([]);
    // One row a minute: the windows hold about a page each, never one row each.
    expect(windows.length).toBeLessThan(301 / 2);
  });

  it('on another database, walks by id as before', async () => {
    const { fixture, pass } = await open([...minutely(50, -100, 'old'), ...minutely(25, 5, 'new')], complete, 'sqlite');
    await pass();
    expect(fixture.asked.map((q) => q.ids.length)).toEqual([10, 10, 5]);
    for (const q of fixture.asked) {
      expect(q.orderBy).toEqual([{ field: 'id', order: 'asc' }]);
      expect(createdRange(q)).toBeUndefined();
    }
  });

  it('finds a row written since whose created_at is missing, old or in the future', async () => {
    const { fixture, pass } = await open([
      { id: 'missing', title: '张伟', created: null, updated: at(30) },
      { id: 'old', title: '李娜', created: at(-90_000), updated: at(30) },
      { id: 'future', title: '王芳', created: at(90_000), updated: at(30) },
      { id: 'untouched', title: '赵磊', created: at(-90_000), updated: at(-90_000) },
    ]);
    await pass();
    expect((await fixture.row('missing'))?.__search).toBe('zhangwei zw');
    expect((await fixture.row('old'))?.__search).toBe('lina ln');
    expect((await fixture.row('future'))?.__search).toBe('wangfang wf');
    // Control: a row not written since the watermark is not read.
    expect(readIds(fixture)).not.toContain('untouched');
  });

  it('narrows a window that holds more than a page, and pages through one instant that does', async () => {
    const instant = at(300);
    const burst = Array.from({ length: 35 }, (_, i) => ({ id: `b${String(i).padStart(3, '0')}`, created: instant, updated: instant }));
    const { fixture, pass } = await open([...minutely(5, 5, 'new'), ...burst]);
    const result = await pass();
    // Each row is counted once; a window looked at again is not counted.
    expect(result.scanned).toBe(40);
    const narrowest = fixture.asked.map(createdRange)
      .filter((c) => c?.$lt)
      .map((c) => Date.parse(c.$lt) - Date.parse(c.$gte))
      .reduce((a, b) => Math.min(a, b));
    expect(narrowest).toBe(1);
  });

  it('ends when more than a page of rows is dated in the future, while the clock runs', async () => {
    const future = Array.from({ length: 35 }, (_, i) => ({
      id: `f${String(i).padStart(3, '0')}`, title: '李娜', created: at(90_000 + i), updated: at(30),
    }));
    const { fixture, pass } = await open([...minutely(5, 5, 'new'), ...future]);
    let clock = Date.parse(NOW);
    const abort = new AbortController();
    fixture.afterFind = () => {
      clock += 5;
      // A walk that does not end is stopped here, and reported as cut off.
      if (fixture.asked.length > 200) abort.abort();
    };
    const result = await pass({ now: () => new Date(clock), signal: abort.signal });
    expect(result).toMatchObject({ aborted: false, scanned: 40, updated: 35 });
    expect((await readReceipt(fixture)).details.unfinished).toBeUndefined();
  });

  it.each([
    // One page of each leg: fewer rows than a batch, so no window narrows, and a
    // whole page of older rows, which would report its end as the place.
    ['created', 8, { created: at(20), updated: at(20) }],
    ['updated', 10 * BATCH, { created: at(-1000), updated: at(20) }],
  ])('a stop inside a page of the %s leg ends it after the row in hand, and the next pass fills the rest', async (leg, count, times) => {
    const rows = Array.from({ length: count }, (_, i) => ({ id: `r${i}`, title: '李娜', ...times }));
    const { fixture, pass } = await open(rows);
    const abort = new AbortController();
    const update = fixture.engine.update.bind(fixture.engine);
    let filled = 0;
    (fixture.engine as any).update = async (object: string, ...rest: any[]) => {
      const answer = await (update as any)(object, ...rest);
      if (object === PROBE && ++filled === 3) abort.abort();
      return answer;
    };
    expect(await pass({ signal: abort.signal })).toMatchObject({ aborted: true, recorded: true, updated: 3 });
    // The place, if there is one, is before the page that was cut.
    const { place } = (await readReceipt(fixture)).details.unfinished[PROBE];
    expect(place.leg).toBe('created');
    if (leg === 'created') expect(Date.parse(place.from)).toBeLessThanOrEqual(Date.parse(at(20)));

    expect(await pass()).toMatchObject({ aborted: false, updated: count - 3 });
    for (const { id } of rows) expect((await fixture.row(id))?.__search).toBe('lina ln');
  });

  it('goes on from the window a cut-off walk reached, then reads what was written since it started', async () => {
    const { fixture, pass, cutOff } = await open([...minutely(100, 5, 'new')]);
    const first = await cutOff((q) => q.ids.includes('new0050'));
    expect(first).toMatchObject({ aborted: true, recorded: true });
    const { details, row } = await readReceipt(fixture);
    expect(details.objects[PROBE].since).toBe(at(0));
    expect(details.unfinished[PROBE]).toMatchObject({ since: at(0), startedAt: NOW, place: { leg: 'created' } });
    // The pass did not finish, so the date of the last finished one stands.
    expect(new Date(row.applied_at).toISOString()).toBe(at(0));

    // Behind the place, while no server was running.
    await seed(fixture, [{ id: 'behind', title: '李娜', created: at(6), updated: at(605) }]);
    fixture.asked.length = 0;
    const second = await pass({ now: () => new Date(at(610)) });
    expect(second).toMatchObject({ resumed: 1, aborted: false });
    const read = readIds(fixture);
    expect(read).not.toContain('new0000');
    expect(read).toContain('new0099');
    expect((await fixture.row('behind'))?.__search).toBe('lina ln');
    const after = (await readReceipt(fixture)).details;
    expect(after.unfinished).toBeUndefined();
    expect(Date.parse(after.objects[PROBE].since)).toBe(Date.parse(at(610)) - RECONCILE_WATERMARK_MARGIN_MS);
  });

  it('goes on inside the older rows too, without reading the created ones again', async () => {
    const older = Array.from({ length: 250 }, (_, i) => ({
      id: `u${String(i).padStart(4, '0')}`, created: at(-1000), updated: at(10 + i),
    }));
    const { fixture, pass, cutOff } = await open([...minutely(5, 5, 'new'), ...older]);
    await cutOff((q) => q.ids.includes('u0150'));
    expect((await readReceipt(fixture)).details.unfinished[PROBE].place)
      .toEqual({ leg: 'updated', at: at(10 + 199), after: 'u0199' });
    fixture.asked.length = 0;
    await pass();
    // The rest of the older rows, then the walk since the first start: nothing.
    expect(readIds(fixture)).toEqual(older.slice(200).map((r) => r.id));
  });

  it('does not miss a row written while the walk runs, by a writer that bypasses the hooks', async () => {
    const { fixture, pass } = await open([...minutely(60, 5, 'new')]);
    let written = false;
    fixture.afterFind = async (q) => {
      if (written || !q.ids.includes('new0030')) return;
      written = true;
      await seed(fixture, [
        { id: 'late', title: '王芳', created: NOW, updated: NOW },
        { id: 'late_behind', title: '李娜', created: at(5), updated: NOW },
      ]);
    };
    await pass();
    expect((await fixture.row('late'))?.__search).toBe('wangfang wf');
    // Behind the walk: the next pass finds it, by the watermark this one left.
    // Its `created_at` is before that watermark, its `updated_at` is not.
    fixture.afterFind = undefined;
    await pass({ now: () => new Date(at(601)) });
    expect((await fixture.row('late_behind'))?.__search).toBe('lina ln');
  });

  it('a place never passes a row whose update failed', async () => {
    const { fixture, pass, cutOff } = await open([
      ...minutely(60, 5, 'new'),
      { id: 'refused', title: '李娜', created: at(20), updated: at(20) },
    ]);
    const update = fixture.engine.update.bind(fixture.engine);
    (fixture.engine as any).update = async (object: string, data: any, ...rest: any[]) => {
      if (data?.id === 'refused') throw new Error('refused');
      return (update as any)(object, data, ...rest);
    };
    await cutOff((q) => q.ids.includes('new0050'));
    const { place } = (await readReceipt(fixture)).details.unfinished[PROBE];
    expect(Date.parse(place.from)).toBeLessThanOrEqual(Date.parse(at(20)));
    (fixture.engine as any).update = update;
    await pass();
    expect((await fixture.row('refused'))?.__search).toBe('lina ln');
  });

  it.each([
    ['other display fields', { sources: ['name'], since: at(0), startedAt: at(500), place: { leg: 'created', from: at(400) } }],
    ['another watermark', { sources: ['title'], since: at(-5), startedAt: at(500), place: { leg: 'created', from: at(400) } }],
    ['the walk by id', { sources: ['title'], since: at(0), startedAt: at(500), place: { leg: 'id', after: 'new0050' } }],
    ['no readable time', { sources: ['title'], since: at(0), startedAt: at(500), place: { leg: 'created', from: 'soon' } }],
  ])('drops a kept place that belongs to %s', async (_, unfinished) => {
    const { fixture, pass } = await open(minutely(60, 5, 'new'), { ...complete, unfinished: { [PROBE]: unfinished } });
    const result = await pass();
    expect(result).toMatchObject({ resumed: 0, scanned: 60 });
    expect((await readReceipt(fixture)).details.unfinished).toBeUndefined();
  });

  it('writes the place on a timer, not on every page', async () => {
    const { fixture, pass } = await open(minutely(200, 5, 'new'));
    let clock = Date.parse(NOW);
    let writes = 0;
    const update = fixture.engine.update.bind(fixture.engine);
    (fixture.engine as any).update = async (object: string, ...rest: any[]) => {
      if (object === 'sys_migration') writes++;
      return (update as any)(object, ...rest);
    };
    await pass({ now: () => new Date(clock) });
    expect(writes).toBe(1);

    writes = 0;
    fixture.asked.length = 0;
    await fixture.engine.delete('sys_migration', { where: { id: SEARCH_COMPANION_RECONCILE_MIGRATION_ID }, context: SYSTEM } as any);
    await putReceipt(fixture, complete);
    fixture.afterFind = () => { clock += PLACE_SAVE_INTERVAL_MS / 2; };
    await pass({ now: () => new Date(clock) });
    expect(writes).toBeGreaterThan(1);
    expect(writes).toBeLessThanOrEqual(fixture.asked.length / 2 + 1);
  });

  it('two servers that start together lose no row, whichever writes the receipt last', async () => {
    const { fixture, pass } = await open(minutely(100, 5, 'new'));
    // Server B reads the receipt and is stopped half way; server A runs to its
    // end meanwhile. B writes last.
    let ranA = false;
    const abort = new AbortController();
    fixture.afterFind = async (q) => {
      if (ranA || !q.ids.includes('new0050')) return;
      ranA = true;
      await pass();
      expect((await readReceipt(fixture)).details.unfinished).toBeUndefined();
      abort.abort();
    };
    await pass({ signal: abort.signal });
    fixture.afterFind = undefined;
    const { details } = await readReceipt(fixture);
    expect(details.objects[PROBE].since).toBe(at(0));
    expect(details.unfinished[PROBE].place.leg).toBe('created');

    await seed(fixture, [{ id: 'later', title: '李娜', created: at(5), updated: at(605) }]);
    fixture.asked.length = 0;
    await pass({ now: () => new Date(at(610)) });
    // From B's place to the end: rows A had read are read twice, none is lost.
    expect(readIds(fixture)).toContain('new0099');
    expect((await fixture.row('later'))?.__search).toBe('lina ln');
  });
});

describe('#25634 a failing reconcile is logged, not swallowed', () => {
  it('logs at warn when the reconcile throws, and bootstrapped resolves first', async () => {
    const hooks: Record<string, () => Promise<void>> = {};
    const warn = vi.fn();
    const engine = {
      registerHook: () => {},
      unregisterHooksByPackage: () => 0,
      registry: { getObject: () => undefined, getAllObjects: () => { throw new Error('registry exploded'); } },
      // No `update`: the pass throws before it could write anything.
      find: async () => [],
    };
    const ctx: any = {
      logger: { warn, debug: () => {}, info: () => {}, error: () => {} },
      hook: (name: string, fn: () => Promise<void>) => { hooks[name] = fn; },
      getService: () => engine,
    };
    const plugin = new PinyinSearchPlugin({ enabled: true });
    await plugin.start(ctx);
    await hooks['kernel:bootstrapped']();
    await plugin.whenReconciled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('companion reconcile failed'),
      expect.objectContaining({ error: 'registry exploded' }),
    );
  });
});
