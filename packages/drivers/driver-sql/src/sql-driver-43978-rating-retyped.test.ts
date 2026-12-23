// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43978] A `rating` retyped `number` kept its integer column: MySQL stored
 * 3.5 as 4 and answered success, PostgreSQL refused it, and `os migrate plan`
 * said the schema was in sync. See `integer-column-widening.ts`.
 *
 * The differ half needs no database. The live half runs the calls a publish
 * makes, then the ones `os migrate plan` / `apply` make on a database already
 * in this state.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SqlDriver } from './sql-driver.js';
import { diffManagedTable, type ManagedDriftEntry, type SqlDialectName } from './schema-drift.js';
import { PUBLISHED_COLUMN_LOCK_WAIT_MS } from './sql-driver-schema-sync.js';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const MATRIX = 'a rating retyped to a decimal type (#43978)';
const OP = 'widen_integer_to_numeric';

const opsOf = (entries: readonly ManagedDriftEntry[]) => entries.map((e) => `${e.op.type}:${e.column}`).sort();

// ── The differ ──────────────────────────────────────────────────────────────

describe('diffManagedTable: a decimal-holding field over an integer column (#43978)', () => {
  const diff = (field: Record<string, unknown>, type: string, dialect: SqlDialectName) =>
    diffManagedTable({ table: 'review', fields: { stars: field } as never, columns: [{ name: 'stars', type, nullable: true }], dialect });

  it.each([
    ['postgres', 'integer', 'numeric(65,30)', 'refuses every decimal'],
    ['mysql', 'int', 'decimal(65,30)', 'rounds every decimal'],
  ] as const)('%s: one `safe` entry that says what the database does to a decimal', (dialect, actual, expected, effect) => {
    const out = diff({ type: 'number' }, actual, dialect);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      table: 'review', column: 'stars', kind: 'type_mismatch', expected, actual, category: 'safe',
      op: { type: OP, table: 'review', column: 'stars' },
    });
    expect(out[0].message).toContain('review.stars');
    expect(out[0].message).toContain(effect);
    expect(out[0].message).toContain('publishing the object applies it');
  });

  it.each(['number', 'currency', 'percent', 'slider', 'progress', 'summary'])('a `%s` field is judged', (type) => {
    expect(opsOf(diff({ type }, 'integer', 'postgres'))).toEqual([`${OP}:stars`]);
  });

  it.each([
    ['a rating over its own integer column', { type: 'rating' }, 'integer', 'postgres'],
    ['a number over its own column', { type: 'number' }, 'numeric', 'postgres'],
    ['an earlier release\'s `real` column (#16318)', { type: 'number' }, 'real', 'postgres'],
    ['a `bigint` column, which no rating is built with', { type: 'number' }, 'bigint', 'postgres'],
    ['SQLite, which keeps a decimal in an integer column', { type: 'number' }, 'integer', 'sqlite'],
    ['SQL Server', { type: 'number' }, 'int', 'mssql'],
    ['Oracle', { type: 'number' }, 'integer', 'oracle'],
  ] as const)('silent: %s', (_what, field, type, dialect) => {
    expect(diff(field, type, dialect)).toEqual([]);
  });
});

// ── The table ───────────────────────────────────────────────────────────────

const TABLE = 'os43978_review';
const PARENT = 'os43978_parent';
const CHILD = 'os43978_child';

const V1 = {
  name: TABLE,
  fields: {
    title: { type: 'text' },
    stars: { type: 'rating' },
    price: { type: 'rating' },
    share: { type: 'rating' },
    kept: { type: 'rating', defaultValue: 3, storage: { notNull: true } },
    moved: { type: 'rating', defaultValue: 3 },
  },
};
/** Every field but `title` is retyped. `moved` changes its default too, to one an integer column cannot take. */
const V2 = {
  name: TABLE,
  fields: {
    title: { type: 'text' },
    stars: { type: 'number' },
    price: { type: 'currency' },
    share: { type: 'percent' },
    kept: { type: 'number', defaultValue: 3, storage: { notNull: true } },
    moved: { type: 'number', defaultValue: 3.5 },
  },
};
const WIDENED = ['kept', 'moved', 'price', 'share', 'stars'].map((c) => `${OP}:${c}`);

