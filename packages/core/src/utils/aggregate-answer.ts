// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#20889] What an aggregate ANSWERS, and the `'number'` presenter that gives a
 * count or a total its type — defined once, for every face that hands a SQL
 * client's aggregate row to a caller.
 *
 * ## Why it lives here
 *
 * Two faces run an aggregate statement on a SQL client and must present its
 * answer the same way:
 *
 * - `@objectstack/driver-sql`'s native `aggregate()` (#20335), where this rule
 *   was written: `aggregate()` reads {@link AGGREGATE_ANSWER_KIND} to choose
 *   the result columns that take the `'number'` presentation, and
 *   `presentReadValue`'s `'number'` arm is {@link presentAsNumber};
 * - `@objectstack/service-analytics`' native-SQL face
 *   (`NativeSQLStrategy.execute`), which runs its own statement through the
 *   host's raw-SQL bridge — `engine.execute`, or an embedder's own
 *   `executeRawSql` — and so never passes through the driver's `aggregate()`.
 *   On PostgreSQL it answered `count: "2"` under a `fields[]` that declared
 *   `number`.
 *
 * `service-analytics` holds `driver-sql` as a development dependency only — it
 * is multi-driver, and its native path also runs over an embedder's raw SQL —
 * and this is the package both already stand on, the reason `compensatedSum`
 * lives here too. A second transcription is how a face comes to answer its own
 * type again.
 *
 * The table and its docblock below moved here from `driver-sql` unchanged, so
 * they speak of `SqlDriver.aggregate` and `formatOutput` in that driver's
 * voice.
 *
 * ## The arithmetic (#21042, #47904)
 *
 * The same two faces must also ADD the same way, or they answer different
 * numbers for one query before any presenter runs. So the arithmetic lives here
 * too, from `driver-sql`, where it was module-private:
 *
 * - {@link AGGREGATE_ACCUMULATION}: which functions do arithmetic of their own
 *   over which columns;
 * - {@link aggregandColumnClass}: the ONE column-class predicate the policies
 *   read, over the declared shape `{ type, multiple }`;
 * - {@link POSTGRES_BOOLEAN_AGGREGAND_CAST}: the functions a PostgreSQL
 *   boolean aggregand is cast for;
 * - {@link aggregandOperandSql}: what one row hands the function;
 * - {@link aggregateCallSql}: the whole call, which both faces write.
 *
 * `driver-sql` reads its own registries for a column's class (filled by the
 * predicate), and the native-SQL face asks the predicate with the declaration
 * the analytics host already relays (`declaredValueShape`). The stated cost:
 * this package now carries a second piece of dialect SQL text, beside
 * `json-membership-sql.ts`.
 */

import {
  isMultiValueField,
  numericColumnFor,
  NUMERIC_VALUE_TYPES,
  type AggregationFunction,
} from '@objectstack/spec/data';
import { BINARY_SCALE, DECIMAL_STEPS, MAX_DECIMAL_PLACES } from './decimal-steps.js';

