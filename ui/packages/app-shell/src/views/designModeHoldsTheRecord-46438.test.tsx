// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46438 — a record is read and not written while the app is in
 * Design mode, on its own page and in a drawer: no field opens, the header's
 * entries that change it are off with the reason, its own actions do not run,
 * a related list's New, Import and Edit open nothing, and nothing can be
 * commented on, attached or reminded. Outside the mode each works as before.
 *
 * The record view, its drawer and the mode's controller are real; the data
 * source is a double.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast, Toaster } from 'sonner';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/lint';

vi.mock('@object-ui/auth', async (importOriginal) => {
  const auth = { user: { id: 'u1', name: 'Ada' }, activeOrganization: null };
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useAuth: () => auth,
    createAuthenticatedFetch: () => (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
  };
});
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

import { I18nProvider } from '@object-ui/i18n';
import { ComponentRegistry } from '@object-ui/core';
import { AdapterCtx, DesignModeActions, MetadataCtx, SchemaRendererProvider, useRecordContext, useAdapter, useRelatedRecordActions, useSchemaContext, type RelatedRecordHandlers } from '@object-ui/react';
import '@object-ui/components';
import '@object-ui/plugin-grid';
import '@object-ui/plugin-detail';
import { FavoritesProvider } from '../context/FavoritesProvider';
import { AuthorizedAssistantsSection } from '../console/connect/AuthorizedAccessList';
import { DeveloperNamespaceGate } from '../console/connect/DeveloperNamespaceGate';
import { DesignModeProvider, useDesignModeController } from '../layout/designMode';
import { RecordApprovalsPanel } from './RecordApprovalsPanel';
import { RecordAttachmentsPanel } from './RecordAttachmentsPanel';
import { RecordDetailView } from './RecordDetailView';
import { RelatedRecordActionsBridge } from './RelatedRecordActionsBridge';
import { useRecordDiscussion, type RecordDiscussionInput } from './useRecordDiscussion';

const WAIT = { timeout: 5000 };
const RECORDS = 'Records can’t be changed in Design mode.';
const ACTION = 'This action doesn’t run in Design mode.';
const LEAD = {
  name: 'crm_lead',
  label: 'Lead',
  nameField: 'name',
  fields: { name: { type: 'text', label: 'Name' }, phone: { type: 'text', label: 'Phone' } },
  actions: [{ name: 'qualify', label: 'Qualify', type: 'api', target: '/api/v1/qualify', locations: ['record_page'] }],
};
const TASK = {
  name: 'crm_task',
  label: 'Task',
  nameField: 'name',
  fields: {
    name: { type: 'text', label: 'Name' },
    phone: { type: 'text', label: 'Phone' },
    lead: { type: 'lookup', label: 'Lead', reference: 'crm_lead', required: true },
  },
};
const OBJECTS = [LEAD, TASK];
const PHONE: Record<string, string> = { crm_lead: '555-0100', crm_task: '555-0199' };

/** A block of an authored record page: what it finds to write through, by each way a block asks. */
const handed: { onRecord?: any; inContext?: any; fromShell?: any } = {};
ComponentRegistry.register('door-probe', (() => {
  handed.onRecord = useRecordContext()?.dataSource;
  handed.inContext = useSchemaContext().dataSource;
  handed.fromShell = useAdapter();
  return <p>probe drawn</p>;
}) as never);
ComponentRegistry.register('assistants-probe', (() => (
  <DeveloperNamespaceGate><AuthorizedAssistantsSection forUserId="u2" /></DeveloperNamespaceGate>
)) as never);
const PROBE_PAGE = {
  name: 'crm_lead_detail', label: 'Detail', type: 'record', object: 'crm_lead', kind: 'full', isDefault: true,
  regions: [{ name: 'main', width: 'full', components: [{ type: 'door-probe', properties: {} }] }],
};

