// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The ONE judge of which file on the server a datasource may name.
 *
 * Four config keys name a file the server opens: `config.filename` of `sqlite`
 * and `sqlite-wasm`, a `file:` `config.url` of `turso`, and
 * `config.persistence.path` of `memory` ({@link namedDatabaseFile}). The rule
 * depends on who declared the datasource ({@link DatasourceProvenance}), and
 * that answer comes from the calling code, never from the record:
 *
 *  - `host` — the project the server runs. Its files are its own: not judged.
 *  - `stored` — created in Setup or through the API. It never names the
 *    platform's own database, a database of the project, or an environment
 *    file.
 *  - `package` — declared by an installed package. The same, and its file is
 *    named by a relative path that stays inside the server's data directory.
 *
 * Callers: `DatasourceConnectionService`, before every build of a driver, the
 * admin service, at Test and at Save, and the metadata save
 * (`datasource-file-save-gate.ts`).
 *
 * ⛔ A refusal says which key and what to write. It never says whether the
 * file exists.
 */

import { lstatSync, readFileSync, readlinkSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep, win32 } from 'node:path';
import { resolveDriverId } from '@objectstack/spec/data';
import { memoryPersistencePath, persistenceFile } from './default-datasource-driver-factory.js';
import { resolveTursoUrl } from './turso-driver-config.js';

/** Who declared a datasource, as the code that connects it knows it. */
export type DatasourceProvenance = 'host' | 'stored' | 'package';

/** What the server keeps for itself, as {@link datasourceFileRefusal} reads it. */
export interface PlatformFiles {
  /** The platform's data directories: a package's files live here, and the platform's default database. */
  dataDirectories: readonly string[];
  /** The files of the databases the host has: the platform's own and the project's. */
  storeFiles: readonly string[];
}

/** The data directory of a server that runs in its project directory: where a `memory` datasource's own default lands too. */
export const PROJECT_DATA_DIRECTORY = join('.objectstack', 'data');

/**
 * The names the platform's default database has in a data directory. The
 * boot's own list is `@objectstack/runtime`'s (`UNIFIED_DEFAULT_DB_FILENAME`,
 * `LEGACY_DEFAULT_DB_FILENAMES`), which this package cannot import; a test
 * there holds the two equal.
 */
const DEFAULT_STORE_NAMES = ['objectstack.db', 'dev.db', 'standalone.db'] as const;

/** A database file's name, split where the platform puts `.telemetry` (`legacyTelemetrySiblingPath` in `@objectstack/cli`, pinned there). */
const DATABASE_EXTENSION = /\.(db|sqlite3|sqlite)$/i;

/** A database, and the files SQLite keeps beside it. */
const STORE_SUFFIXES = ['', '-wal', '-shm', '-journal'] as const;

/** `.env` and `.env.*`, with the endings Windows drops from a name. */
const ENVIRONMENT_FILE = /^\.env(?:[.:\s]|$)/i;

/** How many links one path may pass, as the operating system bounds it. */
const MAX_LINKS = 40;

/** The file a datasource names: the key it stands under, and every reading a driver may make of it. */
interface NamedFile {
  key: string;
  readings: string[];
}