/**
 * [#20335] What each declared aggregate function ANSWERS — a derived `number`,
 * or a value OF the aggregated column — and therefore which read presentation
 * {@link SqlDriver.aggregate} gives its result column.
 *
 * - `'number'` — `count`, `count_distinct`, `sum`, `avg`. A count or a total is
 *   a number whatever the column held, and it is presented as one (`'number'`,
 *   the presenter `formatOutput` applies to a numeric field on a `find()` row).
 * - `'column'` — `min`, `max`. The answer is one of the column's own values, so
 *   it takes that column's presentation ({@link SqlDriver.readPresentationKind}),
 *   exactly as before this table existed.
 *
 * Why the `'number'` half needs presenting at all: the SQL client hands a
 * result back as the wire type of the SQL expression, not as the platform's
 * value type. Measured on live PostgreSQL 16.13 and MySQL 8.0.46 through this
 * driver's own connections: node-postgres parses `bigint` (OID 20 — `count`,
 * and `sum` over an integer column) and `numeric` (OID 1700 — `sum` / `avg`
 * over the exact-decimal numeric family, `avg` over an integer column) to
 * STRINGS (`"2"`, `"500.000000000000000000000000000000"`), and mysql2 does the
 * same for `DECIMAL` (`SUM` / `AVG`; its `COUNT` arrives as a number). The
 * engine's rows path (`objectql`'s `in-memory-aggregation.ts`) and SQLite answer
 * numbers for the same query, so `having { n: { $in: [2] } }` kept c1, c2 on
 * those and no group on PostgreSQL's native path.
 *
 * Keyed on the function the query ASKED for, never on whether a value looks
 * numeric, and deliberately not gated by dialect: the presenter only rewrites a
 * STRING, so a client that already answers a number (better-sqlite3, mysql2's
 * `COUNT`) passes through untouched — measured byte-identical on SQLite — and
 * no list of "string-answering dialects" exists to drift.
 *
 * ## The precision policy — one JS number, the loss declared
 *
 * The answer is `Number(text)`: an IEEE-754 double, on every dialect. A `sum` /
 * `avg` over the exact-decimal column (`numeric(65,30)` / `DECIMAL(65,30)`)
 * whose value needs more than a double's ~15-17 significant digits, or an
 * integer at or above 2^53, is ROUNDED to the nearest double — declared, not
 * silent: it is the same bound `formatOutput` already puts on a `find()` read of
 * that column (#16318, `valueSchemaFor`'s `z.number().finite()`, ADR-0104 D1),
 * and the bound the rows path has always had (`toNumber` sums JS doubles). A
 * value-dependent type — a number when it fits, a string when it does not — was
 * rejected: it would reopen this defect for exactly the large totals, where a
 * `having` `$in` or a chart silently stops matching. Only a string `Number()`
 * reads as NaN (PostgreSQL's `numeric` `'NaN'`) is left as written, the
 * presenter's existing rule.
 *
 * A `Record` over `AggregationFunction` on purpose: a function that joins the
 * declared vocabulary without an answer here fails `tsc` rather than reaching a
 * caller unpresented.
 */
export const AGGREGATE_ANSWER_KIND: Readonly<Record<AggregationFunction, 'number' | 'column'>> = {
  count: 'number',
  count_distinct: 'number',
  sum: 'number',
  avg: 'number',
  min: 'column',
  max: 'column',
};

/**
 * [#20335, #20889] The `'number'` presentation: a STRING `Number()` reads as a
 * number becomes that number; every other value — a number, `null`, a boolean,
 * empty or blank text, text `Number()` reads as NaN (PostgreSQL's `numeric`
 * `'NaN'`) — is returned as given.
 *
 * It is the body of `driver-sql`'s `presentReadValue` `'number'` arm, moved
 * here unchanged: the presenter `formatOutput` applies to a declared numeric
 * column on a `find()` row (#16318), and the one {@link AGGREGATE_ANSWER_KIND}
 * names for a count or a total. The answer is one JS double — the precision
 * policy that table's docblock states.
 *
 * ⛔ Ask it by a column's DECLARED meaning — the aggregate function the query
 * asked for, or a column declared numeric — never because a value looks
 * numeric: a text column holding `'007'` is text.
 */
export function presentAsNumber(value: unknown): unknown {
  // Only strings are repaired, exactly as in `formatOutput`: a fresh
  // REAL/INTEGER column already yields a number, and genuinely
  // non-numeric legacy junk is left intact rather than turned into NaN.
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (!Number.isNaN(n)) return n;
  }
  return value;
}

