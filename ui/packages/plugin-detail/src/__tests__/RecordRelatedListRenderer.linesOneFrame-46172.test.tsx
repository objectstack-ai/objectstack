/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46172 — the lines of a document on its record page: one frame,
 * in the look they are edited in.
 *
 * A list is the document's lines when its relationship is a `master_detail` of
 * the record it hangs from, wherever the page puts it. Here that is an authored
 * page, whose list sits in a `page:section` with no host naming it a body
 * table. CONTROL: a `lookup` child of the same page keeps its card, and that
 * card is its one frame.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MetadataCtx, RecordContextProvider, SchemaRenderer } from '@object-ui/react';
import '@object-ui/components';
import '../index';
import { LINES_TABLE } from '../relatedListFace';
import { RecordBodyTablesContext } from '../relatedListCompact';
import { RecordPageColumns } from '../RecordPageColumns';

beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});
afterEach(() => cleanup());

const ORDER = {
  name: 'sales_order',
  fields: {
    name: { type: 'text', label: 'Name' },
    total: { type: 'summary', label: 'Total', summaryOperations: { object: 'order_line', field: 'amount', function: 'sum' } },
  },
};
const CHILDREN: Record<string, { name: string; pluralLabel: string; fields: Record<string, any> }> = {
  order_line: {
    name: 'order_line',
    pluralLabel: 'Order lines',
    fields: {
      product: { type: 'text', label: 'Product' },
      due: { type: 'date', label: 'Due' },
      quantity: { type: 'number', label: 'Qty' },
      amount: { type: 'currency', label: 'Amount' },
      order: { type: 'master_detail', label: 'Order', reference: 'sales_order' },
      batch: { type: 'master_detail', label: 'Batch', reference: 'shipment_batch' },
    },
  },
  payment: {
    name: 'payment',
    pluralLabel: 'Payments',
    fields: {
      product: { type: 'text', label: 'Payment' },
      quantity: { type: 'number', label: 'Qty' },
      order: { type: 'lookup', label: 'Order', reference: 'sales_order' },
    },
  },
};
const ROWS = [
  { id: 'r1', product: 'Anvil', due: '2027-01-05', quantity: 2, amount: 20 },
  { id: 'r2', product: 'Bolt', due: '2027-01-06', quantity: 3, amount: 45 },
];

interface Opts {
  objectName?: string;
  relationshipField?: string;
  find?: () => Promise<unknown>;
  getObjectSchema?: (name: string) => Promise<unknown>;
  bodyTables?: string[];
  objects?: unknown[];
  props?: Record<string, unknown>;
}

function mount({ objectName = 'order_line', relationshipField = 'order', find, getObjectSchema, bodyTables, objects, props }: Opts = {}) {
  const columns = Object.keys(CHILDREN[objectName].fields).filter((f) => !['order', 'batch'].includes(f));
  const dataSource = {
    find: vi.fn(find ?? (async () => ROWS)),
    aggregate: vi.fn(async () => [{ amount: 65 }]),
    getObjectSchema: vi.fn(getObjectSchema ?? (async (name: string) => CHILDREN[name])),
  };
  const page = {
    type: 'page:section',
    properties: {
      children: [{ type: 'record:related_list', properties: { objectName, relationshipField, columns, ...props } }],
    },
  };
  let tree = <SchemaRenderer schema={page as never} />;
  if (bodyTables) tree = <RecordBodyTablesContext.Provider value={new Set(bodyTables)}>{tree}</RecordBodyTablesContext.Provider>;
  if (objects) {
    const metadata = {
      apps: [], objects, dashboards: [], reports: [], pages: [], loading: false, error: null,
      refresh: async () => {}, invalidate: () => {}, ensureType: async () => [], getItem: async () => null, getItemsByType: () => [],
    };
    tree = <MetadataCtx.Provider value={metadata as never}>{tree}</MetadataCtx.Provider>;
  }
  const { container } = render(
    <RecordContextProvider objectName="sales_order" recordId="o1" objectSchema={ORDER} data={{ id: 'o1' }} dataSource={dataSource as never}>
      {tree}
    </RecordContextProvider>,
  );
  const list = () => container.querySelector<HTMLElement>('[data-related-list-head]')!.parentElement!;
  return { container, list };
}

