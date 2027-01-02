// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { z } from 'zod';

import type { RetiredValueGuidance } from '../../shared/retired-key';
import { getMemoryConfigJsonSchema, MemoryConfigSchema } from './memory.zod';
import { getMongoConfigJsonSchema, MongoConfigSchema } from './mongo.zod';
import { getMssqlConfigJsonSchema, MssqlConfigSchema } from './mssql.zod';
import { getMysqlConfigJsonSchema, MysqlConfigSchema } from './mysql.zod';
import { getOracleConfigJsonSchema, OracleConfigSchema } from './oracle.zod';
import { getPostgresConfigJsonSchema, PostgresConfigSchema } from './postgres.zod';
import {
  getSqliteConfigJsonSchema,
  getSqliteWasmConfigJsonSchema,
  SqliteConfigSchema,
  SqliteWasmConfigSchema,
} from './sqlite.zod';
import { getTursoConfigJsonSchema, TursoConfigSchema } from './turso.zod';

/**
 * The driver-id → `datasource.config` shape registry.
 *
 * ## Why this exists
 *
 * `DatasourceSchema` went `.strict()` in #4207 with `config` deliberately left
 * open — per-driver by construction, a sqlite `filename` and a postgres `host`
 * share no shape. The module comment justified the hole by saying "the driver's
 * own `configSchema` is what validates it". Nothing did: the two bundled driver
 * specs set `configSchema: {}`, no code read the field, and the three per-driver
 * zod schemas were not even exported from the package. So the one slot an author
 * writes by hand was the one slot with no gate, and `config: { hostname: … }`
 * connected to localhost while reporting success.
 *
 * This registry closes that: it maps every driver id the platform can actually
 * BUILD onto the schema for that driver's config, and `DatasourceSchema` parses
 * `config` against it.
 *
 * #4410 ran the same parse over each `readReplicas` entry. #4468 retired that
 * key: no driver ever opened a replica connection, so the entries were being
 * checked against a contract nothing would ever apply them to. Worth keeping in
 * view here — "we validate what we can construct" is a claim about drivers we
 * build, and a slot the platform never connects is outside it in the other
 * direction.
 *
 * ## Where the boundary is
 *
 * An id this registry does not know stays unvalidated, and that is deliberate
 * rather than a remaining hole: `driver` is an open namespace — a plugin ships
 * `com.vendor.snowflake` with its own config shape, and rejecting keys against a
 * shape we do not have would be worse than the silence it replaces. The honest
 * line is "we validate what we can construct", and
 * {@link BUILTIN_DRIVER_IDS} is exactly the set the shared
 * `createDefaultDatasourceDriverFactory` builds.
 *
 * ## Why the alias table lives HERE
 *
 * The factory had its own copy. Two tables meant the id that selects a driver
 * and the id that selects its config schema could disagree — validating a `pg`
 * datasource against nothing while building it as postgres — so the factory now
 * imports {@link resolveDriverId} instead of keeping a second list.
 *
 * ## The HOSTS read it too, since commit e2798fab7 — and that is what closed the last fork
 *
 * #4410 unified the two tables *inside* the metadata path. It did not reach the
 * two BOOT HOSTS, which kept answering the same question differently about the
 * same `OS_DATABASE_DRIVER`: the CLI (`packages/cli/src/utils/storage-driver.ts`)
 * hand-wrote its spellings into `if` arms, and the standalone stack
 * (`packages/runtime/src/standalone-stack.ts`) hand-wrote a zod enum of canonical
 * spellings only. Measured on `main` before commit e2798fab7: **10 of 21 spellings disagreed**
 * — `OS_DATABASE_DRIVER=pg` booted under `os start` and was refused by
 * `os migrate`, and `libsql` was accepted by the CLI alone. Both hosts now resolve
 * through {@link resolveDatabaseDriverId}, so the vocabulary is this table and
 * nothing else.
 *
 * ## Two faces, one table (the part a flat `Record` could not express)
 *
 * A driver id answers three separate questions, and commit e2798fab7's measurement is that
 * they are NOT the same set:
 *
 *  1. **Selection** — may an operator write this spelling as
 *     `OS_DATABASE_DRIVER` / `--database-driver` / `datasource.driver`?
 *     {@link DriverVocabularyEntry.aliases}.
 *  2. **Config contract** — which schema validates that datasource's `config`?
 *     Every alias, selection or not, resolves one: {@link resolveDriverId}.
 *  3. **Local default** — does selecting this driver with no URL have anything
 *     to fall back on? {@link DriverVocabularyEntry.hasLocalDefault}. `false`
 *     earns a typed refusal on both hosts instead of each side inventing a
 *     different wrong default (postgres got `url: undefined` and connected to
 *     the `pg` client's own localhost; mongodb got an invented
 *     `mongodb://localhost:27017/objectstack`; the standalone side handed all
 *     of them a `file:` DSN).
 *
 * The maintainer's ruling (commit e2798fab7) fixes the selection face as **the union of what
 * the two hosts accepted the day the ruling was written**. `sql` and `wasm` are
 * in it because the CLI accepted them; `sqlite3`, `better-sqlite3`, `mariadb`
 * and `inmemory` are NOT, because neither host did — they are
 * {@link DriverVocabularyEntry.contractOnlyAliases}, which keeps
 * {@link resolveDriverId}'s answers for them byte-identical to what they were
 * before this table existed while refusing to widen a boot flag nobody asked to
 * widen.
 *
 * One row has since moved the OTHER way. The in-memory (mingo) engine refuses
 * every tenant-scoped read, so a boot on it answered 503 to data requests; it
 * was retired as a boot store, at this declaration rather than at a consumer.
 * Its row offers no selection spelling — `memory`, `mingo` and `in-memory`
 * joined `inmemory` on the contract-only column — so every derived selection
 * face drops them and both hosts refuse them, while a stored
 * `datasource.driver: memory` still parses against {@link MemoryConfigSchema}.
 * `memory` was therefore the first id in {@link BUILTIN_DRIVER_IDS} that is not
 * in {@link DATABASE_DRIVER_SELECTION_IDS}.
 *
 * `mongodb` followed it off the selection face in 19.2: the platform no longer
 * supports MongoDB, and every door that would open one refuses it by name. The
 * row stays on the contract face, with {@link MongoConfigSchema}, because a
 * datasource stored before that is still listed and read, and the read withholds
 * its credentials by this id.
 *
 * `oracle` differs: it was never a platform store
 * to withdraw. It is a federation-only dialect
 * ({@link DriverVocabularyEntry.federationOnly}) — a datasource reads an Oracle
 * system's own tables in place, and the platform emits no DDL there — so its
 * spellings `oracle` / `oracledb` are contract-only from the row's first day,
 * and the managed pairing is refused where the datasource is authored.
 *
 * ## `mongo` → `mongodb`, and turso becoming a real builtin (commit e2798fab7)
 *
 * The old canon was `mongo` while both hosts, the npm package
 * (`@objectstack/driver-mongodb`) and every URL scheme said `mongodb`. The
 * ruling renamed the canon rather than adding a mapping layer, so `id` here is
 * simultaneously the selection canon and the contract canon — there is no
 * `contractId` column, because after the rename it would have been `undefined`
 * on every row, and a column that is always empty is the inert declaration this
 * repo removes rather than ships. Stored `datasource.driver: 'mongo'` is
 * converged by the ADR-0087 conversion `datasource-driver-mongo-to-mongodb`.
 *
 * ## `mongo` retired as a value at 18 (#23543, ruling F1 A)
 *
 * Through 17, `mongo` stayed a selection alias and the loader rewrote an
 * authored one with a notice. At 18 it is retired: it left the selection face
 * (no boot host accepts `OS_DATABASE_DRIVER=mongo`), and an authored
 * `datasource.driver: 'mongo'` is refused at parse with the prescription naming
 * `mongodb` ({@link RETIRED_DRIVER_ID_GUIDANCE}, read by `DriverType`). It lives on
 * as a {@link DriverVocabularyEntry.retiredAliases} key, which keeps it on the
 * CONTRACT face only — and that half is load-bearing, not a second spelling.
 * Data at rest never meets the refusal: a stored row is replayed through the
 * whole conversion chain before anything parses it. But some readers judge a
 * stored body RAW, by design: the read-path credential redactor runs on the
 * stored `metadata` column as written (`redactStoredMetadataBody`), and it
 * keys its mongodb passthrough-secret table by canonical id. Measured with the
 * alias deleted outright: a stored legacy `driver: 'mongo'` row served all ten
 * of those secrets (`options.proxyPassword`, `options.key`, the KMS provider
 * secrets, …) in cleartext through that exit. So the spelling still resolves
 * the mongodb contract, and nothing an author or an operator writes accepts it.
 *
 * `turso`/libSQL was the mirror image: both hosts dispatched it, and spec shipped
 * no contract, so it resolved to `undefined` and its `config` was the one
 * connection block on the platform with no gate. It now has
 * {@link TursoConfigSchema} and is a full row.
 */

