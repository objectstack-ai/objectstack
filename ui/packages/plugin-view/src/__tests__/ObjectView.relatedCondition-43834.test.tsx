/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43834: a view whose filter names a field of a related record,
 * `account.industry`, drawn by `ObjectView` itself (Studio's preview).
 *
 * The object's definition is held back by the test, so each case reads what is
 * asked BEFORE it arrives and what is asked after. No request may carry the
 * path once the fields can say what it is, and a view without such a condition
 * asks what it asked, when it asked it.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import type { DataSource, ObjectViewSchema } from '@object-ui/types';
import { ObjectView } from '../ObjectView';
import { installExplainDouble } from './explainDouble';

// Two node types are stood in for, so no other plugin is loaded: a gantt asks
// for itself as it mounts, with the filter of its node, and a board draws the
// rows it is handed. The grid is the real one.
vi.mock('@object-ui/react', async (importOriginal) => {
  const real = await importOriginal<typeof import('@object-ui/react')>();
  type Props = { schema: { type: string; objectName: string; filter?: unknown }; dataSource: DataSource };
  function Gantt({ schema, dataSource }: Props) {
    React.useEffect(() => {
      void dataSource.find(schema.objectName, { $filter: schema.filter as never });
    }, [schema.objectName, schema.filter, dataSource]);
    return <div data-testid="gantt" />;
  }
  const Real = real.SchemaRenderer as unknown as React.FC<Props>;
  const SchemaRenderer = (props: Props) => {
    if (props.schema?.type === 'object-gantt') return <Gantt {...props} />;
    if (props.schema?.type === 'object-kanban') return <div data-testid="board" />;
    return <Real {...props} />;
  };
  return { ...real, SchemaRenderer };
});

const OBJECT = 'related_contact';
const DEFINITION = {
  name: OBJECT,
  label: 'Contact',
  fields: {
    id: { type: 'text' },
    name: { type: 'text', label: 'Name' },
    stage: { type: 'text', label: 'Stage' },
    account: { type: 'lookup', reference: 'related_account', label: 'Account' },
  },
};

const RELATED = [{ field: 'account.industry', operator: 'equals', value: 'technology' }];
const NESTED = [['account', '=', { industry: 'technology' }]];
const OWN = [{ field: 'stage', operator: 'equals', value: 'open' }];

/** What each kind needs beside its filter. */
const BLOCK: Record<string, Record<string, unknown>> = {
  grid: {},
  gantt: { gantt: { startDateField: 'start', endDateField: 'end', titleField: 'name' } },
  kanban: { kanban: { groupByField: 'stage' } },
};

beforeEach(() => {
  installExplainDouble();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** An adapter whose definition arrives, or fails, when the test says so. */
function makeAdapter() {
  let arrive!: () => void;
  let fail!: () => void;
  const definition = new Promise((resolve, reject) => {
    arrive = () => resolve(DEFINITION);
    fail = () => reject(new Error('no definition'));
  });
  definition.catch(() => {});
  const ds = {
    find: vi.fn(async (_object: string, _params?: Record<string, unknown>) => ({ data: [{ id: '1', name: 'Ada' }], total: 1 })),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(() => definition),
  };
  return { ds: ds as typeof ds & DataSource, arrive, fail };
}

/** The filter of every request for the object's rows so far, in order. */
const asked = (ds: { find: ReturnType<typeof vi.fn> }) =>
  ds.find.mock.calls.filter(([object]) => object === OBJECT).map(([, params]) => (params as { $filter?: unknown }).$filter);

const named = (filter: unknown, type = 'grid') => ({
  defaultListView: 'v1',
  listViews: { v1: { label: 'Contacts', type, columns: ['name'], filter, ...BLOCK[type] } },
});

function mount(node: Record<string, unknown>, ds: DataSource, props: Record<string, unknown> = {}) {
  const schema = { type: 'object-view', objectName: OBJECT, showCreate: false, ...node } as unknown as ObjectViewSchema;
  return render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={ds}>
        <ObjectView schema={schema} dataSource={ds} {...props} />
      </SchemaRendererProvider>
    </ActionProvider>,
  );
}

/** The object's rows were asked for with these filters, in this order, and with no other afterwards. */
async function askedOnly(ds: { find: ReturnType<typeof vi.fn> }, filters: unknown[]) {
  await waitFor(() => expect(asked(ds)).toEqual(filters));
  // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- a request too many is what must not come, and no condition can show that silence
  await act(() => new Promise((r) => setTimeout(r, 30)));
  expect(asked(ds)).toEqual(filters);
}

describe('objectstack#43834: a condition on a field of a related record', () => {
  it.each([
    ['a named view', named(RELATED), {}],
    ['a view the host hands in', {}, { views: [{ id: 'v1', label: 'Contacts', type: 'grid', columns: ['name'], filter: RELATED }] }],
    ['the filter of `table`', { table: { columns: ['name'], filter: RELATED } }, {}],
  ])('grid, %s: asks nothing until the fields are known, then asks under the lookup', async (_label, node, props) => {
    const { ds, arrive } = makeAdapter();
    mount(node, ds, props);
    await askedOnly(ds, []);
    expect(screen.getByTestId('object-view-awaits-fields')).toBeInTheDocument();

    arrive();
    await screen.findByText('Ada');
    expect(screen.queryByTestId('object-view-awaits-fields')).toBeNull();
    await askedOnly(ds, [NESTED]);
  });

  it('a kind that queries for itself (gantt) is held the same way', async () => {
    const { ds, arrive } = makeAdapter();
    mount(named(RELATED, 'gantt'), ds);
    await askedOnly(ds, []);
    arrive();
    await screen.findByTestId('gantt');
    await askedOnly(ds, [NESTED]);
  });

  it('a kind this view fetches for (board) asks once, under the lookup', async () => {
    const { ds, arrive } = makeAdapter();
    mount(named(RELATED, 'kanban'), ds);
    await askedOnly(ds, []);
    arrive();
    await askedOnly(ds, [NESTED]);
  });

  it('keeps the view\'s own conditions beside it', async () => {
    const { ds, arrive } = makeAdapter();
    mount(named([...OWN, ...RELATED]), ds);
    arrive();
    await screen.findByText('Ada');
    expect(asked(ds)).toEqual([[['stage', 'equals', 'open'], ...NESTED]]);
  });

  it.each(['gantt', 'kanban'])('%s: a definition that cannot be read ends the wait, and the filter goes out as written', async (type) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { ds, fail } = makeAdapter();
    mount(named(RELATED, type), ds);
    await askedOnly(ds, []);
    fail();
    // A node keeps the authored rules; the board's fetch is this view's own and lowers them.
    await askedOnly(ds, [type === 'gantt' ? RELATED : [['account.industry', 'equals', 'technology']]]);
    expect(screen.queryByTestId('object-view-awaits-fields')).toBeNull();
  });

  it('grid: a definition that cannot be read ends the wait, and the grid says that it failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { ds, fail } = makeAdapter();
    mount(named(RELATED), ds);
    await askedOnly(ds, []);
    fail();
    await screen.findByText('no definition');
    expect(screen.queryByTestId('object-view-awaits-fields')).toBeNull();
    await askedOnly(ds, []);
  });

  it('a host that draws the list gets the filter as written, at once: the list reads the path for its chip', async () => {
    const { ds, arrive } = makeAdapter();
    const handed: unknown[] = [];
    const renderListView = ({ schema }: { schema: { filter?: unknown } }) => {
      handed.push(schema.filter);
      return <div data-testid="host-list" />;
    };
    mount(named(RELATED), ds, { renderListView });
    expect(screen.getByTestId('host-list')).toBeInTheDocument();
    arrive();
    await askedOnly(ds, []);
    expect(new Set(handed)).toEqual(new Set([RELATED]));
  });
});