/** The path a `file:` URI names, given what follows its scheme: as it stands and with its escapes read. */
function uriPaths(rest: string): string[] {
  const bare = rest.replace(/[?#].*$/s, '').replace(/^\/\/[^/]*/, '');
  try {
    return [bare, decodeURIComponent(bare)];
  } catch {
    return [bare]; // not an escape: the client refuses the url itself
  }
}

function namedDatabaseFile(ds: { name?: string; driver: string; config?: unknown }): NamedFile | undefined {
  const config = (ds.config ?? {}) as Record<string, unknown>;
  switch (resolveDriverId(ds.driver)) {
    case 'sqlite':
    case 'sqlite-wasm': {
      if (typeof config.filename !== 'string') return undefined;
      // The native driver trims the name, the wasm one does not.
      return { key: 'config.filename', readings: [config.filename, config.filename.trim()] };
    }
    case 'turso': {
      const url = resolveTursoUrl({ driver: ds.driver, config });
      if (!/^file:/i.test(url)) return undefined;
      const path = url.slice('file:'.length);
      // The local engine opens what follows the scheme as it is written; the
      // libSQL client of a replica reads it as a url.
      return { key: 'config.url', readings: [path, path.trim(), ...uriPaths(path)] };
    }
    case 'memory': {
      const path = memoryPersistencePath({ name: ds.name, driver: ds.driver, config });
      // The driver writes beside the file first, then renames.
      return path === undefined ? undefined : { key: 'config.persistence.path', readings: [path, `${path}.tmp`] };
    }
    default:
      return undefined;
  }
}

/**
 * Where `path` leads: every link followed and every `..` taken from the
 * directory it really stands in, whether or not the file exists. `undefined`
 * when the links do not end.
 */
function followPath(path: string): string | undefined {
  const absolute = isAbsolute(path) ? path : `${process.cwd()}${sep}${path}`;
  const separators = sep === '\\' ? /[\\/]+/ : /\/+/;
  let current = parse(absolute).root;
  let rest = absolute.slice(current.length).split(separators);
  let links = 0;
  while (rest.length > 0) {
    const segment = rest.shift() as string;
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      current = dirname(current);
      continue;
    }
    const next = join(current, segment);
    let target: string | undefined;
    try {
      if (lstatSync(next).isSymbolicLink()) target = readlinkSync(next);
    } catch {
      /* absent or unreadable: taken as written */
    }
    if (target === undefined) {
      current = next;
      continue;
    }
    links += 1;
    if (links > MAX_LINKS) return undefined;
    if (isAbsolute(target)) {
      current = parse(target).root;
      target = target.slice(current.length);
    }
    rest = [...target.split(separators), ...rest];
  }
  return current;
}

function identityOf(path: string): string | undefined {
  try {
    const { dev, ino } = statSync(path, { bigint: true });
    return `${dev}:${ino}`;
  } catch {
    return undefined;
  }
}

/** Does the file system that holds `path` read a name without regard to case? */
function ignoresCase(path: string): boolean {
  for (let at = path; at !== dirname(at); at = dirname(at)) {
    const name = basename(at);
    const swapped = name === name.toLowerCase() ? name.toUpperCase() : name.toLowerCase();
    if (swapped === name) continue;
    const identity = identityOf(at);
    if (identity !== undefined) return identityOf(join(dirname(at), swapped)) === identity;
  }
  return process.platform === 'win32' || process.platform === 'darwin';
}

function isSameFile(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.toLowerCase() === b.toLowerCase() && ignoresCase(a)) return true;
  const identity = identityOf(a);
  return identity !== undefined && identity === identityOf(b);
}

function isInside(directory: string, path: string): boolean {
  const fold = ignoresCase(directory) ? (p: string) => p.toLowerCase() : (p: string) => p;
  const rest = relative(fold(directory), fold(path));
  return rest !== '' && rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest);
}

/** How a memory datasource's file begins; one whose write was cut short is only that. */
const MEMORY_STATE_START = /^(?:\{\s*"(?:[^"\\]|\\.)*"\s*:\s*\[|$)/;

/**
 * Is `path` free, or a file a `memory` datasource wrote: one JSON object that
 * holds a list for each table? With `unfinished`, the start of one will do.
 */
function isMemoryStateOrFree(path: string, unfinished: boolean): boolean {
  let text: string;
  try {
    if (!statSync(path).isFile()) return false;
    text = readFileSync(path, 'utf-8');
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'ENOENT';
  }
  try {
    const state: unknown = JSON.parse(text);
    return state !== null && typeof state === 'object' && !Array.isArray(state)
      && Object.values(state).every((rows) => Array.isArray(rows));
  } catch {
    return unfinished && MEMORY_STATE_START.test(text);
  }
}

/** The files the server keeps: the host's databases and the default one, each with its telemetry sibling and the files SQLite keeps beside it. */
function platformStoreFiles(platform: PlatformFiles): string[] {
  const databases = [
    ...platform.storeFiles,
    ...platform.dataDirectories.flatMap((directory) => DEFAULT_STORE_NAMES.map((name) => join(directory, name))),
  ];
  const files = new Set<string>();
  for (const database of databases) {
    for (const file of [resolve(database), followPath(database)]) {
      if (file === undefined) continue;
      const telemetry = DATABASE_EXTENSION.test(file)
        ? file.replace(DATABASE_EXTENSION, '.telemetry.$1')
        : `${file}.telemetry.db`;
      for (const suffix of STORE_SUFFIXES) files.add(`${file}${suffix}`).add(`${telemetry}${suffix}`);
    }
  }
  return [...files];
}

