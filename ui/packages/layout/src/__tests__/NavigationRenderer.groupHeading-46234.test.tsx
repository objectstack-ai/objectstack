/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46234 — the heading of a first-level navigation group.
 *
 * It says which group holds the current page: that heading is darker, open or
 * closed. It draws no count. A group inside a group keeps the look it had. Sizes and colours are classes here;
 * what they come to on screen is read in a browser for the pull request.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { NavigationItem } from '@object-ui/types';
import { SidebarProvider } from '@object-ui/components';
import { NavigationRenderer } from '../NavigationRenderer';

const BASE = '/apps/crm';

const entry = (id: string): NavigationItem =>
  ({ id, type: 'object', objectName: id, label: id }) as NavigationItem;
const group = (id: string, label: string, children: NavigationItem[], extra: Partial<NavigationItem> = {}): NavigationItem =>
  ({ id, type: 'group', label, children, ...extra }) as NavigationItem;

const items = (): NavigationItem[] => [
  group('grp_sales', 'Sales', [entry('orders'), entry('customers')], { expanded: false }),
  group('grp_stock', 'Stock', [entry('on_hand'), group('grp_reports', 'Reports', [entry('ledger')])], { expanded: false }),
];

function renderNav(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SidebarProvider defaultOpen>
        <NavigationRenderer items={items()} basePath={BASE} />
      </SidebarProvider>
    </MemoryRouter>,
  );
}

const heading = (label: string) => screen.getByRole('button', { name: label });

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('NavigationRenderer — the heading of a first-level group (objectstack#46234)', () => {
  it('draws no count while it is closed', () => {
    renderNav(BASE);
    expect(heading('Sales')).toHaveAttribute('aria-expanded', 'false');
    expect(heading('Sales')).toHaveTextContent(/^Sales$/);
  });

  it('is darker when the group holds the current page, and only then', () => {
    renderNav(`${BASE}/on_hand`);
    expect(heading('Stock')).toHaveClass('text-foreground/95');
    expect(heading('Sales')).toHaveClass('text-foreground/[0.68]');
    expect(heading('Sales')).not.toHaveClass('text-foreground/95');
  });

  it('stays darker when the group is closed, by keyboard too, and is announced as the current one', async () => {
    const user = userEvent.setup();
    renderNav(`${BASE}/on_hand`);
    const stock = heading('Stock');
    expect(stock).toHaveAttribute('aria-expanded', 'true');
    // Open, the row says that it is the current one.
    expect(stock).not.toHaveAttribute('aria-current');

    stock.focus();
    await user.keyboard('{Enter}');
    expect(stock).toHaveAttribute('aria-expanded', 'false');
    expect(stock).toHaveClass('text-foreground/95');
    expect(stock).toHaveAttribute('aria-current', 'true');
    expect(heading('Sales')).not.toHaveAttribute('aria-current');
    expect(stock).toHaveTextContent(/^Stock$/);
    expect(heading('Sales')).toHaveClass('text-foreground/[0.68]');
  });

  it('counts a page inside a nested group as held by the first-level group; the nested one keeps its own look', async () => {
    const user = userEvent.setup();
    renderNav(`${BASE}/ledger`);
    expect(heading('Stock')).toHaveClass('text-foreground/95');
    const nested = heading('Reports');
    expect(nested).not.toHaveClass('text-foreground/95');
    await user.click(nested);
    expect(nested).toHaveTextContent('1');
  });
});
