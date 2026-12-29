/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41268 — the caller's regional defaults must sit ABOVE the global
 * dialog host, not inside a route element.
 *
 * `ConnectedShell`'s `GlobalActionRuntimeProvider` renders `{children}` and
 * then `{runtime.dialogs}` + `{modalElement}` as their SIBLINGS, so the
 * `ModalForm` a modal action opens (a lookup's "Create new": Setup › Holidays &
 * Workday Swaps creating a working calendar from the exception's picker) is
 * mounted BESIDE the route element. `LocalizationFetchProvider` used to be
 * mounted inside `AppContent`, the element of `/apps/:appName/*`, so that form
 * read an empty `useLocalization()`, and the required Time Zone field a direct
 * create opens on the organization's zone (ADR-0157 D7) opened blank.
 *
 * ## What this file measures
 *
 * The REAL `ModalForm` is mounted where the runtime mounts it: as a sibling of
 * the route element, inside the stubbed `ConnectedShell` that the REAL
 * `ProtectedRoute` renders. `LocalizationFetchProvider` is real too, answered
 * by a stubbed `fetch`; `AppContent` is real, with only its permission read
 * cut. So the assertion is about the provider's ALTITUDE in the console's own
 * route tree, not about a provider some test wrapped around a form.
 *
 * Counter-probe: the same form under a `ProtectedRoute` that does not read the
 * defaults opens the field blank — the symptom the card filed, so the probe
 * can tell the two apart.
 */

import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, waitFor, fireEvent, screen } from '@testing-library/react';
import { useState, type ReactNode } from 'react';

const { passthrough, stub, ORG_ZONE } = vi.hoisted(() => {
  const ORG_ZONE = 'Asia/Shanghai';
  const passthrough = ({ children }: { children?: ReactNode }) => <>{children}</>;
  const stub = (testid: string) => () => <div data-testid={testid} />;
  return { passthrough, stub, ORG_ZONE };
});

// ── The probe: the real ModalForm, mounted at the dialog host's altitude ────
import { registerAllFields } from '@object-ui/fields';
import { ModalForm } from '@object-ui/plugin-form';

registerAllFields();

// The working-calendar object's `timezone`, as the nested create receives it.
const CALENDAR = {
  name: 'sys_work_calendar',
  fields: {
    name: { type: 'text', label: 'Name', required: true },
    timezone: { type: 'text', label: 'Time Zone', required: true, maxLength: 64, valueDomain: 'iana_time_zone' },
  },
};
const calendarSource = { getObjectSchema: async () => CALENDAR, create: async (_o: string, d: unknown) => d };

// Opened by a click, as the picker's "Create new" is: the form reads the
// defaults when it opens, long after the console's boot read has landed.
function NestedCreate() {
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" data-testid="create-new" onClick={() => setOpen(true)}>Create new</button>;
  return (
    <ModalForm
      schema={{ type: 'object-form', objectName: 'sys_work_calendar', mode: 'create', formType: 'modal', open: true } as never}
      dataSource={calendarSource as never}
    />
  );
}

// `GlobalActionRuntimeProvider` lives inside `ConnectedShell`, and renders the
// modal beside `children` — reproduced here exactly.
vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ConnectedShell: ({ children }: { children?: ReactNode }) => (
    <>
      {children}
      <NestedCreate />
    </>
  ),
  ConsoleShell: passthrough,
  RequireOrganization: passthrough,
  ConsoleToaster: () => null,
  DefaultAppContent: stub('default-app-content'),
  LoadingScreen: stub('loading-screen'),
  LoadingFallback: stub('loading-fallback'),
  RedirectWithSplash: stub('redirect-with-splash'),
  RequireAiSurface: passthrough,
  SystemRedirect: () => null,
  DefaultHomeLayout: passthrough,
  DefaultHomePage: stub('home-page'),
  DefaultOrganizationsLayout: passthrough,
  DefaultOrganizationsPage: stub('organizations-page'),
  DefaultOrganizationLayout: stub('organization-layout'),
  DefaultMembersPage: stub('members-page'),
  DefaultInvitationsPage: stub('invitations-page'),
  DefaultSettingsPage: stub('settings-page'),
  DefaultAcceptInvitationPage: stub('accept-invitation-page'),
  AiAddressRedirect: stub('ai-chat-page'),
  StudioDesignSurface: stub('studio-design-surface'),
  StudioEntryRedirect: stub('studio-entry'),
  getProductName: () => 'ObjectOS',
  getFaviconUrl: () => '',
}));

vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  MePermissionsProvider: passthrough,
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  AuthProvider: passthrough,
  AuthGuard: passthrough,
  useAuth: () => ({ user: { id: 'u1' } }),
}));

