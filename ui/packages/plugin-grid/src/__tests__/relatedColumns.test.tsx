/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A list column that shows a field of the related record (`account.industry`
 * on a deal list), through the real `ObjectGrid`: its header, its cells by the
 * related field's own type, its four blanks, what the reader may not read, the
 * column menu, the phone card, and the re-read after a save of the related
 * record.
 *
 * The rows stand as the server answers them to an ordinary member: the related
 * record under its lookup, `null` when there is none, the bare id when the
 * reader may not read it, and a denied field absent from the nested record.
 */

import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';

const { perms } = vi.hoisted(() => ({ perms: { isLoaded: true, denied: [] as string[], capabilities: undefined as string[] | undefined } }));
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({
      ...actual.usePermissions(),
      isLoaded: perms.isLoaded,
      systemPermissions: perms.capabilities,
      checkField: (object: string, field: string) => !perms.denied.includes(`${object}.${field}`),
    }),
  };
});

import { registerAllFields } from '@object-ui/fields';
import { I18nProvider } from '@object-ui/i18n';
import { ActionProvider, SchemaRendererProvider, notifyDataChanged } from '@object-ui/react';
import { ObjectGrid } from '../ObjectGrid';
import { RelatedColumnCell, awaitRelatedRecords, useRelatedColumns, type RelatedColumnFace } from '../relatedColumns';
import { __clearRecordCrudVerdictCache } from '../hooks/useRecordCrudVerdicts';

registerAllFields();

const WIDTH = window.innerWidth;
const setWidth = (px: number) =>
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: px });

beforeAll(() => {
  Element.prototype.scrollIntoView ??= vi.fn() as never;
  Element.prototype.hasPointerCapture ??= vi.fn(() => false) as never;
});
beforeEach(() => {
  perms.isLoaded = true;
  perms.denied = [];
  perms.capabilities = undefined;
  __clearRecordCrudVerdictCache();
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: { body?: unknown }) => {
    const ids: string[] = init?.body ? JSON.parse(String(init.body)).recordIds ?? [] : [];
    return { ok: true, status: 200, json: async () => ({ allowed: true, records: ids.map((recordId) => ({ recordId, visible: true })) }) };
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setWidth(WIDTH);
});

const DEAL = {
  name: 'deal',
  nameField: 'name',
  fields: {
    id: { type: 'text' },
    name: { type: 'text', label: 'Deal' },
    account: { type: 'lookup', label: 'Account', reference: 'account' },
  },
};
const ACCOUNT = {
  name: 'account',
  nameField: 'name',
  fields: {
    id: { type: 'text' },
    name: { type: 'text', label: 'Name' },
    industry: {
      type: 'select',
      label: 'Industry',
      options: [{ value: 'retail', label: 'Retail', color: '#16a34a' }, { value: 'energy', label: 'Energy', color: '#dc2626' }],
    },
    revenue: { type: 'currency', label: 'Revenue', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
    share: { type: 'percent', label: 'Share' },
    founded: { type: 'date', label: 'Founded' },
    currency_code: { type: 'text', label: 'Currency' },
    api_key: { type: 'secret', label: 'API key' },
  },
};
const RETAILER = {
  id: 'a1', name: 'Northwind', industry: 'retail', revenue: 1200, share: 0.25, founded: '1998-04-02', currency_code: 'EUR', api_key: 'sk-live-1',
};
const REFUSED_ID = 'acc-refused-1';
const ROWS = [
  { id: 'd1', name: 'Shelves', account: RETAILER },
  { id: 'd2', name: 'Blank field', account: { ...RETAILER, id: 'a2', industry: null, revenue: null } },
  { id: 'd3', name: 'No customer', account: null },
  { id: 'd4', name: 'Hidden customer', account: REFUSED_ID },
];

function dataSourceOf(over: Record<string, unknown> = {}) {
  return {
    find: vi.fn(async () => ({ data: ROWS, total: ROWS.length, hasMore: false, pageSize: 50 })),
    findOne: vi.fn(async () => null),
    getObjectSchema: vi.fn(async (name: string) => structuredClone(name === 'account' ? ACCOUNT : DEAL)),
    ...over,
  } as any;
}

function renderGrid(columns: unknown[], { dataSource = dataSourceOf(), schema = {}, props = {}, language }: {
  dataSource?: any; schema?: Record<string, unknown>; props?: Record<string, unknown>; language?: string;
} = {}) {
  const grid = (
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource}>
        <ObjectGrid
          schema={{ type: 'object-grid', objectName: 'deal', columns, pagination: { pageSize: 50 }, ...schema } as never}
          dataSource={dataSource}
          {...props}
        />
      </SchemaRendererProvider>
    </ActionProvider>
  );
  const utils = render(language
    ? <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>{grid}</I18nProvider>
    : grid);
  return { ...utils, dataSource };
}

