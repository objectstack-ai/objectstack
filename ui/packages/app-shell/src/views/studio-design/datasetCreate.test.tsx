// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#27518 — Studio's New dataset, beside the dashboard widget
 * inspector's dataset picker. (The New report dialog's picker,
 * `ReportCreateFields`, retired with the Interfaces pillar, objectstack#36502.)
 *
 *  - what the dialog writes, judged by the spec (`buildDatasetSkeleton`);
 *  - the picker entry, and the empty-state line's condition: no dataset reads
 *    one of this package's objects, whatever else the catalog holds;
 *  - the post-create selection: the draft is saved in this package through
 *    the draft door, the catalog is read again, and the picker binds it;
 *  - objectstack#39630, the app's design mode: the entry saves and publishes
 *    at once in the package its context picks.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DatasetSchema } from '@objectstack/spec/ui';

const PKG = 'field_service';

let datasets: Array<Record<string, unknown>>;
let objects: Array<Record<string, unknown>>;
const WORK_ORDER = {
  name: 'fs_work_order',
  label: 'Work Order',
  fields: {
    name: { type: 'text', label: 'Name' },
    status: { type: 'select', label: 'Status', options: [{ value: 'new', label: 'New Request' }] },
    estimated_hours: { type: 'number', label: 'Estimated Hours' },
    site: { type: 'lookup', label: 'Site', reference: 'fs_site' },
    organization_id: { type: 'text', system: true, hidden: true },
  },
};

const mockClient = {
  list: vi.fn(async (type: string) => (type === 'object' ? objects : datasets)),
  listDrafts: vi.fn(async () => [] as unknown[]),
  get: vi.fn(async (type: string, name: string) =>
    type === 'object' && name === WORK_ORDER.name ? WORK_ORDER : null,
  ),
  save: vi.fn(async (_type: string, _name: string, body: Record<string, unknown>) => {
    // The draft-overlaid list serves the draft from now on, as the server does.
    datasets = [...datasets, { ...body, _packageId: PKG, _draft: true }];
    return { version: 'v1' };
  }),
  // objectstack#39630 — the design mode's write publishes the draft at once, and takes it back when refused.
  publish: vi.fn(async (): Promise<unknown> => ({})),
  reset: vi.fn(async (): Promise<unknown> => ({})),
  withPreviewDrafts: vi.fn(() => mockClient),
};

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return { ...mod, useMetadataClient: () => mockClient };
});

import {
  buildDatasetSkeleton,
  datasetCandidateFields,
  DatasetPublishAuthoringContext,
  StudioDatasetAuthoringContext,
} from './datasetCreate';
import { DashboardWidgetInspector } from '../metadata-admin/inspectors/DashboardWidgetInspector';
import type { ObjectFieldInfo } from '../metadata-admin/previews/useObjectFields';
import { t } from '../metadata-admin/i18n';
// The source under test reaches dynamic imports of these modules; their first load is
// paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

const PLATFORM_DATASET = {
  name: 'sys_login_metrics',
  label: 'Logins',
  object: 'sys_user',
  measures: [{ name: 'count', aggregate: 'count' }],
  dimensions: [],
};

beforeEach(() => {
  datasets = [PLATFORM_DATASET];
  objects = [
    { name: WORK_ORDER.name, label: WORK_ORDER.label, _packageId: PKG, _draft: true },
    { name: 'sys_user', label: 'User', isSystem: true },
  ];
  vi.clearAllMocks();
});
afterEach(cleanup);

const FIELDS: ObjectFieldInfo[] = [
  { name: 'name', label: 'Name', type: 'text', hidden: false },
  { name: 'status', label: 'Status', type: 'select', hidden: false },
  { name: 'site', label: 'site', type: 'lookup', hidden: false },
  { name: 'estimated_hours', label: 'Estimated Hours', type: 'number', hidden: false },
  { name: 'count', label: 'Count', type: 'number', hidden: false },
  { name: '__search', label: '__search', type: 'select', hidden: true, system: true },
];

