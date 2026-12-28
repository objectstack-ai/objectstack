// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46438 — what a page offers beside its list writes nothing while
 * the app is in Design mode: the object's own actions, New, Import and the
 * bulk Change Owner and Move to Another Company of an object's list, New and a
 * cell of its /data list, Add record on an interface list page, a form and any
 * other block on the app's own page, and the record form at its own address. (`designModeSavesNoRecord-46419` pins the list's cells.)
 *
 * The pages, their forms and the mode's controller are real; the data source
 * is a double. Each case has its control: the same press outside the mode.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { toast, Toaster } from 'sonner';
// The source loads these lazily; pay that load at collection, not inside a
// case's clocked window (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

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
    isLoaded: true,
    hasCapabilities: () => true,
    can: () => true,
    cannot: () => false,
  };
  const fieldPerms = { canRead: () => true, canWrite: () => true, permissions: [] };
  return { ...actual, usePermissions: () => perms, useFieldPermissions: () => fieldPerms };
});

vi.mock('@object-ui/auth', async (importOriginal) => {
  // One identity, as the real session's.
  const auth = {
    user: { id: 'u1', name: 'Ada', image: null },
    activeOrganization: null,
    getAuthConfig: async () => ({ features: {} }),
  };
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useAuth: () => auth,
    useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
    createAuthenticatedFetch: () => (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
  };
});

vi.mock('./metadata-admin/useMetadata', async (importOriginal) => {
  // One identity: the data page's field catalog reads again for a new client.
  const client = { save: async () => ({}), get: async () => null, list: async () => [] };
  return { ...(await importOriginal<Record<string, unknown>>()), useMetadataClient: () => client };
});

/** What the /data list was last handed to read and write through; the list itself is the real one. */
const handed = vi.hoisted(() => ({ dataSource: null as any, inContext: null as any, adapter: null as any }));
vi.mock('@object-ui/plugin-list', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/plugin-list')>();
  const { useSchemaContext } = await import('@object-ui/react');
  return {
    ...actual,
    ListView: (props: React.ComponentProps<typeof actual.ListView>) => {
      handed.dataSource = props.dataSource;
      handed.inContext = useSchemaContext().dataSource;
      return <actual.ListView {...props} />;
    },
  };
});

import { ComponentRegistry, setSeveralCompanies } from '@object-ui/core';
import { I18nProvider } from '@object-ui/i18n';
import { AdapterCtx, DesignModeActions, FilterScopeProvider, MetadataCtx, SchemaRendererProvider, useAdapter, useSchemaContext } from '@object-ui/react';
import '@object-ui/components';
import '@object-ui/plugin-grid';
import '@object-ui/plugin-form';
import { registerAllFields } from '@object-ui/fields';
import { DesignModeProvider, useDesignModeController } from '../layout/designMode';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { __clearObjectTransferVerdicts } from './changeOwner';
import { DesignModeRecordForm } from './designModeRecords';
import { InterfaceListPage } from './InterfaceListPage';
import { ObjectDataPage } from './ObjectDataPage';
import { ObjectView } from './ObjectView';
import { PageView } from './PageView';
import { RecordFormPage } from './RecordFormPage';

registerAllFields();
/** A block of an app's page: what it finds to write through, by either way a block asks. */
ComponentRegistry.register('door-probe', (() => {
  handed.adapter = useAdapter();
  handed.inContext = useSchemaContext().dataSource;
  return <p>probe drawn</p>;
}) as never);

const WAIT = { timeout: 5000 };
const RECORDS = 'Records can’t be changed in Design mode.';
const ACTION = 'This action doesn’t run in Design mode.';
const VISIT = {
  name: 'visit',
  label: 'Visit',
  nameField: 'name',
  fields: {
    name: { type: 'text', label: 'Name' },
    status: { type: 'text', label: 'Status' },
    owner_id: { type: 'lookup', label: 'Owner', reference: 'sys_user' },
    owning_company_id: { type: 'lookup', label: 'Company', reference: 'sys_business_unit', readonly: true, system: true, hidden: true },
  },
  actions: [{ name: 'send', label: 'Send all', type: 'api', target: '/api/v1/send_all', locations: ['list'] }],
  listViews: { all: { name: 'all', label: 'All', type: 'grid', columns: ['name', 'status'] } },
};
const ROWS = [{ id: 'v1', name: 'Spring visit', status: 'open' }, { id: 'v2', name: 'Autumn visit', status: 'late' }];
const PAGE = {
  name: 'report',
  label: 'Report',
  type: 'app',
  regions: [{ name: 'main', components: [{ type: 'object-form', properties: { objectName: 'visit', mode: 'create', fields: ['name'] } }] }],
};
const PROBE_PAGE = { name: 'probe', label: 'Probe', type: 'app', regions: [{ name: 'main', components: [{ type: 'door-probe', properties: {} }] }] };

