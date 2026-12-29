/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#35992 — a fixture dashboard whose global `select` filter is bound
 * to a field holding several values (`labels`, a `multiselect`; `team_members`,
 * a `user` with `multiple: true`).
 *
 * The server refuses `=` / `$in` on such a field (the data door answers 400;
 * the dataset door answers 200 with no rows), and answers `$contains` with the
 * matching rows. So the dashboard reads the bound field's definition first
 * (the dataset's base object through `DataSource.getDataset`, then
 * `getObjectSchema`), HOLDS the widget's query until it has it, and sends
 * `$contains` per member, `$or` for any of several. A data source without
 * `getDataset` keeps `=` / `$in` and says so, naming the filter.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import type { DashboardComponentSchema } from '@object-ui/types';
// Side-effect imports at MODULE scope (ui/AGENTS.md flaky-test rule): the
// `provider: 'object'` table case draws `object-data-table`, registered here.
import '@object-ui/components';
import '../index';
import { DashboardRenderer } from '../DashboardRenderer';
import { resetFilterFieldFactsWarnings } from '../filterFieldFacts';

beforeEach(() => {
  resetFilterFieldFactsWarnings();
  // Best-effort metadata probes are not what these cases are about.
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '{}' })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  cleanup();
});

/** The fixture object: one multi-value select, one multi-value user, one single-value select. */
const PROJECT_SCHEMA = {
  name: 'project',
  fields: {
    name: { type: 'text', label: 'Name' },
    labels: {
      type: 'multiselect',
      label: 'Labels',
      options: [
        { value: 'frontend', label: 'Frontend' },
        { value: 'qa', label: 'QA' },
      ],
    },
    team_members: { type: 'user', label: 'Team Members', multiple: true },
    status: { type: 'select', label: 'Status' },
    budget: { type: 'currency', label: 'Budget' },
    due_on: { type: 'date', label: 'Due' },
    archived: { type: 'boolean', label: 'Archived' },
  },
};

/** The fixture dashboard: a global filter on `labels`, read by a dataset-bound widget. */
const fixtureDashboard = (
  defaultValue: string | undefined,
  extra: Partial<DashboardComponentSchema> = {},
): DashboardComponentSchema => ({
  type: 'dashboard',
  globalFilters: [
    {
      name: 'label',
      field: 'labels',
      type: 'select',
      options: [
        { value: 'frontend', label: 'Frontend' },
        { value: 'qa', label: 'QA' },
      ],
      ...(defaultValue === undefined ? {} : { defaultValue }),
    },
  ],
  widgets: [{ id: 'w1', type: 'bar', dataset: 'project_metrics', values: ['project_count'] }],
  ...extra,
});

const makeQueryDataset = () =>
  vi.fn(async (_dataset: string, _selection: unknown) => ({ rows: [{ project_count: 2 }], fields: [] }));

const runtimeFilters = (queryDataset: ReturnType<typeof makeQueryDataset>, dataset: string): unknown[] =>
  queryDataset.mock.calls
    .filter((c) => c[0] === dataset)
    .map((c) => (c[1] as { runtimeFilter?: unknown })?.runtimeFilter);

const makeSource = (overrides: Record<string, unknown> = {}) => ({
  queryDataset: makeQueryDataset(),
  getDataset: vi.fn(async (name: string) =>
    name === 'project_metrics' ? { name, label: 'Project Metrics', object: 'project' } : null,
  ),
  getObjectSchema: vi.fn(async (object: string) => (object === 'project' ? PROJECT_SCHEMA : null)),
  ...overrides,
});