describe('what New dataset writes (objectstack#27518)', () => {
  it('the create seed, the author identity and object, a dimension per group-by field and a sum per total', () => {
    const { groupBy, totals } = datasetCandidateFields(FIELDS);
    expect(groupBy.map((f) => f.name)).toEqual(['status', 'site']);
    expect(totals.map((f) => f.name)).toEqual(['estimated_hours', 'count']);

    const body = buildDatasetSkeleton('work_orders', 'Work orders', 'fs_work_order', groupBy, totals);
    expect(body).toEqual({
      name: 'work_orders',
      label: 'Work orders',
      object: 'fs_work_order',
      dimensions: [
        { name: 'status', label: 'Status', field: 'status', type: 'string' },
        // A field with no label of its own writes none.
        { name: 'site', field: 'site', type: 'lookup' },
      ],
      measures: [
        // The seed's own count, label-less so the renderer names it.
        { name: 'count', aggregate: 'count' },
        { name: 'estimated_hours', label: 'Estimated Hours', aggregate: 'sum', field: 'estimated_hours' },
        // A measure name the seed holds is suffixed: names are unique.
        { name: 'count_sum', label: 'Count', aggregate: 'sum', field: 'count' },
      ],
    });
    expect(DatasetSchema.safeParse(body).success).toBe(true);
  });

  it('a date or datetime field is offered and grouped by month (objectstack#44779)', () => {
    const { groupBy } = datasetCandidateFields([
      { name: 'due_date', label: 'Due Date', type: 'date', hidden: false },
      { name: 'visited_at', label: 'Visited At', type: 'datetime', hidden: false },
      { name: 'created_at', label: 'Created At', type: 'datetime', hidden: false, system: true },
      // The one hiding rule the dialog has: a system column that is also hidden.
      { name: 'stamped_at', label: 'Stamped At', type: 'datetime', hidden: true, system: true },
      { name: 'opens', label: 'Opens', type: 'time', hidden: false },
    ]);
    expect(groupBy.map((f) => f.name)).toEqual(['due_date', 'visited_at', 'created_at']);

    const body = buildDatasetSkeleton('work_orders', 'Work orders', 'fs_work_order', groupBy.slice(0, 2), []);
    expect(body.dimensions).toEqual([
      { name: 'due_date', label: 'Due Date', field: 'due_date', type: 'date', dateGranularity: 'month' },
      { name: 'visited_at', label: 'Visited At', field: 'visited_at', type: 'date', dateGranularity: 'month' },
    ]);
    expect(DatasetSchema.safeParse(body).success).toBe(true);
  });

  it('with no field picked it is a count over the object, and the spec takes it', () => {
    const body = buildDatasetSkeleton('work_orders', 'Work orders', 'fs_work_order', [], []);
    expect(body.dimensions).toEqual([]);
    expect(body.measures).toEqual([{ name: 'count', aggregate: 'count' }]);
    expect(DatasetSchema.safeParse(body).success).toBe(true);
  });

  it('CONTROL: the spec refuses a dataset with no object, which is why the dialog asks for one', () => {
    const { object: _object, ...noObject } = buildDatasetSkeleton('work_orders', 'Work orders', 'fs_work_order', [], []);
    expect(DatasetSchema.safeParse(noObject).success).toBe(false);
  });
});

const authoring = { packageId: PKG, onDraftSaved: vi.fn() };

/** Open New dataset from `entry`, name it, group by Status, and save. */
async function createWorkOrders(entry: string) {
  fireEvent.click(await screen.findByTestId(`${entry}-open`));
  const dialog = await screen.findByRole('dialog', { name: t('engine.studio.interfaces.newDataset.title', 'en-US') });
  fireEvent.change(within(dialog).getByLabelText(t('engine.studio.interfaces.newDataset.nameLabel', 'en-US')), {
    target: { value: 'Work orders' },
  });
  // The package's one object is preselected; its draft fields are offered.
  fireEvent.click(await within(dialog).findByRole('checkbox', { name: /^Status\b/ }));
  fireEvent.click(within(dialog).getByRole('button', { name: t('engine.studio.createDraft', 'en-US') }));
  await waitFor(() => expect(mockClient.save).toHaveBeenCalledTimes(1));
}