const WRITES = ['create', 'update', 'delete', 'bulkUpdate', 'bulkDelete', 'updateRecords', 'batchTransaction', 'importRecords', 'createImportJob'] as const;
let adapter: Record<string, Mock<(...args: any[]) => any>>;
let door: Mock<(...args: any[]) => any>;
const onEdit = vi.fn();
const sentTo = (path: string) => door.mock.calls.filter(([url]) => String(url).includes(path));

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  setSeveralCompanies(true);
  __clearObjectTransferVerdicts();
  onEdit.mockClear();
  adapter = {
    find: vi.fn(async (object: string) => (object === 'visit' ? { data: ROWS, total: 2 } : { data: [], total: 0 })),
    findOne: vi.fn(async () => ROWS[0]),
    getObjectSchema: vi.fn(async () => VISIT),
    onMutation: vi.fn(() => () => {}),
    // The two bulk dialogs ask it what else would move; no case waits for the answer.
    getClient: vi.fn(() => ({ data: { changeOwnerCascades: () => new Promise(() => {}), previewMoveToCompany: () => new Promise(() => {}) } })),
  };
  for (const name of WRITES) adapter[name] = vi.fn(async () => ({ ...ROWS[0] }));
  door = vi.fn(async (url: unknown) =>
    new Response(JSON.stringify(String(url).endsWith('/security/explain') ? { allowed: true } : { data: [] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    }));
  vi.stubGlobal('fetch', door);
});

afterEach(() => {
  act(() => { toast.dismiss(); });
  cleanup();
  setSeveralCompanies(false);
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** The app's shell, reduced to its Design mode and what `ConsoleLayout` draws its pages in. */
function Shell({ children }: { children: React.ReactNode }) {
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
  return (
    <DesignModeProvider value={mode}>
      <DesignModeActions active={mode.active}>
        <button type="button" onClick={() => { mode.enter(); }}>Enter the mode</button>
        {children}
      </DesignModeActions>
    </DesignModeProvider>
  );
}
function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
}
const address = () => screen.getByTestId('address').textContent;

function inApp(path: string, route: string, element: React.ReactNode) {
  const metadata = {
    apps: [], objects: [VISIT], dashboards: [], reports: [], pages: [PAGE, PROBE_PAGE],
    loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
    getItem: async () => null, getItemsByType: () => [], getTypeStatus: () => 'ready',
  };
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <ExpressionProvider user={{ id: 'u1', name: 'Ada', positions: ['org_admin'] }} features={{}}>
        <MetadataCtx.Provider value={metadata as never}>
          <AdapterCtx.Provider value={adapter as never}>
            <SchemaRendererProvider dataSource={adapter as never}>
              <FilterScopeProvider currentUserId="u1" currentOrgId="o1">
                <MemoryRouter initialEntries={[path]}>
                  <Address />
                  <Shell>
                    <Routes>
                      <Route path={route} element={element} />
                      <Route path="*" element={<p>elsewhere</p>} />
                    </Routes>
                  </Shell>
                </MemoryRouter>
              </FilterScopeProvider>
            </SchemaRendererProvider>
          </AdapterCtx.Provider>
        </MetadataCtx.Provider>
      </ExpressionProvider>
      <Toaster />
    </I18nProvider>,
  );
}

const click = (el: Element) => act(async () => { fireEvent.click(el); });
const enter = () => click(screen.getByRole('button', { name: 'Enter the mode' }));
const says = (sentence: string) => screen.findByText(sentence, undefined, WAIT);
const expectNothingWritten = () => {
  for (const name of WRITES) expect(adapter[name], name).not.toHaveBeenCalled();
};

