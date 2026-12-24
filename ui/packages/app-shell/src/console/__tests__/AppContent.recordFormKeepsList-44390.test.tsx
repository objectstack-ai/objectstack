// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44390 — opening a record form over a list keeps the list.
 *
 * The first New or Edit form of a session (`?form=`) made the route read the
 * whole object registry INSTEAD of its own scope, and the route slot waited for
 * it: the list was replaced by the route skeleton and mounted again, so its
 * scroll position and its selected rows were lost and its rows were read again.
 *
 * Pinned through the REAL `MetadataProvider` and the real `AppContent`, with
 * the harness of `AppContent.recordDrawerKeepsScope-27626` and a whole-registry
 * read the test holds open:
 *  - the same row element stays in the page from the press until after the form
 *    has closed, with its selection, and the list's object keeps ONE document
 *    (the list reads its rows again when that changes);
 *  - the form of the list's own object opens while the registry is still on the
 *    wire, and is the same element, with what was typed in it, once it landed;
 *  - a form of an object outside the list's scope (`formObject`) waits for the
 *    registry that brings it, and opens over the kept list too;
 *  - New pressed twice makes one history entry: one Back closes the form;
 *  - a page opened directly at a form's address draws the list and the form,
 *    and closing the form leaves the list alone.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest';
import React, { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, MemoryRouter, Routes, Route, useNavigate, type NavigateFunction } from 'react-router-dom';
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
const routeElement = vi.hoisted(() => ({ mounts: 0, docs: [] as unknown[], objectNames: [] as string[] }));
vi.mock('../../views/ObjectView', async () => {
  const { useEffect: useMountEffect, useState } = await import('react');
  return {
    ObjectView: ({ objects, onEdit }: { objects: Array<{ name: string }>; onEdit: (record: unknown) => void }) => {
      const [selected, setSelected] = useState(false);
      useMountEffect(() => {
        routeElement.mounts++;
      }, []);
      routeElement.objectNames = objects.map((o) => o.name);
      const doc = objects.find((o) => o.name === 'crm_account');
      if (doc && routeElement.docs[routeElement.docs.length - 1] !== doc) routeElement.docs.push(doc);
      return (
        <div data-testid="object-view">
          <button data-testid="new" onClick={() => onEdit(null)} />
          <button data-testid="edit" onClick={() => onEdit({ id: 'r1' })} />
          <div data-testid="row" aria-selected={selected} onClick={() => setSelected(true)} />
        </div>
      );
    },
  };
});
vi.mock('@object-ui/plugin-form', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ModalForm: ({ schema }: { schema: { open?: boolean; objectName?: string; mode?: string } }) =>
    schema.open ? (
      <div data-testid="record-form" data-form={`${schema.mode} ${schema.objectName}`}>
        <input data-testid="record-form-name" />
      </div>
    ) : null,
}));
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
  }),
  useObjectLabel: () => ({ objectLabel: ({ label }: { label?: string }) => label, objectPluralLabel: () => '' }),
}));

const dataSourceStub = {
  onConnectionStateChange: () => () => {},
  getConnectionState: () => 'connected',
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
// An edit dialog reads the approvals of the record it edits; none runs here.
vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [] }), {
  status: 200,
  headers: { 'Content-Type': 'application/json' },
})));
afterAll(() => vi.unstubAllGlobals());

import { AppContent } from '../AppContent';
import { MetadataProvider } from '../../providers/MetadataProvider';
import { useActionModal } from '../../hooks/useActionModal';

const CRM = 'app.crm';
const OBJECTS = [
  { name: 'crm_account', _packageId: CRM, fields: { owner: { type: 'lookup', reference: 'sys_user' }, parent: { type: 'lookup', reference: 'crm_account' } } },
  { name: 'crm_contact', _packageId: CRM, fields: { account: { type: 'lookup', reference: 'crm_account' } } },
  { name: 'crm_case', _packageId: 'app.service', fields: { account: { type: 'lookup', reference: 'crm_account' } } },
  { name: 'sys_user', _packageId: 'plugin.auth', fields: {} },
];
const NAVIGATION = [
  { id: 'n1', type: 'object', label: 'Accounts', objectName: 'crm_account' },
  { id: 'n2', type: 'object', label: 'Cases', objectName: 'crm_case' },
];

interface Server {
  calls: string[];
  apps: unknown[];
  /** Hold the whole-registry read (`meta/object` with no package) until `releaseRegistry`. */
  holdRegistry: boolean;
  releaseRegistry: () => void;
  /** A whole-registry read is held open. */
  registryHeld: () => boolean;
}
const server: Server = {
  calls: [], apps: [], holdRegistry: false, releaseRegistry: () => {}, registryHeld: () => false,
};