/**
 * One driver's whole vocabulary — the single row the three exported faces below
 * are derived from, so a driver cannot be added to one and forgotten in another.
 */
export interface DriverVocabularyEntry {
  /**
   * The canonical id, for BOTH selection and config contract. `mongodb`, not
   * `mongo` (commit e2798fab7).
   */
  readonly id: string;
  /**
   * Spellings an operator or author may SELECT this driver by, matched
   * case-insensitively. Includes {@link id} on every row that is selectable at
   * all; a row withdrawn from selection — `memory`, the retired in-memory
   * engine, and `mongodb` — has none, and keeps its spellings on
   * {@link contractOnlyAliases}. This is the face both boot hosts accept, and
   * the ruling fixes it as the union of what they accepted before commit
   * e2798fab7 — never widened by accident, and narrowed only by a ruling:
   * `mongo` left it at 18 for {@link retiredAliases}.
   */
  readonly aliases: readonly string[];
  /**
   * Spellings that resolve this driver's CONFIG CONTRACT but are not offered as
   * a selection, because no host accepts them as one — either never did
   * (`sqlite3`, `mariadb`, `inmemory`) or no longer does (`memory`, `mingo`,
   * `in-memory`, withdrawn when the in-memory engine was retired as a boot
   * store, and `mongodb`, withdrawn in 19.2). Dropping them would silently un-validate a stored
   * `driver: 'sqlite3'` or `driver: 'memory'` datasource's config; promoting
   * them to selections would widen a boot flag on no ruling. So they are kept,
   * and kept apart.
   */
  readonly contractOnlyAliases?: readonly string[];
  /**
   * Spellings RETIRED as authored values, each mapped to the prescription an
   * author meets instead (`mongo` on the `mongodb` row, retired at 18).
   *
   * Three faces, each a deliberate answer:
   *
   *  - **authoring** — refused by name: `DriverType` (`datasource.zod.ts`)
   *    raises the prescription for an authored `datasource.driver`, through
   *    {@link RETIRED_DRIVER_ID_GUIDANCE}. `driver` is an open namespace (a plugin
   *    ships `com.vendor.snowflake`), so the field is `z.string()` and
   *    `enumWithRetiredValues` cannot carry this; the prescription type and
   *    its writing conventions are that helper's ({@link RetiredValueGuidance}).
   *  - **selection** — absent: no boot host accepts it, because it is not in
   *    {@link aliases}.
   *  - **contract** — kept: {@link resolveDriverId} still answers this row's
   *    id, so a stored legacy row is judged, redacted and converged exactly as
   *    a canonical one. The module docblock records what deleting it measured.
   *
   * A key here must be no row's {@link id} and appear in no row's
   * {@link aliases} — a refusal of a legal selection could never be obeyed
   * (`config-registry.test.ts`).
   */
  readonly retiredAliases?: RetiredValueGuidance;
  /**
   * Can this driver be selected with no database URL at all?
   *
   * `true` for the three local engines (memory has no target to name — a
   * contract-face fact only, since memory is no longer selectable; the two
   * sqlite kinds fall back to `:memory:` / the unified default file). `false`
   * for every kind whose target is a server or an endpoint — there is nothing
   * truthful to guess, so both hosts refuse with a typed error naming what to
   * set (commit e2798fab7's fork 2).
   */
  readonly hasLocalDefault: boolean;
  /**
   * Does this driver serve FEDERATION only — `schemaMode: 'external'` /
   * `'validate-only'` over a database another system owns — and never a
   * platform-managed store?
   *
   * `true` on a row whose dialect the SQL driver models for reads (and the
   * double-opt-in write path) but for which it emits no DDL: `oracle` and
   * `mssql`. Three faces follow from it, each derived from this column rather
   * than hand-listed at a consumer:
   *
   *  - **authoring** — a datasource declaring the driver with
   *    `schemaMode: 'managed'` (the default) is refused at parse
   *    (`datasource.zod.ts`), naming the federation-only scope, rather than
   *    failing at the first `CREATE TABLE` the sync would send.
   *  - **selection** — the selection tables are built without such a row, so
   *    no boot host accepts it as the platform database even if it listed
   *    {@link aliases}: a boot host's `OS_DATABASE_DRIVER` selects the
   *    platform's OWN store, which is managed by definition. By convention its
   *    spellings sit on {@link contractOnlyAliases}, which keeps the config
   *    contract. Both hosts refuse it as an unsupported selection, enumerating
   *    the drivers that can hold the platform.
   *  - **driver** — the SQL driver refuses the DDL path for the dialect by
   *    name, so a hand-built managed driver meets the same boundary.
   *
   * Absent (never `false`) on every other row; {@link FEDERATION_ONLY_DRIVER_IDS}
   * is the projection.
   */
  readonly federationOnly?: true;
}