/**
 * Why `ds` may not open the file its config names, or `undefined` when it may:
 * `<key>: <what to write>`. See the module header for the rule.
 */
export function datasourceFileRefusal(
  ds: { name?: string; driver: string; config?: unknown },
  provenance: DatasourceProvenance,
  platform: PlatformFiles,
): string | undefined {
  if (provenance === 'host') return undefined;
  const named = namedDatabaseFile(ds);
  if (!named) return undefined;
  const readings = [...new Set(named.readings)].filter((r) => r !== '' && r !== ':memory:');
  if (readings.length === 0) return undefined;

  const kept =
    `${named.key}: this names a file the server keeps for itself. A datasource never opens the platform's own `
    + 'database, a database of the project or an environment file, and a memory datasource writes only to a file of its own. '
    + 'Name another file.';
  const outside =
    `${named.key}: an installed package names its file by a relative path inside the server's data directory, `
    + `such as '${PROJECT_DATA_DIRECTORY.split(sep).join('/')}/my_app.db', and the file's own name does not begin `
    + 'with a dot. A datasource whose file is elsewhere is declared in the configuration of the project the '
    + 'server runs.';

  // A file is named by its path, whatever an engine would make of a URI.
  if (named.key !== 'config.persistence.path' && readings.some((r) => /^\s*file:/i.test(r))) {
    return `${named.key}: write the path itself${named.key === 'config.url' ? " after 'file:'" : ", without 'file:'"}.`;
  }

  const stores = platformStoreFiles(platform);
  // As written and as followed, in the order of `places` below: a data
  // directory may itself be a link, to a mounted volume for one.
  const directories = [
    platform.dataDirectories.map((d) => resolve(d)),
    platform.dataDirectories.map((d) => followPath(d)).filter((d): d is string => d !== undefined),
  ];
  const memory = resolveDriverId(ds.driver) === 'memory';
  for (const reading of readings) {
    // A NUL is no part of a file name.
    if (reading.includes('\0')) return kept;
    const followed = followPath(reading);
    if (followed === undefined) return kept;
    const places = [resolve(reading), followed];
    if (provenance === 'package') {
      if (isAbsolute(reading) || win32.isAbsolute(reading)) return outside;
      for (const [i, place] of places.entries()) {
        if (basename(place).startsWith('.') || !directories[i].some((d) => isInside(d, place))) return outside;
      }
    }
    for (const place of places) {
      if (ENVIRONMENT_FILE.test(basename(place)) || stores.some((file) => isSameFile(place, file))) return kept;
    }
    if (memory && !isMemoryStateOrFree(followed, reading !== readings[0])) return kept;
  }
  return undefined;
}

/** Do `a` and `b` name one file, under the same key and written alike? `false` when either names none. */
export function namesTheSameFile(
  a: { name?: string; driver: string; config?: unknown },
  b: { name?: string; driver: string; config?: unknown },
): boolean {
  const [one, other] = [namedDatabaseFile(a), namedDatabaseFile(b)];
  return one !== undefined && other !== undefined && one.key === other.key && one.readings[0] === other.readings[0];
}

/** The files a datasource of the host names, in every reading; `[]` when it names none. */
export function hostDatabaseFiles(ds: { name?: string; driver: string; config?: unknown }): string[] {
  return databaseFiles(namedDatabaseFile(ds)?.readings ?? []);
}

/** The files a live driver keeps its data in, read from the config it was built with; `[]` when it has none. */
export function openDatabaseFiles(driver: unknown): string[] {
  const config = (driver as { config?: { connection?: unknown; persistence?: unknown } } | null | undefined)?.config;
  const connection = config?.connection;
  const filename = typeof connection === 'string'
    ? connection
    : (connection as { filename?: unknown } | null | undefined)?.filename;
  return databaseFiles([filename, persistenceFile(config?.persistence)]);
}

/** Of `names`, the ones that are files, a URI by the path it names. */
function databaseFiles(names: readonly unknown[]): string[] {
  return names
    .filter((name): name is string => typeof name === 'string')
    .flatMap((name) => [name, name.trim(), ...(/^\s*file:/i.test(name) ? uriPaths(name.trim().slice('file:'.length)) : [])])
    .filter((name) => name !== '' && !name.startsWith(':'));
}