describe('objectstack#43834: a view without such a condition asks what it asked before, when it asked it', () => {
  const FILTERS: Array<[string, unknown, unknown]> = [
    ['no filter', undefined, undefined],
    ['a condition of its own', OWN, [['stage', 'equals', 'open']]],
    ['a condition already written under the lookup', { account: { industry: 'technology' } }, ['account', '=', { industry: 'technology' }]],
  ];

  it.each(FILTERS)('grid, %s: mounted at once, and the same requests after the definition', async (_label, filter, sent) => {
    const { ds, arrive } = makeAdapter();
    const { container } = mount(named(filter), ds);
    expect(container.querySelector('[data-object-grid-root]')).not.toBeNull();
    expect(screen.queryByTestId('object-view-awaits-fields')).toBeNull();
    await askedOnly(ds, []);
    arrive();
    await askedOnly(ds, [sent, sent]);
    // The grid's two requests of its first load, as it sent them before the wait existed.
    const request = [OBJECT, { $select: ['id', 'name'], $top: 50, $skip: 0, ...(sent === undefined ? {} : { $filter: sent }) }];
    expect(ds.find.mock.calls).toEqual([request, request]);
  });

  it.each(FILTERS)('gantt, %s: asks before the definition arrives and nothing new after', async (_label, filter) => {
    const { ds, arrive } = makeAdapter();
    mount(named(filter, 'gantt'), ds);
    expect(asked(ds)).toEqual([filter]);
    arrive();
    await askedOnly(ds, [filter]);
  });

  it.each(FILTERS)('board, %s: one request after the definition', async (_label, filter, sent) => {
    const { ds, arrive } = makeAdapter();
    mount(named(filter, 'kanban'), ds);
    expect(screen.getByTestId('board')).toBeInTheDocument();
    await askedOnly(ds, []);
    arrive();
    await askedOnly(ds, [sent]);
  });
});