/**
 * The prescription for an authored `datasource.driver: 'mongo'` — the
 * `mongodb` row's one {@link DriverVocabularyEntry.retiredAliases} entry.
 * Written to `enumWithRetiredValues`' conventions: the value first, the release
 * and ADR that removed it, why, the one-line fix, and the house `os migrate
 * meta` sentence (`datasource-driver-mongo-to-mongodb` is a `toMajor: 17`
 * entry, so its step is reached by `--from 16`).
 */
const MONGO_DRIVER_ID_RETIRED =
  "Datasource `driver: 'mongo'` was removed in @objectstack/spec 18 (ADR-0087 D2) — the MongoDB driver's "
  + 'id has been `mongodb` since 17, the spelling both boot hosts, the `@objectstack/driver-mongodb` package '
  + 'and every connection URL scheme use, and the loader rewrote `mongo` to it until this release. '
  + "MongoDB itself is no longer supported since 19.2, so `driver: 'mongodb'` is read and not opened: use "
  + "`driver: 'postgres'` or `driver: 'mysql'`, and move the data first as "
  + 'https://objectstack.ai/docs/deployment/move-from-mongodb describes. '
  + 'Run `os migrate meta --from 16` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * THE table. Everything else in this module is a projection of it.
 *
 * Row order is the order {@link BUILTIN_DRIVER_IDS} publishes, which is the
 * order the tuple used before commit e2798fab7, plus `turso` appended, then `mssql`.
 */
