// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46357] A `totals` grouping that leaves a date out is not grouped by it, and
 * the date's range still narrows its rows. [#46376] Nor is the main grid grouped
 * by a date that is only a window, whatever `dateGranularity` the selection has.
 * [#46402] A date that states its own `granularity` without being a dimension IS
 * grouped by, and each of its rows has the numbers of its own bucket.
 *
 * The totals pass re-runs the selection over a subset of its dimensions. It used
 * to keep the selection's `timeDimensions` and `dateGranularity` as they were, so
 * a date the subset leaves out went on splitting the subtotal by month: several
 * rows for one group, none of them the subtotal, and a filtered measure written
 * on whichever of them the merge met last. Two selections did it, both here:
 *
 * - `stated`: the date's own entry carries a `granularity`;
 * - `lowered`: the entry is a window alone and the selection carries
 *   `dateGranularity`. A dashboard pivot or table with `options.dateGranularity`
 *   and `compareTo` sends this one.
 *
 * Every number is compared with one added up from `LINES` by {@link expected},
 * which knows nothing of the executor. The rows are compared as a set: a
 * grouping's row count is part of the answer.
 *
 * The SQLite cell always runs; the live cells run where `OS_TEST_POSTGRES_URL`
 * / `OS_TEST_MYSQL_URL` is set, which the Temporal Conformance job sets for this
 * package. A live cell owns its table, dropped before and after.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { DatasetSchema } from '@objectstack/spec/ui';
import type { DatasetSelection } from '@objectstack/spec/contracts';
import type { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const LINE = 'os46357_line';

const { OS_TEST_POSTGRES_URL: PG, OS_TEST_MYSQL_URL: MYSQL } = process.env;
const CELLS = [
  { label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', config: PG ? { client: 'pg', connection: PG } : null },
  { label: 'live mysql', config: MYSQL ? { client: 'mysql2', connection: MYSQL } : null },
];

interface Line { id: string; machine: string; kind: 'issue' | 'receipt'; qty: number; day: string; due: string }

/** Every machine has lines of both kinds in each of the six months; no two groups add up to the same number. */
const LINES: Line[] = ['A', 'B', 'C'].flatMap((machine, m) =>
  [1, 2, 3, 4, 5, 6].flatMap((month) =>
    (['issue', 'receipt'] as const).flatMap((kind, k) =>
      Array.from({ length: 1 + ((m + month) % 3) }, (_, n) => ({
        id: `${machine}${month}${kind}${n}`,
        machine,
        kind,
        qty: (k ? 1 : 10) * (m + 1) + month * (n + 1),
        day: `2026-0${month}-${n % 2 ? '05' : '20'}`,
        due: `2026-${String(month + (n % 2 ? 3 : 0)).padStart(2, '0')}-15`,
      })))));

const DATASET = DatasetSchema.parse({
  name: 'os46357_lines',
  label: 'Lines',
  object: LINE,
  dimensions: [
    { name: 'machine', field: 'machine', type: 'string' },
    { name: 'day', field: 'day', type: 'date' },
    { name: 'due', field: 'due', type: 'date' },
  ],
  measures: [
    { name: 'lines', aggregate: 'count' },
    { name: 'all_qty', aggregate: 'sum', field: 'qty' },
    { name: 'mean', aggregate: 'avg', field: 'qty' },
    { name: 'taken', aggregate: 'sum', field: 'qty', filter: { kind: 'issue' } },
    { name: 'back', aggregate: 'sum', field: 'qty', filter: { kind: 'receipt' } },
    { name: 'mean_taken', aggregate: 'avg', field: 'qty', filter: { kind: 'issue' } },
    { name: 'used', derived: { op: 'difference', of: ['taken', 'back'] } },
  ],
});
const MEASURES = ['lines', 'all_qty', 'mean', 'taken', 'back', 'mean_taken', 'used'];
/** The measures that get a `__compare` column: a derived one gets none. */
const BASE_MEASURES = MEASURES.filter((m) => m !== 'used');

const sum = (lines: Line[]) => lines.reduce((total, line) => total + line.qty, 0);
const measured = (lines: Line[]): Record<string, number> => {
  const issues = lines.filter((l) => l.kind === 'issue');
  const receipts = lines.filter((l) => l.kind === 'receipt');
  return {
    lines: lines.length, all_qty: sum(lines), mean: sum(lines) / lines.length,
    taken: sum(issues), back: sum(receipts), mean_taken: sum(issues) / issues.length, used: sum(issues) - sum(receipts),
  };
};

const month = (iso: string) => iso.slice(0, 7);
const quarter = (iso: string) => `${iso.slice(0, 4)}-Q${Math.ceil(Number(iso.slice(5, 7)) / 3)}`;
type Keys = Record<string, (line: Line) => string>;
const MONTHLY: Keys = { machine: (l) => l.machine, day: (l) => month(l.day), due: (l) => month(l.due) };

/** One grouping's rows, added up from the lines: one row for each group, no more. */
function expected(grouping: string[], lines: Line[], keys: Keys = MONTHLY) {
  const groups = new Map<string, Line[]>();
  for (const line of lines) {
    const id = JSON.stringify(grouping.map((d) => keys[d]!(line)));
    groups.set(id, [...(groups.get(id) ?? []), line]);
  }
  return [...groups].map(([id, members]) => ({
    ...Object.fromEntries((JSON.parse(id) as string[]).map((value, i) => [grouping[i]!, value])),
    ...measured(members),
  }));
}

/** March and April by one grouping, each number beside the same number two months before. */
function compared(grouping: string[]) {
  const now = LINES.filter((l) => l.day >= '2026-03-01' && l.day <= '2026-04-30');
  const before = LINES.filter((l) => l.day >= '2026-01-01' && l.day <= '2026-02-28')
    .map((l) => ({ ...l, day: l.day.replace(/-0(\d)-/, (_, m) => `-0${Number(m) + 2}-`) }));
  const earlier = expected(grouping, before);
  return expected(grouping, now).map((row: Record<string, unknown>) => {
    const match = earlier.find((e: Record<string, unknown>) => grouping.every((d) => e[d] === row[d])) as Record<string, unknown>;
    return { ...row, ...Object.fromEntries(BASE_MEASURES.map((m) => [`${m}__compare`, match[m]])) };
  });
}

/** A driver may answer a decimal as text; the order of the rows is not under test. */
const plain = (rows: ReadonlyArray<Record<string, unknown>>) =>
  rows
    .map((row) => Object.fromEntries(Object.entries(row)
      .map(([key, value]) => [key, key in MONTHLY || value === null ? value : Number(Number(value).toFixed(6))] as const)
      .sort(([a], [b]) => a.localeCompare(b))))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } } as any;

/** The two ways a selection asks for months; see the header. */
const BY_MONTH: Record<string, (range?: [string, string]) => Partial<DatasetSelection>> = {
  stated: (dateRange) => ({ timeDimensions: [{ dimension: 'day', granularity: 'month', ...(dateRange ? { dateRange } : {}) }] }),
  lowered: (dateRange) => ({ dateGranularity: 'month', ...(dateRange ? { timeDimensions: [{ dimension: 'day', dateRange }] } : {}) }),
};

for (const { label, config } of CELLS) {
  describe.skipIf(!config)(`totals over a grouping that leaves a date out (${label})`, () => {
    let driver: SqlDriver;
    let engine: ObjectQL;
    const faces: Record<string, AnalyticsService> = {};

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

    beforeAll(async () => {
      driver = new SqlDriver(config as never);
      engine = new ObjectQL({ logger: quiet } as any);
      engine.registerDriver(driver as never, true);
      await engine.init();
      await driver.execute(`drop table if exists ${LINE}`);
      const fields = { machine: 'text', kind: 'text', qty: 'number', day: 'date', due: 'date' };
      engine.registry.registerObject({
        name: LINE, label: LINE,
        fields: Object.fromEntries(Object.entries(fields).map(([name, type]) => [name, { name, type }])),
      } as never);
      await engine.syncSchemas();
      await installDefaultOrganization(engine as never);
      await engine.insert(LINE, LINES as never);
      faces.native = await service({});
      faces.objectql = await service({ queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }) });
    }, 60_000);

    afterAll(async () => {
      if (!driver) return;
      await driver.execute(`drop table if exists ${LINE}`);
      await engine.destroy();
    });

    const totalsOf = async (face: string, selection: Partial<DatasetSelection>, groupings: string[][]) => {
      const { totals } = await faces[face]!.queryDataset(DATASET, { measures: MEASURES, ...selection, totals: { groupings } } as DatasetSelection);
      expect(totals?.map((t) => t.dimensions)).toEqual(groupings);
      return totals!.map((t) => plain(t.rows));
    };

    for (const face of ['native', 'objectql']) {
      for (const [spelling, byMonth] of Object.entries(BY_MONTH)) {
        const GROUPINGS = [['machine'], ['day'], ['machine', 'day'], []];

        it(`${face}, ${spelling}: one row for each group, a kept date in its month`, async () => {
          expect(await totalsOf(face, { dimensions: ['machine', 'day'], ...byMonth() }, GROUPINGS))
            .toEqual(GROUPINGS.map((g) => plain(expected(g, LINES))));
        });

        it(`${face}, ${spelling}: the range of a date the grouping leaves out still narrows the rows`, async () => {
          const lines = LINES.filter((l) => l.day >= '2026-02-01' && l.day <= '2026-04-30');
          expect(await totalsOf(face, { dimensions: ['machine', 'day'], ...byMonth(['2026-02-01', '2026-04-30']) }, GROUPINGS))
            .toEqual(GROUPINGS.map((g) => plain(expected(g, lines))));
        });

        it(`${face}, ${spelling}: compareTo, each total beside the same total one period before`, async () => {
          expect(await totalsOf(face, {
            dimensions: ['machine', 'day'], ...byMonth(['2026-03-01', '2026-04-30']), compareTo: { kind: 'previousPeriod', dimension: 'day' },
          }, GROUPINGS)).toEqual(GROUPINGS.map((g) => plain(compared(g))));
        });
      }

      // The date is a window and no dimension; #46376. `[]` is a single-number tile.
      it.each([[['machine']], [[]]])(`${face}: the main grid by %j, a window beside dateGranularity, against the period before`, async (dimensions: string[]) => {
        const answer = await faces[face]!.queryDataset(DATASET, {
          dimensions, measures: MEASURES, ...BY_MONTH.lowered!(['2026-03-01', '2026-04-30']), compareTo: { kind: 'previousPeriod', dimension: 'day' },
        } as DatasetSelection);
        expect(plain(answer.rows)).toEqual(plain(compared(dimensions)));
        expect(answer.fields.map((f) => f.name)).not.toContain('day');
      });

      // The entry states `granularity` and the date is no dimension; #46402.
      it.each([[['machine']], [[]]])(`${face}: the main grid by %j and a date's own bucket, each row with its own numbers`, async (dimensions: string[]) => {
        const ask = async (selection: Partial<DatasetSelection>) =>
          faces[face]!.queryDataset(DATASET, { dimensions, measures: MEASURES, ...selection } as DatasetSelection);

        const answer = await ask({ ...BY_MONTH.stated!(['2026-03-01', '2026-04-30']), compareTo: { kind: 'previousPeriod', dimension: 'day' }, totals: { groupings: [dimensions] } });
        expect(plain(answer.rows)).toEqual(plain(compared([...dimensions, 'day'])));
        // The answer names the bucket, so a caller can tell the rows apart.
        expect(answer.fields.map((f) => f.name)).toContain('day');
        expect(plain(answer.totals![0]!.rows)).toEqual(plain(compared(dimensions)));

        // No range and no comparison, and every measure filtered: no unfiltered query brings the rows.
        const filtered = await ask({ ...BY_MONTH.stated!(), measures: ['taken', 'back'] });
        expect(plain(filtered.rows)).toEqual(plain(expected([...dimensions, 'day'], LINES)
          .map((row: Record<string, unknown>) => Object.fromEntries([...dimensions, 'day', 'taken', 'back'].map((k) => [k, row[k]])))));

        // The bucketed date and the compared date are two dates.
        const byDue = await ask({ timeDimensions: [{ dimension: 'day', dateRange: ['2026-03-01', '2026-04-30'] }, { dimension: 'due', granularity: 'year' }], compareTo: { kind: 'previousPeriod', dimension: 'day' } });
        expect(plain(byDue.rows)).toEqual(plain(compared(dimensions).map((row) => ({ ...row, due: '2026' }))));
      });

      it(`${face}: two dates, each kept with its own bucket and left out without one`, async () => {
        const groupings = [['day'], ['due'], ['machine', 'due'], ['machine'], []];
        expect(await totalsOf(face, {
          dimensions: ['machine', 'day', 'due'],
          timeDimensions: [{ dimension: 'day', granularity: 'month' }, { dimension: 'due', granularity: 'quarter', dateRange: ['2026-01-01', '2026-06-30'] }],
        }, groupings)).toEqual(groupings.map((g) => plain(expected(g, LINES.filter((l) => l.due <= '2026-06-30'), { ...MONTHLY, due: (l) => quarter(l.due) }))));
      });
    }
  });
}
