// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The words a comment's notice carries (`comment-notice-text.ts`). */

import { describe, it, expect } from 'vitest';
import {
  COMMENT_NOTICE_PREVIEW_LENGTH,
  COMMENT_NOTICE_RECORD_NAME_LENGTH,
  COMMENT_NOTICE_SOURCE_LENGTH,
  commentNoticePreview,
  commentNoticeRecordName,
} from './comment-notice-text.js';
import { AuditTranslations } from './translations/index.js';

describe('a comment notice carries the comment in plain words', () => {
  it.each([
    ['bold, italic and code', '**Ship** it *today* with `npm i`', 'Ship it today with npm i'],
    ['a list line', 'To do:\n- call\n- write', 'To do:\n• call\n• write'],
    ['a mention', '**@Grace Hopper** please look', '@Grace Hopper please look'],
    ['a fenced block', '```\nconst a = **b**;\n```\nok', 'const a = **b**;\nok'],
    ['a tag inside bold', '**<b>x</b>**', '<b>x</b>'],
    ['a tag inside a code span', 'write `<b>`', 'write <b>'],
    ['no text', null, ''],
  ])('%s', (_name, body, words) => {
    expect(commentNoticePreview(body)).toBe(words);
  });

  it('a check box keeps its box, on the list line the comment shows', () => {
    expect(commentNoticePreview('- [x] approved by legal\n- [ ] approved by finance')).toBe(
      '• [x] approved by legal\n• [ ] approved by finance',
    );
  });

  it.each([
    ['stars that are no mark', '2 * 3 * 4 and *.ts and *.tsx'],
    ['a tag', 'use <b>x</b> and <br/>'],
    ['an HTML comment and an address', '<!-- x --> <https://x.test>'],
    ['a line that opens with a label', 'hi\n[Urgent]: call them'],
    ['a link and an image', 'see [the plan](https://x.test/a_(b)) and ![a](https://x.test/a.png)'],
    ['two indexes', 'rows[0][1] is wrong'],
    ['a greater-than sign', '> 90 days overdue: escalate'],
    ['underscores', 'call __init__ first'],
    ['backslashes', 'see \\\\fileserver\\reports and C:\\_work\\*.txt'],
    ['tildes', '~~old price~~ new price'],
    ['a hash', '# 1 priority'],
    ['a character reference', 'a&nbsp;b &#60;i&#62;'],
    ['a fence that never closes', '``` see below\nplease look'],
    ['the noncharacters U+FDD0 and U+FDD1', 'a \uFDD0 b \uFDD1'],
  ])('what a comment shows as text stays text: %s', (_name, body) => {
    expect(commentNoticePreview(body)).toBe(body);
  });

  it.each([
    ['a rule', '---'],
    ['an image without a text', '![](https://x.test/a.png)'],
    ['stars only', '****'],
    ['an empty code block', '```\n```'],
  ])('a comment of marks only is not an empty notice: %s', (_name, body) => {
    expect(commentNoticePreview(body)).toBe(body);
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

  it('a very long one-line comment gives the words it starts with', () => {
    const body = `**Please check** \`npm i\` ${'and *this* too '.repeat(5_000)}`;
    const words = `Please check npm i ${'and this too '.repeat(100)}`;
    expect(commentNoticePreview(body)).toBe(words.slice(0, COMMENT_NOTICE_PREVIEW_LENGTH));
  });

  it('the input is bounded before it is read: a mark that closes past the bound is not seen to close', () => {
    const within = `**${'a'.repeat(COMMENT_NOTICE_SOURCE_LENGTH - 4)}**`;
    expect(commentNoticePreview(within)).toBe('a'.repeat(COMMENT_NOTICE_PREVIEW_LENGTH));
    const past = `**${'a'.repeat(COMMENT_NOTICE_SOURCE_LENGTH)}**`;
    expect(commentNoticePreview(past)).toBe(`**${'a'.repeat(COMMENT_NOTICE_PREVIEW_LENGTH - 2)}`);
  });

  it('nor does the bound split a surrogate pair', () => {
    // Runs of stars leave so few words that the notice reaches the end of what it reads.
    const marked = `${'*'.repeat(41)} `.repeat(95);
    const lead = 'b'.repeat(COMMENT_NOTICE_SOURCE_LENGTH - marked.length - 1);
    const notice = commentNoticePreview(`${marked}${lead}\u{1F600} tail`);
    expect(notice.length).toBeLessThan(COMMENT_NOTICE_PREVIEW_LENGTH);
    expect(notice.endsWith(` ${lead}`)).toBe(true);
  });
});

describe('a comment notice names its record', () => {
  it('on one line, cut where it is too long, and empty for no title', () => {
    expect(commentNoticeRecordName(' Acme\r\nrenewal  2026 ')).toBe('Acme renewal 2026');
    expect(commentNoticeRecordName(undefined)).toBe('');
    const long = commentNoticeRecordName('a'.repeat(COMMENT_NOTICE_RECORD_NAME_LENGTH + 1));
    expect(long).toBe(`${'a'.repeat(COMMENT_NOTICE_RECORD_NAME_LENGTH)}…`);
  });

  it('in every language the catalog carries, the notice first and the record after it', () => {
    for (const [locale, data] of Object.entries(AuditTranslations)) {
      expect((data as any).messages.commentNoticeOnRecord, locale).toMatch(/^\{\{notice\}\}.+\{\{record\}\}$/);
    }
  });
});