const DRIVER_VOCABULARY = [
  { id: 'memory', aliases: [], contractOnlyAliases: ['memory', 'mingo', 'in-memory', 'inmemory'], hasLocalDefault: true },
  { id: 'sqlite', aliases: ['sqlite', 'sql'], contractOnlyAliases: ['sqlite3', 'better-sqlite3'], hasLocalDefault: true },
  { id: 'sqlite-wasm', aliases: ['sqlite-wasm', 'wasm-sqlite', 'wasm'], hasLocalDefault: true },
  { id: 'postgres', aliases: ['postgres', 'postgresql', 'pg'], hasLocalDefault: false },
  { id: 'mysql', aliases: ['mysql', 'mysql2'], contractOnlyAliases: ['mariadb'], hasLocalDefault: false },
  { id: 'mongodb', aliases: [], contractOnlyAliases: ['mongodb'], retiredAliases: { mongo: MONGO_DRIVER_ID_RETIRED }, hasLocalDefault: false },
  { id: 'turso', aliases: ['turso', 'libsql'], hasLocalDefault: false },
  // Federation only (ADR-0015 §4.6): driver-sql over knex `oracledb`,
  // node-oracledb in Thin mode. Its spellings sit on the contract face alone —
  // see `federationOnly` for why no boot host may select it.
  {
    id: 'oracle',
    aliases: [],
    contractOnlyAliases: ['oracle', 'oracledb'],
    federationOnly: true,
    hasLocalDefault: false,
  },
  // Microsoft SQL Server, federation only (`driver-sql` over knex `mssql`).
  // No selection alias: it is never the platform database.
  {
    id: 'mssql',
    aliases: [],
    contractOnlyAliases: ['mssql', 'sqlserver', 'tedious'],
    hasLocalDefault: false,
    federationOnly: true,
  },
] as const satisfies readonly DriverVocabularyEntry[];

/**
 * The same rows widened to the declared interface — what the runtime
 * derivations below iterate. Kept separate from the `as const` literal because
 * that literal is what carries the exact id union into {@link BuiltinDriverId},
 * while a widened view is what lets an optional column be READ uniformly across
 * rows that do and do not declare it.
 */
const VOCABULARY_ROWS: readonly DriverVocabularyEntry[] = DRIVER_VOCABULARY;

/** Tuple-preserving projection of a vocabulary table onto its ids. */
type VocabularyIds<T extends readonly { readonly id: string }[]> = { -readonly [K in keyof T]: T[K]['id'] };

/**
 * Canonical driver ids the platform ships a config contract for — and, since
 * commit e2798fab7, a superset of the ids both boot hosts dispatch
 * ({@link DATABASE_DRIVER_SELECTION_IDS}).
 *
 * Projected through {@link VocabularyIds} rather than a plain `.map()` so the
 * published shape stays the same TUPLE it was before the table existed: a
 * `readonly BuiltinDriverId[]` would have churned the api-surface baseline for
 * no reason, and this file's whole contract with the rest of the repo is that
 * only the intended ids moved.
 */
export const BUILTIN_DRIVER_IDS = DRIVER_VOCABULARY.map((entry) => entry.id) as VocabularyIds<
  typeof DRIVER_VOCABULARY
>;

export type BuiltinDriverId = (typeof DRIVER_VOCABULARY)[number]['id'];

/**
 * The ids whose row declares {@link DriverVocabularyEntry.federationOnly} —
 * derived from the table, so a boot host's exhaustive switch over
 * {@link DatabaseSelectionDriverId} never has to name one.
 */
export type FederationOnlyDriverId = Extract<(typeof DRIVER_VOCABULARY)[number], { federationOnly: true }>['id'];

