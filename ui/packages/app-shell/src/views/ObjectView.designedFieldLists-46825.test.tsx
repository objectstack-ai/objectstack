// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46825 — which fields a list's own field lists (shown columns,
 * Add column, Filter, Group, Row color, a board's card fields and lane
 * statistic) are made of:
 *
 * - while a SHARED view is designed, the object's definition, as in Studio;
 * - everywhere else, one of the reader's own views opened while the design mode
 *   is on included, the permission answer;
 * - what a save stores keeps a field that the answer closes, with its
 *   settings, in its place in the view.
 *
 * What runs: the real `ObjectView`, `MePermissionsProvider` and design mode,
 * with an answer that closes `budget` and `account.credit`. `ListView` is a
 * stand-in that asks the permission value it is mounted under, which is what
 * the real one makes those lists from (its own half is pinned in plugin-list's
 * `ListView.fieldListRead-11984` and `ListView.kanbanSettings-36370`).
 */

// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import * as React from 'react';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, waitFor, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { toast } from 'sonner';
import { MePermissionsProvider, usePermissions, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada' }, activeOrganization: { id: 'org1', name: 'Acme' } }),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
  createAuthenticatedFetch: () => vi.fn(),
}));
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRealtimeSubscription: () => ({ lastMessage: null }),
  useConflictResolution: () => ({ hasConflicts: false, resolveAllConflicts: () => {} }),
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));

const OBJECT = 'showcase_project';

/** The list on screen: its props, the fields it may offer, and how often it was mounted. */
const list = vi.hoisted(() => ({ props: null as Record<string, any> | null, offers: [] as string[], mounts: 0 }));
vi.mock('@object-ui/plugin-list', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-list')>()),
  ListView: (props: any) => {
    const perms = usePermissions();
    list.props = props;
    list.offers = [[OBJECT, 'name'], [OBJECT, 'budget'], ['account', 'credit'], ['invoice', 'total']]
      .filter(([object, field]) => (!perms.isLoaded || perms.checkField(object, field, 'read')))
      .map(([object, field]) => `${object}.${field}`);
    React.useEffect(() => { list.mounts += 1; }, []);
    return <div data-testid="list-stand-in">{props.conditionRowEnd}</div>;
  },
}));

const meta = vi.hoisted(() => ({ client: {} as Record<string, any> }));
vi.mock('./metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => meta.client,
}));
const PACKAGE = 'com.example.showcase.custom';
vi.mock('./studio-design/packages-io', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchSessionPackages: vi.fn(async () => [{ id: PACKAGE, name: 'Showcase (custom)', writable: true, namespace: 'showcase' }]),
}));

import { ObjectView } from './ObjectView';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { resetListDraftStoreForTests } from './listDraftStore';
import { resetListLayoutStoreForTests } from './listLayoutStore';
import { DesignModeProvider, useDesignModeController } from '../layout/designMode';
import { DesignModeBar } from '../layout/DesignModeBar';

const CLOSED = { readable: false, editable: false };
const ANSWER: MePermissionsAuthenticatedResponse = {
  authenticated: true,
  userId: 'u1',
  tenantId: null,
  hasAnyQueue: false,
  objectsUsingQueues: [],
  positions: [],
  permissionSets: ['designer'],
  systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'],
  objects: Object.fromEntries([OBJECT, 'account', 'invoice', 'sys_personal_view'].map((name) =>
    [name, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true }])),
  fields: { [`${OBJECT}.budget`]: CLOSED, 'account.credit': CLOSED, 'invoice.total': CLOSED },
};
const FIELDS = {
  name: { type: 'text', label: 'Name' },
  budget: { type: 'currency', label: 'Budget' },
  phase: { type: 'select', label: 'Phase', options: [{ value: 'a', label: 'A' }] },
  status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }] },
  account: { type: 'lookup', label: 'Account', reference: 'account' },
};
const level = (field: string) => ({ field, order: 'asc', collapsed: false });
const BODY = {
  type: 'grid',
  columns: ['name', { field: 'budget', width: 222, summary: 'sum' }, 'status'],
  grouping: { fields: [level('budget'), level('status')] },
};
const SHARED = { name: `${OBJECT}.team`, object: OBJECT, label: 'Team', _packageId: PACKAGE, ...BODY };
const OWN = {
  id: 'pv_mine', user_id: 'u1', object_name: OBJECT, label: 'Mine',
  config: { ...BODY, data: { provider: 'object', object: OBJECT } },
};

