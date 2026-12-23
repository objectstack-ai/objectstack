// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43728 — what the unsaved-changes bar names, 「Save as my view」
 * keeps.
 *
 * Measured live: a toolbar chip was named as an unsaved filter and the saved
 * view opened on every record; a removed grouping came back.
 *
 * {@link KINDS} has a row for EVERY part the bar can name: its type is keyed
 * by `ListPersonalizationPart`, so a part added later does not compile until
 * it says how the list changes and what the saved view then shows. Each row
 * makes the change through the list's own door on the real `ObjectView`, saves
 * the list as a view, and reads the list the saved view opens.
 */

import * as React from 'react';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, waitFor, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useNavigate } from 'react-router-dom';
// `ObjectView` loads these on demand: pay it at collection, never inside a
// case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  // Stable identities: `ListView` names `perms` in its fetch dependencies.
  const perms = {
    check: () => ({ allowed: true }),
    checkField: () => true,
    getFieldPermissions: () => [],
    getRowFilter: () => undefined,
    getObjectApiOperations: () => undefined,
    roles: [],
    isLoaded: false,
    hasCapabilities: () => true,
    can: () => true,
    cannot: () => false,
  };
  const fieldPerms = { canRead: () => true, canWrite: () => true, permissions: [] };
  return { ...actual, usePermissions: () => perms, useFieldPermissions: () => fieldPerms };
});

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada' }, activeOrganization: { id: 'org1', name: 'Acme' } }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => vi.fn(),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRealtimeSubscription: () => ({ lastMessage: null }),
  useConflictResolution: () => ({ hasConflicts: false, resolveAllConflicts: () => {} }),
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), info: vi.fn(),
    warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));

vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));

/** The props the list was last handed. */
const listProps = vi.hoisted(() => ({ current: null as Record<string, any> | null }));
vi.mock('@object-ui/plugin-list', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-list')>()),
  ListView: (props: any) => {
    listProps.current = props;
    return <div data-testid="list-stand-in">{props.conditionRowEnd}</div>;
  },
}));

vi.mock('./studio-design/packages-io', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchSessionPackages: vi.fn(async () => []),
}));

import { ObjectView } from './ObjectView';
import type { ListPersonalizationPart } from './ListDraftActions';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { resetListDraftStoreForTests } from './listDraftStore';

const OBJECT = 'showcase_task';
const OWN = { field: 'amount', operator: 'greater_than', value: 0 };
const BY_STATUS = { fields: [{ field: 'status', order: 'asc', collapsed: false }] };
/** The view on screen: one of everything a reader can change or take away. */
const TEAM = {
  name: `${OBJECT}.team`, object: OBJECT, label: 'Team', type: 'grid',
  columns: ['name', 'amount', 'status'],
  filter: [OWN],
  sort: [{ field: 'name', order: 'asc' }],
  grouping: BY_STATUS,
  rowColor: { field: 'status', colors: { open: 'red' } },
  kanban: { groupByField: 'status', columns: ['name'] },
  userFilters: { element: 'dropdown', fields: [{ field: 'status', defaultValues: ['open'] }] },
};

/** Another view of the object, for a reader who leaves the first and comes back. */
const PLAIN = { name: `${OBJECT}.plain`, object: OBJECT, label: 'Plain', type: 'grid', columns: ['name', 'status'] };

const FIELDS = {
  name: { type: 'text', label: 'Name' },
  amount: { type: 'number', label: 'Amount' },
  owner: { type: 'text', label: 'Owner' },
  status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }, { value: 'done', label: 'Done' }] },
};

/** What a list shows, read from what the page hands it. */
function shownBy(props: Record<string, any>) {
  const { schema } = props;
  const hidden = new Set<string>(schema.hiddenFields ?? []);
  const columns = (schema.columns as Array<string | { field: string; summary?: unknown }>)
    .map((c) => (typeof c === 'string' ? { field: c } : c))
    .filter((c) => !hidden.has(c.field));
  return {
    columns: columns.map((c) => c.field),
    summaries: Object.fromEntries(columns.filter((c) => 'summary' in c && c.summary !== undefined).map((c) => [c.field, (c as any).summary])),
    // The panel's rows where it holds the view's conditions, else the view's own.
    filter: props.initialFilters
      ? props.initialFilters.conditions.map(({ id: _id, ...rule }: any) => rule)
      : schema.filter ?? [],
    chipDefaults: (schema.userFilters?.fields ?? []).flatMap((f: any) => f.defaultValues ?? []),
    sort: schema.sort,
    grouping: schema.grouping,
    rowColor: schema.rowColor,
    layout: schema.viewType,
    lanes: schema.kanban?.lanes,
  };
}
type Shown = ReturnType<typeof shownBy>;

const AS_DECLARED: Shown = {
  columns: ['name', 'amount', 'status'],
  summaries: {},
  filter: [OWN],
  chipDefaults: ['open'],
  sort: TEAM.sort,
  grouping: BY_STATUS,
  rowColor: TEAM.rowColor,
  layout: 'grid',
  lanes: undefined,
};