function makeAdapter() {
  const heldRegistry: Array<() => void> = [];
  server.releaseRegistry = () => heldRegistry.splice(0).forEach((go) => go());
  server.registryHeld = () => heldRegistry.length > 0;
  return {
    clearCache: vi.fn(),
    invalidateCache: vi.fn(),
    // objectui#13044 — the provider's by-name OBJECT read goes through the
    // adapter's `getObjectSchema`. This double answers it from the same
    // by-name door, unwrapped the way the adapter unwraps it.
    getObjectSchema(this: { getClient(): any }, name: string) {
      return this.getClient()
        .meta.getItem('object', name)
        .then((res: any) => (res && typeof res === 'object' && 'item' in res ? res.item : res));
    },
    getClient: () => ({
      meta: {
        getItems: (type: string, options?: { packageId?: string; names?: readonly string[] }) => {
          // objectstack#34244 — the `?names=` presence read answers the asked names it holds and leaves an absent one out, as the list door does.
          if (options?.names) {
            server.calls.push(`${type}?names=${options.names.join(',')}`);
            const named: any[] = type === 'object' ? (OBJECTS as any[]).filter((o: any) => options.names!.includes(o.name)) : [];
            return Promise.resolve({ type, items: structuredClone(named) });
          }
          server.calls.push(options?.packageId ? `${type}?package=${options.packageId}` : type);
          const all = type === 'object' ? OBJECTS : type === 'app' ? server.apps : [];
          const items = options?.packageId ? all.filter((o: any) => o._packageId === options.packageId) : all;
          const answer = { type, items: structuredClone(items) };
          if (type === 'object' && !options?.packageId && server.holdRegistry) {
            return new Promise((resolve) => heldRegistry.push(() => resolve(answer)));
          }
          return Promise.resolve(answer);
        },
        getItem: (type: string, name: string) => {
          server.calls.push(`${type}/${name}`);
          const item = (type === 'object' ? OBJECTS : []).find((o) => o.name === name);
          return item ? Promise.resolve({ type, name, item: structuredClone(item) }) : Promise.reject(Object.assign(new Error('not found'), { httpStatus: 404, code: 'RESOURCE_NOT_FOUND' }));
        },
      },
    }),
  } as unknown as Parameters<typeof MetadataProvider>[0]['adapter'];
}

const USER = 'u_44390';
const ORG: AuthOrganization = { id: 'org_a', name: 'Org A', slug: 'a' };

function authClient(): AuthClient {
  return {
    getSession: vi.fn(async () => ({
      // An admin by position: the workspace-admin verdict needs no member row.
      user: { id: USER, name: 'Ada', email: 'ada@test.com', role: 'admin', positions: ['admin'] },
      session: { token: 'tok-44390', activeOrganizationId: ORG.id },
    })),
    signOut: vi.fn(async () => undefined),
    getConfig: vi.fn(async () => ({ features: {} })),
    listOrganizations: vi.fn(async () => [ORG]),
    getActiveOrganization: vi.fn(async () => ORG),
    setActiveOrganization: vi.fn(async () => ORG),
    getActiveMember: vi.fn(async () => ({ id: 'm1', organizationId: ORG.id, userId: USER, role: 'owner' })),
  } as unknown as AuthClient;
}

/** `ConsoleShell` mounts `useActionModal` at the console root. */
function ActionModalHost() {
  const { modalElement } = useActionModal(dataSourceStub);
  return <>{modalElement}</>;
}

const nav: { current: NavigateFunction | null } = { current: null };
function NavProbe() {
  const navigate = useNavigate();
  useEffect(() => { nav.current = navigate; });
  return null;
}

function boot(url: string, browserHistory = false) {
  if (browserHistory) window.history.replaceState(null, '', url);
  const Router = browserHistory ? BrowserRouter : MemoryRouter;
  render(
    <AuthProvider authUrl="/api/auth" client={authClient()}>
      <MetadataProvider adapter={makeAdapter()}>
        <Router {...(browserHistory ? {} : { initialEntries: [url] })}>
          <NavProbe />
          <ActionModalHost />
          <Routes>
            <Route path="/apps/:appName/*" element={<AppContent />} />
          </Routes>
        </Router>
      </MetadataProvider>
    </AuthProvider>,
  );
}