const design: { enter?: () => void } = {};
function Shell({ on, children }: { on: boolean; children: React.ReactNode }) {
  const mode = useDesignModeController({ appName: 'demo', appBasePath: '/apps/demo', enabled: true });
  const { enter } = mode;
  React.useEffect(() => {
    design.enter = enter;
    if (on) enter();
  }, [enter, on]);
  return (
    <DesignModeProvider value={mode}>
      {mode.active && <DesignModeBar mode={mode} />}
      {children}
    </DesignModeProvider>
  );
}

/**
 * An ordinary reader who may not use `budget`: the definition they are served
 * lacks it, and their permission answer says nothing about it.
 */
const { budget: _refused, ...MEMBER_FIELDS } = FIELDS;
const MEMBER = {
  answer: { ...ANSWER, permissionSets: ['member'], systemPermissions: ['read_reports'], fields: {} },
  fields: MEMBER_FIELDS as Partial<typeof FIELDS>,
};
const READERS: Array<[string, typeof MEMBER]> = [
  ['closed by the permission answer', { answer: ANSWER, fields: FIELDS } as never],
  ['missing from the served definition', MEMBER],
];

function mount(viewId: string, { on, views = [SHARED], query = '', own = OWN, reader = READERS[0][1] }: {
  on: boolean; own?: typeof OWN; views?: Array<Record<string, unknown>>; query?: string; reader?: typeof MEMBER;
}) {
  const dataSource = {
    find: vi.fn(async (resource: string) => (resource === 'sys_personal_view' ? { data: [own], total: 1 } : { data: [], total: 0 })),
    findOne: vi.fn(async (resource: string) => (resource === 'sys_personal_view' ? own : null)),
    create: vi.fn(async () => ({})),
    update: vi.fn(async (..._args: unknown[]) => ({})),
    delete: vi.fn(async () => ({})),
    getObjectSchema: vi.fn(async () => ({ name: OBJECT, fields: reader.fields })),
    listViews: vi.fn(async () => views),
    updateView: vi.fn(async () => ({})),
  };
  const { unmount } = render(
    <MePermissionsProvider initialPermissions={reader.answer}>
      <ExpressionProvider user={{ id: 'u1', name: 'Ada', profile: 'admin' }}>
        <MemoryRouter initialEntries={[`/apps/demo/${OBJECT}/view/${encodeURIComponent(viewId)}${query}`]}>
          <Shell on={on}>
            <Routes>
              <Route
                path="/apps/:appName/:objectName/view/:viewId"
                element={<ObjectView dataSource={dataSource as never} objects={[{ name: OBJECT, label: 'Project', fields: reader.fields }]} onEdit={() => {}} />}
              />
            </Routes>
          </Shell>
        </MemoryRouter>
      </ExpressionProvider>
    </MePermissionsProvider>,
  );
  return { ...dataSource, unmount };
}

const BY_ANSWER = [`${OBJECT}.name`];
/** Its own fields, and those of the object a lookup of it points at; no other object's. */
const BY_DEFINITION = [`${OBJECT}.name`, `${OBJECT}.budget`, 'account.credit'];

async function pickSave(testId: string) {
  fireEvent.pointerDown(await screen.findByTestId('list-draft-save'), { button: 0, ctrlKey: false, pointerType: 'mouse' });
  fireEvent.click(await screen.findByTestId(testId));
}

