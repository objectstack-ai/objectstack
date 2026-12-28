// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46324 — html, react and interface list pages, in Studio's page
 * editor: nothing on them is saved.
 *
 * Only a page of blocks was drawn over the read-only data source, so Save on
 * an html or a react page created a record, and a cell of a list page edited
 * its record. Two small writes went past the data source on every kind: a file
 * put in a file field, and the choice behind "Show N empty fields".
 *
 * The three pages, their blocks and the shell's own `useAdapter()` are real;
 * the adapter, the upload door and the preference store are doubles, mounted
 * where the console mounts its own. Each kind has its control beside it: the
 * same page outside the editor still writes.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Toaster } from 'sonner';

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

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
}));

// The source half of an html or react page is not under test, and asks for
// Monaco: offline, so no CDN script is requested.
vi.mock('@monaco-editor/react', () => {
  const Editor = () => null;
  return { Editor, default: Editor, loader: { init: () => Promise.reject(new Error('offline')) } };
});
vi.mock('@object-ui/plugin-editor', () => ({ configureBundledMonaco: () => Promise.resolve() }));

import { CAP_REACT_PAGES, enableCapability } from '@object-ui/core';
import { UploadProvider } from '@object-ui/fields';
import { I18nProvider } from '@object-ui/i18n';
import {
  ActionProvider,
  AdapterCtx,
  MetadataCtx,
  RecordPagePreferencesProvider,
  SchemaRenderer,
  SchemaRendererProvider,
  useAdapter,
  useRecordPagePreferences,
} from '@object-ui/react';
import '@object-ui/components';
import '@object-ui/plugin-detail';
import '@object-ui/plugin-form';
import '@object-ui/plugin-grid';
import '@object-ui/plugin-view';
// The source loads these lazily; pay that load at collection, not inside a
// case's clocked window.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { InterfaceListPage } from '../../InterfaceListPage';
import { useRecordDiscussion } from '../../useRecordDiscussion';
import '../../../console/cloud-connection/CloudConnectionPanel';
import '../../../console/connect/ConnectAgentWidget';
import '../../global-notifications-renderer';
import { pageKindNode } from '../../pageKindNode';
import { PagePreview } from './PagePreview';
import { ReadOnlyPreview } from './ReadOnlyPreview';
import { ViewPreview } from './ViewPreview';
import { CLIENT_READS, CONTRACT_MEMBERS } from './readOnlyCanvasDataSource';

enableCapability(CAP_REACT_PAGES);

const SENTENCE = /Nothing is saved from here/;
const WAIT = { timeout: 5000 };
const VISIT = {
  name: 'visit',
  label: 'Visit',
  managedBy: 'platform',
  nameField: 'name',
  fields: {
    name: { type: 'text', label: 'Name' },
    status: { type: 'text', label: 'Status' },
    photo: { type: 'file', label: 'Photo' },
  },
};
const ROW = { id: 'v1', name: 'Spring visit', status: 'open' };

const WRITES = Object.entries(CONTRACT_MEMBERS)
  .filter(([, kind]) => kind === 'write')
  .map(([name]) => name);

type Spy = Mock<(...args: any[]) => any>;
type Spies = Record<string, Spy>;
let adapter: Spies;
let client: { data: Spies; oauth: { authorizedClients: Spies } };
let upload: Spy;
let savePreference: Spy;
let sent: string[];

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  client = {
    data: { find: vi.fn(async () => ({ records: [ROW] })), update: vi.fn(async () => ({})) },
    oauth: { authorizedClients: { list: vi.fn(async () => ({ clients: [], truncated: false })), withdraw: vi.fn(async () => ({})) } },
  };
  adapter = {
    find: vi.fn(async (object: string) =>
      object === 'visit' ? { data: [ROW], total: 1 } : { data: [], total: 0 }),
    findOne: vi.fn(async () => ROW),
    getObjectSchema: vi.fn(async () => VISIT),
    getClient: vi.fn(() => client),
    onMutation: vi.fn(() => () => {}),
  };
  for (const name of WRITES) adapter[name] = vi.fn(async () => ({ id: 'new' }));
  upload = vi.fn(async (file: File) => ({ url: '/f', name: file.name, size: 1 }));
  savePreference = vi.fn();
  sent = [];
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: RequestInit) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method !== 'GET') sent.push(`${method} ${String(input instanceof Request ? input.url : input)}`);
    const path = String(input instanceof Request ? input.url : input);
    const body = path.includes('/cloud-connection/status')
      ? { success: true, data: { environmentId: null, bound: false, connection: null } }
      : path.endsWith('/discovery') ? { data: { routes: { mcp: '/api/v1/mcp' } } } : { data: [] };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The console around the page, as it stands over Studio and the running app alike. */