interface Change {
  what: string;
  make: (list: Record<string, any>) => unknown;
  /** What the change moves on screen; the rest stays as the view declares it. */
  shows: Partial<Shown>;
}

/** Every part the bar can name. `never` says why a part has nothing to save. */
const KINDS: Record<ListPersonalizationPart, Change[] | { never: string }> = {
  filters: [
    {
      what: 'a panel condition',
      make: (l) => l.onFilterChange({ id: 'root', logic: 'and', conditions: [{ id: 'c', field: 'name', operator: 'contains', value: 'a' }] }),
      shows: { filter: [OWN, { field: 'name', operator: 'contains', value: 'a' }] },
    },
    {
      what: 'a toolbar chip',
      make: (l) => l.onToolbarFiltersChange({ conditions: [['status', 'in', ['done']]], chipsChanged: true }),
      shows: { filter: [OWN, { field: 'status', operator: 'in', value: ['done'] }], chipDefaults: [] },
    },
    {
      what: 'a default chip cleared',
      make: (l) => l.onToolbarFiltersChange({ conditions: [], chipsChanged: true }),
      shows: { chipDefaults: [] },
    },
    {
      what: 'the "In a queue" toggle',
      make: (l) => l.onToolbarFiltersChange({ conditions: [['owner', 'is_empty', true]], chipsChanged: false }),
      shows: { filter: [OWN, { field: 'owner', operator: 'is_empty', value: true }] },
    },
  ],
  sort: [
    { what: 'another sort', make: (l) => l.onSortChange([{ field: 'amount', order: 'desc' }]), shows: { sort: [{ field: 'amount', order: 'desc' }] } },
    { what: 'the sort removed', make: (l) => l.onSortChange([]), shows: { sort: [] } },
  ],
  grouping: [
    {
      what: 'another grouping',
      make: (l) => l.onGroupingChange({ fields: [{ field: 'owner', order: 'desc', collapsed: false }] }),
      shows: { grouping: { fields: [{ field: 'owner', order: 'desc', collapsed: false }] } },
    },
    { what: 'the grouping removed', make: (l) => l.onGroupingChange(undefined), shows: { grouping: undefined } },
  ],
  columns: [
    { what: 'a column added', make: (l) => l.onAddedFieldsChange(['owner']), shows: { columns: ['name', 'amount', 'status', 'owner'] } },
    { what: 'columns moved', make: (l) => l.onColumnStateChange({ order: ['status', 'name', 'amount'] }), shows: { columns: ['status', 'name', 'amount'] } },
  ],
  hiddenFields: [{ what: 'a column hidden', make: (l) => l.onHiddenFieldsChange(['amount']), shows: { columns: ['name', 'status'] } }],
  summaries: [{ what: 'a footer calculation', make: (l) => l.onColumnSummaryPick('amount', 'sum'), shows: { summaries: { amount: 'sum' } } }],
  rowColor: [
    { what: 'another row colour', make: (l) => l.onRowColorChange({ field: 'owner', colors: {} }), shows: { rowColor: { field: 'owner', colors: {} } } },
    { what: 'the row colour removed', make: (l) => l.onRowColorChange(null), shows: { rowColor: undefined } },
  ],
  layout: [{ what: 'another layout', make: (l) => l.onViewChange('kanban'), shows: { layout: 'kanban' } }],
  kanban: [{ what: 'a board lane hidden', make: (l) => l.onKanbanChange({ lanes: ['done'] }), shows: { lanes: ['done'] } }],
  search: { never: 'a search term is a session\'s; the bar never offers to save it' },
  density: { never: 'the row height is remembered for the reader; the bar never offers to save it' },
  inlineEdit: { never: 'the mode it named is retired (objectstack#35684)' },
};

const CHANGES = (Object.entries(KINDS) as Array<[ListPersonalizationPart, Change[] | { never: string }]>)
  .flatMap(([part, changes]) => (Array.isArray(changes) ? changes.map((change) => [part, change.what, change] as const) : []));

const router: { navigate?: ReturnType<typeof useNavigate> } = {};
function HandOutNavigate() {
  const navigate = useNavigate();
  React.useEffect(() => { router.navigate = navigate; }, [navigate]);
  return null;
}
const pathOf = (viewId: string) => `/apps/demo/${OBJECT}/view/${encodeURIComponent(viewId)}`;

