// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The DRIVER axis of the shared conformance matrices (ADR-0053 D-A3: the matrix
 * is `driver {SQLite, Postgres at minimum}` × …), plus the SERVER-TIMEZONE axis
 * D-B3 added to it — one definition of "which backends does a matrix consumer
 * run on, and what makes that run non-vacuous", so every consumer spells it the
 * same way instead of hard-coding `client: 'better-sqlite3'` (#4245).
 *
 * Why this exists as a helper rather than a literal per suite: a hard-coded
 * client is invisible. `sql-driver-temporal-conformance.test.ts` carried four of
 * them while its own head note claimed it ran "against real Postgres and MySQL
 * too" — declared ≠ enforced, and the ADR's `Postgres at minimum` never
 * executed for the matrix at all. A cell list you have to *opt out of* fails
 * loudly the moment a new sweep forgets a dialect.
 *
 * ## The non-vacuity contract
 *
 * A live cell proves nothing unless the three clocks actually disagree, which is
 * exactly the configuration D-B2 measured the dialect divergence under:
 *
 *   - the SERVER's timezone (CI: PG `Asia/Shanghai`, MySQL `+08:00`),
 *   - the PROCESS's timezone (CI: `TZ=America/New_York`),
 *   - UTC, which is what the canon says every stored instant and every comparand
 *     denotes.
 *
 * {@link assertThreeWayZoneSkew} asserts all three are pairwise different. On a
 * UTC server, or a UTC process, the identical answers a green matrix reports are
 * answers no timezone could have perturbed — a pass that means nothing. The
 * guard turns that into a red with the fix in the message.
 *
 * ## Skips are visible, and can be made fatal
 *
 * Without `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` a live cell is reported
 * as a named SKIP (never a silent pass). A runner that *knows* it provisioned
 * the servers — the `Temporal Conformance (live PG + MySQL)` CI job — sets
 * `OS_EXPECT_LIVE_DIALECT_MATRIX=1`, which turns a missing URL into a failure:
 * without it, dropping the `env:` block from that job would silently return the
 * whole matrix to SQLite-only coverage and stay green, which is the same
 * vacuous-pass hole the job's own process-zone assertion closes.
 *
 * Test-only: not exported from `index.ts`.
 */

import { describe, expect, it } from 'vitest';
import { getCurrentSuite } from 'vitest/suite';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SqlDriver, SqlDriverConfig } from './sql-driver.js';

/** The dialects `driver-sql` speaks that the matrices are run across. */
export type DialectId = 'sqlite' | 'pg' | 'mysql';

export interface DialectCell {
  id: DialectId;
  /** Human label, used in suite names. */
  label: string;
  /** The env var that provisions this cell — `null` for the embedded SQLite one. */
  env: string | null;
  /** Provisioned connection string, when this cell needs one. */
  url?: string;
  /** Can this cell run right now? (SQLite always can.) */
  available: boolean;
  /** Does the cell talk to a separate server that carries its own timezone? */
  live: boolean;
  /**
   * Can rows in a PRE-canonical storage form still exist on this dialect — i.e.
   * does the driver keep a read-side repair for them?
   *
   * SQLite only, and not by convention: SQLite has no temporal type, so a
   * pre-#3912/#3994 database really does hold INTEGER epoch ms next to
   * zone-naive TEXT in one column, and `needsLegacyDatetimeRepair` /
   * `needsLegacyTimeRepair` gate the repair on `isSqlite`. Postgres and MySQL
   * store a real `timestamptz` / `DATETIME(3)` / `TIME(3)`, so their rows are
   * already one shape and there is nothing on disk to repair — see
   * `backfillCanonicalDatetimes`, which says exactly this and returns early.
   *
   * This flag is what a legacy sweep selects cells by, and consumers must ASSERT
   * the driver agrees with it (see `LegacyStorageDriver.legacyDatetimeRepairApplies`)
   * rather than trusting the constant — otherwise it decays into the same
   * unverified claim the hard-coded client was.
   */
  hasLegacyStorageForm: boolean;
  /** Fresh driver config for this cell. */
  config(): SqlDriverConfig;
}

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const MYSQL_URL = process.env.OS_TEST_MYSQL_URL;

/**
 * `1` when the runner has provisioned the live servers and a missing URL is
 * therefore a defect in the runner, not a developer running without Docker.
 */
export const EXPECT_LIVE_DIALECTS = process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1';

