// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A permission set's `tabPermissions[app] = 'default_on'` is its holders'
 * first-landing app (the maintainer's ruling on #39408 item 2, option D). At every width `/` hands off to `/home`, which
 * renders `RootLandingRedirect` inside `ConsolePermissionsScope`; the merged
 * map reaches the resolver through the permission context.
 *
 * This renders the REAL `RootLandingRedirect` under the REAL
 * `MePermissionsProvider` (fed a `/auth/me/permissions` body through
 * `initialPermissions`) at `/home`, and reads where it redirects. Only
 * `@object-ui/app-shell`'s chrome and its metadata / served-list / last-app
 * hooks are stubbed, as `RootLandingRedirect.route.test.tsx` stubs them; the
 * policy itself is pinned on both readers in `landingDefaultOn-39476.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { MePermissionsProvider, type MePermissionsResponse } from '@object-ui/permissions';

const facts = vi.hoisted(() => ({
  apps: [] as any[],
  lastApp: null as string | null,
  phone: false,
}));

vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  LoadingFallback: () => <div data-testid="loading-fallback" />,
  RedirectWithSplash: ({ to, replace }: { to: string; replace?: boolean }) => <Navigate to={to} replace={replace} />,
  usePhoneViewport: () => facts.phone,
  useServedApps: (apps: any[]) => apps ?? [],
  useLauncherApps: (apps: any[] | undefined) => ({ apps: apps ?? [], pending: false }),
  useLastApp: () => ({ lastApp: facts.lastApp, settled: true, rememberApp: () => {} }),
  useMetadata: () => ({
    apps: facts.apps,
    loading: false,
    refresh: async () => {},
    getTypeStatus: () => 'ready',
  }),
}));

import { RootLandingRedirect } from './RootLandingRedirect';

function permissionsBody(tabPermissions?: Record<string, string>): MePermissionsResponse {
  return {
    authenticated: true,
    userId: 'u1',
    tenantId: 'org_1',
    positions: ['repairs_staff'],
    permissionSets: ['member_default', 'repairs_staff'],
    objects: {},
    fields: {},
    systemPermissions: [],
    ...(tabPermissions ? { tabPermissions } : {}),
    hasAnyQueue: false,
    objectsUsingQueues: [],
  } as unknown as MePermissionsResponse;
}

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

function landAt(tabPermissions?: Record<string, string>): string {
  render(
    <MemoryRouter initialEntries={['/home']}>
      <Routes>
        <Route
          path="/home"
          element={
            <MePermissionsProvider initialPermissions={permissionsBody(tabPermissions)}>
              <RootLandingRedirect home={<div data-testid="home-page" />} />
            </MePermissionsProvider>
          }
        />
        <Route path="/apps/:app" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
  return screen.getByTestId('where').textContent ?? '';
}

afterEach(() => {
  cleanup();
  facts.lastApp = null;
  facts.phone = false;
});

describe('RootLandingRedirect — a held default_on app is the landing (objectstack#39872 order)', () => {
  const APPS = [
    { name: 'showcase' },
    { name: 'repairs' },
    { name: 'setup', _packageId: 'com.objectstack.setup' },
    { name: 'workbench', _packageId: 'com.objectstack.workbench' },
  ];

  it('a new hire lands in the default_on app, ahead of the workbench', () => {
    facts.apps = APPS;
    expect(landAt({ repairs: 'default_on', showcase: 'visible' })).toBe('/apps/repairs');
  });

  it('the control: with no tabPermissions in the answer, the workbench', () => {
    facts.apps = APPS;
    expect(landAt(undefined)).toBe('/apps/com.objectstack.workbench');
  });

  it('default_on beats the last-used app', () => {
    facts.apps = APPS;
    facts.lastApp = 'showcase';
    expect(landAt({ repairs: 'default_on' })).toBe('/apps/repairs');
  });

  it('the declared isDefault app beats default_on', () => {
    facts.apps = [{ ...APPS[0], isDefault: true }, ...APPS.slice(1)];
    expect(landAt({ repairs: 'default_on' })).toBe('/apps/showcase');
  });

  it('a phone reads default_on too', () => {
    facts.apps = APPS;
    facts.phone = true;
    expect(landAt({ repairs: 'default_on' })).toBe('/apps/repairs');
  });
});
