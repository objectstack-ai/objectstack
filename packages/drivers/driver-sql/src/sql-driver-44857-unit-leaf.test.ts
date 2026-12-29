// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44857, ADR-0170 D3] `driver-sql` evaluates the unit-grant leaf
 * (`UnitSharedRecordIds`): "the records of X shared with one of these business
 * units". It takes the compile the first leaf has
 * (`sql-driver-fixed-read-leaf-conformance.test.ts`), so what is pinned here is
 * this leaf's own statement and rows, on every live dialect cell:
 *
 * - **the shared case-set** (`UNIT_SHARED_RECORD_IDS_CASE_SET.cases`,
 *   `@objectstack/spec/data`): `find`, `count` and `aggregate` agree;
 * - **the predicate update's two statements**, each evaluating the write form
 *   for itself, and each reading the grants as they stand when it runs;
 * - **the statement**: one, every value bound, no tenant scope inside;
 * - **the unit list**: one, many, and one longer than the values a statement may bind;
 * - **the refusal** of a leaf anywhere but as a field's `$in` comparand;
 * - **MySQL's plan** (`fixed-read-leaf-mysql-plan.ts`): a count over many
 *   records reads the grants once, not once per record.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import knexFactory, { type Knex } from 'knex';
import { MYSQL_FIXED_READ_LEAF_PLAN_HINT } from '@objectstack/core';
import {
  READABLE_IDS_REFUSAL,
  ReadableIds,
  SharedRecordIds,
  UNIT_SHARED_RECORD_IDS_CASE_SET,
  UnitSharedRecordIds,
  isUnitSharedRecordIds,
  lowerFilterCondition,
  type FilterCondition,
  type FixedReadLeafRow,
} from '@objectstack/spec/data';
import { AGGREGATE_ORDER_CUT_DIRECTIVE, RELATION_GROUP_JOINS, type AggregateOrderCutDirective } from './sql-driver-aggregation.js';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';
import { SqlDriver } from './sql-driver.js';

const set = UNIT_SHARED_RECORD_IDS_CASE_SET;
const seamed = (where: unknown): any => lowerFilterCondition(where, { isDatetimeColumn: () => false });

const DOC = 'usrid_doc';
const NOTE = 'usrid_note';
const GRANTS = 'sys_record_share';
const WRITE_LEVELS = ['lvl_edit', 'lvl_full'];

const rowsOf = (object: string): readonly FixedReadLeafRow[] => set.tables.find((t) => t.object === object)!.rows;
/**
 * A case-set table as an object. The grant table carries the indexes the
 * product's does (`sys-record-share.object.ts`), because MySQL's plan turns on
 * them: an indexed column is a `varchar` there and any other a `text`, which no
 * plan keeps in a list it reads once, and the estimate of a grant list's
 * length reads the `source` index.
 */
const objectOf = (object: string, rows: readonly FixedReadLeafRow[]) => ({
  name: object,
  fields: Object.fromEntries(
    [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => k !== 'id').map((k) => [k, { type: 'text', maxLength: 100 }]),
  ),
  ...(object === GRANTS ? { indexes: [
    { fields: ['object_name', 'recipient_type', 'recipient_id'] },
    { fields: ['object_name', 'record_id'] },
    { fields: ['source', 'access_level'] },
  ] } : {}),
});
const sortedIds = (rows: any[]): string[] => rows.map((r) => String(r.id)).sort();

const inputs = (units: readonly string[]) =>
  ({ object: DOC, user: 'u-secret-42', recipientType: 'business_unit' as const, organization: 'org_a', units });
const read = (units: readonly string[] = ['bu_east', 'bu_west']) => UnitSharedRecordIds.read(inputs(units));
const write = () => UnitSharedRecordIds.write({ ...inputs(['bu_east', 'bu_west']), accessLevels: WRITE_LEVELS });