beforeEach(() => {
  Object.assign(list, { props: null, offers: [], mounts: 0 });
  localStorage.clear();
  resetListDraftStoreForTests();
  resetListLayoutStoreForTests();
  meta.client = {
    save: vi.fn(async () => ({})),
    publish: vi.fn(async () => ({})),
    reset: vi.fn(async () => ({})),
    get: vi.fn(async () => null),
    list: vi.fn(async () => []),
    getDraft: vi.fn(async () => null),
    layered: vi.fn(async () => ({ code: null, overlay: SHARED, overlayScope: 'env', effective: SHARED, draft: null })),
  };
});
afterEach(cleanup);

describe('objectstack#46825 — the field lists of a list follow the definition only while a shared view is designed', () => {
  it('a shared view: the permission answer, and the definition once the design mode is entered, on the same mounted list', async () => {
    mount(SHARED.name, { on: false });
    await waitFor(() => expect(list.props?.schema?.columns).toHaveLength(3));
    expect(list.offers).toEqual(BY_ANSWER);
    const { mounts } = list;
    act(() => design.enter!());
    await waitFor(() => expect(list.offers).toEqual(BY_DEFINITION));
    expect(list.mounts).toBe(mounts);
  });

  it('one of the reader\'s own views, opened with the design mode on: the permission answer', async () => {
    mount(OWN.id, { on: true });
    await screen.findByTestId('design-mode-bar');
    await waitFor(() => expect(list.props?.schema?.columns).toHaveLength(3));
    expect(list.offers).toEqual(BY_ANSWER);
  });

  it('the generated list of an object without a view, which the mode keeps as a shared one: the definition', async () => {
    mount('all', { on: true, views: [] });
    await screen.findByTestId('design-mode-bar');
    await waitFor(() => expect(list.offers).toEqual(BY_DEFINITION));
  });
});

describe('objectstack#46825 — a save of the view keeps a field the permission answer closes, with its settings, in its place', () => {
  const moveStatusFirst = async () => {
    await act(async () => {
      // What the real list reports: the order of the columns the reader has.
      list.props!.onColumnStateChange({ order: ['status', 'name'] });
      list.props!.onGroupingChange({ fields: [level('phase'), level('status')] });
      list.props!.onPersonalizationChange(['grouping']);
    });
  };
  const KEPT = { field: 'budget', width: 222, summary: 'sum' };

  it.each([false, true])('one of the reader\'s own views, design mode %s', async (on) => {
    const dataSource = mount(OWN.id, { on });
    if (on) await screen.findByTestId('design-mode-bar');
    await waitFor(() => expect(list.props?.schema?.columns).toHaveLength(3));
    await moveStatusFirst();
    await pickSave('list-draft-save-to-view');
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    const { config } = dataSource.update.mock.calls[0][2] as { config: Record<string, any> };
    expect(config.columns).toEqual(['status', 'name', KEPT]);
    expect(config.grouping.fields).toEqual([level('budget'), level('phase'), level('status')]);
  });

  it('a shared view while it is designed stores the levels and columns the administrator arranged', async () => {
    mount(SHARED.name, { on: true });
    await screen.findByTestId('design-mode-bar');
    await waitFor(() => expect(list.offers).toEqual(BY_DEFINITION));
    await act(async () => {
      list.props!.onColumnStateChange({ order: ['budget', 'status', 'name'] });
      list.props!.onGroupingChange({ fields: [level('status'), level('budget')] });
      list.props!.onFilterChange({ id: 'root', logic: 'and', conditions: [{ id: 'c', field: 'budget', operator: 'greater_than', value: 5 }] });
      list.props!.onPersonalizationChange(['grouping', 'filters']);
    });
    await pickSave('list-draft-save-to-view');
    await waitFor(() => expect(screen.getByTestId('design-mode-save')).toBeEnabled());
    fireEvent.click(screen.getByTestId('design-mode-save'));
    await waitFor(() => expect(meta.client.save).toHaveBeenCalled());
    const { config } = meta.client.save.mock.calls[0][2];
    expect(config.columns).toEqual([KEPT, 'status', 'name']);
    expect(config.grouping.fields).toEqual([level('status'), level('budget')]);
    expect(JSON.stringify(config.filter)).toContain('"budget"');
  });
});