// ── Per-FILE schema isolation (#9350) ────────────────────────────────────────
//
// Every live cell used to hand back the same connection string, so all ~14
// live-matrix files in this package shared ONE conformance database: one
// `public` schema on Postgres, one `conformance` database on MySQL. Measured on
// a real Postgres 16 before this change, a run of the live-PG files left exactly
// one schema behind — `public`, holding `_objectstack_sequences`, the driver's
// internal auto-number counter table that EVERY file's autonumber path
// lazily creates (`hasTable` → `createTable`, a check-then-act pair) and writes
// rows into. Vitest runs those files in parallel workers, so that shared table
// is created, migrated (`_objectstack_sequences__rebuild`, a drop+rename) and
// written concurrently by files that know nothing about each other.
//
// The isolation is per FILE rather than per suite or per worker because a file
// is the unit vitest parallelises: two suites in one file never run at the same
// time, two files can always be running at once, and a worker is recycled
// across files so its identity outlives the isolation it would provide.
//
// ## The name derives from the FILE, and cannot be given a shared value
//
// {@link currentLiveSchema} reads vitest's own `testPath` — the caller passes
// nothing, so there is no parameter a copy-paste can carry over from the file
// it was copied from, and no constant a consumer can point two files at. That
// is the property `live-dialect-matrix.isolation.test.ts` asserts, and it is
// asserted structurally: distinct file paths map to distinct names, over the
// real list of live files in this package.
//
// ⛔ Note what this is NOT: no test is skipped, quarantined, retried or given a
// larger budget, and no assertion changed. Isolation removes contention; it
// does not accommodate it.

/** Prefix every per-file schema/database carries, so a leftover is identifiable. */
export const LIVE_SCHEMA_PREFIX = 'os_lv_';

/**
 * The per-file schema (Postgres) / database (MySQL — the same concept there)
 * for one test file, named by its repo-relative path.
 *
 * Pure and deterministic, so the isolation test can assert distinctness over the
 * real file list without a server. The shape is
 * `os_lv_<slug>_<12 hex of sha256(path)>`:
 *
 *  - the SLUG is readable, so an operator looking at `\dn` or `show databases`
 *    can tell which file owns a leftover;
 *  - the HASH is what carries uniqueness. The slug is truncated to keep the
 *    whole name inside the SHORTER of the two dialect limits (Postgres
 *    truncates an identifier over 63 bytes SILENTLY, which would turn two long
 *    file names back into one shared schema — the exact failure this removes),
 *    and a truncated slug is not injective. The hash is taken over the FULL
 *    path, so two files that truncate to the same slug still differ.
 *
 * `[a-z0-9_]` only, asserted below rather than assumed: the name is
 * interpolated into DDL, and a name that can only be those characters cannot
 * carry a quote out of a file name.
 */
export function liveSchemaNameFor(testFileKey: string): string {
  const key = testFileKey.replace(/\\/g, '/');
  const slug = basename(key)
    .replace(/\.test\.tsx?$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 34);
  const hash = createHash('sha256').update(key).digest('hex').slice(0, 12);
  const name = `${LIVE_SCHEMA_PREFIX}${slug}_${hash}`;
  if (!/^[a-z][a-z0-9_]*$/.test(name) || name.length > 63) {
    throw new Error(
      `live-dialect isolation: derived an unusable schema name ${JSON.stringify(name)} from ` +
        `${JSON.stringify(testFileKey)} — it must match /^[a-z][a-z0-9_]*$/ and fit Postgres' ` +
        `63-byte identifier limit.`,
    );
  }
  return name;
}

/** Memoised so the walk below runs once per file, not once per connection. */
const REPO_RELATIVE_CACHE = new Map<string, string>();

/**
 * An absolute test path reduced to something stable across machines: the path
 * relative to the workspace root (the nearest ancestor holding
 * `pnpm-workspace.yaml`).
 *
 * The absolute path would work for isolation — it differs per file either way —
 * but it also differs per checkout, so the same file would get a different
 * schema in a worktree than in CI and the isolation test could not pin a name.
 */
function repoRelativeTestPath(absolutePath: string): string {
  const cached = REPO_RELATIVE_CACHE.get(absolutePath);
  if (cached !== undefined) return cached;
  let dir = dirname(absolutePath);
  let relative = basename(absolutePath);
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) {
      relative = absolutePath.slice(dir.length + 1);
      break;
    }
    const parent = dirname(dir);
    if (parent === dir) break; // reached the filesystem root: fall back to the basename
    dir = parent;
  }
  REPO_RELATIVE_CACHE.set(absolutePath, relative);
  return relative;
}

/**
 * The schema/database the CURRENT test file owns.
 *
 * Takes no argument on purpose. A parameter is the one thing a consumer could
 * get wrong — two files given the same literal are back to sharing a database,
 * and nothing about the call site would look wrong. `testPath` is vitest's own
 * per-file fact, measured available at module scope as well as inside a test
 * (vitest 4.1), so the derivation cannot be pointed anywhere else.
 *
 * Absent `testPath` is a hard error rather than a fallback: the fallback would
 * be a shared name, which is the defect.
 */
export function currentLiveSchema(): string {
  const testPath = expect.getState().testPath;
  if (!testPath) {
    throw new Error(
      'live-dialect isolation: vitest reported no testPath, so this live connection ' +
        'cannot be given a per-file schema and would fall back to sharing one database with ' +
        'every other live file — the contention this removed. Build live connections from a ' +
        'test file, through DIALECT_CELLS[].config().',
    );
  }
  return liveSchemaNameFor(repoRelativeTestPath(testPath));
}

