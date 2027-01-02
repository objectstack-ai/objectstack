// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The generated app's metadata source: what the AI wrote, as a reader reviews
 * it — never `node_modules`, the build output, the installed skills or the
 * scaffold's deployment boilerplate.
 *
 * It is an allow-list, so nothing reaches the gallery by default: the four
 * project files that declare the app ({@link SOURCE_ROOT_FILES}), the whole
 * `src/` tree, regular files only, and the two texts `objectstack.manifest.json`
 * names, its `readmePath` and its `releaseNotesPath` ({@link manifestTextPath}):
 * `os package publish` reads both and exits 1 when it cannot, and `os validate`
 * does so for the release notes, so a package source that names one carries it.
 * A symbolic link anywhere in it refuses the export — what it points at is not
 * the project's own text.
 */

import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, posix } from 'node:path';

/** The project files at the root that declare the app; `objectstack.config.ts` is required. */
export const SOURCE_ROOT_FILES = ['objectstack.config.ts', 'objectstack.manifest.json', 'package.json', 'tsconfig.json'] as const;

/** The directory whose whole tree is the app's metadata. */
export const SOURCE_DIR = 'src';

/** Trees never copied, even under `src/`. */
const NEVER = new Set(['node_modules', 'dist', '.objectstack', '.git']);

export interface AuthoredSource {
  /** Relative path (forward slashes) → bytes, sorted by path. */
  files: Map<string, Buffer>;
}

export class SourceRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SourceRefusal';
  }
}

export function readAuthoredSource(projectDir: string): AuthoredSource {
  if (!existsSync(join(projectDir, 'objectstack.config.ts'))) throw new SourceRefusal(`no objectstack.config.ts in ${projectDir}: not the run's project`);
  const found: Array<[string, Buffer]> = [];
  const take = (rel: string) => {
    const p = join(projectDir, rel);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) throw new SourceRefusal(`${rel} is a symbolic link: only the project's own files are exported`);
    if (st.isFile()) found.push([rel, readFileSync(p)]);
  };
  for (const f of SOURCE_ROOT_FILES) if (existsSync(join(projectDir, f))) take(f);
  const walk = (rel: string) => {
    for (const ent of readdirSync(join(projectDir, rel), { withFileTypes: true })) {
      const child = `${rel}/${ent.name}`;
      if (ent.isSymbolicLink()) throw new SourceRefusal(`${child} is a symbolic link: only the project's own files are exported`);
      if (ent.isDirectory()) {
        if (!NEVER.has(ent.name)) walk(child);
      } else if (ent.isFile()) take(child);
    }
  };
  if (existsSync(join(projectDir, SOURCE_DIR))) walk(SOURCE_DIR);
  const listing = found.find(([rel]) => rel === LISTING_MANIFEST)?.[1];
  for (const key of MANIFEST_TEXT_KEYS) {
    const named = listing === undefined ? undefined : manifestTextPath(listing.toString('utf8'), key);
    if (named === undefined || found.some(([rel]) => rel === named)) continue;
    // Every directory on the way is the project's own: a symbolic link anywhere on it is refused (the
    // file itself through `take`'s lstat), so the path cannot resolve anywhere but inside the project.
    const segs = named.split('/');
    for (let i = 1; i < segs.length; i++) {
      const dir = segs.slice(0, i).join('/');
      if (existsSync(join(projectDir, dir)) && lstatSync(join(projectDir, dir)).isSymbolicLink()) {
        throw new SourceRefusal(`${LISTING_MANIFEST} names \`${key}\` ${named}, which reaches ${dir}, a symbolic link: only the project's own files are exported`);
      }
    }
    if (!existsSync(join(projectDir, named))) {
      throw new SourceRefusal(`${LISTING_MANIFEST} names \`${key}\` ${named}, which the project does not hold: \`os package publish\` refuses a package whose ${key} it cannot read`);
    }
    take(named);
    if (!found.some(([rel]) => rel === named)) throw new SourceRefusal(`${LISTING_MANIFEST} names \`${key}\` ${named}, which is not a file`);
  }
  found.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { files: new Map(found) };
}

/** The listing manifest at the project root. */
const LISTING_MANIFEST = 'objectstack.manifest.json';

/** The manifest keys that name a text of the package: its README, and the release notes of its version. */
const MANIFEST_TEXT_KEYS = ['readmePath', 'releaseNotesPath'] as const;

/**
 * The file `objectstack.manifest.json` names under `key`, as a path relative
 * to the project (forward slashes), or `undefined` when the text is not a JSON
 * object or declares no such key (the listing step refuses a manifest that is
 * not JSON, `trial-package.ts`). A path that leaves the project — absolute, or
 * climbing out with `..` — or that enters a tree the export never copies is
 * refused: it is not the project's own file.
 */
export function manifestTextPath(manifestText: string, key: (typeof MANIFEST_TEXT_KEYS)[number]): string | undefined {
  let m: unknown;
  try {
    m = JSON.parse(manifestText);
  } catch {
    return undefined;
  }
  if (m === null || typeof m !== 'object' || Array.isArray(m)) return undefined;
  const raw = (m as Record<string, unknown>)[key];
  if (typeof raw !== 'string' || raw.trim() === '') return undefined;
  const value = raw.trim();
  const rel = posix.normalize(value.replace(/\\/g, '/'));
  if (isAbsolute(value) || posix.isAbsolute(rel) || rel === '..' || rel.startsWith('../') || rel === '.') {
    throw new SourceRefusal(`${LISTING_MANIFEST} names \`${key}\` ${value}, outside the project: only the project's own files are exported`);
  }
  if (rel.split('/').some((seg) => NEVER.has(seg))) {
    throw new SourceRefusal(`${LISTING_MANIFEST} names \`${key}\` ${value}, inside a tree the export never copies (${[...NEVER].join(', ')})`);
  }
  return rel;
}

/**
 * The framework version the app was built on: the `@objectstack/spec` the
 * project pins (`create-objectstack` pins every `@objectstack/*` package to
 * its own version, exactly). Refused when the project names none.
 */
export function projectFrameworkVersion(projectDir: string): string {
  const p = join(projectDir, 'package.json');
  if (!existsSync(p)) throw new SourceRefusal(`no package.json in ${projectDir}: the framework version cannot be stated`);
  const pkg = JSON.parse(readFileSync(p, 'utf8')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  const v = pkg.dependencies?.['@objectstack/spec'] ?? pkg.devDependencies?.['@objectstack/spec'];
  if (typeof v !== 'string' || v === '') throw new SourceRefusal(`the project's package.json names no @objectstack/spec: the framework version cannot be stated`);
  return v;
}
