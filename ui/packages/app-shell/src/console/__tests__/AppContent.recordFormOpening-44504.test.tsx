// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44504 — a record form that is slow to open says that it is coming.
 *
 * Two waits stand between a press on New or Edit and the form: the registry,
 * for an object the page does not hold, and the form's own code, the first time
 * in a session. Both draw one sign (`RecordFormOpening`), and only past 300 ms.
 *
 * The harness of `AppContent.recordFormKeepsList-44390`: the REAL
 * `MetadataProvider` and `AppContent`, and a whole-registry read the test holds
 * open. The form module's own import is held by its mock factory, which runs
 * once per file, so the case that needs it unloaded runs first; every later one
 * finds it loaded.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest';
import React, { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
const formCode = vi.hoisted(() => {
  let release = () => {};
  return { arrived: new Promise<void>((resolve) => { release = resolve; }), release: () => release() };
});
vi.mock('@object-ui/plugin-form', async (importOriginal) => (await formCode.arrived, {
  ...(await importOriginal<Record<string, unknown>>()),
  ModalForm: ({ schema }: { schema: { open?: boolean; objectName?: string; mode?: string } }) =>
    schema.open ? (
      <div data-testid="record-form" data-form={`${schema.mode} ${schema.objectName}`} />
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
// The real form module too: only `formCode` may decide when the form's code arrives.
await vi.importActual('@object-ui/plugin-form');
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
  /** The held read is refused instead of answered. */
  failRegistry: boolean;
  releaseRegistry: () => void;
}
const server: Server = {
  calls: [], apps: [], holdRegistry: false, failRegistry: false, releaseRegistry: () => {},
};

function makeAdapter() {
  const heldRegistry: Array<() => void> = [];
  server.releaseRegistry = () => heldRegistry.splice(0).forEach((go) => go());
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
            return new Promise((resolve, reject) => heldRegistry.push(() => (server.failRegistry ? reject(new Error('down')) : resolve(answer))));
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

const list = '/apps/crm/crm_account';
const releaseRegistry = () => act(async () => server.releaseRegistry());
/** Lets `ms` pass on the page's clock, which the test holds from the first list on. */
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const formShown = () => screen.queryByTestId('record-form')?.getAttribute('data-form') ?? null;
const sign = () => screen.queryByRole('dialog', { name: 'Loading…' });

/** The list on screen, focus on New, and the next whole-registry read held open. */
async function openList(): Promise<HTMLElement> {
  window.history.replaceState(null, '', list);
  render(
    <AuthProvider authUrl="/api/auth" client={authClient()}>
      <MetadataProvider adapter={makeAdapter()}>
        <BrowserRouter>
          <NavProbe />
          <ActionModalHost />
          <Routes>
            <Route path="/apps/:appName/*" element={<AppContent />} />
          </Routes>
        </BrowserRouter>
      </MetadataProvider>
    </AuthProvider>,
  );
  const button = await screen.findByTestId('new');
  button.focus();
  server.holdRegistry = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  return button;
}

/** Asks for the form of an object the list's scope does not hold. */
const askForm = (object: string) => act(async () => { nav.current!(`${list}?form=new&formObject=${object}`); });

beforeEach(() => {
  server.calls = [];
  server.holdRegistry = false;
  server.failRegistry = false;
  server.apps = [{ name: 'crm', label: 'CRM', _packageId: CRM, navigation: NAVIGATION }];
  localStorage.clear();
  sessionStorage.clear();
  ActiveOrganizationStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  formCode.release();
  cleanup();
  ActiveOrganizationStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('objectstack#44504 — a record form that is slow to open says that it is coming', () => {
  it('the form\'s code is slow: the sign, Escape closes it and gives focus back, and the form takes its place', async () => {
    const button = await openList();
    const press = () => act(async () => { fireEvent.click(button); });

    await press();
    await pass(250);
    expect(sign()).toBeNull();
    await pass(100);
    expect(sign()).toBeInTheDocument();
    expect(sign()).toHaveFocus();
    expect(sign()).toHaveAttribute('aria-busy', 'true');

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await pass(10);
    expect(sign()).toBeNull();
    expect(window.location.search).toBe('');
    expect(button).toHaveFocus();

    await press();
    await pass(350);
    expect(sign()).toBeInTheDocument();
    vi.useRealTimers();
    await act(async () => formCode.release());
    await waitFor(() => expect(formShown()).toBe('create crm_account'));
    expect(sign()).toBeNull();
  });

  it('the registry is slow: the sign until the form of its object opens', async () => {
    await openList();
    await askForm('crm_case');
    await pass(350);
    expect(sign()).toBeInTheDocument();
    await releaseRegistry();
    expect(formShown()).toBe('create crm_case');
    expect(sign()).toBeNull();
  });

  it.each([
    ['Escape', () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' })],
    ['the cross', () => fireEvent.click(screen.getByRole('button', { name: 'Close' }))],
    ['Back', () => window.history.back()],
  ])('%s closes the form for good while its object is awaited', async (_name, close) => {
    const button = await openList();
    await askForm('crm_case');
    await pass(350);
    expect(sign()).toBeInTheDocument();

    act(() => { close(); });
    await act(() => vi.waitFor(() => expect(window.location.search).toBe('')));
    await pass(10);
    expect(sign()).toBeNull();
    expect(button).toHaveFocus();
    await releaseRegistry();
    await pass(1000);
    expect(formShown()).toBeNull();
    expect(sign()).toBeNull();
  });

  it.each([
    ['the landed registry does not hold the object', false],
    ['the registry read fails', true],
  ])('the sign goes away when %s', async (_name, fails) => {
    await openList();
    server.failRegistry = fails;
    await askForm('crm_gone');
    await pass(350);
    expect(sign()).toBeInTheDocument();
    await releaseRegistry();
    await pass(1000);
    expect(sign()).toBeNull();
    expect(formShown()).toBeNull();
    expect(screen.getByTestId('new')).toBeInTheDocument();
  });

  it('a form that opens at once shows no sign', async () => {
    const button = await openList();
    await act(async () => { fireEvent.click(button); });
    expect(formShown()).toBe('create crm_account');
    await pass(1000);
    expect(sign()).toBeNull();
  });
});
