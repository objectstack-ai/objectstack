// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { deriveFirstShipped, type FirstShippedCensusInput } from '../../scripts/build-migration-registry.js';
import { ALL_CONVERSIONS } from '../conversions/registry.js';
import { MIGRATIONS_BY_MAJOR, MIGRATION_SUPPORT_FLOOR, SEMANTIC_FIRST_SHIPPED } from './registry.js';

/**
 * The first-shipped census — the committed facts the minor-aware `--from N.m`
 * reads (`SEMANTIC_FIRST_SHIPPED`, `chain.ts`).
 *
 * `scripts/build-first-shipped-census.ts` writes the census from the published
 * `@objectstack/spec` tarballs, integrity-checked and cross-checked against the
 * release tags; its `--check` mode is how drift from npm is found, since no
 * unit suite downloads tarballs. What this file holds offline: the census
 * decodes, the generated map is exactly its derivation, and the conversion half
 * agrees with every published `retiredAfter` stamp it can judge.
 */

interface Census extends FirstShippedCensusInput {
  floorRelease: string;
  releases: Array<
    FirstShippedCensusInput['releases'][number] & {
      integrity: string;
      retired: { count: number; added: string[]; removed: string[] };
    }
  >;
}

const CENSUS = JSON.parse(
  readFileSync(new URL('./first-shipped.census.json', import.meta.url), 'utf8'),
) as Census;

const REGEN = 'pnpm --filter @objectstack/spec exec tsx scripts/build-first-shipped-census.ts';

function cmp(a: string, b: string): number {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1;
  return 0;
}

describe('first-shipped census', () => {
  it('starts at or below the support floor\'s first release, and its deltas compose', () => {
    expect(CENSUS.releases[0]!.version).toBe(CENSUS.floorRelease);
    expect(cmp(CENSUS.floorRelease, `${MIGRATION_SUPPORT_FLOOR}.0.0`)).toBeLessThanOrEqual(0);
    expect(deriveFirstShipped(CENSUS).errors).toEqual([]);
    // The retired half composes the same way.
    const retired = deriveFirstShipped({
      releases: CENSUS.releases.map((r) => ({ version: r.version, semantic: r.retired })),
    });
    expect(retired.errors).toEqual([]);
  });

  it('SEMANTIC_FIRST_SHIPPED is the census derivation, for every id the registry holds', () => {
    const { map } = deriveFirstShipped(CENSUS);
    const ids = Object.values(MIGRATIONS_BY_MAJOR).flatMap((step) => step.semantic.map((s) => s.id));
    const expected = Object.fromEntries(ids.filter((id) => map.has(id)).map((id) => [id, map.get(id)!]));
    expect({ ...SEMANTIC_FIRST_SHIPPED }).toEqual(expected);
  });

  it('agrees with every retiredAfter stamp it can judge: the release before the first that retired it', () => {
    const { map: firstRetired } = deriveFirstShipped({
      releases: CENSUS.releases.map((r) => ({ version: r.version, semantic: r.retired })),
    });
    const versions = CENSUS.releases.map((r) => r.version);
    const disagree: string[] = [];
    for (const c of ALL_CONVERSIONS) {
      const first = firstRetired.get(c.id);
      // Retired by the floor release: the release before it is not censused here
      // (`retired-after.census.test.ts` judges those). Unretired by any censused
      // release: unpublished, judged there too.
      if (!c.retiredFromLoadPath || first === undefined || first === CENSUS.floorRelease) continue;
      const before = versions[versions.indexOf(first) - 1]!;
      if (c.retiredAfter !== before) disagree.push(`${c.id}: retiredAfter '${c.retiredAfter}', first retired in ${first} (expected '${before}')`);
    }
    expect(disagree, `stamps the census contradicts; if the census is stale, run ${REGEN}`).toEqual([]);
  });

  it('records the gap the minor-aware --from closes: step 18 grew after 18.0.0', () => {
    const added = (from: string, to: string, half: 'semantic' | 'retired') =>
      CENSUS.releases
        .filter((r) => cmp(r.version, from) >= 0 && cmp(r.version, to) <= 0)
        .reduce((n, r) => n + r[half].added.length, 0);
    // Published history (tarballs and tags agree), so it cannot move.
    expect(added('18.1.0', '18.6.0', 'semantic')).toBe(140);
    expect(added('18.1.0', '18.6.0', 'retired')).toBe(16);
  });
});
