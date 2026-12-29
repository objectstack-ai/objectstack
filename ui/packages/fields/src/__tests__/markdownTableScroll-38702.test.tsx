/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#38702 — in the document face (the record page, a readonly form
 * field) a GFM table is drawn in its own horizontal scroll box, bounded by the
 * text column, and its cells keep a minimum width.
 *
 * Before, the table sat straight in the prose box: a many-column table was
 * squeezed until its CJK cells broke one character per line, and a wider one
 * overflowed the prose box and scrolled the whole record page sideways.
 *
 * The test environment does no layout, so these pins read the element and
 * class contract the scrolling rests on; the browser readings are in the pull
 * request.
 */

import { describe, it, expect, afterEach } from 'vitest';
import React from 'react';
import { render, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
// Module scope, with the SAME specifier `MarkdownCellRenderer`'s `React.lazy`
// factory uses, so the lazy chunk is resolved before any assertion runs.
import '../widgets/MarkdownContent.js';
import { getCellRenderer, resolveCellRendererType } from '../index';

afterEach(() => cleanup());

async function renderMarkdown(value: string, props: { inGridColumn?: boolean } = {}) {
  const Renderer = getCellRenderer(resolveCellRendererType({ type: 'markdown' }) || 'markdown');
  const utils = render(<Renderer value={value} field={{ type: 'markdown' } as any} {...props} />);
  const face = await waitFor(() => {
    const el = utils.container.querySelector<HTMLElement>('[data-markdown-face]');
    if (!el) throw new Error('markdown body not rendered yet');
    return el;
  });
  return { ...utils, face };
}

const WIDE_TABLE = [
  '| No. | Indicator | Weight | Content | Basis | Score | Method | Assessed by | Result | Notes | 备注（扣、奖分情况说明） |',
  '|---|---|---|---|---|---|---|---|---|---|---|',
  '| 1 | 营业收入 | 10% | 考核内容 | 考核界定依据 | 10 | 考核办法 | 评定部门 | | | |',
].join('\n');

describe('objectstack#38702 — a document-face markdown table scrolls inside its own box', () => {
  it('wraps the table in a width-bounded horizontal scroll box', async () => {
    const { face } = await renderMarkdown(`Intro paragraph.\n\n${WIDE_TABLE}\n\nAfter.`);
    expect(face).toHaveAttribute('data-markdown-face', 'document');
    const table = face.querySelector('table');
    expect(table).not.toBeNull();
    const box = table!.parentElement!;
    expect(box).toHaveAttribute('data-markdown-table-scroll');
    expect(box).toHaveClass('overflow-x-auto', 'max-w-full');
    // The box sits in the prose box itself, not inside a paragraph.
    expect(box.parentElement).toBe(face);
    // The table keeps its GFM content: 11 header cells, one body row.
    expect(table!.querySelectorAll('thead th')).toHaveLength(11);
    expect(table!.querySelectorAll('tbody tr')).toHaveLength(1);
  });

  it('gives every header and body cell a minimum width, so a short CJK phrase is not broken per character', async () => {
    const { face } = await renderMarkdown(WIDE_TABLE);
    const box = face.querySelector('[data-markdown-table-scroll]');
    expect(box).toHaveClass('[&_th]:min-w-[6em]', '[&_td]:min-w-[6em]');
  });

  it('draws one box per table', async () => {
    const { face } = await renderMarkdown(`${WIDE_TABLE}\n\ntext\n\n${WIDE_TABLE}`);
    const tables = face.querySelectorAll('table');
    expect(tables).toHaveLength(2);
    for (const table of tables) expect(table.parentElement).toHaveAttribute('data-markdown-table-scroll');
  });

  it('CONTROL — ordinary paragraphs keep the face class and are not boxed', async () => {
    const { face } = await renderMarkdown('Just a paragraph.');
    expect(face).toHaveClass('break-words');
    expect(face.querySelector('[data-markdown-table-scroll]')).toBeNull();
  });

  it('CONTROL — the cell face (a grid column) draws no scroll box', async () => {
    const { face } = await renderMarkdown(WIDE_TABLE, { inGridColumn: true });
    expect(face).toHaveAttribute('data-markdown-face', 'cell');
    const table = face.querySelector('table');
    expect(table).not.toBeNull();
    expect(table!.parentElement).toBe(face);
    expect(face.querySelector('[data-markdown-table-scroll]')).toBeNull();
  });
});