const headers = () => [...document.querySelectorAll('thead th')]
  .map((th) => (th.textContent ?? '').trim()).filter((text) => text && text !== '#');

/** The cell of the row named `deal` under the header `label`. */
function cell(deal: string, label: string): HTMLElement {
  const index = [...document.querySelectorAll('thead th')].findIndex((th) => (th.textContent ?? '').trim() === label);
  expect(index, `a "${label}" header is drawn`).toBeGreaterThanOrEqual(0);
  const row = [...document.querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes(deal))!;
  return row.children[index] as HTMLElement;
}

describe.each([
  ['names', (names: string[]) => names],
  ['column objects', (names: string[]) => names.map((field) => ({ field }))],
])('a column of the related record, authored as %s', (_shape, columnsOf) => {
  it('is headed by both labels and drawn by the related field\'s own type', async () => {
    renderGrid(columnsOf(['name', 'account.industry', 'account.revenue', 'account.share', 'account.founded']));
    await screen.findByText('Retail');
    expect(headers()).toEqual(['Deal', 'Account › Industry', 'Account › Revenue', 'Account › Share', 'Account › Founded']);
    expect(cell('Shelves', 'Account › Revenue').textContent).toBe('€1,200.00');
    expect(cell('Shelves', 'Account › Share').textContent).toBe('25%');
    expect(cell('Shelves', 'Account › Founded').textContent).toBe('Apr 2, 1998');
  });

  it('tells an empty field, no related record and a refused one apart', async () => {
    renderGrid(columnsOf(['name', 'account', 'account.industry']));
    await screen.findByText('Retail');
    const label = 'Account › Industry';
    expect(cell('Hidden customer', label).textContent).toBe('No access');
    // The empty field and the missing record draw the empty cell the lookup draws.
    const empty = cell('No customer', 'Account').querySelector('[data-slot="cell-display"]')!.innerHTML;
    expect(cell('No customer', label).querySelector('[data-slot="cell-display"]')!.innerHTML).toBe(empty);
    expect(cell('Blank field', label).textContent).toBe(cell('No customer', label).textContent);
    // The refused record's id reaches neither the cell nor its tooltip.
    expect(cell('Hidden customer', label).outerHTML).not.toContain(REFUSED_ID);
  });

  it('is not drawn for a reader who may not read the related field', async () => {
    perms.denied = ['account.industry'];
    renderGrid(columnsOf(['name', 'account.industry', 'account.share']));
    // Its neighbour's value is drawn, so the refused column's would be too.
    await waitFor(() => expect(cell('Shelves', 'Account › Share').textContent).toBe('25%'));
    expect(headers()).toEqual(['Deal', 'Account › Share']);
    expect(screen.queryByText('Retail')).toBeNull();
  });

  it('is not drawn for a reader who may not read the lookup', async () => {
    perms.denied = ['deal.account'];
    renderGrid(columnsOf(['name', 'account.industry']));
    await waitFor(() => expect(headers()).toEqual(['Deal']));
  });

  it('opens the listed record from the first column, not the related one', async () => {
    const onRowClick = vi.fn();
    renderGrid(columnsOf(['account.industry', 'name']), { props: { onRowClick } });
    const link = (await screen.findByText('Retail')).closest('[data-testid="primary-field-link"]') as HTMLElement;
    fireEvent.click(link);
    expect(onRowClick.mock.calls[0][0]).toMatchObject({ id: 'd1' });
  });

  it('draws the mask over a credential field and never its value', async () => {
    renderGrid(columnsOf(['name', 'account.api_key']));
    await waitFor(() => expect(cell('Shelves', 'Account › API key').textContent).toBe('••••••'));
    expect(document.body.innerHTML).not.toContain('sk-live-1');
  });
});

