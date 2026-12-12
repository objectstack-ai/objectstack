// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `droppedComments` — which comments a `--write` plan took away, and the
 * written site each sat in. Over hand-built plans: the end-to-end pin over the
 * real command and the protocol-19 form move is
 * `commands/migrate/meta.write-form-move-39392.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import type { AuthoredSourceWritePlan } from './authored-source-codemod.js';
import { droppedComments } from './migrate-meta-dropped-comments.js';

type Site = { path: string; line: number };

/** A plan that rewrote `before` into `after` in one file, at the given sites. */
function plan(before: string, after: string, sites: Site[] = [], file = 'src/a.ts'): AuthoredSourceWritePlan {
  return {
    rewrites: [{ path: `/p/${file}`, file, before, after }],
    written: sites.map((s) => ({
      application: { toMajor: 19, conversionId: 'c', path: s.path, from: s.path, to: '(removed)' },
      file,
      line: s.line,
    })),
    manual: [],
    unexplained: [],
  } as unknown as AuthoredSourceWritePlan;
}

describe('droppedComments', () => {
  it('names nothing when every comment survives the rewrite, a renamed key\'s included', async () => {
    const before = 'export const a = {\n  // keep\n  old: 1, // trailing\n};\n';
    const after = 'export const a = {\n  // keep\n  next: 1, // trailing\n};\n';
    expect(await droppedComments(plan(before, after, [{ path: 'old', line: 3 }]))).toEqual([]);
  });

  it('names each dropped comment under the nearest written site at or above it, leading, inner and trailing alike', async () => {
    const before = [
      'export const a = {',           // 1
      '  // above the first block',   // 2
      '  first: {',                   // 3
      '    /* inside first */',       // 4
      '    x: 1, // after x',         // 5
      '  },',                         // 6
      '  second: {',                  // 7
      '    // inside second',         // 8
      '    y: 2,',                    // 9
      '  },',                         // 10
      '};',                           // 11
      '',
    ].join('\n');
    const after = 'export const a = {\n  // above the first block\n};\n';
    expect(await droppedComments(plan(before, after, [{ path: 'second', line: 7 }, { path: 'first', line: 3 }]))).toEqual([
      {
        file: 'src/a.ts', conversionId: 'c', path: 'first', line: 3,
        comments: [{ line: 4, text: '/* inside first */' }, { line: 5, text: '// after x' }],
      },
      { file: 'src/a.ts', conversionId: 'c', path: 'second', line: 7, comments: [{ line: 8, text: '// inside second' }] },
    ]);
  });

  it('never reads comment delimiters inside a string, a template or a regular expression as a comment', async () => {
    const before = "export const a = {\n  link: '/forms//x', note: `/* no */`, re: /a\\/\\/b/,\n};\n";
    expect(await droppedComments(plan(before, 'export const a = {};\n', [{ path: 'link', line: 2 }]))).toEqual([]);
  });

  it('names a dropped comment with no written site above it by its file alone', async () => {
    const before = '// header\nexport const a = 1;\n';
    expect(await droppedComments(plan(before, 'export const a = 1;\n', [{ path: 'a', line: 2 }]))).toEqual([
      { file: 'src/a.ts', comments: [{ line: 1, text: '// header' }] },
    ]);
  });
});
