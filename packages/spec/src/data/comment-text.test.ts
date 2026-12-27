// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The reading of a comment's text (`comment-text.ts`): what is a mark, and what stays as typed. */

import { describe, expect, it } from 'vitest';
import { commentLine, commentPlainText, readCommentBlocks, readCommentInline, type CommentInlineNode } from './comment-text';

describe('the pieces of a comment', () => {
  it('blocks: text, a list, a fenced block, top to bottom', () => {
    expect(readCommentBlocks('hi\r\n- one\n- two\n```\nconst a = 1;\n```\nend')).toEqual([
      { kind: 'text', text: 'hi' },
      { kind: 'list', items: ['one', 'two'] },
      { kind: 'code', text: 'const a = 1;' },
      { kind: 'text', text: 'end' },
    ]);
  });

  it('running text: bold, italic, code, and a mark inside a mark', () => {
    expect(readCommentInline('**a *b*** `c*d*` e')).toEqual([
      { kind: 'bold', children: [{ kind: 'text', text: 'a ' }, { kind: 'italic', children: [{ kind: 'text', text: 'b' }] }] },
      { kind: 'text', text: ' ' },
      { kind: 'code', text: 'c*d*' },
      { kind: 'text', text: ' e' },
    ]);
  });
});

describe('the words of a comment', () => {
  // The comment and the words the Console's own test reads off the list page's
  // card (`CommentText-43734.test.tsx`), so both faces are held to one answer.
  const FORMATTED = [
    '**Visit tomorrow** with @Grace Hopper',
    'bring the *signed* copy, run `a*b*c`',
    '- quote **v2**',
    '- samples',
    'thanks',
    '```',
    'const x = 2 * 3 * 4;',
    '```',
  ].join('\n');

  it('the marks go, the lines stay', () => {
    expect(commentPlainText(FORMATTED)).toBe(
      'Visit tomorrow with @Grace Hopper\nbring the signed copy, run a*b*c\n• quote v2\n• samples\nthanks\nconst x = 2 * 3 * 4;',
    );
  });

  it('on one line', () => {
    expect(commentLine(FORMATTED)).toBe(
      'Visit tomorrow with @Grace Hopper bring the signed copy, run a*b*c • quote v2 • samples thanks const x = 2 * 3 * 4;',
    );
  });

  it.each([
    '2 * 3 * 4 and *.ts and *.tsx',
    '**open',
    '`open',
    '```open',
    'rows[0][1] is wrong, see [the plan](https://x.test/plan) and ![a](https://x.test/a.png)',
    '> 90 days overdue\n# 1 priority\n---\n~~old~~ __init__',
    'C:\\_work\\*.txt &nbsp; <b>x</b> <!-- x -->',
    '[Urgent]: call them',
    '',
  ])('what is no mark stays as typed: %j', (text) => {
    expect(commentPlainText(text)).toBe(text);
  });
});

describe('a comment reads in time linear in its length', () => {
  const SIZE = 100_000;
  const BUDGET_MS = 1_000;
  const MAX_DEPTH = 10;
  const depthOf = (nodes: readonly CommentInlineNode[]): number =>
    Math.max(0, ...nodes.map((node) => ('children' in node ? 1 + depthOf(node.children) : 0)));

  it('marks nest to a fixed depth, and a deeper one stays text', () => {
    const nested = (levels: number) => '*'.repeat(4 * levels + 2);
    expect(depthOf(readCommentInline(nested(MAX_DEPTH)))).toBe(MAX_DEPTH);
    expect(commentPlainText(nested(MAX_DEPTH))).toBe('**');
    expect(depthOf(readCommentInline(nested(MAX_DEPTH + 2)))).toBe(MAX_DEPTH);
    expect(commentPlainText(nested(MAX_DEPTH + 2))).toBe('*'.repeat(10));
  });

  it('at any length, the time and the depth stay within their bounds', () => {
    const stars = '*'.repeat(SIZE);
    const manyLines = ` *a\`\n${'` *a`\n'.repeat(SIZE / 6)}`;
    for (const text of [stars, `${stars}x${stars}`, `- ${stars}`, manyLines]) {
      const started = performance.now();
      const nodes = readCommentInline(text);
      commentPlainText(text);
      commentLine(text);
      expect(performance.now() - started).toBeLessThan(BUDGET_MS);
      expect(depthOf(nodes)).toBeLessThanOrEqual(MAX_DEPTH);
    }
  }, 120_000);
});