/**
 * The same MySQL URL, pointed at the file's own database.
 *
 * The database is named in the CONNECTION, not switched afterwards with `use`,
 * and that distinction is the whole defect this replaced. Measured on a live
 * server: with `use` the SESSION moves, but knex's `client.database()` keeps
 * returning the URL's database, and knex binds THAT into `columnInfo`
 * (`mysql-querycompiler.js`: `table_schema = ?` from `this.client.database()`).
 * So DDL executed in the per-file database while the column read answered from
 * `conformance` — the driver saw an empty column set for a fully populated
 * table and emitted `alter table ... add label`, which the server rejected with
 * *Duplicate column name*. Naming the database in the URL keeps the two halves
 * the same value by construction; there is no second place to disagree.
 *
 * Consequence, and the reason {@link liveSchemaLedger} and the globalSetup
 * exist: connecting to a database that does not exist fails at the handshake,
 * so the databases must be created BEFORE any pool opens.
 */
export function mysqlUrlForSchema(url: string, schema: string): string {
  const u = new URL(url);
  u.pathname = `/${schema}`;
  return u.toString();
}

/** Repo-relative prefix of this package's `src` — the key the ledger hashes. */
const PACKAGE_SRC_PREFIX = 'packages/drivers/driver-sql/src/';

/**
 * Every test file in this package, paired with the schema it owns.
 *
 * ONE derivation, read off disk, shared by the three things that must agree:
 * the globalSetup that CREATES the schemas, the cells that CONNECT to them, and
 * `live-dialect-matrix.isolation.test.ts` which asserts they are DISTINCT.
 * Three hand-kept lists would be three chances for a new live file to be handed
 * a connection to a database nobody created — and on MySQL that is a handshake
 * failure, not a silent fallback.
 */
export function liveSchemaLedger(): { file: string; schema: string }[] {
  const dir = fileURLToPath(new URL('.', import.meta.url));
  return readdirSync(dir)
    .filter((f) => f.endsWith('.test.ts'))
    .sort()
    .map((f) => ({ file: f, schema: liveSchemaNameFor(`${PACKAGE_SRC_PREFIX}${f}`) }));
}

/**
 * Every cell of the driver axis, available or not — a consumer iterates the
 * whole list so an unprovisioned dialect is *reported*, not omitted.
 */
export const DIALECT_CELLS: readonly DialectCell[] = [
  {
    id: 'sqlite',
    label: 'sqlite',
    env: null,
    available: true,
    live: false,
    hasLegacyStorageForm: true,
    config: () => ({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
    }),
  },
  {
    id: 'pg',
    label: 'live postgres',
    env: 'OS_TEST_POSTGRES_URL',
    url: PG_URL,
    available: !!PG_URL,
    live: true,
    hasLegacyStorageForm: false,
    config: () => ({
      client: 'pg',
      connection: PG_URL,
      // knex issues `set search_path` from this on every pooled connection and
      // qualifies its own DDL with it, so a suite's raw SQL lands there too. The
      // schema itself is created by the globalSetup, before any pool opens.
      searchPath: [currentLiveSchema()],
    }),
  },
  {
    id: 'mysql',
    label: 'live mysql',
    env: 'OS_TEST_MYSQL_URL',
    url: MYSQL_URL,
    available: !!MYSQL_URL,
    live: true,
    hasLegacyStorageForm: false,
    config: () => ({
      client: 'mysql2',
      // A URL STRING deliberately: the driver's own connect handling — the UTC
      // session pin of #3942 and the connect bound of #3769 — keys off that
      // shape, and a hand-built connection object would quietly opt out of both.
      connection: mysqlUrlForSchema(MYSQL_URL!, currentLiveSchema()),
    }),
  },
] as const;

/** The live cells only — the ones the server-timezone axis applies to. */
export const LIVE_DIALECT_CELLS = DIALECT_CELLS.filter((c) => c.live);

/**
 * One cell by id — the entry point for a suite that is about ONE dialect and so
 * has no matrix to iterate (`sql-driver-datetime-mysql-storage.test.ts` is only
 * ever about MySQL).
 *
 * It exists so those suites stop reading `process.env.OS_TEST_*_URL` and
 * building `{ client, connection }` by hand. That hand-rolled pair is what put
 * every one of them in the SAME database: the env var is one value for the whole
 * process, and a config built from it carries no per-file isolation. Going
 * through the cell means `config()` — and therefore {@link currentLiveSchema} —
 * is the only way to reach a live server, which is what
 * `live-dialect-matrix.isolation.test.ts` enforces for this package.
 */
export function dialectCell(id: DialectId): DialectCell {
  const cell = DIALECT_CELLS.find((c) => c.id === id);
  if (!cell) throw new Error(`no dialect cell for ${id}`);
  return cell;
}

/** The MySQL cell. `.url` is the provisioned URL (or `undefined`) for `skipIf`. */
export const MYSQL_CELL = dialectCell('mysql');

/** The Postgres cell. `.url` is the provisioned URL (or `undefined`) for `skipIf`. */
export const PG_CELL = dialectCell('pg');

