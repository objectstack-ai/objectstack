// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Shared native-`better-sqlite3` → wasm SQLite step-down for any
 * sqlite-via-`better-sqlite3` construction (issue #2229). Both rungs are
 * SQLite; when neither loads, the caller is refused.
 *
 * ## Why a probe is necessary
 *
 * `better-sqlite3` loads its native `.node` addon LAZILY — not at
 * `require('better-sqlite3')`, and not even at knex construction, but at the
 * first pool-connection acquire (`new Database(file)`), i.e. the first query.
 * So an ABI mismatch (a cached prebuilt binary built for a different Node
 * version — `NODE_MODULE_VERSION` mismatch) is invisible at boot and only
 * surfaces much later as a runtime `Find operation failed` on the first read.
 *
 * This helper makes the failure observable up-front by actively probing: it
 * opens a connection and runs a cheap `SELECT 1`, which forces the native addon
 * to load. (`connect()` alone is NOT a reliable probe: for SQLite it only runs
 * `mkdir` + a `PRAGMA` whose error is swallowed internally — so we additionally
 * issue a raw `SELECT 1`, which propagates the load error.) On failure it steps
 * down:
 *
 *   1. native `better-sqlite3`  — fast, real SQL
 *   2. wasm SQLite              — pure-JS, real SQL + on-disk persistence, slower   [dev only]
 *
 * When neither loads, it throws {@link SqliteEngineUnavailableError}, which
 * names both failures and the commands that repair them. There is no third
 * engine: a third rung used to answer over an in-memory document store, which
 * judges filters, types and unwritten columns differently from SQLite, so an
 * app could pass there and fail on its real database (#47612).
 *
 * ## Dev vs production
 *
 * The wasm step-down is GATED to dev. In production a native load
 * failure is NOT silently swapped for a different engine: the error is re-thrown
 * so it surfaces loudly (fail-closed) instead of an operator unknowingly running
 * on wasm. One place, shared by every sqlite construction site.
 *
 * ## Which probe failures step down, and which do not (#24950)
 *
 * The step-down exists for ONE cause: the native addon failing to LOAD. That is
 * the only failure a different engine can cure. In development, then:
 *
 *   - **The addon cannot load — steps down.** An ABI mismatch (Node's
 *     `ERR_DLOPEN_FAILED`, a `NODE_MODULE_VERSION` message), an addon that was
 *     never built (better-sqlite3 13's loader `require()`s the absent
 *     `build/Release/better_sqlite3.node`, and Node answers
 *     `MODULE_NOT_FOUND`), or a missing `better-sqlite3` package. Today's
 *     path, unchanged.
 *   - **The database FILE cannot be opened or created, or is not a database —
 *     re-thrown, as in production.** A path under a regular file, a parent
 *     directory the driver cannot make, a permission refusal, a directory where
 *     the file should be, a file whose bytes are not a SQLite database, a
 *     database whose header SQLite cannot read.
 *     `SqlDriver.connect()` names these with the operating system's code
 *     (`EEXIST`, `ENOTDIR`, `ENOENT`, `EACCES`, …) or SQLite's
 *     `SQLITE_CANTOPEN` / `SQLITE_NOTADB` / `SQLITE_CORRUPT`; see
 *     {@link isSqliteFileOpenFailure}.
 *     A file that is not a database used to step down to wasm SQLite, whose
 *     open moved the operator's file aside and wrote an empty database in its
 *     place (#24960). Every rung opens
 *     the same file, so no rung can cure this. Before, the step-down answered
 *     in its place, with a store that never read the file. So a
 *     declared datasource that could not answer one query read `connected`,
 *     and a maintenance command reported a store it never opened as examined
 *     and clean. Now the datasource's connect fails and its connection state
 *     says so. That holds for every datasource, the primary included.
 *     `connect()` makes the directory before the addon loads, so a path the
 *     driver cannot make is refused at the native rung even when the addon
 *     could not have loaded.
 *   - **The addon cannot load and the file is not one wasm SQLite can read —
 *     re-thrown at the wasm rung (#25019).** A native addon that cannot load
 *     never reads the file, so a file that is not a database, or a damaged
 *     one, reaches the wasm rung. wasm SQLite refuses it with the same
 *     `SQLITE_NOTADB` / `SQLITE_CORRUPT` and leaves it as it was found; it
 *     used to move it aside and connect over an empty database.
 *
 * An ABSENT file in a directory that exists, or can be made, is not an open
 * failure: the driver makes the directory and SQLite creates the file. A dev
 * boot on a fresh checkout keeps working.
 *
 * Every other native probe failure goes on to wasm SQLite, and every other wasm
 * failure is refused with both failures named.
 */

import type { SqliteAbsentFileMode } from '@objectstack/driver-sql';
import { SQLITE_WASM_DRIVER_INSTALL_COMMAND } from './default-datasource-driver-factory.js';

/** Which engine the resolver ultimately produced. */
export type SqliteFallbackEngine = 'better-sqlite3' | 'sqlite-wasm';

export interface ResolveSqliteDriverOptions {
  /**
   * SQLite filename — `:memory:` for an ephemeral database, or an absolute /
   * relative path for a persistent file. Preserved across the wasm fallback so
   * a persistent `file:` database keeps its on-disk persistence through wasm.
   * Pass the raw filename (callers strip any `file:` / `sqlite:` scheme first).
   */
  filename: string;
  /**
   * Gates the wasm step-down. When `true` (dev) a native ABI/load failure steps
   * down to wasm SQLite with a warning, and is refused when wasm cannot load
   * either. When `false` (production) the
   * native driver is returned unprobed so a failure surfaces loudly at first use
   * (fail-closed) — we never silently degrade behind the operator's back.
   * Defaults to `process.env.NODE_ENV === 'development'`.
   */
  dev?: boolean;
  /** Forwarded to the native SqlDriver (dev loosen-only self-heal, #2186). */
  autoMigrate?: 'off' | 'safe';
  /** Forwarded to the SQL drivers (external schema mode, ADR-0015). */
  schemaMode?: string;
  /**
   * What to do when {@link filename} names a file that does not exist (#6743).
   * Forwarded to the native driver, and applied to the wasm rung too — a
   * step-down must not create the file the caller asked us not to create.
   * Defaults to `'create'`, i.e. SQLite's own behaviour.
   */
  sqliteAbsentFile?: SqliteAbsentFileMode;
  /**
   * Warning sink for the step-down messages. Defaults to `console.warn`.
   * `serve.ts` passes a `chalk.yellow` wrapper so the banner stays consistent.
   */
  warn?: (message: string) => void;
}

export interface ResolvedSqliteDriver {
  /** The concrete engine driver to register (e.g. via `DriverPlugin`). */
  driver: any;
  /** Which engine actually resolved. */
  engine: SqliteFallbackEngine;
  /** Banner label, matching `serve.ts`'s existing strings. */
  label: string;
}

/**
 * Warning emitted when native `better-sqlite3` is unavailable but wasm SQLite
 * loads. Kept byte-for-byte identical to the original `serve.ts` text so the
 * dev experience is the same regardless of which construction site triggers it.
 */
export const NATIVE_SQLITE_WASM_FALLBACK_WARNING =
  '  ⚠ native better-sqlite3 unavailable (ABI mismatch or not built) — dev using wasm SQLite (real SQL, slower).\n' +
  '    Rebuild better-sqlite3 for native speed, or set OS_DATABASE_DRIVER=sqlite-wasm to silence this.';

/**
 * The command that makes native SQLite loadable again: a rebuild of the addon,
 * or the install of the package where the project does not have it (knex then
 * names the bare specifier, where an absent addon is a path into the package).
 */
function nativeRepairCommand(nativeReason: string): string {
  return nativeReason.includes("Cannot find module 'better-sqlite3'")
    ? 'npm install better-sqlite3   (with pnpm: pnpm add better-sqlite3)'
    : 'npm rebuild better-sqlite3   (with pnpm: pnpm rebuild better-sqlite3)';
}

/** The innermost `cause`, without Node's require stack: what the loader said, not what wrapped it. */
function loadFailureReason(err: unknown): string {
  let current = err;
  for (let depth = 0; depth < 8; depth += 1) {
    const cause = (current as { cause?: unknown } | null | undefined)?.cause;
    if (cause === undefined || cause === null) break;
    current = cause;
  }
  const message = current instanceof Error ? current.message : String(current);
  return message.split('\nRequire stack:', 1)[0]!.replace(/\s*\n\s*/g, ' ').trim() || 'no reason given';
}

/**
 * Neither build of SQLite could be loaded in development, so no database was
 * opened (#47612). The message says why each one failed and which command
 * repairs it. `cause` is the native failure, the engine to repair first.
 *
 * A caller tells this apart by class or by `name`: it carries no `code`, as it
 * is a broken install for the operator to fix, not an answer to a request.
 */
export class SqliteEngineUnavailableError extends Error {
  readonly cause: unknown;
  /** What `better-sqlite3` failed with. */
  readonly nativeError: unknown;
  /** What `@objectstack/driver-sqlite-wasm` failed with. */
  readonly wasmError: unknown;
  constructor(args: { filename: string; nativeError: unknown; wasmError: unknown }) {
    const nativeReason = loadFailureReason(args.nativeError);
    super(
      `Cannot open the SQLite database "${args.filename}": neither build of SQLite can be loaded, and no other store is opened in its place.\n` +
        `  better-sqlite3 (native): ${nativeReason}\n` +
        `  @objectstack/driver-sqlite-wasm: ${loadFailureReason(args.wasmError)}\n` +
        `Repair either one (with -g where the CLI is installed globally), then start again:\n` +
        `  ${nativeRepairCommand(nativeReason)}\n` +
        `  ${SQLITE_WASM_DRIVER_INSTALL_COMMAND}`,
    );
    this.name = 'SqliteEngineUnavailableError';
    this.cause = args.nativeError;
    this.nativeError = args.nativeError;
    this.wasmError = args.wasmError;
  }
}

/** `:memory:` and other `:`-prefixed pseudo-filenames are never persisted. */
function isEphemeralFilename(filename: string): boolean {
  return filename === ':memory:' || filename.startsWith(':');
}

/**
 * Is this probe failure the database FILE failing to open or be created, not
 * being a database at all, or being one SQLite cannot read, as opposed to the
 * native addon failing to load (#24950, #24960, #25019)? Judged on the thrown
 * value's own `code` alone, never on its
 * message. `SqlDriver.connect()` is what refuses such a file, with a
 * `SqliteDatabaseFileError` whose `code` is the answer it got:
 *
 *   - an operating-system error code (`EEXIST`, `ENOTDIR`, `ENOENT`, `EACCES`,
 *     `EPERM`, `EROFS`, …), from making the file's directory. These codes are
 *     `E` plus capital letters and digits, with no underscore;
 *   - SQLite's `SQLITE_CANTOPEN`: the directory is there, and SQLite still
 *     cannot open the file. Only a LOADED addon can answer with a SQLite code;
 *   - SQLite's `SQLITE_NOTADB`: the file opens, and its bytes are not a SQLite
 *     database. wasm SQLite reads the same bytes and refuses them with the
 *     same code, so stepping down cannot cure it;
 *   - SQLite's `SQLITE_CORRUPT` (#25019): the file is a SQLite database whose
 *     header or schema SQLite cannot read, such as one truncated inside its
 *     header. The connection's first statement answers it only for damage of
 *     that kind. wasm SQLite refuses the same file with the same code.
 *
 * The same predicate judges the wasm rung's failure (#25019): wasm SQLite's
 * open refuses a file it cannot read with `SQLITE_NOTADB` or `SQLITE_CORRUPT`,
 * and `SqlDriver.connect()` names it exactly as it names the native answer.
 *
 * An addon that cannot load never carries any of these. It surfaces at the
 * probe's `SELECT 1`, whose failure `SqlDriver.execute()` hands back as
 * `DATABASE_ERROR`, with the load error as its `cause`: Node's
 * `ERR_DLOPEN_FAILED`, or `MODULE_NOT_FOUND` (an addon that was never built:
 * better-sqlite3 13's loader `require()`s the absent
 * `build/Release/better_sqlite3.node`). A missing `better-sqlite3` package
 * fails at construction with knex's install hint, which has no code. None of
 * these matches.
 *
 * ⛔ No message text is read. A failure this misses goes on to the next engine.
 */
function isSqliteFileOpenFailure(err: unknown): boolean {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  if (typeof code !== 'string') return false;
  return /^E[A-Z0-9]+$/.test(code) || code === 'SQLITE_CANTOPEN' || code === 'SQLITE_NOTADB' || code === 'SQLITE_CORRUPT';
}

/** Best-effort close of a probe driver that failed; its own error is not the answer. */
async function closeQuietly(driver: any): Promise<void> {
  if (typeof driver?.disconnect !== 'function') return;
  try {
    await driver.disconnect();
  } catch {
    /* ignore */
  }
}

/**
 * Probe a `better-sqlite3` SQLite construction and, in dev, step down to wasm
 * SQLite when the native addon cannot load. A database file that cannot be
 * opened or created is re-thrown instead, in dev as in production (#24950).
 *
 * @throws {SqliteEngineUnavailableError} in dev, when neither engine loads.
 *
 * @see {@link ResolveSqliteDriverOptions}
 */
export async function resolveSqliteDriver(
  opts: ResolveSqliteDriverOptions,
): Promise<ResolvedSqliteDriver> {
  const { filename } = opts;
  const dev = opts.dev ?? process.env.NODE_ENV === 'development';
  const warn =
    opts.warn ??
    ((message: string) => {
      try {
        console.warn(message);
      } catch {
        /* ignore */
      }
    });

  const { SqlDriver, resolveSqliteAbsentFileTarget } = await import('@objectstack/driver-sql');

  const buildNative = () =>
    new SqlDriver({
      client: 'better-sqlite3',
      connection: { filename },
      useNullAsDefault: true,
      ...(opts.autoMigrate ? { autoMigrate: opts.autoMigrate } : {}),
      ...(opts.schemaMode ? { schemaMode: opts.schemaMode } : {}),
      ...(opts.sqliteAbsentFile ? { sqliteAbsentFile: opts.sqliteAbsentFile } : {}),
    } as any);

  /**
   * The filename the wasm rung must open (#6743). `SqliteWasmDriver` has no
   * `sqliteAbsentFile` of its own — it is constructed straight from a filename
   * — so the step-down resolves the driver's OWN judgement here rather than
   * re-deciding it, and a fresh project that falls through to wasm still
   * leaves no file behind.
   */
  const wasmFilename = resolveSqliteAbsentFileTarget(filename, opts.sqliteAbsentFile).filename;

  // Production: never silently swap engines. Construct the native driver and
  // hand it back UNPROBED — exactly the historical behavior. A native load
  // failure surfaces loudly at first use (fail-closed).
  if (!dev) {
    return { driver: buildNative(), engine: 'better-sqlite3', label: 'SqlDriver(sqlite)' };
  }

  // ── Dev: probe-by-connect, step down on native ABI/load failure only. ─────

  // 1. Native better-sqlite3.
  let nativeDriver: any;
  let nativeError: unknown;
  let nativeOk = false;
  try {
    nativeDriver = buildNative();
    // connect() makes the file's directory (so a missing directory is not an
    // open failure) and refuses a file it cannot open or create, naming it; a
    // PRAGMA whose load error it swallows follows. The raw SELECT 1 below is
    // what reliably forces the native addon to load and PROPAGATES an ABI
    // mismatch.
    await nativeDriver.connect();
    await nativeDriver.execute('SELECT 1');
    nativeOk = true;
  } catch (err) {
    nativeOk = false;
    nativeError = err;
    await closeQuietly(nativeDriver);
    // The FILE cannot be opened or created: no other engine can cure that, so
    // the datasource's connect fails here, as it does in production (#24950).
    // Every other failure, a native addon that cannot load first among them,
    // goes on down the chain as before.
    if (isSqliteFileOpenFailure(err)) throw err;
  }
  if (nativeOk) {
    return { driver: nativeDriver, engine: 'better-sqlite3', label: 'SqlDriver(sqlite)' };
  }

  // 2. wasm SQLite — real SQL semantics + on-disk persistence, no native build.
  let wasmDriver: any;
  try {
    const { SqliteWasmDriver } = await import('@objectstack/driver-sqlite-wasm');
    wasmDriver = new SqliteWasmDriver({
      filename: wasmFilename,
      // Match the existing construction sites: ephemeral DBs flush on
      // disconnect; a persistent file flushes on every write so AI-authored
      // data survives an unclean dev-server kill.
      persist: isEphemeralFilename(wasmFilename) ? 'on-disconnect' : 'on-write',
    } as any);
    await wasmDriver.connect();
  } catch (err) {
    await closeQuietly(wasmDriver);
    // wasm SQLite read the file and refused it (#25019): its bytes are not a
    // database, or not one it can read. That refusal is the datasource's
    // answer, as at the native rung.
    if (isSqliteFileOpenFailure(err)) throw err;
    // Every other wasm failure, sql.js itself not loading first among them,
    // leaves no SQLite to open the file with.
    throw new SqliteEngineUnavailableError({ filename, nativeError, wasmError: err });
  }
  warn(NATIVE_SQLITE_WASM_FALLBACK_WARNING);
  return { driver: wasmDriver, engine: 'sqlite-wasm', label: 'SqliteWasmDriver' };
}