/**
 * [#20387, #47904] Which aggregate functions do arithmetic over fractions, and
 * over which columns. Their answer is the double nearest to the EXACT result:
 *
 * - `'double'`: `avg`, over every declared numeric or boolean aggregand.
 * - `'double-over-fractional'`: `sum`, over a declared column whose values are
 *   fractions (`fractionalNumericFields`: the exact-decimal family and the
 *   driver's `float` alias). A `sum` over an integer-valued column (`rating`,
 *   the `integer` / `int` aliases, a boolean) is the database's exact integer
 *   total as it stands.
 * - `'as-stored'`: `count` / `count_distinct` (a count is an exact integer)
 *   and `min` / `max` (a value OF the column; no arithmetic happens).
 *
 * ## Why exact
 *
 * Every face must answer one number for one query. Until #47904 they agreed on
 * the doubles SQLite adds, so PostgreSQL and MySQL were made to add doubles too
 * and `0.1 + 0.2` answered `0.30000000000000004` everywhere, in a report and in
 * the total a parent stores. The exact sum is the number all of them can reach:
 *
 * - PostgreSQL and MySQL hold the values as decimals (`numeric(65,30)` /
 *   `DECIMAL(65,30)`) and add those ({@link aggregandOperandSql}).
 * - SQLite holds doubles. {@link aggregateCallSql} rounds their sum to the most
 *   decimal places any of the values has: the exact sum has no more, and what
 *   lies beyond is what the doubles added.
 * - `decimalTotal` (`compensated-sum.ts`) is that same rule for what is added
 *   in JavaScript.
 *
 * Where the values need more digits than a double holds (about 16), the last
 * of them may still differ between SQLite and the other two.
 *
 * `avg` has an arm of its own over INTEGER columns too: MySQL rounds a
 * `DECIMAL` average to `div_precision_increment` (4) places (`avg` of 1, 2, 2
 * answered `1.6667`), and PostgreSQL's `numeric` average to 16 digits before
 * the presenter rounds again (`11 / 9` answered `1.2222222222222222`, the
 * nearest double is `1.2222222222222223`). Operands of 30 decimal places give
 * the quotient 30 on both.
 *
 * A `Record` over `AggregationFunction` for the same reason as
 * {@link AGGREGATE_ANSWER_KIND}: a function added to the vocabulary without an
 * answer here fails `tsc`.
 */
export const AGGREGATE_ACCUMULATION: Readonly<
  Record<AggregationFunction, 'double' | 'double-over-fractional' | 'as-stored'>
> = {
  count: 'as-stored',
  count_distinct: 'as-stored',
  sum: 'double-over-fractional',
  avg: 'double',
  min: 'as-stored',
  max: 'as-stored',
};

/**
 * [#21042] The class of an aggregated column, as the operand policies read it:
 *
 * - `'fractional'` — its values are fractions: the exact-decimal members of
 *   `NUMERIC_COLUMN_REPRESENTATION` (`numericColumnFor(type).kind ===
 *   'exact'`: `number`, `currency`, `percent`, `slider`, `progress`,
 *   `summary`) and `driver-sql`'s `float` alias. `sum` accumulates in double
 *   over these ({@link AGGREGATE_ACCUMULATION}).
 * - `'integral'` — its values are integers: `rating`, and `driver-sql`'s
 *   `integer` / `int` aliases (how an introspected `bigint` reaches it). `sum`
 *   keeps the exact total; `avg` accumulates in double.
 * - `'boolean'` — `boolean` / `toggle`. `avg` accumulates in double; on
 *   PostgreSQL every function but the counts casts it to `int` first
 *   ({@link POSTGRES_BOOLEAN_AGGREGAND_CAST}).
 *
 * Every other column — text, a date, a multi-valued (JSON) list, a column with
 * no declaration — is in no class, and every policy leaves it as stored.
 */
export type AggregandColumnClass = 'fractional' | 'integral' | 'boolean';

/**
 * [#20387, #11635, #21042] The ONE column-class predicate the aggregate operand
 * policies read, over a column's declared shape `{ type, multiple }`.
 *
 * It replaces `driver-sql`'s module-private `isFractionalNumericType` and states
 * the classes that driver's registries record for the same declaration: its
 * fractional registry is filled by this predicate, and its numeric and boolean
 * registries hold exactly the other two classes (`driver-sql`'s move proof
 * pins the statements each class emits). SCALAR only: a column whose stored
 * value is a list (`isMultiValueField`, the same question `driver-sql`'s
 * storage asks) is in no class, and a `multiple` flag on a type that cannot be
 * multi-valued changes nothing, as it changes nothing in storage.
 *
 * The three `driver-sql` aliases ride here because the class is the driver's
 * as much as the declaration's: they are not `FieldType`s, and only an
 * introspected (federated) column carries one.
 */
