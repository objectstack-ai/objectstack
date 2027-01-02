// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { readReleaseNotes } from './release-notes';

const md = (...lines: string[]) => lines.join('\n');
const codes = (text: string) => readReleaseNotes(text).problems.map((p) => `${p.severity} ${p.code}:${p.line}`);

const TWO_PARTS = md(
  'Version 6.2.0',
  '',
  '<!-- notes:administrators en -->',
  'Contracts are approved first.',
  '',
  '- Ask your admin.',
  '',
  '<!-- notes:developers en -->',
  '1. `os migrate plan`',
  '',
  '<!-- notes:administrators zh-Hans',
  '合同先审批。',
  '-->',
  '',
  '<!-- notes:developers zh-Hans',
  '1. 先跑 `os migrate plan`',
  '-->',
  '',
);

describe('readReleaseNotes', () => {
  it('reads open and hidden blocks, in the order written', () => {
    expect(readReleaseNotes(TWO_PARTS)).toEqual({
      common: 'Version 6.2.0',
      blocks: [
        { part: 'administrators', language: 'en', text: 'Contracts are approved first.\n\n- Ask your admin.' },
        { part: 'developers', language: 'en', text: '1. `os migrate plan`' },
        { part: 'administrators', language: 'zh-Hans', text: '合同先审批。' },
        { part: 'developers', language: 'zh-Hans', text: '1. 先跑 `os migrate plan`' },
      ],
      unplaced: '',
      problems: [],
    });
  });

  it('reads a first marker behind a byte order mark', () => {
    expect(readReleaseNotes(`\uFEFF${md('<!-- notes:administrators en -->', '', '<!-- notes:developers en -->', 'B')}`)).toMatchObject({
      common: '',
      blocks: [{ part: 'developers', language: 'en', text: 'B' }],
      problems: [{ code: 'empty-part', line: 1 }],
    });
  });

  it('reads Windows line ends the same way', () => {
    expect(readReleaseNotes(TWO_PARTS.replace(/\n/g, '\r\n'))).toEqual(readReleaseNotes(TWO_PARTS));
  });

  it.each([
    ['empty', ''],
    ['the text a publish from an environment sends', 'Exported from environment env_123 (2 objects)'],
    ['the notes of a package of today', '\n## 6.0.0\r\n\n### For administrators\n\n`npm i`\n\n<!-- internal -->  \n'],
    ['a comment about notes', '<!-- notes: call Ann -->\nText'],
    ['an unclosed ordinary comment', 'Text\n<!-- draft'],
  ])('gives a text with no marker back as it is: %s', (_name, text) => {
    expect(readReleaseNotes(text)).toEqual({ common: text, blocks: [], unplaced: '', problems: [] });
  });

  it('a marker in a code block is code, and is reported', () => {
    const text = md('```md', '<!-- notes:administrators en -->', '```');
    expect(readReleaseNotes(text)).toMatchObject({ common: text, blocks: [] });
    expect(codes(text)).toEqual(['warning marker-in-code:2']);
  });

  it('a code fence nobody closes hides no marker', () => {
    const r = readReleaseNotes(md('```', '<!-- notes:developers en -->', 'B'));
    expect(r.blocks).toEqual([{ part: 'developers', language: 'en', text: 'B' }]);
    expect(r.common).toBe('```');
  });

  describe('a text that breaks the rules keeps every word', () => {
    it.each([
      ['unknown part', md('<!-- notes:admins en -->', 'A'), { common: 'A', blocks: [] }, ['error unknown-part:1']],
      ['unknown part, hidden', md('<!-- notes:admins en', 'A', '-->'), { common: '', blocks: [], unplaced: 'A' }, ['error unknown-part:1']],
      ['unknown language, hidden', md('<!-- notes:developers zh-Latn', 'A', '-->', 'After'),
        { common: 'After', blocks: [], unplaced: 'zh-Latn\nA' }, ['error unknown-language:1']],
      ['a hidden comment that only looks like a marker', md('Text', '<!-- notes:todo ask Ann', '-->'),
        { common: 'Text', blocks: [], unplaced: 'Ann' }, ['error unknown-part:2']],
      ['open text below a comment that only looks like a marker', md('Text', '<!-- notes:todo check', 'this later -->', 'Open one', '<!-- c -->', 'Open two'),
        { common: 'Text\n\nOpen one\n<!-- c -->\nOpen two', blocks: [], unplaced: 'this later' }, ['error unknown-part:2', 'error early-end:3']],
      ['open text right after the end of such a comment', md('<!-- notes:todo check', 'this --> more', 'Open'),
        { common: 'more\nOpen', blocks: [], unplaced: 'this' }, ['error unclosed-block:1', 'error unknown-part:1', 'error early-end:2']],
      ['a comment of one line that only looks like a marker', md('Fixed two bugs.', '<!-- notes:internal do not publish yet -->', 'Open'),
        { common: 'Fixed two bugs.\n\nOpen', blocks: [], unplaced: 'not publish yet' }, ['error unknown-part:2']],
      ['an end mark alone on a line in a hidden text', md('<!-- notes:developers en', 'A', '-->', 'B', '-->'),
        { common: 'B\n-->', blocks: [{ part: 'developers', language: 'en', text: 'A' }] }, ['error early-end:3']],
      ['unknown language', md('<!-- notes:developers english -->', 'A'), { common: 'A', blocks: [], unplaced: 'english' }, ['error unknown-language:1']],
      ['no language', md('<!-- notes:developers -->', 'A'), { common: 'A', blocks: [] }, ['error malformed-marker:1']],
      ['text on the marker line', md('<!-- notes:developers en --> A', 'B'),
        { common: '', blocks: [{ part: 'developers', language: 'en', text: 'A\nB' }] }, ['error malformed-marker:1']],
      ['the same part twice', md('<!-- notes:developers en -->', 'A', '<!-- notes:developers en', 'B', '-->'),
        { common: '', blocks: [{ part: 'developers', language: 'en', text: 'A\n\nB' }] }, ['error duplicate-part:3']],
      ['an empty part', md('<!-- notes:administrators en -->', '', '<!-- notes:developers en -->', 'B'),
        { common: '', blocks: [{ part: 'developers', language: 'en', text: 'B' }] }, ['error empty-part:1']],
      ['an empty hidden part', md('<!-- notes:administrators en', '-->'), { common: '', blocks: [] }, ['error empty-part:1']],
      ['a hidden block never closed', md('<!-- notes:administrators en', 'A', '<!-- notes:developers en', 'B', '-->'),
        { common: '', blocks: [{ part: 'administrators', language: 'en', text: 'A' }, { part: 'developers', language: 'en', text: 'B' }] },
        ['error unclosed-block:1']],
      ['an end mark in a hidden text', md('<!-- notes:administrators en', 'draft --> approved', 'B', '-->'),
        { common: '', blocks: [{ part: 'administrators', language: 'en', text: 'draft --> approved\nB' }] }, ['error early-end:2']],
      ['an end mark in a hidden text never closed', md('<!-- notes:administrators en', 'draft --> approved', 'B'),
        { common: '', blocks: [{ part: 'administrators', language: 'en', text: 'draft --> approved\nB' }] },
        ['error unclosed-block:1', 'error early-end:2']],
    ])('%s', (_name, text, read, problems) => {
      expect(readReleaseNotes(text)).toMatchObject(read);
      expect(codes(text)).toEqual(problems);
    });
  });

  it('closes a hidden block at the end of its last line, and keeps what stands after it', () => {
    expect(readReleaseNotes(md('<!-- notes:administrators en', 'A', 'B -->', 'After'))).toEqual({
      common: 'After',
      blocks: [{ part: 'administrators', language: 'en', text: 'A\nB' }],
      unplaced: '',
      problems: [],
    });
  });

  it('takes an arrow and a closed comment after a hidden block for open text', () => {
    const after = md('After', 'a --> b', '<!-- one line -->', '<!-- two', 'lines -->');
    expect(readReleaseNotes(md('<!-- notes:administrators en', 'A', '-->', after))).toMatchObject({ common: after, problems: [] });
  });

  it('names both lines when an arrow ends a line below a hidden block', () => {
    const { problems } = readReleaseNotes(md('<!-- notes:administrators en', 'A', '-->', '', 'Open', 'draft -->', 'approved'));
    expect(problems).toMatchObject([{ code: 'early-end', line: 3, message: expect.stringContaining('Line 6 ends in "-->" too.') }]);
  });

  it('warns of a command in the administrators part only', () => {
    const body = ['Run `os migrate plan`.', '', '```bash', 'ls', '```', 'The `osmosis` field, `a` os `b`, and `pnpm`.'];
    expect(codes(md('<!-- notes:administrators en -->', ...body))).toEqual([
      'warning command-for-administrators:2', 'warning command-for-administrators:4', 'warning command-for-administrators:7',
    ]);
    expect(codes(md('<!-- notes:developers en -->', ...body))).toEqual([]);
  });

  it('reads a large broken text without going over it again for each marker', () => {
    // Quadratic work runs into the timeout; no clock is read.
    expect(readReleaseNotes('<!-- notes:administrators en -->\n```x\n'.repeat(40_000)).blocks).toHaveLength(1);
  }, 30_000);
});