// ── The FEDERATION cell: SQL Server (#31327) ─────────────────────────────────
//
// Not a member of {@link DIALECT_CELLS}, and deliberately so. Every consumer of
// that list builds its fixture with `initObjects` — a MANAGED table — and the
// `mssql` client is federation-only: the driver refuses to emit managed DDL on
// it. Adding it there would turn every managed matrix red for a reason that is
// the contract, not a defect. The SQL Server cell runs the shared case-sets the
// way a federated datasource meets them instead: over tables created by raw
// DDL and bound with `registerExternalObject`
// (`sql-driver-mssql-federation-conformance.test.ts`).
//
// Opt-in, like the other live cells: `OS_TEST_MSSQL_URL`, spelled
// `mssql://user:password@host:port/database?encrypt=false&trustServerCertificate=true`.
// Unset, the cell is a named SKIP; under `OS_EXPECT_MSSQL_FEDERATION=1` (a
// runner that provisioned the server) it is a named failure instead. No CI job
// provisions it today, so a green CI run says nothing about SQL Server — the
// coverage reporter prints that line.

const MSSQL_URL = process.env.OS_TEST_MSSQL_URL;

/** `1` when the runner provisioned SQL Server and a missing URL is a runner defect. */
export const EXPECT_MSSQL_FEDERATION = process.env.OS_EXPECT_MSSQL_FEDERATION === '1';

/**
 * `mssql://user:password@host:port/database?encrypt=…&trustServerCertificate=…`
 * → the knex `mssql` (tedious) connection object. tedious reads no URL, which
 * is also why the spec's `mssql` config refuses one; this parser exists for
 * the test env var only.
 */