export function aggregandColumnClass(
  shape: { readonly type?: unknown; readonly multiple?: unknown } | null | undefined,
): AggregandColumnClass | undefined {
  const type = shape?.type;
  if (typeof type !== 'string') return undefined;
  if (isMultiValueField({ type, multiple: shape?.multiple === true })) return undefined;
  if (type === 'boolean' || type === 'toggle') return 'boolean';
  if (type === 'float' || numericColumnFor(type)?.kind === 'exact') return 'fractional';
  if (type === 'integer' || type === 'int' || NUMERIC_VALUE_TYPES.has(type)) return 'integral';
  return undefined;
}

/**
 * [#11635] The functions whose BOOLEAN aggregand is cast to `int` on
 * PostgreSQL — the one dialect that stores `Field.boolean` as a real `boolean`
 * column and defines no `sum` / `avg` / `min` / `max` over it (SQLSTATE
 * `42883`, measured on PG 16.13; SQLite stores 0/1 INTEGER and MySQL
 * `tinyint(1)`, so both compute natively). The answers are ruled ([#11152]):
 * all four answer numbers, `sum` / `avg` arithmetic over 1/0 and `min` / `max`
 * the `0` / `1` the cast computes. `count` / `count_distinct` are deliberately
 * NOT cast — `count` is defined over boolean everywhere, and their answers
 * were correct before the cast existed and must not move.
 *
 * A `Record` over `AggregationFunction`, as {@link AGGREGATE_ACCUMULATION}: a
 * function added to the vocabulary without an answer here fails `tsc`.
 */
export const POSTGRES_BOOLEAN_AGGREGAND_CAST: Readonly<Record<AggregationFunction, boolean>> = {
  count: false,
  count_distinct: false,
  sum: true,
  avg: true,
  min: true,
  max: true,
};

/**
 * The SQL dialects the operand policies are stated for: the three a SQL face
 * of the platform emits for, and `'unknown'` — the same four names
 * `driver-sql`'s `SqlDialectName` and the analytics compilers' dialect carry.
 * No policy applies on a dialect nobody named.
 */
export type AggregandSqlDialect = 'sqlite' | 'postgres' | 'mysql' | 'unknown';

/**
 * [#20387] `operand` as the double the SQL client hands `find()`: its text,
 * parsed as a double. The text, because both servers convert a decimal through
 * it anyway, and a binary `real` / `FLOAT` column would widen under a plain
 * cast (`0.1` to `0.10000000149011612`) where the client reads `0.1`. MySQL's
 * `CAST(… AS DOUBLE)` needs 8.0.17 or later.
 *
 * ⛔ For comparing an answer, never for adding: `having` reads it
 * (`driver-sql`'s `sql-driver-aggregate-having.ts`).
 */
export function doubleAccumulationOperand(operand: string, dialect: 'postgres' | 'mysql'): string {
  return dialect === 'postgres'
    ? `cast(cast(${operand} as text) as double precision)`
    : `cast(cast(${operand} as char) as double)`;
}

/**
 * [#47904] `operand` as the exact decimal a `sum` / `avg` adds: its text, parsed
 * as a decimal. The text for the reason {@link doubleAccumulationOperand} gives.
 * MySQL's decimal is the column type the platform gives every fraction; an
 * external `DOUBLE` of 10^35 or more does not fit it.
 */
function exactDecimalOperand(func: AggregationFunction, operand: string, dialect: 'postgres' | 'mysql'): string {
  if (dialect === 'mysql') return `cast(cast(${operand} as char) as decimal(65,30))`;
  const exact = `cast(cast(${operand} as text) as numeric)`;
  // A quotient has as many places as its operands have, and at least 16 digits.
  return func === 'avg' ? `${exact} + 0.${'0'.repeat(30)}` : exact;
}

