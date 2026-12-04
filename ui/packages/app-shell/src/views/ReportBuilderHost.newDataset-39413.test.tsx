// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39413 — the new-report builder's data source for an app whose
 * objects no dataset reads yet (ruling record 7408596103):
 *
 *  - the app's datasets lead the source picker;
 *  - while no dataset reads one of the app's objects, the builder explains and
 *    offers New dataset on each of them, and the source picker does not open
 *    over that explanation; with an app dataset there is no explanation;
 *  - New dataset opens on its object, writes nothing until the author names
 *    the dataset, then saves and publishes it in the report's package and
 *    picks it for the report;
 *  - a refused publish takes the draft back and shows the server's reason.
 *
 * Real subjects: `ReportBuilderHost`, the real `ReportBuilder`, the
 * `reportSourceNewDataset` module and the real `NewDatasetDialog`. Fakes: the
 * metadata client (objects, datasets, the draft, publish and discard doors)
 * and the page's package pick.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';

const APP_PKG = 'com.example.repairs';

const REPAIR_ORDER = {
  name: 'repair_order',
  label: 'Repair order',
  _packageId: APP_PKG,
  fields: {
    name: { type: 'text', label: 'Name' },
    urgency: { type: 'select', label: 'Urgency', options: [{ value: 'high', label: 'High' }] },
    estimated_cost: { type: 'currency', label: 'Estimated cost' },
  },
};

const PLATFORM_DATASET = {
  name: 'task_metrics',
  label: 'Task Metrics',
  object: 'sys_task',
  _packageId: 'com.objectstack.platform',
  measures: [{ name: 'count', aggregate: 'count' }],
  dimensions: [],
};

const APP_DATASET = {
  name: 'repairs',
  label: 'Repairs',
  object: 'repair_order',
  _packageId: APP_PKG,
  measures: [{ name: 'count', aggregate: 'count' }],
  dimensions: [],
};

const world = vi.hoisted(() => ({
  datasets: [] as Array<Record<string, unknown>>,
  drafts: new Map<string, Record<string, unknown>>(),
  publishRefusal: null as Error | null,
}));

const client = vi.hoisted(() => {
  const c: Record<string, any> = {
    list: vi.fn(async (type: string) =>
      type === 'object'
        ? [REPAIR_ORDER, { name: 'sys_task', label: 'Task', isSystem: true }]
        : world.datasets,
    ),
    listDrafts: vi.fn(async () => [...world.drafts.values()]),
    get: vi.fn(async (type: string, name: string) => {
      if (type === 'object') return name === REPAIR_ORDER.name ? REPAIR_ORDER : null;
      return world.datasets.find((d) => d.name === name) ?? null;
    }),
    save: vi.fn(async (_type: string, name: string, body: Record<string, unknown>) => {
      world.drafts.set(name, body);
      return { version: 'v1' };
    }),
    publish: vi.fn(async (_type: string, name: string, options: { packageId?: string }) => {
      if (world.publishRefusal) throw world.publishRefusal;
      const body = world.drafts.get(name);
      world.drafts.delete(name);
      world.datasets = [...world.datasets, { ...body, _packageId: options.packageId }];
      return { success: true };
    }),
    reset: vi.fn(async (_type: string, name: string) => {
      world.drafts.delete(name);
      return {};
    }),
  };
  c.withPreviewDrafts = () => c;
  return c;
});
vi.mock('./metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => client }));

import { ReportBuilderHost } from './ReportBuilderHost';
import { appDatasetsFirst, appObjectsOf } from './reportSourceNewDataset';
import { t, tFormat } from './metadata-admin/i18n';
import type { DatasetCatalogEntry } from './metadata-admin/previews/useDatasetCatalog';
// The dialog's form reaches dynamic imports of `@objectstack/formula` and `@objectstack/lint`: their
// first load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/formula';
import '@objectstack/lint';

const NEW_REPORT = { name: '', label: '', type: 'summary' };
const PICKED_PKG = 'com.example.repairs';

function mount(pickPackage: () => Promise<string | null> = vi.fn(async () => PICKED_PKG)) {
  ComponentRegistry.register('chart', () => <div data-testid="chart-stub" />);
  const onSave = vi.fn(async (_report: Record<string, unknown>) => true);
  const dataSource = {
    getObjectSchema: vi.fn(async () => REPAIR_ORDER),
    queryDataset: vi.fn(async () => ({ rows: [{ count: 2 }], fields: [] })),
  };
  render(
    <ReportBuilderHost
      initial={NEW_REPORT}
      onSave={onSave}
      onClose={() => {}}
      dataSource={dataSource as never}
      newDataset={{ appPackageId: APP_PKG, pickPackage }}
    />,
  );
  return { onSave, pickPackage };
}

const hint = () => screen.queryByTestId('report-source-new-dataset-hint');

/** Open New dataset on the repair order, and the dialog it opens. */
async function openNewDataset() {
  fireEvent.click(await screen.findByTestId('report-source-new-dataset-repair_order'));
  return screen.findByRole('dialog', { name: t('engine.studio.interfaces.newDataset.title', 'en-US') });
}

/** Name the dataset in `dialog`, group by Urgency, and press Create. */
async function nameAndCreate(dialog: HTMLElement) {
  fireEvent.change(within(dialog).getByLabelText(t('engine.studio.interfaces.newDataset.nameLabel', 'en-US')), {
    target: { value: 'Repair orders' },
  });
  fireEvent.click(await within(dialog).findByRole('checkbox', { name: /^Urgency\b/ }));
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: t('engine.studio.interfaces.newDataset.publishSubmit', 'en-US') }));
  });
}