describe('objectstack#46825 — a sort and a quick filter on a closed field', () => {
  const asc = (field: string) => ({ field, order: 'asc' });
  const link = (sort: string[], chips = '') => `?uf__sort=${encodeURIComponent(JSON.stringify(sort.map(asc)))}${chips}`;
  const seededSort = async () => {
    await waitFor(() => expect(list.props?.schema?.columns).toHaveLength(3));
    return list.props!.schema.sort;
  };

  it.each([false, true])('an address does not sort the list by it, design mode %s', async (on) => {
    mount(SHARED.name, { on, query: link(['budget', 'status']) });
    if (on) await waitFor(() => expect(list.offers).toEqual(BY_DEFINITION));
    expect(await seededSort()).toEqual([asc('status')]);
  });

  it('a level the shared view itself stores stays while it is designed, and a save of another level keeps it', async () => {
    const sort = [asc('budget'), asc('name')];
    mount(SHARED.name, { on: true, views: [{ ...SHARED, sort }], query: link(['budget', 'status']) });
    await waitFor(() => expect(list.offers).toEqual(BY_DEFINITION));
    expect(await seededSort()).toEqual([asc('budget'), asc('status')]);
    await act(async () => {
      list.props!.onSortChange([asc('budget'), asc('phase')]);
      list.props!.onPersonalizationChange(['sort']);
    });
    await pickSave('list-draft-save-to-view');
    await waitFor(() => expect(screen.getByTestId('design-mode-save')).toBeEnabled());
    fireEvent.click(screen.getByTestId('design-mode-save'));
    await waitFor(() => expect(meta.client.save).toHaveBeenCalled());
    expect(meta.client.save.mock.calls[0][2].config.sort).toEqual([asc('budget'), asc('phase')]);
  });

  it('a save of one of the reader\'s own views keeps the level it stores, when another one changed', async () => {
    const own = { ...OWN, config: { ...OWN.config, sort: [asc('budget'), asc('name')] } };
    const dataSource = mount(OWN.id, { on: false, own });
    await seededSort();
    await act(async () => {
      list.props!.onSortChange([asc('budget'), asc('status')]);
      list.props!.onPersonalizationChange(['sort']);
    });
    await pickSave('list-draft-save-to-view');
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect((dataSource.update.mock.calls[0][2] as { config: Record<string, any> }).config.sort).toEqual([asc('budget'), asc('status')]);
  });

  describe.each(READERS)('a save of one of the reader\'s own views keeps the level it stores, %s,', (_name, reader) => {
    const own = { ...OWN, config: { ...OWN.config, sort: [asc('budget'), asc('name')] } };
    const saved = async (dataSource: ReturnType<typeof mount>) => {
      await act(async () => list.props!.onPersonalizationChange(['sort']));
      await pickSave('list-draft-save-to-view');
      await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
      return (dataSource.update.mock.calls[0][2] as { config: Record<string, any> }).config.sort;
    };

    it('when the address brought the sort', async () => {
      const dataSource = mount(OWN.id, { on: false, own, reader, query: link(['budget', 'status']) });
      expect(await seededSort()).toEqual([asc('budget'), asc('status')]);
      expect(await saved(dataSource)).toEqual([asc('budget'), asc('status')]);
    });

    it('when the draft brought it back after the page was left', async () => {
      const left = mount(OWN.id, { on: false, own, reader });
      await seededSort();
      await act(async () => list.props!.onSortChange([asc('budget'), asc('status')]));
      left.unmount();
      list.props = null;
      const dataSource = mount(OWN.id, { on: false, own, reader });
      expect(await seededSort()).toEqual([asc('budget'), asc('status')]);
      expect(await saved(dataSource)).toEqual([asc('budget'), asc('status')]);
    });
  });

  it.each(READERS)('CONTROL: an address sorts no view by it that does not store it, %s', async (_name, reader) => {
    mount(OWN.id, { on: false, reader, query: link(['budget', 'status']) });
    expect(await seededSort()).toEqual([asc('status')]);
  });

  it('an address with a quick filter on it opens the list without that one and says so; designed, it is kept', async () => {
    const chips = '&uf_budget=5&uf_status=open';
    mount(SHARED.name, { on: false, query: link(['status'], chips) });
    await seededSort();
    expect(list.props!.userFilterSelections).toEqual({ status: ['open'] });
    await waitFor(() => expect(vi.mocked(toast.warning)).toHaveBeenCalledTimes(1));
    cleanup();
    resetListDraftStoreForTests();
    mount(SHARED.name, { on: true, query: link(['status'], chips) });
    await waitFor(() => expect(list.offers).toEqual(BY_DEFINITION));
    expect(list.props!.userFilterSelections).toEqual({ budget: ['5'], status: ['open'] });
  });
});