/** Does `where` hold a write-form leaf, at any depth? */
const holdsWriteForm = (node: unknown): boolean => {
  if (isUnitSharedRecordIds(node)) return node.accessLevels !== undefined;
  if (node === null || typeof node !== 'object') return false;
  return (Array.isArray(node) ? node : Object.values(node)).some(holdsWriteForm);
};

/** The statements `run` sends that read the grant table. */
async function statementsOf(knex: Knex, run: () => Promise<unknown>): Promise<{ sql: string; bindings: readonly unknown[] }[]> {
  const seen: { sql: string; bindings: readonly unknown[] }[] = [];
  const onQuery = (q: { sql: string; bindings?: readonly unknown[] }) => {
    if (q.sql.includes(GRANTS)) seen.push({ sql: q.sql, bindings: q.bindings ?? [] });
  };
  knex.on('query', onQuery);
  try {
    await run();
  } finally {
    knex.removeListener('query', onQuery);
  }
  return seen;
}

function declareUnitLeaf(cell: DialectCell): void {
  describe(`[#44857] driver-sql, the unit-grant leaf (${cell.label})`, () => {
    let driver: SqlDriver;
    let knex: Knex;

    const seedDocs = async () => {
      await knex(DOC).del();
      await knex(DOC).insert(rowsOf(DOC).map((r) => ({ ...r })));
    };
    const touched = async () => sortedIds(await knex(DOC).where('label', 'touched').select('id'));

    beforeAll(async () => {
      driver = new SqlDriver(cell.config());
      knex = (driver as any).knex;
      for (const t of set.tables) await driver.execute(`drop table if exists ${t.object}`).catch(() => {});
      await driver.initObjects(set.tables.map((t) => objectOf(t.object, t.rows)) as any);
      for (const t of set.tables) await knex(t.object).insert(t.rows.map((r) => ({ ...r })));
    }, 60_000);

    afterAll(async () => {
      for (const t of set.tables) await driver?.execute(`drop table if exists ${t.object}`).catch(() => {});
      await driver?.disconnect?.();
    });

    describe('the shared case-set: find, count and aggregate agree', () => {
      for (const c of set.cases) {
        it(c.name, async () => {
          expect(sortedIds(await driver.find(c.object, { where: seamed(c.where()) }, c.options)), c.note).toEqual([...c.expected]);
          expect(await driver.count(c.object, { where: seamed(c.where()) }, c.options), c.note).toBe(c.expected.length);
          const [answer] = await driver.aggregate(
            c.object,
            { where: seamed(c.where()), aggregations: [{ function: 'count', alias: 'n' }] },
            c.options,
          );
          expect(Number((answer as any).n), c.note).toBe(c.expected.length);
        });
      }
    });

    describe("the predicate update's two statements", () => {
      const writeCases = set.cases.filter((c) => holdsWriteForm(c.where()));

      it('the case-set carries write-form cases to run', () => {
        expect(writeCases.length).toBeGreaterThanOrEqual(2);
      });

      for (const c of writeCases) {
        it(`${c.name}: the prior-row read and the write each answer the case's rows`, async () => {
          await seedDocs();
          const where = seamed(c.where());
          expect(sortedIds(await driver.find(c.object, { where }, c.options))).toEqual([...c.expected]);
          expect(await driver.updateMany(c.object, { where }, { label: 'touched' }, c.options)).toBe(c.expected.length);
          expect(await touched()).toEqual([...c.expected]);
          await seedDocs();
        });
      }

      it('freshness: each statement reads the grants as they stand when it runs', async () => {
        await seedDocs();
        const where = () => seamed({ id: { $in: write() } });
        expect(sortedIds(await driver.find(DOC, { where: where() }))).toEqual(['ud2', 'ud8']);
        // Between the prior-row read and the write, one grant lands and another is revoked.
        await knex(GRANTS).insert({ ...rowsOf(GRANTS).find((r) => r.id === 'ug3')!, id: 'ug_fresh', record_id: 'ud9' });
        await knex(GRANTS).where('id', 'ug8').del();
        try {
          expect(await driver.updateMany(DOC, { where: where() }, { label: 'touched' })).toBe(2);
          expect(await touched()).toEqual(['ud2', 'ud9']);
        } finally {
          await knex(GRANTS).where('id', 'ug_fresh').del();
          await knex(GRANTS).insert({ ...rowsOf(GRANTS).find((r) => r.id === 'ug8')! });
          await seedDocs();
        }
      });

      it('a predicate delete evaluates it too', async () => {
        await seedDocs();
        expect(await driver.deleteMany(DOC, { where: seamed({ id: { $in: write() } }) })).toBe(2);
        expect(sortedIds(await knex(DOC).select('id'))).toEqual(sortedIds(rowsOf(DOC) as any).filter((id) => id !== 'ud2' && id !== 'ud8'));
        await seedDocs();
      });
    });

    describe('the statement', () => {
      const plain = (sql: string) => sql.replace(/[`"]/g, '').replace(/\$\d+/g, '?');
      // PostgreSQL spells `<> ''` its own way, for its planner (#45995).
      const notBlank = cell.id === 'pg' ? 'NULLIF(record_id, ?) = record_id' : 'record_id <> ?';

      it('the read form: one subquery, every value bound, the tenant scope outside it only', async () => {
        const seen = await statementsOf(knex, () => driver.find(DOC, { where: seamed({ id: { $in: read() } }) }, { tenantId: 'org_a' }));
        expect(seen).toHaveLength(1);
        expect(plain(seen[0].sql)).toContain(
          `id in (select record_id from ${GRANTS} where object_name = ? and recipient_type = ? and source = ? and organization_id = ? `
          + `and recipient_id in (?, ?) and record_id is not null and ${notBlank})`,
        );
        // The wall's one, and the inner read's own; the person is no column of the read.
        expect(seen[0].sql.match(/organization_id/g)).toHaveLength(2);
        expect([...seen[0].bindings].sort()).toEqual(['', 'bu_east', 'bu_west', 'business_unit', DOC, 'org_a', 'org_a', 'rule'].sort());
      });

      it('the write form adds the levels it carries, on the read and on the update', async () => {
        await seedDocs();
        const where = seamed({ id: { $in: write() } });
        const seen = await statementsOf(knex, async () => {
          await driver.find(DOC, { where });
          await driver.updateMany(DOC, { where }, { label: 'touched' });
        });
        expect(seen).toHaveLength(2);
        for (const { sql } of seen) {
          expect(plain(sql)).toContain(`and recipient_id in (?, ?) and access_level in (?, ?) and record_id is not null and ${notBlank})`);
        }
        await seedDocs();
      });

      it('a count reads each id once on MySQL, and as every other statement elsewhere (#46742)', async () => {
        const [{ sql }] = await statementsOf(knex, () => driver.count(DOC, { where: seamed({ id: { $in: read() } }) }));
        const [open, close] = cell.id === 'mysql'
          ? ['select record_id from (select distinct record_id, CAST(record_id AS BINARY) AS spelling', ') as granted)']
          : ['select record_id', ')'];
        expect(plain(sql)).toContain(`id in (${open} from ${GRANTS} where object_name = ?`);
        expect(plain(sql)).toContain(`record_id is not null and ${notBlank}${close}`);
      });

      it('no organizations: the inner read carries no organization predicate', async () => {
        const leaf = UnitSharedRecordIds.read({ ...inputs(['bu_east']), organization: null });
        const [{ sql }] = await statementsOf(knex, () => driver.find(DOC, { where: seamed({ id: { $in: leaf } }) }));
        expect(sql).not.toContain('organization_id');
      });
    });

    describe('the unit list', () => {
      it('of a thousand units answers what the list of the ones that hold a grant answers', async () => {
        const units = [...Array.from({ length: 1000 }, (_, i) => `bu_none_${i}`), 'bu_east', 'bu_west'];
        const where = () => seamed({ id: { $in: read(units) } });
        expect(sortedIds(await driver.find(DOC, { where: where() }))).toEqual(['ud1', 'ud2', 'ud8']);
        expect(await driver.count(DOC, { where: where() })).toBe(3);
      });

      // What one statement may bind: 32,766 values on SQLite and 65,535 on
      // PostgreSQL; none on MySQL, whose client writes the values into the text.
      // [ADR-0172 D3] A long set is one bound value on the first two.
      it('longer than the values one statement may bind is answered in full', async () => {
        const units = (n: number) => [...Array.from({ length: n }, (_, i) => `bu_none_${i}`), 'bu_east', 'bu_west'];
        const count = (n: number) => driver.count(DOC, { where: seamed({ id: { $in: read(units(n)) } }) });
        expect(await count(30_000)).toBe(3);
        expect(await count(70_000)).toBe(3);
      });
    });

    describe("refusals: a leaf anywhere but a field's $in comparand", () => {
      const misplaced: [string, string, () => unknown][] = [
        ["as a field's bare value", DOC, () => ({ id: read() })],
        ['under $nin', DOC, () => ({ id: { $nin: read() } })],
        ['as a member of a $in list', DOC, () => ({ id: { $in: [read()] } })],
        ["as $not's operand", DOC, () => ({ $not: read() })],
        ['misplaced inside a composed ReadableIds scope', NOTE, () => ({ record_id: { $in: ReadableIds.compose(ReadableIds.of(DOC), { owner: read() }) } })],
      ];
      for (const [name, object, where] of misplaced) {
        it(`${name}: INTERNAL_ERROR / 500 on find, count, aggregate and updateMany, no row written`, async () => {
          const w = where() as FilterCondition;
          await expect(driver.find(object, { where: w })).rejects.toMatchObject(READABLE_IDS_REFUSAL);
          await expect(driver.count(object, { where: w })).rejects.toMatchObject(READABLE_IDS_REFUSAL);
          await expect(driver.aggregate(object, { where: w, aggregations: [{ function: 'count', alias: 'n' }] })).rejects.toMatchObject(READABLE_IDS_REFUSAL);
          await expect(driver.updateMany(object, { where: w }, { label: 'touched' })).rejects.toMatchObject(READABLE_IDS_REFUSAL);
          expect(await touched()).toEqual([]);
        });
      }

      it('names the position and the leaf, never the person or a unit', async () => {
        const err = await driver.find(DOC, { where: { id: { $nin: read() } } as any }).catch((e) => e);
        expect(err.message).toContain('[driver-sql] where.id.$nin holds a UnitSharedRecordIds leaf');
        expect(err.message).not.toMatch(/u-secret-42|bu_east/);
      });
    });

    if (cell.id === 'mysql') declareMysqlPlanPins(() => driver);
  });
}

// ── MySQL: the plan of a count over many records ────────────────────────────

/**
 * [ADR-0170 D3] Read from the live server's own `EXPLAIN FORMAT=TREE`, for the
 * statement the driver sent. MySQL prices the subquery's id list against the
 * session's `max_heap_table_size`, so a session limit of 16 KB meets a few
 * hundred grants as the 16 MB default meets tens of thousands. Each read door is
 * held to two readings: its statement reads the grants once, and the same
 * statement without the hint, its grants read as they stand, runs the subquery
 * for each record (the control, without which a plan that was right anyway
 * would prove nothing). The unit
 * and the person arm take different records, so each record has one grant at
 * most and looking one up stays cheap, as it is at the product's size.
 */
function declareMysqlPlanPins(driverOf: () => SqlDriver): void {
  describe('MySQL: a read over many records reads the grants once', () => {
    const BIG = 'usrid_big';
    const RECORDS = 4000;
    const GRANTED = 1500;
    const HINT = `/*+ ${MYSQL_FIXED_READ_LEAF_PLAN_HINT} */`;
    /** How the plan names a subquery it runs for each record. */
    const DEPENDENT = /subquery in condition; dependent/;
    /** One connection, held at the small limit. */
    let session: Knex;

    const unitLeaf = () => UnitSharedRecordIds.read({ ...inputs(['bu_plan']), object: BIG });
    const personLeaf = () => SharedRecordIds.read(BIG, 'u_plan');
    const scoped = (leaf: unknown) => seamed({ $or: [{ owner: 'u_none' }, { id: { $in: leaf } }] });

    beforeAll(async () => {
      const driver = driverOf();
      const knex: Knex = (driver as any).knex;
      await driver.execute(`drop table if exists ${BIG}`).catch(() => {});
      await driver.initObjects([{ name: BIG, fields: { owner: { type: 'text', maxLength: 100 }, label: { type: 'text', maxLength: 100 }, parent: { type: 'text', maxLength: 100 } } }] as any);
      const id = (i: number) => `r${String(i).padStart(6, '0')}`;
      await knex.batchInsert(BIG, Array.from({ length: RECORDS }, (_, i) => ({ id: id(i), owner: `o${i % 50}`, label: 'keep', parent: id(i) })), 1000);
      const grant = (type: string, to: string, from: number) => Array.from({ length: GRANTED }, (_, i) => ({
        id: `${to}_${i}`, object_name: BIG, recipient_type: type, recipient_id: to, source: 'rule', record_id: id(from + i), access_level: 'lvl_read', organization_id: 'org_a',
      }));
      await knex.batchInsert(GRANTS, [...grant('business_unit', 'bu_plan', 0), ...grant('user', 'u_plan', GRANTED)], 1000);
      await knex.raw(`analyze table ${BIG}, ${GRANTS}`);
      session = knexFactory({ ...(driver as any).config, pool: { min: 1, max: 1 } });
      await session.raw('set session max_heap_table_size = 16384');
    }, 60_000);

    afterAll(async () => {
      await session?.destroy();
      const knex: Knex = (driverOf() as any).knex;
      await knex(GRANTS).whereIn('recipient_id', ['bu_plan', 'u_plan']).del().catch(() => {});
      await driverOf().execute(`drop table if exists ${BIG}`).catch(() => {});
    });

    const planOf = async (sql: string, bindings: readonly unknown[]): Promise<string> => {
      const [rows] = await session.raw(`explain format=tree ${sql}`, bindings as any);
      return String(rows[0].EXPLAIN);
    };

    /** The engine's own directive: each record joined to its parent record, read under the scope. */
    const joinedOnParent = () => ({
      [RELATION_GROUP_JOINS]: [{
        field: 'parent',
        parent: ReadableIds.compose(ReadableIds.of(BIG), scoped(unitLeaf())),
        attrs: [{ attr: 'label', alias: 'parent_label' }],
        resolvedAlias: 'parent_resolved',
      }],
    });
    /** The engine's own directive: the grouped statement ordered and cut, as a derived table under the statement that cuts it. */
    const topGroups = () => ({
      [AGGREGATE_ORDER_CUT_DIRECTIVE]: {
        orderBy: [{ column: 'n', order: 'desc' }, { column: 'label', order: 'asc' }], limit: 5, totalGroupsColumn: 'groups_total',
      } satisfies AggregateOrderCutDirective,
    });
    /** MySQL reads the grants once for a subquery in the select list whatever the limit, so this door has no control. */
    const IN_A_PROJECTION = 'aggregate, the leaf in a measure filter';
    /** Here it is the composed scope, not the leaf in it, that MySQL would run for each record without the hint. */
    const COMPOSED = 'count, the leaf inside a composed ReadableIds scope';
    /** `sql` with the grants read as they stand, where a door that counts reads each id once (#46742): so read, this data needs no hint. */
    const asTheyStand = (sql: string): string => {
      const once = 'from (select distinct `record_id`, CAST(`record_id` AS BINARY) AS `spelling` from';
      return sql.split(once).join('from').split(') as `granted`)').join(')');
    };
    const doors: [string, (d: SqlDriver) => Promise<unknown>][] = [
      ['count, the unit leaf', (d) => d.count(BIG, { where: scoped(unitLeaf()) })],
      ['count, the person leaf', (d) => d.count(BIG, { where: scoped(personLeaf()) })],
      ['find with no page', (d) => d.find(BIG, { where: scoped(unitLeaf()), fields: ['id'] })],
      ['aggregate, grouped', (d) => d.aggregate(BIG, { where: scoped(unitLeaf()), groupBy: ['label'], aggregations: [{ function: 'count', alias: 'n' }] })],
      ['aggregate, grouped, ordered and cut', (d) => d.aggregate(BIG, {
        where: scoped(unitLeaf()), groupBy: ['label'], aggregations: [{ function: 'count', alias: 'n' }], ...topGroups(),
      })],
      [IN_A_PROJECTION, (d) => d.aggregate(BIG, {
        aggregations: [{ function: 'count', alias: 'n', filter: scoped(unitLeaf()) }],
      })],
      ["aggregate, the leaf in a joined object's scope", (d) => d.aggregate(BIG, {
        groupBy: [], aggregations: [{ function: 'count', alias: 'n' }], ...joinedOnParent(),
      })],
      ['distinct', (d) => d.distinct(BIG, 'label', scoped(unitLeaf()))],
      ['findWithWindowFunctions', (d) => d.findWithWindowFunctions(BIG, { where: scoped(unitLeaf()) })],
      [COMPOSED, (d) => d.count(BIG, {
        where: seamed({ $or: [{ owner: 'u_none' }, { parent: { $in: ReadableIds.compose(ReadableIds.of(BIG), scoped(unitLeaf())) } }] }),
      })],
    ];
    for (const [name, run] of doors) {
      it(name, async () => {
        const driver = driverOf();
        const seen = await statementsOf((driver as any).knex, () => run(driver));
        expect(seen).toHaveLength(1);
        const { sql, bindings } = seen[0];
        // Once, right after the statement's own SELECT: MySQL ignores it anywhere else.
        expect(sql.startsWith(`select ${HINT} `), sql).toBe(true);
        expect(sql.split(HINT)).toHaveLength(2);
        const hinted = await planOf(sql, bindings);
        const unhinted = sql.replace(`${HINT} `, '');
        const bare = await planOf(name === COMPOSED ? unhinted : asTheyStand(unhinted), bindings);
        expect(hinted).not.toMatch(DEPENDENT);
        if (name === IN_A_PROJECTION) expect(bare).not.toMatch(DEPENDENT);
        else expect(bare).toMatch(DEPENDENT);
      });
    }

    // Why the hint is this one: it leaves the choice to MySQL. One that always
    // builds the list would make a read of three records read every grant first.
    it('a count already narrowed to a few records still looks up those few', async () => {
      const driver = driverOf();
      const few = { id: { $in: ['r000001', 'r000002', 'r003999'] } };
      const where = seamed({ $and: [few, { $or: [{ owner: 'u_none' }, { id: { $in: unitLeaf() } }] }] });
      expect(await driver.count(BIG, { where })).toBe(2);
      const [{ sql, bindings }] = await statementsOf((driver as any).knex, () => driver.count(BIG, { where }));
      expect(sql.startsWith(`select ${HINT} `), sql).toBe(true);
      expect(await planOf(sql, bindings)).toMatch(DEPENDENT);
    });

    it('a statement that holds no leaf carries no hint', async () => {
      const driver = driverOf();
      const knex: Knex = (driver as any).knex;
      const seen: string[] = [];
      const onQuery = (q: { sql: string }) => void seen.push(q.sql);
      knex.on('query', onQuery);
      try {
        await driver.count(BIG, { where: seamed({ id: { $in: ['r000001'] } }) });
        await driver.find(BIG, { where: seamed({ owner: 'o1' }), limit: 1 });
      } finally {
        knex.removeListener('query', onQuery);
      }
      expect(seen.length).toBeGreaterThanOrEqual(2);
      for (const sql of seen) expect(sql).not.toContain('/*+');
    });
  });
}

for (const cell of DIALECT_CELLS) declareDialectCell(cell, 'the unit-grant leaf', declareUnitLeaf);
