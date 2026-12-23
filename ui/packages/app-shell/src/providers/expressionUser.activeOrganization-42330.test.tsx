// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42330 — a predicate that reads `current_user.organizationId`
 * answers in the console what it answers on the server.
 *
 * The server binds the caller's active organization id, or `null` when there is
 * none (`buildEvalUser`, `@objectstack/objectql`). The console bound no such
 * member, so the predicate FAULTED and an action gated on it was hidden for
 * everyone. A fault and a `false` look the same on screen, so the probe below
 * reports them apart.
 *
 * Every mount site of this package is driven through the real `AuthProvider`
 * over a client double, because the value is a fact of the SESSION: it moves
 * when the person switches organization while the user object may stay the very
 * same one (`keepSameUser`), which is what a memo keyed on `user` alone would
 * miss. The sixth site, the console's `InternalFormRoute`, is pinned beside its
 * own harness in `apps/console`'s `FormPage.predicateScope.test.tsx`.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ActiveOrganizationStorage, AuthProvider, useAuth } from '@object-ui/auth';
import type { AuthClient, AuthOrganization } from '@object-ui/auth';
import { I18nProvider } from '@object-ui/i18n';
// Reached through dynamic imports by the shells under test: their first load is
// paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@object-ui/plugin-detail';

/** What a declared `visible` under this mount reads. */
vi.mock('../layout/ConsoleLayout', () => ({ ConsoleLayout: () => <Probe /> }));
vi.mock('@object-ui/plugin-form', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ObjectForm: () => <Probe />,
}));
// Chrome that is not the question here.
vi.mock('../layout/AppHeader', () => ({ AppHeader: () => null }));
vi.mock('../layout/UnifiedSidebar', () => ({ UnifiedSidebar: () => null }));
vi.mock('../chrome/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('../chrome/KeyboardShortcutsDialog', () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock('../chrome/OnboardingWalkthrough', () => ({ OnboardingWalkthrough: () => null }));
vi.mock('../hooks/useAiSurface', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAiSurfaceEnabled: () => ({ enabled: false, isLoading: false }),
}));
const dataSource = { onConnectionStateChange: () => () => {}, getConnectionState: () => 'connected' };
vi.mock('./AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => dataSource,
}));

import { AppContent } from '../console/AppContent';
import { DocsPortalShell } from '../console/docs/DocsPortalShell';
import { HomeLayout } from '../console/home/HomeLayout';
import { NavigationProvider } from '../context/NavigationContext';
import { AccountMenu, AccountMenuSlotProvider } from '../layout/AccountMenu';
import { RecordFormPage } from '../views/RecordFormPage';
import { createExpressionEvaluator, useExpressionContext } from './ExpressionProvider';
import { buildExpressionUser } from './expressionUser';
import { MetadataProvider } from './MetadataProvider';

type Evaluator = ReturnType<typeof createExpressionEvaluator>;

/** The literal stands for a record's id: "is this the organization I am in?". */
const PREDICATES = [
  "current_user.organizationId == 'org_a'",
  "'org_a' != current_user.organizationId",
  "ctx.user.organizationId == 'org_b'",
  'user.organizationId == null',
];

/** Each predicate's answer, a fault reported as a fault. */
function answers(evaluator: Evaluator): string {
  return PREDICATES.map((predicate) => {
    try {
      return String(evaluator.evaluateCondition(predicate, { throwOnError: true }));
    } catch {
      return 'fault';
    }
  }).join(',');
}

function Probe() {
  const { evaluator } = useExpressionContext();
  return <output data-testid="probe">{answers(evaluator as Evaluator)}</output>;
}

/** The answers under the acting user the SERVER builds for this session. */
function serverAnswers(organizationId: string | null): string {
  return answers(createExpressionEvaluator({ user: { id: 'u1', positions: ['member'], organizationId } }));
}

const ORG_A: AuthOrganization = { id: 'org_a', name: 'Org A', slug: 'a' };
const ORG_B: AuthOrganization = { id: 'org_b', name: 'Org B', slug: 'b' };

/** A server whose session row carries the active organization, as better-auth's does. */
function authClient(initial: string | null): AuthClient {
  let active = initial;
  const named = () => [ORG_A, ORG_B].find((o) => o.id === active) ?? null;
  return {
    getSession: async () => ({
      // The same person on every read, so the provider keeps the held object.
      user: { id: 'u1', name: 'Ada', email: 'ada@example.com', positions: ['member'] },
      session: { token: 'tok', activeOrganizationId: active },
    }),
    getConfig: async () => ({ features: {} }),
    listOrganizations: async () => [ORG_A, ORG_B],
    getActiveOrganization: async () => named(),
    setActiveOrganization: async (id: string) => {
      active = id;
      return named();
    },
    getActiveMember: async () => null,
  } as unknown as AuthClient;
}

