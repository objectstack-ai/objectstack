/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The row-actions column is auto-pinned to the right so it stays reachable when
 * a wide table scrolls horizontally (otherwise it sits past the scroll extent
 * and is hidden). Critically, this auto-pin must NOT cancel the default
 * left-freeze of the first column — only USER-declared pins drive freezing.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider } from '@object-ui/react';

registerAllFields();

// A row's menu opened with Edit / Delete wired asks the record's verdicts and
// locks; this file answers them from a double for its whole life, so no read
// a test leaves behind reaches the network.
vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 501 })));

const ROWS = [
  { id: '1', name: 'Alice', amount: 100 },
  { id: '2', name: 'Bob', amount: 200 },
];

function renderGrid(opts?: Record<string, any>) {
  const schema: any = {
    type: 'object-grid',
    objectName: 'test_object',
    columns: [
      { field: 'name', label: 'Name' },
      { field: 'amount', label: 'Amount', type: 'number' },
    ],
    data: { provider: 'value', items: ROWS },
    rowActionDefs: [{ name: 'open', label: 'Open', variant: 'primary' }],
    ...opts,
  };
  return render(
    <ActionProvider>
      <ObjectGrid schema={schema} />
    </ActionProvider>,
  );
}

describe('row-actions column sticky-right', () => {
  it('sticks the actions column to the right edge', async () => {
    renderGrid();
    await waitFor(() => expect(screen.getAllByTestId('row-action-inline-open').length).toBeGreaterThan(0));
    const actionsCell = screen.getAllByTestId('row-action-inline-open')[0].closest('td');
    expect(actionsCell).not.toBeNull();
    expect(actionsCell!.className).toContain('sticky');
    expect(actionsCell!.className).toContain('right-0');
  });

  it('preserves the default left-freeze of the first column despite the auto-pin', async () => {
    const { container } = renderGrid();
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    // First body column (Name) must still be frozen-left (sticky, not right-0).
    const firstCell = screen.getByText('Alice').closest('td');
    expect(firstCell).not.toBeNull();
    expect(firstCell!.className).toContain('sticky');
    expect(firstCell!.className).not.toContain('right-0');
    // Sanity: the frozen column pins to the left edge, not the right.
    expect(container.querySelector('td.right-0')).not.toBeNull(); // the actions column
  });

  it('pins the actions COLUMN HEADER to the right, not just the body cells', async () => {
    // Regression: the header's own `relative` position class (added for the
    // resize handle) was clobbering the injected `sticky right-0` via
    // tailwind-merge, so the title scrolled away while its cells stayed pinned.
    renderGrid();
    await waitFor(() => expect(screen.getAllByTestId('row-action-inline-open').length).toBeGreaterThan(0));
    const headers = Array.from(document.querySelectorAll('th'));
    const actionsHeader = headers[headers.length - 1];
    expect(actionsHeader).toBeTruthy();
    expect(actionsHeader.className).toContain('sticky');
    expect(actionsHeader.className).toContain('right-0');
    expect(actionsHeader.className).not.toContain('relative');
  });

  it('still surfaces the actions inline button (no regression from pinning)', async () => {
    renderGrid();
    await waitFor(() => expect(screen.getAllByTestId('row-action-inline-open').length).toBe(ROWS.length));
  });
});

/**
 * objectstack#40009 (superseding objectstack#35446's frozen-zone placement,
 * same goal) — while the table overflows its box, the row-actions column
 * leaves the right edge, where it sat over the data column reaching that edge
 * at rest, and becomes the row-edge overlay: a right-pinned column of no
 * width, no visible header text (its label kept for assistive technology),
 * whose cells hold the row's actions in a cluster shown on hover, on focus,
 * while its menu is open and under `(hover: none)`. A table that fits keeps
 * the column pinned right (the cases above). jsdom does no layout, so the
 * box's widths are stubbed; the geometry itself is pinned in Chromium by
 * `e2e/list-narrow-pinned-columns-35446.spec.ts`.
 */
