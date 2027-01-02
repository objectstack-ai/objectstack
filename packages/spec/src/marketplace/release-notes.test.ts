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
      problems: [],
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
    expect(readReleaseNotes(text)).toEqual({ common: text, blocks: [], problems: [] });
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
      ['unknown part, hidden', md('<!-- notes:admins en', 'A', '-->'), { common: 'A', blocks: [] }, ['error unknown-part:1']],
      ['unknown language', md('<!-- notes:developers english -->', 'A'), { common: 'english\nA', blocks: [] }, ['error unknown-language:1']],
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
      problems: [],
    });
  });

  it('warns of a command in the administrators part only', () => {
    const body = ['Run `os migrate plan`.', '', '```bash', 'ls', '```', 'The `osmosis` field, `a` os `b`, and `pnpm`.'];
    expect(codes(md('<!-- notes:administrators en -->', ...body))).toEqual([
      'warning command-for-administrators:2', 'warning command-for-administrators:4', 'warning command-for-administrators:7',
    ]);
    expect(codes(md('<!-- notes:developers en -->', ...body))).toEqual([]);
  });

  it('reads a large broken text in linear time', () => {
    const text = '<!-- notes:administrators en -->\n```x\n'.repeat(20_000);
    const start = performance.now();
    readReleaseNotes(text);
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});