/** [#20387] Whether `func` does arithmetic of its own over a column of `columnClass` ({@link AGGREGATE_ACCUMULATION}). */
function addsFractions(func: AggregationFunction, columnClass: AggregandColumnClass | undefined): boolean {
  switch (AGGREGATE_ACCUMULATION[func]) {
    case 'double':
      return columnClass !== undefined;
    case 'double-over-fractional':
      return columnClass === 'fractional';
    case 'as-stored':
      return false;
  }
}

/**
 * [#20387, #11635, #21042, #47904] What one row hands an aggregate: `operand`
 * (the column as the caller already spells it: a knex identifier binding, a
 * quoted column), cast to `int` when it is a PostgreSQL boolean aggregand of a
 * function {@link POSTGRES_BOOLEAN_AGGREGAND_CAST} names, and then read as an
 * exact decimal when {@link AGGREGATE_ACCUMULATION} says the function adds
 * fractions over its class, on PostgreSQL or MySQL. Otherwise `operand`,
 * unchanged. A column in no class (`undefined`) is aggregated as stored: the
 * answer a face that cannot read the column's declaration keeps.
 *
 * ⛔ Not enough on SQLite, where the SUM is what needs a rule. A face writes
 * {@link aggregateCallSql}.
 */
export function aggregandOperandSql(
  func: AggregationFunction,
  columnClass: AggregandColumnClass | undefined,
  dialect: AggregandSqlDialect,
  operand: string,
): string {
  const cast = dialect === 'postgres' && columnClass === 'boolean' && POSTGRES_BOOLEAN_AGGREGAND_CAST[func]
    ? `cast(${operand} as int)`
    : operand;
  return addsFractions(func, columnClass) && (dialect === 'postgres' || dialect === 'mysql')
    ? exactDecimalOperand(func, cast, dialect)
    : cast;
}

/**
 * One value per step of {@link DECIMAL_STEPS}: what the finest step `value`
 * needs is worth, as SQLite finds it. `round(x, n)` there prints `x` to `n`
 * places and reads it back, so it equals `x` exactly when `x` is the double of
 * a number with `n` places.
 */
function sqliteDecimalStep(value: string, worth: (step: (typeof DECIMAL_STEPS)[number]) => string, otherwise: string): string {
  const arms = DECIMAL_STEPS.map((step) => `when ${value} = round(${value}, ${step.places}) then ${worth(step)}`);
  return `case when ${value} is null then null ${arms.join(' ')} else ${otherwise} end`;
}

/**
 * [#47904] The whole aggregate both SQL faces write for `func` over a column of
 * `columnClass`. Its answer is the double nearest to the exact result on every
 * dialect ({@link AGGREGATE_ACCUMULATION} says why, and how each gets there).
 *
 * @param call - One plain aggregate over `value`, as the caller spells it: its
 *   case, and the rows a measure's own filter admits. ⚠️ Called more than once
 *   on SQLite, so a filter's bound values stand in the statement more than once.
 */
export function aggregateCallSql(
  func: AggregationFunction,
  columnClass: AggregandColumnClass | undefined,
  dialect: AggregandSqlDialect,
  operand: string,
  call: (func: AggregationFunction, value: string) => string,
): string {
  if (dialect === 'sqlite' && columnClass === 'fractional') {
    if (func === 'sum') {
      const places = sqliteDecimalStep(operand, (step) => String(step.places), String(MAX_DECIMAL_PLACES));
      return `round(${call('sum', operand)}, ${call('max', places)})`;
    }
    if (func === 'avg') {
      // Both sides times the scale, so the quotient is rounded once: `0.3 / 3`
      // answers 0.09999999999999999, `30 / 300` answers 0.1.
      const scale = call('max', sqliteDecimalStep(operand, (step) => `1e${step.places}`, String(BINARY_SCALE)));
      return `round(${call('sum', operand)} * ${scale}) / (${scale} * ${call('count', operand)})`;
    }
  }
  return call(func, aggregandOperandSql(func, columnClass, dialect, operand));
}
