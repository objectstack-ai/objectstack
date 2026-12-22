// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#12811 — the object requests one console open issues.
 *
 * Measured before this card: opening `/apps/crm_enterprise/crm_account` asked
 * `GET /api/v1/meta/object` for the whole registry (97 objects, 745 KB),
 * because three readers on the open path read `useMetadata().objects`:
 * `AppContent` (for the route, the chrome and the recent-items tracker),
 * `useActionModal` (mounted at the console root) and `useNavMemberGates` (the
 * sidebar's capability prune). The open path now reads the app's object scope:
 * the route's object by name, and its lookup targets and the chrome's named
 * objects in `?names=` presence reads; since objectstack#41809 it asks no
 * `?package=` list (that stays with page and dashboard routes).
 *
 * The harness is the REAL `MetadataProvider`, with a client double that records
 * each call as its URL would read, under the real `AppContent`. The chrome is a
 * stand-in that does what the sidebar's capability gate does for the app's
 * one `requiresObject` entry, and `useActionModal` is mounted beside it, as
 * `ConsoleShell` mounts it.
 *
 * An app item with no package id asks its route's names by name instead
 * (objectstack#29416; it read the whole registry).
 *
 * The root of an app whose package holds no objects of its own (a platform app
 * such as Setup) asks its entries' required objects, as its object routes do
 * (objectui#13046, objectstack#34211). CONTROL: a record overlay (`?recordId=`) reads the whole registry, because a record's
 * related lists come from every object that points at it (since
 * objectstack#27626 the drawer reads it beside the list's scope, and the list
 * does not wait for it: `AppContent.recordDrawerKeepsScope-27626.test.tsx`).
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { useEffect } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useNavigate, type NavigateFunction } from 'react-router-dom';
import { AuthProvider, ActiveOrganizationStorage } from '@object-ui/auth';
import type { AuthClient, AuthOrganization } from '@object-ui/auth';

vi.mock('@object-ui/plugin-designer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-designer')>()),
  CreateAppPage: () => null,
  EditAppPage: () => null,
  DashboardDesignPage: () => null,
}));
// The chrome: what the sidebar's capability gate asks, and the list it is handed.
vi.mock('../../layout/ConsoleLayout', async () => {
  const { useNavMemberGates } = await import('../../hooks/useNavMemberGates');
  return {
    ConsoleLayout: ({ children, objects }: { children?: React.ReactNode; objects: Array<{ name: string }> }) => {
      const gates = useNavMemberGates();
      return (
        <div data-testid="console-layout" data-chrome-objects={objects.map((o) => o.name).join(',')}>
          <span data-testid="cloud-only-entry">{String(gates.checkCapability('object', 'cloud_only'))}</span>
          {children}
        </div>
      );
    },
  };
});
vi.mock('../../chrome/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('../../chrome/KeyboardShortcutsDialog', () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock('../../chrome/OnboardingWalkthrough', () => ({ OnboardingWalkthrough: () => null }));
vi.mock('../../views/ObjectView', () => ({
  ObjectView: ({ objects }: { objects: Array<{ name: string }> }) => (
    <div data-testid="object-view">{objects.map((o) => o.name).join(',')}</div>
  ),
}));
// objectstack#41809 — the form and data-list routes' elements, showing the objects they are handed.
vi.mock('../../views/RecordFormPage', () => ({
  RecordFormPage: ({ objects }: { objects?: Array<{ name: string }> }) => (
    <div data-testid="record-form-page">{objects ? objects.map((o) => o.name).join(',') : 'no objects handed'}</div>
  ),
}));
vi.mock('../../views/ObjectDataPage', () => ({
  ObjectDataPage: ({ objects }: { objects: Array<{ name: string }> }) => (
    <div data-testid="object-data-page">{objects.map((o) => o.name).join(',')}</div>
  ),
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
// objectstack#41809 — the form and data-list routes reach these dynamic imports
// too: pay their loads at collection as well.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import { AppContent } from '../AppContent';
import type { AppRouteHandle } from '../appRouteMetadataReads';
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
  // An entry for an object this runtime may not register (a cloud-only one).
  { id: 'n3', type: 'object', label: 'Cloud', objectName: 'cloud_only', requiresObject: 'cloud_only' },
];

interface Server {
  calls: string[];
  apps: unknown[];
  holdByName: boolean;
  /** objectstack#35306 — hold the `?names=` presence reads too. */
  holdNames: boolean;
  release: () => void;
}
const server: Server = { calls: [], apps: [], holdByName: false, holdNames: false, release: () => {} };

function makeAdapter() {
  const held: Array<() => void> = [];
  server.release = () => held.splice(0).forEach((go) => go());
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
          // objectstack#34188 — the `?names=` read answers the asked names it
          // holds and leaves an absent one out, as the list door does.
          if (options?.names) {
            server.calls.push(`${type}?names=${options.names.join(',')}`);
            const named: any[] = type === 'object' ? OBJECTS.filter((o: any) => options.names!.includes(o.name)) : [];
            const answer = { type, items: structuredClone(named) };
            if (!server.holdNames) return Promise.resolve(answer);
            return new Promise((resolve) => held.push(() => resolve(answer)));
          }
          server.calls.push(options?.packageId ? `${type}?package=${options.packageId}` : type);
          const all = type === 'object' ? OBJECTS : type === 'app' ? server.apps : [];
          const items = options?.packageId ? all.filter((o: any) => o._packageId === options.packageId) : all;
          return Promise.resolve({ type, items: structuredClone(items) });
        },
        getItem: (type: string, name: string) => {
          server.calls.push(`${type}/${name}`);
          const item = (type === 'object' ? OBJECTS : []).find((o) => o.name === name);
          const answer = () =>
            item ? Promise.resolve({ type, name, item: structuredClone(item) }) : Promise.reject(Object.assign(new Error('not found'), { httpStatus: 404, code: 'RESOURCE_NOT_FOUND' }));
          if (!server.holdByName) return answer();
          return new Promise((resolve, reject) => held.push(() => answer().then(resolve, reject)));
        },
      },
    }),
  } as unknown as Parameters<typeof MetadataProvider>[0]['adapter'];
}

