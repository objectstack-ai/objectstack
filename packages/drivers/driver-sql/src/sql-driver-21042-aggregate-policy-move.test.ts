// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#21042, #47904] The statement `SqlDriver.aggregate()` emits, per dialect, per
 * aggregate function and per declared column class.
 *
 * Three policies were module-private here and moved to `@objectstack/core`
 * (`utils/aggregate-answer.ts`), so the analytics native-SQL face applies the
 * same rules from one implementation:
 *
 * - `AGGREGATE_ACCUMULATION` (#20387): `sum` over a fractional column and `avg`
 *   over every numeric or boolean column add exact decimals on PostgreSQL
 *   and MySQL, through the column's text, and on SQLite round what the doubles
 *   add up to (#47904);
 * - the column class each policy reads, now one predicate over the declared
 *   shape `{ type, multiple }` (it used to be `isFractionalNumericType` here,
 *   beside the registry reads);
 * - the PostgreSQL boolean-aggregand cast (#11635): `sum` / `avg` / `min` /
 *   `max` over a boolean column cast it to `int`, the counts never.
 *
 * The expressions no policy names were captured from the driver BEFORE the move
 * (base `d34aa58a2a`). Each is compiled through the real `aggregate()` offline: the
 * probe captures knex's `toSQL()` where the statement would execute, so no
 * connection is opened. Both registration paths fill the registries the
 * policies read — a managed object (`registerObjectMetadata`) and a federated
 * one (`registerExternalObject`) — and each must emit the same expression,
 * but for one class since [#45794]: a boolean of an external MySQL object is
 * read as a number by `avg` / `min` / `max` ({@link Cell.external}).
 *
 * The columns are one of each class: an exact-decimal `number` and the
 * driver's `float` alias (fractional), a `rating` and the `integer` alias
 * (integer-valued), `boolean` and `toggle`, and three the policies leave
 * alone — `text`, a multi-valued `select` (a JSON column) and a field that
 * declares no type.
 */

import { describe, it, expect, afterAll } from 'vitest';
import type { DriverOptions } from '@objectstack/spec/data';
import { SqlDriver, type SqlDriverConfig } from './sql-driver.js';

const FIELDS: Record<string, Record<string, unknown>> = {
  g: { type: 'text' },
  f_number: { type: 'number' },
  f_float: { type: 'float' },
  i_rating: { type: 'rating' },
  i_integer: { type: 'integer' },
  b_boolean: { type: 'boolean' },
  b_toggle: { type: 'toggle' },
  o_text: { type: 'text' },
  o_select_multi: { type: 'select', multiple: true },
  o_untyped: {},
};

const FUNCTIONS = ['count', 'count_distinct', 'sum', 'avg', 'min', 'max'] as const;
type Fn = (typeof FUNCTIONS)[number];

/** The six expressions, in {@link FUNCTIONS} order, one column per row. */
type Row = readonly [count: string, countDistinct: string, sum: string, avg: string, min: string, max: string];

interface Cell {
  readonly dialect: 'sqlite' | 'postgres' | 'mysql';
  readonly config: SqlDriverConfig;
  /** An identifier as the dialect quotes it. */
  readonly q: (name: string) => string;
  /** The captured aggregate expression per column; columns absent here are not pinned on this dialect. */
  readonly expressions: Readonly<Record<string, Row>>;
  /** [#45794] The expressions an external object has of its own: its column may be a `BIT`. */
  readonly external?: Readonly<Record<string, Row>>;
}

const pgExact = (x: string) => `cast(cast(${x} as text) as numeric)`;
const pgMean = (x: string) => `${pgExact(x)} + 0.000000000000000000000000000000`;
const myExact = (x: string) => `cast(cast(${x} as char) as decimal(65,30))`;
const liteSteps = (x: string, worth: (places: number) => string, otherwise: string) =>
  `max(case when ${x} is null then null ${[0, 2, 3, 4, 5, 6, 8, 10, 12, 15].map((n) => `when ${x} = round(${x}, ${n}) then ${worth(n)}`).join(' ')} else ${otherwise} end)`;
const liteSum = (x: string) => `round(sum(${x}), ${liteSteps(x, String, '30')})`;
const liteScale = (x: string) => liteSteps(x, (n) => `1e${n}`, '1.6069380442589903e+60');
const liteAvg = (x: string) => `round(sum(${x}) * ${liteScale(x)}) / (${liteScale(x)} * count(${x}))`;

const CELLS: readonly Cell[] = [
  {
    dialect: 'postgres',
    config: { client: 'pg', connection: {} } as SqlDriverConfig,
    q: (n) => `"${n}"`,
    expressions: {
      f_number: ['count("f_number")', 'count(distinct "f_number")', `sum(${pgExact('"f_number"')})`, `avg(${pgMean('"f_number"')})`, 'min("f_number")', 'max("f_number")'],
      f_float: ['count("f_float")', 'count(distinct "f_float")', `sum(${pgExact('"f_float"')})`, `avg(${pgMean('"f_float"')})`, 'min("f_float")', 'max("f_float")'],
      i_rating: ['count("i_rating")', 'count(distinct "i_rating")', 'sum("i_rating")', `avg(${pgMean('"i_rating"')})`, 'min("i_rating")', 'max("i_rating")'],
      i_integer: ['count("i_integer")', 'count(distinct "i_integer")', 'sum("i_integer")', `avg(${pgMean('"i_integer"')})`, 'min("i_integer")', 'max("i_integer")'],
      b_boolean: ['count("b_boolean")', 'count(distinct "b_boolean")', 'sum(cast("b_boolean" as int))', `avg(${pgMean('cast("b_boolean" as int)')})`, 'min(cast("b_boolean" as int))', 'max(cast("b_boolean" as int))'],
      b_toggle: ['count("b_toggle")', 'count(distinct "b_toggle")', 'sum(cast("b_toggle" as int))', `avg(${pgMean('cast("b_toggle" as int)')})`, 'min(cast("b_toggle" as int))', 'max(cast("b_toggle" as int))'],
      o_text: ['count("o_text")', 'count(distinct "o_text")', 'sum("o_text")', 'avg("o_text")', 'min("o_text")', 'max("o_text")'],
      o_select_multi: ['count("o_select_multi")', 'count(distinct "o_select_multi")', 'sum("o_select_multi")', 'avg("o_select_multi")', 'min("o_select_multi")', 'max("o_select_multi")'],
      o_untyped: ['count("o_untyped")', 'count(distinct "o_untyped")', 'sum("o_untyped")', 'avg("o_untyped")', 'min("o_untyped")', 'max("o_untyped")'],
    },
  },
  {
    dialect: 'mysql',
    config: { client: 'mysql2', connection: {} } as SqlDriverConfig,
    q: (n) => `\`${n}\``,
    expressions: {
      f_number: ['count(`f_number`)', 'count(distinct `f_number`)', `sum(${myExact('`f_number`')})`, `avg(${myExact('`f_number`')})`, 'min(`f_number`)', 'max(`f_number`)'],
      f_float: ['count(`f_float`)', 'count(distinct `f_float`)', `sum(${myExact('`f_float`')})`, `avg(${myExact('`f_float`')})`, 'min(`f_float`)', 'max(`f_float`)'],
      i_rating: ['count(`i_rating`)', 'count(distinct `i_rating`)', 'sum(`i_rating`)', `avg(${myExact('`i_rating`')})`, 'min(`i_rating`)', 'max(`i_rating`)'],
      i_integer: ['count(`i_integer`)', 'count(distinct `i_integer`)', 'sum(`i_integer`)', `avg(${myExact('`i_integer`')})`, 'min(`i_integer`)', 'max(`i_integer`)'],
      b_boolean: ['count(`b_boolean`)', 'count(distinct `b_boolean`)', 'sum(`b_boolean`)', `avg(${myExact('`b_boolean`')})`, 'min(`b_boolean`)', 'max(`b_boolean`)'],
      b_toggle: ['count(`b_toggle`)', 'count(distinct `b_toggle`)', 'sum(`b_toggle`)', `avg(${myExact('`b_toggle`')})`, 'min(`b_toggle`)', 'max(`b_toggle`)'],
      o_text: ['count(`o_text`)', 'count(distinct `o_text`)', 'sum(`o_text`)', 'avg(`o_text`)', 'min(`o_text`)', 'max(`o_text`)'],
      o_select_multi: ['count(`o_select_multi`)', 'count(distinct `o_select_multi`)', 'sum(`o_select_multi`)', 'avg(`o_select_multi`)', 'min(`o_select_multi`)', 'max(`o_select_multi`)'],
      o_untyped: ['count(`o_untyped`)', 'count(distinct `o_untyped`)', 'sum(`o_untyped`)', 'avg(`o_untyped`)', 'min(`o_untyped`)', 'max(`o_untyped`)'],
    },
    external: {
      b_boolean: ['count(`b_boolean`)', 'count(distinct `b_boolean`)', 'sum(`b_boolean`)', `avg(${myExact('(`b_boolean` + 0)')})`, 'min((`b_boolean` + 0))', 'max((`b_boolean` + 0))'],
      b_toggle: ['count(`b_toggle`)', 'count(distinct `b_toggle`)', 'sum(`b_toggle`)', `avg(${myExact('(`b_toggle` + 0)')})`, 'min((`b_toggle` + 0))', 'max((`b_toggle` + 0))'],
    },
  },
  {
    dialect: 'sqlite',
    config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true },
    q: (n) => `\`${n}\``,
    expressions: {
      f_number: ['count(`f_number`)', 'count(distinct `f_number`)', liteSum('`f_number`'), liteAvg('`f_number`'), 'min(`f_number`)', 'max(`f_number`)'],
      i_rating: ['count(`i_rating`)', 'count(distinct `i_rating`)', 'sum(`i_rating`)', 'avg(`i_rating`)', 'min(`i_rating`)', 'max(`i_rating`)'],
      b_boolean: ['count(`b_boolean`)', 'count(distinct `b_boolean`)', 'sum(`b_boolean`)', 'avg(`b_boolean`)', 'min(`b_boolean`)', 'max(`b_boolean`)'],
    },
  },
];

/** Captures the statement `aggregate()` would execute, and answers no rows. */
class AggregateProbe extends SqlDriver {
  captured: { sql: string; bindings: readonly unknown[] } | null = null;

  protected getBuilder(object: string, options?: DriverOptions) {
    const builder = super.getBuilder(object, options);
    // `aggregate()` awaits the builder exactly once; answer that await offline.
    Object.defineProperty(builder, 'then', {
      configurable: true,
      value: (resolve: (rows: unknown[]) => unknown) => {
        const { sql, bindings } = builder.toSQL();
        this.captured = { sql, bindings: [...bindings] };
        return Promise.resolve(resolve([]));
      },
    });
    return builder;
  }

  async compile(table: string, fn: Fn | 'count', field: string | undefined) {
    this.captured = null;
    await this.aggregate(table, {
      groupBy: ['g'],
      aggregations: [{ function: fn, ...(field ? { field } : {}), alias: 'a' }],
    } as never);
    return this.captured;
  }
}

const probes: AggregateProbe[] = [];
afterAll(async () => {
  for (const probe of probes) await probe.disconnect().catch(() => {});
});

for (const cell of CELLS) {
  for (const fill of ['managed', 'external'] as const) {
    describe(`[#21042] the aggregate statement (${cell.dialect}, ${fill} registration)`, () => {
      const table = `t_${fill}`;
      const probe = new AggregateProbe(cell.config);
      probes.push(probe);
      if (fill === 'managed') probe.registerObjectMetadata([{ name: table, fields: FIELDS }]);
      else probe.registerExternalObject({ name: table, fields: FIELDS });
      const frame = (expr: string) =>
        `select ${cell.q('g')}, ${expr} as ${cell.q('a')} from ${cell.q(table)} group by ${cell.q('g')}`;

      it('the probe compiles for the dialect it names', () => {
        expect(probe.dialectName).toBe(cell.dialect);
      });

      it('count(*) is untouched', async () => {
        expect(await probe.compile(table, 'count', undefined)).toEqual({ sql: frame('count(*)'), bindings: [] });
      });

      const expressions = { ...cell.expressions, ...(fill === 'external' ? cell.external : {}) };
      for (const [column, row] of Object.entries(expressions)) {
        it(`${column}: the expression of every function`, async () => {
          for (const [i, fn] of FUNCTIONS.entries()) {
            expect(await probe.compile(table, fn, column), `${fn}(${column})`).toEqual({ sql: frame(row[i]!), bindings: [] });
          }
        });
      }
    });
  }
}