export function mssqlConnectionFromUrl(url: string): Record<string, unknown> {
  const u = new URL(url);
  const flag = (name: string, fallback: boolean): boolean => {
    const v = u.searchParams.get(name);
    return v === null ? fallback : v === 'true' || v === '1';
  };
  return {
    server: u.hostname,
    port: u.port ? Number(u.port) : 1433,
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.replace(/^\//, '')) || 'master',
    options: {
      encrypt: flag('encrypt', false),
      trustServerCertificate: flag('trustServerCertificate', true),
    },
  };
}

/** The SQL Server federation cell — see the block above for why it stands apart. */
export const MSSQL_FEDERATION_CELL = {
  id: 'mssql' as const,
  label: 'live sql server (federation)',
  env: 'OS_TEST_MSSQL_URL',
  url: MSSQL_URL,
  available: !!MSSQL_URL,
  config: (): SqlDriverConfig => ({
    client: 'mssql',
    connection: mssqlConnectionFromUrl(MSSQL_URL!) as any,
    schemaMode: 'external',
  }),
};

/**
 * Declare a cell nobody provisioned: REPORTED, never omitted.
 *
 * A named skip locally (so `it was not run` is readable in the output), a
 * failure under `OS_EXPECT_LIVE_DIALECT_MATRIX=1` — which is what stops the
 * `Temporal Conformance (live PG + MySQL)` job from quietly degrading to
 * SQLite-only coverage if its `env:` block is ever dropped.
 *
 * Lives here rather than in each consumer for the same reason `DIALECT_CELLS`
 * does: a guard copy-pasted per suite is a guard that can weaken in one copy
 * and nowhere else — and "the matrix silently found zero cells and reported
 * OK" is the failure #4646 already paid for once.
 *
 * @param matrix which matrix this cell belongs to, e.g. `temporal conformance`
 *   — it names both the suite and the failure message.
 */
export function declareUnprovisionedCell(cell: DialectCell | FederationDialectCell, matrix: string): void {
  // [#31328] A federation cell answers to its OWN expectation flag: the job
  // that provisions Postgres and MySQL does not provision Oracle, so
  // `OS_EXPECT_LIVE_DIALECT_MATRIX=1` must not turn the Oracle cell red there.
  const expected = 'expectEnv' in cell ? process.env[cell.expectEnv] === '1' : EXPECT_LIVE_DIALECTS;
  const flag = 'expectEnv' in cell ? cell.expectEnv : 'OS_EXPECT_LIVE_DIALECT_MATRIX';
  describe(`sql-driver — ${matrix} matrix (${cell.label})`, () => {
    it.skipIf(!expected)(
      `is provisioned — set ${cell.env} to run this cell of the D-A3 driver axis`,
      () => {
        expect.fail(
          'expectEnv' in cell
            ? `${cell.env} is unset while ${flag}=1: this runner declared it provisions the ` +
                `${cell.label} cell of the ${matrix} matrix, so it must not be skipped.`
            : `${cell.env} is unset while OS_EXPECT_LIVE_DIALECT_MATRIX=1: this runner declared it ` +
                `provisions live Postgres and MySQL, so the ${cell.label} cell of the ${matrix} ` +
                `matrix must not be skipped (ADR-0053 D-A3 "Postgres at minimum").`,
        );
      },
    );
  });
}

/**
 * [#16434] The per-test budget a LIVE cell runs under — the one the matrix was
 * missing, and the reason a merge-queue build dequeued an unrelated PR.
 *
 * ## Why a live cell needs its own budget at all
 *
 * When this was written the package ran on vitest's own default, so every cell inherited
 * 5000 ms — the SQLite cell, which does no I/O, and the live cells, which talk
 * to a separate server over a socket. Measured against a live Postgres 16.13
 * and a live MySQL 8.0.46 in ONE run, on the cell that actually timed out:
 * `sql-driver-11224-update-stamp-precision.test.ts` §2 on live mysql (six
 * rounds of create → read → update → a server-side cursor comparison, so 24
 * live round-trips in one test body):
 *
 * ```
 *   §2               idle loop    loop held by a re-scheduling 12 ms hog (8 on 4 CPUs)
 *   sqlite              21 ms                                            24 ms
 *   live postgres       50 ms                                            50 ms
 *   live mysql          64 ms                                           121 ms
 * ```
 *
 * ⚠️ Read what that does NOT license, in three directions.
 *
 *  - It does not derive this number, and cannot. The queue build that dequeued
 *    PR #16430 spent MORE than 5000 ms in that same live-mysql body — 40x to
 *    75x the figures above. A budget written as "measured cost times a margin"
 *    would have landed in the low hundreds of milliseconds and been wrong by
 *    two orders of magnitude. What the measurement establishes is the opposite:
 *    the cost of the WORK is not what sets this bound, so the bound is derived
 *    from what it has to sit BETWEEN instead.
 *  - It is not the cost of live cells in general. This file is one of the
 *    heavier ones; `sql-driver-12998-shadow-null-safe-key.test.ts`'s live cells
 *    were measured on this same container at 248 ms for the slowest of them.
 *    ⛔ Nothing here claims any live cell is normally near this ceiling.
 *  - The numbers above are ONE world. Earlier readings taken on this container
 *    with only `OS_TEST_POSTGRES_URL` set are not comparable with them: the box
 *    and the cell population both differ. Whole-row comparisons only.
 *
 * ## The two bounds it sits between, both read off the code it guards
 *
 * FLOOR — the driver's own longest LEGAL wait for one connection. `SqlDriver`
 * bounds every live connection itself: a per-dialect connect timeout of
 * 10_000 ms and a deliberately looser `pool.createTimeoutMillis` backstop of
 * 15_000 ms ("The two bounds must not be equal. They race, and knex wins a
 * tie", `withConnectBound`). Any live round-trip may have to acquire a pooled
 * connection, so 15_000 ms is a wait the driver is ENTITLED to inside a test
 * body. A budget at or below it pre-empts the driver's own envelope: vitest
 * kills the test with `Test timed out in Nms` while the driver was still inside
 * a legal wait, and the accurate message the black-hole test pins (`timeout
 * expired` from pg, `connect ETIMEDOUT` from mysql2) never prints.
 * ⇒ the budget must be strictly ABOVE 15_000 ms.
 * ⭐ Note where that leaves the status quo: 5000 ms is below even the 10_000 ms
 * dialect connect bound, so an unbudgeted live cell could never report a
 * connect fault at all — vitest always won that race.
 *
 * CEILING — the stall guard the live job wraps this suite in
 * (`run-with-stall-guard.mjs --stall-minutes 10`, ci.yml). A per-test budget at
 * or above ten minutes of silence never fires first: the guard kills the
 * process group and reports an unattributed stall, losing WHICH test hung.
 * ⇒ the budget must be well BELOW 600_000 ms.
 *
 * ## The point inside that corridor, stated as a choice rather than a measurement
 *
 * Nothing in the corridor (15_000, 600_000) is distinguishable by measurement,
 * so the value is fixed by this package's OWN existing answer for live-touching
 * sites: 60 explicit `60_000` budgets across 22 files — #13688 and its sweep
 * #13902 put them on live test BODIES, #14213 and commit 6392b9c2b on the hooks that pay
 * a live connect. Adopting it leaves the live matrix with ONE live budget
 * instead of two, so a red at 60_000 ms is unambiguous about which bound it hit.
 *
 * ⭐ That convention states its own reasoning, and states its own limit —
 * `sql-driver-12998-shadow-null-safe-key.test.ts`, on the four budgets #13902
 * gave it: "Sized like this package's siblings — 60_000 is 7 of its 9 explicit
 * budgets — and NOT an assertion that these tests are normally anywhere near
 * that slow." So the precedent picked the value by convention and said so; what
 * it never had is a CORRIDOR the value must lie in. That is what this constant
 * adds, and it is the half that is derived. ⛔ It is NOT `driver-mongodb`'s 30_000 carried over
 * by analogy — that is that package's number, and this one is this package's.
 *
 * It clears the derived floor by 4x — arithmetically, room for four
 * full-length pool creations inside one test body before the budget could
 * pre-empt the driver — and sits an order of magnitude under the derived
 * ceiling. `live-dialect-matrix.budget.test.ts` pins both inequalities
 * against the bound the driver ACTUALLY installs, read off a constructed
 * connection rather than copied here, so the two halves cannot drift apart in
 * silence.
 */
export const LIVE_CELL_TIMEOUT_MS = 60_000;

/**
 * Run a cell EITHER WAY — measured when it is provisioned, declared un-run when
 * it is not — with no third outcome available to the caller.
 *
 * ## The hole this closes, which is not the one `declareUnprovisionedCell` closes
 *
 * That guard makes an UNPROVISIONED cell visible. It says nothing about the
 * provisioned case, and a consumer that writes only half the pair —
 *
 * ```ts
 * if (!MYSQL_CELL.available) declareUnprovisionedCell(MYSQL_CELL, '…');
 * //  ^ no else: when the URL IS set, nothing is declared and nothing is run
 * ```
 *
 * — inverts the whole design. Measured on this file's own MySQL cell (#8592):
 * under Test Core (`OS_TEST_MYSQL_URL` absent) it announced itself as un-run,
 * and under `Temporal Conformance (live PG + MySQL)` — the one job with a live
 * MySQL 8.0 attached — it declared nothing and measured nothing. **The
 * declaration disappeared exactly when the capability to measure appeared**, and
 * `OS_EXPECT_LIVE_DIALECT_MATRIX=1` could not catch it because a cell that
 * emits no suite at all is not a skip.
 *
 * So the fix is a TOTAL function rather than a louder warning: `measure` is a
 * required parameter, so the one-way form above does not typecheck. A consumer
 * can still hand-roll `if (!cell.available) … else …` (six of them do, inside a
 * `for … continue` loop, and those are two-way already) — what it can no longer
 * do is ask for the un-run declaration WITHOUT saying what running would mean.
 *
 * @param matrix which matrix this cell belongs to — names the suite and the
 *   failure message, exactly as in {@link declareUnprovisionedCell}.
 * @param measure declares the suites for a cell that CAN run right now.
 */
export function declareDialectCell<C extends DialectCell | FederationDialectCell = DialectCell>(
  cell: C,
  matrix: string,
  measure: (cell: C) => void,
): void {
  if (!cell.available) {
    declareUnprovisionedCell(cell, matrix);
    return;
  }
  // [#16434] LIVE cells only — the budget is applied HERE, at the one seam
  // every matrix consumer already goes through, rather than at each `it` in the
  // 40 files that call this. Same argument the rest of this module makes: a
  // guard copy-pasted per suite is a guard that can weaken in one copy and
  // nowhere else, and a new live file would arrive without it.
  //
  // Stated here and not left to the package's default. That default is the shared
  // one of `withSharedTestLimits` (#47099) and is chosen for no driver bound: it may
  // move below the FLOOR above without anyone looking at this package. It also has
  // no cell-level discrimination. A SQLite cell that gets slow no longer fails at
  // 5 s; it prints a `[slow-wait]` line instead.
  //
  // A suite-level `timeout` cascades to the tests the consumer's own describes
  // declare, and an explicit per-`it` third argument still wins over it — both
  // asserted in `live-dialect-matrix.budget.test.ts`, so the 62 explicit
  // budgets already in this package (60 x 60_000, one 40_000, one 120_000)
  // keep the value their own site chose.
  if (!cell.live) {
    measure(cell);
    return;
  }
  installLiveCellHookBudget();
  describe(`live cell budget (${LIVE_CELL_TIMEOUT_MS} ms)`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
    const budgetSuite = getCurrentSuite().suite;
    if (budgetSuite) LIVE_CELL_SUITES.add(budgetSuite);
    measure(cell);
  });
}