describe('DashboardRenderer: a global filter bound to a multi-value field (objectstack#35992)', () => {
  it('sends $contains for the selected member, never = on the multi-value field', async () => {
    const source = makeSource();
    render(<DashboardRenderer schema={fixtureDashboard('frontend')} dataSource={source} />);

    await waitFor(() =>
      expect(runtimeFilters(source.queryDataset, 'project_metrics')).toContainEqual({
        labels: { $contains: 'frontend' },
      }),
    );
    // Held until the definition arrived: no query ever carried the refused `=`.
    expect(runtimeFilters(source.queryDataset, 'project_metrics')).not.toContainEqual({ labels: 'frontend' });
    expect(source.getDataset).toHaveBeenCalledWith('project_metrics', undefined);
    expect(source.getObjectSchema).toHaveBeenCalledWith('project');
  });

  it('holds the widget query, drawing a skeleton, until the field definition arrives', async () => {
    let answerDataset!: (value: unknown) => void;
    const source = makeSource({
      getDataset: vi.fn(() => new Promise((resolve) => { answerDataset = resolve; })),
    });
    render(<DashboardRenderer schema={fixtureDashboard('frontend')} dataSource={source} />);

    expect(await screen.findByTestId('dashboard-widget-filter-pending')).toBeInTheDocument();
    expect(source.queryDataset).not.toHaveBeenCalled();

    await act(async () => {
      answerDataset({ name: 'project_metrics', label: 'Project Metrics', object: 'project' });
    });
    await waitFor(() =>
      expect(runtimeFilters(source.queryDataset, 'project_metrics')).toEqual([{ labels: { $contains: 'frontend' } }]),
    );
    expect(screen.queryByTestId('dashboard-widget-filter-pending')).not.toBeInTheDocument();
  });

  it('lowers a lookup filter on a multi-value user field to $contains', async () => {
    const source = makeSource();
    const schema = fixtureDashboard(undefined, {
      globalFilters: [{ name: 'member', field: 'team_members', type: 'lookup', defaultValue: 'usr_1' }],
    });
    render(<DashboardRenderer schema={schema} dataSource={source} />);
    await waitFor(() =>
      expect(runtimeFilters(source.queryDataset, 'project_metrics')).toEqual([{ team_members: { $contains: 'usr_1' } }]),
    );
  });

  it('holds nothing while the filter has no value', async () => {
    const source = makeSource({ getDataset: vi.fn(() => new Promise(() => {})) });
    render(<DashboardRenderer schema={fixtureDashboard(undefined)} dataSource={source} />);
    await waitFor(() => expect(runtimeFilters(source.queryDataset, 'project_metrics')).toEqual([undefined]));
    expect(screen.queryByTestId('dashboard-widget-filter-pending')).not.toBeInTheDocument();
  });

  it('keeps a single-value field on =', async () => {
    const source = makeSource();
    const schema = fixtureDashboard(undefined, {
      globalFilters: [
        { name: 'state', field: 'status', type: 'select', options: [{ value: 'open', label: 'Open' }], defaultValue: 'open' },
      ],
    });
    render(<DashboardRenderer schema={schema} dataSource={source} />);
    await waitFor(() => expect(runtimeFilters(source.queryDataset, 'project_metrics')).toContainEqual({ status: 'open' }));
  });

  it('a data source without getDataset keeps = and warns, naming the filter', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const source = makeSource({ getDataset: undefined });
    render(<DashboardRenderer schema={fixtureDashboard('frontend')} dataSource={source} />);

    await waitFor(() =>
      expect(runtimeFilters(source.queryDataset, 'project_metrics')).toContainEqual({ labels: 'frontend' }),
    );
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('"label"'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('getDataset');
    expect(lines[0]).toContain('"project_metrics"');
    expect(source.getObjectSchema).not.toHaveBeenCalled();
  });

  it('a dataset the server does not serve keeps = and warns, naming the filter', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const source = makeSource({ getDataset: vi.fn(async () => null) });
    render(<DashboardRenderer schema={fixtureDashboard('frontend')} dataSource={source} />);

    await waitFor(() =>
      expect(runtimeFilters(source.queryDataset, 'project_metrics')).toContainEqual({ labels: 'frontend' }),
    );
    expect(warn.mock.calls.map((c) => String(c[0])).some((l) => l.includes('"label"'))).toBe(true);
  });

  it('a provider: object table lowers the same filter against its own object', async () => {
    const find = vi.fn(async (_object: string, _query?: unknown) => ({ data: [{ id: '1', name: 'Apollo' }], total: 1 }));
    const source = { ...makeSource(), find, findOne: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() };
    const schema = fixtureDashboard('frontend', {
      widgets: [
        {
          id: 't1',
          type: 'table',
          options: { data: { provider: 'object', object: 'project' }, columns: [{ accessorKey: 'name', header: 'Name' }] },
        },
      ],
    });
    render(<DashboardRenderer schema={schema} dataSource={source} />);

    await waitFor(() =>
      expect(find.mock.calls.map((c) => (c[1] as { $filter?: unknown })?.$filter)).toContainEqual({
        labels: { $contains: 'frontend' },
      }),
    );
    expect(find.mock.calls.map((c) => (c[1] as { $filter?: unknown })?.$filter)).not.toContainEqual({ labels: 'frontend' });
    expect(source.getDataset).not.toHaveBeenCalled();
  });
});

