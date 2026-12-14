// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * "Does the local dev database hold a package that this build leaves behind?"
 * — the question `os build` asks after it writes the artifact.
 *
 * Two kinds of package live in the environment's database and never in
 * `src/`. A change saved in Studio to an item a package ships is an item of
 * that base's paired customization package `<base>.custom` (ADR-0146 D2, D3);
 * and a package built from scratch in Studio (its "new package" or "new blank
 * app" door) is a package of its own, under its own id, whose every item is a
 * stored row. `os build` and the scaffold's `Dockerfile` compile `src/` alone,
 * so a developer who tuned a view, or built a whole app, on `os dev` and then
 * deployed lost it with no word said. ADR-0146 D2's way to move it is the
 * package export (`os package export`), committed and installed on the
 * target; this module only lets the build say so, once, at the moment the
 * package is left behind.
 *
 * ## Cheap, local, read-only
 *
 * No server door and no network round trip: the build reads the SQLite file
 * `os dev` would open — resolved by the ONE shared resolution
 * (`resolveProjectDatabaseUrl`, `@objectstack/runtime`), over the environment
 * `os dev` reads (this process's, with the project's development `.env*` files
 * under it, as dotenv-flow layers them, and without loading them into this
 * process) — opened read-only, one aggregate `SELECT` over `sys_metadata`.
 * A database that is not a local SQLite file (Postgres, MongoDB, libSQL, a
 * `:memory:` URL) is not probed: reading it would be a network round trip, so
 * the answer is `not_applicable` and the build prints nothing.
 *
 * ## What counts
 *
 * Every package that holds `sys_metadata` rows and that the artifact this
 * build wrote does not carry, counted per package: the set `os package export`
 * writes (`GET /packages/export`: every package the deployment's own code does
 * not register), read here off the stored rows rather than off a booted
 * registry, which `os build` does not boot. "Carried" is
 * `carriedPackageIds` (`@objectstack/runtime`), the names the artifact's
 * packages register under, so a package `src/` defines is never reported,
 * whatever rows the database holds for it, and its `.custom` pair always is.
 * A package with no stored item (an ensured pair nobody edited yet) has no
 * row here and nothing to lose, so it is not counted; a row bound to no
 * package is no package's and no export's, so it is not counted either.
 *
 * ## Never a verdict it did not reach
 *
 * A file that cannot be read, a missing `better-sqlite3` (the optional native
 * driver), or a database with no `sys_metadata` table yet are told apart:
 * the first two answer `unknown` with the reason, the last `none` (a database
 * `os dev` never booted holds no package). The build never fails on this
 * probe; `unknown` is printed as such, never as "nothing to export".
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import dotenvFlow from 'dotenv-flow';

/** One package the build does not carry, and how many stored items it holds. */
export interface LocalCustomizationPackage {
  id: string;
  items: number;
}

export type LocalCustomizationReading =
  /** No local SQLite file to read: a remote or in-memory database, or none created yet. */
  | { status: 'not_applicable' }
  /** Read: no stored item of any package the build does not carry. */
  | { status: 'none'; filename: string }
  /** Read: these packages hold stored items, and the build does not carry them. */
  | { status: 'found'; filename: string; packages: LocalCustomizationPackage[] }
  /** The file exists but could not be read; `detail` says why. */
  | { status: 'unknown'; filename: string; detail: string };

/**
 * The environment `os dev` resolves its database from: this process's
 * variables over the project's development `.env*` files (dotenv-flow never
 * overrides a variable the process already has). Nothing is loaded into
 * `process.env`.
 */
export function devDatabaseEnv(
  projectRoot: string,
  processEnv: Record<string, string | undefined> = process.env,
): Record<string, string | undefined> {
  let fromFiles: Record<string, string> = {};
  try {
    const files = dotenvFlow.listFiles({ node_env: 'development', path: projectRoot });
    if (files.length > 0) fromFiles = dotenvFlow.parse(files);
  } catch {
    // An unreadable `.env*` file: `os dev` loads with `silent: true` and boots
    // without it, so the build resolves without it too.
  }
  return { ...fromFiles, ...processEnv };
}

/** The SQLite file a resolved database URL names, or `null` when it names none on disk. */
export function localSqliteFile(
  url: string,
  sqliteFilenameFromUrl: (url: string, kind: 'sqlite' | 'sqlite-wasm') => string,
): string | null {
  const kind = /^file:/i.test(url) ? 'sqlite' : /^wasm-sqlite:\/\//i.test(url) ? 'sqlite-wasm' : null;
  if (!kind) return null;
  let filename: string;
  try {
    filename = sqliteFilenameFromUrl(url, kind);
  } catch {
    return null;
  }
  if (!filename || filename === ':memory:' || filename.startsWith(':')) return null;
  return filename;
}

/** The aggregate read: stored items per package, every package that holds one. */
export const LOCAL_CUSTOMIZATION_QUERY =
  "SELECT package_id AS id, COUNT(*) AS items FROM sys_metadata WHERE package_id IS NOT NULL AND package_id <> '' "
  + 'GROUP BY package_id ORDER BY package_id';

/**
 * Read the stored items of one SQLite file, per package, leaving out every
 * package in `carried` — the ids the build's artifact registers.
 */
export async function readCustomizationsFromSqlite(
  filename: string,
  carried: Iterable<string>,
): Promise<LocalCustomizationReading> {
  if (!existsSync(filename)) return { status: 'not_applicable' };
  const registered = new Set(carried);

  let Database: any;
  try {
    Database = (await import('better-sqlite3')).default;
  } catch (e: any) {
    return { status: 'unknown', filename, detail: `better-sqlite3 is not loadable (${e?.message ?? e})` };
  }

  let db: any;
  try {
    db = new Database(filename, { readonly: true, fileMustExist: true });
    const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sys_metadata'").get();
    if (!table) return { status: 'none', filename };
    const rows = db.prepare(LOCAL_CUSTOMIZATION_QUERY).all() as Array<{ id: unknown; items: unknown }>;
    const packages = rows
      .filter((r) => typeof r.id === 'string' && r.id !== '' && !registered.has(r.id))
      .map((r) => ({ id: r.id as string, items: Number(r.items) }));
    return packages.length > 0 ? { status: 'found', filename, packages } : { status: 'none', filename };
  } catch (e: any) {
    return { status: 'unknown', filename, detail: e?.message ?? String(e) };
  } finally {
    try { db?.close(); } catch { /* never opened */ }
  }
}

/**
 * Resolve the database `os dev` opens for `projectRoot` and read the stored
 * items of every package `artifact` — the one this build wrote — does not
 * carry. Never throws.
 */
export async function readLocalCustomizations(opts: {
  projectRoot: string;
  /** The artifact this build wrote: its packages are the ones `src/` registers. */
  artifact: unknown;
  artifactPath?: string;
  env?: Record<string, string | undefined>;
}): Promise<LocalCustomizationReading> {
  let filename: string | null;
  let carriedPackageIds: (artifact: unknown) => string[];
  try {
    const runtime = await import('@objectstack/runtime');
    carriedPackageIds = runtime.carriedPackageIds;
    const { url } = runtime.resolveProjectDatabaseUrl({
      env: opts.env ?? devDatabaseEnv(opts.projectRoot),
      projectRoot: opts.projectRoot,
      artifactPath: opts.artifactPath,
    });
    filename = localSqliteFile(url, runtime.sqliteFilenameFromUrl);
  } catch {
    // A database selection the dev boot itself refuses: that boot reports it;
    // there is no file here to read.
    return { status: 'not_applicable' };
  }
  if (!filename) return { status: 'not_applicable' };
  const file = path.resolve(filename);
  let carried: string[];
  try {
    carried = carriedPackageIds(opts.artifact);
  } catch (e: any) {
    // Without the carried set every stored package would read as left
    // behind, the build's own included: say the check did not run instead.
    return { status: 'unknown', filename: file, detail: `the artifact's packages could not be read (${e?.message ?? e})` };
  }
  return readCustomizationsFromSqlite(file, carried);
}

/**
 * The notice lines for a reading, or `[]` when there is nothing to say. Said
 * once per build: what is left behind, where it lives, and the one command
 * that takes it out.
 */
export function localCustomizationNotice(reading: LocalCustomizationReading): string[] {
  if (reading.status === 'found') {
    const total = reading.packages.reduce((n, p) => n + p.items, 0);
    const count = reading.packages.length;
    const list = reading.packages.map((p) => `${p.id} (${p.items})`).join(', ');
    return [
      `This build does not carry ${count} package${count === 1 ? '' : 's'} stored in your dev database `
        + `(${total} item${total === 1 ? '' : 's'}): ${list}.`,
      `src/ does not register ${count === 1 ? 'it' : 'them'}: a package built or customized in Studio lives in `
        + `${reading.filename}, so a deployment of this artifact (or the Dockerfile) does not have `
        + `${count === 1 ? 'it' : 'them'}.`,
      'Make the change in src/ to ship it with the app, or take the packages out while `os dev` runs: `os package export`.',
    ];
  }
  if (reading.status === 'unknown') {
    return [
      `Could not check ${reading.filename} for packages this build leaves behind (${reading.detail}).`,
      'A package built or customized in Studio is never in src/; `os package export` takes it out while `os dev` runs.',
    ];
  }
  return [];
}
