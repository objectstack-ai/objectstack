// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A page component's `events` RETIRED (#44412) — the TREE-SCOPED half. It reads
 * outside the package, so it runs in the `repo` project
 * (`vitest.repo-tests.json`). The tombstone, its prescription, the conversion
 * and the ADR-0087 registration are pinned in `page-component-events.pin.test.ts`.
 *
 * `tsc` sweeps typed authoring sites. The residue is JSON, YAML, MD/MDX fences
 * and a component nested in a `properties` bag, which `tsc` never judges. The
 * walk covers every text file under the five repo roots
 * `scripts/cross-package-test-inputs.mjs` declares for `@objectstack/spec`,
 * plus the example apps' own `src/` trees.
 *
 * The matcher judges the AUTHORING SHAPE, never the word: `events` is a live
 * key of a hook, a validation rule and more, all of them lists. What it flags
 * is `events` opening a MAP whose first key is a handler name (`onClick`). The
 * bound, stated: a map whose first key is not `on` plus a capital, a value
 * behind an identifier, and `docs/**`, `.claude/**`, `ui/**` and the repo-root
 * files are outside what this walk sees. `ui/`'s own unit suites author the bag
 * on purpose, to pin that a renderer keeps it off the DOM.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { listRepoWalkFiles } from '../../scripts/lib/repo-walk-testkit';

const SPEC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REPO_ROOT = path.resolve(SPEC_ROOT, '../..');

const WALK_ROOTS = ['packages', 'examples', 'skills', 'content', 'scripts'];
const SCANNED_EXT = new Set(['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.json', '.md', '.mdx', '.yaml', '.yml']);
/** Under `examples/` the non-code extensions, plus `.ts` inside an app's own `src/` tree. */
const EXAMPLES_EXT = new Set(['.json', '.md', '.mdx', '.yaml', '.yml']);
const EXAMPLE_APP_SRC_TS = /^examples\/[^/]+\/src\/.+\.ts$/;
const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.git', '.turbo', '.cache', '.objectstack', 'coverage', '.next', '.source']);

const AUTHORING = /(?:^|[^\w.$])["']?events["']?[ \t]*:\s*(?:\{\s*)?["']?on[A-Z]\w*["']?[ \t]*:/m;
/** Inline code spans are prose; newline-bounded, so a fenced example is still judged. */
const judge = (text: string): RegExpExecArray | null => AUTHORING.exec(text.replace(/`[^`\n]*`/g, ''));

/** The retirement kit: each entry's JOB is to spell the retired key. ⛔ Not an allowlist. */
const EXCLUDED = new Set([
  // This file's own anti-vacuity cases.
  'packages/spec/src/ui/page-component-events-retirement.test.ts',
  // The pin authors the key to assert its refusal and its conversion.
  'packages/spec/src/ui/page-component-events.pin.test.ts',
]);
const EXCLUDED_PREFIXES = [
  // The D2 conversion's fixture authors the pre-retirement component on purpose.
  'packages/spec/src/conversions/',
  // Release-owned prose records the removal; never edited by a code PR.
  'content/docs/releases/',
];

describe('tree-scoped absence: nothing inside the declared radius still authors a page component `events` map', () => {
  it('the matcher recognises an authoring and ignores a live `events` list and prose (anti-vacuity)', () => {
    expect(judge("{ type: 'object-chart', events: { onClick: 'x' } }")).not.toBeNull();
    expect(judge('{ "type": "object-chart", "events": {\n  "onRowSelect": "x"\n} }')).not.toBeNull();
    expect(judge('- type: object-chart\n  events:\n    onClick: x\n')).not.toBeNull();
    expect(judge("events: ['beforeInsert'],")).toBeNull();
    expect(judge('events: retiredKey(PRESCRIPTION),')).toBeNull();
    expect(judge('a block that said `events: { onClick: x }` did nothing')).toBeNull();
    expect(judge("events: {\n  label: 'Events',\n}")).toBeNull();
  });

  it('no authoring survives outside the retirement kit', () => {
    const offenders: string[] = [];
    let visited = 0;
    let exampleSources = 0;
    for (const root of WALK_ROOTS) {
      const files = listRepoWalkFiles(path.join(REPO_ROOT, root), {
        skipDir: (name) => SKIPPED_DIRS.has(name) || name.startsWith('.'),
      });
      for (const full of files) {
        const rel = path.relative(REPO_ROOT, full).split(path.sep).join('/');
        const ext = path.extname(rel);
        const scanned = rel.startsWith('examples/')
          ? EXAMPLES_EXT.has(ext) || EXAMPLE_APP_SRC_TS.test(rel)
          : SCANNED_EXT.has(ext);
        if (!scanned || path.basename(rel) === 'CHANGELOG.md') continue; // release prose records the removal
        if (EXCLUDED.has(rel) || EXCLUDED_PREFIXES.some((p) => rel.startsWith(p))) continue;
        visited += 1;
        if (EXAMPLE_APP_SRC_TS.test(rel)) exampleSources += 1;
        const hit = judge(fs.readFileSync(full, 'utf-8'));
        if (hit) offenders.push(`${rel} authors \`${hit[0].trim().replace(/\s+/g, ' ')}\``);
      }
    }
    // Anti-vacuity: the walk really covered the tree and the example apps' sources.
    expect(visited).toBeGreaterThan(1000);
    expect(exampleSources).toBeGreaterThan(50);
    expect(offenders, 'a page component `events` map means the retirement is being undone').toEqual([]);
  });
});