vi.mock('../components/RootLandingRedirect', () => ({ RootLandingRedirect: stub('root-landing') }));
vi.mock('../components/SetupRoute', () => ({ SetupRoute: stub('setup-route') }));
vi.mock('../components/FormPage', () => ({ FormPage: stub('form-page') }));
vi.mock('../components/InternalFormRoute', () => ({
  InternalFormRoute: stub('internal-form-route'),
  InAppFormRoute: stub('in-app-form-route'),
}));
vi.mock('../components/MetadataHmrReloader', () => ({ MetadataHmrReloader: () => null }));
vi.mock('../components/FaviconSync', () => ({ FaviconSync: () => null }));
vi.mock('../components/StudioRoute', () => ({ studioRoutes: null }));
vi.mock('../pages/SharedRecordPage', () => ({ default: stub('shared-record-page') }));
vi.mock('../pages/auth/LoginPage', () => ({ LoginPage: stub('login-page') }));
vi.mock('../pages/auth/RegisterPage', () => ({ RegisterPage: stub('register-page') }));
vi.mock('../pages/auth/ForgotPasswordPage', () => ({ ForgotPasswordPage: stub('forgot-page') }));
vi.mock('../pages/auth/ResetPasswordPage', () => ({ ResetPasswordPage: stub('reset-page') }));
vi.mock('../pages/auth/SetPasswordPage', () => ({ SetPasswordPage: stub('set-password-page') }));
vi.mock('../pages/auth/VerifyEmailPage', () => ({ VerifyEmailPage: stub('verify-email-page') }));
vi.mock('../pages/auth/VerifyEmailPromptPage', () => ({ VerifyEmailPromptPage: stub('verify-prompt-page') }));
vi.mock('../pages/auth/OAuthConsentPage', () => ({ OAuthConsentPage: stub('oauth-consent-page') }));
vi.mock('../pages/auth/DeviceAuthPage', () => ({ DeviceAuthPage: stub('device-auth-page') }));
vi.mock('../dev/DevMasterDetail', () => ({ DevMasterDetail: stub('dev-master-detail') }));
vi.mock('../dev/DevLists', () => ({ DevLists: stub('dev-lists') }));
vi.mock('../dev/DevModal', () => ({ DevModal: stub('dev-modal') }));
vi.mock('../dev/DevLookup', () => ({ DevLookup: stub('dev-lookup') }));
vi.mock('../dev/DevRowActions', () => ({ DevRowActions: stub('dev-row-actions') }));

import { App } from '../App';
import { ProtectedRoute } from '../components/ProtectedRoute';
import { MemoryRouter } from 'react-router-dom';
import { __resetPreferredLocaleForTests } from '../languageSeed';

const localizationReads: string[] = [];

beforeEach(() => {
  __resetPreferredLocaleForTests();
  window.history.pushState({}, '', '/apps/setup/sys_work_calendar_exception');
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/api/v1/auth/me/localization')) {
      localizationReads.push(url);
      return new Response(JSON.stringify({ authenticated: true, locale: 'en-US', timezone: ORG_ZONE }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
  }));
});

afterEach(() => {
  cleanup();
  localizationReads.length = 0;
  vi.unstubAllGlobals();
});

function timeZoneInput(): HTMLInputElement {
  const input = document.querySelector('[data-field="timezone"] input') as HTMLInputElement | null;
  if (!input) throw new Error('form not ready');
  return input;
}

describe('console regional defaults — altitude (objectstack#41268)', () => {
  it('reach a create form the global action runtime opens beside the route element', async () => {
    render(<App />);
    // The console's one read of the caller's defaults has landed.
    await waitFor(() => expect(localizationReads).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.click(screen.getByTestId('create-new'));
    await waitFor(() => expect(timeZoneInput().value).toBe(ORG_ZONE), { timeout: 5000 });
    // One read serves the route and the dialogs alike.
    expect(localizationReads).toHaveLength(1);
  });

  it.each([
    { path: '/organizations/acme/members', reads: 1, why: 'the pages of one organization' },
    { path: '/organizations', reads: 0, why: 'the list, which opens before one is chosen' },
  ])('$path reads them $reads time(s): $why (objectstack#43356)', async ({ path, reads }) => {
    window.history.pushState({}, '', path);
    render(<App />);
    await screen.findByTestId(reads ? 'organization-layout' : 'organizations-page');
    await new Promise((r) => setTimeout(r, 50));
    expect(localizationReads).toHaveLength(reads);
  });

  it('counter-probe: under a ProtectedRoute that does not read them, the same form opens blank', async () => {
    render(
      <MemoryRouter>
        <ProtectedRoute requireOrganization={false}>
          <div data-testid="route-element" />
        </ProtectedRoute>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId('create-new'));
    await waitFor(() => timeZoneInput(), { timeout: 5000 });
    // Let the schema read and the defaults settle before reading the value.
    await new Promise((r) => setTimeout(r, 50));
    expect(timeZoneInput().value).toBe('');
    expect(localizationReads).toHaveLength(0);
  });
});