/** Every box the list draws with an outline of its own: its root, and what is inside it. Buttons and the count badge (a border of no colour) are not frames. */
function frames(list: HTMLElement): HTMLElement[] {
  return [list, ...list.querySelectorAll<HTMLElement>('*')].filter((el) => {
    const classes = el.getAttribute('class')?.split(/\s+/) ?? [];
    return classes.includes('border') && !classes.includes('border-0') && !classes.includes('border-transparent') && el.tagName !== 'BUTTON' && !el.closest('button');
  });
}

const head = (key: string) => document.querySelector(`thead th[data-column-key="${key}"]`);
const lineRoot = () => document.querySelector('[data-testid="data-table-scroll-box"]')?.closest('.h-full')?.className.split(/\s+/) ?? [];

describe('the lines of a document on an authored page (objectstack#46172)', () => {
  it('one frame round the table, in the measures a default page draws its body table with', async () => {
    const { list } = mount();
    await screen.findByText('Anvil');
    await waitFor(() => expect(frames(list())).toHaveLength(1));
    // The frame is the table's, not a card's: the title stands above it.
    expect(frames(list())[0]).not.toContainElement(document.querySelector('[data-related-list-head]') as HTMLElement);
    expect(frames(list())[0]).toContainElement(document.querySelector('table'));
    expect(LINES_TABLE.split(' ').filter((c) => !lineRoot().includes(c))).toEqual([]);
    const authored = lineRoot();
    cleanup();
    // CONTROL — the same list as the default page's host names it.
    mount({ bodyTables: ['order_line.order'] });
    await screen.findByText('Anvil');
    await waitFor(() => expect(lineRoot()).toEqual(authored));
  });

  it('figures align at the end, header and cell, and the total stands under its column beside its word', async () => {
    mount();
    await screen.findByText('Anvil');
    await waitFor(() => expect(head('amount')).toHaveClass('text-right'));
    expect(head('quantity')).toHaveClass('text-right');
    expect(head('product')).not.toHaveClass('text-right');
    expect(head('due')).not.toHaveClass('text-right');
    expect(screen.getByText('Anvil').closest('tr')!.lastElementChild).toHaveClass('text-right');
    await waitFor(() => expect(screen.getByTestId('data-table-summary-amount')).toHaveTextContent('65'));
    expect(document.querySelector('[data-body-table-total-label]')!.closest('td')).toBe(screen.getByTestId('data-table-summary-amount').previousElementSibling);
  });

  it('the word of the total stays beside the first figure drawn, whatever column the reader hides', async () => {
    mount();
    await waitFor(() => expect(screen.getByTestId('data-table-summary-amount')).toHaveTextContent('65'));
    const word = () => document.querySelector('tfoot [data-body-table-total-label]');
    // Hides the column before the figure, then the one that took its place.
    for (const key of ['quantity', 'due']) {
      fireEvent.contextMenu(head(key)!);
      fireEvent.click(await screen.findByText('Hide column'));
      await waitFor(() => expect(head(key)).toBeNull());
      expect(word()?.closest('td')).toBe(screen.getByTestId('data-table-summary-amount').previousElementSibling);
    }
    // The figure's column is the first one now: its cell carries both.
    fireEvent.contextMenu(head('product')!);
    fireEvent.click(await screen.findByText('Hide column'));
    await waitFor(() => expect(head('product')).toBeNull());
    expect(screen.getByTestId('data-table-summary-lead')).toHaveTextContent('Total');
    expect(screen.getByTestId('data-table-summary-amount')).toHaveTextContent('65');
  });

  it('folded and opened again, the table has every column back and the word stands beside the figure', async () => {
    mount();
    await waitFor(() => expect(screen.getByTestId('data-table-summary-amount')).toHaveTextContent('65'));
    fireEvent.contextMenu(head('quantity')!);
    fireEvent.click(await screen.findByText('Hide column'));
    await waitFor(() => expect(head('quantity')).toBeNull());
    const fold = document.querySelector('[data-related-list-head]')!;
    fireEvent.click(fold);
    await waitFor(() => expect(document.querySelector('table')).toBeNull());
    fireEvent.click(fold);
    await waitFor(() => expect(head('quantity')).not.toBeNull());
    expect(document.querySelector('[data-body-table-total-label]')!.closest('td')).toBe(screen.getByTestId('data-table-summary-amount').previousElementSibling);
  });

  it('the sort mark stands before the name of every number column, one with a width of its own included', async () => {
    mount({ props: { columns: ['product', { field: 'quantity', width: 120, type: 'number' }, 'amount'] } });
    await screen.findByText('Anvil');
    await waitFor(() => expect(head('amount')).toHaveClass('text-right'));
    // CONTROL — the authored width is what drops the table's own width key.
    expect(head('quantity')!.querySelector('[data-auto-width-key]')).toBeNull();
    expect(head('amount')!.querySelector('[data-auto-width-key]')).not.toBeNull();
    // The rule as the browser reads it: the class's own selector, on the root that carries it.
    const rule = lineRoot().map((c) => /^\[&_(.+)\]:flex-row-reverse$/.exec(c)?.[1].replace(/_/g, ' ')).find(Boolean)!;
    const nameRow = (key: string) => head(key)!.querySelector('span.truncate')!.parentElement!;
    expect([...document.querySelectorAll(rule)]).toEqual([nameRow('quantity'), nameRow('amount')]);
  });

  it('no line of its own above what follows the table', async () => {
    mount({ props: { limit: 1 }, find: async () => ({ data: ROWS.slice(0, 1), total: 2 }) });
    await screen.findByText('Anvil');
    const showAll = await waitFor(() => {
      const el = document.querySelector('[data-body-table-show-all]');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(showAll.parentElement).not.toHaveClass('border-t');
  });

  it('an empty list draws its headers and its one row in one frame', async () => {
    const { list } = mount({ find: async () => [] });
    await waitFor(() => expect(document.querySelector('[data-body-table-empty]')).not.toBeNull());
    expect(frames(list())).toEqual([document.querySelector('[data-body-table-empty]')]);
    const amount = Array.from(document.querySelectorAll('[data-body-table-empty] th')).find((th) => th.textContent === 'Amount');
    expect(amount).toHaveClass('text-right');
  });

  it('a list that could not be loaded draws the message in one frame', async () => {
    const { list } = mount({ find: async () => { throw new Error('boom'); } });
    const failed = await screen.findByTestId('related-list-load-failed');
    await waitFor(() => expect(frames(list())).toEqual([failed]));
  });

  it('an object registry already loaded answers the relationship before the served definition settles', () => {
    const { list } = mount({ objects: Object.values(CHILDREN), getObjectSchema: () => new Promise(() => {}) });
    expect(list()).toHaveClass('border-0');
    cleanup();
    // CONTROL — with neither answer the list is a card until one lands.
    expect(mount({ getObjectSchema: () => new Promise(() => {}) }).list()).toHaveClass('border');
  });
});

describe('any other related list keeps one frame, its card (objectstack#46172)', () => {
  it.each([
    ['a lookup child', { objectName: 'payment' }],
    ['a master-detail child of another object', { relationshipField: 'batch' }],
  ])('%s: the table runs to the card\'s edges', async (_name, opts) => {
    const { list } = mount(opts);
    await screen.findByText('Anvil');
    expect(frames(list())).toEqual([list()]);
    expect(lineRoot().some((c) => c.startsWith('[&_tbody_td]'))).toBe(false);
    expect(head('quantity')).not.toHaveClass('text-right');
  });

  it('empty, and load failed: the card alone', async () => {
    const empty = mount({ objectName: 'payment', find: async () => [] });
    await screen.findByText(/no records you can see/i);
    expect(frames(empty.list())).toEqual([empty.list()]);
    cleanup();
    const failed = mount({ objectName: 'payment', find: async () => { throw new Error('boom'); } });
    await screen.findByTestId('related-list-load-failed');
    expect(frames(failed.list())).toEqual([failed.list()]);
  });
});

describe('⤢ on lines wrapped in a page:section of the laid-out page (objectstack#46172)', () => {
  it('opens them as a tab when they have none of their own', () => {
    const table = { type: 'record:related_list', properties: { objectName: 'order_line', relationshipField: 'order', title: 'Order lines' } };
    const columns = { header: [], strip: [], details: [{ type: 'page:section', properties: { children: [table] } }], related: [], timeline: [], fieldTabs: [] };
    const dataSource = { find: vi.fn(async () => ROWS), getObjectSchema: vi.fn(async (name: string) => CHILDREN[name]) };
    render(
      <RecordContextProvider objectName="sales_order" recordId="o1" objectSchema={ORDER} data={{ id: 'o1' }} dataSource={dataSource as never}>
        <RecordPageColumns tier="wide" columns={columns as never} enlargedRelated="order_line.order" onEnlargeRelated={vi.fn()} />
      </RecordContextProvider>,
    );
    expect(document.querySelector('[role="tab"][data-record-tab="order_line.order"]')).toHaveTextContent('Order lines');
  });
});
