// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39927 — the list's first-load rows are the route skeleton's
 * table, row for row.
 *
 * The route slot draws `SkeletonGrid` (the page bar, the view bar, the
 * condition row, then a header row and body rows of the grid's 36 px); when
 * the list mounts it draws its real bars at those heights and, in its content
 * area, `ListGridSkeletonRows`. jsdom lays nothing out, so this holds the
 * geometry by its source: the two tables' markup must be identical, element
 * for element and class for class, so in a browser each grey row of the list
 * has the height and the place of the skeleton's row it replaces. The heights
 * the classes compute to, and the offsets, are read in a real browser on the
 * pull request (frame ledger).
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { PAGE_BAR_HEIGHT } from '@object-ui/components';
import { SchemaRendererProvider } from '@object-ui/react';
import { ListView } from '@object-ui/plugin-list';
import type { DataSource, ListViewSchema } from '@object-ui/types';
import { SkeletonGrid } from './SkeletonGrid.js';

afterEach(cleanup);

/** A data source whose first read stays out until `release` is called. */
function heldSource() {
  let release: (rows: any[]) => void = () => {};
  const held = new Promise<any[]>((resolve) => { release = resolve; });
  const ds = {
    find: vi.fn(async () => {
      const rows = await held;
      return { data: rows, total: rows.length, hasMore: false };
    }),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: async (name: string) => ({ name, fields: { name: { type: 'text' }, email: { type: 'text' } } }),
  };
  return { ds: ds as unknown as DataSource, release };
}

const schema: ListViewSchema = { type: 'list-view', objectName: 'contacts', viewType: 'grid', fields: ['name', 'email'] };

function tableOf(root: ParentNode): Element {
  const table = root.querySelector('[data-slot="grid-skeleton-table"]');
  if (!table) throw new Error('no grid skeleton table drawn');
  return table;
}

describe('SkeletonGrid and the list first load (objectstack#39927)', () => {
  it("draws the list's first-load table exactly as the route skeleton's table", async () => {
    const skeleton = render(<SkeletonGrid />);
    const skeletonTable = tableOf(skeleton.container).outerHTML;
    skeleton.unmount();

    const { ds } = heldSource();
    const list = render(
      <SchemaRendererProvider dataSource={ds}>
        <ListView schema={schema} dataSource={ds} />
      </SchemaRendererProvider>,
    );
    const loading = await list.findByTestId('list-loading');
    expect(loading.getAttribute('data-first-load')).toBe('grid');
    expect(tableOf(loading).outerHTML).toBe(skeletonTable);
  });

  it('heads the table with one header row of the grid height, then rows of the grid height', () => {
    const { container } = render(<SkeletonGrid />);
    const rows = Array.from(tableOf(container).children);
    expect(rows.length).toBe(9);
    for (const row of rows) {
      const cls = row.className.split(/\s+/);
      expect(cls).toContain('h-9');
      expect(cls).toContain('border-b');
    }
  });

  it('draws the page bar, the view bar and the condition row above the table at the list page heights', () => {
    const { container } = render(<SkeletonGrid />);
    const shape = container.querySelector('[data-skeleton-shape="grid"]')!;
    const above = Array.from(shape.children).slice(0, 3).map((el) => el.className.split(/\s+/).find((c) => /^h-\d+$/.test(c)));
    expect(above).toEqual(['h-11', 'h-10', 'h-10']);
    // From 768 px up the page bar is the console's one bar height (objectstack#43758).
    expect(shape.children[0]).toHaveClass(PAGE_BAR_HEIGHT);
    expect(shape.children[3]).toBe(tableOf(container));
  });
});
