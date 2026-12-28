// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33878] A related field in ONE MEASURE's own `filter`, on the dataset door
 * (dashboards and reports), served on both strategies.
 *
 * The dataset executor runs one query per filtered measure with the filter in
 * that query's `where`, which the engine serves as a semi-join. The ObjectQL
 * strategy used to compile the same filter a second time, onto the
 * aggregation, where a related field is refused (`measure-filter-in-where.ts`).
 *
 * The reference is never a constant typed here: every line carries its parent's
 * `kind` in a column of its own, `own_kind`, and `ds('own')` filters on that.
 * A related-field answer must equal the base-field one. The one row where the
 * two may differ is a line with no parent (`orphan`), whose `own_kind` is
 * neither kind, so both leave it out.
 *
 * 2,600 parents, 1,300 of each kind: more than the 1,000 an id list may hold,
 * so an answer proves the condition ran inside the statement.
 *
 * `/analytics/query` keeps its refusal: the last block pins it, and that a
 * filtered measure asked there alone still answers the narrowed number. (An
 * implementation that inferred "one measure, so its filter is in `where`" would
 * answer the wide one.)
 *
 * The SQLite cell always runs; the live cells run where `OS_TEST_POSTGRES_URL`
 * / `OS_TEST_MYSQL_URL` is set, which the Temporal Conformance job sets for this
 * package. A live cell owns its tables, dropped before and after.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { DatasetSchema } from '@objectstack/spec/ui';
import type { DatasetSelection } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const MOVE = 'os33878_move';
const LINE = 'os33878_line';

const { OS_TEST_POSTGRES_URL: PG, OS_TEST_MYSQL_URL: MYSQL } = process.env;
const CELLS = [
  { label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', config: PG ? { client: 'pg', connection: PG } : null },
  { label: 'live mysql', config: MYSQL ? { client: 'mysql2', connection: MYSQL } : null },
];

const PARENTS = 2600;
const kindOf = (i: number) => (i % 2 ? 'receipt' : 'issue');
const MOVES = Array.from({ length: PARENTS }, (_, i) => ({ id: `m${i}`, kind: kindOf(i), site: i % 5 ? 'north' : 'south' }));
const LINES = [
  ...MOVES.map((m, i) => ({
    id: `l${i}`,
    move: m.id,
    own_kind: m.kind,
    qty: m.kind === 'issue' ? 5 : 2,
    // Machine C has issues only: its `back` has no row to add.
    machine: i < 10 && m.kind === 'issue' ? 'C' : i % 4 < 2 ? 'A' : 'B',
    day: i % 3 ? '2026-01-05' : '2026-02-05',
  })),
  { id: 'orphan', own_kind: 'none', qty: 1000, machine: 'A', day: '2026-01-05' },
];

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } } as any;

/** The three spellings of "the line's movement is of this kind". */
const SPELLINGS = {
  own: (kind: string) => ({ own_kind: kind }),
  dotted: (kind: string) => ({ 'move.kind': kind }),
  nested: (kind: string) => ({ move: { kind } }),
};
type Spelling = keyof typeof SPELLINGS;

const ds = (spelling: Spelling) =>
  DatasetSchema.parse({
    name: `os33878_${spelling}`,
    label: spelling,
    object: LINE,
    include: ['move'],
    dimensions: [
      { name: 'machine', field: 'machine', type: 'string' },
      { name: 'day', field: 'day', type: 'date' },
      { name: 'site', field: 'move.site', type: 'string' },
    ],
    measures: [
      { name: 'all_qty', aggregate: 'sum', field: 'qty' },
      { name: 'taken', aggregate: 'sum', field: 'qty', filter: SPELLINGS[spelling]('issue') },
      { name: 'back', aggregate: 'sum', field: 'qty', filter: SPELLINGS[spelling]('receipt') },
      { name: 'used', derived: { op: 'difference', of: ['taken', 'back'] } },
    ],
  });

const MEASURES = ['all_qty', 'taken', 'back', 'used'];
const SELECTIONS: Record<string, DatasetSelection> = {
  'a total': { measures: MEASURES },
  'a total of filtered measures only': { measures: ['taken', 'back'] },
  'grouped by a field of the object': { dimensions: ['machine'], measures: MEASURES },
  'grouped by month': { dimensions: ['day'], measures: MEASURES, timeDimensions: [{ dimension: 'day', granularity: 'month' }] },
  'grouped by a related field': { dimensions: ['site'], measures: MEASURES },
  'with a runtime filter on the object': { dimensions: ['machine'], measures: MEASURES, runtimeFilter: { machine: { $in: ['A', 'C'] } } },
  'with subtotals': { dimensions: ['machine', 'day'], measures: MEASURES, timeDimensions: [{ dimension: 'day', granularity: 'month' }], totals: { groupings: [['machine'], []] } },
  'compared with the previous period': {
    dimensions: ['machine'],
    measures: MEASURES,
    timeDimensions: [{ dimension: 'day', dateRange: ['2026-02-01', '2026-02-28'] }],
    compareTo: { kind: 'previousPeriod', dimension: 'day' },
  },
} as Record<string, DatasetSelection>;