function inConsole(children: React.ReactNode) {
  const metadata = {
    apps: [], objects: [VISIT], dashboards: [], reports: [], pages: [],
    loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
    getItem: async () => null, getItemsByType: () => [], getTypeStatus: () => 'ready',
  };
  const preferences = { get: () => ({}), update: savePreference };
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MetadataCtx.Provider value={metadata as never}>
        <AdapterCtx.Provider value={adapter as never}>
          <SchemaRendererProvider dataSource={adapter as never}>
            <UploadProvider adapter={{ name: 'console', upload } as never}>
              <RecordPagePreferencesProvider value={preferences as never}>
                <ActionProvider>
                  <MemoryRouter initialEntries={['/studio/pkg/page/visits']}>{children}</MemoryRouter>
                </ActionProvider>
              </RecordPagePreferencesProvider>
            </UploadProvider>
          </SchemaRendererProvider>
        </AdapterCtx.Provider>
      </MetadataCtx.Provider>
      <Toaster />
    </I18nProvider>,
  );
}

const inEditor = (draft: Record<string, unknown>, editing: boolean) =>
  inConsole(
    <PagePreview
      type="page"
      name={draft.name as string}
      draft={draft}
      editing={editing}
      selection={null}
      onSelectionChange={() => {}}
      onPatch={vi.fn() as never}
      locale="en-US"
    />,
  );

/** The page as the running app draws a source page. */
const onThePage = (draft: Record<string, unknown>) =>
  inConsole(<SchemaRenderer schema={{ ...draft, ...pageKindNode(draft as never) } as never} />);

const expectNothingWritten = () => {
  for (const name of WRITES) expect(adapter[name], name).not.toHaveBeenCalled();
  expect(client.data.update).not.toHaveBeenCalled();
  expect(upload).not.toHaveBeenCalled();
  expect(savePreference).not.toHaveBeenCalled();
  // The access check and the lock check are questions asked by POST; they change nothing.
  expect(sent.filter((call) => !/\/security\/explain$|\/data\/visit\/locks$/.test(call))).toEqual([]);
};

const FACES = [['Design', true], ['Preview', false]] as const;

const HTML_PAGE = {
  name: 'new_visit',
  label: 'New visit',
  type: 'app',
  kind: 'html',
  source: '<flex direction="col"><object-form objectName="visit" mode="create" fields={["name"]} submitText="Save visit" /></flex>',
};
const REACT_PAGE = {
  name: 'new_visit',
  label: 'New visit',
  type: 'app',
  kind: 'react',
  source: `
function Page() {
  const adapter = useAdapter();
  const [rows, setRows] = React.useState([]);
  React.useEffect(() => { adapter.find('visit', {}).then((r) => setRows(r.data)); }, [adapter]);
  return (
    <div>
      <p>{rows.map((r) => r.name).join(', ')}</p>
      <ObjectForm objectName="visit" mode="create" fields={['name']} submitText="Save visit" />
      <button onClick={() => { adapter.create('visit', { name: 'Typed' }).catch(() => {}); }}>Quick add</button>
      <button onClick={() => { adapter.getClient().data.update('visit', 'v1', {}).catch(() => {}); }}>Close visit</button>
    </div>
  );
}`,
};
const LIST_PAGE = {
  name: 'visits',
  label: 'Visits',
  type: 'list',
  interfaceConfig: { source: 'visit', columns: ['name', 'status'] },
};

