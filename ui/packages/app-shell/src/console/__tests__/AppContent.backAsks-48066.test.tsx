// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48066 — Back on a record form that holds typed input. It closed
 * the form and dropped the input without a word, while the cross and Escape
 * ask. It asks the same question now, and staying changes nothing: not the
 * form, not its input, not the address.
 *
 * Real: `AppContent`, the record form, and `BrowserRouter` on the document's own
 * history, which is where the order of the two `popstate` listeners counts.
 * The harness is that of `AppContent.recordFormOpening-44504`.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest';
import React, { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BrowserRouter, Routes, Route, useNavigate, type NavigateFunction } from 'react-router-dom';
import { AuthProvider, ActiveOrganizationStorage } from '@object-ui/auth';
import type { AuthClient, AuthOrganization } from '@object-ui/auth';

vi.mock('@object-ui/plugin-designer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-designer')>()),
  CreateAppPage: () => null,
  EditAppPage: () => null,
  DashboardDesignPage: () => null,
}));
vi.mock('../../layout/ConsoleLayout', () => ({
  ConsoleLayout: ({ children }: { children?: React.ReactNode }) => <div data-testid="console-layout">{children}</div>,
}));
vi.mock('../../chrome/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('../../chrome/KeyboardShortcutsDialog', () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock('../../chrome/OnboardingWalkthrough', () => ({ OnboardingWalkthrough: () => null }));
vi.mock('../../views/ObjectView', () => ({
  ObjectView: ({ onEdit }: { onEdit: (record: unknown) => void }) => <button data-testid="new" onClick={() => onEdit(null)} />,
}));

const stored = { id: 'c_1', name: 'Ada', phone: '555 01' };
const dataSourceStub = {
  onConnectionStateChange: () => () => {},
  getConnectionState: () => 'connected',
  getObjectSchema: async (name: string) => OBJECTS.find((o) => o.name === name),
  find: async () => ({ data: [], total: 0 }),
  findOne: async () => ({ ...stored }),
  update: vi.fn(async (_object: string, id: string, values: object) => ({ ...stored, id, ...values })),
};
vi.mock('../../providers/AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => dataSourceStub,
}));

const actionRunnerStub = { registerHandler: vi.fn(), getContext: () => ({}) };
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useActionRunner: () => ({ execute: vi.fn(), runner: actionRunnerStub }),
  useGlobalUndo: () => {},
  useMutationInvalidationBridge: () => {},
}));

// `AppContent` reaches a dynamic `import('@objectstack/lint')` (through
// `ConsoleLayout` → `DraftPreviewBar`, statically): pay its load at collection,
// never inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';
// Pay the source's dynamic imports at collection, never inside a case's
// clocked window (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@object-ui/plugin-form';
import { registerAllFields } from '@object-ui/fields';
// An edit dialog reads the approvals of the record it edits; none runs here.
vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [] }), {
  status: 200,
  headers: { 'Content-Type': 'application/json' },
})));
afterAll(() => vi.unstubAllGlobals());

import { AppContent } from '../AppContent';
import { MetadataProvider } from '../../providers/MetadataProvider';
import { RECORD_FORM_CREATE_VALUES_STATE } from '../../utils/recordFormNavigation';

const CRM = 'app.crm';
const text = (label: string) => ({ type: 'text', label });
const OBJECTS = [
  { name: 'crm_contact', label: 'Contact', nameField: 'name', _packageId: CRM, fields: { name: text('Name'), phone: text('Phone') } },
];
const NAVIGATION = [{ id: 'n1', type: 'object', label: 'Contacts', objectName: 'crm_contact' }];

registerAllFields();

const APPS = [{ name: 'crm', label: 'CRM', _packageId: CRM, navigation: NAVIGATION }];

function makeAdapter() {
  return {
    clearCache: vi.fn(),
    invalidateCache: vi.fn(),
    getObjectSchema: async (name: string) => OBJECTS.find((o) => o.name === name),
    getClient: () => ({
      meta: {
        getItems: async (type: string, options?: { names?: readonly string[] }) => {
          const all: { name: string }[] = type === 'object' ? OBJECTS : type === 'app' ? APPS : [];
          return { type, items: structuredClone(options?.names ? all.filter((o) => options.names!.includes(o.name)) : all) };
        },
        getItem: async (type: string, name: string) => {
          const item = (type === 'object' ? OBJECTS : []).find((o) => o.name === name);
          if (!item) throw Object.assign(new Error('not found'), { httpStatus: 404, code: 'RESOURCE_NOT_FOUND' });
          return { type, name, item: structuredClone(item) };
        },
      },
    }),
  } as unknown as Parameters<typeof MetadataProvider>[0]['adapter'];
}

const USER = 'u_48066';
const ORG: AuthOrganization = { id: 'org_a', name: 'Org A', slug: 'a' };

function authClient(): AuthClient {
  return {
    getSession: vi.fn(async () => ({
      // An admin by position: the workspace-admin verdict needs no member row.
      user: { id: USER, name: 'Ada', email: 'ada@test.com', role: 'admin', positions: ['admin'] },
      session: { token: 'tok-48066', activeOrganizationId: ORG.id },
    })),
    signOut: vi.fn(async () => undefined),
    getConfig: vi.fn(async () => ({ features: {} })),
    listOrganizations: vi.fn(async () => [ORG]),
    getActiveOrganization: vi.fn(async () => ORG),
    setActiveOrganization: vi.fn(async () => ORG),
    getActiveMember: vi.fn(async () => ({ id: 'm1', organizationId: ORG.id, userId: USER, role: 'owner' })),
  } as unknown as AuthClient;
}

