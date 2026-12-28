// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44749 — a Setup page that keeps its own buttons at the top end
 * corner draws the shell's group in its own header. The group counts itself,
 * so the shell's corner fallback is not drawn over the page's buttons. Where
 * the runtime serves no AI, the header gains nothing.
 *
 * Real subjects: the three pages, `ShellPageActionsScope`,
 * `ShellAssistantFallback`, `AssistantTopBarButton`. Fakes: the pages' reads,
 * the AI surface's answer, the help menu.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const ORG = 'com.objectstack.organization-customization';
const held = vi.hoisted(() => ({ ai: true }));

vi.mock('../../hooks/useAiSurface.js', () => ({
  useAiSurfaceEnabled: () => ({ enabled: held.ai, isLoading: false, buildServed: false }),
  resolveAiApiBase: () => '/api/v1/ai',
}));
vi.mock('../../layout/HelpMenu.js', () => ({
  HelpMenu: ({ triggerTestId }: { triggerTestId?: string }) => <button type="button" data-testid={triggerTestId} />,
}));
vi.mock('../../hooks/useCanAuthorMetadata.js', () => ({ useCanAuthorMetadata: () => true }));
vi.mock('../metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => ({}) }));
vi.mock('../../providers/MetadataProvider.js', () => ({
  useMetadata: () => ({ apps: [], objects: [], pages: [] }),
  useMetadataType: () => ({ items: [] }),
}));
vi.mock('./upgradeNotices/useUpgradeFindings.js', () => ({
  useUpgradeFindings: () => ({ read: { state: 'off' }, refresh: async () => undefined }),
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: { objects: [] } }) }),
}));
vi.mock('@object-ui/react', async (importOriginal) => {
  const adapter = {
    getClient: () => ({ security: { describeAccessOverview: async () => ({ organizationId: 'org_a', positions: [], objects: [] }) } }),
  };
  return { ...(await importOriginal<Record<string, unknown>>()), useAdapter: () => adapter };
});
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ systemPermissions: ['studio.access', 'setup.access'] }),
}));

const packages = new Map([[ORG, { id: ORG, name: 'Organization customization', writable: true }]]);
const sets = [{ name: 'regional_sales', label: 'Regional sales', objects: {}, _packageId: ORG }];
const shared = {
  loading: false,
  error: null,
  sets,
  setsByName: new Map(sets.map((s) => [s.name, s])),
  packages,
  refresh: async () => {},
};
vi.mock('./positions/useSetupPositions.js', () => ({
  useSetupPositions: () => ({
    ...shared,
    positions: [{ name: 'regional_sales', label: 'Regional sales', _packageId: ORG, _grantedPermissionSets: [] }],
    suggestions: { state: 'idle' },
  }),
}));
vi.mock('./permission-sets/useSetupPermissionSets.js', () => ({
  useSetupPermissionSets: () => ({ ...shared, positions: [], capabilities: [], declaredCapabilities: [] }),
}));
// The tab bodies have their own suites; only the header is read here.
vi.mock('./positions/positionTabs.js', () => ({
  tabsFor: () => [{ id: 'sets', label: () => 'Sets', component: () => null }],
}));
vi.mock('./permission-sets/PermissionSetEditorTabs.js', async (importOriginal) =>
  Object.fromEntries(
    Object.entries(await importOriginal<Record<string, unknown>>()).map(([k, v]) => [k, typeof v === 'function' && /Tab$/.test(k) ? () => null : v]),
  ),
);

import { AccessOverviewPage } from './accessOverview/AccessOverviewPage';
import { SetupPositionsPage } from './positions/SetupPositionsPage';
import { SetupPermissionSetsPage } from './permission-sets/SetupPermissionSetsPage';
import { ShellAssistantFallback, ShellPageActionsScope } from '../../layout/ShellPageActions';

const DIRECTORY = '/apps/com.objectstack.setup/component/security/access-directory';
const CASES = [
  { page: 'the access overview', path: '/apps/com.objectstack.setup/component/security/access-overview', route: '/*', element: <AccessOverviewPage />, own: 'access-overview-explain' },
  { page: 'a position', path: `${DIRECTORY}/position/regional_sales/sets`, route: `${DIRECTORY}/position/*`, element: <SetupPositionsPage />, own: 'position-more' },
  { page: 'a permission set', path: `${DIRECTORY}/permission/regional_sales/objects`, route: `${DIRECTORY}/permission/*`, element: <SetupPermissionSetsPage />, own: 'permission-set-more' },
];

function mount({ path, route, element }: (typeof CASES)[number], shell = true) {
  const routes = (
    <Routes>
      <Route path={route} element={element} />
    </Routes>
  );
  return render(
    <MemoryRouter initialEntries={[path]}>
      {shell ? (
        <ShellPageActionsScope>
          <ShellAssistantFallback />
          {routes}
        </ShellPageActionsScope>
      ) : (
        routes
      )}
    </MemoryRouter>,
  );
}

const setWidth = (value: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value });
beforeEach(() => {
  held.ai = true;
  setWidth(1280);
});
afterEach(() => {
  cleanup();
  setWidth(1024);
});

describe.each(CASES)('$page keeps its top end corner clear of Ask AI (objectstack#44749)', (entry) => {
  it('with AI, its header draws the one group and the corner fallback is absent', async () => {
    mount(entry);
    const own = await screen.findByTestId(entry.own);
    expect(screen.queryByTestId('shell-assistant-fallback')).toBeNull();
    const group = screen.getByTestId('shell-page-actions');
    expect(screen.getAllByTestId('topbar-ai-assistant')).toHaveLength(1);
    expect(group).toContainElement(screen.getByTestId('topbar-ai-assistant'));
    expect(own.closest('[data-testid$="-page"]')).toContainElement(group);
  });

  it('without AI, the page is drawn as it is outside the shell', async () => {
    held.ai = false;
    mount(entry);
    await screen.findByTestId(entry.own);
    const markup = () => screen.getByTestId(entry.own).parentElement?.parentElement?.parentElement?.innerHTML.replace(/radix-[^"]*/g, '');
    const inShell = markup();
    expect(screen.queryByTestId('shell-page-actions')).toBeNull();
    cleanup();
    mount(entry, false);
    await screen.findByTestId(entry.own);
    expect(markup()).toBe(inShell);
  });
});
