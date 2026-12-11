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
 * Given a from-version `N.m`, the migration chain replays, of step N, only what
 * an app on `N.m` could still owe: the semantic entries first shipped AFTER
 * `N.m` (`composeMigrationChain`, `chain.ts`). A semantic entry records no version of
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
 * (`MIGRATION_SUPPORT_FLOOR`.0.0) up: the tarball's `dist.integrity`, and
 * `semantic`, every `id` of every step's `semantic` list in the release's
 * `MIGRATIONS_BY_MAJOR`, delta-encoded against the release before it (the
 * first release lists its whole set as `added`), with the set's size beside it
 * so a decoder can prove it rebuilt the set.
 *
 * Every derived value (which release first carried an id) is the reader's, so
 * a wrong derivation cannot hide inside the committed file. The census starts
 * at the floor because only a step at or above it is ever filtered by a minor:
 * an id the floor release already carried is at or before every from-version
 * the chain accepts.
 *
 * ## Why a census of its own
 *
 * The retired conversions each release carried — the other fact the chain's
 * minor filter reads, through each conversion's `retiredAfter` — are already
 * recorded by `scripts/build-retired-after-census.ts`, and are not recorded
 * twice. That census holds one full id list per release over a different range
 * (from the first release that exports `ALL_CONVERSIONS`, walking down from the
 * newest), and its test owns the stamps. The semantic sets are larger (hundreds
 * of ids per release) and start at the support floor, so they are delta-encoded
 * here instead of being added to that file's per-release lists, and its shape
 * and test stay as they are. What the two share — finding, verifying and
 * unpacking a published release — is one module,
 * `scripts/lib/published-spec-releases.ts`.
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
 * Stable releases only, each tarball integrity-checked and unpacked by
 * `scripts/lib/published-spec-releases.ts`; its `dist/migrations/index.mjs`
 * (or, before that entry existed, `dist/index.mjs`) is imported to read
 * `MIGRATIONS_BY_MAJOR`. Any failure — offline, a 404, an integrity mismatch,
 * an unreadable export, a tag that disagrees — exits non-zero, loudly: ⛔ never
 * a partial census.
 *
 * ## When to run it
 *
 * After every stable `@objectstack/spec` publish; `--check` names a missing
 * release as drift. Until then the newest release's entries read as
 * unreleased, which replays them for every minor (more, never less).
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { MIGRATION_SUPPORT_FLOOR } from '../src/migrations/registry.js';
import {
  NPM_REGISTRY,
  SPEC_PACKAGE,
  listStableReleases,
  parseStable,
  unpackRelease,
  type PackumentVersion,
} from './lib/published-spec-releases.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_DIR = resolve(HERE, '..');
const REPO_DIR = resolve(PKG_DIR, '../..');
const FIRST_SHIPPED_CENSUS_PATH = 'src/migrations/first-shipped.census.json';
const CENSUS_PATH = join(PKG_DIR, FIRST_SHIPPED_CENSUS_PATH);
const CACHE_DIR = join(PKG_DIR, 'node_modules/.cache/first-shipped-census');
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
  'Per stable release from the support floor: the tarball integrity and the semantic ids of its',
  'MIGRATIONS_BY_MAJOR, delta-encoded against the release before it.',
  'gen:migration-registry derives SEMANTIC_FIRST_SHIPPED from it.',
];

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

/** Every semantic id of every step of the release's `MIGRATIONS_BY_MAJOR`. */
async function readRelease(version: string, meta: PackumentVersion): Promise<Set<string>> {
  const release = await unpackRelease(version, meta, CACHE_DIR);
  const migMod = await release.importModule(
    release.has('dist/migrations/index.mjs') ? 'dist/migrations/index.mjs' : 'dist/index.mjs',
  );
  const byMajor = migMod.MIGRATIONS_BY_MAJOR;
  if (typeof byMajor !== 'object' || byMajor === null) {
    throw new Error(`${SPEC_PACKAGE}@${version}: exports no MIGRATIONS_BY_MAJOR`);
  }
  const semantic = new Set<string>();
  for (const [major, step] of Object.entries(byMajor as Record<string, { semantic?: unknown }>)) {
    if (!Array.isArray(step.semantic)) throw new Error(`${SPEC_PACKAGE}@${version}: step ${major} has no semantic list`);
    for (const entry of step.semantic as Array<{ id?: unknown }>) {
      if (typeof entry.id !== 'string') throw new Error(`${SPEC_PACKAGE}@${version}: a step-${major} entry has no string id`);
      semantic.add(entry.id);
    }
  }
  return semantic;
}

/**
 * The semantic ids the release's git tag names, from its entry filenames
 * (`<major>.<id>.ts`; a semantic id is kebab-case, so the name maps back to it),
 * or `null` when the tag is not in this clone or predates the entry files.
 */
function semanticIdsAtTag(version: string): Set<string> | null {
  const tag = `${SPEC_PACKAGE}@${version}`;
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
  const stable = await listStableReleases(parseStable(floorRelease)!);
  if (stable[0]?.version !== floorRelease) {
    throw new Error(`the support floor's first release ${floorRelease} is not published — no census floor`);
  }

  const releases: FirstShippedCensusRelease[] = [];
  let prev: Set<string> | null = null;
  for (const { version, meta } of stable) {
    const semantic = await readRelease(version, meta);
    const tagIds = semanticIdsAtTag(version);
    let tagNote = 'tag: not cross-checked (tag absent here, or before per-entry files)';
    if (tagIds) {
      const onlyTag = sortIds([...tagIds].filter((id) => !semantic.has(id)));
      const onlyTarball = sortIds([...semantic].filter((id) => !tagIds.has(id)));
      if (onlyTag.length || onlyTarball.length) {
        throw new Error(
          `${SPEC_PACKAGE}@${version}: the tag and the tarball disagree — only at the tag: ` +
            `${JSON.stringify(onlyTag)}; only in the tarball: ${JSON.stringify(onlyTarball)}`,
        );
      }
      tagNote = `tag: agrees (${tagIds.size} ids)`;
    }
    const delta = encodeDelta(prev, semantic);
    releases.push({ version, integrity: meta.dist.integrity, semantic: delta });
    process.stdout.write(
      `  ${version}: semantic ${semantic.size} (+${delta.added.length} −${delta.removed.length}); ${tagNote}\n`,
    );
    prev = semantic;
  }
  return { $comment: COMMENT, package: SPEC_PACKAGE, registry: NPM_REGISTRY, floorRelease, releases };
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