const nav: { current: NavigateFunction | null } = { current: null };
function NavProbe() {
  const navigate = useNavigate();
  useEffect(() => { nav.current = navigate; });
  return null;
}

// The package's own address, which the Console turns the app's name into.
const list = '/apps/app.crm/crm_contact';
const dialog = () => screen.queryByRole('dialog');
const question = () => screen.queryByRole('alertdialog');
const nameBox = async () => within(await screen.findByRole('dialog')).findByRole('textbox', { name: 'Name' });

/** One press of Back, until the document has moved. */
const back = () => act(async () => {
  const moved = new Promise((resolve) => { window.addEventListener('popstate', resolve, { once: true, capture: true }); });
  window.history.back();
  await moved;
});

/** The list, and over it the form that `search` names, opened as the Console opens it. */
async function openForm(search: string, state?: unknown) {
  window.history.pushState(null, '', '/before');
  window.history.pushState(null, '', list);
  render(
    <AuthProvider authUrl="/api/auth" client={authClient()}>
      <MetadataProvider adapter={makeAdapter()}>
        <BrowserRouter>
          <NavProbe />
          <Routes>
            <Route path="/apps/:appName/*" element={<AppContent />} />
          </Routes>
        </BrowserRouter>
      </MetadataProvider>
    </AuthProvider>,
  );
  await screen.findByTestId('new');
  await act(async () => { nav.current!(`${list}${search}`, { state }); });
  return nameBox();
}
async function answer(button: 'Keep editing' | 'Discard') {
  await act(async () => { fireEvent.click(within(question()!).getByRole('button', { name: button })); });
  await waitFor(() => expect(question()).toBeNull());
}
const address = () => window.location.pathname + window.location.search;
const type = (box: HTMLElement, value: string) => act(async () => { fireEvent.change(box, { target: { value } }); });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  ActiveOrganizationStorage.clear();
});
afterEach(() => {
  cleanup();
  ActiveOrganizationStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('objectstack#48066 — Back asks before a record form drops typed input', () => {
  it.each([
    ['a new record', '?form=new', ''],
    ['an edit', '?form=c_1', 'Ada'],
  ])('%s: Back asks, staying keeps everything, and a second Back asks again', async (_name, search, opening) => {
    const box = await openForm(search);
    await waitFor(() => expect(box).toHaveValue(opening));
    await type(box, 'Ana');

    for (let press = 0; press < 2; press += 1) {
      await back();
      await waitFor(() => expect(address()).toBe(list + search));
      expect(question()).toHaveTextContent('Discard changes?');
      await answer('Keep editing');
      expect(box).toBeInTheDocument();
      expect(box).toHaveValue('Ana');
    }

    await back();
    await waitFor(() => expect(address()).toBe(list + search));
    await answer('Discard');
    await waitFor(() => expect(dialog()).toBeNull());
    expect(address()).toBe(list);
    expect(screen.getByTestId('new')).toBeInTheDocument();
  });

  it('a create that opened with values keeps what was typed over them', async () => {
    const box = await openForm('?form=new', { [RECORD_FORM_CREATE_VALUES_STATE]: { name: 'Seeded' } });
    await waitFor(() => expect(box).toHaveValue('Seeded'));
    await type(box, 'Ana');
    await back();
    await waitFor(() => expect(address()).toBe(`${list}?form=new`));
    await answer('Keep editing');
    expect(box).toHaveValue('Ana');
  });

  it.each(['?form=new', '?form=c_1'])('an untouched form (%s) closes at once', async (search) => {
    await openForm(search);
    await back();
    expect(question()).toBeNull();
    await waitFor(() => expect(dialog()).toBeNull());
    expect(address()).toBe(list);
  });

  it('input that was taken back is nothing to ask about', async () => {
    const box = await openForm('?form=c_1');
    await waitFor(() => expect(box).toHaveValue('Ada'));
    await type(box, 'Ana');
    await type(box, 'Ada');
    await back();
    expect(question()).toBeNull();
    await waitFor(() => expect(dialog()).toBeNull());
  });

  it('a saved form has nothing left to ask about', async () => {
    const box = await openForm('?form=c_1');
    await waitFor(() => expect(box).toHaveValue('Ada'));
    await type(box, 'Ana');
    await act(async () => { fireEvent.click(within(dialog()!).getByRole('button', { name: /^Update/ })); });
    await waitFor(() => expect(dialog()).toBeNull());
    expect(dataSourceStub.update).toHaveBeenCalledWith('crm_contact', 'c_1', expect.objectContaining({ name: 'Ana' }), undefined);
    await back();
    expect(question()).toBeNull();
    expect(address()).toBe(list);
  });

  it('once the form is closed, Back is the page\'s again', async () => {
    const box = await openForm('?form=new');
    await type(box, 'Ana');
    await act(async () => { fireEvent.click(within(dialog()!).getByRole('button', { name: 'common.cancel' })); });
    await waitFor(() => expect(dialog()).toBeNull());
    await back();
    expect(question()).toBeNull();
    await back();
    expect(address()).toBe('/before');
  });
});
