/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41411 — the object settings panel authors the `relatedLists`
 * entry `'*'` (the remaining lists, in default order) as the row 「Remaining
 * lists」: offered while not listed, kept by every write, taking no title or
 * columns; the lists no entry names are said to show there, and the preview
 * draws them at its place. Each case's control is the same list without it.
 */

import '@testing-library/jest-dom/vitest';
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
import { MetadataCtx, type MetadataContextValue } from '@object-ui/react';
import { t } from '../metadata-admin/i18n';
import { ObjectSettingsPanel } from './ObjectSettingsPanel';

afterEach(cleanup);

type Row = Record<string, unknown>;

const quote: Row = { name: 'quote', label: 'Quote', fields: { name: { type: 'text', label: 'Name' } } };
const line: Row = {
  name: 'quote_line',
  label: 'Quote Line',
  fields: {
    quote_id: { type: 'lookup', reference: 'quote', label: 'Quote' },
    product: { type: 'text', label: 'Product' },
    quantity: { type: 'number', label: 'Quantity' },
    amount: { type: 'currency', label: 'Amount' },
  },
};
const task: Row = {
  name: 'task',
  label: 'Task',
  fields: { quote_id: { type: 'lookup', reference: 'quote', label: 'Quote' }, subject: { type: 'text', label: 'Subject' } },
};
const REGISTRY = [quote, line, task];

function store(): MetadataContextValue {
  return {
    apps: [],
    objects: REGISTRY,
    dashboards: [],
    reports: [],
    pages: [],
    loading: false,
    error: null,
    refresh: async () => {},
    invalidate: () => {},
    ensureType: async () => [],
    getItem: async () => null,
    getItemsByType: () => [],
    getTypeStatus: () => 'ready',
  };
}

function Host({ initial, writes }: { initial: Row; writes: Row[] }) {
  const [draft, setDraft] = React.useState<Row>(initial);
  const value = React.useMemo(() => store(), []);
  return (
    <MetadataCtx.Provider value={value}>
      <ObjectSettingsPanel
        name="quote"
        draft={draft}
        onPatch={(patch: Row) => setDraft((d) => {
          const next = { ...d, ...patch };
          writes.push(next);
          return next;
        })}
        locale="en-US"
      />
    </MetadataCtx.Provider>
  );
}

const rowOrder = () =>
  screen.getAllByTestId(/^related-lists-row-/).map((el) => el.getAttribute('data-testid')!.replace('related-lists-row-', ''));
const lastLists = (writes: Row[]) => writes.at(-1)!.relatedLists;

describe("ObjectSettingsPanel — the remaining lists entry '*' (objectstack#41411)", () => {
  it('adds *, which keeps the unlisted lists on the page', async () => {
    const writes: Row[] = [];
    render(<Host initial={{ ...quote, relatedLists: ['task'] }} writes={writes} />);
    expect(screen.getByTestId('related-lists-tail')).toHaveTextContent(t('engine.studio.settings.relatedListsTail', 'en-US'));
    expect(screen.getByTestId('related-lists-preview-side')).toHaveTextContent('Task · Approvals · Activity');
    fireEvent.keyDown(screen.getByTestId('related-lists-add-select'), { key: 'ArrowDown' });
    await screen.findByRole('listbox');
    fireEvent.click(screen.getByRole('option', { name: 'Remaining lists (*)' }));
    expect(lastLists(writes)).toEqual(['task', '*']);
    expect(rowOrder()).toEqual(['task', '*']);
    expect(screen.getByTestId('related-lists-row-*')).toHaveTextContent(t('engine.studio.settings.relatedListsRemainder', 'en-US'));
    expect(screen.queryByTestId('related-lists-edit-*')).toBeNull();
    expect(screen.queryByTestId('related-lists-unmatched')).toBeNull();
    expect(screen.getByTestId('related-lists-tail')).toHaveTextContent(t('engine.studio.settings.relatedListsTailRemainder', 'en-US'));
    expect(screen.getByTestId('related-lists-preview-side')).toHaveTextContent('Task · Quote Line · Approvals · Activity');
  });

  it('a move and a removal keep *; it is not offered twice', async () => {
    const writes: Row[] = [];
    render(<Host initial={{ ...quote, relatedLists: ['*', 'task'] }} writes={writes} />);
    expect(screen.getByTestId('related-lists-preview-side')).toHaveTextContent('Quote Line · Task · Approvals · Activity');
    fireEvent.click(within(screen.getByTestId('related-lists-row-task')).getByRole('button', { name: 'Move up' }));
    expect(lastLists(writes)).toEqual(['task', '*']);
    fireEvent.keyDown(screen.getByTestId('related-lists-add-select'), { key: 'ArrowDown' });
    const options = within(await screen.findByRole('listbox')).getAllByRole('option').map((o) => o.textContent);
    expect(options).not.toContain('Remaining lists (*)');
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove task' }));
    expect(lastLists(writes)).toEqual(['*']);
  });
});