const OBJECTS = [{ name: 'crm_account', label: 'Account', _packageId: 'app.crm', fields: { name: { type: 'text' } } }];
const APPS = [
  {
    name: 'crm',
    label: 'CRM',
    active: true,
    _packageId: 'app.crm',
    navigation: [{ id: 'n1', type: 'object', label: 'Accounts', objectName: 'crm_account' }],
  },
  { name: 'account', label: 'Account', active: true, hidden: true, navigation: [] },
];
const metadataAdapter = {
  clearCache: () => {},
  invalidateCache: () => {},
  getObjectSchema: async (name: string) => OBJECTS.find((o) => o.name === name) ?? null,
  getClient: () => ({
    meta: {
      getItems: async (type: string) => ({
        type,
        items: structuredClone(type === 'app' ? APPS : type === 'object' ? OBJECTS : []),
      }),
      getItem: async (type: string, name: string) => ({
        type,
        name,
        item: structuredClone((type === 'object' ? OBJECTS : []).find((o) => o.name === name) ?? null),
      }),
    },
  }),
} as unknown as Parameters<typeof MetadataProvider>[0]['adapter'];

interface Mount {
  url: string;
  element: React.ReactNode;
  path?: string;
  /** What puts the probe on screen, when it is not drawn at once. */
  reveal?: () => Promise<void>;
}

const MOUNTS: Record<string, Mount> = {
  'AppContent, the scope of every page of an app': {
    url: '/apps/crm/crm_account',
    path: '/apps/:appName/*',
    element: <AppContent />,
  },
  'RecordFormPage, the full-page record form': {
    url: '/apps/crm/crm_account/new',
    path: '/apps/:appName/:objectName/new',
    element: <RecordFormPage mode="create" />,
  },
  'AccountMenu, the account menu’s own scope': {
    url: '/home',
    element: (
      <AccountMenuSlotProvider value={() => <Probe />}>
        <AccountMenu trigger="avatar" />
      </AccountMenuSlotProvider>
    ),
    reveal: async () => {
      fireEvent.keyDown((await screen.findAllByRole('button', { name: 'Account menu' }))[0], { key: 'Enter' });
    },
  },
  'HomeLayout, Home': { url: '/home', element: <HomeLayout><Probe /></HomeLayout> },
  'DocsPortalShell, the documentation portal': {
    url: '/docs',
    element: <DocsPortalShell><Probe /></DocsPortalShell>,
  },
};

let auth: ReturnType<typeof useAuth>;
function AuthHandle() {
  const value = useAuth();
  React.useEffect(() => {
    auth = value;
  }, [value]);
  return null;
}

async function mount({ url, path = '*', element, reveal }: Mount, active: string | null) {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <AuthProvider authUrl="/api/auth" client={authClient(active)}>
        <AuthHandle />
        <MetadataProvider adapter={metadataAdapter}>
          <NavigationProvider>
            <MemoryRouter initialEntries={[url]}>
              <Routes>
                <Route path={path} element={element} />
              </Routes>
            </MemoryRouter>
          </NavigationProvider>
        </MetadataProvider>
      </AuthProvider>
    </I18nProvider>,
  );
  await reveal?.();
}

const settlesOn = (expected: string) =>
  waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent(expected));

/**
 * Waits until `auth` is the signed-in session with this organization active.
 * `AuthHandle` hands it over in an effect, which can run after the probe is
 * already on screen with the new answers, so the probe does not vouch for it.
 */
const handsOver = (organizationId: string | null) =>
  waitFor(() => {
    expect(auth.user?.id).toBe('u1');
    expect(auth.session?.activeOrganizationId).toBe(organizationId);
  });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  ActiveOrganizationStorage.clear();
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true });
});
afterEach(cleanup);

describe('CONTROL — the probe can fail', () => {
  it('reports a fault for an acting user with no `organizationId` member', () => {
    expect(answers(createExpressionEvaluator({ user: { id: 'u1', positions: [] } }))).toContain('fault');
  });

  it('the server’s answers differ between one organization, the other and none', () => {
    expect(serverAnswers('org_a')).toBe('true,false,false,false');
    expect(serverAnswers('org_b')).toBe('false,true,true,false');
    expect(serverAnswers(null)).toBe('false,true,false,true');
  });
});

describe.each(Object.entries(MOUNTS))('%s (objectstack#42330)', (_name, site) => {
  it('answers as the server does for the active organization, and follows a switch', async () => {
    await mount(site, 'org_a');
    await settlesOn(serverAnswers('org_a'));
    await handsOver('org_a');
    const person = auth.user;

    await act(() => auth.switchOrganization('org_b'));
    await settlesOn(serverAnswers('org_b'));
    await handsOver('org_b');
    // The switch moved the session alone: a memo keyed on the user would not see it.
    expect(auth.user).toBe(person);
  });

  it('answers as the server does when no organization is active', async () => {
    await mount(site, null);
    // Before the session lands nobody is signed in, and that answers `null` too.
    await handsOver(null);
    await settlesOn(serverAnswers(null));
  });
});

describe('`buildExpressionUser` binds the member on both branches (objectstack#42330)', () => {
  const USER = { id: 'u1', name: 'Ada', email: 'ada@example.com' };

  it('signed in: the id, and `null` for none, absent or empty', () => {
    expect(buildExpressionUser(USER, 'org_a').organizationId).toBe('org_a');
    for (const none of [null, undefined, '']) {
      expect(buildExpressionUser(USER, none).organizationId).toBeNull();
    }
  });

  it('a caller that passes the user alone still gets a bound member', () => {
    expect(buildExpressionUser(USER)).toHaveProperty('organizationId', null);
  });

  it('signed out: `null`, whatever organization was passed', () => {
    expect(buildExpressionUser(null)).toHaveProperty('organizationId', null);
    expect(buildExpressionUser(null, 'org_a')).toHaveProperty('organizationId', null);
  });
});
// touched
