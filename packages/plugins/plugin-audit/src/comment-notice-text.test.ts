// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The words a comment's notice carries (`comment-notice-text.ts`). */

import { describe, it, expect } from 'vitest';
import { markdownToPlainText } from '@objectstack/spec/data';
import { COMMENT_NOTICE_PREVIEW_LENGTH, commentNoticePreview } from './comment-notice-text.js';

describe('a comment notice carries the comment in plain words', () => {
  it.each([
    ['bold, italic and code', '**Ship** it *today* with `npm i`', 'Ship it today with npm i'],
    ['a list line', 'To do:\n- call\n- write', 'To do:\n• call\n• write'],
    ['a mention', '**@Grace Hopper** please look', '@Grace Hopper please look'],
    ['a link', 'see [the plan](https://x.test/a_(b))', 'see the plan'],
    ['a fenced block', '```\nconst a = **b**;\n```\nok', 'const a = **b**;\nok'],
    ['a fence on one line of text', '```npm install``` fails', 'npm install fails'],
    ['stars that are no mark', '2 * 3 * 4 and *.ts and *.tsx', '2 * 3 * 4 and *.ts and *.tsx'],
    ['no text', null, ''],
  ])('%s', (_name, body, words) => {
    expect(commentNoticePreview(body)).toBe(words);
  });

  it.each([
    ['a tag', 'use <b>x</b> and <br/>', 'use <b>x</b> and <br/>'],
    ['a tag inside bold', '**<b>x</b>**', '<b>x</b>'],
    ['a tag inside a code span', 'write `<b>`', 'write <b>'],
    ['an HTML comment and an address', '<!-- x --> <https://x.test>', '<!-- x --> <https://x.test>'],
    ['a line that reads as a link definition', 'hi\n[Urgent]: call them', 'hi\n[Urgent]: call them'],
  ])('what a comment shows as text stays text: %s', (_name, body, words) => {
    expect(commentNoticePreview(body)).toBe(words);
  });

  it('the shared reading alone drops a typed tag, as the read face of a markdown field does', () => {
    expect(markdownToPlainText('use <b>x</b>')).toBe('use x');
  });
});

describe('the cut', () => {
  it('counts the words, not the marks, and leaves no half mark', () => {
    const body = `${'a'.repeat(COMMENT_NOTICE_PREVIEW_LENGTH - 5)} **bold words**`;
    expect(commentNoticePreview(body)).toBe(`${'a'.repeat(COMMENT_NOTICE_PREVIEW_LENGTH - 5)} bold`);
  });

  it('never splits a surrogate pair', () => {
    const lead = 'a'.repeat(COMMENT_NOTICE_PREVIEW_LENGTH - 1);
    expect(commentNoticePreview(`${lead}\u{1F600} tail`)).toBe(lead);
    // A pair that fits whole is kept.
    expect(commentNoticePreview(`${lead.slice(1)}\u{1F600} tail`)).toBe(`${lead.slice(1)}\u{1F600}`);
  });
});