describe.each(READERS)('objectstack#46825 — the filter of one of the reader\'s own views on a field %s', (_reader, reader) => {
  const BUDGET = { field: 'budget', operator: 'greater_than', value: 5 };
  const NAME = { field: 'name', operator: 'contains', value: 'a' };
  const rules = (rows: any) => (rows?.conditions ?? []).map(({ field, operator, value }: any) => ({ field, operator, value }));
  const ownWith = (filter: unknown) => ({ ...OWN, config: { ...OWN.config, filter } });
  const savedFilter = async (dataSource: ReturnType<typeof mount>) => {
    await pickSave('list-draft-save-to-view');
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    return (dataSource.update.mock.calls[0][2] as { config: Record<string, any> }).config.filter;
  };
  const listed = () => waitFor(() => expect(list.props?.schema?.columns).toHaveLength(3));

  it.each([false, true])('is a row of the Filter panel, theirs to remove, and no condition of the view that they cannot, design mode %s', async (on) => {
    mount(OWN.id, { reader, on, own: ownWith([BUDGET, NAME]) });
    if (on) await screen.findByTestId('design-mode-bar');
    await listed();
    expect(rules(list.props!.initialFilters)).toEqual([BUDGET, NAME]);
    expect(list.props!.schema.filter ?? []).toEqual([]);
  });

  it('a save of something else keeps it', async () => {
    const dataSource = mount(OWN.id, { reader, on: false, own: ownWith([BUDGET, NAME]) });
    await listed();
    await act(async () => {
      list.props!.onSortChange([{ field: 'status', order: 'asc' }]);
      list.props!.onPersonalizationChange(['sort']);
    });
    expect(await savedFilter(dataSource)).toMatchObject([BUDGET, NAME]);
  });

  it('a change of another condition and a save keep it', async () => {
    const dataSource = mount(OWN.id, { reader, on: false, own: ownWith([BUDGET, NAME]) });
    await listed();
    const [budget, name] = list.props!.initialFilters.conditions;
    await act(async () => {
      list.props!.onFilterChange({ id: 'root', logic: 'and', conditions: [budget, { ...name, value: 'b' }] });
      list.props!.onPersonalizationChange(['filters']);
    });
    expect(await savedFilter(dataSource)).toMatchObject([BUDGET, { ...NAME, value: 'b' }]);
  });

  it('its removal and a save drop it alone from the reader\'s own view', async () => {
    const dataSource = mount(OWN.id, { reader, on: false, own: ownWith([BUDGET, NAME]) });
    await listed();
    const name = list.props!.initialFilters.conditions[1];
    await act(async () => {
      list.props!.onFilterChange({ id: 'root', logic: 'and', conditions: [name] });
      list.props!.onPersonalizationChange(['filters']);
    });
    expect(await savedFilter(dataSource)).toMatchObject([NAME]);
    expect(dataSource.updateView).not.toHaveBeenCalled();
    expect(meta.client.save).not.toHaveBeenCalled();
  });

  it('a shared view keeps its own as the view\'s, not the reader\'s to remove', async () => {
    mount(SHARED.name, { reader, on: false, views: [{ ...SHARED, filter: [BUDGET] }] });
    await listed();
    expect(list.props!.initialFilters?.conditions ?? []).toEqual([]);
    expect(JSON.stringify(list.props!.schema.filter ?? list.props!.schema.filters)).toContain('budget');
  });

  it('an address the reader comes back to keeps it with the view that stores it; a view that does not opens as stored', async () => {
    const changed = { ...NAME, value: 'b' };
    const query = `?uf__filter=${encodeURIComponent(JSON.stringify({ logic: 'and', conditions: [BUDGET, changed] }))}`;
    mount(OWN.id, { reader, on: false, own: ownWith([BUDGET, NAME]), query });
    await listed();
    expect(rules(list.props!.initialFilters)).toEqual([BUDGET, changed]);
    cleanup();
    resetListDraftStoreForTests();
    list.props = null;
    mount(OWN.id, { reader, on: false, own: ownWith([NAME]), query });
    await listed();
    expect(rules(list.props!.initialFilters)).toEqual([NAME]);
  });
});