// ── The same budget for HOOKS in a live cell ────────────────────────────────
//
// The suite option above reaches TESTS only. A hook — `beforeAll`, `afterAll`,
// `beforeEach`, `afterEach` — takes no suite option at all: vitest 4 resolves an
// argument-less hook's timeout ONCE, when the hook is REGISTERED, by reading
// `runner.config.hookTimeout` (`getDefaultHookTimeout()` in `@vitest/runner`),
// and closes over the number. So a hook doing live DDL in a live cell ran under
// vitest's 10_000 ms hook default while the tests beside it had 60_000 ms, and timed
// out on a loaded runner (`Error: Hook timed out in 10000ms`).
//
// Two things rule out the obvious routes:
//
//  - the package's `hookTimeout` is the shared default, which the comment above
//    declines to lean on for tests either;
//  - `vi.setConfig({ hookTimeout })` around `measure(cell)` would miss most of
//    them: vitest collects a nested `describe`'s body AFTER its parent's factory
//    returns, so the consumer's own describes — where nearly every hook lives —
//    register their hooks after any restore written here has already run.
//
// So the default is made to answer by WHERE the hook is being registered:
// `hookTimeout` on the runner's config becomes an accessor that returns
// LIVE_CELL_TIMEOUT_MS while the suite collecting right now sits inside a
// live-cell budget suite (an ancestor walk, so every nested describe, at any
// depth and whenever it is collected, is covered), and the runner's own value
// everywhere else — the SQLite cell, file-level hooks, and run time, when no
// suite is being collected. Writes still land (`vi.setConfig`, a runner reset)
// and are what "everywhere else" then reads. An explicit timeout argument on a
// hook never reaches the default at all, so it keeps the value its site chose —
// exactly the precedence the suite option has over a per-`it` budget.
//
// `live-dialect-matrix.budget.test.ts` pins both halves against the timeout the
// RUNNER resolved for a registered hook, not against this accessor.

/** The live-cell budget suites `declareDialectCell` opened in this worker. */
const LIVE_CELL_SUITES = new WeakSet<object>();

/** Runner configs already carrying the accessor (one per worker state). */
const BUDGETED_CONFIGS = new WeakSet<object>();