function mount() {
  const rows: Array<Record<string, any>> = [];
  const dataSource = {
    find: vi.fn(async (resource: string) => (resource === 'sys_personal_view' ? { data: [...rows], total: rows.length } : { data: [], total: 0 })),
    findOne: vi.fn(async () => null),
    create: vi.fn(async (_resource: string, data: Record<string, any>) => {
      // The server stores JSON: what does not survive it is not saved.
      const row = { id: `pv_${rows.length + 1}`, ...JSON.parse(JSON.stringify(data)) };
      rows.push(row);
      return row;
    }),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
    getObjectSchema: vi.fn(async () => ({ name: OBJECT, fields: FIELDS })),
    listViews: vi.fn(async () => [TEAM, PLAIN]),
    updateView: vi.fn(async () => ({})),
  };
  render(
    <ExpressionProvider user={{ id: 'u1', name: 'Ada', profile: 'member' }}>
      <MemoryRouter initialEntries={[pathOf(TEAM.name)]}>
        <HandOutNavigate />
        <Routes>
          <Route
            path="/apps/:appName/:objectName/view/:viewId"
            element={<ObjectView dataSource={dataSource as never} objects={[{ name: OBJECT, label: 'Task', fields: FIELDS }]} onEdit={() => {}} />}
          />
        </Routes>
      </MemoryRouter>
    </ExpressionProvider>,
  );
  return dataSource;
}

vi.stubGlobal('fetch', vi.fn(async () =>
  new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));

beforeEach(() => {
  listProps.current = null;
  localStorage.clear();
  resetListDraftStoreForTests();
});

afterEach(() => {
  cleanup();
});

async function saveAsMyView() {
  fireEvent.pointerDown(await screen.findByTestId('list-draft-save'), { button: 0, ctrlKey: false, pointerType: 'mouse' });
  fireEvent.click(await screen.findByTestId('list-draft-save-as'));
  fireEvent.click(await screen.findByTestId('personal-view-name-submit'));
}

describe('objectstack#43728 — 「Save as my view」 keeps every change the bar names', () => {
  it.each(CHANGES)('%s: %s', async (part, _what, change) => {
    const dataSource = mount();
    await waitFor(() => expect(listProps.current?.schema?.columns).toHaveLength(3));
    expect(shownBy(listProps.current!)).toEqual(AS_DECLARED);

    await act(async () => { await change.make(listProps.current!); });
    // The list says which part moved, as the real one does; the parts only
    // this page knows (columns moved, calculations, lanes) it finds itself.
    if (!['columns', 'summaries', 'kanban'].includes(part)) {
      act(() => { listProps.current!.onPersonalizationChange([part]); });
    }

    await saveAsMyView();
    await waitFor(() => expect(dataSource.create).toHaveBeenCalledTimes(1));

    // The new view is the list on screen, and nothing is left unsaved over it.
    // One wait for both: the unsaved list already shows the change, and the
    // button can leave before the new view opens (objectstack#43934).
    await waitFor(() => {
      expect(screen.queryByTestId('list-draft-save')).toBeNull();
      expect(shownBy(listProps.current!)).toEqual({ ...AS_DECLARED, ...change.shows });
    });
  });
});

/**
 * The page stays mounted while the reader moves between views, and a view has
 * the same identity each time it opens. A change left behind on it is gone
 * from the screen, so it must be gone from the next save too.
 */
describe('objectstack#43728 — a view opened again is saved as it is shown, not as it was left', () => {
  const PANEL = { id: 'root', logic: 'and', conditions: [{ id: 'c', field: 'name', operator: 'contains', value: 'a' }] };
  const LEFT_BEHIND: Array<[ListPersonalizationPart, string, Change['make']]> = [
    ['grouping', 'the grouping removed', (l) => l.onGroupingChange(undefined)],
    ['filters', 'a panel condition', (l) => l.onFilterChange(PANEL)],
    ['filters', 'a toolbar chip', (l) => l.onToolbarFiltersChange({ conditions: [['status', 'in', ['done']]], chipsChanged: true })],
  ];
  const SORTED = [{ field: 'amount', order: 'desc' }];
  const report = (part: ListPersonalizationPart) => act(() => { listProps.current!.onPersonalizationChange([part]); });

  it.each(LEFT_BEHIND.flatMap(([part, what, make]) =>
    (['opening another view', 'saving it as my view'] as const).map((leftBy) => ({ part, what, make, leftBy }))))(
    '$part: $what, left by $leftBy',
    async ({ part, make, leftBy }) => {
      const dataSource = mount();
      await waitFor(() => expect(listProps.current?.schema?.columns).toHaveLength(3));
      await act(async () => { await make(listProps.current!); });
      report(part);

      let saves = 0;
      if (leftBy === 'saving it as my view') {
        await saveAsMyView();
        saves = 1;
        await waitFor(() => expect(dataSource.create).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(screen.queryByTestId('list-draft-save')).toBeNull());
      } else {
        act(() => { router.navigate!(pathOf(PLAIN.name)); });
        await waitFor(() => expect(listProps.current!.schema.columns).toHaveLength(2));
      }
      act(() => { router.navigate!(pathOf(TEAM.name)); });
      await waitFor(() => expect(shownBy(listProps.current!)).toEqual(AS_DECLARED));

      act(() => { listProps.current!.onSortChange(SORTED); });
      report('sort');
      await saveAsMyView();
      await waitFor(() => expect(dataSource.create).toHaveBeenCalledTimes(saves + 1));
      await waitFor(() => expect(shownBy(listProps.current!)).toEqual({ ...AS_DECLARED, sort: SORTED }));
    },
  );
});
