// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Storage-driver resolution for `objectstack serve`'s LEGACY path — the CLI
 * host of the driver vocabulary.
 *
 * Which boots reach it, measured rather than assumed: only a `serve` that does
 * NOT boot through the runtime library — `OS_MODE=off|none|legacy`,
 * `bootMode: 'off'`, or a host config carrying instantiated plugins
 * (`shouldBootWithLibrary` in `utils/plugin-detection.ts`), and then only when
 * no plugin already provides a driver. Every ordinary `os dev` / `os start` /
 * `os serve` boot (over a config or an artifact) and every `os migrate`
 * subcommand resolve their store in `@objectstack/runtime` instead
 * (`resolveStandaloneDatabase`), which is the OTHER host
 * `driver-vocabulary-parity.test.ts` holds this one equal to.
 *
 * Extracted from serve.ts so the driver dispatch is unit-testable in isolation
 * (mirrors utils/telemetry-datasource.ts and utils/plugin-detection.ts). Two
 * concerns:
 *
 *   1. {@link resolveDriverType} — pick a canonical driver KIND from the
 *      explicit `OS_DATABASE_DRIVER` override plus the `OS_DATABASE_URL` scheme.
 *   2. {@link resolveStorageDefinition} — translate that kind + URL into the
 *      `default` datasource DEFINITION (`{ driverId, config }`). Since #3826
 *      the CLI constructs no driver here: the runtime's
 *      `DefaultDatasourcePlugin` connects the definition at boot through the
 *      shared `DatasourceConnectionService`, so the config-load fallback shares
 *      the same connect path, failure verdict, and escape hatch as every other
 *      datasource.
 *
 * ## #3276, and then the retirement — the `memory` driver is no longer a boot store
 *
 * #3276 found the `memory` driver advertised (`--database-driver memory`,
 * `OS_DATABASE_DRIVER=memory`, a `memory://` URL scheme) with no dispatch arm,
 * so selecting it silently became SQLite's `:memory:` default — a *different*
 * engine — or, in production, no driver at all. It closed that "declared ≠
 * enforced" gap the honouring way: `memory` built the mingo `InMemoryDriver`, in
 * dev AND production, and never SQLite `:memory:`.
 *
 * The engine was later RETIRED as a boot store, the other way to close the same
 * kind of gap. It refuses every tenant-scoped read by design, so a boot on it
 * signed in a seeded admin and then answered 503 to every data request: a whole
 * advertised mode that could not serve data, with no committed user to keep it
 * for. The retirement lives at the DECLARATION, never at this consumer: the
 * spec's driver table withdrew `memory`, `mingo` and `in-memory` from its
 * selection face and kept them on the config-contract face (a stored
 * `datasource.driver: memory` still parses), so the `--database-driver`
 * allowlist and this resolver's selection lookup drop the spellings by
 * derivation. What this file still owes is the refusal's WORDING and its two
 * doors — {@link inferDriverTypeFromUrl} for the `memory://` / `mingo://`
 * schemes, and {@link resolveStorageDefinition} for the spellings — both of
 * which name the replacement instead of reading as a typo. The sentence itself
 * is the runtime's (`retiredMemoryEngineMessage`), so the two hosts cannot
 * describe the retirement differently.
 *
 * #3276's distinction survives as the replacement: `OS_DATABASE_URL=:memory:`
 * was always `sqlite` (SQLite's in-memory mode), and it is now the way to ask
 * for an in-memory database at all.
 *
 * ## MongoDB is refused the same way
 *
 * The platform no longer supports it. Its spellings left the selection face in
 * the same table, and the two doors here refuse them and the `mongodb://` /
 * `mongodb+srv://` schemes in the runtime's words
 * (`retiredMongodbDriverMessage`), which name PostgreSQL, MySQL and the page on
 * moving the data.
 *
 * ## #5602 — `libsql://` is now WIRED, through an optional package
 *
 * `turso`/libSQL used to be the mirror image of the #3276 bug: recognized as a
 * kind and then refused, because `@objectstack/driver-turso` shipped outside the
 * open-source distribution. #4645 moved that package into this repo, which
 * retired the reason for the refusal — while `os start`'s own help still
 * advertised `--database libsql://my-db.turso.io`, an example that exited 1.
 *
 * The maintainer's ruling (#5602, 2026-08-06) wires it as an **optional peer +
 * dynamic import**: `libsql://` / `*.turso.io` resolves to a `turso` definition,
 * and the CLI loads {@link loadTursoDriverFactory} to build the driver. The
 * package is NOT a hard dependency — it drags `@libsql/client`, so a default
 * install stays as light as it was. When it is absent the boot fails LOUDLY with
 * the exact install command ({@link MissingDriverPackageError}); it never falls
 * back to SQLite, which is the #3276 lesson kept intact: a silent step-down onto
 * a *different* engine writes an operator's data into the wrong database.
 *
 * ## Commit 68f5eccb1 — the loader itself lives in the runtime now
 *
 * That loader used to be written out twice: here, and in
 * `packages/runtime/src/turso-driver-factory.ts` (#5820, for `os migrate` /
 * `createStandaloneStack`). The two were kept equal BY HAND — one decision, two
 * implementations, which is the #3741 → #3758 shape that goes wrong three months
 * later. It had already started: commit e2798fab7 moved this half onto `@objectstack/spec`'s
 * shared driver vocabulary and left the runtime half on a private
 * `Set(['turso', 'libsql'])`.
 *
 * The dependency direction allows cli → runtime, so the runtime owns it and this
 * file consumes it. `MissingDriverPackageError` is RE-EXPORTED, not re-declared:
 * `serve.ts` decides fatality with `e instanceof MissingDriverPackageError`, and
 * two same-named classes would make that predicate silently stop matching —
 * a fatal branch degraded to a non-fatal one with no diagnostic anywhere.
 * `storage-driver.test.ts` pins that identity directly.
 *
 * What stays on this side is what is genuinely CLI semantics, not a copy:
 * {@link UnsupportedDriverError} (the ruling keeps it here), the definition
 * resolver below, and the dynamic-import thunk — see
 * {@link loadTursoDriverFactory} for why the import specifier cannot move.
 */

import type {
  IDatasourceDriverFactory,
} from '@objectstack/service-datasource';
import {
  devAutoMigrateConfig,
  loadTursoDriverFactory as loadRuntimeTursoDriverFactory,
  namesRetiredMemoryEngine,
  namesRetiredMongodbDriver,
  normalizeDatabaseUrl,
  retiredMemoryEngineMessage,
  retiredMongodbDriverMessage,
  sqliteFilenameFromUrl,
  type LoadTursoDriverFactoryOptions,
} from '@objectstack/runtime';
import {
  type BuiltinDriverId,
  DATABASE_DRIVER_SELECTION_ALIASES,
  driverHasLocalDefault,
  resolveDatabaseDriverId,
} from '@objectstack/spec/data';

/**
 * The libSQL/Turso loader's single-sourced surface, re-exported so this module
 * stays the CLI's one door to storage-driver concerns (commit 68f5eccb1). These are the
 * runtime's declarations, not copies of them — in particular
 * {@link MissingDriverPackageError} is ONE class across both packages.
 */
export {
  isTursoDriverId,
  MissingDriverPackageError,
  TURSO_DRIVER_PACKAGE,
  TURSO_DRIVER_INSTALL_COMMAND,
} from '@objectstack/runtime';
export type { LoadTursoDriverFactoryOptions } from '@objectstack/runtime';

/** Engines the shared sqlite step-down (`resolveSqliteDriver`) can produce. */
export type SqliteFamilyEngine = 'better-sqlite3' | 'sqlite-wasm' | 'memory';

/**
 * Where each no-local-default kind's connection target actually comes from —
 * the one clause that differs between their otherwise identical refusals.
 *
 * Covers exactly the kinds the shared table marks `hasLocalDefault: false`.
 * That set is runtime data from `@objectstack/spec`, not a type, so the
 * completeness of this table is pinned by a test rather than by the compiler
 * (`driver-vocabulary-parity.test.ts`) — the point either way is that a driver
 * cannot get another driver's example and send an operator to the wrong server.
 */
const MISSING_URL_EXAMPLES: Readonly<Partial<Record<BuiltinDriverId, string>>> = {
  postgres: 'postgres://user:password@host:5432/dbname',
  mysql: 'mysql://user:password@host:3306/dbname',
  turso:
    'libsql://my-db.turso.io with OS_DATABASE_AUTH_TOKEN / --database-auth-token, '
    + 'or file:./data/objectstack.db for a local libSQL file',
};

/**
 * The refusal for "you named a driver whose database lives somewhere I cannot
 * guess, and then did not tell me where" (commit e2798fab7's fork 2).
 *
 * Generalized from the wording `turso` has carried since #5602, because that
 * wording was already right for every one of these kinds — the maintainer's
 * ruling is that all four say it, on both hosts, instead of three of them
 * inventing a different wrong default. It is a FIX instruction: it names the
 * variable to set, shows the shape, and states what booting anyway would have
 * cost, because the failure it replaces (connecting to some localhost the
 * operator never named) is one that LOOKS like success.
 */
function missingUrlMessage(kind: BuiltinDriverId): string {
  // The fallback is deliberately TRUE rather than borrowed from another arm: a
  // driver added to the shared table with `hasLocalDefault: false` and no example
  // here still gets a correct instruction. `driver-vocabulary-parity.test.ts` pins
  // that every such id HAS an example, so the generic branch stays unused rather
  // than quietly becoming the normal answer.
  const example = MISSING_URL_EXAMPLES[kind] ?? 'the URL of the database this driver connects to';
  return (
    `The \`${kind}\` driver was selected (OS_DATABASE_DRIVER / --database-driver) but no database `
    + `URL was given, and ${kind} has no local default to fall back on — its database lives on a `
    + 'server or endpoint this process cannot guess. Set OS_DATABASE_URL (or --database) to it — '
    + `e.g. ${example}. Booting on a guessed default instead would connect you `
    + 'to a database you never named, and every write would land in the wrong place.'
  );
}

/**
 * Thrown by {@link resolveStorageDefinition} for a driver selection that cannot
 * become a datasource definition. Two cases since commit e2798fab7:
 *
 *  - a spelling no builtin claims (`--database-driver sqlite3`), which used to
 *    fall through to the dev SQLite default while `os migrate` refused the same
 *    value by name. A spelling of a retired engine (`memory`, `mingo`,
 *    `in-memory`, `mongodb`, `mongo`) is this case too, with the retirement's own
 *    wording, and so are their URL schemes, which
 *    {@link inferDriverTypeFromUrl} refuses — as it refuses every
 *    `<scheme>://` it does not recognise, naming the scheme only;
 *  - a recognized kind with **no local default** selected with **no URL**
 *    (`postgres` / `mysql` / `turso`). Only `turso` refused before;
 *    the others guessed — `url: undefined` into `pg` — and connected an operator to a
 *    database they never named. The ruling generalizes the refusal instead.
 *
 * Not the "package missing" case: that is {@link MissingDriverPackageError}, which
 * says something completely different to the operator (install this, versus tell me
 * where the database is).
 *
 * The whole point of surfacing this as a *typed* error is so `serve.ts` can fail
 * LOUDLY (fatal) instead of letting the selection fall through to the SQLite
 * default. That silent fall-through is the same "declared ≠ enforced" bug as
 * #3276 (the CLI advertised `memory`/`turso` but had no dispatch branch, so both
 * silently became SQLite-in-memory).
 */
export class UnsupportedDriverError extends Error {
  /**
   * The selection that was refused.
   *
   * Read {@link recognized} before treating this as a driver id: for the
   * unknown-spelling case it is the operator's raw token (`sqlite3`), NOT a
   * canonical kind.
   */
  readonly driverType: string;
  /**
   * Was the refused selection a driver this CLI KNOWS (`turso` with no URL), or
   * a spelling nothing claims (`--database-driver sqlite3`)?
   *
   * Both are fatal and both are this class — `serve.ts` re-throws on the type,
   * and an operator needs the same "stop, do not fall back to SQLite" outcome
   * either way. But they are not the same fact, and a consumer asking "which
   * driver kinds exist" must not read an unrecognized token as one.
   *
   * That consumer is real: `commands/database-driver-allowlist.pin.test.ts`
   * (#6860) derives the canonical kinds by using {@link resolveStorageDefinition}
   * as its oracle and reading `driverType` out of this error. When commit e2798fab7 taught
   * the resolver to refuse unknown spellings too, that oracle started reporting
   * every stray string literal in this file (`safe`, `on-disconnect`, `factory`)
   * as a driver kind. This flag is what keeps the two answers apart.
   */
  readonly recognized: boolean;
  constructor(driverType: string, message: string, opts: { recognized?: boolean } = {}) {
    super(message);
    this.name = 'UnsupportedDriverError';
    this.driverType = driverType;
    // Defaults to `true` so the call sites predating commit e2798fab7 (turso with no URL) keep
    // their meaning without restating it.
    this.recognized = opts.recognized ?? true;
  }
}

/**
 * The `OS_DATABASE_URL` spellings {@link inferDriverTypeFromUrl} classifies, in
 * the order the runtime host's refusal lists them — the sentence an operator
 * reads when the scheme they typed is none of these.
 *
 * Written out rather than derived because the classifier is a chain of regexes,
 * not a table. What keeps the two from drifting is
 * `driver-vocabulary-parity.test.ts`, which drives BOTH hosts over the same
 * URLs and holds their verdicts equal.
 */
const RECOGNISED_DATABASE_URL_SCHEMES =
  'postgres:// (or postgresql://, pg://), mysql:// (or mysql2://), '
  + 'libsql:// or an https:// *.turso.* URL (optional @objectstack/driver-turso), wasm-sqlite://, '
  + 'file: (or sqlite:), or a file path with no scheme; :memory: is SQLite\'s in-memory database';

/**
 * The refusal for an `OS_DATABASE_URL` whose `<scheme>://` no arm recognises.
 *
 * It names the SCHEME and never the URL: the URL is where postgres/mysql/mongodb
 * credentials ride, and this sentence is printed to the console on the way out.
 */
function unsupportedUrlSchemeMessage(scheme: string): string {
  return (
    `Unsupported database URL scheme "${scheme}" (OS_DATABASE_URL / --database). `
    + `Supported: ${RECOGNISED_DATABASE_URL_SCHEMES}. `
    + 'Booting on the SQLite default instead would silently ignore the database you named '
    + 'and write into one you never chose. Fix the URL, or unset it.'
  );
}

/**
 * Infer a canonical driver kind from an `OS_DATABASE_URL` scheme.
 * Returns `''` only when the URL is absent or blank (the caller then falls back
 * to the dev default / registers nothing in production).
 *
 * Throws {@link UnsupportedDriverError} for `memory://` and `mingo://`: they name
 * the in-memory engine, which is no longer a boot store. Returning `''` instead
 * would let a dev boot fall through to the SQLite default in silence — the
 * #3276 shape again — and returning a kind would leave the refusal to
 * {@link resolveStorageDefinition}, whose spelling refusal names
 * `OS_DATABASE_DRIVER`, a variable this operator never set.
 *
 * Throws it for `mongodb://` and `mongodb+srv://` too, for the same two reasons.
 *
 * Throws it too for any other `<scheme>://` no arm below recognises
 * (`redis://…`), for the same two reasons. That URL used to answer `''`, so
 * `serve --dev` booted the SQLite `:memory:` default and threw away the database
 * the operator named without a word, and a production boot met the no-storage
 * refusal, which tells an operator who DID set `OS_DATABASE_URL` to set it.
 *
 * The arms are the runtime host's (`detectDriverFromUrl` in
 * `packages/runtime/src/standalone-stack.ts`), so the two hosts give one answer
 * per URL: `pg://` is postgres, and a value with no scheme is a SQLite file
 * path, whatever its extension. The runtime refuses every other
 * `<scheme>://`, so refusing it here takes away nothing that host means to
 * accept. An OPAQUE scheme (`jdbc:…`, `redis:h`) gets the same answer: both
 * hosts refuse it, naming the scheme, and `driver-vocabulary-parity.test.ts`
 * holds the two equal.
 */
export function inferDriverTypeFromUrl(url: string | undefined): string {
  if (!url) return '';
  const u = url.trim();
  // Blank is absent, as the runtime host's URL resolution reads it — never a
  // file path named by whitespace (the scheme-less arm below would take it).
  if (!u) return '';
  // `pg://` is the runtime host's spelling too (`detectDriverFromUrl`).
  if (/^(postgres(ql)?|pg):\/\//i.test(u)) return 'postgres';
  if (/^mysql2?:\/\//i.test(u)) return 'mysql';
  // libSQL / Turso URLs classify as `turso`, and since #5602 that classification
  // CONSTRUCTS: resolveStorageDefinition returns a `turso` definition and the CLI
  // loads @objectstack/driver-turso (an optional package) to build it. Leaving them
  // unrecognized — returning '' — would fall through to the SQLite default and
  // silently ignore the remote connection, which is the bug this branch exists for;
  // that stays true whether the driver package is installed (connect) or not (loud
  // MissingDriverPackageError).
  if (/^libsql:\/\//i.test(u)) return 'turso';
  if (/^https?:\/\//i.test(u) && /\.turso\./i.test(u)) return 'turso';
  if (/^wasm-sqlite:\/\//i.test(u)) return 'sqlite-wasm';
  // A `*.wasm.db` file name selects the WASM engine only for a FILE: a `file:` /
  // `sqlite:` URL or a value with no scheme (both returns below). Tested here,
  // ahead of every scheme check, it let the name rescue a scheme nothing
  // recognises (`redis://h/x.wasm.db`, `jdbc:x/x.wasm.db`) into a SQLite file.
  const wasmFile = /\.wasm\.db$/i.test(u);
  // The retired in-memory engine's two schemes — character-for-character the
  // runtime's `detectDriverFromUrl` arm, so the two hosts recognise and refuse
  // the same URLs. Kept ABOVE the sqlite test so it is not shadowed, and
  // deliberately distinct from sqlite's `:memory:` pseudo-file below, which is
  // the replacement this refusal names.
  //
  // The refusal names the SCHEME, never the URL: both schemes accept anything
  // after the `//`, a `user:password@` and a `?authToken=` included, and this
  // sentence is printed to the console on the way out. The subject is the
  // runtime host's own (`refuseRetiredMemoryEngine` in
  // `packages/runtime/src/standalone-stack.ts`, module-local there, so written
  // out here), and `driver-vocabulary-parity.test.ts` holds the two equal.
  // The scheme is also what the error carries as `driverType`, as the
  // unrecognised-scheme refusal below does.
  const retiredScheme = /^(memory|mingo):\/\//i.exec(u)?.[0];
  if (retiredScheme) {
    throw new UnsupportedDriverError(
      retiredScheme,
      retiredMemoryEngineMessage(`An OS_DATABASE_URL with the "${retiredScheme}" scheme`),
      // Not a kind this resolver can produce — `database-driver-allowlist.pin`
      // reads `recognized` to tell the two apart.
      { recognized: false },
    );
  }
  // MongoDB's two schemes, by the same rules: recognised, refused, and named by
  // the scheme alone, because this URL is where its credentials ride.
  const mongoScheme = /^mongodb(\+srv)?:\/\//i.exec(u)?.[0];
  if (mongoScheme) {
    throw new UnsupportedDriverError(
      mongoScheme,
      retiredMongodbDriverMessage(`An OS_DATABASE_URL with the "${mongoScheme}" scheme`),
      { recognized: false },
    );
  }
  if (/^file:/i.test(u) || /^sqlite:/i.test(u)) return wasmFile ? 'sqlite-wasm' : 'sqlite';
  // What is left with a scheme is refused, naming the scheme and never the URL:
  //  - an unrecognised `<scheme>://` (`redis://…`). Refusing it here, rather
  //    than letting a name that ends `.db` reach SQLite, is what keeps
  //    `redis://h/x.db` refused, as the runtime host refuses it;
  //  - an OPAQUE scheme, two or more characters and a `:` with no `//`
  //    (`jdbc:postgresql://…`, `redis:h`), rather than opening a SQLite file at
  //    a path made of the URL. The runtime host's `detectDriverFromUrl` refuses
  //    it by the same rule, and `driver-vocabulary-parity.test.ts` holds the
  //    two equal.
  // A single letter and a `:` is a drive (`C:\data\app`, `C:/data/app`), not
  // a scheme, and stays a path.
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(u)?.[0] ?? /^[a-z][a-z0-9+.-]+:/i.exec(u)?.[0];
  if (scheme) {
    throw new UnsupportedDriverError(
      scheme,
      unsupportedUrlSchemeMessage(scheme),
      // Not a kind this resolver can produce — `database-driver-allowlist.pin`
      // reads `recognized` to tell the two apart.
      { recognized: false },
    );
  }
  // No scheme at all: a SQLite file path — `:memory:`, `./app.db`, `data/app`.
  return wasmFile ? 'sqlite-wasm' : 'sqlite';
}

/**
 * Combine the explicit `OS_DATABASE_DRIVER` override with URL-scheme inference
 * into the canonical driver kind. An explicit driver always wins over the URL.
 */
export function resolveDriverType(
  explicitDriver: string | undefined,
  databaseUrl: string | undefined,
): string {
  const explicit = (explicitDriver ?? '').toLowerCase().trim();
  return explicit || inferDriverTypeFromUrl(databaseUrl);
}

export interface ResolveStorageDefinitionOptions {
  /** Raw `OS_DATABASE_URL` (scheme stripped per-branch, as the old constructor did). */
  databaseUrl?: string;
  /** Dev mode — arms the sqlite step-down + the loosen-only auto-migrate (#2186). */
  isDev: boolean;
  /**
   * `OS_DATABASE_AUTH_TOKEN` / `TURSO_AUTH_TOKEN` (`--database-auth-token`) — the
   * libSQL/Turso JWT. Read only by the `turso` branch; every other kind carries its
   * credentials inside the URL. It rides in the definition's `config` exactly like
   * the postgres/mysql password rides inside `config.url`: the config reaches the
   * driver factory and nothing else — the boot banner redacts it
   * (`redactConnectionUrl`) and no code-origin definition is persisted.
   */
  authToken?: string;
}

/**
 * A `default`-datasource DEFINITION for a canonical driver kind (#3826).
 *
 * This replaced `createStorageDriver`: serve no longer constructs a driver and
 * wraps it in `DriverPlugin` — it hands `{ driverId, config }` to the runtime's
 * `DefaultDatasourcePlugin`, which connects it at boot through the shared
 * `DatasourceConnectionService` (one connect path, one failure verdict, one
 * `OS_ALLOW_DRIVER_CONNECT_FAILURE` escape hatch, retained status in
 * Setup → Datasources). URL→config translation stays here — a host concern,
 * exactly like `standalone-stack`'s.
 *
 * Two knowingly-static fields, because nothing is constructed yet:
 *  - `label`/`trackName` name the REQUESTED engine. The dev sqlite step-down
 *    (#2229) may resolve to wasm/in-memory at connect; its own banner says so.
 *  - `sqliteFilePath` keys the telemetry-sibling provisioning. The old
 *    `resolution.engine !== 'memory'` refinement is unknowable pre-connect;
 *    the telemetry provision's OWN step-down check (`telemetry.engine !==
 *    'memory'`) still guards the ABI-broken case.
 */
export interface StorageDefinitionResolution {
  /** Driver id the shared datasource factory can build. */
  driverId: string;
  /** Factory config, incl. the `autoMigrate`/`persist` host passthroughs. */
  config: Record<string, unknown>;
  /** Short name for the boot banner's plugin list (serve.ts `trackPlugin`). */
  trackName: string;
  /** Human label for the startup banner's "driver" row (requested engine). */
  label: string;
  /** Display-shaped database URL for the startup banner (e.g. `:memory:`). */
  displayUrl: string | undefined;
  /** On-disk sqlite path the telemetry datasource is provisioned next to. */
  sqliteFilePath?: string;
}

/**
 * Resolve the `default` datasource definition for a canonical driver kind.
 * Returns `null` when nothing matches and we are NOT in dev (production with an
 * unknown/absent driver registers no datasource, so the missing driver surfaces
 * loudly downstream — the pre-#3826 behavior).
 *
 * Throws {@link UnsupportedDriverError} for a recognized kind that cannot become a
 * definition at all — today only `turso`/libSQL selected with no URL to connect to.
 * serve.ts surfaces that as a fatal, actionable boot error so the selection never
 * silently degrades to SQLite. (The other libSQL failure — the optional driver
 * package not installed — belongs to {@link loadTursoDriverFactory}, not here: this
 * function is synchronous and does no I/O.)
 */
export function resolveStorageDefinition(
  driverType: string,
  opts: ResolveStorageDefinitionOptions,
): StorageDefinitionResolution | null {
  const { databaseUrl, isDev, authToken } = opts;
  // #2186's dev self-heal is NOT decided here (#21733). Every arm below spreads
  // `devAutoMigrateConfig(<its kind>, isDev)` — the ONE decision, in
  // `@objectstack/runtime`, that the standalone stack's `default` datasource
  // reads too — so which kinds carry `autoMigrate: 'safe'`, and when, is that
  // module's answer and never this file's. It used to be an inline
  // `isDev ? { autoMigrate: 'safe' } : {}` here, and the standalone stack (every
  // plain `os dev`) had no copy at all.

  // ONE vocabulary since commit e2798fab7 (`@objectstack/spec`'s driver table). The arms
  // below therefore branch on the CANONICAL id and never on a spelling: the
  // hand-written `driverType === 'pg' || driverType === 'postgresql'` chains
  // were half of the fork this card closes — the standalone stack's enum had
  // its own answer, and 10 of 21 spellings disagreed.
  const kind = resolveDatabaseDriverId(driverType);

  // An EXPLICIT selection nothing claims is refused, loudly (commit e2798fab7's fork 1).
  //
  // `driverType` is `explicit || inferDriverTypeFromUrl(url)`, and the inferring
  // half only ever yields a canonical id or `''` — so a non-empty value that
  // resolves to nothing can only have come from an operator naming a driver.
  // It used to fall through to the trailing dev default, i.e. `os dev
  // --database-driver sqlite3` silently booted SQLite while `os migrate` refused
  // the same value by name. Commit cfb549db8 killed that silent fallback on the standalone
  // side; this is its mirror, and it is what makes the two hosts answer the same
  // question the same way for EVERY input rather than only for the legal ones.
  if (driverType && !kind && namesRetiredMemoryEngine(driverType)) {
    // The retired in-memory engine: not a typo, so not "Supported drivers: …" —
    // the operator is told what replaced it, in the sentence every host uses.
    throw new UnsupportedDriverError(
      driverType,
      retiredMemoryEngineMessage(`OS_DATABASE_DRIVER / --database-driver "${driverType}"`),
      { recognized: false },
    );
  }
  if (driverType && !kind && namesRetiredMongodbDriver(driverType)) {
    throw new UnsupportedDriverError(
      driverType,
      retiredMongodbDriverMessage(`OS_DATABASE_DRIVER / --database-driver "${driverType}"`),
      { recognized: false },
    );
  }
  if (driverType && !kind) {
    throw new UnsupportedDriverError(
      driverType,
      `Unsupported driver "${driverType}" (OS_DATABASE_DRIVER / --database-driver). `
        + `Supported drivers: ${DATABASE_DRIVER_SELECTION_ALIASES.join(', ')}. `
        + 'Booting on the SQLite default instead would silently ignore the driver you asked for '
        + 'and write into a local database. Fix the value, or leave the driver unset to '
        + 'let the database URL scheme select it.',
      // NOT a driver kind — `driverType` here is the operator's raw token, and a
      // caller enumerating kinds must not count it as one.
      { recognized: false },
    );
  }

  // Fork 2 (commit e2798fab7): a kind with NO local default, selected with no URL. Every
  // such selection used to be answered by a guess, differently on each side:
  // postgres/mysql got `config.url === undefined` and the `pg`/`mysql2` client
  // then connected to ITS own localhost, a database the operator never named,
  // which is the #3276 class. `turso` already had this refusal; the
  // maintainer's ruling generalizes it rather than leaving one kind honest.
  if (kind && !(databaseUrl ?? '').trim() && !driverHasLocalDefault(kind)) {
    throw new UnsupportedDriverError(kind, missingUrlMessage(kind));
  }

  if (kind === 'sqlite') {
    // The runtime host's file for this URL ({@link sqliteFileFor}), never a
    // second copy of its rule: `sqlite://x.db` and `file://x.db` are `x.db`,
    // never `//x.db` (the filesystem root), `file:///abs/x.db` is `/abs/x.db`,
    // and `FILE:./x.db` is `./x.db`.
    const filePath = sqliteFileFor(databaseUrl, 'sqlite');
    return {
      driverId: 'sqlite',
      config: { filename: filePath, ...devAutoMigrateConfig('sqlite', isDev) },
      trackName: 'SqlDriver',
      label: 'SqlDriver(better-sqlite3)',
      displayUrl: databaseUrl ?? ':memory:',
      // Only the explicit sqlite kind can get a telemetry sibling
      // (`OS_TELEMETRY_DB=<path>`) or has a legacy one to merge back — never
      // the dev-default `:memory:` branch below, which names no file.
      sqliteFilePath: filePath,
    };
  }

  if (kind === 'sqlite-wasm') {
    // The same rule as the sqlite arm, `wasm-sqlite://` included:
    // `sqlite://x.wasm.db` and `file://x.wasm.db` are `x.wasm.db`.
    const filePath = sqliteFileFor(databaseUrl, 'sqlite-wasm');
    return {
      driverId: 'sqlite-wasm',
      // `persist` passthrough: the CLI kept `on-disconnect` semantics here
      // (the factory's default for file-backed wasm is `on-write`).
      // No self-heal for this kind: its contract declares no `autoMigrate`, so
      // the shared decision answers `{}`.
      config: { filename: filePath, persist: 'on-disconnect', ...devAutoMigrateConfig('sqlite-wasm', isDev) },
      trackName: 'SqliteWasmDriver',
      label: 'SqliteWasmDriver',
      displayUrl: databaseUrl ?? ':memory:',
    };
  }

  if (kind === 'postgres') {
    return {
      driverId: 'postgres',
      config: { url: databaseUrl, ...devAutoMigrateConfig('postgres', isDev) },
      trackName: 'PostgresDriver',
      label: 'SqlDriver(pg)',
      displayUrl: databaseUrl,
    };
  }

  if (kind === 'mysql') {
    return {
      driverId: 'mysql',
      config: { url: databaseUrl, ...devAutoMigrateConfig('mysql', isDev) },
      trackName: 'MySQLDriver',
      label: 'SqlDriver(mysql2)',
      displayUrl: databaseUrl,
    };
  }

  // turso / libSQL (#5602): a real definition. The driver itself is built by
  // loadTursoDriverFactory() from the OPTIONAL `@objectstack/driver-turso` package,
  // injected into DefaultDatasourcePlugin as its host factory — the documented seam
  // for "a `default` whose driver the open-core factory cannot build". The connect,
  // the bootCritical fail-fast verdict, the OS_ALLOW_DRIVER_CONNECT_FAILURE escape
  // hatch and the retained Setup → Datasources status are therefore identical to
  // every other kind (#3826); only the construction differs.
  //
  // No `autoMigrate`: unlike the postgres/mysql/sqlite branches, `TursoDriverConfig`
  // declares no such key, so the shared self-heal decision answers `{}` — handing
  // it one would be a config the driver silently ignores. No `sqliteFilePath`
  // either — the telemetry sibling is provisioned next to an on-disk SQLite
  // primary, which a libSQL endpoint is not.
  if (kind === 'turso') {
    // The no-URL refusal is the shared one above; by here a URL is present.
    const url = databaseUrl!.trim();
    return {
      driverId: 'turso',
      config: { url, ...(authToken ? { authToken } : {}), ...devAutoMigrateConfig('turso', isDev) },
      trackName: 'TursoDriver',
      label: 'TursoDriver(libsql)',
      displayUrl: url,
    };
  }

  // Default (no driver configured): dev prefers native SQLite for production-like
  // SQL at native speed; the factory's step-down (#2229) degrades to wasm then
  // in-memory when the native binary is unavailable. Production returns null so
  // a missing driver surfaces loudly downstream.
  if (isDev) {
    return {
      driverId: 'sqlite',
      config: { filename: ':memory:', ...devAutoMigrateConfig('sqlite', isDev) },
      trackName: 'SqlDriver',
      label: 'SqlDriver(better-sqlite3)',
      displayUrl: ':memory:',
      // No sqliteFilePath: the dev-default `:memory:` store never gets a
      // telemetry sibling.
    };
  }

  return null;
}

/**
 * The SQLite file a `default` definition opens for this URL — the runtime
 * host's answer, by the runtime host's rule: `normalizeDatabaseUrl` (`sqlite:` /
 * `sqlite://` are `file:`), then `sqliteFilenameFromUrl` (`file:` / `file://`,
 * and `wasm-sqlite:` for the WASM kind, stripped case-insensitively). This file
 * used to keep its own copy, a case-sensitive `/^file:/` strip, so
 * `file://NAME` opened `//NAME` at the filesystem root, where the runtime host
 * opens `NAME`, and `FILE:./x.db` made a directory named `FILE:.`.
 *
 * An absent or blank URL is `:memory:`: blank is absent, as
 * {@link inferDriverTypeFromUrl} reads it, never a file named by whitespace.
 *
 * A URL the rule refuses is re-raised as {@link UnsupportedDriverError} with
 * the runtime host's own sentence, which names the scheme and never the URL,
 * minus its `[StandaloneStack]` tag — the shape this host's retired-engine
 * refusal already has (`driver-vocabulary-parity.test.ts` holds both).
 * What reaches that is an explicit `sqlite` or `sqlite-wasm` selection over a
 * value that is not a file path, which this host's URL inference never sees —
 * a server URL (`OS_DATABASE_DRIVER=sqlite` beside
 * `postgres://user:password@…`), an unrecognised `<scheme>://`, or an opaque
 * scheme (`jdbc:postgresql://…`, `redis:h`) — and, on the `sqlite` kind, a
 * `file:` that names no file. Each used to build a definition: a non-file value
 * opened a file at a path made of the URL, credentials included, and the empty
 * `file:` declared an empty file name. The type is
 * what makes the refusal fatal: `serve.ts` re-throws this class and swallows
 * every other construction error, so a plain `Error` would boot with no
 * storage at all.
 */
function sqliteFileFor(databaseUrl: string | undefined, kind: 'sqlite' | 'sqlite-wasm'): string {
  const url = normalizeDatabaseUrl(databaseUrl?.trim() ? databaseUrl : ':memory:');
  try {
    return sqliteFilenameFromUrl(url, kind);
  } catch (err) {
    throw new UnsupportedDriverError(kind, (err as Error).message.replace(/^\[StandaloneStack\] /, ''));
  }
}

/**
 * Load the OPTIONAL libSQL/Turso driver package and wrap it as the host driver
 * factory `DefaultDatasourcePlugin` accepts (#5602).
 *
 * A thin delegation to the runtime's single owner since commit 68f5eccb1 — the loading, the
 * error class, the install command, the missing-package wording and the handle
 * shape all live in `@objectstack/runtime`'s `turso-driver-factory.ts`. What this
 * wrapper supplies is the two things that are genuinely the CLI's, and would be a
 * behaviour change if they moved:
 *
 *  1. **The import thunk — the module-resolution ROOT.**
 *     `@objectstack/driver-turso` is an **optional peer** of `@objectstack/cli`
 *     (it drags `@libsql/client` with native bindings, so making it a hard
 *     dependency would weigh down every `npx create-objectstack` install for a
 *     backend most projects do not use) and it is not declared by
 *     `@objectstack/runtime` at all. A dynamic `import()` resolves from the
 *     node_modules tree of the module that EVALUATES it, so letting the runtime's
 *     default thunk serve the CLI would look for the package under
 *     `@objectstack/runtime` — which pnpm's strict layout does not link. An
 *     operator who ran the exact install command the error tells them to run
 *     would still be told the package is missing. The specifier therefore stays
 *     written here, in the package that peer-declares it, and is typed rather
 *     than `as any` for the same reason.
 *  2. **{@link UnsupportedDriverError} for a url-less turso config.** CLI-only
 *     semantics by the ruling commit 68f5eccb1 landed — `serve.ts` re-throws it as a fatal boot
 *     error. Only the error TYPE is chosen here; the message comes from the
 *     runtime, so the wording is not duplicated.
 */
export async function loadTursoDriverFactory(
  opts: LoadTursoDriverFactoryOptions = {},
): Promise<IDatasourceDriverFactory> {
  return loadRuntimeTursoDriverFactory({
    importDriverPackage: opts.importDriverPackage ?? (() => import('@objectstack/driver-turso')),
    missingUrlError:
      opts.missingUrlError ?? ((message: string) => new UnsupportedDriverError('turso', message)),
  });
}