/** Is the suite being collected right now inside a live-cell budget suite? */
function collectingInsideLiveCell(): boolean {
  let suite: { suite?: unknown } | undefined;
  try {
    suite = getCurrentSuite().suite as { suite?: unknown } | undefined;
  } catch {
    return false; // no runner context at all: nothing is being collected
  }
  for (let s = suite; s; s = s.suite as { suite?: unknown } | undefined) {
    if (LIVE_CELL_SUITES.has(s)) return true;
  }
  return false;
}

/**
 * Make the runner's hook default answer LIVE_CELL_TIMEOUT_MS inside a live cell.
 *
 * Installed lazily, from the live branch of {@link declareDialectCell}, and once
 * per config OBJECT rather than once per module: this module is cached per
 * worker (see `vitest.config.ts`), and a later file in that worker may run
 * against a config object this module has not seen.
 *
 * The config is the worker state's — the one object both `vi.setConfig` writes
 * and the runner reads (`resolveTestRunner` hands the runner that same config).
 * A missing worker state throws rather than leaving live hooks on the default in
 * silence.
 */
function installLiveCellHookBudget(): void {
  const state = (globalThis as { __vitest_worker__?: { config?: Record<string, unknown> } })
    .__vitest_worker__;
  const config = state?.config;
  if (!config) {
    throw new Error(
      'declareDialectCell: no vitest worker config to install the live-cell hook budget on — ' +
        'hooks in this live cell would silently keep the package hook default',
    );
  }
  if (BUDGETED_CONFIGS.has(config)) return;
  let runnerDefault = config.hookTimeout;
  Object.defineProperty(config, 'hookTimeout', {
    configurable: true,
    enumerable: true,
    get: () => (collectingInsideLiveCell() ? LIVE_CELL_TIMEOUT_MS : runnerDefault),
    set: (value: unknown) => {
      runnerDefault = value;
    },
  });
  BUDGETED_CONFIGS.add(config);
}

/** What a server reports about its own timezone. */
export interface ServerZone {
  /** The dialect's own spelling: `Asia/Shanghai`, `+08:00`, `SYSTEM`, … */
  setting: string;
  /**
   * Minutes east of UTC the server is currently at, or `NaN` when the dialect
   * could not be made to say. `NaN` fails the skew guard on purpose: a zone we
   * cannot compare is a zone we cannot prove is skewed.
   */
  offsetMinutes: number;
}

/** Unwrap a raw result across knex's three dialect shapes. */
function rowsOf(res: any): any[] {
  if (Array.isArray(res) && Array.isArray(res[0])) return res[0]; // mysql2: [rows, fields]
  if (Array.isArray(res)) return res; // better-sqlite3
  return res?.rows ?? []; // pg
}

/**
 * Read the SERVER's timezone through an already-connected driver.
 *
 * Both queries deliberately read the server's own setting rather than anything
 * the driver configured: `driver-sql` pins the mysql2 *session* to UTC (#3942)
 * and Postgres reads back whatever `TimeZone` the server was started with, so
 * asking the session would report the fix instead of the hazard the fix exists
 * for.
 */
export async function readServerZone(cell: DialectCell, driver: SqlDriver): Promise<ServerZone> {
  if (cell.id === 'pg') {
    const rows = rowsOf(
      await driver.execute(
        `select current_setting('TimeZone') as tz, extract(timezone from now())::int as off_seconds`,
      ),
    );
    const row = rows[0] ?? {};
    return { setting: String(row.tz ?? ''), offsetMinutes: eastOfUtc(Number(row.off_seconds) / 60) };
  }
  if (cell.id === 'mysql') {
    // `convert_tz` resolves a numeric `+08:00` zone without the (usually
    // unloaded) mysql tz tables; a NAMED global zone yields NULL there, so fall
    // back to parsing the setting and let the guard fail if neither can answer.
    const rows = rowsOf(
      await driver.execute(
        `select @@global.time_zone as tz,
                timestampdiff(second, utc_timestamp(),
                              convert_tz(utc_timestamp(), '+00:00', @@global.time_zone)) as off_seconds`,
      ),
    );
    const row = rows[0] ?? {};
    const setting = String(row.tz ?? '');
    const seconds = row.off_seconds == null ? Number.NaN : Number(row.off_seconds);
    return {
      setting,
      offsetMinutes: eastOfUtc(
        Number.isFinite(seconds) ? seconds / 60 : parseUtcOffsetMinutes(setting),
      ),
    };
  }
  // SQLite is in-process: there is no server, and therefore no server zone.
  return { setting: '', offsetMinutes: Number.NaN };
}

/**
 * Collapse `-0` onto `+0`.
 *
 * Not cosmetic: `expect(x).not.toBe(0)` is `Object.is`, and `Object.is(-0, 0)`
 * is FALSE — so a UTC zone that arrives as `-0` (which is what negating a
 * zero `getTimezoneOffset()` produces) sails through the "not UTC" guard. This
 * was measured by sabotage: `TZ=UTC` passed the guard until this existed.
 */
const eastOfUtc = (minutes: number): number => (minutes === 0 ? 0 : minutes);

