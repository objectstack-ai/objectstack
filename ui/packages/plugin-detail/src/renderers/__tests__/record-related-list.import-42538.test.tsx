/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A related list draws Import beside New on every face it has, wherever the
 * host offers it (objectstack#42538): the header, a body table's empty row,
 * the opened tab, the stack's empty line, and a panel's ⋯ menu.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import {
  RecordContextProvider,
  RelatedRecordActionsProvider,
  SchemaRenderer,
  SchemaRendererProvider,
  type RelatedRecordHandlers,
} from '@object-ui/react';
import type { DataSource } from '@object-ui/types';
// Registers `record:related_list`, the block under test.
import '../../index';
import {
  RecordBodyTablesContext, RelatedCardChromeContext, RelatedListCompactContext, RelatedListEnlargedContext,
  type RelatedCardChrome,
} from '../../relatedListCompact';

beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});
afterEach(() => cleanup());

const ADA = [{ id: 'c1', name: 'Ada', account_id: 'a1' }];

const list = (objectName: string, extra: Record<string, unknown> = {}) => ({
  type: 'record:related_list',
  properties: { objectName, title: objectName, relationshipField: 'account_id', columns: ['name'], ...extra },
});

type Face = (children: React.ReactNode) => React.ReactNode;

function mount(
  nodes: object[],
  rows: Record<string, unknown[]>,
  handlers: Partial<RelatedRecordHandlers> = {},
  face: Face = (children) => children,
) {
  const onImport = vi.fn();
  const onCreate = vi.fn();
  const ds = {
    find: vi.fn(async (object: string) => ({ data: rows[object] ?? [], total: (rows[object] ?? []).length })),
    getObjectSchema: vi.fn(async (name: string) => ({ name, fields: { name: { type: 'text', label: 'Name' } } })),
    onMutation: () => () => {},
  };
  render(
    <SchemaRendererProvider dataSource={ds as unknown as DataSource}>
      <RecordContextProvider objectName="account" recordId="a1" dataSource={ds as never}>
        <RelatedRecordActionsProvider value={{ resolve: () => ({ onCreate, onImport, ...handlers }) }}>
          <div>{face(nodes.map((node, i) => <SchemaRenderer key={i} schema={node as never} />))}</div>
        </RelatedRecordActionsProvider>
      </RecordContextProvider>
    </SchemaRendererProvider>,
  );
  return { onImport, onCreate };
}

const bodyTable: Face = (children) => (
  <RecordBodyTablesContext.Provider value={new Set(['contact.account_id'])}>{children}</RecordBodyTablesContext.Provider>
);
const enlarged: Face = (children) => (
  <RelatedListEnlargedContext.Provider value>{children}</RelatedListEnlargedContext.Provider>
);
const chrome: RelatedCardChrome = {
  id: 'contact.account_id', fresh: false, onHide: vi.fn(), onEnlarge: vi.fn(), onMoveUp: vi.fn(), onMoveDown: vi.fn(),
};
const panel: Face = (children) => (
  <RelatedListCompactContext.Provider value>
    <RelatedCardChromeContext.Provider value={chrome}>{children}</RelatedCardChromeContext.Provider>
  </RelatedListCompactContext.Provider>
);

const importButtons = () => screen.queryAllByTestId('related-list-import');

describe('record:related_list — Import beside New (objectstack#42538)', () => {
  it('draws one Import in the header, next to New, and calls the host', async () => {
    const { onImport, onCreate } = mount([list('contact')], { contact: ADA });
    await screen.findByText('Ada');
    const button = screen.getByRole('button', { name: 'Import' });
    expect(button.nextElementSibling).toBe(screen.getByTestId('related-list-new'));
    fireEvent.click(button);
    expect(onImport).toHaveBeenCalledTimes(1);
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('draws none when the host offers none', async () => {
    mount([list('contact')], { contact: ADA }, { onImport: undefined });
    await screen.findByText('Ada');
    expect(screen.getByTestId('related-list-new')).toBeInTheDocument();
    expect(importButtons()).toEqual([]);
  });

  it('keeps Import when New is not offered', async () => {
    mount([list('contact')], { contact: ADA }, { onCreate: undefined });
    await screen.findByText('Ada');
    expect(importButtons()).toHaveLength(1);
    expect(screen.queryByTestId('related-list-new')).not.toBeInTheDocument();
  });

  it('greys it on the host’s verdict', async () => {
    mount([list('contact')], { contact: ADA }, { importDisabled: true });
    await screen.findByText('Ada');
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
    expect(screen.getByTestId('related-list-new')).toBeEnabled();
  });

  it('withdraws it with New where the author wrote `actions: []`', async () => {
    mount([list('contact', { actions: [] })], { contact: ADA });
    await screen.findByText('Ada');
    expect(importButtons()).toEqual([]);
    expect(screen.queryByTestId('related-list-new')).not.toBeInTheDocument();
  });

  it('an empty body table offers it in its empty row, once', async () => {
    mount([list('contact')], {}, {}, bodyTable);
    const row = await waitFor(() => {
      const hit = document.querySelector<HTMLElement>('[data-body-table-empty-row]');
      expect(hit).not.toBeNull();
      return hit!;
    });
    expect(within(row).getByRole('button', { name: 'Import' })).toBeInTheDocument();
    expect(importButtons()).toHaveLength(1);
  });

  it('the opened tab offers it beside its add entry', async () => {
    const { onImport } = mount([list('contact')], { contact: ADA }, {}, enlarged);
    const toolbar = await screen.findByRole('toolbar', { name: 'contact' });
    fireEvent.click(within(toolbar).getByRole('button', { name: 'Import' }));
    expect(onImport).toHaveBeenCalledTimes(1);
  });

  it('a list with only New and Import still folds, and the line keeps both', async () => {
    const { onImport } = mount([list('contact'), list('lead')], { contact: ADA });
    const line = await screen.findByTestId('record-related-list-empty-fold');
    const lead = within(line).getByRole('group', { name: 'lead' });
    expect(within(lead).getByTestId('related-list-empty-fold-new')).toBeInTheDocument();
    fireEvent.click(within(lead).getByRole('button', { name: 'Import' }));
    expect(onImport).toHaveBeenCalledTimes(1);
  });

  it('a panel offers it in its ⋯ menu, above Hide', async () => {
    const { onImport } = mount([list('contact')], { contact: ADA }, {}, panel);
    await screen.findByTestId('related-list-new');
    expect(importButtons()).toEqual([]);
    await userEvent.click(document.querySelector('[data-related-card-menu]')!);
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual(['Import', 'Hide']);
    await userEvent.click(items[0]);
    expect(onImport).toHaveBeenCalledTimes(1);
  });
});
