// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46552 — the report builder gives a report its first reader
 * filter: the console host offers the dimensions the report panel offers, by
 * the panel's own function, and Save gets the report with the key.
 *
 * Real subjects: `ReportBuilderHost`, the real `ReportBuilder`, the dataset
 * hooks and `readerFilterDimensions`. Fakes: the metadata client (the catalog,
 * the dataset and its object) and the data source.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
// Reached through dynamic imports by the console sources under test: their first
// load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula';
import '@objectstack/formula/formula-return';

const DOCS = vi.hoisted(() => ({
  dataset: {
    invoice_lines: {
      name: 'invoice_lines',
      label: 'Invoice lines',
      object: 'invoice_line',
      dimensions: [
        { name: 'product', label: 'Product', field: 'product' },
        { name: 'keeper', label: 'Keeper', field: 'keeper' },
        { name: 'kind', label: 'Kind', field: 'kind' },
        { name: 'posted_on', label: 'Posted on', type: 'date', field: 'posted_on' },
        { name: 'line', label: 'Line', field: 'id' },
      ],
      measures: [{ name: 'lines', label: 'Lines', aggregate: 'count' }],
    },
  } as Record<string, Record<string, unknown>>,
  object: {
    invoice_line: {
      name: 'invoice_line',
      fields: {
        product: { type: 'lookup', label: 'Product', reference: 'product' },
        keeper: { type: 'user', label: 'Keeper' },
        kind: { type: 'select', label: 'Kind' },
        posted_on: { type: 'date', label: 'Posted on' },
      },
    },
  } as Record<string, Record<string, unknown>>,
}));

const client = vi.hoisted(() => {
  const read = async (type: string, name: string) => (DOCS as Record<string, Record<string, unknown>>)[type]?.[name] ?? null;
  const c: Record<string, any> = {
    list: vi.fn(async (type: string) => Object.values((DOCS as Record<string, Record<string, unknown>>)[type] ?? {})),
    get: vi.fn(read),
  };
  c.withPreviewDrafts = () => c;
  return c;
});
vi.mock('./metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => client }));

import { ReportBuilderHost } from './ReportBuilderHost';

const REPORT = {
  name: 'lines',
  label: 'Lines',
  type: 'summary',
  dataset: 'invoice_lines',
  values: ['lines'],
  chart: { type: 'metric', xAxis: '', yAxis: 'lines' },
};

function mount(initial: Record<string, unknown>) {
  ComponentRegistry.register('chart', () => <div data-testid="chart-stub" />);
  const onSave = vi.fn(async (_report: Record<string, unknown>) => true);
  const dataSource = {
    getObjectSchema: vi.fn(async (name: string) => DOCS.object[name]),
    find: vi.fn(async () => ({ data: [], total: 0 })),
    queryDataset: vi.fn(async () => ({ rows: [{ lines: 3 }], fields: [] })),
  };
  render(<ReportBuilderHost initial={initial} onSave={onSave} onClose={() => {}} dataSource={dataSource as never} />);
  return onSave;
}

const openPicker = async () => {
  const trigger = await screen.findByTestId('report-builder-reader-filter-add');
  await waitFor(() => expect(trigger).toBeEnabled());
  fireEvent.keyDown(trigger, { key: 'Enter' });
};
const save = () => act(async () => { fireEvent.click(screen.getByTestId('report-builder-save')); });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('reader filters in the report builder (objectstack#46552)', () => {
  it('offers the dimensions that point to records, and saves the first one picked', async () => {
    const onSave = mount(REPORT);
    await openPicker();
    // The field types arrive with the object: a choice, a date and the record's own id are not offered.
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Product', 'Keeper']));
    fireEvent.click(screen.getByTestId('report-builder-reader-filter-option-product'));
    expect(screen.getByTestId('report-builder-reader-filter-product')).toHaveTextContent('Product');
    await save();
    expect(onSave.mock.calls[0][0]).toEqual({ ...REPORT, userFilters: { dimensions: ['product'] } });
  });

  it('offers nothing until the field types are read', async () => {
    let answer = () => {};
    const read = client.get.getMockImplementation()!;
    client.get.mockImplementation(async (type: string, name: string) => {
      if (type === 'object') await new Promise<void>((r) => { answer = r; });
      return read(type, name);
    });
    mount(REPORT);
    const trigger = await screen.findByTestId('report-builder-reader-filter-add');
    await waitFor(() => expect(client.get).toHaveBeenCalledWith('object', 'invoice_line'));
    expect(trigger).toBeDisabled();
    await act(async () => { answer(); });
    await waitFor(() => expect(trigger).toBeEnabled());
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Product', 'Keeper']);
    client.get.mockImplementation(read);
  });

  it('opens a report that has some with them listed, and saves no key once the last one is gone', async () => {
    const onSave = mount({ ...REPORT, userFilters: { dimensions: ['product'] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Remove this filter Product' }));
    await save();
    expect(onSave.mock.calls[0][0]).toEqual(REPORT);
  });
});