describe('the widget inspector\'s New dataset entry (objectstack#27518)', () => {
  function renderWidget(onPatch: (patch: Record<string, unknown>) => void, inStudio: boolean) {
    const inspector = (
      <DashboardWidgetInspector
        type="dashboard"
        name="ops"
        locale="en-US"
        readOnly={false}
        draft={{ widgets: [{ id: 'w1', type: 'bar', title: 'Hours' }] }}
        selection={{ kind: 'widget', id: 'w1' }}
        onPatch={onPatch}
        onClearSelection={vi.fn()}
      />
    );
    return render(
      <MemoryRouter initialEntries={[`/studio/${PKG}`]}>
        {inStudio ? (
          <StudioDatasetAuthoringContext.Provider value={authoring}>{inspector}</StudioDatasetAuthoringContext.Provider>
        ) : (
          inspector
        )}
      </MemoryRouter>,
    );
  }

  it('creates a dataset in the package and binds the widget to it', async () => {
    const onPatch = vi.fn();
    renderWidget(onPatch, true);
    expect(await screen.findByTestId('widget-new-dataset-hint')).toBeInTheDocument();
    await createWorkOrders('widget-new-dataset');
    await waitFor(() =>
      expect(onPatch).toHaveBeenCalledWith({ widgets: [{ id: 'w1', type: 'bar', title: 'Hours', dataset: 'work_orders' }] }),
    );
  });

  it('outside the Studio there is no entry, and the catalog is the published one', async () => {
    renderWidget(vi.fn(), false);
    await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('dataset'));
    expect(screen.queryByTestId('widget-new-dataset-open')).toBeNull();
    expect(mockClient.withPreviewDrafts).not.toHaveBeenCalled();
  });
});