function declareSuite(cell: DialectCell): void {
  const live = cell.id !== 'sqlite';

  describe(`${MATRIX}: ${cell.label}`, () => {
    let driver: SqlDriver;
    const logged: string[] = [];
    const knex = () => driver.getKnex();
    const typeOf = async (table: string, column: string) =>
      String(((await knex()(table).columnInfo()) as any)[column].type).toLowerCase();
    const drop = async () => {
      for (const table of [CHILD, PARENT, TABLE]) await knex().schema.dropTableIfExists(table);
    };
    const read = async (id: string) => (await driver.findOne(TABLE, { where: { id } } as never)) as any;

    /** The table as the old declaration built it, one row in it, the new declaration synced over it. */
    const retyped = async () => {
      await drop();
      await driver.syncSchema(TABLE, V1);
      const { id } = (await driver.create(TABLE, { title: 'old', stars: 4, price: 5, share: 1 })) as any;
      await driver.syncSchema(TABLE, V2);
      return String(id);
    };

    beforeAll(async () => {
      const sink = (...m: unknown[]) => logged.push(m.map(String).join(' '));
      driver = new SqlDriver(cell.config());
      (driver as unknown as { logger: unknown }).logger = { info: sink, warn: sink, error: sink, debug: () => {} };
      await driver.connect();
    });
    afterAll(async () => {
      await drop().catch(() => {});
      await driver?.disconnect().catch(() => {});
    });

    it('a publish widens every retyped column, and decimals are stored as written', async () => {
      const old = await retyped();
      const report = await driver.applyPublishedColumnChanges(V2);
      const widenings = (entries: ManagedDriftEntry[]) => opsOf(entries).filter((op) => op.startsWith(OP));
      expect(widenings(report.applied)).toEqual(live ? WIDENED : []);
      expect(report.skipped).toEqual([]);

      // What was stored is unchanged, and reads back as a number.
      expect(await read(old)).toMatchObject({ stars: 4, price: 5, share: 1, kept: 3, moved: 3 });

      const written = { stars: 3.5, price: 1234567.89, share: 0.33333, kept: 2.25, moved: 4.4 };
      const { id } = (await driver.create(TABLE, { title: 'new', ...written })) as any;
      expect(await read(String(id))).toMatchObject(written);
      await driver.update(TABLE, old, { stars: 4.4 });
      expect((await read(old)).stars).toBe(4.4);

      // Left out, each field takes its declared default.
      const bare = (await driver.create(TABLE, { title: 'bare' })) as any;
      expect(await read(String(bare.id))).toMatchObject({ stars: null, kept: 3, moved: 3.5 });

      // A second publish finds nothing.
      expect(await driver.applyPublishedColumnChanges(V2)).toEqual({ applied: [], skipped: [] });
    });

    it('a widened column answers the statement a report binds, `stars > \'3.5\'`', async () => {
      await retyped();
      await driver.applyPublishedColumnChanges(V2);
      await driver.create(TABLE, { title: 'low', stars: 3.4 });
      const rows = await knex()(TABLE).whereRaw('?? > ?', ['stars', '3.5']).select('title');
      expect(rows.map((r: any) => r.title)).toEqual(['old']);
    });

    if (!live) return;

    it('the column keeps its NOT NULL', async () => {
      await retyped();
      await driver.applyPublishedColumnChanges(V2);
      const info = (await knex()(TABLE).columnInfo()) as any;
      expect([info.kept.nullable, info.stars.nullable]).toEqual([false, true]);
    });

    it('a database already in this state is listed by the plan, repaired by the apply, and in sync after', async () => {
      await retyped();
      const plan = await driver.detectManagedDrift([V2]);
      expect(opsOf(plan)).toEqual(expect.arrayContaining(WIDENED));
      const { skipped } = await driver.applyMigrationEntries(plan, { allowDestructive: false });
      expect(skipped).toEqual([]);
      expect(await driver.detectManagedDrift([V2])).toEqual([]);
    });

    it('behind a lock held longer than the bound, the change is reported skipped, and the next publish applies it', async () => {
      const one = (type: string) => ({ name: PARENT, fields: { stars: { type } } });
      await drop();
      await driver.syncSchema(PARENT, one('rating'));
      await driver.create(PARENT, { stars: 4 });
      await driver.syncSchema(PARENT, one('number'));

      const holder = new SqlDriver(cell.config());
      await holder.connect();
      let release!: () => void;
      const released = new Promise<void>((resolve) => { release = resolve; });
      let markHeld!: () => void;
      const held = new Promise<void>((resolve) => { markHeld = resolve; });
      const holding = holder.getKnex().transaction(async (trx) => {
        await trx(PARENT).select('*'); // a read holds the table against an ALTER until its transaction ends
        markHeld();
        await released;
      });
      await held;
      // Lets go by itself, so that an unbounded wait fails below instead of hanging.
      const safety = setTimeout(release, PUBLISHED_COLUMN_LOCK_WAIT_MS + 10_000);
      const started = Date.now();
      let report: Awaited<ReturnType<SqlDriver['applyPublishedColumnChanges']>>;
      try {
        report = await driver.applyPublishedColumnChanges(one('number'));
      } finally {
        clearTimeout(safety);
        release();
        await holding;
        await holder.disconnect();
      }
      expect(Date.now() - started).toBeLessThan(PUBLISHED_COLUMN_LOCK_WAIT_MS + 5_000);
      expect(opsOf(report.skipped)).toEqual([`${OP}:stars`]);
      expect(await typeOf(PARENT, 'stars')).toBe(cell.id === 'pg' ? 'integer' : 'int');

      expect(opsOf((await driver.applyPublishedColumnChanges(one('number'))).applied)).toEqual([`${OP}:stars`]);
    });

    it('a widening the database refuses is reported skipped and logged, and the column stays usable', async () => {
      const V1 = { name: PARENT, fields: { stars: { type: 'rating', defaultValue: 3 } } };
      const V2 = { name: PARENT, fields: { stars: { type: 'number', defaultValue: 3.5 } } };
      await drop();
      await driver.syncSchema(PARENT, V1);
      // A hand-made foreign key on the column: MySQL refuses to change its type.
      // A view over it: PostgreSQL does.
      if (cell.id === 'pg') {
        await knex().raw('create view os43978_view as select stars from ??', [PARENT]);
      } else {
        await knex().raw('alter table ?? add unique key os43978_u (stars)', [PARENT]);
        await knex().raw('create table ?? (r int, foreign key (r) references ?? (stars))', [CHILD, PARENT]);
      }
      try {
        await driver.syncSchema(PARENT, V2);
        logged.length = 0;
        const report = await driver.applyPublishedColumnChanges(V2);
        expect(opsOf(report.skipped)).toContain(`${OP}:stars`);
        expect(logged.some((line) => line.includes('[schema-drift] failed to reconcile') && line.includes(PARENT))).toBe(true);
        expect(((await driver.create(PARENT, { stars: 4 })) as any).stars).toBe(4);
      } finally {
        if (cell.id === 'pg') await knex().raw('drop view if exists os43978_view');
        else await knex().schema.dropTableIfExists(CHILD);
      }

      // With the obstacle gone, the next publish brings the type and the new default.
      const next = await driver.applyPublishedColumnChanges(V2);
      expect(next.skipped).toEqual([]);
      expect(await driver.detectManagedDrift([V2])).toEqual([]);
      const { id } = (await driver.create(PARENT, {})) as any;
      expect(((await driver.findOne(PARENT, { where: { id } } as never)) as any).stars).toBe(3.5);
    });
  });
}

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, MATRIX, declareSuite);
}
