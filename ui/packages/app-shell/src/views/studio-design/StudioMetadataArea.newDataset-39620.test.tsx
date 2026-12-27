// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39620 — Studio's All-metadata area provides the dataset
 * authoring context (objectstack#27518's New dataset), so a dashboard widget
 * selected on a writable package's item page offers New dataset, saving the
 * draft in that package. A read-only package offers none, and neither does a
 * Setup-side host (the same page with no area around it).
 *
 * The item page is a stub drawing the real widget inspector on a widget
 * selection, as the generic item page does for a dashboard: what is under test
 * is the AREA's provider. The inspector's own entry is pinned in
 * `datasetCreate.test.tsx`.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';

const WRITABLE = 'com.example.crm';
const READ_ONLY = 'com.vendor.hr';

let datasets: Array<Record<string, unknown>>;
let objects: Array<Record<string, unknown>>;
const WORK_ORDER = {
  name: 'crm_work_order',
  label: 'Work Order',
  fields: {
    name: { type: 'text', label: 'Name' },
    status: { type: 'select', label: 'Status', options: [{ value: 'new', label: 'New' }] },
  },
};

const mockClient = {
  list: vi.fn(async (type: string) => (type === 'object' ? objects : datasets)),
  listDrafts: vi.fn(async () => [] as unknown[]),
  get: vi.fn(async (type: string, name: string) => (type === 'object' && name === WORK_ORDER.name ? WORK_ORDER : null)),
  save: vi.fn(async () => ({})),
  withPreviewDrafts: vi.fn(() => mockClient),
};

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return { ...mod, useMetadataClient: () => mockClient };
});

/** The generic item page, as it draws a dashboard with a widget selected. */
function WidgetItemPage() {
  return (
    <DashboardWidgetInspector
      type="dashboard"
      name="ops"
      locale="en-US"
      readOnly={false}
      draft={{ widgets: [{ id: 'w1', type: 'bar', title: 'Hours' }] }}
      selection={{ kind: 'widget', id: 'w1' }}
      onPatch={vi.fn()}
      onClearSelection={vi.fn()}
    />
  );
}

vi.mock('../metadata-admin/index.js', () => ({
  MetadataDirectoryPage: () => <div />,
  MetadataDiagnosticsPage: () => <div />,
  MetadataResourceListPage: () => <div />,
  MetadataResourceEditPage: () => <WidgetItemPage />,
  MetadataResourceHistoryPage: () => <div />,
}));

let listed: Map<string, { id: string; name: string; writable: boolean; manifest: Record<string, unknown> }>;
vi.mock('./packageSummaryRead.js', () => ({
  fetchListedPackageSummaries: vi.fn(async () => listed),
}));

import { StudioMetadataArea } from './StudioMetadataArea';
import { DashboardWidgetInspector } from '../metadata-admin/inspectors/DashboardWidgetInspector';
import { t } from '../metadata-admin/i18n';
// The source under test reaches dynamic imports of `@objectstack/formula`, `@objectstack/lint`; their first
// load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/formula';
import '@objectstack/lint';

beforeEach(() => {
  datasets = [{ name: 'sys_login_metrics', label: 'Logins', object: 'sys_user', measures: [], dimensions: [] }];
  objects = [{ name: WORK_ORDER.name, label: WORK_ORDER.label, _packageId: WRITABLE, _draft: true }];
  listed = new Map([
    [WRITABLE, { id: WRITABLE, name: 'CRM', writable: true, manifest: {} }],
    [READ_ONLY, { id: READ_ONLY, name: 'HR', writable: false, manifest: { scope: 'installed' } }],
  ]);
  vi.clearAllMocks();
});
afterEach(cleanup);

/**
 * A dashboard's item page in the area. `?review=1` (the Changes drawer's
 * link) keeps the item page instead of opening the dashboard in its app.
 */
function mountArea(packageId: string, onDraftSaved = vi.fn()) {
  const root = `/studio/${packageId}/metadata`;
  return render(
    <MemoryRouter initialEntries={[`${root}/dashboard/ops?package=${packageId}&review=1`]}>
      <Routes>
        <Route path={`${root}/*`} element={<StudioMetadataArea packageId={packageId} onDraftSaved={onDraftSaved} />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('New dataset on a Studio-hosted widget inspector (objectstack#39620)', () => {
  it('a writable package: a widget selection offers New dataset, and its draft is saved in that package', async () => {
    const onDraftSaved = vi.fn();
    mountArea(WRITABLE, onDraftSaved);
    fireEvent.click(await screen.findByTestId('widget-new-dataset-open'));
    const dialog = await screen.findByRole('dialog', { name: t('engine.studio.interfaces.newDataset.title', 'en-US') });
    fireEvent.change(within(dialog).getByLabelText(t('engine.studio.interfaces.newDataset.nameLabel', 'en-US')), {
      target: { value: 'Work orders' },
    });
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: /^Status\b/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: t('engine.studio.createDraft', 'en-US') }));
    await waitFor(() => expect(mockClient.save).toHaveBeenCalledTimes(1));
    expect(mockClient.save).toHaveBeenCalledWith(
      'dataset',
      'work_orders',
      expect.objectContaining({ object: WORK_ORDER.name }),
      expect.objectContaining({ mode: 'draft', packageId: WRITABLE }),
    );
    await waitFor(() => expect(onDraftSaved).toHaveBeenCalledWith({ type: 'dataset', name: 'work_orders' }));
  });

  it('a read-only package: the widget inspector draws, with no New dataset', async () => {
    mountArea(READ_ONLY);
    await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('dataset'));
    expect(screen.queryByTestId('widget-new-dataset-open')).toBeNull();
    expect(mockClient.withPreviewDrafts).not.toHaveBeenCalled();
  });

  it('a Setup-side host (the same page, no area around it): no New dataset', async () => {
    render(
      <MemoryRouter initialEntries={['/setup/metadata/dashboard/ops']}>
        <WidgetItemPage />
      </MemoryRouter>,
    );
    await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('dataset'));
    expect(screen.queryByTestId('widget-new-dataset-open')).toBeNull();
    expect(mockClient.withPreviewDrafts).not.toHaveBeenCalled();
  });
});