const WRITES = ['create', 'update', 'delete', 'updateRecords', 'batchTransaction'] as const;
let adapter: Record<string, Mock<(...args: any[]) => any>>;
let door: Mock<(...args: any[]) => any>;
const onEdit = vi.fn();
const actionsSent = () => door.mock.calls.filter(([url]) => String(url).includes('/actions/crm_lead/'));

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  onEdit.mockClear();
  adapter = {
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(async (object: string, id: string) => ({ id, name: `${object} ${id}`, phone: PHONE[object] })),
    getObjectSchema: vi.fn(async (name: string) => OBJECTS.find((o) => o.name === name) ?? null),
    onMutation: vi.fn(() => () => {}),
  };
  for (const name of WRITES) adapter[name] = vi.fn(async () => ({}));
  door = vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', door);
});

afterEach(() => {
  act(() => { toast.dismiss(); });
  cleanup();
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
        <button type="button" onClick={mode.cancel}>Leave the mode</button>
        {children}
      </DesignModeActions>
    </DesignModeProvider>
  );
}

function inApp(element: React.ReactNode, state?: unknown, pages: unknown[] = []) {
  const metadata = {
    objects: OBJECTS, pages, apps: [], loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
    getItem: async () => null, getItemsByType: (type: string) => (type === 'page' ? pages : []), getTypeStatus: () => 'ready',
  };
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MetadataCtx.Provider value={metadata as never}>
        <FavoritesProvider>
          <AdapterCtx.Provider value={adapter as never}>
          <SchemaRendererProvider dataSource={adapter as never}>
            <MemoryRouter initialEntries={[{ pathname: '/apps/crm/crm_lead/record/L-1', state }]}>
              <Shell><Routes><Route path="/apps/:appName/:objectName/record/:recordId" element={element} /></Routes></Shell>
            </MemoryRouter>
          </SchemaRendererProvider>
          </AdapterCtx.Provider>
        </FavoritesProvider>
      </MetadataCtx.Provider>
      <Toaster />
    </I18nProvider>,
  );
}

const click = (el: Element) => act(async () => { fireEvent.click(el); });
// By its text: behind a drawer the button is hidden from the accessibility tree.
const press = (name: string) => click(screen.getByText(name));
const says = (sentence: string) => screen.findByText(sentence, undefined, WAIT);
const expectNothingWritten = () => {
  for (const name of WRITES) expect(adapter[name], name).not.toHaveBeenCalled();
};

const page = () => <RecordDetailView dataSource={adapter as never} objects={OBJECTS} onEdit={onEdit} />;
const surfaces = [
  ['the record\'s own page', 'crm_lead', 'L-1', async () => {
    inApp(page());
    await screen.findAllByText(PHONE.crm_lead, undefined, WAIT);
    return () => document.body;
  }],
  ['a drawer over it', 'crm_task', 'T-1', async () => {
    // As a page hands its open drawer back.
    inApp(page(), { recordDrawerRestore: [{ objectName: 'crm_task', recordId: 'T-1' }] });
    const drawer = () => screen.getAllByRole('dialog').find((el) => within(el).queryAllByText(PHONE.crm_task).length > 0)!;
    await waitFor(() => expect(drawer()).toBeTruthy(), WAIT);
    return drawer;
  }],
] as const;

describe.each(surfaces)('%s', (_name, object, id, open) => {
  /** Press the phone's value, as a person who edits it in place does. */
  const openPhone = async (root: HTMLElement) => {
    const field = root.querySelector<HTMLElement>('[data-detail-field="phone"]')!;
    expect(field).toBeTruthy();
    await click(within(field).getByText(PHONE[object]));
  };
  const input = () => Array.from(document.querySelectorAll('input')).find((i) => i.value === PHONE[object]);
  const savePhone = async (root: HTMLElement) => {
    await openPhone(root);
    await waitFor(() => expect(input()).toBeTruthy(), WAIT);
    fireEvent.change(input()!, { target: { value: '555-0111' } });
    await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Enter' }); });
    await waitFor(() => expect(adapter.update.mock.calls[0]?.slice(0, 3)).toEqual([object, id, expect.objectContaining({ phone: '555-0111' })]), WAIT);
  };

  it('opens no field in Design mode', async () => {
    const root = await open();
    await press('Enter the mode');
    await openPhone(root());
    expect(input()).toBeUndefined();
    expectNothingWritten();
  });

  it('saves a field outside it', async () => {
    await savePhone((await open())());
  });

  it('saves a field again once the mode is left', async () => {
    const root = await open();
    await press('Enter the mode');
    await press('Leave the mode');
    await savePhone(root());
  });
});

