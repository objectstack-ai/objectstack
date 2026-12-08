// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A README list item keeps its wrapped lines: a following line indented to the
 * item's text continues that item, as CommonMark writes it.
 *
 * Seen on the Starter package page: each bullet of its README showed only its
 * first line, and the indented lines under it printed as a separate paragraph
 * outside the list, because the list rule collected marker lines only.
 *
 * The CONTROLS pin the edges: a blank line still ends the list, a line
 * indented less than the item's text is not part of it, and an indented line
 * that starts an item or a block is never read as wrapped text.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { MarkdownText } from '../MarkdownText';

/** The Starter README's list, as it publishes it (two-space continuation lines). */
const STARTER_LIST = [
  'A small, complete app an organization installs and then makes its own.',
  '',
  '- `src/objects/` — `biz_company` (name, type, industry, website, phone,',
  '  address) and `biz_contact` (name, company, job title, influence, email,',
  '  phone). A contact is a person outside the organization, never a user.',
  '- `src/datasets/`, `src/dashboards/` — one overview dashboard.',
  '- `src/knowledge/` — `biz_articles`, a knowledge source over the published',
  '  help articles. See',
  '  [Searching the help articles](#searching-the-help-articles).',
  '',
  'The API names carry the `biz_` namespace.',
].join('\n');

function renderMd(source: string) {
  return render(<MarkdownText source={source} />).container;
}

function itemTexts(list: Element | null): string[] {
  return Array.from(list?.querySelectorAll('li') ?? []).map((li) => li.textContent ?? '');
}

describe('a README list item keeps its indented continuation lines', () => {
  it('renders each `-` item of the Starter README as one item with its full text', () => {
    const root = renderMd(STARTER_LIST);

    const lists = root.querySelectorAll('ul');
    expect(lists).toHaveLength(1);
    expect(itemTexts(lists[0])).toEqual([
      'src/objects/ — biz_company (name, type, industry, website, phone, address) and biz_contact (name, company, job title, influence, email, phone). A contact is a person outside the organization, never a user.',
      'src/datasets/, src/dashboards/ — one overview dashboard.',
      'src/knowledge/ — biz_articles, a knowledge source over the published help articles. See Searching the help articles.',
    ]);
    // Inline marks in a continuation line still render: the link is a link.
    expect(lists[0].querySelector('a')).toHaveTextContent('Searching the help articles');
    // No continuation text escapes into a paragraph of its own.
    const paragraphs = Array.from(root.querySelectorAll('p')).map((p) => p.textContent);
    expect(paragraphs).toEqual([
      'A small, complete app an organization installs and then makes its own.',
      'The API names carry the biz_ namespace.',
    ]);
  });

  it('joins a `*` item\'s indented lines the same way', () => {
    const root = renderMd(['* first item', '  wraps here', '* second item', '    wraps deeper'].join('\n'));

    expect(itemTexts(root.querySelector('ul'))).toEqual(['first item wraps here', 'second item wraps deeper']);
    expect(root.querySelector('p')).toBeNull();
  });

  it('joins a `1.` item\'s lines indented to its text, and a `10.` item\'s to its wider text', () => {
    const root = renderMd(['1. first step', '   continues', '2. second step', '10. tenth step', '    continues too'].join('\n'));

    expect(itemTexts(root.querySelector('ol'))).toEqual([
      'first step continues',
      'second step',
      'tenth step continues too',
    ]);
    expect(root.querySelector('p')).toBeNull();
  });

  it('CONTROL: a blank line still ends the list; an indented line after it is not part of the item', () => {
    const root = renderMd(['- only item', '', '  after the blank'].join('\n'));

    expect(itemTexts(root.querySelector('ul'))).toEqual(['only item']);
    expect(root.querySelector('p')).toHaveTextContent('after the blank');
  });

  it('CONTROL: a numbered list ends at a blank line too', () => {
    const root = renderMd(['1. only step', '', '   after the blank'].join('\n'));

    expect(itemTexts(root.querySelector('ol'))).toEqual(['only step']);
    expect(root.querySelector('p')).toHaveTextContent('after the blank');
  });

  it('CONTROL: a line indented less than the item\'s text is not a continuation', () => {
    const bullet = renderMd(['- item', ' one space'].join('\n'));
    expect(itemTexts(bullet.querySelector('ul'))).toEqual(['item']);
    expect(bullet.querySelector('p')).toHaveTextContent('one space');

    const numbered = renderMd(['1. step', '  two spaces'].join('\n'));
    expect(itemTexts(numbered.querySelector('ol'))).toEqual(['step']);
    expect(numbered.querySelector('p')).toHaveTextContent('two spaces');
  });

  it('CONTROL: an indented line that starts an item or a block is never joined as wrapped text', () => {
    for (const line of ['  - nested', '  1. nested', '  ```', '  > quoted', '  ## heading']) {
      const root = renderMd(['- item', line].join('\n'));
      expect(itemTexts(root.querySelector('ul')), line).toEqual(['item']);
    }
  });
});
