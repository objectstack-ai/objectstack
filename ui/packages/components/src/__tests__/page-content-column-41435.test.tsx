/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * Column pages (ADR-0167 D1, D2, D3, D7; objectstack#41435).
 *
 * A region page of type `utility`, `home` or `app` draws its title, its
 * description and its regions in one centred column: 720px, or 960px when the
 * page holds a table anywhere in its tree (a hidden tab included). `main`
 * `width: 'full'` is the one way out; a source page keeps its type's cap. The
 * title is the page's one `h1`, drawn first in the column with the one
 * `.page-title` stylesheet rule (24 / 20px); a titled `page:header` takes its
 * place, not a second place.
 *
 * A DOM test has no stylesheet, so widths are read from the classes the body
 * carries (`max-w-180` = 45rem = 720px, `max-w-240` = 60rem = 960px, on
 * Tailwind's 0.25rem spacing step) and from `data-page-column`; the browser
 * screenshots on the pull request show them laid out.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SchemaRenderer } from '@object-ui/react';
import { ComponentRegistry } from '@object-ui/core';
// Module scope, not a hook: registers PageRenderer, `page:header`,
// `page:tabs`, `table` and `element:text` (AGENTS.md §测试纪律).
import '../renderers';
// `PageRenderer` reaches `kind: 'react'` pages through a dynamic import of the
// React runtime; pay that load during collection, not inside a clocked case
// (`check:test-source-alias`).
import '@object-ui/react-runtime';
import {
  PAGE_COLUMN_TYPES,
  PAGE_TABLE_BLOCK_TYPES,
  pageColumnWidth,
  pageHoldsTable,
} from '../renderers/layout/page-block-span';

afterEach(cleanup);

const text = (content: string) => ({ type: 'element:text', properties: { content } });
const table = { type: 'table', columns: [{ header: 'Name', accessorKey: 'name' }], data: [{ name: 'Ada' }] };

function page(extra: Record<string, unknown>) {
  return {
    type: 'app',
    pageType: 'app',
    label: 'Team settings',
    description: 'Who is on the team and what they can do.',
    regions: [{ name: 'main', components: [text('Body copy')] }],
    ...extra,
  };
}

function mount(schema: Record<string, unknown>) {
  const { container } = render(<SchemaRenderer schema={schema as never} />);
  const root = container.querySelector('[data-page-type]') as HTMLElement;
  const body = root.firstElementChild?.tagName === 'STYLE' ? root.children[1] : root.firstElementChild;
  return { root, body: body as HTMLElement };
}

describe('ADR-0167 D2 — the content column', () => {
  it.each(['utility', 'home', 'app'])('a `%s` region page is drawn in the 720px column', (type) => {
    const { root, body } = mount(page({ type, pageType: type }));
    expect(root).toHaveAttribute('data-page-column', '720');
    expect(body.className).toContain('max-w-180');
    expect(body.className).toContain('mx-auto');
  });

  it('a page that holds a table gets the 960px column', () => {
    const { root, body } = mount(page({ regions: [{ name: 'main', components: [table] }] }));
    expect(root).toHaveAttribute('data-page-column', '960');
    expect(body.className).toContain('max-w-240');
  });

  it('a table inside a tab that is not showing counts, so the width does not change between tabs', () => {
    const tabs = {
      type: 'page:tabs',
      properties: {
        items: [
          { label: 'Overview', children: [text('Overview copy')] },
          { label: 'Members', children: [table] },
        ],
      },
    };
    const { root } = mount(page({ regions: [{ name: 'main', components: [tabs] }] }));
    expect(root).toHaveAttribute('data-page-column', '960');
  });

  it('`main` `width: \'full\'` keeps the full width, and the title still opens the body', () => {
    const { root, body } = mount(page({ regions: [{ name: 'main', width: 'full', components: [table] }] }));
    expect(root).not.toHaveAttribute('data-page-column');
    expect(body.className).toContain('max-w-none');
    expect(body.firstElementChild?.querySelector('h1')?.textContent).toBe('Team settings');
  });

  it('a record page is not a column page and keeps its cap', () => {
    const { root, body } = mount(page({ type: 'record', pageType: 'record' }));
    expect(root).not.toHaveAttribute('data-page-column');
    expect(body.className).toContain('max-w-7xl');
  });

  it('a column page uses 16px side padding below 768px and 24px from 768px up', () => {
    const { root } = mount(page({}));
    expect(root.className.split(/\s+/)).toEqual(expect.arrayContaining(['p-4', 'md:p-6']));
  });

  it('`pageColumnWidth` answers null for a source page, which keeps its type\'s cap', () => {
    expect(pageColumnWidth({ type: 'home', kind: 'react', regions: [] })).toBeNull();
    expect(pageColumnWidth({ type: 'home', kind: 'html', regions: [] })).toBeNull();
    expect(pageColumnWidth({ type: 'home', regions: [] })).toBe(720);
    expect(pageColumnWidth({ type: 'list' })).toBeNull();
    expect(pageColumnWidth({ type: 'record' })).toBeNull();
    // Pivot, data-table, tree, report and timesheet blocks draw rows in columns too.
    for (const type of ['object-pivot', 'object-data-table', 'object-tree', 'report', 'object-timesheet']) {
      expect(pageColumnWidth({ type: 'app', regions: [{ name: 'main', components: [{ type }] }] })).toBe(960);
    }
  });

  it('`pageHoldsTable` reads the tree, not the page type', () => {
    expect(pageHoldsTable({ regions: [{ components: [{ type: 'flex', children: [{ type: 'object-grid' }] }] }] })).toBe(true);
    expect(pageHoldsTable({ children: [{ type: 'record:related_list' }] })).toBe(true);
    expect(pageHoldsTable({ regions: [{ components: [{ type: 'grid' }, { type: 'list' }] }] })).toBe(false);
    expect([...PAGE_COLUMN_TYPES].sort()).toEqual(['app', 'home', 'utility']);
  });

  it('every type in the table is a key the registry resolves once the blocks are registered', async () => {
    // The page renderer's own package registers `table` and `data-table`;
    // the rest come from the plugins and the console, which this package does
    // not import, so only the types it owns are checked here (the designer's
    // test in app-shell checks the span table the same way).
    for (const type of ['table', 'ui:table', 'data-table', 'ui:data-table']) {
      expect(PAGE_TABLE_BLOCK_TYPES.has(type)).toBe(true);
      expect(ComponentRegistry.get(type), type).toBeTruthy();
    }
  });
});

describe('ADR-0167 D3 — one `h1`, drawn first in the column', () => {
  it('the title is the page\'s one `h1`, with `.page-title`, and the description sits under it', () => {
    const { body } = mount(page({}));
    const h1s = screen.getAllByRole('heading', { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0].textContent).toBe('Team settings');
    expect(h1s[0].className).toContain('page-title');
    // First thing in the column.
    expect(body.firstElementChild?.contains(h1s[0])).toBe(true);
    const description = screen.getByText('Who is on the team and what they can do.');
    expect(description.className).toContain('text-sm');
    expect(description.className).toContain('text-muted-foreground');
    expect(h1s[0].compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a titled `page:header` takes the title\'s place as the `h1`, at the same size, never two', () => {
    mount(
      page({
        regions: [
          { name: 'header', components: [{ type: 'page:header', properties: { title: 'Members' } }] },
          { name: 'main', components: [text('Body copy')] },
        ],
      }),
    );
    const h1s = screen.getAllByRole('heading', { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0].textContent).toBe('Members');
    expect(h1s[0].className).toContain('page-title');
    expect(screen.queryByRole('heading', { level: 2, name: 'Members' })).toBeNull();
  });

  it('a page with a label and no titled header never has none', () => {
    mount(page({ description: undefined }));
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });
});