const USER = 'u_12811';
const ORG: AuthOrganization = { id: 'org_a', name: 'Org A', slug: 'a' };

function authClient(): AuthClient {
  return {
    getSession: vi.fn(async () => ({
      // An admin by position: the workspace-admin verdict needs no member row.
      user: { id: USER, name: 'Ada', email: 'ada@test.com', role: 'admin', positions: ['admin'] },
      session: { token: 'tok-12811', activeOrganizationId: ORG.id },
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

function boot(url: string, hostRoutes?: React.ReactNode) {
  render(
    <AuthProvider authUrl="/api/auth" client={authClient()}>
      <MetadataProvider adapter={makeAdapter()}>
        <MemoryRouter initialEntries={[url]}>
          <NavProbe />
          <ActionModalHost />
          <Routes>
            <Route path="/apps/:appName/*" element={<AppContent extraRoutes={hostRoutes} extraRoutesNoApp={hostRoutes} />} />
          </Routes>
        </MemoryRouter>
      </MetadataProvider>
    </AuthProvider>,
  );
}

/** The whole-list reads of the four lazy types, the ones a route may wait for. */
const wholeListCalls = () => server.calls.filter((c) => ['object', 'dashboard', 'report', 'page'].includes(c)).sort();
const objectCalls = () => server.calls.filter((c) => c === 'object' || c.startsWith('object?') || c.startsWith('object/'));
const splashUp = () => document.querySelector('[data-boot-splash]') !== null;

beforeEach(() => {
  server.calls = [];
  server.holdByName = false;
  server.holdNames = false;
  server.apps = [{ name: 'crm', label: 'CRM', _packageId: CRM, navigation: NAVIGATION }];
  localStorage.clear();
  sessionStorage.clear();
  ActiveOrganizationStorage.clear();
});

afterEach(() => {
  cleanup();
  ActiveOrganizationStorage.clear();
});

describe('one console open asks for the app\'s objects, not the whole registry (objectui#12811)', () => {
  // objectstack#41809 — a list route asks no package list: its object by name,
  // and in `?names=` presence reads the objects it and the chrome name.
  it('asks no package list: its object by name, and in presence reads only the objects the open names', async () => {
    boot('/apps/crm/crm_account');
    await waitFor(() => expect(screen.getByTestId('object-view')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('cloud-only-entry')).toHaveTextContent('false'));
    await waitFor(() => expect(screen.getByTestId('object-view')).toHaveTextContent('sys_user'));

    expect(objectCalls()).not.toContain('object');
    expect(objectCalls().some((c) => c.startsWith('object?package='))).toBe(false);
    // The route's lookup target, and the object the app's
    // `requiresObject` entry names, each in a `?names=` presence read
    // (objectstack#34244): the unregistered `cloud_only` is never asked by
    // name, and the gate still hides its entry; the served `sys_user` is
    // answered by its presence read and not asked again (objectstack#35306).
    expect([...objectCalls()].sort()).toEqual(
      ['object/crm_account', 'object?names=cloud_only', 'object?names=sys_user'].sort(),
    );
    // The route element and the chrome are handed the scope: the objects the
    // route names, not the rest of its package (`crm_contact`).
    expect(screen.getByTestId('object-view')).toHaveTextContent('crm_account,sys_user');
    expect(screen.getByTestId('console-layout').getAttribute('data-chrome-objects')).toBe('crm_account,sys_user');
  });

  it('an app item with no package id asks the route object and its lookup target by name, never the whole registry (objectstack#29416)', async () => {
    server.apps = [{ name: 'crm', label: 'CRM', navigation: NAVIGATION }];
    boot('/apps/crm/crm_account');
    await waitFor(() => expect(screen.getByTestId('object-view')).toHaveTextContent('sys_user'));

    expect(objectCalls()).not.toContain('object');
    // objectstack#34188 — the list-shaped reads are presence reads: the lookup
    // target's, and (objectstack#34244) the `requiresObject` entry's.
    expect([...objectCalls().filter((c) => c.startsWith('object?'))].sort()).toEqual(['object?names=cloud_only', 'object?names=sys_user']);
    expect(objectCalls()).not.toContain('object/cloud_only');
    // objectstack#35306 — the lookup target's presence read served it: no by-name read of it.
    expect(objectCalls()).toContain('object/crm_account');
    expect(objectCalls()).not.toContain('object/sys_user');
    expect(screen.getByTestId('object-view')).toHaveTextContent('crm_account');
  });

  it("the root of an app whose package holds no objects of its own asks its entries' required objects, never the whole registry (objectstack#34211)", async () => {
    // objectui#13046 read the whole registry here; the root now reads as the
    // app's object routes do (`AppContent.emptyPackageScope-13046.test.tsx`).
    server.apps = [{ name: 'crm', label: 'Setup-like', _packageId: 'app.platform', navigation: NAVIGATION }];
    boot('/apps/crm');
    await waitFor(() => expect(objectCalls()).toContain('object?names=cloud_only'));
    // Then it lands on its first entry. Its by-name read goes out only after
    // the redirect's renders and effects, a span no fixed sleep bounds on a
    // loaded runner: wait for the landed route's settled state (its list drawn
    // with its lookup target), never for a clock.
    await waitFor(() => expect(screen.getByTestId('object-view')).toHaveTextContent('crm_account,sys_user'));

    // The first entry reads its own names by name; the whole registry is read
    // at no point.
    // objectstack#41809 — and asks no package list on the way.
    expect(objectCalls().slice(0, 2)).toEqual(['object?names=cloud_only', 'object/crm_account']);
    expect(objectCalls().some((c) => c.startsWith('object?package='))).toBe(false);
    expect(objectCalls()).not.toContain('object');
  });

  it('CONTROL: a record overlay reads the whole registry (a record\'s related lists come from every object)', async () => {
    boot('/apps/crm/crm_account?recordId=r1');
    await waitFor(() => expect(screen.getByTestId('object-view')).toHaveTextContent('crm_case'));

    expect(objectCalls()).toContain('object');
  });
});

describe('an object outside the package is read by name, behind the skeleton (objectui#12811)', () => {
  it('holds the splash for a route object outside the package until its by-name answer lands', async () => {
    server.holdByName = true;
    boot('/apps/crm/crm_case');
    await waitFor(() => expect(server.calls).toContain('object/crm_case'));
    expect(splashUp()).toBe(true);
    expect(screen.queryByTestId('object-view')).not.toBeInTheDocument();

    act(() => server.release());
    await waitFor(() => expect(screen.getByTestId('object-view')).toHaveTextContent('crm_case'));
    expect(objectCalls()).not.toContain('object');
  });

  it('does not hold the route for its lookup targets: they are asked beside it, and the list renders meanwhile', async () => {
    server.holdNames = true;
    boot('/apps/crm/crm_account');
    await waitFor(() => expect(screen.getByTestId('object-view')).toHaveTextContent('crm_account'));
    // The lookup target is asked in a `?names=` presence read (objectstack#34188),
    // whose served answer is its definition (objectstack#35306): wait for that
    // read, never assume it went out in the same render as the list's first
    // paint. It is held, so the list drawn without it is still the route not
    // waiting for it.
    await waitFor(() => expect(server.calls).toContain('object?names=sys_user'));
    expect(screen.getByTestId('object-view')).toHaveTextContent('crm_account');
    expect(screen.getByTestId('object-view')).not.toHaveTextContent('sys_user');

    act(() => server.release());
    await waitFor(() => expect(screen.getByTestId('object-view')).toHaveTextContent('sys_user'));
    expect(server.calls).not.toContain('object/sys_user');
  });

  it('after the first paint, shows the route skeleton inside the chrome, never an empty route, until it lands', async () => {
    boot('/apps/crm/crm_contact');
    await waitFor(() => expect(screen.getByTestId('object-view')).toBeInTheDocument());

    server.holdByName = true;
    await act(async () => { nav.current!('/apps/crm/crm_case'); });
    await waitFor(() => expect(server.calls).toContain('object/crm_case'));

    expect(screen.getByTestId('console-layout')).toBeInTheDocument();
    expect(screen.getByTestId('route-metadata-skeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('object-view')).not.toBeInTheDocument();
    expect(splashUp()).toBe(false);

    act(() => server.release());
    await waitFor(() => expect(screen.getByTestId('object-view')).toHaveTextContent('crm_case'));
    expect(screen.queryByTestId('route-metadata-skeleton')).not.toBeInTheDocument();
    expect(objectCalls()).not.toContain('object');
  });
});

describe("objectstack#41809 — an object's create, edit and data routes read the app's objects, not the whole registry", () => {
  it.each([
    ['/apps/crm/crm_account/new', 'record-form-page'],
    ['/apps/crm/crm_account/record/r1/edit', 'record-form-page'],
    ['/apps/crm/crm_account/data', 'object-data-page'],
  ])('%s hands its element the scope its list reads', async (url, testId) => {
    boot(url);
    await waitFor(() => expect(screen.getByTestId(testId)).toHaveTextContent('sys_user'));
    await waitFor(() => expect(screen.getByTestId('cloud-only-entry')).toHaveTextContent('false'));

    expect(objectCalls()).not.toContain('object');
    expect([...objectCalls()].sort()).toEqual(
      ['object/crm_account', 'object?names=cloud_only', 'object?names=sys_user'].sort(),
    );
    expect(screen.getByTestId(testId)).toHaveTextContent('crm_account,sys_user');
  });

  it('CONTROL: the record form overlay (?form=) still reads the whole registry', async () => {
    boot('/apps/crm/crm_account?form=new');
    await waitFor(() => expect(objectCalls()).toContain('object'));
  });
});

describe('a host route reads the metadata lists it declares on itself (objectstack#42692)', () => {
  const settings = (
    <>
      <Route
        path="system/settings/:namespace"
        handle={{ metadataReads: [] } satisfies AppRouteHandle}
        element={<div data-testid="settings-page" />}
      />
      <Route path="system/undeclared" element={<div data-testid="undeclared-page" />} />
    </>
  );

  it('a route that declares none asks for no whole list, on a direct load', async () => {
    boot('/apps/crm/system/settings/company', settings);
    await waitFor(() => expect(screen.getByTestId('settings-page')).toBeInTheDocument());
    // The shell still asks its own name, and hides the entry it gates.
    await waitFor(() => expect(screen.getByTestId('cloud-only-entry')).toHaveTextContent('false'));

    expect(wholeListCalls()).toEqual([]);
    expect(objectCalls()).toEqual(['object?names=cloud_only']);
  });

  it('nor when the reader comes from a list, whose own objects it keeps', async () => {
    boot('/apps/crm/crm_account', settings);
    await waitFor(() => expect(screen.getByTestId('object-view')).toHaveTextContent('sys_user'));
    act(() => nav.current!('/apps/crm/system/settings/company'));
    await waitFor(() => expect(screen.getByTestId('settings-page')).toBeInTheDocument());
    expect(wholeListCalls()).toEqual([]);

    act(() => nav.current!('/apps/crm/crm_account'));
    await waitFor(() => expect(screen.getByTestId('object-view')).toHaveTextContent('crm_account,sys_user'));
    expect(wholeListCalls()).toEqual([]);
  });

  it('nor in an environment with no app at all', async () => {
    server.apps = [];
    boot('/apps/setup/system/settings/company', settings);
    await waitFor(() => expect(screen.getByTestId('settings-page')).toBeInTheDocument());
    expect(wholeListCalls()).toEqual([]);
  });

  it('CONTROL: a host route that declares nothing asks for all four', async () => {
    boot('/apps/crm/system/undeclared', settings);
    await waitFor(() => expect(screen.getByTestId('undeclared-page')).toBeInTheDocument());
    expect(wholeListCalls()).toEqual(['dashboard', 'object', 'page', 'report']);
  });

  it('CONTROL: a record form over a declared route reads the whole registry', async () => {
    boot('/apps/crm/system/settings/company?form=new', settings);
    await waitFor(() => expect(wholeListCalls()).toEqual(['object']));
  });
});