/** A driver may answer a decimal as text; dimension order is not under test. */
const plain = (rows: unknown) =>
  (rows as Array<Record<string, unknown>>)
    .map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, /^(all_qty|taken|back|used)/.test(k) && v !== null ? Number(v) : v])))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

for (const { label, config } of CELLS) {
  describe.skipIf(!config)(`a related field in a measure's own filter (${label})`, () => {
    let driver: SqlDriver;
    let engine: ObjectQL;
    const faces: Record<string, AnalyticsService> = {};

    const drop = async () => {
      for (const table of [LINE, MOVE]) await driver.execute(`drop table if exists ${table}`);
    };
    const service = async (options: Record<string, unknown>) => {
      const registered: Record<string, unknown> = {};
      await new AnalyticsServicePlugin(options as any).init({
        getService: (name: string) => (name === 'data' ? engine : registered[name]),
        registerService: (name: string, svc: unknown) => { registered[name] = svc; },
        replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
        hook: () => {},
        logger: quiet,
      } as never);
      return registered.analytics as AnalyticsService;
    };
    const ask = async (svc: AnalyticsService, spelling: Spelling, selection: DatasetSelection, context?: ExecutionContext) => {
      const { rows, totals } = await svc.queryDataset(ds(spelling), selection, context);
      return { rows: plain(rows), totals: (totals ?? []).map((t) => plain(t.rows)) };
    };

    beforeAll(async () => {
      driver = new SqlDriver(config as never);
      engine = new ObjectQL({ logger: quiet } as any);
      engine.registerDriver(driver as never, true);
      await engine.init();
      await drop();
      const object = (name: string, fields: Record<string, Record<string, unknown>>) =>
        engine.registry.registerObject({
          name, label: name,
          fields: Object.fromEntries(Object.entries(fields).map(([field, spec]) => [field, { name: field, ...spec }])),
        } as never);
      object(MOVE, { kind: { type: 'text' }, site: { type: 'text' } });
      object(LINE, {
        move: { type: 'lookup', reference: MOVE },
        own_kind: { type: 'text' }, qty: { type: 'number' }, machine: { type: 'text' }, day: { type: 'date' },
      });
      await engine.syncSchemas();
      await installDefaultOrganization(engine as never);
      for (const [name, rows] of [[MOVE, MOVES], [LINE, LINES]] as const) {
        for (let i = 0; i < rows.length; i += 200) await engine.insert(name, rows.slice(i, i + 200) as never);
      }
      const objectql = { queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }) };
      faces.native = await service({});
      faces.objectql = await service(objectql);
    }, 60_000);

    afterAll(async () => {
      if (!driver) return;
      await drop();
      await engine.destroy();
    });

    it('the reference itself: known numbers, and an empty group that adds nothing', async () => {
      expect((await ask(faces.objectql!, 'own', SELECTIONS['a total']!)).rows).toEqual([{ all_qty: 10100, taken: 6500, back: 2600, used: 3900 }]);
      expect((await ask(faces.objectql!, 'own', SELECTIONS['grouped by a field of the object']!)).rows)
        .toContainEqual({ machine: 'C', all_qty: 25, taken: 25, back: 0, used: 25 });
    });

    for (const face of ['native', 'objectql'] as const) {
      for (const [shape, selection] of Object.entries(SELECTIONS)) {
        it(`${face}, ${shape}: both spellings answer what the base field answers`, async () => {
          const reference = await ask(faces[face]!, 'own', selection);
          expect(reference.rows.length).toBeGreaterThan(0);
          expect(reference.totals).toHaveLength(selection.totals?.groupings?.length ?? 0);
          expect(await ask(faces[face]!, 'dotted', selection), 'dotted').toEqual(reference);
          expect(await ask(faces[face]!, 'nested', selection), 'nested').toEqual(reference);
        });
      }
    }

    it('the subtotals are the known numbers: one row for each machine, and the total', async () => {
      const total = (lines: typeof LINES) => {
        const qty = (kind?: string) => lines.filter((l) => !kind || l.own_kind === kind).reduce((sum, l) => sum + l.qty, 0);
        const [taken, back] = [qty('issue'), qty('receipt')];
        return { all_qty: qty(), taken, back, used: taken - back };
      };
      const known = [['A', 'B', 'C'].map((machine) => ({ machine, ...total(LINES.filter((l) => l.machine === machine)) })), [total(LINES)]];
      expect(known[1]).toEqual([{ all_qty: 10100, taken: 6500, back: 2600, used: 3900 }]);
      for (const face of ['native', 'objectql'] as const) {
        for (const spelling of ['own', 'dotted', 'nested'] as const) {
          expect((await ask(faces[face]!, spelling, SELECTIONS['with subtotals']!)).totals, `${face}, ${spelling}`).toEqual(known);
        }
      }
    });

    it('a comparison period carries the filter too', async () => {
      const { rows } = await ask(faces.objectql!, 'dotted', SELECTIONS['compared with the previous period']!);
      const sum = (key: string) => rows.reduce((total, row) => total + Number(row[key]), 0);
      const inMonth = (month: string, kind: string) =>
        LINES.filter((l) => l.day.startsWith(month) && l.own_kind === kind).reduce((total, l) => total + l.qty, 0);
      expect({ now: sum('taken'), before: sum('taken__compare') })
        .toEqual({ now: inMonth('2026-02', 'issue'), before: inMonth('2026-01', 'issue') });
    });

    it('a leaf the engine cannot answer exactly, under `$not`, is still refused', async () => {
      const negated = DatasetSchema.parse({
        ...ds('dotted'),
        name: 'os33878_negated',
        measures: [{ name: 'taken', aggregate: 'sum', field: 'qty', filter: { $not: { 'move.kind': 'issue' } } }],
      });
      await expect(faces.objectql!.queryDataset(negated, { measures: ['taken'] })).rejects.toMatchObject({ code: 'INVALID_FIELD', status: 400 });
    });

    describe('`/analytics/query` is unchanged: nothing puts the filter in its `where`', () => {
      beforeAll(() => {
        for (const spelling of ['own', 'dotted', 'nested'] as const) faces.objectql!.registerDataset(ds(spelling));
      });

      it('a related field in the filter of the one measure asked is refused, in either spelling', async () => {
        await expect(faces.objectql!.query({ cube: 'os33878_dotted', measures: ['taken'] })).rejects.toMatchObject({ code: 'INVALID_FIELD', status: 400 });
        await expect(faces.objectql!.query({ cube: 'os33878_nested', measures: ['taken'] })).rejects.toMatchObject({ code: 'INVALID_FILTER', status: 400 });
      });

      it('a filtered measure asked alone keeps its filter', async () => {
        const { rows } = await faces.objectql!.query({ cube: 'os33878_own', measures: ['taken'] });
        expect(plain(rows)).toEqual([{ taken: 6500 }]);
      });
    });

    // Last: an engine middleware takes the query off the native strategy, which the cells above measure.
    describe('a parent the caller may not read', () => {
      beforeAll(() => {
        // A read rule on the parent, injected as row-level security injects one: this caller reads site north only.
        engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
          if (op.object === MOVE && op.context?.userId === 'u_north') {
            op.ast.where = op.ast.where ? { $and: [op.ast.where, { site: 'north' }] } : { site: 'north' };
          }
          await next();
        });
      });

      it('its lines leave the filtered measures and stay in the unfiltered one', async () => {
        const visible = new Set<unknown>(MOVES.filter((m) => m.site === 'north').map((m) => m.id));
        const total = (kind: string) =>
          LINES.filter((l) => visible.has((l as { move?: string }).move) && l.own_kind === kind).reduce((sum, l) => sum + l.qty, 0);
        const [taken, back] = [total('issue'), total('receipt')];
        expect([taken, back]).toEqual([5200, 2080]);
        for (const spelling of ['dotted', 'nested'] as const) {
          expect((await ask(faces.objectql!, spelling, SELECTIONS['a total']!, { userId: 'u_north' } as ExecutionContext)).rows, spelling)
            .toEqual([{ all_qty: 10100, taken, back, used: taken - back }]);
        }
      });

      it('the nested spelling under `$not` follows the rule of the query\'s own filter: a line with no parent, or a hidden one, is counted', async () => {
        const not = { $not: { move: { kind: 'issue' } } };
        const negated = DatasetSchema.parse({
          ...ds('nested'),
          name: 'os33878_nested_not',
          measures: [
            { name: 'all_qty', aggregate: 'sum', field: 'qty' },
            { name: 'taken', aggregate: 'sum', field: 'qty', filter: not },
          ],
        });
        const visibleTo = (north: boolean) =>
          new Set<unknown>(MOVES.filter((m) => !north || m.site === 'north').map((m) => m.id));
        for (const [context, north, expected] of [
          [undefined, false, 3600],
          [{ userId: 'u_north' } as ExecutionContext, true, 4900],
        ] as const) {
          // Everything but the lines whose parent the caller can see is an issue; `orphan` (1000) is in both.
          const visible = visibleTo(north);
          const counted = LINES.filter((l) => !(visible.has((l as { move?: string }).move) && l.own_kind === 'issue'))
            .reduce((sum, l) => sum + l.qty, 0);
          expect(counted).toBe(expected);
          for (const face of ['native', 'objectql'] as const) {
            const measure = await faces[face]!.queryDataset(negated, { measures: ['all_qty', 'taken'] }, context);
            expect(plain(measure.rows), `${face}, the measure's filter`).toEqual([{ all_qty: 10100, taken: expected }]);
            const query = await faces[face]!.queryDataset(negated, { measures: ['all_qty'], runtimeFilter: not }, context);
            expect(plain(query.rows), `${face}, the query's filter`).toEqual([{ all_qty: expected }]);
          }
        }
      });
    });
  });
}