describe('objectstack#46825 — a group level a view stores on a field missing from the definition its reader is served', () => {
  const reader = MEMBER;
  const desc = (field: string) => ({ ...level(field), order: 'desc' });
  const grouped = async () => {
    await waitFor(() => expect(list.props?.schema?.columns).toHaveLength(3));
    return list.props!.schema.grouping?.fields;
  };
  const savedGrouping = async (dataSource: ReturnType<typeof mount>) => {
    await act(async () => list.props!.onPersonalizationChange(['grouping']));
    await pickSave('list-draft-save-to-view');
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    return (dataSource.update.mock.calls[0][2] as { config: Record<string, any> }).config.grouping.fields;
  };

  it('a save of another level keeps it, also after the page was left', async () => {
    const left = mount(OWN.id, { on: false, reader });
    await grouped();
    await act(async () => list.props!.onGroupingChange({ fields: [level('budget'), desc('status')] }));
    left.unmount();
    list.props = null;
    const dataSource = mount(OWN.id, { on: false, reader });
    expect(await grouped()).toEqual([level('budget'), desc('status')]);
    expect(await savedGrouping(dataSource)).toEqual([level('budget'), desc('status')]);
  });

  it('its removal and a save drop it alone from the reader\'s own view', async () => {
    const dataSource = mount(OWN.id, { on: false, reader });
    await grouped();
    await act(async () => list.props!.onGroupingChange({ fields: [level('status')] }));
    expect(await savedGrouping(dataSource)).toEqual([level('status')]);
  });

  it('CONTROL: an address groups no view by it that does not store it', async () => {
    const own = { ...OWN, config: { ...OWN.config, grouping: { fields: [level('status')] } } };
    mount(OWN.id, { on: false, reader, own, query: `?uf__group=${encodeURIComponent(JSON.stringify({ fields: [level('budget'), level('phase')] }))}` });
    expect(await grouped()).toEqual([level('phase')]);
  });

  it('the list is told that a view is the reader\'s own, with a filter or without, and of a shared one that it is not', async () => {
    mount(OWN.id, { on: false, reader });
    await grouped();
    expect(list.props!.viewDefaults).toHaveProperty('filters', undefined);
    cleanup();
    list.props = null;
    mount(SHARED.name, { on: false, reader });
    await grouped();
    expect(list.props!.viewDefaults).not.toHaveProperty('filters');
  });
});
