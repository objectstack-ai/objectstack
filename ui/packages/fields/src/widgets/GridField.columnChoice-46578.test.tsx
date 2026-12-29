/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The column chooser of a document's line grid remembers its choice in this
 * browser, for the parent object and the relationship (objectstack#46578).
 */
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { PrintPageProvider } from '@object-ui/react';
import { GridFieldWidget } from './grid-field/GridFieldWidget';

type Row = Record<string, unknown>;
const ITEM = { name: 'item', label: 'Item', type: 'text' };
const BIN = { name: 'bin', label: 'Bin', type: 'text', defaultHidden: true };
const LOT = { name: 'lot', label: 'Lot', type: 'text', defaultHidden: true };
const RECEIPT_LINES = { parentObject: 'receipt', childObject: 'receipt_line', relationshipField: 'receipt' };
const KEY = 'grid-columns-receipt-lines:receipt_line.receipt';

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open({ columns = [ITEM, BIN, LOT], linesOf = RECEIPT_LINES, ...props }: { columns?: Row[]; linesOf?: unknown; [prop: string]: unknown } = {}) {
  return render(
    <GridFieldWidget
      value={[{ id: 'l1', item: 'Bolt' }]}
      onChange={() => {}}
      field={{ name: 'lines', type: 'grid', columns } as never}
      linesOf={(linesOf ?? undefined) as never}
      {...props}
    />,
  );
}
const headers = (root: ParentNode = document) =>
  [...root.querySelectorAll('thead th')].map((th) => th.textContent?.trim()).filter((text) => text && text !== '#');
function choose(label: string, root: HTMLElement = document.body) {
  fireEvent.click(within(root).getByTestId('line-items-columns'));
  fireEvent.click(screen.getByRole('checkbox', { name: label }));
  fireEvent.click(within(root).getByTestId('line-items-columns'));
}

describe('the column chooser of a line grid', () => {
  it.each([
    ['the editable grid', {}],
    ['the list of a line form', { displayMode: 'list' }],
    ['the read-only table', { readonly: true }],
  ])('draws a chosen column the next time it is opened: %s', (_name, props) => {
    open(props);
    expect(headers()).toEqual(['Item']);
    choose('Bin');
    expect(headers()).toEqual(['Item', 'Bin']);
    cleanup();

    open(props);
    expect(headers()).toEqual(['Item', 'Bin']);
    expect(screen.getByTestId('line-items-columns').textContent).toContain('+1');
  });

  it('remembers that a column was hidden again', () => {
    open();
    choose('Bin');
    choose('Lot');
    choose('Bin');
    cleanup();
    open();
    expect(headers()).toEqual(['Item', 'Lot']);
    choose('Lot');
    cleanup();
    open();
    expect(headers()).toEqual(['Item']);
    expect(localStorage.length).toBe(0);
  });

  it.each([
    ['another parent object', { ...RECEIPT_LINES, parentObject: 'transfer' }],
    ['another relationship of the same child', { ...RECEIPT_LINES, relationshipField: 'returned_on' }],
    ['another child object', { ...RECEIPT_LINES, childObject: 'receipt_charge' }],
  ])('does not hand the choice to %s', (_name, linesOf) => {
    open();
    choose('Bin');
    cleanup();
    open({ linesOf });
    expect(headers()).toEqual(['Item']);
  });

  it('follows the same lines in another tab, so the next choice there or here keeps both', () => {
    open();
    choose('Lot');
    const tell = (key: string | null, value: string | null) => {
      if (key && value) localStorage.setItem(key, value);
      act(() => void window.dispatchEvent(new StorageEvent('storage', { key })));
    };
    tell('grid-columns-transfer-lines:transfer_line.transfer', '{"shown":["bin"]}');
    expect(headers()).toEqual(['Item', 'Lot']);
    tell(KEY, '{"shown":["lot","bin"]}');
    expect(headers()).toEqual(['Item', 'Bin', 'Lot']);
    choose('Lot');
    expect(localStorage.getItem(KEY)).toBe('{"shown":["bin"]}');
    localStorage.clear();
    tell(null, null);
    expect(headers()).toEqual(['Item']);
  });

  it.each(['parentObject', 'childObject', 'relationshipField'])('stores nothing for lines whose %s is not known', (part) => {
    open({ linesOf: { ...RECEIPT_LINES, [part]: undefined } });
    choose('Bin');
    expect(headers()).toEqual(['Item', 'Bin']);
    expect(localStorage.length).toBe(0);
  });

  it('forgets when it closes where nothing names its lines', () => {
    open({ linesOf: null });
    choose('Bin');
    expect(headers()).toEqual(['Item', 'Bin']);
    cleanup();
    open({ linesOf: null });
    expect(headers()).toEqual(['Item']);
    expect(localStorage.length).toBe(0);
  });

  it('skips a stored column that is gone, and one that no longer starts hidden', () => {
    const said = [vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')];
    open();
    choose('Bin');
    choose('Lot');
    cleanup();
    open({ columns: [ITEM, { ...BIN, defaultHidden: undefined }] });
    expect(headers()).toEqual(['Item', 'Bin']);
    expect(screen.queryByTestId('line-items-columns')).toBeNull();
    said.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });

  it('keeps a chosen column away while its visibleWhen is FALSE, and brings it back with the choice', () => {
    const columns = [ITEM, { ...BIN, visibleWhen: { dialect: 'cel', source: 'parent.has_bins == true' } }];
    open({ columns, contextRecord: { has_bins: true } });
    choose('Bin');
    cleanup();
    open({ columns, contextRecord: { has_bins: false } });
    expect(headers()).toEqual(['Item']);
    cleanup();
    open({ columns, contextRecord: { has_bins: true } });
    expect(headers()).toEqual(['Item', 'Bin']);
  });

  it.each(['not json', 'null', '"bin"', '{"shown":"bin"}', '{"shown":{"bin":true}}', '{"shown":[1,{"name":"bin"}]}'])(
    'reads the entry %s as no choice, and the next choice replaces it',
    (broken) => {
      localStorage.setItem(KEY, broken);
      open();
      expect(headers()).toEqual(['Item']);
      choose('Lot');
      expect(localStorage.getItem(KEY)).toBe('{"shown":["lot"]}');
    },
  );

  it('keeps the choice until it closes when the browser refuses to store it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
    });
    open();
    choose('Bin');
    expect(headers()).toEqual(['Item', 'Bin']);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('shows it at once in a second grid of the same lines, and not in another grid', () => {
    const page = open({ readonly: true });
    const other = open({ linesOf: { ...RECEIPT_LINES, parentObject: 'transfer' } });
    const form = open();
    choose('Bin', form.container);
    expect(headers(page.container)).toEqual(['Item', 'Bin']);
    expect(headers(other.container)).toEqual(['Item']);
    choose('Bin', page.container);
    expect(headers(form.container)).toEqual(['Item']);
  });

  it('follows the lines it is given: another document\'s choice is read when they change', () => {
    localStorage.setItem(KEY, '{"shown":["bin"]}');
    const grid = (linesOf: typeof RECEIPT_LINES) => (
      <GridFieldWidget value={[]} onChange={() => {}} linesOf={linesOf} field={{ name: 'lines', type: 'grid', columns: [ITEM, BIN] } as never} />
    );
    const { rerender } = render(grid({ ...RECEIPT_LINES, parentObject: 'transfer' }));
    expect(headers()).toEqual(['Item']);
    rerender(grid(RECEIPT_LINES));
    expect(headers()).toEqual(['Item', 'Bin']);
  });

  it('a print page keeps the columns of its author', () => {
    localStorage.setItem(KEY, '{"shown":["bin"]}');
    render(
      <PrintPageProvider value={{} as never}>
        <GridFieldWidget value={[{ id: 'l1', item: 'Bolt' }]} onChange={() => {}} readonly linesOf={RECEIPT_LINES} field={{ name: 'lines', type: 'grid', columns: [ITEM, BIN] } as never} />
      </PrintPageProvider>,
    );
    expect(headers()).toEqual(['Item']);
  });
});