/**
 * The ids a boot flag may select ({@link DATABASE_DRIVER_SELECTION_IDS}), at
 * the type level: never a federation-only one, since the selection tables are
 * built without those rows. It is not exactly as narrow as the value: a
 * builtin with no selection alias of its own (`memory`, `mongodb`) still stays in
 * the type.
 */
export type DatabaseSelectionDriverId = Exclude<BuiltinDriverId, FederationOnlyDriverId>;

/**
 * Accepted spellings of each canonical driver id, matched case-insensitively.
 *
 * These are DRIVER SELECTORS, not config keys: `driver: 'pg'` and
 * `driver: 'postgres'` build the same driver, so they must resolve to the same
 * config contract. (Unknown-key tolerance inside `config` is a different
 * question, and the answer there is a rejection with a rename hint.)
 *
 * Covers EVERY face — selection aliases, contract-only ones and retired ones —
 * because its job is "which contract judges this datasource's config", and a
 * stored `driver: 'sqlite3'` has a sqlite config whether or not a boot flag
 * would accept that spelling today. A retired spelling (`mongo`) is here for
 * the same reason: the authoring parse refuses it by name, but a stored legacy
 * row keeps its contract, its credential redaction and its conversions.
 */
export const DRIVER_ID_ALIASES: Readonly<Record<string, BuiltinDriverId>> = Object.freeze(
  Object.fromEntries(
    VOCABULARY_ROWS.flatMap((entry) =>
      [
        ...entry.aliases,
        ...(entry.contractOnlyAliases ?? []),
        ...Object.keys(entry.retiredAliases ?? {}),
      ].map((alias) => [alias, entry.id] as const),
    ),
  ) as Record<string, BuiltinDriverId>,
);

/**
 * Retired spelling → its prescription, across every row's
 * {@link DriverVocabularyEntry.retiredAliases}. Keys are lower-case, the way
 * {@link resolveDriverId} reads a spelling.
 *
 * Exported for `DriverType` (`datasource.zod.ts`), which refuses each key in a
 * form the JSON Schema projection keeps (a `pattern`), so a document validated
 * against the published schema meets the refusal too. Iterate it by own
 * entries; a bare index by an arbitrary spelling reaches `Object.prototype`
 * (see {@link lookupDriverId}).
 */
export const RETIRED_DRIVER_ID_GUIDANCE: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(VOCABULARY_ROWS.flatMap((entry) => Object.entries(entry.retiredAliases ?? {}))),
);

/**
 * The rows a boot host may select: every row but a federation-only one. The
 * withdrawal is enforced here, by the column, so a federation-only row that
 * someday lists a selection alias still never reaches the selection face
 * (#31327).
 */
const SELECTION_ROWS: readonly DriverVocabularyEntry[] = VOCABULARY_ROWS.filter(
  (entry) => entry.federationOnly !== true,
);

/**
 * The spellings a BOOT HOST accepts as a driver selection — every selection
 * alias of every builtin, sorted for a stable refusal message.
 *
 * Both hosts enumerate this in their "unsupported driver" errors, so the legal
 * values an operator is shown cannot drift from the values that actually work.
 */
export const DATABASE_DRIVER_SELECTION_ALIASES: readonly string[] = Object.freeze(
  SELECTION_ROWS.flatMap((entry) => [...entry.aliases]),
);

/**
 * The ONE alias lookup both resolvers go through — an own-property check, then
 * the read.
 *
 * ## Why the bare `TABLE[spelling]` it replaces was wrong
 *
 * Both alias tables are built by `Object.fromEntries`, so both inherit
 * `Object.prototype`, and a bare index resolves an INHERITED member for a
 * spelling that names one. Both resolvers declare `BuiltinDriverId | undefined`
 * and both are published (`packages/spec/api-surface/data.json`), so what came
 * back was neither: measured against the built artifact on the Node 22 baseline
 * (v22.22.2), `constructor` answered the `Object` FUNCTION and `__proto__`
 * answered `Object.prototype` — two truthy non-ids out of a pair of functions
 * whose `undefined` is the entire "this driver is not ours" signal.
 *
 * That signal has consumers that are not plain-JS callers. The CLI's
 * `resolveStorageDriver` (`packages/cli/src/utils/storage-driver.ts`) refuses an
 * unclaimed operator selection with `if (driverType && !kind)`, so
 * `OS_DATABASE_DRIVER=constructor` walked PAST the refusal commit e2798fab7's fork 1 exists
 * to be — a truthy `kind` that is not a driver id. {@link driverHasLocalDefault}
 * failed the same way from the other end: a truthy non-id indexed
 * `DRIVER_LOCAL_DEFAULT` to `undefined`, so a function DECLARED `boolean`
 * returned `undefined` for `constructor` and `__proto__` where its own doc
 * promises `true`.
 *
 * `toString` and `valueOf` escaped only by accident — `.toLowerCase()` maps them
 * to `tostring` / `valueof`, which name nothing. An accident of casing is not a
 * guard, and the two words that ARE already lowercase were not covered by it.
 *
 * ## What it changes, and what it cannot
 *
 * It NARROWS, strictly: every legal spelling is an own key of its table, so no
 * value accepted before is refused now, and the only answers that move are the
 * ones that were never `BuiltinDriverId | undefined` in the first place.
 *
 * ⛔ Not a null-prototype table, for the reason the sibling guard in
 * `src/shared/value-domain.zod.ts` records and this file re-measured: a
 * `__proto__: null` object literal does not type-check against the
 * `Readonly<Record<…>>` annotation at all (TS2353), and the
 * `Object.assign(Object.create(null), …)` spelling that does compile silently
 * COSTS the annotation — a table missing a driver stopped failing to compile
 * (TS2741) in a probe of exactly that shape. Deleting a compile-time
 * exhaustiveness guarantee to close a runtime hole is a bad trade.
 */