async function submitTheForm() {
  fireEvent.change(await screen.findByLabelText(/Name/, undefined, WAIT), { target: { value: 'Autumn visit' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save visit' }));
}

describe.each(FACES)('an html page, in %s', (_face, editing) => {
  it('sends nothing when its form is saved, and says why', async () => {
    inEditor(HTML_PAGE, editing);
    await submitTheForm();
    expect((await screen.findAllByText(SENTENCE)).length).toBeGreaterThan(0);
    expectNothingWritten();
  });
});

describe.each(FACES)('a react page, in %s', (_face, editing) => {
  it('reads the records, and sends nothing when its form is saved', async () => {
    inEditor(REACT_PAGE, editing);
    expect(await screen.findByText('Spring visit', undefined, WAIT)).toBeInTheDocument();
    await submitTheForm();
    expect((await screen.findAllByText(SENTENCE)).length).toBeGreaterThan(0);
    expectNothingWritten();
  });

  it.each(['Quick add', 'Close visit'])('its own code writes nothing through the adapter: %s', async (name) => {
    inEditor(REACT_PAGE, editing);
    fireEvent.click(await screen.findByRole('button', { name }, WAIT));
    await act(async () => {});
    expectNothingWritten();
  });
});

const cellOf = async () => {
  const text = await screen.findByText('open', undefined, WAIT);
  return text.closest('td') ?? text;
};

describe.each(FACES)('an interface list page, in %s', (_face, editing) => {
  it('draws the rows and opens no cell for editing', async () => {
    inEditor(LIST_PAGE, editing);
    fireEvent.doubleClick(await cellOf());
    await act(async () => {});
    expect(screen.queryByDisplayValue('open')).toBeNull();
    // The view did not turn editing off, and is not said to have.
    expect(await screen.findByText(/edited in this preview/, undefined, WAIT)).toBeInTheDocument();
    expectNothingWritten();
  });

  it('says the view turned editing off where the view did', async () => {
    inEditor({ ...LIST_PAGE, interfaceConfig: { ...LIST_PAGE.interfaceConfig, userActions: { editInline: false } } }, editing);
    fireEvent.doubleClick(await cellOf());
    expect(await screen.findByText(/turned off for this view/, undefined, WAIT)).toBeInTheDocument();
  });

  it('writes nothing when every control in a record drawer is pressed', async () => {
    inEditor(LIST_PAGE, editing);
    fireEvent.click(await screen.findByText('Spring visit', undefined, WAIT));
    const drawer = await screen.findByRole('dialog', undefined, WAIT);
    await within(drawer).findByRole('toolbar', undefined, WAIT);
    expect(within(drawer).queryByRole('button', { name: /favorite/i })).toBeNull();
    const pressed = new Set<Element>();
    // Two rounds: a press may draw the control the write hangs on.
    for (let round = 0; round < 2; round += 1) {
      for (const control of within(drawer).queryAllByRole('button', { hidden: true })) {
        if (/^close$/i.test(control.getAttribute('aria-label') ?? control.textContent ?? '')) continue;
        pressed.add(control);
        await act(async () => { fireEvent.click(control); });
      }
    }
    expect(pressed.size).toBeGreaterThan(0);
    expectNothingWritten();
  });
});

describe('the same pages, in the running app', () => {
  it.each([['html', HTML_PAGE], ['react', REACT_PAGE]])('an %s page saves its form', async (_kind, page) => {
    onThePage(page);
    await submitTheForm();
    await waitFor(() => expect(adapter.create).toHaveBeenCalledWith('visit', expect.objectContaining({ name: 'Autumn visit' })));
  });

  it('a list page saves a cell', async () => {
    inConsole(<InterfaceListPage page={LIST_PAGE} />);
    fireEvent.doubleClick(await cellOf());
    const box = await screen.findByDisplayValue('open', undefined, WAIT);
    fireEvent.change(box, { target: { value: 'closed' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(adapter.update).toHaveBeenCalled(), WAIT);
  });
});

describe('the record drawer of a list page, in the running app', () => {
  it('offers the star the preview leaves out', async () => {
    inConsole(<InterfaceListPage page={LIST_PAGE} />);
    fireEvent.click(await screen.findByText('Spring visit', undefined, WAIT));
    const drawer = await screen.findByRole('dialog', undefined, WAIT);
    expect(await within(drawer).findByRole('button', { name: /favorite/i }, WAIT)).toBeInTheDocument();
  });
});

/** What a page writes through besides the data source, asked where a block asks. */
describe('the two small writes, and the rest a block may reach', () => {
  const FILE_FORM = {
    type: 'object-form',
    objectName: 'visit',
    mode: 'create',
    fields: ['photo'],
  };
  const putAFile = async () => {
    const input = await waitFor(() => {
      const found = document.querySelector<HTMLInputElement>('input[type="file"]');
      expect(found).not.toBeNull();
      return found!;
    }, WAIT);
    fireEvent.change(input, { target: { files: [new File(['x'], 'visit.png', { type: 'image/png' })] } });
  };

  it('a file put in a file field is not uploaded, and says why', async () => {
    inConsole(<ReadOnlyPreview locale="en-US"><SchemaRenderer schema={FILE_FORM as never} /></ReadOnlyPreview>);
    await putAFile();
    expect((await screen.findAllByText(SENTENCE)).length).toBeGreaterThan(0);
    expect(upload).not.toHaveBeenCalled();
  });

  it('on the page the file is uploaded', async () => {
    inConsole(<SchemaRenderer schema={FILE_FORM as never} />);
    await putAFile();
    await waitFor(() => expect(upload).toHaveBeenCalled());
  });

  it('there is no store for the reader\'s record-page choices, and there is one on the page', () => {
    const seen: unknown[] = [];
    const Probe = () => { seen.push(useRecordPagePreferences()); return null; };
    inConsole(<ReadOnlyPreview><Probe /></ReadOnlyPreview>);
    expect(seen.at(-1)).toBeNull();
    cleanup();
    inConsole(<Probe />);
    expect(seen.at(-1)).not.toBeNull();
  });

  it('the client reads what is listed and refuses every other call', async () => {
    let handed: typeof client | undefined;
    const Probe = () => {
      handed = (useAdapter() as unknown as { getClient(): typeof client }).getClient();
      return null;
    };
    inConsole(<ReadOnlyPreview locale="en-US"><Probe /></ReadOnlyPreview>);
    await expect(handed!.data.find('visit', {})).resolves.toEqual({ records: [ROW] });
    await expect(handed!.oauth.authorizedClients.list()).resolves.toEqual({ clients: [], truncated: false });
    await expect(handed!.data.update('visit', 'v1', {})).rejects.toMatchObject({ userMessage: expect.stringMatching(SENTENCE) });
    await expect(handed!.oauth.authorizedClients.withdraw('c1')).rejects.toMatchObject({ userMessage: expect.stringMatching(SENTENCE) });
    expect(client.data.update).not.toHaveBeenCalled();
    expect(client.oauth.authorizedClients.withdraw).not.toHaveBeenCalled();
  });

  it('lists no call that writes among the client\'s reads', () => {
    const last = [...CLIENT_READS].map((path) => path.split('.').at(-1)!);
    expect(last.filter((name) => !/^(find|get|query|list|describe|preview|changeOwnerCascades|defaultCompany)/.test(name))).toEqual([]);
  });

  it('a refusal the page\'s own code does not catch is said on screen', async () => {
    let handed: { create(object: string, data: unknown): Promise<unknown> } | undefined;
    const Probe = () => { handed = useAdapter() as never; return null; };
    inConsole(<ReadOnlyPreview locale="en-US"><Probe /></ReadOnlyPreview>);
    const reason = await handed!.create('visit', {}).catch((err: unknown) => err);
    const event = new Event('unhandledrejection', { cancelable: true }) as Event & { reason?: unknown };
    event.reason = reason;
    act(() => { window.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    expect(await screen.findByText(SENTENCE)).toBeInTheDocument();
  });

  it('offers no write on a record\'s comments, and offers them on the page', () => {
    let discussion: ReturnType<typeof useRecordDiscussion> | undefined;
    const Probe = () => {
      discussion = useRecordDiscussion({
        dataSource: adapter as never,
        objectName: 'visit',
        recordId: 'v1',
        currentUser: { id: 'u1', name: 'Ada' },
        feedsEnabled: true,
        objects: [VISIT],
        t: ((key: string) => key) as never,
        confirmHandler: async () => true,
        authFetch: fetch,
        mentionRosterFor: () => [],
        verdictsWanted: false,
      } as never);
      return null;
    };
    const writes = () => Object.entries(discussion!)
      .filter(([name, value]) => /^on[A-Z]/.test(name) && value !== undefined)
      .map(([name]) => name);
    inConsole(<ReadOnlyPreview><Probe /></ReadOnlyPreview>);
    expect(writes()).toEqual([]);
    cleanup();
    inConsole(<Probe />);
    expect(writes()).toContain('onAddComment');
  });

  // Each posts with a fetch of its own: binds the cloud connection, makes an
  // API key, marks notifications read. The last match is the control itself: the
  // connect page also has a button above that only opens the key form.
  it.each([
    ['cloud-connection:panel', /connect/i],
    ['mcp:connect-agent', /new api key/i],
    ['global:notifications', undefined],
  ])('%s cannot be pressed, and can on the page', async (type, name) => {
    const block = <SchemaRenderer schema={{ type } as never} />;
    const control = async () => (await screen.findAllByRole('button', { name, hidden: true }, WAIT)).at(-1)!;
    inConsole(<ReadOnlyPreview locale="en-US">{block}</ReadOnlyPreview>);
    expect((await control()).closest('[inert]')).not.toBeNull();
    cleanup();
    inConsole(block);
    expect((await control()).closest('[inert]')).toBeNull();
  });

  it('a refusal is still said after one of several previews is gone', async () => {
    let handed: { create(object: string, data: unknown): Promise<unknown> } | undefined;
    const Probe = () => { handed = useAdapter() as never; return null; };
    const Two = () => {
      const [both, setBoth] = React.useState(true);
      return (
        <>
          <button onClick={() => setBoth(false)}>Remove one</button>
          {both && <ReadOnlyPreview locale="en-US"><i /></ReadOnlyPreview>}
          <ReadOnlyPreview locale="en-US"><Probe /></ReadOnlyPreview>
        </>
      );
    };
    inConsole(<Two />);
    fireEvent.click(screen.getByText('Remove one'));
    const event = new Event('unhandledrejection', { cancelable: true }) as Event & { reason?: unknown };
    event.reason = await handed!.create('visit', {}).catch((err: unknown) => err);
    act(() => { window.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
  });
});

/**
 * objectstack#46388 — the view editor's own preview, which is not a page and
 * drew the draft over the writable adapter.
 */
describe('a view, in the view editor', () => {
  const VIEW = { type: 'grid', columns: ['name', 'status'], inlineEdit: true };
  const inViewEditor = (draft: Record<string, unknown>, editing: boolean) =>
    inConsole(<ViewPreview type="view" name="visit.all" draft={draft} editing={editing} locale="en-US" />);
  const viewDraft = (config: Record<string, unknown>) =>
    ({ name: 'visit.all', object: 'visit', viewKind: 'list', config });
  const editTheCell = async () => {
    const box = await screen.findByDisplayValue('open', undefined, WAIT);
    fireEvent.change(box, { target: { value: 'closed' } });
    fireEvent.keyDown(box, { key: 'Enter' });
  };

  it.each(FACES)('opens no cell for editing in %s, and the cell says it is a preview', async (_face, editing) => {
    inViewEditor(viewDraft(VIEW), editing);
    fireEvent.doubleClick(await cellOf());
    expect(await screen.findByText(/edited in this preview/, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByDisplayValue('open')).toBeNull();
    expectNothingWritten();
  });

  it('deletes nothing from a row\'s menu, and says why', async () => {
    inViewEditor(viewDraft(VIEW), false);
    await cellOf();
    fireEvent.pointerDown(await screen.findByRole('button', { name: /row actions|open menu|actions/i }, WAIT), { button: 0, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('menuitem', { name: /delete/i }, WAIT));
    fireEvent.click(within(await screen.findByRole('alertdialog', undefined, WAIT)).getByRole('button', { name: /delete/i }));
    expect((await screen.findAllByText(SENTENCE, undefined, WAIT)).length).toBeGreaterThan(0);
    expectNothingWritten();
  });

  it('saves nothing from a draft that is one bare block', async () => {
    inViewEditor({ type: 'object-grid', objectName: 'visit', columns: ['name', 'status'], editable: true }, false);
    fireEvent.doubleClick(await cellOf());
    await editTheCell();
    expect((await screen.findAllByText(SENTENCE, undefined, WAIT)).length).toBeGreaterThan(0);
    expectNothingWritten();
  });

  it('in the running app the same view saves a cell', async () => {
    inConsole(
      <SchemaRenderer
        schema={{ type: 'object-view', objectName: 'visit', defaultListView: 'all', listViews: { all: { label: 'All', ...VIEW } } } as never}
      />,
    );
    fireEvent.doubleClick(await cellOf());
    await editTheCell();
    await waitFor(() => expect(adapter.update).toHaveBeenCalled(), WAIT);
  });
});
