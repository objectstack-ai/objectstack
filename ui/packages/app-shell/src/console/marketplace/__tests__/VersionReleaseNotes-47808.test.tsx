// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A version's release notes in two parts (objectstack#47808): each part in the
 * reader's language, else English, else the first written; a text with no
 * marker unchanged; and a text that breaks the rules shown whole.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

let language = 'en';
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, opts?: { languages?: string }) => (opts?.languages ? `«${key}|${opts.languages}»` : `«${key}»`),
    language,
  }),
}));

import { MarkdownText } from '../MarkdownText';
import { VersionReleaseNotes } from '../VersionReleaseNotes';

const ADMINS = '«marketplace.detail.notes.administrators»';
const DEVELOPERS = '«marketplace.detail.notes.developers»';
const only = (languages: string) => `«marketplace.detail.notes.onlyIn|${languages}»`;
const md = (...lines: string[]) => lines.join('\n');
const html = (text: string) => render(<VersionReleaseNotes text={text} />).container;
const words = (text: string) => html(text).textContent;

const BOTH = md(
  'Released in May.',
  '<!-- notes:developers en -->', 'Run `os migrate plan`.',
  '<!-- notes:administrators en -->', '- Contracts are approved first.',
  '<!-- notes:administrators zh-CN', '- 合同先审批。', '-->',
);

beforeEach(() => { language = 'en'; });

describe('the release notes of a version', () => {
  it('shows the common text, then administrators, then developers, whatever the order written', () => {
    expect(words(BOTH)).toBe(`Released in May.${ADMINS}Contracts are approved first.${DEVELOPERS}Run os migrate plan.`);
  });

  it('chooses each part by the reader\'s language, and says which languages there are when it is missing', () => {
    language = 'zh-Hans';
    expect(words(BOTH)).toBe(`Released in May.${ADMINS}合同先审批。${DEVELOPERS}${only('英语')}Run os migrate plan.`);
    expect(screen.getByText('合同先审批。').closest('[lang]')).toHaveAttribute('lang', 'zh-CN');
  });

  it('a reader of a language nobody wrote reads English, or the first one written without English', () => {
    language = 'de';
    expect(words(BOTH)).toContain(`${ADMINS}${only('Englisch, Chinesisch (China)')}Contracts`);
    expect(words(md('<!-- notes:developers ja -->', 'い', '<!-- notes:developers fr -->', 'F')))
      .toBe(`${DEVELOPERS}${only('Japanisch, Französisch')}い`);
  });

  it('drops a first heading that repeats the part\'s title, and no other heading', () => {
    expect(words(md('<!-- notes:developers en -->', '### For developers', 'A'))).toBe(`${DEVELOPERS}A`);
    for (const title of ['### For developers ###', '##\tFor  Developers', '###\u00a0For developers']) {
      expect(words(md('<!-- notes:developers en -->', title, 'A'))).toBe(`${DEVELOPERS}A`);
    }
    expect(words(md('<!-- notes:developers en -->', '### Before you start', 'A'))).toBe(`${DEVELOPERS}Before you startA`);
  });

  it.each([
    ['plain', 'Exported from environment env_123 (2 objects)'],
    ['Markdown with a part-like heading', '## 6.0.0\n\n### For administrators\n\n- `npm i`\n\n<!-- internal -->\nEnd'],
  ])('draws a text with no marker as before: %s', (_name, text) => {
    const before = render(<MarkdownText source={text} size="compact" className="ps-5" />).container.innerHTML;
    expect(html(`\n${text}\n`).innerHTML).toBe(before);
  });

  it('keeps a hidden text it cannot place off the page: a part or a language of a later release', () => {
    expect(words(md('<!-- notes:developers en -->', 'B', '<!-- notes:partners zh-Hans', '伙伴', '-->', '<!-- notes:developers zh-Latn', 'X', '-->')))
      .toBe(`${DEVELOPERS}B`);
    expect(html(md('<!-- notes:partners en', 'A', '-->'))).toBeEmptyDOMElement();
    expect(words(md('Fixed two bugs.', '<!-- notes:internal do not publish yet -->'))).toBe('Fixed two bugs.');
  });

  it('draws nothing without a text', () => {
    expect(html(' \n')).toBeEmptyDOMElement();
  });

  it.each([
    ['unknown part', md('<!-- notes:admins en -->', 'A'), 'A'],
    ['unknown language', md('<!-- notes:developers english -->', 'A'), 'A'],
    ['never closed', md('<!-- notes:administrators en', 'A'), `${ADMINS}A`],
    ['an end mark inside the hidden text', md('<!-- notes:administrators en', 'draft --> approved', '', 'B', '-->'), `${ADMINS}draft --> approvedB`],
    ['empty', md('<!-- notes:administrators en -->', '<!-- notes:developers en -->', 'B'), `${DEVELOPERS}B`],
    ['twice', md('<!-- notes:developers en -->', 'A', '<!-- notes:developers en -->', 'B'), `${DEVELOPERS}AB`],
  ])('a text that breaks the rules loses no open word: %s', (_name, text, shown) => {
    expect(words(text)).toBe(shown);
  });
});