function lookupDriverId(
  table: Readonly<Record<string, BuiltinDriverId>>,
  driver: string,
): BuiltinDriverId | undefined {
  const spelling = driver.trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(table, spelling)) return undefined;
  return table[spelling];
}

/**
 * Resolve an authored `datasource.driver` onto its canonical id, or `undefined`
 * when the platform ships no contract for it (a plugin-contributed driver).
 */
export function resolveDriverId(driver: unknown): BuiltinDriverId | undefined {
  if (typeof driver !== 'string') return undefined;
  return lookupDriverId(DRIVER_ID_ALIASES, driver);
}

/** Selection-face lookup, built once so {@link resolveDatabaseDriverId} is a hash hit. */
const DATABASE_DRIVER_ALIASES: Readonly<Record<string, DatabaseSelectionDriverId>> = Object.freeze(
  Object.fromEntries(
    SELECTION_ROWS.flatMap((entry) => entry.aliases.map((alias) => [alias, entry.id] as const)),
  ) as Record<string, DatabaseSelectionDriverId>,
);

/**
 * Resolve an operator's DRIVER SELECTION (`OS_DATABASE_DRIVER`,
 * `--database-driver`, `StandaloneStackConfig.databaseDriver`) onto its
 * canonical id, or `undefined` when no builtin claims that spelling.
 *
 * Deliberately narrower than {@link resolveDriverId}: it refuses the
 * contract-only aliases ({@link DriverVocabularyEntry.contractOnlyAliases}),
 * because neither host accepted `OS_DATABASE_DRIVER=sqlite3` before commit e2798fab7 and
 * converging the two hosts is not a licence to widen the flag for both.
 */
export function resolveDatabaseDriverId(driver: unknown): DatabaseSelectionDriverId | undefined {
  if (typeof driver !== 'string') return undefined;
  // The table is built from SELECTION_ROWS, so this face never answers a
  // federation-only id; the narrower type says the same, pinned in
  // config-registry.test.ts.
  return lookupDriverId(DATABASE_DRIVER_ALIASES, driver) as DatabaseSelectionDriverId | undefined;
}

/**
 * The CANONICAL driver ids a boot flag may offer as its choices — the selection
 * face, reduced to one spelling per driver (#6969).
 *
 * ## Which question this answers, and why it is not {@link BUILTIN_DRIVER_IDS}
 *
 * The two answer different questions, which is the distinction commit e2798fab7
 * was written to keep visible — and since the in-memory engine's retirement as
 * a boot store they also have different contents:
 *
 *  - {@link BUILTIN_DRIVER_IDS} — "which ids does the platform ship a CONFIG
 *    CONTRACT for". That is what {@link DRIVER_CONFIG_SCHEMAS} is keyed by, and
 *    what a metadata gate consults for a stored `datasource.driver`.
 *  - this — "which ids may an operator SELECT at boot, spelled canonically".
 *    That is what `os start --database-driver` / `os dev --database-driver`
 *    enumerate in their oclif `options:` allowlist.
 *
 * A driver that ships a contract but must not be bootable belongs in the first
 * and not the second. `memory` is in that position: it keeps its config contract
 * and is offered by no boot flag. That is the point of the separate name — the
 * day a driver stopped being bootable, the flag narrowed by derivation instead
 * of keeping it by inheritance.
 *
 * ## Derived from the SELECTION column, so the contract-only spellings cannot leak
 *
 * Built by filtering {@link DATABASE_DRIVER_SELECTION_ALIASES} — the
 * {@link DriverVocabularyEntry.aliases} face — down to the spellings that resolve
 * to THEMSELVES. Seven of its thirteen entries are dropped by that filter (`pg`,
 * `sql`, `wasm`, `libsql`, …): they select a driver, but under another driver's
 * canonical name, and an allowlist that offered both would be advertising one
 * driver twice.
 *
 * {@link DriverVocabularyEntry.contractOnlyAliases} (`sqlite3`, `better-sqlite3`,
 * `mariadb`, and the in-memory engine's `memory`, `mingo`, `in-memory`,
 * `inmemory`) cannot appear here at all — not because they are filtered out, but
 * because they never enter the array this reads. Deriving a boot flag from
 * {@link DRIVER_ID_ALIASES} instead would have offered all four, which is a
 * WIDENING of what both hosts accept, dressed as a refactor: neither host has ever
 * accepted `--database-driver sqlite3`, and commit e2798fab7's ruling fixes the selection face
 * as the union of what they accepted the day it was written.
 *
 * ## Order
 *
 * Table row order, inherited from {@link DATABASE_DRIVER_SELECTION_ALIASES} — the
 * same order the hosts' "Supported drivers: …" refusal already prints, so a flag's
 * `--help` and that flag's own refusal message enumerate drivers alike. Deliberately
 * NOT a second (e.g. alphabetical) opinion about presentation: the table publishes
 * one order and everything derived from it publishes that one.
 *
 * ## Withholding an id from the flag
 *
 * Declare it on the ROW and let this projection read it. Never subtract it at
 * the consumer: a boot host that removes an id the table still advertises is
 * exactly the second definition this export exists to delete. `memory` is the
 * worked case, and it needed no new column: its row moved every spelling from
 * {@link DriverVocabularyEntry.aliases} to
 * {@link DriverVocabularyEntry.contractOnlyAliases}, so no selection alias
 * resolves to it and this projection drops it on its own.
 */