describe('the record header', () => {
  const edit = () => screen.findByRole('button', { name: 'Edit' }, WAIT);
  const entry = async (name: string) => {
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions' }), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    return screen.findByRole('menuitem', { name: new RegExp(`^${name}`) }, WAIT);
  };

  it('Edit and Delete are off in Design mode, with the reason', async () => {
    inApp(page());
    await edit();
    await press('Enter the mode');
    await click(await edit());
    expect(onEdit).not.toHaveBeenCalled();
    expect(await edit()).toHaveAccessibleDescription(RECORDS);
    expect(await entry('Delete')).toHaveAttribute('aria-disabled', 'true');
  });

  it('Edit opens the form outside it, and Delete is on', async () => {
    inApp(page());
    await click(await edit());
    expect(onEdit).toHaveBeenCalledWith({ id: 'L-1' }, 'crm_lead');
    expect(await entry('Delete')).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('the object\'s own action is not sent in Design mode, and says why', async () => {
    inApp(page());
    const qualify = () => screen.findByRole('button', { name: 'Qualify' }, WAIT);
    await qualify();
    await press('Enter the mode');
    await click(await qualify());
    expect(await says(ACTION)).toBeInTheDocument();
    expect(actionsSent()).toEqual([]);
    await press('Leave the mode');
    await click(await qualify());
    await waitFor(() => expect(actionsSent()).toHaveLength(1), WAIT);
  });
});

describe('a block of an authored record page', () => {
  it.each(['onRecord', 'inContext', 'fromShell'] as const)('finds a data source (%s) that refuses a write in Design mode, and the page\'s own outside it', async (door) => {
    inApp(page(), undefined, [PROBE_PAGE]);
    await screen.findByText('probe drawn', undefined, WAIT);
    expect(handed[door]).toBe(adapter);
    await press('Enter the mode');
    await expect(handed[door].update('crm_lead', 'L-1', {})).rejects.toMatchObject({ userMessage: RECORDS });
    expectNothingWritten();
  });

  // objectstack#46519 — an administrator's Revoke on a person's record page.
  it('reads who a person let in, and revokes none of it in Design mode; outside it the revoke is sent', async () => {
    const clients = {
      listForUser: vi.fn(async () => ({ clients: [{ id: 'g1', clientId: 'c1', name: 'Cursor', scopes: [], organizationId: null, lastUsedAt: null }], truncated: false })),
      withdrawForUser: vi.fn(async () => ({})),
    };
    adapter.getClient = vi.fn(() => ({ oauth: { authorizedClients: clients } }));
    const revoke = async () => {
      const row = () => screen.findByTestId('authorized-assistant', undefined, WAIT);
      await click(within(await row()).getByRole('button', { name: 'Revoke' }));
      await click(within(await row()).getByRole('button', { name: 'Revoke' }));
    };
    inApp(page(), undefined, [{ ...PROBE_PAGE, regions: [{ name: 'main', width: 'full', components: [{ type: 'assistants-probe', properties: {} }] }] }]);
    await screen.findByTestId('authorized-assistant', undefined, WAIT);

    await press('Enter the mode');
    await revoke();
    expect(await says(RECORDS)).toBeInTheDocument();
    expect(clients.withdrawForUser).not.toHaveBeenCalled();

    await press('Leave the mode');
    await revoke();
    await waitFor(() => expect(clients.withdrawForUser).toHaveBeenCalledWith('u2', 'g1'), WAIT);
  });
});

describe('a related list on the record', () => {
  const offered: { current: RelatedRecordHandlers } = { current: {} };
  function Probe() {
    const handlers = useRelatedRecordActions()?.resolve({ objectName: 'crm_task', relationshipField: 'lead', parentId: 'L-1' }) ?? {};
    React.useEffect(() => { offered.current = handlers; });
    return null;
  }
  const mount = () => inApp(
    <RelatedRecordActionsBridge
      appName="crm"
      objects={OBJECTS}
      dataSource={adapter}
      parentObjectName="crm_lead"
      parentRecordId="L-1"
      parentTitle="Harbor"
      parentRecord={{ id: 'L-1', name: 'Harbor' }}
      parentObjectFields={LEAD.fields}
    >
      <Probe />
    </RelatedRecordActionsBridge>,
  );
  const run = { New: () => offered.current.onCreate!(), Import: () => offered.current.onImport!(), Edit: () => offered.current.onEdit!('T-1') };

  it.each(['New', 'Import', 'Edit'] as const)('%s opens nothing in Design mode, and says why', async (name) => {
    mount();
    await press('Enter the mode');
    const before = window.location.href;
    await act(async () => { run[name](); });
    expect(await says(RECORDS)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.href).toBe(before);
  });

  it('Import opens its wizard outside it', async () => {
    mount();
    await act(async () => { run.Import(); });
    expect(await screen.findByRole('dialog', undefined, WAIT)).toBeInTheDocument();
  });
});

describe('the record\'s files', () => {
  const FILE = { id: 'a1', file_id: 'f1', file_name: 'contract.pdf', mime_type: 'application/pdf', size: 10, uploaded_by: 'u1' };
  const upload = () => document.querySelector('input[type="file"]');

  it('take no upload in Design mode, and do outside it', async () => {
    adapter.find.mockResolvedValue({ data: [FILE], total: 1 });
    inApp(<RecordAttachmentsPanel objectName="crm_lead" recordId="L-1" dataSource={adapter as never} currentUserId="u1" />);
    await screen.findByText('contract.pdf', undefined, WAIT);
    expect(upload()).not.toBeNull();
    await press('Enter the mode');
    expect(upload()).toBeNull();
    expect(screen.getByText('contract.pdf')).toBeInTheDocument();
  });
});

describe('the record\'s comments', () => {
  const offered: { current: string[] } = { current: [] };
  function Discussion() {
    const discussion = useRecordDiscussion({
      dataSource: adapter,
      objectName: 'crm_lead',
      recordId: 'L-1',
      verdictObjectName: undefined,
      currentUser: { id: 'u1', name: 'Ada' },
      feedsEnabled: true,
      objects: OBJECTS,
      t: (key: string) => key,
      confirmHandler: async () => true,
      authFetch: fetch,
      mentionRosterFor: async () => [],
      verdictsWanted: false,
    } as unknown as RecordDiscussionInput);
    // The panel draws a control for each handler it is given.
    const names = Object.entries(discussion).filter(([name, value]) => /^on[A-Z]/.test(name) && value !== undefined).map(([name]) => name);
    React.useEffect(() => { offered.current = names; });
    return null;
  }

  it('take no comment in Design mode, and do outside it', async () => {
    inApp(<Discussion />);
    await act(async () => {});
    expect(offered.current).toEqual(expect.arrayContaining(['onAddComment', 'onAddReply', 'onEditComment', 'onDeleteComment', 'onResolveComment']));
    await press('Enter the mode');
    expect(offered.current).toEqual([]);
  });
});

describe('the record\'s approval', () => {
  const PENDING = {
    id: 'req_1', process_name: 'flow:sign', process_label: 'Sign-off', object_name: 'crm_lead', record_id: 'L-1', status: 'pending',
    submitter_id: 'u1', submitter_name: 'Ada', submitted_at: '2026-11-02T07:00:00Z', pending_approvers: ['u2'],
    pending_approver_names: { u2: 'Grace' }, viewer: { can_act: false, is_submitter: true },
  } as const;
  const reminded = () => door.mock.calls.filter(([url]) => String(url).includes('/remind'));
  const remind = async () => click(await screen.findByRole('button', { name: /Send reminder/ }, WAIT));

  it('sends no reminder in Design mode, and says why; outside it, it does', async () => {
    inApp(<RecordApprovalsPanel approvals={{ available: true, requests: [PENDING], pendingRequest: PENDING } as never} currentUserId="u1" />);
    await press('Enter the mode');
    await remind();
    expect(await says(ACTION)).toBeInTheDocument();
    expect(reminded()).toEqual([]);
    await press('Leave the mode');
    await remind();
    await waitFor(() => expect(reminded()).toHaveLength(1), WAIT);
  });
});