/** `+08:00` / `-05:30` → minutes east of UTC; anything else → `NaN`. */
function parseUtcOffsetMinutes(setting: string): number {
  const m = /^([+-])(\d{1,2}):(\d{2})$/.exec(setting.trim());
  if (!m) return Number.NaN;
  const minutes = Number(m[2]) * 60 + Number(m[3]);
  return eastOfUtc(m[1] === '-' ? -minutes : minutes);
}

/** The Node process's timezone, as the two facts the guard compares. */
export function processZone(): { name: string; offsetMinutes: number } {
  return {
    name: Intl.DateTimeFormat().resolvedOptions().timeZone || '(unknown)',
    // `getTimezoneOffset` is minutes WEST of UTC; flip it so both sides of the
    // comparison are "minutes east", the sign every server reports. Subtracting
    // rather than negating keeps a UTC process at `+0` — see {@link eastOfUtc}.
    offsetMinutes: eastOfUtc(0 - new Date().getTimezoneOffset()),
  };
}

/**
 * The non-vacuity guard: server ≠ UTC ≠ process, and server ≠ process.
 *
 * Call it from an `it()` so a mis-provisioned run is a named red rather than a
 * green nobody reads. Every failure message carries the command that fixes it,
 * because the usual cause is a local run that simply never set `TZ`.
 */
export function assertThreeWayZoneSkew(cell: DialectCell, server: ServerZone): void {
  const proc = processZone();
  const seen = `server=${cell.id}:${server.setting || '(unreported)'} (${server.offsetMinutes} min), ` +
    `process=${proc.name} (${proc.offsetMinutes} min)`;

  expect(
    Number.isFinite(server.offsetMinutes),
    `could not determine the ${cell.label} server's UTC offset (${seen}) — point it at a server ` +
      `with an explicit non-UTC timezone (PG: timezone=Asia/Shanghai, MySQL: default_time_zone='+08:00')`,
  ).toBe(true);

  expect(
    server.offsetMinutes,
    `the ${cell.label} server runs at UTC (${seen}) — on UTC the D-B2 divergence is invisible and ` +
      `this cell proves nothing; start it with timezone=Asia/Shanghai / default_time_zone='+08:00'`,
  ).not.toBe(0);

  expect(
    proc.offsetMinutes,
    `the process runs at UTC (${seen}) — re-run with a skewed zone, e.g. TZ=America/New_York, ` +
      `so a process-zone leak cannot hide behind an agreeing server`,
  ).not.toBe(0);

  expect(
    server.offsetMinutes,
    `the ${cell.label} server and the process share one UTC offset (${seen}) — the two zones must ` +
      `disagree, or a value folded through the wrong one still lands on the right answer`,
  ).not.toBe(proc.offsetMinutes);
}

// ── Federation-only cells (#31328, ADR-0015 §4.6) ───────────────────────────
//
// A dialect `driver-sql` speaks ONLY to an external datasource. It is NOT in
// {@link DIALECT_CELLS}, and cannot be: every suite that iterates that list
// builds its fixture with `initObjects` (managed DDL), which a federation-only
// dialect refuses by name. Its suites therefore create the remote tables with
// raw DDL, bind them as external objects, and name this cell by itself.
//
// Its own expectation flag, for the reason `declareUnprovisionedCell` states.

/** The federation-only dialects. Kept apart from {@link DialectId} on purpose (see above). */
export type FederationDialectId = 'oracle';

export interface FederationDialectCell {
  id: FederationDialectId;
  label: string;
  env: string;
  /** `1` in this env var turns an unprovisioned cell into a failure. */
  expectEnv: string;
  url?: string;
  available: boolean;
  live: true;
  /** Fresh driver config for this cell — always `schemaMode: 'external'`. */
  config(): SqlDriverConfig;
}

const ORACLE_URL = process.env.OS_TEST_ORACLE_URL;

/**
 * `oracle://user:password@host:port/service` → node-oracledb's connection
 * object. An Oracle connect string is not a URL, so the test URL is a
 * convenience spelling decoded here, once.
 */
export function oracleConnectionFromUrl(url: string): { user: string; password: string; connectString: string } {
  const u = new URL(url);
  if (u.protocol !== 'oracle:') throw new Error(`OS_TEST_ORACLE_URL must be oracle://user:password@host:port/service, got ${u.protocol}`);
  return {
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    connectString: `${u.hostname}:${u.port || '1521'}${u.pathname}`,
  };
}

/**
 * The Oracle cell (gvenzl/oracle-free in development). One schema — the
 * connecting user's — so a suite owns its tables by a name prefix rather than
 * by a per-file schema.
 */
export const ORACLE_CELL: FederationDialectCell = {
  id: 'oracle',
  label: 'live oracle',
  env: 'OS_TEST_ORACLE_URL',
  expectEnv: 'OS_EXPECT_LIVE_ORACLE',
  url: ORACLE_URL,
  available: !!ORACLE_URL,
  live: true,
  config: () => ({
    client: 'oracledb',
    connection: oracleConnectionFromUrl(ORACLE_URL!),
    schemaMode: 'external',
  } as SqlDriverConfig),
};