export const DATABASE_DRIVER_SELECTION_IDS: readonly DatabaseSelectionDriverId[] = Object.freeze(
  DATABASE_DRIVER_SELECTION_ALIASES.filter(
    (alias): alias is DatabaseSelectionDriverId => resolveDatabaseDriverId(alias) === alias,
  ),
);

/** Canonical id → whether it can be selected with no database URL at all. */
const DRIVER_LOCAL_DEFAULT: Readonly<Record<BuiltinDriverId, boolean>> = Object.freeze(
  Object.fromEntries(
    VOCABULARY_ROWS.map((entry) => [entry.id, entry.hasLocalDefault] as const),
  ) as Record<BuiltinDriverId, boolean>,
);

/**
 * Does selecting this driver with no database URL have anything to fall back on?
 *
 * `false` means "refuse, do not guess" — the single fact both hosts consult so
 * fork 2's typed refusal covers the same four kinds on both sides. An id this
 * table does not know answers `true`: a plugin-contributed driver's defaults are
 * not ours to judge, and refusing one on our own authority would be the mirror
 * of the bug this exists to fix.
 */
export function driverHasLocalDefault(driver: unknown): boolean {
  const id = resolveDriverId(driver);
  return id ? DRIVER_LOCAL_DEFAULT[id] : true;
}

/**
 * The canonical ids of the drivers that serve federation only — the rows that
 * declare {@link DriverVocabularyEntry.federationOnly}. A datasource naming one
 * must declare a non-`managed` `schemaMode`; `datasource.zod.ts` refuses the
 * managed pairing at parse.
 */
export const FEDERATION_ONLY_DRIVER_IDS: readonly FederationOnlyDriverId[] = Object.freeze(
  VOCABULARY_ROWS.filter((entry) => entry.federationOnly === true).map((entry) => entry.id as FederationOnlyDriverId),
);

/**
 * Does this authored `driver` value resolve to a federation-only builtin?
 * Follows every alias face, like {@link resolveDriverId}; `false` for a plugin
 * driver and for anything that is not a string.
 */
export function isFederationOnlyDriver(driver: unknown): boolean {
  const id = resolveDriverId(driver);
  return id !== undefined && (FEDERATION_ONLY_DRIVER_IDS as readonly string[]).includes(id);
}

/** Canonical driver id → the schema its `datasource.config` must satisfy. */
export const DRIVER_CONFIG_SCHEMAS: Readonly<Record<BuiltinDriverId, z.ZodType>> = {
  memory: MemoryConfigSchema,
  sqlite: SqliteConfigSchema,
  'sqlite-wasm': SqliteWasmConfigSchema,
  postgres: PostgresConfigSchema,
  mysql: MysqlConfigSchema,
  mongodb: MongoConfigSchema,
  turso: TursoConfigSchema,
  oracle: OracleConfigSchema,
  mssql: MssqlConfigSchema,
};

/**
 * The config schema for an authored `driver` value, following aliases.
 * `undefined` means "no contract shipped" — the caller must leave the config
 * alone rather than invent a verdict for it.
 */
export function getDriverConfigSchema(driver: unknown): z.ZodType | undefined {
  const id = resolveDriverId(driver);
  return id ? DRIVER_CONFIG_SCHEMAS[id] : undefined;
}

