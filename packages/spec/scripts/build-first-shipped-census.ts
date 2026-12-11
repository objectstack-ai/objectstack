// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * build-first-shipped-census.ts — derive, from the PUBLISHED `@objectstack/spec`
 * tarballs, which migration-chain entries each stable release carried, and
 * write that census to `src/migrations/first-shipped.census.json`.
 *
 *   pnpm --filter @objectstack/spec exec tsx scripts/build-first-shipped-census.ts           # re-derive + write
 *   pnpm --filter @objectstack/spec exec tsx scripts/build-first-shipped-census.ts --check   # re-derive + compare
 *
 * Behind a proxy, Node's `fetch` needs `NODE_USE_ENV_PROXY=1` to use it.
 *
 * ## What it is for
 *
 * `os migrate meta --from N.m` replays, of step N, only what an app on `N.m`
 * could still owe: the semantic entries first shipped AFTER `N.m`
 * (`composeMigrationChain`, `chain.ts`). A semantic entry records no version of
 * its own, and none is asked of its author: the release it first shipped in is
 * a FACT about the published tarballs, read here, once per stable release.
 * `gen:migration-registry` turns the census into `SEMANTIC_FIRST_SHIPPED`, the
 * id → release map the chain reads. An id the census has not seen is
 * unreleased and is replayed for every minor, so a census that trails the
 * published line shows more, never less.
 *
 * ## What the census holds
 *
 * Raw facts per stable release, from the support floor's first release
 * (`MIGRATION_SUPPORT_FLOOR`.0.0) up: the tarball's `dist.integrity`, and two
 * id sets, each delta-encoded against the release before it (the first release
 * lists its whole set as `added`), with the set's size beside it so a decoder
 * can prove it rebuilt the set:
 *
 *  - `semantic`: every `id` of every step's `semantic` list in the release's
 *    `MIGRATIONS_BY_MAJOR`;
 *  - `retired`: every id its `ALL_CONVERSIONS` marks `retiredFromLoadPath`.
 *
 * Every derived value (which release first carried an id) is the reader's, so
 * a wrong derivation cannot hide inside the committed file. The census starts
 * at the floor because only a step at or above it is ever filtered by a minor:
 * an id the floor release already carried is at or before every from-version
 * the chain accepts.
 *
 * ## The cross-check against the release tags
 *
 * Each release is also read off its git tag (`@objectstack/spec@<version>`),
 * where the tag is in this clone and carries `src/migrations/entries/semantic/`:
 * the entry filenames there must name exactly the semantic ids the tarball
 * carries. A tag that disagrees fails the run. A release whose tag is missing
 * (a shallow clone) or predates the per-entry files is reported as not
 * cross-checked, never as agreeing.
 *
 * ## How a release is read
 *
 * Stable releases only (no prerelease segment): `--from` names a release an app
 * is on, and an `engines.protocol` caret floor never names a prerelease. Each
 * tarball is verified against the packument's `dist.integrity` before it is
 * read; its `dist/` is unpacked under `node_modules/.cache/` (so its bare
 * imports resolve through this package's own `node_modules`), and its
 * `dist/migrations/index.mjs` (or, before that entry existed, `dist/index.mjs`)
 * is imported to read `MIGRATIONS_BY_MAJOR`, and `dist/index.mjs` to read
 * `ALL_CONVERSIONS`. Any failure — offline, a 404, an integrity mismatch, an
 * unreadable export, a tag that disagrees — exits non-zero, loudly: ⛔ never a
 * partial census.
 *
 * ## When to run it
 *
 * After every stable `@objectstack/spec` publish; `--check` names a missing
 * release as drift. Until then the newest release's entries read as
 * unreleased, which replays them for every minor (more, never less).
 */

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { MIGRATION_SUPPORT_FLOOR } from '../src/migrations/registry.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_DIR = resolve(HERE, '..');
const REPO_DIR = resolve(PKG_DIR, '../..');
const FIRST_SHIPPED_CENSUS_PATH = 'src/migrations/first-shipped.census.json';
const CENSUS_PATH = join(PKG_DIR, FIRST_SHIPPED_CENSUS_PATH);
const CACHE_DIR = join(PKG_DIR, 'node_modules/.cache/first-shipped-census');
const PACKAGE = '@objectstack/spec';
const REGISTRY = 'https://registry.npmjs.org';
const SEMANTIC_ENTRIES_AT_TAG = 'packages/spec/src/migrations/entries/semantic';

/** One id set of one release, delta-encoded against the release before it. */
interface CensusIdDelta {
  /** The size of the whole set at this release. */
  count: number;
  /** Ids in this release's set and not in the previous release's (the whole set, for the first release). */
  added: string[];
  /** Ids in the previous release's set and not in this one's. */
  removed: string[];
}

interface FirstShippedCensusRelease {
  version: string;
  integrity: string;
  semantic: CensusIdDelta;
  retired: CensusIdDelta;
}

interface FirstShippedCensus {
  $comment: string[];
  package: string;
  registry: string;
  /** The first censused release: the support floor's `N.0.0`. */
  floorRelease: string;
  releases: FirstShippedCensusRelease[];
}

const COMMENT = [
  'GENERATED by scripts/build-first-shipped-census.ts from the published @objectstack/spec tarballs.',
  'Do not edit by hand. Re-run the script after every stable publish; see its header.',
  'Per stable release from the support floor: the tarball integrity, and the semantic ids of its',
  'MIGRATIONS_BY_MAJOR and the retiredFromLoadPath ids of its ALL_CONVERSIONS, each delta-encoded',
  'against the release before it. gen:migration-registry derives SEMANTIC_FIRST_SHIPPED from it.',
];

type Triple = [number, number, number];

function parseStable(v: string): Triple | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function compare(a: Triple, b: Triple): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  return 0;
}