beforeEach(() => {
  world.datasets = [PLATFORM_DATASET];
  world.drafts = new Map();
  world.publishRefusal = null;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const entry = (d: Record<string, unknown>): DatasetCatalogEntry =>
  ({ name: d.name, label: d.label, object: d.object, packageId: d._packageId, measures: [], dimensions: [] }) as DatasetCatalogEntry;

describe('the app\'s datasets lead the source picker (objectstack#39413)', () => {
  it('its package\'s datasets and the ones reading its objects come first, each group in served order', () => {
    const other = entry({ name: 'other_on_repairs', object: 'repair_order', _packageId: 'com.example.other' });
    const ordered = appDatasetsFirst(
      [entry(PLATFORM_DATASET), other, entry(APP_DATASET)],
      APP_PKG,
      new Set(['repair_order']),
    );
    expect(ordered.map((d) => d.name)).toEqual(['other_on_repairs', 'repairs', 'task_metrics']);
    // CONTROL: with nothing of the app's, the catalog as served.
    expect(appDatasetsFirst([entry(PLATFORM_DATASET)], APP_PKG, new Set(['repair_order'])).map((d) => d.name)).toEqual([
      'task_metrics',
    ]);
  });

  it('the app\'s objects are its package\'s, the system objects left out', () => {
    expect(
      appObjectsOf(
        [
          { name: 'repair_order', packageId: APP_PKG },
          { name: 'sys_task', packageId: APP_PKG, isSystem: true },
          { name: 'account', packageId: 'com.example.crm' },
        ],
        APP_PKG,
      ).map((o) => o.name),
    ).toEqual(['repair_order']);
    expect(appObjectsOf([{ name: 'repair_order', packageId: APP_PKG }], null)).toEqual([]);
  });

  it('in the builder, the app\'s dataset is the first option the source picker offers', async () => {
    world.datasets = [PLATFORM_DATASET, APP_DATASET];
    mount();
    // No explanation: the source picker opens by itself on the new report.
    await waitFor(() => expect(screen.getAllByTestId(/^report-builder-source-option-/).length).toBe(2));
    expect(screen.getAllByTestId(/^report-builder-source-option-/).map((el) => el.dataset.testid)).toEqual([
      'report-builder-source-option-repairs',
      'report-builder-source-option-task_metrics',
    ]);
  });
});

describe('the explanation and New dataset (objectstack#39413)', () => {
  it('shows while no dataset reads one of the app\'s objects, with New dataset on each of them', async () => {
    mount();
    expect(await screen.findByTestId('report-source-new-dataset-hint')).toHaveTextContent(
      t('engine.studio.interfaces.newDataset.reportSourceHint', 'en-US'),
    );
    expect(screen.getByTestId('report-source-new-dataset-repair_order')).toHaveTextContent(
      tFormat('engine.studio.interfaces.newDataset.openOn', 'en-US', { object: 'Repair order' }),
    );
    // Only the app's own objects: never a system object.
    expect(screen.queryByTestId('report-source-new-dataset-sys_task')).toBeNull();
    // The source picker does not open over the explanation.
    expect(screen.queryAllByTestId(/^report-builder-source-option-/)).toHaveLength(0);
  });

  it('CONTROL: with a dataset reading the app\'s object there is no explanation and no New dataset', async () => {
    world.datasets = [PLATFORM_DATASET, APP_DATASET];
    mount();
    await waitFor(() => expect(screen.getAllByTestId(/^report-builder-source-option-/).length).toBe(2));
    expect(hint()).toBeNull();
    expect(screen.queryByTestId('report-source-new-dataset-repair_order')).toBeNull();
  });

  it('opens on its object, and writes nothing until the author names the dataset', async () => {
    const { pickPackage } = mount();
    const dialog = await openNewDataset();
    // Opened on the repair order: its fields are offered at once.
    expect(await within(dialog).findByRole('checkbox', { name: /^Urgency\b/ })).toBeInTheDocument();
    const create = within(dialog).getByRole('button', { name: t('engine.studio.interfaces.newDataset.publishSubmit', 'en-US') });
    expect(create).toBeDisabled();
    fireEvent.click(create);
    expect(pickPackage).not.toHaveBeenCalled();
    expect(client.save).not.toHaveBeenCalled();
    expect(client.publish).not.toHaveBeenCalled();
  });

  it('Create saves and publishes it in the report\'s package, then picks it for the report', async () => {
    const { onSave, pickPackage } = mount();
    const dialog = await openNewDataset();
    await nameAndCreate(dialog);

    expect(pickPackage).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(client.publish).toHaveBeenCalledTimes(1));
    expect(client.save).toHaveBeenCalledWith(
      'dataset',
      'repair_orders',
      expect.objectContaining({ name: 'repair_orders', label: 'Repair orders', object: 'repair_order' }),
      expect.objectContaining({ mode: 'draft', packageId: PICKED_PKG, ifNoneMatch: '*' }),
    );
    // The publish is pinned to the draft this write made, in the same package.
    expect(client.publish).toHaveBeenCalledWith('dataset', 'repair_orders', { packageId: PICKED_PKG, draftVersion: 'v1' });
    expect(client.reset).not.toHaveBeenCalled();

    // Picked for the report; the explanation goes once the dataset reads the app's object.
    await waitFor(() => expect(screen.getByTestId('report-builder-source-trigger')).toHaveTextContent('Repair orders'));
    await waitFor(() => expect(hint()).toBeNull());
    await waitFor(() => expect(screen.getByTestId('report-builder-save')).toBeEnabled());
    await act(async () => {
      fireEvent.click(screen.getByTestId('report-builder-save'));
    });
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ dataset: 'repair_orders' }));
  });

  it('a refused publish takes the draft back and shows the server\'s reason; nothing is picked', async () => {
    world.publishRefusal = Object.assign(new Error('Dataset member "urgency" names no field of repair_order.'), {
      status: 422,
    });
    mount();
    const dialog = await openNewDataset();
    await nameAndCreate(dialog);

    await waitFor(() => expect(client.reset).toHaveBeenCalledTimes(1));
    expect(client.reset).toHaveBeenCalledWith('dataset', 'repair_orders', {
      state: 'draft',
      ifMatch: 'v1',
      packageId: PICKED_PKG,
    });
    expect(world.drafts.size).toBe(0);
    expect(world.datasets.map((d) => d.name)).toEqual(['task_metrics']);
    expect(await within(dialog).findByText(/names no field of repair_order/)).toBeInTheDocument();
    // The dialog stays open on the refusal, and the report is still unbound.
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByTestId('report-builder-source-trigger')).not.toHaveTextContent('Repair orders');
  });

  it('a cancelled package ask writes nothing; a refused one says why in the dialog', async () => {
    const pickPackage = vi.fn(async (): Promise<string | null> => null);
    mount(pickPackage);
    const dialog = await openNewDataset();
    await nameAndCreate(dialog);
    expect(pickPackage).toHaveBeenCalledTimes(1);
    expect(client.save).not.toHaveBeenCalled();

    pickPackage.mockRejectedValueOnce(new Error('Reports cannot be created in this app.'));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: t('engine.studio.interfaces.newDataset.publishSubmit', 'en-US') }));
    });
    expect(await within(dialog).findByText('Reports cannot be created in this app.')).toBeInTheDocument();
    expect(client.save).not.toHaveBeenCalled();
  });
});