describe('what a related column says before and without the related definition', () => {
  it('draws no value until the related field\'s type is known', async () => {
    let answer!: (def: unknown) => void;
    const dataSource = dataSourceOf({
      getObjectSchema: vi.fn((name: string) => (name === 'account'
        ? new Promise((resolve) => { answer = resolve; })
        : Promise.resolve(structuredClone(DEAL)))),
    });
    renderGrid(['name', 'account.industry'], { dataSource });
    await screen.findByText('Shelves');
    expect(document.body.textContent).not.toMatch(/retail|no access|•/i);
    await act(async () => { answer(structuredClone(ACCOUNT)); });
    await screen.findByText('Retail');
  });

  it('masks the value when the definition cannot be read, and still says who may not see the record', async () => {
    const dataSource = dataSourceOf({
      getObjectSchema: vi.fn(async (name: string) => {
        if (name === 'account') throw new Error('404');
        return structuredClone(DEAL);
      }),
    });
    renderGrid(['name', 'account.industry'], { dataSource });
    await screen.findByText('No access');
    expect(cell('Shelves', 'Account › Industry').textContent).toBe('••••••');
    expect(document.body.textContent).not.toMatch(/retail/i);
  });

  it('opens the list with a column whose field is gone, empty', async () => {
    renderGrid(['name', 'account.old_field']);
    // The headers stand before the related definition is in hand, and every cell
    // is blank until then: the refused record's words say that it has arrived.
    await waitFor(() => expect(cell('Hidden customer', 'Account › Old field').textContent).toBe('No access'));
    expect(headers()).toEqual(['Deal', 'Account › Old field']);
    expect(cell('Shelves', 'Account › Old field').textContent).toBe(cell('No customer', 'Account › Old field').textContent);
  });

  it('says to a reader who may edit the list that the field is gone, in their language, on every spelling of the columns', async () => {
    perms.capabilities = ['manage_metadata'];
    renderGrid(['name', 'account.old_field'], { language: 'zh' });
    await waitFor(() => expect(headers()).toEqual(['Deal', 'Account › Old field（字段已不存在）']));
    cleanup();
    renderGrid([{ field: 'name' }, { field: 'account.old_field', label: 'Old' }], { language: 'en' });
    await waitFor(() => expect(headers()).toEqual(['Deal', 'Old (field no longer exists)']));
  });

  it('never calls a field gone that a switched-off package withholds, nor the id its object does not list', async () => {
    perms.capabilities = ['manage_metadata'];
    const { id: _id, ...fields } = ACCOUNT.fields;
    const dataSource = dataSourceOf({
      getObjectSchema: vi.fn(async (name: string) => structuredClone(name === 'account'
        ? { ...ACCOUNT, fields, _withheldFields: { old_field: { packageId: 'com.vendor.accounts' } } }
        : DEAL)),
    });
    renderGrid(['name', 'account.old_field', 'account.id', 'account.share'], { dataSource });
    await waitFor(() => expect(cell('Shelves', 'Account › Share').textContent).toBe('25%'));
    expect(headers()).toEqual(['Deal', 'Account › Id', 'Account › Share']);
  });

  it('draws no column of a gone field for a reader who may not edit the list', async () => {
    perms.capabilities = [];
    renderGrid(['name', 'account.old_field', 'account.share']);
    await waitFor(() => expect(headers()).toEqual(['Deal', 'Account › Share']));
  });

  it('leaves a value the host joined under the dotted name as the host sent it', async () => {
    const rows = [{ id: 'd1', name: 'Shelves', account: 'a1', 'account.industry': 'joined value' }];
    renderGrid(['name', 'account.industry'], { schema: { data: { provider: 'value', items: rows } } });
    await screen.findByText('joined value');
  });
});