/** Canonical driver id → the memoized JSON-Schema projection of its config shape. */
const DRIVER_CONFIG_JSON_SCHEMAS: Readonly<Record<BuiltinDriverId, () => Record<string, unknown>>> = {
  memory: getMemoryConfigJsonSchema,
  sqlite: getSqliteConfigJsonSchema,
  'sqlite-wasm': getSqliteWasmConfigJsonSchema,
  postgres: getPostgresConfigJsonSchema,
  mysql: getMysqlConfigJsonSchema,
  mongodb: getMongoConfigJsonSchema,
  turso: getTursoConfigJsonSchema,
  oracle: getOracleConfigJsonSchema,
  mssql: getMssqlConfigJsonSchema,
};

/**
 * JSON-Schema projection of a built-in driver's config contract — what
 * `DriverDefinitionSchema.configSchema` publishes and what the Studio
 * connection form renders.
 *
 * Takes a CANONICAL id (not an alias) so a caller enumerating drivers cannot
 * quietly get `undefined` for a spelling it thought was covered; use
 * {@link resolveDriverId} first when the id came from authored metadata.
 *
 * Total over {@link BUILTIN_DRIVER_IDS} and closed outside it: an id that is not
 * one of them — including one that names an `Object.prototype` member such as
 * `constructor`, `toString` or `valueOf` — THROWS a `TypeError` naming the legal
 * ids. It never answers a non-schema, so a caller reaching this published export
 * from plain JS, or with an id read from METADATA rather than written in source,
 * cannot be handed an empty schema that accepts everything. See the guard's own
 * comment for what each of those words used to return.
 */
export function getDriverConfigJsonSchemaById(id: BuiltinDriverId): Record<string, unknown> {
  // ⛔ The own-property guard is load-bearing, not defensive noise, and the
  // refusal it enables is a THROW rather than an `undefined` on purpose.
  //
  // `DRIVER_CONFIG_JSON_SCHEMAS` is an object literal, so it inherits
  // `Object.prototype`, and the bare `[id]()` this replaces CALLED whatever an
  // off-vocabulary id resolved to. Measured against the built artifact
  // (`dist/data/index.mjs`) on the Node 22 baseline (v22.22.2): `constructor`
  // ran `Object()` and handed back `{}` — an EMPTY JSON Schema, which accepts
  // every config it is ever asked to judge; `toString` handed back the STRING
  // '[object Object]' where the signature promises an object; `valueOf` handed
  // back the registry itself. Only `__proto__` and a plainly absent word threw.
  // Three quiet wrong answers and two throws, from one lookup.
  //
  // The guard collapses all five onto the throw, so the function is TOTAL: a
  // canonical id gets its schema, and everything else gets a refusal naming the
  // legal ids. `undefined` was the other in-band spelling and is NOT taken —
  // this accessor's own doc above exists to say that a caller enumerating
  // drivers must not be able to get a quiet `undefined` out of it, and
  // {@link getDriverConfigSchema} is already the optional, alias-following door
  // for a driver the platform may not know. Widening this return to an optional
  // would erase the distinction between the two and change a published
  // signature to do it.
  //
  // `TypeError` rather than this module's usual `Error`: the two ids that
  // already threw threw a `TypeError`, so the class every existing caller can
  // catch is unmoved and only the message improves.
  if (!Object.prototype.hasOwnProperty.call(DRIVER_CONFIG_JSON_SCHEMAS, id)) {
    throw new TypeError(
      `getDriverConfigJsonSchemaById: ${JSON.stringify(String(id))} is not a built-in driver id ` +
        `(expected one of ${BUILTIN_DRIVER_IDS.join(', ')}); resolve an authored spelling with resolveDriverId first.`,
    );
  }
  return DRIVER_CONFIG_JSON_SCHEMAS[id]();
}

/** One problem found in a `datasource.config`, path-relative to the config object. */
export interface DriverConfigIssue {
  /** Property path inside `config` (empty for a whole-object problem). */
  path: (string | number)[];
  message: string;
}

/**
 * Validate a `datasource.config` against its driver's contract.
 *
 * Returns `{ known: false }` for a driver the platform ships no contract for,
 * so callers can distinguish "checked and clean" from "nothing to check
 * against" — a distinction the silent-strip failure mode depends on nobody
 * making. Never throws.
 */
export function validateDriverConfig(
  driver: unknown,
  config: unknown,
): { known: false } | { known: true; issues: DriverConfigIssue[] } {
  const schema = getDriverConfigSchema(driver);
  if (!schema) return { known: false };
  const result = schema.safeParse(config ?? {});
  if (result.success) return { known: true, issues: [] };
  return {
    known: true,
    issues: result.error.issues.map((issue) => ({
      path: [...issue.path] as (string | number)[],
      message: issue.message,
    })),
  };
}