describe('the widget inspector\'s New dataset in the app\'s design mode (objectstack#39630)', () => {
  function renderWidget(
    onPatch: (patch: Record<string, unknown>) => void,
    pickPackage: () => Promise<string | null>,
    packageId: string = PKG,
  ) {
    return render(
      <MemoryRouter initialEntries={['/apps/field_service/dashboard/ops']}>
        <DatasetPublishAuthoringContext.Provider value={{ packageId, pickPackage }}>
          <DashboardWidgetInspector
            type="dashboard"
            name="ops"
            locale="en-US"
            readOnly={false}
            draft={{ widgets: [{ id: 'w1', type: 'bar', title: 'Hours' }] }}
            selection={{ kind: 'widget', id: 'w1' }}
            onPatch={onPatch}
            onClearSelection={vi.fn()}
          />
        </DatasetPublishAuthoringContext.Provider>
      </MemoryRouter>,
    );
  }

  /** Open New dataset, name it, group by Status, and press Create. */
  async function createLive() {
    fireEvent.click(await screen.findByTestId('widget-new-dataset-open'));
    const dialog = await screen.findByRole('dialog', { name: t('engine.studio.interfaces.newDataset.publishTitle', 'en-US') });
    expect(dialog).toHaveTextContent(t('engine.studio.interfaces.newDataset.publishWidgetDescription', 'en-US'));
    fireEvent.change(within(dialog).getByLabelText(t('engine.studio.interfaces.newDataset.nameLabel', 'en-US')), {
      target: { value: 'Work orders' },
    });
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: /^Status\b/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: t('engine.studio.createLive', 'en-US') }));
    return dialog;
  }

  it('Create saves and publishes in the picked package and binds the widget', async () => {
    const onPatch = vi.fn();
    const pickPackage = vi.fn(async () => 'field_service.custom');
    renderWidget(onPatch, pickPackage);
    // The app's words: no package is named in the app.
    expect(await screen.findByTestId('widget-new-dataset-hint')).toHaveTextContent(
      t('engine.studio.interfaces.newDataset.noAppDatasets', 'en-US'),
    );
    await createLive();
    await waitFor(() =>
      expect(onPatch).toHaveBeenCalledWith({
        // objectstack#43577: the card had no picks, so it also gets the group-by
        // the author ticked and the dataset's row count, and draws at once.
        widgets: [
          { id: 'w1', type: 'bar', title: 'Hours', dataset: 'work_orders', dimensions: ['status'], values: ['count'] },
        ],
      }),
    );
    expect(pickPackage).toHaveBeenCalledTimes(1);
    expect(mockClient.save).toHaveBeenCalledWith(
      'dataset',
      'work_orders',
      expect.objectContaining({ object: 'fs_work_order' }),
      expect.objectContaining({ mode: 'draft', packageId: 'field_service.custom', ifNoneMatch: '*' }),
    );
    expect(mockClient.publish).toHaveBeenCalledWith('dataset', 'work_orders', {
      packageId: 'field_service.custom',
      draftVersion: 'v1',
    });
  });

  it('a refused publish takes the draft back, shows the server\'s reason, and binds nothing', async () => {
    mockClient.publish.mockRejectedValueOnce(Object.assign(new Error('Dataset "work_orders" is refused by the server (39630).'), { status: 422 }));
    const onPatch = vi.fn();
    renderWidget(onPatch, vi.fn(async () => PKG));
    const dialog = await createLive();
    expect(await within(dialog).findByText(/refused by the server \(39630\)/)).toBeInTheDocument();
    expect(mockClient.reset).toHaveBeenCalledWith('dataset', 'work_orders', { state: 'draft', ifMatch: 'v1', packageId: PKG });
    expect(onPatch).not.toHaveBeenCalled();
  });

  it('a dashboard owned by an app\'s customization pair reads the app\'s objects from its base: the hint goes once a dataset reads one', async () => {
    const BASE = 'com.example.fs';
    objects = [
      { name: WORK_ORDER.name, label: WORK_ORDER.label, _packageId: BASE },
      { name: 'sys_user', label: 'User', isSystem: true },
    ];
    renderWidget(vi.fn(), vi.fn(async () => `${BASE}.custom`), `${BASE}.custom`);
    // No dataset reads the base's object yet: the hint shows, and the dialog opens on that object.
    expect(await screen.findByTestId('widget-new-dataset-hint')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('widget-new-dataset-open'));
    const dialog = await screen.findByRole('dialog', { name: t('engine.studio.interfaces.newDataset.publishTitle', 'en-US') });
    expect(await within(dialog).findByRole('checkbox', { name: /^Status\b/ })).toBeInTheDocument();
    cleanup();

    // A dataset in the pair reading the base's object: no hint.
    datasets = [PLATFORM_DATASET, { name: 'work_orders', object: WORK_ORDER.name, _packageId: `${BASE}.custom`, measures: [{ name: 'count', aggregate: 'count' }], dimensions: [] }];
    renderWidget(vi.fn(), vi.fn(async () => `${BASE}.custom`), `${BASE}.custom`);
    // Both reads answered, and their answers rendered, before the hint is judged.
    await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('object'));
    await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('dataset'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.queryByTestId('widget-new-dataset-hint')).toBeNull();
  });

  it('a read-only panel offers no entry', async () => {
    render(
      <MemoryRouter>
        <DatasetPublishAuthoringContext.Provider value={{ packageId: PKG, pickPackage: vi.fn(async () => PKG) }}>
          <DashboardWidgetInspector
            type="dashboard"
            name="ops"
            locale="en-US"
            readOnly
            draft={{ widgets: [{ id: 'w1', type: 'bar', title: 'Hours' }] }}
            selection={{ kind: 'widget', id: 'w1' }}
            onPatch={vi.fn()}
            onClearSelection={vi.fn()}
          />
        </DatasetPublishAuthoringContext.Provider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(mockClient.list).toHaveBeenCalledWith('dataset'));
    expect(screen.queryByTestId('widget-new-dataset-open')).toBeNull();
  });
});

/**
 * objectstack#40125 — New dataset states it is a create: both of its writes
 * send `createOnly: true` beside the first-write pin, and the door's refusal
 * of a name the package already holds (published or as a draft the dialog's
 * own list check did not see) is said in the dialog's taken-name sentence,
 * with nothing published and nothing bound.
 */