describe('the column menu of a related column', () => {
  it('shows both sort entries disabled with the reason, and still hides the column', async () => {
    renderGrid(['name', 'account.industry'], { language: 'zh' });
    await screen.findByText('Retail');
    const header = screen.getByRole('columnheader', { name: /Account › Industry/ });
    fireEvent.contextMenu(header);
    const menu = await screen.findByTestId('column-context-menu');
    const [asc, desc] = within(menu).getAllByRole('menuitem');
    for (const item of [asc, desc]) {
      expect(item).toHaveAttribute('aria-disabled', 'true');
      expect(item).toHaveAccessibleDescription('关联字段暂不支持');
    }
    fireEvent.click(within(menu).getByRole('menuitem', { name: '隐藏列' }));
    await waitFor(() => expect(headers()).toEqual(['Deal']));
  });

  it('control: a column of the object itself sorts from its menu, with no reason', async () => {
    renderGrid(['name', 'account.industry']);
    await screen.findByText('Retail');
    fireEvent.contextMenu(screen.getByRole('columnheader', { name: 'Deal' }));
    const menu = await screen.findByTestId('column-context-menu');
    expect(within(menu).queryByTestId('column-sort-disabled-reason')).toBeNull();
    expect(within(menu).getAllByRole('menuitem')[0]).not.toHaveAttribute('aria-disabled');
  });
});

describe('a related column in an editable grid', () => {
  it('opens no editor, and copies the value the cell shows', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { container } = renderGrid(['name', 'account.revenue'], {
      schema: { editable: true }, props: { cellSelection: true }, dataSource: dataSourceOf({ update: vi.fn() }),
    });
    await screen.findByText('€1,200.00');
    const target = cell('Shelves', 'Account › Revenue');
    fireEvent.click(target);
    fireEvent.doubleClick(target);
    expect(container.querySelector('td[data-editing-cell]')).toBeNull();
    const catcher = container.querySelector('[data-slot="cell-type-catcher"]') ?? target;
    fireEvent.keyDown(catcher, { key: 'c', ctrlKey: true });
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('1200'));
  });

  it('copies an option by the label the cell shows', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { container } = renderGrid(['name', 'account.industry'], {
      schema: { editable: true }, props: { cellSelection: true }, dataSource: dataSourceOf({ update: vi.fn() }),
    });
    await screen.findByText('Retail');
    const target = cell('Shelves', 'Account › Industry');
    fireEvent.click(target);
    fireEvent.keyDown(container.querySelector('[data-slot="cell-type-catcher"]') ?? target, { key: 'c', ctrlKey: true });
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Retail'));
  });
});

describe('the phone card', () => {
  const card = (title: string) => screen.getAllByTestId('grid-mobile-card')
    .find((el) => within(el).getByTestId('grid-card-title').textContent === title)!;

  it('shows a related column like any other, and says a refused record', async () => {
    setWidth(390);
    renderGrid(['name', 'account.industry', 'account.share']);
    await screen.findByText('Retail');
    expect(within(card('Shelves')).getByTestId('grid-card-subtitle').textContent).toBe('Retail · Account › Share 25%');
    expect(within(card('Hidden customer')).getByTestId('grid-card-subtitle')).toHaveTextContent('No access');
    expect(within(card('No customer')).queryByText('No access')).toBeNull();
    expect(document.body.innerHTML).not.toContain(REFUSED_ID);
  });

  it('names a related amount, and never puts it where the record\'s own amount stands', async () => {
    setWidth(390);
    const own = { ...DEAL, fields: { ...DEAL.fields, value: { type: 'currency', label: 'Value', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'EUR' } } } };
    renderGrid(['name', 'account.revenue', 'value'], {
      dataSource: dataSourceOf({
        find: vi.fn(async () => ({ data: ROWS.map((r) => ({ ...r, value: 75 })), total: ROWS.length, hasMore: false, pageSize: 50 })),
        getObjectSchema: vi.fn(async (name: string) => structuredClone(name === 'account' ? ACCOUNT : own)),
      }),
    });
    await waitFor(() => expect(within(card('Shelves')).getByTestId('grid-card-subtitle')).toHaveTextContent('Account › Revenue €1,200.00'));
    expect(within(card('Shelves')).getByTestId('grid-card-amount').textContent).toBe('€75.00');
  });

  it('has no amount when the only money is a related record\'s', async () => {
    setWidth(390);
    renderGrid(['name', 'account.revenue']);
    await waitFor(() => expect(within(card('Shelves')).getByTestId('grid-card-subtitle')).toHaveTextContent('Account › Revenue €1,200.00'));
    expect(screen.queryByTestId('grid-card-amount')).toBeNull();
  });
});