beforeEach(() => {
  server.calls = [];
  server.holdRegistry = false;
  routeElement.mounts = 0;
  routeElement.docs = [];
  server.apps = [{ name: 'crm', label: 'CRM', _packageId: CRM, navigation: NAVIGATION }];
  localStorage.clear();
  sessionStorage.clear();
  ActiveOrganizationStorage.clear();
});

afterEach(() => {
  cleanup();
  ActiveOrganizationStorage.clear();
  window.history.replaceState(null, '', '/');
});

const skeletonUp = () => screen.queryByTestId('route-metadata-skeleton') !== null;
const registryReads = () => server.calls.filter((c) => c === 'object').length;
const formShown = () => screen.queryByTestId('record-form')?.getAttribute('data-form') ?? null;
const press = (testId: string) => act(async () => { fireEvent.click(screen.getByTestId(testId)); });
/** Without `?form=`, the address Back and Cancel return to. */
const closeForm = () => act(async () => { nav.current!('/apps/crm/crm_account'); });
const releaseRegistry = () => act(async () => server.releaseRegistry());

/** The list on screen with one row selected, and the next whole-registry read held open. */
async function listWithSelection(browserHistory = false): Promise<HTMLElement> {
  boot('/apps/crm/crm_account', browserHistory);
  const row = await screen.findByTestId('row');
  await press('row');
  expect(row).toHaveAttribute('aria-selected', 'true');
  expect(registryReads()).toBe(0);
  server.holdRegistry = true;
  return row;
}

/** The list was never drawn again: the same row, its selection, one object document. */
function expectListKept(row: HTMLElement) {
  expect(skeletonUp()).toBe(false);
  expect(row.isConnected).toBe(true);
  expect(screen.getByTestId('row')).toBe(row);
  expect(row).toHaveAttribute('aria-selected', 'true');
  expect(routeElement.mounts).toBe(1);
  expect(routeElement.docs).toHaveLength(1);
}

describe('objectstack#44390 — the first record form of a session keeps the list behind it', () => {
  it.each([
    ['new', 'create crm_account'],
    ['edit', 'edit crm_account'],
  ])('%s: the form opens before the registry lands and keeps what was typed; the list stays throughout', async (button, form) => {
    const row = await listWithSelection();

    await press(button);
    await waitFor(() => expect(formShown()).toBe(form));
    expect(registryReads()).toBe(1);
    expect(server.registryHeld()).toBe(true);
    expectListKept(row);
    const formElement = screen.getByTestId('record-form');
    const input = screen.getByTestId<HTMLInputElement>('record-form-name');
    fireEvent.change(input, { target: { value: 'typed early' } });

    await releaseRegistry();
    // The registry has landed: the list's object scope is joined by its objects.
    await waitFor(() => expect(routeElement.objectNames).toContain('crm_case'));
    expect(screen.getByTestId('record-form')).toBe(formElement);
    expect(screen.getByTestId('record-form-name')).toBe(input);
    expect(input).toHaveValue('typed early');
    expectListKept(row);

    await closeForm();
    await waitFor(() => expect(formShown()).toBeNull());
    expectListKept(row);

    // A later form asks the registry no more.
    await press(button);
    await waitFor(() => expect(formShown()).toBe(form));
    expect(registryReads()).toBe(1);
    expectListKept(row);
  });

  it('a form of an object outside the list\'s scope opens once the registry has brought it', async () => {
    const row = await listWithSelection();

    await act(async () => { nav.current!('/apps/crm/crm_account?form=new&formObject=crm_case'); });
    await waitFor(() => expect(registryReads()).toBe(1));
    expectListKept(row);
    expect(formShown()).toBeNull();

    await releaseRegistry();
    await waitFor(() => expect(formShown()).toBe('create crm_case'));
    expectListKept(row);
  });

  it('New pressed twice before the form covers it: one Back closes the form', async () => {
    const row = await listWithSelection(true);

    await press('new');
    await press('new');
    await waitFor(() => expect(formShown()).toBe('create crm_account'));

    act(() => window.history.back());
    await waitFor(() => expect(window.location.search).toBe(''));
    await waitFor(() => expect(formShown()).toBeNull());
    expectListKept(row);
  });

  it('a page opened at a form\'s address draws both, and closing the form leaves the list alone', async () => {
    boot('/apps/crm/crm_account?form=new');
    const row = await screen.findByTestId('row');
    await press('row');
    await waitFor(() => expect(formShown()).toBe('create crm_account'));
    await closeForm();
    await waitFor(() => expect(formShown()).toBeNull());
    expectListKept(row);
  });
});
