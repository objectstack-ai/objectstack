/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The lookup quick-picker popover's room — objectstack#34362, objectstack#34601.
 *
 * This file used to pin objectui#13123's badge preview (a `select` column drawn
 * as a badge, never cut, columns wrapping onto two rows). objectstack#40008
 * (ruling A) replaced that preview: a candidate is one line, its name then
 * one or two values as plain text, pinned in
 * `LookupField.pickerRow-40008.test.tsx`. What stays here is the popover's
 * bound: its height, its edge marks and its width.
 *
 * jsdom has no layout, so the bound is pinned on the classes and on stubbed
 * scroll boxes. The pixels themselves were read in Chromium.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, act, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { LookupField } from './LookupField';
// Installs the cell-renderer resolver the preview draws its values with.
import '../index';

/** A field of the referenced object's schema, as `getObjectSchema` serves it. */
type SchemaField = { type: string; label: string; [key: string]: unknown };

const FIELDS: Record<string, SchemaField> = {
  name: { type: 'text', label: 'Account Name' },
  status: {
    type: 'select',
    label: 'Lifecycle',
    options: [
      { value: 'active', label: 'Active', color: '#10B981' },
      { value: 'prospect', label: 'Prospect', color: '#94A3B8' },
    ],
  },
  industry: {
    type: 'select',
    label: 'Industry',
    options: [{ value: 'technology', label: 'Technology' }],
  },
  // Not `select`, but drawn by the same badge renderer: the renderer map
  // decides which columns are badges, not a list of type names.
  tier: {
    type: 'radio',
    label: 'Tier',
    options: [{ value: 'gold', label: 'Gold' }],
  },
  annual_revenue: {
    type: 'currency',
    label: 'Annual Revenue',
    currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' },
  },
  billing_email: { type: 'text', label: 'Billing Email' },
};

const ROW = {
  id: 'acc_1',
  name: 'Northwind Traders',
  status: 'active',
  industry: 'technology',
  tier: 'gold',
  annual_revenue: 96000000,
  billing_email: 'accounts.payable@northwind.example.com',
};


function makeDataSource() {
  return {
    find: vi.fn(async () => ({ data: [ROW], total: 1 })),
    findOne: vi.fn(async () => ROW),
    getObjectSchema: vi.fn(async (objectName: string) => ({ name: objectName, fields: FIELDS })),
  };
}

async function openPicker(columns: string[], extra: { compact?: boolean } = {}): Promise<void> {
  const dataSource = makeDataSource();
  // Labelled, as the showcase's columns (derived from its `highlightFields`) are.
  const lookupColumns = columns.map((field) => ({ field, label: FIELDS[field].label }));
  render(
    <LookupField
      value={undefined}
      onChange={() => {}}
      // Read-only: the picker only reads, so the write members stay absent.
      dataSource={dataSource as never}
      field={{ reference: 'showcase_account', displayField: 'name', lookupColumns } as never}
      {...extra}
    />,
  );
  await act(async () => {
    fireEvent.click(screen.getByTestId('lookup-trigger'));
  });
  await waitFor(() => expect(screen.getByText('Northwind Traders')).toBeInTheDocument());
  // The row's values need the referenced object's schema (their option labels).
  await waitFor(() => expect(document.querySelector('[data-lookup-preview="status"]')?.textContent).toBe('Active'));
}

