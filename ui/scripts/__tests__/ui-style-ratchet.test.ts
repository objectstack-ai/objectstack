/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The gate of `scripts/ui-style-ratchet.mjs`: no NEW hand-written pixel font
 * size, off-scale size class, raw status colour or page `h1` in `ui/` source;
 * existing ones are counted per file in `scripts/ui-style-baseline.json` and may
 * only go down. The scanner's header says what each rule refuses and why.
 *
 * Red here means one of two things, and the failure text says which:
 *   - a file grew -> write the replacement printed beside each line;
 *   - a file shrank -> run `node scripts/ui-style-ratchet.mjs --shrink` from `ui/`.
 */

import { describe, expect, it } from 'vitest';

import {
  compare,
  formatReport,
  measure,
  readBaseline,
  RULES,
  scanText,
  shrink,
} from '../ui-style-ratchet.mjs';

const rulesOf = (source: string): string[] => scanText(source).map((h) => h.rule);

// One walk of the tree for the whole file, at module scope: it is the file's
// load, not a clocked window.
const tree = measure();
const baseline = readBaseline();

describe('ui-style ratchet: the tree against its baseline', () => {

  it('reads the whole ui/ tree, not an empty walk', () => {
    // A walker that stopped finding files would compare nothing and pass;
    // every rule also has baselined files, so each regex still matches the tree.
    expect(tree.files).toBeGreaterThan(1000);
    for (const rule of RULES) {
      expect(Object.keys(tree.counts[rule.id]).length, rule.id).toBeGreaterThan(0);
    }
  });

  it('holds no file above its baseline and none below it', () => {
    const result = compare(tree.counts, baseline);
    const report = formatReport(result, tree.hits);
    expect(result.grown, report).toEqual([]);
    expect(result.stale, report).toEqual([]);
  });
});

// These start from the BASELINE's counts, not the tree's, so they say the same
// thing whatever the tree holds today; the tree is compared once, above.
describe('ui-style ratchet: one occurrence added or removed', () => {
  const [file, count] = Object.entries(baseline.rules['pixel-font-size'] as Record<string, number>)[0];

  it('turns red on one new occurrence in a baselined file, naming the replacement', () => {
    const counts = structuredClone(baseline.rules);
    counts['pixel-font-size'][file] = count + 1;
    const hits = { [file]: [...scanText('<span className="text-[11px]" />')] };
    const result = compare(counts, baseline);
    expect(result.grown).toEqual([{ rule: 'pixel-font-size', file, allowed: count, found: count + 1 }]);
    expect(formatReport(result, hits)).toContain('`text-2xs`');
  });

  it('turns red on one occurrence in a file with no entry', () => {
    const counts = structuredClone(baseline.rules);
    counts['hand-written-h1']['packages/new-place/src/NewPage.tsx'] = 1;
    expect(compare(counts, baseline).grown).toEqual([
      { rule: 'hand-written-h1', file: 'packages/new-place/src/NewPage.tsx', allowed: 0, found: 1 },
    ]);
  });

  it('reports a removal as stale, and --shrink lowers the entry by exactly that one', () => {
    const counts = structuredClone(baseline.rules);
    counts['pixel-font-size'][file] = count - 1;
    if (count - 1 === 0) delete counts['pixel-font-size'][file];
    expect(compare(counts, baseline).stale).toEqual([
      { rule: 'pixel-font-size', file, allowed: count, found: count - 1 },
    ]);
    const next = shrink(baseline, counts);
    expect(next.rules['pixel-font-size'][file] ?? 0).toBe(count - 1);
    expect(next.note).toEqual(baseline.note);
    expect(compare(counts, next)).toEqual({ grown: [], stale: [] });
  });

  it('--shrink never raises an entry and never adds a file', () => {
    const counts = structuredClone(baseline.rules);
    counts['pixel-font-size'][file] = count + 5;
    counts['raw-status-colour']['packages/new-place/src/Badge.tsx'] = 3;
    const next = shrink(baseline, counts);
    expect(next.rules['pixel-font-size'][file]).toBe(count);
    expect(next.rules['raw-status-colour']['packages/new-place/src/Badge.tsx']).toBeUndefined();
    expect(compare(counts, next).grown.length).toBe(2);
  });
});

describe('ui-style ratchet: what each rule matches', () => {
  it('refuses pixel sizes, prefixed or not, and names the scale step', () => {
    expect(rulesOf('cn("text-[11px]", "md:text-[10px]", "!text-[13.5px]")')).toEqual([
      'pixel-font-size',
      'pixel-font-size',
      'pixel-font-size',
    ]);
    const [eleven, ten, thirteen] = scanText('"text-[11px] text-[10px] text-[13px]"');
    expect(eleven.advice).toContain('`text-2xs`');
    expect(ten.advice).toContain('`text-3xs`');
    expect(thirteen.advice).toContain('`text-xs`');
    expect(thirteen.advice).toContain('`text-sm`');
  });

  it('refuses text-lg, text-xl and text-4xl up, and allows every step of the scale', () => {
    expect(rulesOf('"text-lg sm:text-xl text-4xl lg:text-6xl text-xl/7"')).toEqual(
      Array(5).fill('off-scale-font-size'),
    );
    expect(
      rulesOf('"text-3xs text-2xs text-xs text-sm text-base text-2xl text-3xl leading-sm-prose text-[#fff]"'),
    ).toEqual([]);
  });

  it('refuses status hues on every colour utility, and names the tone token', () => {
    expect(
      rulesOf('"bg-red-50 text-rose-700 border-emerald-200 dark:bg-amber-950/30 ring-yellow-500 border-l-orange-400 hover:text-green-600"'),
    ).toEqual(Array(7).fill('raw-status-colour'));
    const [pale, word, edge] = scanText('"bg-red-50 text-emerald-700 border-amber-300"');
    expect(pale.advice).toContain('`bg-danger-subtle`');
    expect(word.advice).toContain('`text-success-subtle-foreground`');
    expect(edge.advice).toContain('`border-warning');
  });

  it('leaves blue, sky, other hues and the tone tokens alone', () => {
    expect(
      rulesOf(
        '"bg-blue-50 text-sky-700 bg-indigo-500 text-slate-500 bg-danger-subtle text-success-subtle-foreground bg-destructive text-warning bg-info-subtle"',
      ),
    ).toEqual([]);
  });

  it('refuses an h1 tag and nothing that merely starts with it', () => {
    expect(rulesOf('<h1 className="x">T</h1>\n<h1>T</h1>')).toEqual(['hand-written-h1', 'hand-written-h1']);
    expect(rulesOf('<h2>T</h2> <h1x /> const h1 = 1;')).toEqual([]);
  });

  it('reads code, not comments: prose naming a class is not a use of it', () => {
    expect(rulesOf('// was text-[11px] and bg-red-50\n/* <h1> text-lg */\nconst a = 1;')).toEqual([]);
    expect(rulesOf('const url = "https://x/y"; // text-xl\nconst c = "text-xl";')).toEqual(['off-scale-font-size']);
  });
});
