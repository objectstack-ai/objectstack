// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A permission set's `tabPermissions[app] = 'default_on'` is its holders'
 * first-landing app (the maintainer's ruling on #39408 item 2, option D), and the Home target follows it at every
 * width (objectstack#39872): `isDefault`, then the first served app the
 * caller's MERGED map marks `default_on`, then the last-used app, then the
 * workbench, then the first product app.
 *
 * These run the REAL `MePermissionsProvider` (fed a `/auth/me/permissions`
 * body through `initialPermissions`), the REAL `LauncherAppsProvider` (fed a
 * `/me/apps` double) and the REAL hook, so what they pin is the wiring: the
 * merged map reaches `resolveHomePath` through the permission context.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MePermissionsProvider, type MePermissionsResponse } from '@object-ui/permissions';

const state = vi.hoisted(() => ({
  apps: [] as Array<Record<string, unknown>>,
  lastApp: null as string | null,
  phone: false,
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' } }),
}));
vi.mock('../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ apps: state.apps, loading: false }),
}));
vi.mock('../usePhoneViewport', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePhoneViewport: () => state.phone,
}));
vi.mock('../../context/LastAppProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useLastApp: () => ({ lastApp: state.lastApp, settled: true, rememberApp: () => {} }),
}));

import { LauncherAppsProvider } from '../useLauncherApps';
import { useHomePath } from '../useHomePath';

function HomeProbe() {
  return <div data-testid="home">{useHomePath()}</div>;
}

/** An authenticated `/auth/me/permissions` body carrying `tabPermissions` (or none). */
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

function renderHome(tabPermissions?: Record<string, string>) {
  const served = (state.apps as Array<{ name: string }>).map((a) => ({ name: a.name }));
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ apps: served }), { status: 200 }));
  render(
    <MePermissionsProvider initialPermissions={permissionsBody(tabPermissions)}>
      <LauncherAppsProvider endpoint="/me-apps-double" fetcher={fetcher as unknown as typeof fetch}>
        <HomeProbe />
      </LauncherAppsProvider>
    </MePermissionsProvider>,
  );
  return fetcher;
}

beforeEach(() => {
  state.apps = [
    { name: 'showcase' },
    { name: 'repairs' },
    { name: 'setup', _packageId: 'com.objectstack.setup' },
  ];
  state.lastApp = null;
  state.phone = false;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useHomePath — a held default_on app is the Home', () => {
  it('names the default_on app, ahead of the last-used app', async () => {
    state.lastApp = 'showcase';
    const fetcher = renderHome({ repairs: 'default_on', showcase: 'visible' });
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId('home')).toHaveTextContent(/^\/apps\/repairs$/));
  });

  it('the control: with no tabPermissions in the answer, the last-used app decides', async () => {
    state.lastApp = 'showcase';
    const fetcher = renderHome(undefined);
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId('home')).toHaveTextContent(/^\/apps\/showcase$/));
  });

  it('the declared isDefault app still wins over default_on', async () => {
    state.apps = [{ name: 'showcase', isDefault: true }, ...state.apps.slice(1)];
    const fetcher = renderHome({ repairs: 'default_on' });
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId('home')).toHaveTextContent(/^\/apps\/showcase$/));
  });

  it('a phone reads default_on too — one order at every width', async () => {
    state.phone = true;
    state.lastApp = 'showcase';
    const fetcher = renderHome({ repairs: 'default_on' });
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId('home')).toHaveTextContent(/^\/apps\/repairs$/));
  });
});