describe('the rows after a save', () => {
  it('are read again when a record a column reads from is saved, in place', async () => {
    let rows: unknown[] = ROWS;
    const dataSource = dataSourceOf({ find: vi.fn(async () => ({ data: rows, total: rows.length, hasMore: false, pageSize: 50 })) });
    const { container } = renderGrid(['name', 'account.industry'], { dataSource });
    await screen.findByText('Retail');
    const table = container.querySelector('table');
    rows = [{ ...ROWS[0], account: { ...RETAILER, industry: 'energy' } }];
    act(() => notifyDataChanged({ objectName: 'account', recordId: 'a1' }));
    await screen.findByText('Energy');
    expect(container.querySelector('table')).toBe(table);
  });

  it('control: a list without a related column does not listen to the other object', async () => {
    const { dataSource } = renderGrid(['name', 'account']);
    await screen.findByText('Shelves');
    const reads = dataSource.find.mock.calls.length;
    act(() => notifyDataChanged({ objectName: 'account', recordId: 'a1' }));
    expect(dataSource.find.mock.calls.length).toBe(reads);
  });

  it('a row just pointed at another record draws nothing, not a refusal, until it is read again', () => {
    const face: RelatedColumnFace = {
      lookup: 'account', field: 'industry', target: 'account', status: 'ready', readable: true, label: 'Account › Industry', header: () => 'Account › Industry', shortLabel: 'Industry', offered: true,
      def: { name: 'industry', type: 'text' }, declared: true, targetFields: {}, targetListed: true,
    };
    const saved = { id: 'd1', account: 'a9' };
    awaitRelatedRecords(saved, ['account']);
    const { container, rerender } = render(<RelatedColumnCell face={face} row={saved} />);
    expect(container.textContent).toBe('');
    // A second save before that read, of another field, still waits.
    const again = { ...saved, name: 'Shelves' };
    awaitRelatedRecords(again, [], saved);
    rerender(<RelatedColumnCell face={face} row={again} />);
    expect(container.textContent).toBe('');
    rerender(<RelatedColumnCell face={face} row={{ ...saved }} />);
    expect(container.textContent).toBe('No access');
  });
});

// objectstack#43834: one answer for 「Add column」, the filter panel and the column menu.
describe('whether a field picker may offer a related column', () => {
  it.each([
    ['a field', 'account.industry', [], true],
    ['a field declared hidden', 'account.margin', [], false],
    ['a field that is a reference itself', 'account.parent', [], false],
    ['a field the object does not declare', 'account.gone', [], false],
    ['a lookup declared hidden', 'agent.industry', [], false],
    ['a field the reader may not read', 'account.industry', ['account.industry'], false],
    ['a lookup the reader may not read', 'account.industry', ['deal.account'], false],
    ['an object the reader may not read', 'account.industry', ['account.id'], false],
  ])('%s', async (_name, column, denied, offered) => {
    perms.denied = denied;
    const target = {
      ...ACCOUNT,
      fields: { ...ACCOUNT.fields, margin: { type: 'number', hidden: true }, parent: { type: 'lookup', reference: 'account' } },
    };
    const args = {
      dataSource: { getObjectSchema: vi.fn(async () => target) },
      objectName: 'deal',
      fields: { ...DEAL.fields, agent: { type: 'lookup', label: 'Agent', reference: 'account', hidden: true } },
      columns: [column],
    };
    const { result } = renderHook(() => useRelatedColumns(args));
    expect(result.current.relatedColumn(column)).toMatchObject({ status: 'pending', offered: false });
    await waitFor(() => expect(result.current.relatedColumn(column)?.status).toBe('ready'));
    expect(result.current.relatedColumn(column)!.offered).toBe(offered);
  });

  it('carries the field\'s own label beside the whole one', async () => {
    const args = { dataSource: { getObjectSchema: vi.fn(async () => ACCOUNT) }, objectName: 'deal', fields: DEAL.fields, columns: ['account.industry'] };
    const { result } = renderHook(() => useRelatedColumns(args));
    await waitFor(() => expect(result.current.relatedColumn('account.industry')).toMatchObject({ label: 'Account › Industry', shortLabel: 'Industry' }));
  });
});