describe('beside an object\'s list', () => {
  const list = async (mode: boolean) => {
    inApp('/apps/crm/visit/view/all', '/apps/:appName/:objectName/view/:viewId', <ObjectView dataSource={adapter as never} objects={[VISIT]} onEdit={onEdit} />);
    await screen.findByText('open', undefined, WAIT);
    if (mode) await enter();
  };
  const openImport = async () => {
    const menu = await screen.findByTestId('object-view-import-export', undefined, WAIT);
    await act(async () => { fireEvent.keyDown(menu, { key: 'Enter' }); });
    await click(await screen.findByTestId('object-view-import-button', undefined, WAIT));
  };
  /** Tick both rows and press this entry of the selection's bar, its More included. */
  const pressBulk = async (name: string) => {
    const boxes = await waitFor(() => {
      const found = Array.from(document.querySelectorAll('tbody [role="checkbox"]'));
      expect(found).toHaveLength(2);
      return found;
    }, WAIT);
    for (const box of boxes) await click(box);
    // Drawn once the server has said that this person may transfer.
    await waitFor(() => expect(sentTo('/security/explain').length).toBeGreaterThan(0), WAIT);
    const drawn = () => screen.queryByTestId(`bulk-action-${name}`) ?? screen.queryByTestId('selection-actions-more');
    await waitFor(() => expect(drawn()).toBeTruthy(), WAIT);
    const direct = screen.queryByTestId(`bulk-action-${name}`);
    if (direct) return click(direct);
    await act(async () => { fireEvent.pointerDown(screen.getByTestId('selection-actions-more'), { button: 0, ctrlKey: false, pointerType: 'mouse' }); });
    return click(await screen.findByTestId(`row-context-bulk-${name}`, undefined, WAIT));
  };

  it('the object\'s own action: not sent in Design mode, and says why', async () => {
    await list(true);
    await click(await screen.findByRole('button', { name: 'Send all' }, WAIT));
    expect(await says(ACTION)).toBeInTheDocument();
    expect(sentTo('/actions/visit/')).toEqual([]);
  });
  it('the object\'s own action: sent outside it', async () => {
    await list(false);
    await click(await screen.findByRole('button', { name: 'Send all' }, WAIT));
    await waitFor(() => expect(sentTo('/actions/visit/')).toHaveLength(1), WAIT);
  });

  it('New: opens no form in Design mode, and says why', async () => {
    await list(true);
    await click(await screen.findByTestId('object-view-new-button', undefined, WAIT));
    expect(await says(RECORDS)).toBeInTheDocument();
    expect(onEdit).not.toHaveBeenCalled();
  });
  it('New: opens the form outside it', async () => {
    await list(false);
    await click(await screen.findByTestId('object-view-new-button', undefined, WAIT));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['Import', openImport],
    ['Change Owner', () => pressBulk('sys_change_owner')],
    ['Move to Another Company', () => pressBulk('sys_move_company')],
  ])('%s: opens nothing in Design mode, and says why', async (_name, press) => {
    await list(true);
    await press();
    expect(await says(RECORDS)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expectNothingWritten();
  });
  it.each([
    ['Import', openImport],
    ['Change Owner', () => pressBulk('sys_change_owner')],
    ['Move to Another Company', () => pressBulk('sys_move_company')],
  ])('%s: opens its dialog outside it', async (_name, press) => {
    await list(false);
    await press();
    expect(await screen.findByRole('dialog', undefined, WAIT)).toBeInTheDocument();
  });
});

describe('an object\'s /data list', () => {
  const data = async (mode: boolean) => {
    inApp('/apps/crm/visit/data', '/apps/:appName/:objectName/data', <ObjectDataPage dataSource={adapter as never} objects={[VISIT]} />);
    await screen.findByText('open', undefined, WAIT);
    if (mode) await enter();
  };
  const cell = async () => {
    const text = await screen.findByText('open', undefined, WAIT);
    return text.closest('td') ?? text;
  };

  it('opens no cell in Design mode, and says why', async () => {
    await data(true);
    fireEvent.doubleClick(await cell());
    expect(await says(RECORDS)).toBeInTheDocument();
    expect(screen.queryByDisplayValue('open')).toBeNull();
    expectNothingWritten();
  });

  it('opens no New in Design mode, and says why', async () => {
    await data(true);
    await click(screen.getByTestId('object-data-new-button'));
    expect(await says(RECORDS)).toBeInTheDocument();
    expect(address()).toBe('/apps/crm/visit/data');
    expectNothingWritten();
  });

  it('opens New outside it', async () => {
    await data(false);
    await click(screen.getByTestId('object-data-new-button'));
    await waitFor(() => expect(address()).toBe('/apps/crm/visit/new'), WAIT);
  });

  it('saves a cell outside it', async () => {
    await data(false);
    fireEvent.doubleClick(await cell());
    const box = await screen.findByDisplayValue('open', undefined, WAIT);
    fireEvent.change(box, { target: { value: 'closed' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(adapter.update.mock.calls[0]?.slice(0, 3)).toEqual(['visit', 'v1', { status: 'closed' }]), WAIT);
  });
});

/** Outside the mode this way in is the page's own; inside it, one that refuses a write with the sentence. */
async function expectHeldInTheMode(door: 'dataSource' | 'inContext' | 'adapter') {
  await waitFor(() => expect(handed[door]).toBe(adapter), WAIT);
  await enter();
  await expect(handed[door].update('visit', 'v1', {})).rejects.toMatchObject({ userMessage: RECORDS });
  expectNothingWritten();
}

describe('what a page hands its blocks to write through', () => {
  // A dragged card is written through the list's own source, a moved Gantt bar
  // and a timesheet's cell through the renderer context's.
  it.each(['dataSource', 'inContext'] as const)('the /data list\'s %s is held in Design mode alone', async (door) => {
    inApp('/apps/crm/visit/data', '/apps/:appName/:objectName/data', <ObjectDataPage dataSource={adapter as never} objects={[VISIT]} />);
    await screen.findByText('open', undefined, WAIT);
    await expectHeldInTheMode(door);
  });
  it.each(['adapter', 'inContext'] as const)('the app page\'s %s is held in Design mode alone', async (door) => {
    inApp('/apps/crm/page/probe', '/apps/:appName/page/:pageName', <PageView />);
    await screen.findByText('probe drawn', undefined, WAIT);
    await expectHeldInTheMode(door);
  });
});

describe('Add record on an interface list page', () => {
  const list = async () => {
    inApp('/apps/crm/page/visits', '/apps/:appName/page/:pageName', (
      <InterfaceListPage page={{ name: 'visits', label: 'Visits', type: 'list', interfaceConfig: { source: 'visit', columns: ['name', 'status'], addRecord: { enabled: true } } } as never} />
    ));
    return screen.findByTestId('add-record-button', undefined, WAIT);
  };

  it('opens no form in Design mode, and says why', async () => {
    await list();
    await enter();
    await click(screen.getByTestId('add-record-button'));
    expect(await says(RECORDS)).toBeInTheDocument();
    expect(address()).toBe('/apps/crm/page/visits');
  });
  it('opens the form outside it', async () => {
    await click(await list());
    await waitFor(() => expect(address()).toBe('/apps/crm/page/visits?form=new&formObject=visit'), WAIT);
  });
});

describe.each([
  ['the record form at its own address', () => inApp('/apps/crm/visit/new', '/apps/:appName/:objectName/new', <RecordFormPage mode="create" objects={[VISIT]} />)],
  ['a form on the app\'s own page', () => inApp('/apps/crm/page/report', '/apps/:appName/page/:pageName', <PageView />)],
  ['the console\'s record form', () => inApp('/apps/crm/visit', '/apps/:appName/:objectName', (
    <DesignModeRecordForm
      schema={{ type: 'object-form', formType: 'modal', objectName: 'visit', mode: 'create', title: 'New visit', open: true, onOpenChange: () => {}, fields: ['name'] } as never}
      dataSource={adapter as never}
    />
  ))],
] as const)('%s', (_name, draw) => {
  const save = async (mode: boolean) => {
    draw();
    await waitFor(() => expect(document.querySelector('input[name="name"]')).toBeTruthy(), WAIT);
    // Behind a dialog the button is hidden from the accessibility tree.
    if (mode) await click(screen.getByText('Enter the mode'));
    fireEvent.change(document.querySelector('input[name="name"]')!, { target: { value: 'Harbor' } });
    await act(async () => { fireEvent.submit(document.querySelector('form')!); });
  };

  it('saves nothing in Design mode, and says why', async () => {
    await save(true);
    expect((await screen.findAllByText(RECORDS, undefined, WAIT)).length).toBeGreaterThan(0);
    expectNothingWritten();
  });
  it('saves outside it', async () => {
    await save(false);
    await waitFor(() => expect(adapter.create.mock.calls[0]?.slice(0, 2)).toEqual(['visit', expect.objectContaining({ name: 'Harbor' })]), WAIT);
  });
});
