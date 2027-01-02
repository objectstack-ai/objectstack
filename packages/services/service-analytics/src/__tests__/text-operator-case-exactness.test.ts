// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#15684] The case-EXACT text family on this package's three SQL compilers —
 * `NativeSQLStrategy.buildFilterClause` (the query's own `where`),
 * `compileScopedFilterToSql` (`read-scope-sql.ts`, the ADR-0021 D-C read scope)
 * and the `ObjectQLStrategy` echo of that statement.
 *
 * ## The contract, and the defect
 *
 * `FILTER_TEXT_CASES` (#4706 Q2 = A): `$contains` / `$notContains` /
 * `$startsWith` / `$endsWith` are case-SENSITIVE on every backend. All three
 * compilers emitted `col LIKE ? ESCAPE ?` on every dialect, and SQLite's `LIKE`
 * folds ASCII case unconditionally. Measured on sql.js over the shared
 * `FILTER_TEXT_ROWS` fixture before the fix, and asserted here as the control
 * that keeps this suite honest (`the defect, still reachable…` below):
 * `{ name: { $contains: 'acme' } }` answered `['1','2']` — `ACME Corp` AND
 * `acme corp` — where the table says `['2']`.
 *
 * Two of the three make that a wrong chart. The third is a READ SCOPE, where a
 * predicate that ADMITS rows the policy excludes is over-reach (#3948), not a
 * loose filter — the reading `read-scope-sql.ts` already applies to its own
 * LIKE escaping (#5567), applied to its keyword.
 *
 * ## Why the pins are per DIALECT
 *
 * No construct is case-exact AND parseable on all three dialects
 * (`text-match-sql.ts`'s header carries the four measured dead ends), so the
 * dialect is an input — `DatasetScopedStrategyContext.sqlDialect`, answered by
 * the driver that will execute the statement. Three cells are therefore pinned
 * differently, and the difference is stated rather than blurred:
 *
 *   - **sqlite → EXECUTED.** Every assertion below that names row ids ran on
 *     sql.js, the same engine `driver-sqlite-wasm` uses.
 *   - **postgres / no hook → byte-identical text.** `LIKE` is already
 *     case-exact on Postgres, so the pin is that this PR changed nothing there:
 *     the emitted SQL and its params are asserted verbatim against the
 *     pre-#15684 shape.
 *   - **mysql → NOT MEASURED.** The `CAST(… AS BINARY)` arm is asserted as
 *     TEXT only. No MySQL server is provisionable in this container — the same
 *     declared skip `driver-sql`'s own #6518 suite records, not a claimed pass.
 *
 * ## What holds this package's construct table to `driver-sql`'s
 *
 * `service-analytics` depends on no driver, so `textMatchPredicate` cannot be
 * imported (and is module-private, returning knex bindings, besides). The
 * anti-drift mechanism is therefore the one `like-pattern.ts` already uses for
 * the escaping half: the last describe below runs the SAME `FILTER_TEXT_CASES`
 * rows through a real `SqliteWasmDriver` — a devDependency, never a runtime one
 * — on the same engine, and requires the same row sets from both. A third
 * hand-copy of the table anywhere is the thing to refuse.
 *
 * ## What #15684 deliberately did not change, and what #15780 then did
 *
 * As written, this suite pinned `$icontains` (#6520) as a CONTROL: it kept its
 * own construct on every dialect, folding both sides through
 * `asciiLowerSqlExpr`, and the assertion below pinned that its emitted text was
 * untouched by the dialect. The property that control protected is the one that
 * still matters: **the two text families must not collapse onto one path**, or
 * `$contains` gets back the fold #4706 Q2 = A took away from it. The pin was
 * "the fold arm still emits `translate()` on every dialect" only because, while
 * #15684's scope was the case-exact four, dialect-invariance was a cheap
 * PROXY for family-separation — the two happened to coincide.
 *
 * They stopped coinciding. That same `translate()` is a PostgreSQL/Oracle
 * function SQLite does not have (measured: `no such function: translate` on
 * sql.js 1.14.1), so `$icontains` did not merely go unpinned on SQLite — it
 * failed to PARSE there. That was #15780, and closing it moved `$icontains`
 * onto this same per-dialect table with a `fold` flag, which makes its emitted
 * text dialect-DEPENDENT by design. The old assertion could then only be read
 * two ways: as a defect it must go red for, or as a statement of the property,
 * which it no longer is.
 *
 * ⛔ It was therefore neither deleted nor loosened — it was re-aimed at the
 * property itself, pinned DIRECTLY (`$icontains and the case-EXACT family stay
 * two constructs…` below): on each dialect, `$icontains` and `$contains` must
 * compile to DIFFERENT text, and `$contains` must carry no fold.
 *
 * ⛔ That re-aiming is NOT a strict tightening. An earlier revision of this
 * header claimed it was ("more tightly than the proxy ever did"); #15780's
 * contract review measured that claim false, so it is retracted here. What is
 * true has two halves:
 *
 *   - **TIGHTER on family separation.** The re-aimed pin discriminates against
 *     the collapse in BOTH directions, where dialect-invariance only caught
 *     one. Named measured set: the four collapse mutations that review drove —
 *     the fold leaking onto `$contains`, `$contains`' bare construct handed to
 *     `$icontains`, and the two read-scope directions (drop the fold there /
 *     hand it to `$contains` there). This file went red on all four.
 *   - **LOOSER on both-sides folding.** `FOLD_PER_DIALECT` below inspects the
 *     COLUMN side only. So the mutation that folds the column but leaves the
 *     comparand UNFOLDED on the `postgres` / `unknown` arm slips PAST this file
 *     — measured green there, exit 0 and 14 passed — where the pre-#15780
 *     `LIKE translate($1,` pin would have caught it.
 *
 * That second case is held instead by `icontains-dialect-sql.test.ts`, which
 * pins the `postgres` / `unknown` arm's emitted SQL and bound params VERBATIM,
 * and which does go red on that same mutation. ⇒ Across the two files the
 * ratchet is NOT net-weakened; within THIS file alone it is not a strict
 * tightening. ⛔ Neither claim may be restated as "strictly tighter". The row
 * sets that make any of this more than a text comparison are executed in that
 * same suite, which owns the `$icontains` half of the family from here on.
 *
 * Escaping (#5567) is unchanged for every `LIKE` arm; the GLOB arm brings its
 * OWN escaped character class (`*`, `?`, `[`), which is why the second fixture
 * below exists.
 *
 * [#20025] Since the SQLite arm took `driver-sql`'s U+0000-safe constructs,
 * `GLOB` compiles only `$startsWith`; `$contains` / `$notContains` /
 * `$icontains` compile to `instr()` and `$endsWith` to a BLOB byte suffix, all
 * byte-wise and so just as case-exact, and all with nothing to escape. The
 * compiled-text pins below name the construct per operator
 * (`SQLITE_CONSTRUCT`); the U+0000 rows, and their parity with the driver on
 * better-sqlite3 and sql.js, live in `text-match-sqlite-nul.test.ts`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Cube, DriverOptions, FilterCondition } from '@objectstack/spec/data';
import { FILTER_TEXT_CASES, FILTER_TEXT_ROWS } from '@objectstack/spec/data';
import type { AnalyticsQuery } from '@objectstack/spec/contracts';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';

import { NativeSQLStrategy } from '../strategies/native-sql-strategy.js';
import { ObjectQLStrategy } from '../strategies/objectql-strategy.js';
import { compileScopedFilterToSql } from '../read-scope-sql.js';
import type { DatasetScopedStrategyContext } from '../strategies/types.js';
import { normalizeSqlDialect } from '../text-match-sql.js';

/** The four operators #4706 Q2 = A rules case-SENSITIVE. */
const CASE_EXACT_OPS = new Set(['$contains', '$notContains', '$startsWith', '$endsWith']);

/**
 * The shared table's rows that aim a case-EXACT operator at the TEXT column.
 *
 * Taken from `FILTER_TEXT_CASES` rather than restated, so this suite answers the
 * same standard the five drivers answer. The count is asserted below: a row
 * added to the family upstream must reach this face too, not silently widen the
 * filter here.
 */
const NAME_CASE_EXACT = FILTER_TEXT_CASES.filter(
  (c): c is Extract<typeof c, { expected: readonly string[] }> => {
    if (c.expectRejection === true) return false;
    const entries = Object.entries(c.filter as Record<string, unknown>);
    if (entries.length !== 1) return false;
    const [field, predicate] = entries[0];
    if (field !== 'name' || typeof predicate !== 'object' || predicate === null) return false;
    const op = Object.keys(predicate as Record<string, unknown>)[0];
    return CASE_EXACT_OPS.has(op);
  },
);

/**
 * [#20025] The construct the SQLite arm emits for each case-EXACT operator —
 * `driver-sql`'s table since #19999 / #20024: `GLOB` for `$startsWith` (these
 * comparands hold no U+0000), `instr()` for the `contains` pair, the BLOB byte
 * suffix for `$endsWith`. Asserted per operator, which is tighter than the
 * single `/GLOB/` these pins carried while every shape compiled to it.
 */
const SQLITE_CONSTRUCT: Readonly<Record<string, RegExp>> = {
  $startsWith: / GLOB \$\d+/,
  $contains: /instr\([^)]*, \$\d+\) > 0/,
  $notContains: /NOT \(instr\([^)]*, \$\d+\) > 0\)/,
  $endsWith: /coalesce\(substr\(CAST\([^)]* AS BLOB\), -length\(CAST\(\$\d+ AS BLOB\)\)\), CAST\([^)]* AS BLOB\)\) = CAST\(\$\d+ AS BLOB\)/,
};

/** {@link SQLITE_CONSTRUCT}'s entry for a one-field, one-operator filter. */
const sqliteConstructFor = (filter: unknown): RegExp => {
  const predicate = Object.values(filter as Record<string, Record<string, unknown>>)[0];
  return SQLITE_CONSTRUCT[Object.keys(predicate)[0]];
};

const CUBE: Cube = {
  name: 'texts',
  title: 'Texts',
  sql: 'rows',
  measures: { total: { label: 'Total', type: 'count', sql: '*' } },
  dimensions: {
    id: { label: 'Id', type: 'string', sql: 'id' },
    name: { label: 'Name', type: 'string', sql: 'name' },
  },
  public: true,
} as unknown as Cube;

/** A second cube over the GLOB-metacharacter fixture — see `GLOB_ROWS`. */
const GLOB_CUBE: Cube = {
  ...(CUBE as unknown as Record<string, unknown>),
  name: 'globs',
  sql: 'globrows',
} as unknown as Cube;

/**
 * The GLOB metacharacters, each paired with a decoy that differs from it by
 * exactly that character's wildcard reading — the same discipline
 * `FILTER_TEXT_ROWS` applies to `%` and `_`.
 *
 * `FILTER_TEXT_ROWS` cannot carry these: `*`, `?` and `[` are ordinary
 * characters to `LIKE`, so they are meaningless on four of the five drivers
 * that answer that table. They become live the moment a compiler emits `GLOB`,
 * and an unescaped `*` is the same filter bypass an unescaped `%` is under LIKE
 * (#5567) — on a read scope, over-reach.
 */
const GLOB_ROWS = [
  { id: 'g1', name: 'a*b' },
  { id: 'g2', name: 'a?b' },
  { id: 'g3', name: 'a[b' },
  { id: 'g4', name: 'axb' },
  { id: 'g5', name: 'aXb' },
  { id: 'g6', name: 'ab' },
];

const query = (where: unknown, cube = 'texts'): AnalyticsQuery =>
  ({ cube, measures: ['total'], dimensions: ['id'], timezone: 'UTC', where }) as AnalyticsQuery;

/** Point sql.js at the `.wasm` shipped inside its own package (Node-safe). */
async function locateWasm(): Promise<((file: string) => string) | undefined> {
  try {
    const { createRequire } = await import('node:module');
    const require = createRequire(import.meta.url);
    const pkgJsonPath = require.resolve('sql.js/package.json');
    const { dirname, join } = await import('node:path');
    return (file: string) => join(dirname(pkgJsonPath), 'dist', file);
  } catch {
    return undefined;
  }
}

describe('[#15684] the per-dialect construct table', () => {
  it('normalises exactly the dialects it names; everything else is `unknown`', () => {
    // [#31394] `mssql` joined the named set when the table moved to core.
    for (const d of ['sqlite', 'postgres', 'mysql', 'mssql']) expect(normalizeSqlDialect(d), d).toBe(d);
    // "Cannot answer, do not block": an unmodelled name must not pick an arm.
    for (const d of ['oracle', 'unknown', 'SQLite', '']) {
      expect(normalizeSqlDialect(d), d).toBe('unknown');
    }
    expect(normalizeSqlDialect(undefined)).toBe('unknown');
    expect(normalizeSqlDialect(null)).toBe('unknown');
  });

  it('escapes the GLOB metacharacters, and ONLY those — the LIKE class is a different one', () => {
    // [#31394] The escape is core's now (`dialectTextMatchSql`, the table
    // `driver-sql` emits through), so it is read where it lands: the pattern
    // the SQLite arm binds. Only `starts` still takes GLOB (#20025). `]` gets
    // no escape on purpose: every `[` becomes a class that closes itself.
    const bound = (value: string): unknown[] =>
      compileScopedFilterToSql({ name: { $startsWith: value } } as FilterCondition, 't', { dialect: 'sqlite' }).params;
    expect(bound('a*b')).toEqual(['a[*]b*']);
    expect(bound('a?b')).toEqual(['a[?]b*']);
    expect(bound('a[b')).toEqual(['a[[]b*']);
    expect(bound('a]b')).toEqual(['a]b*']);
    // `%`, `_` and `\` are ORDINARY to GLOB — escaping them here would search
    // for a backslash that is not in the data.
    expect(bound('100%')).toEqual(['100%*']);
    expect(bound('a_b')).toEqual(['a_b*']);
    expect(bound('a\\b')).toEqual(['a\\b*']);
  });
});

describe('[#15684] the compiled TEXT, per dialect', () => {
  const ctxFor = (dialect?: string): DatasetScopedStrategyContext =>
    ({
      getCube: (name: string) => (name === 'texts' ? CUBE : undefined),
      queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: true, inMemory: false }),
      ...(dialect ? { sqlDialect: () => dialect } : {}),
    }) as DatasetScopedStrategyContext;

  const nativeSql = async (where: unknown, dialect?: string) =>
    new NativeSQLStrategy().generateSql(query(where), ctxFor(dialect));

  it('postgres, and a host that wired NO hook, keep the pre-#15684 bytes exactly', async () => {
    // The non-regression half. `LIKE` is already case-exact on Postgres, so the
    // correct diff there is no diff at all — asserted verbatim, not by shape.
    for (const dialect of [undefined, 'postgres'] as const) {
      const out = await nativeSql({ name: { $contains: 'acme' } }, dialect);
      expect(out.sql, String(dialect)).toContain('WHERE "name" LIKE $1 ESCAPE $2');
      expect(out.params, String(dialect)).toEqual(['%acme%', '\\']);
    }
    const scope = compileScopedFilterToSql({ name: { $contains: 'acme' } } as FilterCondition, 't');
    expect(scope).toEqual({ sql: '"t"."name" LIKE ? ESCAPE ?', params: ['%acme%', '\\'] });
    expect(
      compileScopedFilterToSql({ name: { $contains: 'acme' } } as FilterCondition, 't', { dialect: 'postgres' }),
    ).toEqual({ sql: '"t"."name" LIKE ? ESCAPE ?', params: ['%acme%', '\\'] });
  });

  it('sqlite compiles GLOB for `$startsWith`, instr() / a BLOB suffix for the rest — no ESCAPE clause', async () => {
    // [#20025] `glob()` cuts the pattern AND the stored value at their first
    // U+0000, so `GLOB` serves only `starts` with a comparand free of U+0000
    // (`driver-sql`'s table since #19999 / #20024). The case exactness this
    // test is about is unchanged: `instr()` and the BLOB comparison are
    // byte-wise, and `text-match-sqlite-nul.test.ts` owns the U+0000 rows.
    const out = await nativeSql({ name: { $contains: 'acme' } }, 'sqlite');
    expect(out.sql).toContain('WHERE instr("name", $1) > 0');
    expect(out.sql).not.toMatch(/ESCAPE| LIKE /);
    expect(out.params).toEqual(['acme']);
    expect(compileScopedFilterToSql({ name: { $contains: 'acme' } } as FilterCondition, 't', { dialect: 'sqlite' }))
      .toEqual({ sql: 'instr("t"."name", ?) > 0', params: ['acme'] });
    // `$notContains` keeps the read scope's NULL-safe escape around the
    // negated construct — the polarity moved, the #5298 rule did not.
    // [ADR-0053 D-D1, amended — #5930 step 4] The escape is the shared
    // lowering's, its one source since this compiler's own wrapper was deleted.
    expect(compileScopedFilterToSql({ name: { $notContains: 'acme' } } as FilterCondition, 't', { dialect: 'sqlite' }))
      .toEqual({ sql: '(("t"."name" IS NULL OR NOT (instr("t"."name", ?) > 0)))', params: ['acme'] });
    const starts = await nativeSql({ name: { $startsWith: 'ACME' } }, 'sqlite');
    expect(starts.sql).toContain('WHERE "name" GLOB $1');
    expect(starts.params).toEqual(['ACME*']);
    const ends = await nativeSql({ name: { $endsWith: 'corp' } }, 'sqlite');
    expect(ends.sql).toContain(
      'WHERE coalesce(substr(CAST("name" AS BLOB), -length(CAST($1 AS BLOB))), CAST("name" AS BLOB)) = CAST($2 AS BLOB)',
    );
    expect(ends.params).toEqual(['corp', 'corp']);
  });

  it('mysql compiles LIKE over CAST(… AS BINARY) — TEXT ONLY, NOT MEASURED on a server', async () => {
    const out = await nativeSql({ name: { $contains: 'acme' } }, 'mysql');
    // [#41875] Identifiers in MySQL's own quote: `"name"` is a string literal there.
    expect(out.sql).toContain('WHERE CAST(`name` AS BINARY) LIKE CAST($1 AS BINARY) ESCAPE $2');
    expect(out.params).toEqual(['%acme%', '\\']);
    expect(compileScopedFilterToSql({ name: { $contains: 'acme' } } as FilterCondition, 't', { dialect: 'mysql' }))
      .toEqual({ sql: 'CAST(`t`.`name` AS BINARY) LIKE CAST(? AS BINARY) ESCAPE ?', params: ['%acme%', '\\'] });
  });

  it('$icontains and the case-EXACT family stay two constructs on EVERY dialect', async () => {
    // [#15684 → #15780] The control, re-aimed. This assertion used to read "the
    // fold arm still emits translate() on every dialect", which was a PROXY for
    // the property below and stopped being one when #15780 gave `$icontains` a
    // per-dialect fold of its own. See this file's header for the full reading.
    //
    // The property is family SEPARATION: `$icontains` folds (#4706 Q1 = A) and
    // `$contains` must not (#4706 Q2 = A). A collapse in EITHER direction reds
    // here — the fold leaking onto `$contains`, or `$contains`' bare construct
    // being handed to `$icontains`.
    for (const dialect of [undefined, 'sqlite', 'postgres', 'mysql'] as const) {
      const icontains = await nativeSql({ name: { $icontains: 'acme' } }, dialect);
      const contains = await nativeSql({ name: { $contains: 'acme' } }, dialect);
      expect(icontains.sql, String(dialect)).not.toBe(contains.sql);
      // `$contains` carries NO fold, in any of the three spellings a fold has.
      expect(contains.sql, String(dialect)).not.toMatch(/translate\(|lower\(|REPLACE\(/);
      // …and `$icontains` carries exactly one of them, per dialect.
      // [#16028] `undefined` (the `unknown` arm) parted company with `postgres`
      // here: it folds with the PORTABLE `REPLACE` chain, because `unknown` is
      // every dialect nothing answered for and `translate()` does not exist on
      // two of them. Each pattern below is discriminating against the other
      // three arms — `REPLACE(name, 'A', 'a')` is the `unknown` chain's
      // innermost call and cannot match MySQL's, whose innermost operand is
      // `CAST(name AS BINARY)`.
      const FOLD_PER_DIALECT: Record<string, RegExp> = {
        undefined: /REPLACE\("name", 'A', 'a'\)/,
        // [#48410] `lower()` under the `"C"` collation, no longer `translate()`.
        postgres: /lower\(\("name"\) COLLATE "C"\)/,
        // [#20025] `instr()` since the SQLite arm left `GLOB` for `contains`.
        sqlite: /instr\(lower\("name"\), lower\(\$1\)\) > 0/,
        mysql: /REPLACE\(CAST\(`name` AS BINARY\), 'A', 'a'\)/,
      };
      expect(icontains.sql, String(dialect)).toMatch(FOLD_PER_DIALECT[String(dialect)]);
    }
    // The read scope, the compiler where the collapse would be an ADR-0021
    // over-reach rather than a wrong chart, holds the same separation.
    const filterOf = (op: '$contains' | '$icontains') =>
      compileScopedFilterToSql({ name: { [op]: 'acme' } } as FilterCondition, 't', { dialect: 'sqlite' });
    expect(filterOf('$icontains').sql).not.toBe(filterOf('$contains').sql);
    expect(filterOf('$contains').sql).not.toMatch(/lower\(/);
  });
});

describe('[#15684] the three compilers, EXECUTED on a real SQLite engine', () => {
  let db: any;
  /** The host that answers the dialect — what the plugin wires from the driver. */
  let sqliteCtx: DatasetScopedStrategyContext;
  /** The same host with no dialect hook: the pre-#15684 compiler, still reachable. */
  let unawareCtx: DatasetScopedStrategyContext;

  const run = (sql: string, params: unknown[]): string[] => {
    const stmt = db.prepare(sql.replace(/\$\d+/g, '?'));
    stmt.bind(params as any[]);
    const rows: Record<string, unknown>[] = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows.map((r) => String(r.id)).sort((a, b) => a.localeCompare(b));
  };

  beforeAll(async () => {
    const mod: any = await import('sql.js');
    const initSqlJs = mod.default ?? mod;
    const locateFile = await locateWasm();
    const SQL = await initSqlJs(locateFile ? { locateFile } : undefined);
    db = new SQL.Database();
    db.run(`CREATE TABLE "rows" ("id" TEXT PRIMARY KEY, "name" TEXT);`);
    const insert = db.prepare(`INSERT INTO "rows" ("id","name") VALUES (?,?)`);
    for (const r of FILTER_TEXT_ROWS) insert.run([r.id, r.name]);
    insert.free();
    db.run(`CREATE TABLE "globrows" ("id" TEXT PRIMARY KEY, "name" TEXT);`);
    const gi = db.prepare(`INSERT INTO "globrows" ("id","name") VALUES (?,?)`);
    for (const r of GLOB_ROWS) gi.run([r.id, r.name]);
    gi.free();

    const base = {
      getCube: (name: string) => (name === 'texts' ? CUBE : name === 'globs' ? GLOB_CUBE : undefined),
      queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: true, inMemory: false }),
    };
    unawareCtx = { ...base } as DatasetScopedStrategyContext;
    sqliteCtx = { ...base, sqlDialect: () => 'sqlite' } as DatasetScopedStrategyContext;
  });

  afterAll(() => {
    db?.close();
  });

  const executedIds = async (where: unknown, ctx: DatasetScopedStrategyContext, cube = 'texts'): Promise<string[]> => {
    const { sql, params } = await new NativeSQLStrategy().generateSql(query(where, cube), ctx);
    return run(sql, params);
  };

  it('the fixture is the shared nine rows, and the case-exact family is six of the table\'s cases', () => {
    expect(run('SELECT "id" FROM "rows"', [])).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
    expect(NAME_CASE_EXACT.map((c) => c.name)).toEqual([
      '$contains treats _ as a literal character too',
      '$contains is case-SENSITIVE — a lower-case comparand misses the upper-case row',
      '$contains is case-SENSITIVE — an upper-case comparand misses the lower-case row',
      '$startsWith is case-SENSITIVE',
      '$endsWith is case-SENSITIVE',
      '$notContains is case-SENSITIVE, and negation does not widen it',
    ]);
  });

  it('NativeSQLStrategy answers the shared table\'s case-exact rows', async () => {
    for (const c of NAME_CASE_EXACT) {
      expect(await executedIds(c.filter, sqliteCtx), c.name).toEqual([...c.expected]);
    }
  });

  it('the READ SCOPE answers them too — the compiler where a wrong row set is over-reach', async () => {
    for (const c of NAME_CASE_EXACT) {
      const scoped = {
        ...sqliteCtx,
        getReadScope: (object: string) => (object === 'rows' ? (c.filter as FilterCondition) : null),
      } as DatasetScopedStrategyContext;
      const { sql, params } = await new NativeSQLStrategy().generateSql(query(undefined), scoped);
      expect(sql, c.name).toMatch(sqliteConstructFor(c.filter));
      expect(sql, c.name).not.toMatch(/ LIKE /);
      expect(run(sql, params), c.name).toEqual([...c.expected]);
    }
  });

  it('the ObjectQL echo prints the statement the native compiler runs', async () => {
    for (const c of NAME_CASE_EXACT) {
      const echoCtx = {
        getCube: sqliteCtx.getCube,
        queryCapabilities: sqliteCtx.queryCapabilities,
        sqlDialect: () => 'sqlite',
      } as DatasetScopedStrategyContext;
      const echo = await new ObjectQLStrategy().generateSql(query(c.filter), echoCtx);
      const native = await new NativeSQLStrategy().generateSql(query(c.filter), sqliteCtx);
      expect(echo.sql, c.name).toMatch(sqliteConstructFor(c.filter));
      expect(echo.sql, c.name).not.toMatch(/ LIKE /);
      // Same predicate, same bound pattern: an echo that prints LIKE while the
      // engine runs the SQLite construct is the #5333 failure this render
      // block exists to stop.
      expect(echo.params, c.name).toEqual(native.params);
      expect(run(echo.sql, echo.params), `echo of ${c.name}`).toEqual([...c.expected]);
    }
  });

  it('the defect, still reachable through a host that answers no dialect — so these pins discriminate', async () => {
    // Before-red, stated as the wrong answer rather than argued: the same query,
    // the same engine, the pre-#15684 compiler.
    expect(await executedIds({ name: { $contains: 'acme' } }, unawareCtx)).toEqual(['1', '2']);
    expect(await executedIds({ name: { $startsWith: 'ACME' } }, unawareCtx)).toEqual(['1', '2']);
    expect(await executedIds({ name: { $endsWith: 'corp' } }, unawareCtx)).toEqual(['1', '2']);
    expect(await executedIds({ name: { $notContains: 'acme' } }, unawareCtx)).toEqual(['3', '4', '5', '6', '7', '8', '9']);
    // …and the same four, case-exact, once the dialect is answered.
    expect(await executedIds({ name: { $contains: 'acme' } }, sqliteCtx)).toEqual(['2']);
    expect(await executedIds({ name: { $startsWith: 'ACME' } }, sqliteCtx)).toEqual(['1']);
    expect(await executedIds({ name: { $endsWith: 'corp' } }, sqliteCtx)).toEqual(['2']);
  });

  it('the LIKE metacharacters stay LITERAL under GLOB — where they are ordinary characters', async () => {
    // #5567's rows, re-run on the new construct. `%` and `_` are not GLOB
    // wildcards, so the escaping that matters here is the absence of the LIKE
    // one: escaping them would search for a backslash that is not in the data.
    expect(await executedIds({ name: { $contains: '100%' } }, sqliteCtx)).toEqual(['5']);
    expect(await executedIds({ name: { $contains: 'a_b' } }, sqliteCtx)).toEqual(['7']);
    expect(await executedIds({ name: { $contains: 'a.b' } }, sqliteCtx)).toEqual(['9']);
    expect(await executedIds({ name: { $endsWith: '% match' } }, sqliteCtx)).toEqual(['5']);
  });

  it('the GLOB metacharacters are escaped — an unescaped `*` is the same bypass an unescaped `%` is', async () => {
    expect(await executedIds({}, sqliteCtx, 'globs')).toEqual(['g1', 'g2', 'g3', 'g4', 'g5', 'g6']);
    // Unescaped, `*a*b*` matches all six; `*a?b*` matches five; `*a[b*` is an
    // unclosed class. Each exact set is therefore a real discrimination.
    expect(await executedIds({ name: { $contains: 'a*b' } }, sqliteCtx, 'globs')).toEqual(['g1']);
    expect(await executedIds({ name: { $contains: 'a?b' } }, sqliteCtx, 'globs')).toEqual(['g2']);
    expect(await executedIds({ name: { $contains: 'a[b' } }, sqliteCtx, 'globs')).toEqual(['g3']);
    expect(await executedIds({ name: { $startsWith: 'a*' } }, sqliteCtx, 'globs')).toEqual(['g1']);
    expect(await executedIds({ name: { $endsWith: '*b' } }, sqliteCtx, 'globs')).toEqual(['g1']);
    // …and case exactness holds on this fixture too.
    expect(await executedIds({ name: { $contains: 'axb' } }, sqliteCtx, 'globs')).toEqual(['g4']);
    expect(await executedIds({ name: { $notContains: 'axb' } }, sqliteCtx, 'globs')).toEqual(['g1', 'g2', 'g3', 'g5', 'g6']);
  });
});

/**
 * The anti-drift pin: this package's construct table against the DRIVER's, run
 * rather than compared.
 *
 * `driver-sqlite-wasm` inherits `driver-sql`'s compiler, so its answers are
 * `textMatchPredicate`'s answers on the engine this container can run. Both
 * faces are handed the same table and must return the same rows — which is what
 * makes "the same construct table, re-emitted through this package's
 * placeholder plumbing" a checkable claim rather than a comment.
 */
describe('[#15684] this package and driver-sql answer the shared table alike on SQLite', () => {
  let driver: SqliteWasmDriver;
  const BYPASS: DriverOptions = { bypassTenantAudit: true };

  beforeAll(async () => {
    driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.initObjects([{ name: 'txt', fields: { name: { type: 'string' }, score: { type: 'number' } } }]);
    for (const row of FILTER_TEXT_ROWS) await driver.create('txt', { ...row }, BYPASS);
  });

  afterAll(async () => {
    await driver.disconnect();
  });

  it('every case-exact row: same ids from the driver and from this package\'s compilers', async () => {
    for (const c of NAME_CASE_EXACT) {
      const rows = await driver.find('txt', { where: c.filter as FilterCondition }, BYPASS);
      const driverIds = rows.map((r) => String(r.id)).sort((a, b) => a.localeCompare(b));
      expect(driverIds, `driver: ${c.name}`).toEqual([...c.expected]);
    }
  });
});