describe('New dataset is a create: createOnly, and the door\'s refusal (objectstack#40125)', () => {
  const taken = () =>
    Object.assign(new Error('dataset/work_orders: this save is a create (createOnly), but the name is held'), {
      status: 409,
      code: 'METADATA_CONFLICT',
    });
  const sentence = () => t('engine.studio.interfaces.newDataset.taken', 'en-US').replace('{name}', 'work_orders');

  function renderInspector(onPatch: (patch: Record<string, unknown>) => void, wrap: (node: React.ReactElement) => React.ReactElement) {
    return render(
      <MemoryRouter initialEntries={[`/studio/${PKG}`]}>
        {wrap(
          <DashboardWidgetInspector
            type="dashboard"
            name="ops"
            locale="en-US"
            readOnly={false}
            draft={{ widgets: [{ id: 'w1', type: 'bar', title: 'Hours' }] }}
            selection={{ kind: 'widget', id: 'w1' }}
            onPatch={onPatch}
            onClearSelection={vi.fn()}
          />,
        )}
      </MemoryRouter>,
    );
  }

  it('the Studio draft: sent with createOnly, and refused in the taken-name sentence', async () => {
    mockClient.save.mockRejectedValueOnce(taken());
    const onPatch = vi.fn();
    renderInspector(onPatch, (node) => (
      <StudioDatasetAuthoringContext.Provider value={authoring}>{node}</StudioDatasetAuthoringContext.Provider>
    ));
    await createWorkOrders('widget-new-dataset');
    expect(mockClient.save).toHaveBeenCalledWith(
      'dataset',
      'work_orders',
      expect.anything(),
      expect.objectContaining({ mode: 'draft', packageId: PKG, ifNoneMatch: '*', createOnly: true }),
    );
    expect(await screen.findByText(sentence())).toBeInTheDocument();
    expect(onPatch).not.toHaveBeenCalled();
  });

  it('the design mode\'s save-and-publish: sent with createOnly, refused in the taken-name sentence, nothing published', async () => {
    mockClient.save.mockRejectedValueOnce(taken());
    const onPatch = vi.fn();
    renderInspector(onPatch, (node) => (
      <DatasetPublishAuthoringContext.Provider value={{ packageId: PKG, pickPackage: vi.fn(async () => PKG) }}>
        {node}
      </DatasetPublishAuthoringContext.Provider>
    ));
    fireEvent.click(await screen.findByTestId('widget-new-dataset-open'));
    const dialog = await screen.findByRole('dialog', { name: t('engine.studio.interfaces.newDataset.publishTitle', 'en-US') });
    fireEvent.change(within(dialog).getByLabelText(t('engine.studio.interfaces.newDataset.nameLabel', 'en-US')), {
      target: { value: 'Work orders' },
    });
    // The package's one object is preselected once its fields are read.
    await within(dialog).findByRole('checkbox', { name: /^Status\b/ });
    fireEvent.click(within(dialog).getByRole('button', { name: t('engine.studio.createLive', 'en-US') }));
    expect(await within(dialog).findByText(sentence())).toBeInTheDocument();
    expect(mockClient.save).toHaveBeenCalledWith(
      'dataset',
      'work_orders',
      expect.anything(),
      expect.objectContaining({ mode: 'draft', packageId: PKG, ifNoneMatch: '*', createOnly: true }),
    );
    expect(mockClient.publish).not.toHaveBeenCalled();
    expect(mockClient.reset).not.toHaveBeenCalled();
    expect(onPatch).not.toHaveBeenCalled();
  });

  it('CONTROL: the publish\'s own 409 (its draft pin) is not read as a taken name', async () => {
    mockClient.publish.mockRejectedValueOnce(
      Object.assign(new Error('The draft changed since this save (40125 control).'), { status: 409, code: 'METADATA_CONFLICT' }),
    );
    renderInspector(vi.fn(), (node) => (
      <DatasetPublishAuthoringContext.Provider value={{ packageId: PKG, pickPackage: vi.fn(async () => PKG) }}>
        {node}
      </DatasetPublishAuthoringContext.Provider>
    ));
    fireEvent.click(await screen.findByTestId('widget-new-dataset-open'));
    const dialog = await screen.findByRole('dialog', { name: t('engine.studio.interfaces.newDataset.publishTitle', 'en-US') });
    fireEvent.change(within(dialog).getByLabelText(t('engine.studio.interfaces.newDataset.nameLabel', 'en-US')), {
      target: { value: 'Work orders' },
    });
    // The package's one object is preselected once its fields are read.
    await within(dialog).findByRole('checkbox', { name: /^Status\b/ });
    fireEvent.click(within(dialog).getByRole('button', { name: t('engine.studio.createLive', 'en-US') }));
    expect(await within(dialog).findByText(/40125 control/)).toBeInTheDocument();
    expect(within(dialog).queryByText(sentence())).toBeNull();
  });
});