/**
 * objectstack#43067 — a global filter that declares no `type` takes its control
 * and its lowering from the field it is bound to.
 */
describe('DashboardRenderer: a global filter that declares no type (objectstack#43067)', () => {
  const untyped = (
    filter: { field: string; defaultValue?: string | number },
    widgets?: DashboardComponentSchema['widgets'],
  ) => fixtureDashboard(undefined, { globalFilters: [{ name: 'f', ...filter }], ...(widgets ? { widgets } : {}) });

  it('on a number field draws a number input and sends the number', async () => {
    // The edit goes to a SETTLED control. Answered outside `act`, the field
    // definition mounts the input in one task and runs its effects in a later
    // one, so an edit fired the moment `findByTestId` sees the node can land
    // in between, and the input's mount effect resets the draft: the blur then
    // commits nothing. No person types into a control in the task it appears
    // in. So the definition is answered inside `act`, which returns only once
    // the control is drawn and its effects have run.
    let answerDataset!: (value: unknown) => void;
    const source = makeSource({
      getDataset: vi.fn(() => new Promise((resolve) => { answerDataset = resolve; })),
    });
    render(<DashboardRenderer schema={untyped({ field: 'budget' })} dataSource={source} />);
    expect(await screen.findByTestId('dashboard-filter-f-pending')).toBeInTheDocument();
    await act(async () => {
      answerDataset({ name: 'project_metrics', label: 'Project Metrics', object: 'project' });
    });
    const input = screen.getByTestId('dashboard-filter-f');
    expect(input).toHaveAttribute('type', 'number');
    fireEvent.change(input, { target: { value: '5' } });
    expect(input).toHaveValue(5);
    fireEvent.blur(input);
    await waitFor(() => expect(runtimeFilters(source.queryDataset, 'project_metrics')).toContainEqual({ budget: 5 }));
    expect(runtimeFilters(source.queryDataset, 'project_metrics')).toEqual([undefined, { budget: 5 }]);
  });

  it('on a date field draws the date-range control and sends its default as a range', async () => {
    const source = makeSource();
    render(<DashboardRenderer schema={untyped({ field: 'due_on', defaultValue: 'last_7_days' })} dataSource={source} />);
    await waitFor(() =>
      expect(runtimeFilters(source.queryDataset, 'project_metrics')).toEqual([
        { due_on: { $gte: expect.any(String), $lte: expect.any(String) } },
      ]),
    );
    expect(screen.getByRole('combobox')).toHaveTextContent('last 7 days');
    // The default is the pristine state: nothing to reset.
    expect(screen.queryByRole('button', { name: 'Reset' })).not.toBeInTheDocument();
  });

  it('on a boolean field draws a select, empty until picked', async () => {
    const source = makeSource();
    render(<DashboardRenderer schema={untyped({ field: 'archived' })} dataSource={source} />);
    expect(await screen.findByRole('combobox')).toHaveTextContent('f: All');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  // objectstack#43576: the options come from the definition the object serves.
  it('on a choice field draws a select showing the option by its label, and sends its value', async () => {
    const source = makeSource();
    render(<DashboardRenderer schema={untyped({ field: 'labels', defaultValue: 'frontend' })} dataSource={source} />);
    await waitFor(() =>
      expect(runtimeFilters(source.queryDataset, 'project_metrics')).toEqual([{ labels: { $contains: 'frontend' } }]),
    );
    expect(screen.getByRole('combobox')).toHaveTextContent('Frontend');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('shows a default that is no option value, and keeps the condition it had', async () => {
    const source = makeSource();
    render(<DashboardRenderer schema={untyped({ field: 'labels', defaultValue: 'legacy' })} dataSource={source} />);
    await waitFor(() =>
      expect(runtimeFilters(source.queryDataset, 'project_metrics')).toEqual([{ labels: { $contains: 'legacy' } }]),
    );
    expect(screen.getByRole('combobox')).toHaveTextContent('legacy');
  });

  it('draws no control and sends no query for its value until the field definition arrives', async () => {
    let answerDataset!: (value: unknown) => void;
    const source = makeSource({
      getDataset: vi.fn(() => new Promise((resolve) => { answerDataset = resolve; })),
    });
    render(<DashboardRenderer schema={untyped({ field: 'budget', defaultValue: '5' })} dataSource={source} />);
    expect(await screen.findByTestId('dashboard-widget-filter-pending')).toBeInTheDocument();
    expect(screen.getByTestId('dashboard-filter-f-pending')).toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-filter-f')).not.toBeInTheDocument();
    expect(source.queryDataset).not.toHaveBeenCalled();

    await act(async () => {
      answerDataset({ name: 'project_metrics', label: 'Project Metrics', object: 'project' });
    });
    await waitFor(() => expect(runtimeFilters(source.queryDataset, 'project_metrics')).toEqual([{ budget: 5 }]));
    expect(screen.getByTestId('dashboard-filter-f')).toHaveValue(5);
  });

  it('on a text field stays a text input that sends $contains', async () => {
    const source = makeSource();
    render(<DashboardRenderer schema={untyped({ field: 'name', defaultValue: 'apo' })} dataSource={source} />);
    await waitFor(() =>
      expect(runtimeFilters(source.queryDataset, 'project_metrics')).toEqual([{ name: { $contains: 'apo' } }]),
    );
    expect(screen.getByTestId('dashboard-filter-f')).toHaveAttribute('type', 'text');
  });

  it('a widget re-targeted onto a field of another class compares that field', async () => {
    const source = makeSource();
    const schema = untyped({ field: 'name', defaultValue: '5' }, [
      { id: 'w1', type: 'bar', dataset: 'project_metrics', values: ['project_count'] },
      { id: 'w2', type: 'bar', dataset: 'project_metrics', values: ['project_count'], filterBindings: { f: 'budget' } },
    ]);
    render(<DashboardRenderer schema={schema} dataSource={source} />);
    await waitFor(() => expect(runtimeFilters(source.queryDataset, 'project_metrics')).toHaveLength(2));
    expect(runtimeFilters(source.queryDataset, 'project_metrics')).toEqual(
      expect.arrayContaining([{ name: { $contains: '5' } }, { budget: 5 }]),
    );
    expect(screen.getByTestId('dashboard-filter-f')).toHaveAttribute('type', 'text');
  });

  it('a data source that cannot read the definition keeps the text filter and says so, naming the filter', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const source = makeSource({ getDataset: undefined });
    render(<DashboardRenderer schema={untyped({ field: 'budget', defaultValue: '5' })} dataSource={source} />);
    await waitFor(() =>
      expect(runtimeFilters(source.queryDataset, 'project_metrics')).toContainEqual({ budget: { $contains: '5' } }),
    );
    expect(warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('"f"'))).toHaveLength(1);
  });
});

// objectstack#43733: the label in the control shows that the option is offered.
describe('DashboardRenderer: a declared select or lookup, with its own options or none (objectstack#43733, #44061)', () => {
  const select = (field: string, defaultValue?: string | boolean, options?: Array<{ value: string; label: string }>) =>
    fixtureDashboard(undefined, {
      globalFilters: [
        { name: 'f', field, type: 'select', ...(defaultValue === undefined ? {} : { defaultValue }), ...(options ? { options } : {}) },
      ],
    });
  const SCHEMAS: Record<string, unknown> = {
    project: { ...PROJECT_SCHEMA, fields: { ...PROJECT_SCHEMA.fields, account: { type: 'lookup', reference: 'account' } } },
    account: {
      name: 'account',
      fields: {
        region: { type: 'select', options: [{ value: 'emea', label: 'Europe' }] },
        parent: { type: 'lookup', reference: 'group' },
        segments: { type: 'multiselect', options: [{ value: 'smb', label: 'Small business' }] },
        partners: { type: 'lookup', reference: 'account', multiple: true },
      },
    },
    group: { name: 'group', fields: [{ name: 'tier', type: 'select', options: [{ value: 'a', label: 'Tier A' }] }] },
  };
  const relatedSource = () => makeSource({ getObjectSchema: vi.fn(async (object: string) => SCHEMAS[object] ?? null) });

  it('on a yes/no field shows the default as Yes and sends it', async () => {
    const source = makeSource();
    render(<DashboardRenderer schema={select('archived', true)} dataSource={source} />);
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveTextContent('Yes'));
    expect(runtimeFilters(source.queryDataset, 'project_metrics')).toContainEqual({ archived: 'true' });
    expect(screen.queryByRole('button', { name: 'Reset' })).not.toBeInTheDocument();
  });

  it.each([
    ['account.region', 'emea', 'Europe'],
    ['account.parent.tier', 'a', 'Tier A'],
  ])('on `%s` offers the options the related object declares', async (path, value, label) => {
    const source = relatedSource();
    render(<DashboardRenderer schema={select(path, value)} dataSource={source} />);
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveTextContent(label));
    await waitFor(() => expect(runtimeFilters(source.queryDataset, 'project_metrics')).toEqual([{ [path]: value }]));
  });

  // objectstack#44061: these had no definition of the related field and sent the `=` the server refuses.
  const OWN = [{ value: 'smb', label: 'Own' }];
  const optionsFrom = { object: 'account', valueField: 'id', labelField: 'name' };
  it.each([
    ['a select with its own options', { field: 'account.segments', type: 'select', options: OWN }],
    ['a select with optionsFrom', { field: 'account.segments', type: 'select', optionsFrom }],
    ['a lookup', { field: 'account.partners', type: 'lookup', optionsFrom }],
  ] as const)('%s on a related multi-value field sends $contains, never =', async (_shape, filter) => {
    const source = relatedSource();
    const schema = fixtureDashboard(undefined, {
      globalFilters: [{ name: 'f', defaultValue: 'smb', ...filter }] as DashboardComponentSchema['globalFilters'],
    });
    render(<DashboardRenderer schema={schema} dataSource={source} />);
    await waitFor(() =>
      expect(runtimeFilters(source.queryDataset, 'project_metrics')).toEqual([{ [filter.field]: { $contains: 'smb' } }]),
    );
  });

  it('a select with its own options on a related single-value field shows them and still sends =', async () => {
    const source = relatedSource();
    render(<DashboardRenderer schema={select('account.region', 'emea', [{ value: 'emea', label: 'Own' }])} dataSource={source} />);
    await waitFor(() => expect(runtimeFilters(source.queryDataset, 'project_metrics')).toEqual([{ 'account.region': 'emea' }]));
    expect(screen.getByRole('combobox')).toHaveTextContent('Own');
  });

  it('says so when the related definition cannot be read, and still sends the value', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const source = makeSource({
      getObjectSchema: vi.fn(async (object: string) => {
        if (object === 'account') throw new Error('no access');
        return SCHEMAS[object];
      }),
    });
    render(<DashboardRenderer schema={select('account.region', 'emea')} dataSource={source} />);
    await waitFor(() => expect(runtimeFilters(source.queryDataset, 'project_metrics')).toEqual([{ 'account.region': 'emea' }]));
    expect(warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('"account.region"') && l.includes('no access'))).toHaveLength(1);
  });
});
