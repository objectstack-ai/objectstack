// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46446 — the report panel's reader filters: a list picked from the
 * bound dataset's dimensions, offering only the ones that point to records, so
 * an author never types a name the publish door refuses.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
// Pay these dynamic loads at collection, never inside a case's clocked window.
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { ReportDefaultInspector } from './ReportDefaultInspector';
import type { DatasetCatalogEntry } from '../previews/useDatasetCatalog';

afterEach(cleanup);

// One fetch double at MODULE scope, never torn down (as in
// `ReportDefaultInspector.test.tsx`).
vi.stubGlobal(
  'fetch',
  vi.fn(async () => new Response('null', { status: 404, headers: { 'content-type': 'application/json' } })),
);

const catalog: DatasetCatalogEntry[] = [
  {
    name: 'stock_ledger',
    label: 'Stock ledger',
    dimensions: [
      { name: 'item', label: 'Item', field: 'item', fieldType: 'lookup' },
      { name: 'warehouse', label: 'Warehouse', field: 'warehouse', fieldType: 'master_detail' },
      { name: 'item_group', label: 'Item group', field: 'item.item_group', fieldType: 'lookup' },
      { name: 'keeper', label: 'Keeper', field: 'keeper', fieldType: 'user' },
      { name: 'kind', label: 'Kind', field: 'kind', fieldType: 'select' },
      { name: 'posted_on', label: 'Posted on', field: 'posted_on', type: 'date', fieldType: 'date' },
      { name: 'entry', label: 'Entry', field: 'id' },
      { name: 'elsewhere', label: 'Elsewhere', field: 'vendor.country' },
    ],
    measures: [{ name: 'quantity', label: 'Quantity', aggregate: 'sum' }],
  },
];

const report = { name: 'stock', label: 'Stock', type: 'summary', dataset: 'stock_ledger', rows: ['item'], values: ['quantity'] };

function renderPanel(draft: Record<string, unknown>, readOnly = false) {
  const onPatch = vi.fn();
  render(
    <ReportDefaultInspector
      type="report"
      name="stock"
      locale="en-US"
      onSelectionChange={vi.fn()}
      datasetCatalogOverride={catalog}
      draft={{ ...report, ...draft }}
      onPatch={onPatch}
      readOnly={readOnly}
    />,
  );
  return onPatch;
}

/** The list's own box: its label, its rows and its add button. */
const list = () => screen.getByText('Reader filters').parentElement!.parentElement!;

describe('ReportDefaultInspector — reader filters', () => {
  it('offers the dimensions that point to records, and one whose field is not known here', () => {
    renderPanel({ rows: [], userFilters: { dimensions: ['keeper'] } });
    fireEvent.click(within(list()).getByText(/add field/i));
    for (const label of ['Item', 'Warehouse', 'Item group', 'Elsewhere']) {
      expect(screen.getByText(label), label).toBeInTheDocument();
    }
    for (const label of ['Kind', 'Posted on', 'Entry']) expect(screen.queryByText(label), label).not.toBeInTheDocument();
  });

  it('adds a dimension after the ones named, and starts the key on a report without it', () => {
    const onPatch = renderPanel({ userFilters: { dimensions: ['warehouse'] } });
    fireEvent.click(within(list()).getByText(/add field/i));
    fireEvent.click(screen.getByText('Item group'));
    expect(onPatch).toHaveBeenCalledWith({ userFilters: { dimensions: ['warehouse', 'item_group'] } });
    cleanup();

    const first = renderPanel({});
    expect(within(list()).getByText('Readers get no filter. Add one below.')).toBeInTheDocument();
    fireEvent.click(within(list()).getByText(/add field/i));
    fireEvent.click(screen.getByText('Warehouse'));
    expect(first).toHaveBeenCalledWith({ userFilters: { dimensions: ['warehouse'] } });
  });

  it('keeps what else the key holds', () => {
    const onPatch = renderPanel({ userFilters: { dimensions: ['warehouse', 'item_group'], later: true } });
    fireEvent.click(within(list()).getByRole('button', { name: 'Remove Item group' }));
    expect(onPatch).toHaveBeenLastCalledWith({ userFilters: { dimensions: ['warehouse'], later: true } });
  });

  it('removing the last one removes the key', () => {
    const onPatch = renderPanel({ userFilters: { dimensions: ['warehouse', 'item_group'] } });
    fireEvent.click(within(list()).getByRole('button', { name: 'Remove Item group' }));
    expect(onPatch).toHaveBeenLastCalledWith({ userFilters: { dimensions: ['warehouse'] } });
    cleanup();
    const last = renderPanel({ userFilters: { dimensions: ['warehouse'] } });
    fireEvent.click(within(list()).getByRole('button', { name: 'Remove Warehouse' }));
    expect(last.mock.calls).toStrictEqual([[{ userFilters: undefined }]]);
  });

  it('is the only control for the key, and a joined report has none', () => {
    renderPanel({ userFilters: { dimensions: ['warehouse'] } });
    // The spec form's own row for the key.
    expect(screen.queryByText('Reader Filters')).not.toBeInTheDocument();
    cleanup();
    renderPanel({ type: 'joined', dataset: undefined, blocks: [] });
    expect(screen.queryByText('Reader filters')).not.toBeInTheDocument();
    expect(screen.queryByText('Reader Filters')).not.toBeInTheDocument();
  });

  it('shows a name the dataset no longer has, so that it can be removed', () => {
    const onPatch = renderPanel({ userFilters: { dimensions: ['gone'] } });
    fireEvent.click(within(list()).getByRole('button', { name: 'Remove gone' }));
    expect(onPatch).toHaveBeenCalledWith({ userFilters: undefined });
  });
});