/** The value of one previewed column. */
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('LookupField picker popover: bound to the room it is given (objectstack#34362)', () => {
  /** The listbox's scroll box, stubbed: `content` px of options in a `box` px list. */
  function stubListScroll(box: number, content: number): void {
    const isList = (el: HTMLElement) => el.getAttribute('role') === 'listbox';
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return isList(this) ? box : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return isList(this) ? content : 0;
    });
  }

  it('is portaled out of the field, so no dialog body can clip it and Radix flips it against the viewport', async () => {
    await openPicker(['name', 'status']);
    const popover = screen.getByTestId('lookup-popover');
    expect(screen.getByTestId('lookup-trigger').parentElement?.contains(popover)).toBe(false);
    expect(popover.parentElement?.hasAttribute('data-radix-popper-content-wrapper')).toBe(true);
  });

  it('caps the popover at the available height Radix reports, and the list takes what the search row leaves', async () => {
    await openPicker(['name', 'status']);
    const popover = screen.getByTestId('lookup-popover');
    for (const cls of ['flex', 'flex-col', 'max-h-(--radix-popover-content-available-height)']) {
      expect(popover.classList.contains(cls), `popover lacks ${cls}`).toBe(true);
    }
    const search = screen.getByRole('combobox').closest('.p-2') as HTMLElement;
    expect(search.classList.contains('shrink-0'), 'the search row gives up its height').toBe(true);
    const list = screen.getByRole('listbox');
    // `min-h-0` lets the list shrink below its 16rem cap; the cap still holds where there is room.
    for (const cls of ['min-h-0', 'max-h-64', 'overflow-y-auto']) {
      expect(list.classList.contains(cls), `list lacks ${cls}`).toBe(true);
    }
    expect((list.parentElement as HTMLElement).classList.contains('min-h-0'), 'the list wrapper does not shrink').toBe(true);
  });

  it('marks the list edge with more options past it, so a row cut there reads as scroll for more', async () => {
    stubListScroll(256, 600);
    await openPicker(['name', 'status']);
    const list = screen.getByRole('listbox');
    await waitFor(() => expect(screen.queryByTestId('lookup-list-more-below')).not.toBeNull());
    expect(screen.queryByTestId('lookup-list-more-above')).toBeNull();

    act(() => {
      list.scrollTop = 344;
      fireEvent.scroll(list);
    });
    expect(screen.queryByTestId('lookup-list-more-below')).toBeNull();
    expect(screen.queryByTestId('lookup-list-more-above')).not.toBeNull();

    act(() => {
      list.scrollTop = 100;
      fireEvent.scroll(list);
    });
    expect(screen.queryByTestId('lookup-list-more-below')).not.toBeNull();
    expect(screen.queryByTestId('lookup-list-more-above')).not.toBeNull();
  });

  it('draws no edge marks when every option fits', async () => {
    stubListScroll(256, 120);
    await openPicker(['name', 'status']);
    expect(screen.queryByTestId('lookup-list-more-below')).toBeNull();
    expect(screen.queryByTestId('lookup-list-more-above')).toBeNull();
  });

  it('leaves room for the edge mark when the keyboard scrolls an option into view', async () => {
    await openPicker(['name', 'status']);
    expect(screen.getByRole('listbox').classList.contains('scroll-py-6')).toBe(true);
  });
});

describe('LookupField picker popover: wide enough to read an option, never wider than the screen (objectstack#34601)', () => {
  /**
   * The width contract, as classes: jsdom has no layout. The trigger width
   * stays the width, an 18rem floor keeps option names readable when the
   * trigger is a narrow line-item grid cell, and the room Radix reports caps
   * both the panel and the floor, so a narrow screen never puts the panel past
   * its edge. The pixels were read in Chromium; the pull request records them.
   */
  const WIDTH = [
    'w-[var(--radix-popover-trigger-width)]',
    'min-w-[min(18rem,var(--radix-popover-content-available-width,100vw))]',
    'max-w-(--radix-popover-content-available-width)',
  ];

  it('floors a compact (grid-cell) trigger\'s popover at 18rem and caps it at the available width', async () => {
    await openPicker(['name', 'status'], { compact: true });
    const popover = screen.getByTestId('lookup-popover');
    for (const cls of WIDTH) {
      expect(popover.classList.contains(cls), `popover lacks ${cls}`).toBe(true);
    }
  });

  it('gives a full-size trigger the same floor and cap', async () => {
    await openPicker(['name', 'status']);
    const popover = screen.getByTestId('lookup-popover');
    for (const cls of WIDTH) {
      expect(popover.classList.contains(cls), `popover lacks ${cls}`).toBe(true);
    }
  });
});