describe('row-actions overlay while the table overflows (objectstack#40009)', () => {
  function stubBoxWidths(scrollWidth: number, clientWidth: number): () => void {
    const proto = HTMLElement.prototype;
    const isBox = (el: HTMLElement) => el.hasAttribute('data-table-scroll-box');
    Object.defineProperty(proto, 'scrollWidth', { configurable: true, get(this: HTMLElement) { return isBox(this) ? scrollWidth : 0; } });
    Object.defineProperty(proto, 'clientWidth', { configurable: true, get(this: HTMLElement) { return isBox(this) ? clientWidth : 0; } });
    return () => {
      delete (proto as unknown as Record<string, unknown>).scrollWidth;
      delete (proto as unknown as Record<string, unknown>).clientWidth;
    };
  }

  const headerKeys = () =>
    Array.from(document.querySelectorAll('thead th'))
      .map((th) => th.getAttribute('data-column-key'))
      .filter(Boolean);

  it('draws no column after the name column: the actions are a zero-width right-pinned overlay column', async () => {
    const restore = stubBoxWidths(1000, 600);
    try {
      renderGrid({ rowActionDefs: [{ name: 'archive', label: 'Archive' }] });
      await waitFor(() => expect(document.querySelector('[data-row-actions-column="overlay"]')).not.toBeNull());
      // Nothing moved into the frozen zone: the column is last, pinned right.
      expect(headerKeys()).toEqual(['name', 'amount', '_actions']);
      const actionsHeader = document.querySelector('th[data-column-key="_actions"]') as HTMLElement;
      expect(actionsHeader.className).toContain('sticky');
      expect(actionsHeader.className).toContain('right-0');
      // No width, no padding, no edge rule; the label is hidden from view and
      // kept as the header's accessible name.
      expect(actionsHeader.className).toContain('w-0!');
      expect(actionsHeader.className).toContain('p-0');
      expect(actionsHeader.className).not.toContain('border-l');
      expect(actionsHeader.className).toContain('[&>*]:sr-only');
      expect(screen.getByRole('columnheader', { name: 'Actions' })).toBe(actionsHeader);
      const cell = screen.getAllByTestId('row-action-trigger')[0].closest('td')!;
      expect(cell.className).toContain('sticky!');
      expect(cell.className).toContain('right-0');
      expect(cell.className).toContain('w-0!');
      expect(cell.className).toContain('overflow-visible');
      expect(cell.className).not.toContain('border-l');
      // The name column alone is frozen, as declared.
      expect(screen.getByText('Alice').closest('td')!.className).toContain('sticky');
      expect(screen.getByText('Alice').closest('td')!.className).not.toContain('right-0');
    } finally {
      restore();
    }
  });

  it('the cluster is transparent at rest and shows on hover, focus-within, an open menu and (hover: none), never display:none', async () => {
    const restore = stubBoxWidths(1000, 600);
    try {
      renderGrid({ rowActionDefs: [{ name: 'archive', label: 'Archive' }] });
      await waitFor(() => expect(screen.getAllByTestId('row-actions-overlay').length).toBe(ROWS.length));
      const cluster = screen.getAllByTestId('row-actions-overlay')[0];
      const classes = cluster.className.split(/\s+/);
      expect(classes).toEqual(expect.arrayContaining([
        'absolute', 'right-1', 'opacity-0',
        'group-hover/row:opacity-100',
        'group-focus-within/row:opacity-100',
        'has-[[data-state=open]]:opacity-100',
        '[@media(hover:none)]:opacity-100',
      ]));
      expect(classes).not.toContain('hidden');
      // The row is the `group/row` those variants read.
      expect(cluster.closest('tr')!.className).toContain('group/row');
      // The trigger stays in the tab order.
      const trigger = within(cluster).getByTestId('row-action-trigger');
      expect(trigger).not.toHaveAttribute('tabindex', '-1');
    } finally {
      restore();
    }
  });

  it('Enter on the trigger opens the same menu with the same items, and the open trigger is what keeps the cluster shown', async () => {
    const restore = stubBoxWidths(1000, 600);
    try {
      renderGrid({ rowActionDefs: [{ name: 'archive', label: 'Archive' }, { name: 'open', label: 'Open', variant: 'primary' }] });
      await waitFor(() => expect(screen.getAllByTestId('row-actions-overlay').length).toBe(ROWS.length));
      const trigger = within(screen.getAllByTestId('row-actions-overlay')[0]).getByTestId('row-action-trigger');
      trigger.focus();
      fireEvent.keyDown(trigger, { key: 'Enter' });
      const items = await screen.findAllByRole('menuitem');
      // The primary has no icon, so it is in the menu, at the top.
      expect(items.map((i) => i.textContent)).toEqual(['Open', 'Archive']);
      expect(trigger).toHaveAttribute('data-state', 'open');
    } finally {
      restore();
    }
  });

  it('folds an inline primary action into the row menu first, then draws the overlay', async () => {
    const restore = stubBoxWidths(1000, 600);
    try {
      renderGrid();
      await waitFor(() => expect(document.querySelector('[data-row-actions-column="overlay"]')).not.toBeNull());
      expect(document.querySelector('[data-row-actions-inline="folded"]')).not.toBeNull();
      expect(screen.queryAllByTestId('row-action-inline-open')).toHaveLength(0);
      expect(headerKeys()).toEqual(['name', 'amount', '_actions']);
    } finally {
      restore();
    }
  });

  it('a host that asks for the overlay gets it on a table that fits, with an icon primary drawn as an icon with its label', async () => {
    const schema: any = {
      type: 'object-grid',
      objectName: 'test_object',
      columns: [{ field: 'name', label: 'Name' }, { field: 'amount', label: 'Amount', type: 'number' }],
      data: { provider: 'value', items: ROWS },
      rowActionDefs: [
        { name: 'open', label: 'Open', variant: 'primary', icon: 'external-link' },
        { name: 'archive', label: 'Archive' },
      ],
    };
    render(
      <ActionProvider>
        <ObjectGrid schema={schema} rowActionsPlacement="overlay" />
      </ActionProvider>,
    );
    await waitFor(() => expect(screen.getAllByTestId('row-actions-overlay').length).toBe(ROWS.length));
    expect(document.querySelector('[data-row-actions-column="overlay"]')).not.toBeNull();
    expect(screen.queryAllByTestId('row-action-inline-open')).toHaveLength(0);
    const icon = screen.getAllByTestId('row-action-overlay-open')[0];
    expect(icon).toHaveAccessibleName('Open');
    expect(icon.textContent).toBe('');
    // The icon primary is not in the menu as well.
    fireEvent.keyDown(within(screen.getAllByTestId('row-actions-overlay')[0]).getByTestId('row-action-trigger'), { key: 'Enter' });
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Archive']);
  });

  it('no action is lost: a row reaches the same actions in the overlay as in the column', async () => {
    const defs = [
      { name: 'open', label: 'Open', variant: 'primary', icon: 'external-link' },
      { name: 'approve', label: 'Approve', variant: 'primary' },
      { name: 'archive', label: 'Archive' },
    ];
    const reachable = async (placement: 'column' | 'overlay') => {
      const schema: any = {
        type: 'object-grid',
        objectName: 'test_object',
        columns: [{ field: 'name', label: 'Name' }, { field: 'amount', label: 'Amount', type: 'number' }],
        data: { provider: 'value', items: ROWS },
        rowActionDefs: defs,
      };
      const utils = render(
        <ActionProvider>
          <ObjectGrid schema={schema} rowActionsPlacement={placement} onEdit={() => {}} onDelete={() => {}} />
        </ActionProvider>,
      );
      await waitFor(() => expect(screen.getAllByTestId('row-action-trigger').length).toBe(ROWS.length));
      const row = screen.getAllByTestId('row-action-trigger')[0].closest('tr')!;
      const direct = Array.from(row.querySelectorAll('[data-testid^="row-action-inline-"], [data-testid^="row-action-overlay-"]'))
        .map((el) => el.getAttribute('aria-label') || el.textContent || '');
      fireEvent.keyDown(within(row).getByTestId('row-action-trigger'), { key: 'Enter' });
      const items = (await screen.findAllByRole('menuitem')).map((i) => i.textContent ?? '');
      utils.unmount();
      return [...direct, ...items].sort();
    };
    const column = await reachable('column');
    const overlay = await reachable('overlay');
    expect(column).toEqual(['Approve', 'Archive', 'Delete', 'Edit', 'Open']);
    expect(overlay).toEqual(column);
  });
});