/** Code-unit order, never locale order, so two machines cannot disagree. */
function sortIds(ids: Iterable<string>): string[] {
  return [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** The delta of `next` against `prev` (`prev` null: the first release, whose whole set is `added`). */
function encodeDelta(prev: ReadonlySet<string> | null, next: ReadonlySet<string>): CensusIdDelta {
  const added = sortIds([...next].filter((id) => !prev?.has(id)));
  const removed = prev ? sortIds([...prev].filter((id) => !next.has(id))) : [];
  return { count: next.size, added, removed };
}

async function fetchOk(url: string): Promise<Response> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} answered ${res.status} ${res.statusText}`);
  return res;
}

interface PackumentVersion {
  dist: { tarball: string; integrity: string };
}

interface ReleaseFacts {
  semantic: Set<string>;
  retired: Set<string>;
}

async function readRelease(version: string, meta: PackumentVersion): Promise<ReleaseFacts> {
  const tgz = Buffer.from(await (await fetchOk(meta.dist.tarball)).arrayBuffer());
  const [algo, expected] = meta.dist.integrity.split('-', 2) as [string, string];
  const actual = createHash(algo).update(tgz).digest('base64');
  if (actual !== expected) {
    throw new Error(`${PACKAGE}@${version}: tarball integrity mismatch (${algo} ${actual} != ${expected})`);
  }
  const dir = join(CACHE_DIR, version);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const tgzPath = join(dir, 'package.tgz');
  writeFileSync(tgzPath, tgz);
  const tar = spawnSync('tar', ['xzf', tgzPath, '-C', dir, 'package/package.json', 'package/dist'], {
    encoding: 'utf8',
  });
  if (tar.status !== 0) throw new Error(`${PACKAGE}@${version}: tar failed: ${tar.stderr || tar.error}`);
  rmSync(tgzPath, { force: true });

  const root = join(dir, 'package/dist/index.mjs');
  if (!existsSync(root)) throw new Error(`${PACKAGE}@${version}: no dist/index.mjs in the tarball`);
  const migrationsEntry = join(dir, 'package/dist/migrations/index.mjs');
  const rootMod = (await import(pathToFileURL(root).href)) as Record<string, unknown>;
  const migMod = existsSync(migrationsEntry)
    ? ((await import(pathToFileURL(migrationsEntry).href)) as Record<string, unknown>)
    : rootMod;

  const byMajor = migMod.MIGRATIONS_BY_MAJOR;
  if (typeof byMajor !== 'object' || byMajor === null) {
    throw new Error(`${PACKAGE}@${version}: exports no MIGRATIONS_BY_MAJOR`);
  }
  const semantic = new Set<string>();
  for (const [major, step] of Object.entries(byMajor as Record<string, { semantic?: unknown }>)) {
    if (!Array.isArray(step.semantic)) throw new Error(`${PACKAGE}@${version}: step ${major} has no semantic list`);
    for (const entry of step.semantic as Array<{ id?: unknown }>) {
      if (typeof entry.id !== 'string') throw new Error(`${PACKAGE}@${version}: a step-${major} entry has no string id`);
      semantic.add(entry.id);
    }
  }

  const all = rootMod.ALL_CONVERSIONS;
  if (!Array.isArray(all)) throw new Error(`${PACKAGE}@${version}: ALL_CONVERSIONS is not an array`);
  const retired = new Set<string>();
  for (const c of all as Array<{ id?: unknown; retiredFromLoadPath?: unknown }>) {
    if (c.retiredFromLoadPath !== true) continue;
    if (typeof c.id !== 'string') throw new Error(`${PACKAGE}@${version}: a conversion has no string id`);
    retired.add(c.id);
  }
  return { semantic, retired };
}

/**
 * The semantic ids the release's git tag names, from its entry filenames
 * (`<major>.<id>.ts`; a semantic id is kebab-case, so the name maps back to it),
 * or `null` when the tag is not in this clone or predates the entry files.
 */
function semanticIdsAtTag(version: string): Set<string> | null {
  const tag = `${PACKAGE}@${version}`;
  const ls = spawnSync('git', ['ls-tree', '--name-only', `${tag}^{commit}`, `${SEMANTIC_ENTRIES_AT_TAG}/`], {
    cwd: REPO_DIR,
    encoding: 'utf8',
  });
  if (ls.status !== 0) return null;
  const ids = new Set<string>();
  for (const line of ls.stdout.split('\n')) {
    const m = /\/\d+\.([^/]+)\.ts$/.exec(line);
    if (m) ids.add(m[1]!);
  }
  return ids.size > 0 ? ids : null;
}

async function deriveCensus(): Promise<FirstShippedCensus> {
  const floorRelease = `${MIGRATION_SUPPORT_FLOOR}.0.0`;
  const floor = parseStable(floorRelease)!;
  const packument = (await (await fetchOk(`${REGISTRY}/${PACKAGE.replace('/', '%2F')}`)).json()) as {
    versions: Record<string, PackumentVersion>;
  };
  const stable = Object.keys(packument.versions)
    .map((v) => ({ v, t: parseStable(v) }))
    .filter((x): x is { v: string; t: Triple } => x.t !== null && compare(x.t, floor) >= 0)
    .sort((a, b) => compare(a.t, b.t))
    .map((x) => x.v);
  if (stable[0] !== floorRelease) {
    throw new Error(`the support floor's first release ${floorRelease} is not published — no census floor`);
  }

  const releases: FirstShippedCensusRelease[] = [];
  let prev: ReleaseFacts | null = null;
  for (const version of stable) {
    const facts = await readRelease(version, packument.versions[version]!);
    const tagIds = semanticIdsAtTag(version);
    let tagNote = 'tag: not cross-checked (tag absent here, or before per-entry files)';
    if (tagIds) {
      const onlyTag = sortIds([...tagIds].filter((id) => !facts.semantic.has(id)));
      const onlyTarball = sortIds([...facts.semantic].filter((id) => !tagIds.has(id)));
      if (onlyTag.length || onlyTarball.length) {
        throw new Error(
          `${PACKAGE}@${version}: the tag and the tarball disagree — only at the tag: ` +
            `${JSON.stringify(onlyTag)}; only in the tarball: ${JSON.stringify(onlyTarball)}`,
        );
      }
      tagNote = `tag: agrees (${tagIds.size} ids)`;
    }
    releases.push({
      version,
      integrity: packument.versions[version]!.dist.integrity,
      semantic: encodeDelta(prev?.semantic ?? null, facts.semantic),
      retired: encodeDelta(prev?.retired ?? null, facts.retired),
    });
    const r = releases.at(-1)!;
    process.stdout.write(
      `  ${version}: semantic ${facts.semantic.size} (+${r.semantic.added.length} −${r.semantic.removed.length}), ` +
        `retired ${facts.retired.size} (+${r.retired.added.length} −${r.retired.removed.length}); ${tagNote}\n`,
    );
    prev = facts;
  }
  return { $comment: COMMENT, package: PACKAGE, registry: REGISTRY, floorRelease, releases };
}

function serialize(census: FirstShippedCensus): string {
  return JSON.stringify(census, null, 2) + '\n';
}

async function main(): Promise<void> {
  const check = process.argv.includes('--check');
  try {
    const census = await deriveCensus();
    const next = serialize(census);
    if (check) {
      const committed = existsSync(CENSUS_PATH) ? readFileSync(CENSUS_PATH, 'utf8') : '';
      if (committed !== next) {
        console.error(
          `first-shipped census drift: ${FIRST_SHIPPED_CENSUS_PATH} is not what the published tarballs say ` +
            `(newest stable release on npm: ${census.releases.at(-1)!.version}). ` +
            'Re-run without --check and commit the result.',
        );
        process.exit(1);
      }
      console.log(`first-shipped census matches the published tarballs (${census.releases.length} releases) ✓`);
      return;
    }
    writeFileSync(CENSUS_PATH, next);
    console.log(`wrote ${FIRST_SHIPPED_CENSUS_PATH} (${census.releases.length} releases, from ${census.floorRelease})`);
  } finally {
    rmSync(CACHE_DIR, { recursive: true, force: true });
  }
}

main().catch((err: unknown) => {
  console.error(`build-first-shipped-census: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
