// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * published-spec-releases.ts — the one reader of PUBLISHED `@objectstack/spec`
 * tarballs, shared by the two censuses that record facts about them:
 *
 *  - `scripts/build-retired-after-census.ts` (the conversions each stable
 *    release carried retired → `src/conversions/retired-after.census.json`);
 *  - `scripts/build-first-shipped-census.ts` (the migration-chain semantic ids
 *    each stable release carried → `src/migrations/first-shipped.census.json`).
 *
 * The two record different facts over different release ranges, refreshed on
 * the same cadence (after every stable publish). What they share is how a
 * release is found and read, and that lives here so the two cannot drift:
 *
 *  - Stable releases only (`x.y.z`, no prerelease segment): an
 *    `engines.protocol` caret floor never names a prerelease, the artifact door
 *    compares `x.y.z` triples, and a from-version names a release an app is on.
 *  - Each tarball is verified against the packument's `dist.integrity` before
 *    it is read; its `package.json` and `dist/` are unpacked under the caller's
 *    cache directory inside `node_modules/.cache/` (so its bare imports resolve
 *    through this package's own `node_modules`), and its modules are imported
 *    as that release built them.
 *  - Any failure — offline, a 404, an integrity mismatch, a missing entry —
 *    throws, loudly: ⛔ never a partial census.
 *
 * Behind a proxy, Node's `fetch` needs `NODE_USE_ENV_PROXY=1` to use it.
 */

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const SPEC_PACKAGE = '@objectstack/spec';
export const NPM_REGISTRY = 'https://registry.npmjs.org';

export type Triple = [number, number, number];

/** A stable `x.y.z` as a triple, or `null` for anything else (a prerelease included). */
export function parseStable(v: string): Triple | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function compareTriples(a: Triple, b: Triple): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  return 0;
}

async function fetchOk(url: string): Promise<Response> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} answered ${res.status} ${res.statusText}`);
  return res;
}

export interface PackumentVersion {
  dist: { tarball: string; integrity: string };
}

/**
 * Every stable release of `@objectstack/spec` on the registry, oldest first,
 * with its packument entry; from `floor` up (inclusive) when one is given.
 */
export async function listStableReleases(
  floor?: Triple,
): Promise<Array<{ version: string; meta: PackumentVersion }>> {
  const packument = (await (await fetchOk(`${NPM_REGISTRY}/${SPEC_PACKAGE.replace('/', '%2F')}`)).json()) as {
    versions: Record<string, PackumentVersion>;
  };
  return Object.keys(packument.versions)
    .map((v) => ({ v, t: parseStable(v) }))
    .filter((x): x is { v: string; t: Triple } => x.t !== null && (!floor || compareTriples(x.t, floor) >= 0))
    .sort((a, b) => compareTriples(a.t, b.t))
    .map((x) => ({ version: x.v, meta: packument.versions[x.v]! }));
}

/** One release, unpacked: import any of its built files by path under `package/`. */
export interface UnpackedRelease {
  /** Whether `package/<relPath>` is in the tarball. */
  has(relPath: string): boolean;
  /** Import `package/<relPath>` as the release built it. */
  importModule(relPath: string): Promise<Record<string, unknown>>;
}

/**
 * Download one release's tarball, verify it against `dist.integrity`, and
 * unpack its `package.json` and `dist/` under `cacheDir/<version>`. The
 * release must ship `dist/index.mjs`, its root entry.
 */
export async function unpackRelease(
  version: string,
  meta: PackumentVersion,
  cacheDir: string,
): Promise<UnpackedRelease> {
  const tgz = Buffer.from(await (await fetchOk(meta.dist.tarball)).arrayBuffer());
  const [algo, expected] = meta.dist.integrity.split('-', 2) as [string, string];
  const actual = createHash(algo).update(tgz).digest('base64');
  if (actual !== expected) {
    throw new Error(`${SPEC_PACKAGE}@${version}: tarball integrity mismatch (${algo} ${actual} != ${expected})`);
  }
  const dir = join(cacheDir, version);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const tgzPath = join(dir, 'package.tgz');
  writeFileSync(tgzPath, tgz);
  const tar = spawnSync('tar', ['xzf', tgzPath, '-C', dir, 'package/package.json', 'package/dist'], {
    encoding: 'utf8',
  });
  if (tar.status !== 0) throw new Error(`${SPEC_PACKAGE}@${version}: tar failed: ${tar.stderr || tar.error}`);
  rmSync(tgzPath, { force: true });

  const path = (relPath: string) => join(dir, 'package', relPath);
  if (!existsSync(path('dist/index.mjs'))) {
    throw new Error(`${SPEC_PACKAGE}@${version}: no dist/index.mjs in the tarball`);
  }
  return {
    has: (relPath) => existsSync(path(relPath)),
    importModule: async (relPath) => (await import(pathToFileURL(path(relPath)).href)) as Record<string, unknown>,
  };
}
