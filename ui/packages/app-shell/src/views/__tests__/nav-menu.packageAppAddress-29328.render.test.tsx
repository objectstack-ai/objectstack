/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The `nav:menu` page block addresses a package's second app by its own
 * address, as the sidebar does (`UnifiedSidebar.packageAppAddress-29328`).
 *
 * `/apps/SEGMENT` resolves to a package's FIRST app when SEGMENT is the package
 * id, so inside the second app the block's links carry the app's name, the
 * address `appAddressSegment` answers among the metadata app list. A package's
 * first or only app keeps its package-id address.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

// Module scope, never a `beforeAll` (AGENTS.md §测试纪律, objectui#3010).
import '@object-ui/components';
import { SchemaRenderer, MetadataCtx } from '@object-ui/react';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import '../nav-menu-renderer';
// The `import()` target the source under test reaches, paid at collection
// (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

const APPS = [
  {
    name: 'crm',
    label: 'Sales',
    _packageId: 'com.example.crm',
    navigation: [{ id: 'nav_opportunity', type: 'object', objectName: 'crm_opportunity', label: 'Opportunities' }],
  },
  {
    name: 'crm_service',
    label: 'Service',
    _packageId: 'com.example.crm',
    navigation: [
      { id: 'nav_case', type: 'object', objectName: 'crm_case', label: 'Cases' },
      { id: 'nav_board', type: 'dashboard', dashboardName: 'service_board', label: 'Service board' },
    ],
  },
  {
    name: 'hr',
    label: 'People',
    _packageId: 'com.example.hr',
    navigation: [
      { id: 'nav_employee', type: 'object', objectName: 'hr_employee', label: 'Employees' },
      { id: 'nav_start_hidden', type: 'url', url: '/apps/hr', label: 'Start for others', visible: false },
      { id: 'nav_start', type: 'url', url: '/apps/hr', label: 'Start' },
      { id: 'nav_rules', type: 'url', url: '/apps/hr/page/rules', label: 'Rules' },
    ],
  },
  {
    name: 'desk',
    label: 'Desk',
    contextSelectors: [{ id: 'region', label: 'Region', optionsSource: { endpoint: '/api/v1/data/region' } }],
    navigation: [
      { id: 'nav_today', type: 'object', objectName: 'hr_employee', label: 'Due today', filters: { due_date: '{today}' } },
      { id: 'nav_region', type: 'object', objectName: 'hr_employee', label: 'My region', filters: { region: '{region}' } },
    ],
  },
];

const ANSWER: MePermissionsAuthenticatedResponse = {
  authenticated: true,
  userId: 'u_member',
  tenantId: null,
  positions: [],
  hasAnyQueue: false,
  objectsUsingQueues: [],
  permissionSets: ['member'],
  systemPermissions: [],
  objects: {
    crm_opportunity: { allowRead: true },
    crm_case: { allowRead: true },
    hr_employee: { allowRead: true },
  },
  fields: {},
};

const METADATA = {
  apps: APPS,
  objects: [
    { name: 'crm_opportunity', label: 'Opportunities' },
    { name: 'crm_case', label: 'Cases' },
    { name: 'hr_employee', label: 'Employees' },
  ],
  dashboards: [],
  reports: [],
  pages: [],
  loading: false,
  error: null,
  refresh: async () => {},
  invalidate: () => {},
  ensureType: async () => [],
  getItem: async () => null,
  getItemsByType: () => [],
  getTypeStatus: () => 'ready',
};

function renderMenuAt(path: string) {
  render(
    <MePermissionsProvider initialPermissions={ANSWER}>
      <MemoryRouter initialEntries={[path]}>
        <MetadataCtx.Provider value={METADATA as never}>
          <Routes>
            <Route
              path="/apps/:appName"
              element={
                <SchemaRenderer
                  schema={{ type: 'page:section', id: 's1', children: [{ type: 'nav:menu', id: 'blk_nav' }] } as never}
                />
              }
            />
          </Routes>
        </MetadataCtx.Provider>
      </MemoryRouter>
    </MePermissionsProvider>,
  );
  return within(screen.getByRole('navigation', { name: 'App navigation' }));
}

describe("`nav:menu` addresses a package's second app by its own address", () => {
  it("inside the package's second app, every link stays in that app", () => {
    const menu = renderMenuAt('/apps/crm_service');
    expect(menu.getByRole('link', { name: 'Cases' })).toHaveAttribute('href', '/apps/crm_service/crm_case');
    expect(menu.getByRole('link', { name: 'Service board' })).toHaveAttribute(
      'href',
      '/apps/crm_service/dashboard/service_board',
    );
  });

  it("control: the package's first app keeps its package-id address", () => {
    const menu = renderMenuAt('/apps/com.example.crm');
    expect(menu.getByRole('link', { name: 'Opportunities' })).toHaveAttribute(
      'href',
      '/apps/com.example.crm/crm_opportunity',
    );
  });

  it("control: a package's only app keeps its package-id address", () => {
    const menu = renderMenuAt('/apps/com.example.hr');
    expect(menu.getByRole('link', { name: 'Employees' })).toHaveAttribute('href', '/apps/com.example.hr/hr_employee');
  });

  it('marks the entry this person sees, not a hidden one of the same page (objectstack#46258)', () => {
    const menu = renderMenuAt('/apps/com.example.hr');
    expect(menu.queryByRole('link', { name: 'Start for others' })).toBeNull();
    expect(menu.getByRole('link', { name: 'Start' })).toHaveAttribute('aria-current', 'page');
  });

  it('a `url` entry that names its own app links to the app address (objectstack#46233)', () => {
    const menu = renderMenuAt('/apps/com.example.hr');
    expect(menu.getByRole('link', { name: 'Rules' })).toHaveAttribute('href', '/apps/com.example.hr/page/rules');
  });
});

describe('`nav:menu` greys an entry that names a value which does not exist (objectstack#47788)', () => {
  it('draws no link and says why; a declared selector keeps its link', async () => {
    const menu = renderMenuAt('/apps/desk');
    const broken = menu.getByRole('button', { name: 'Due today' });
    expect(broken).toHaveAttribute('aria-disabled', 'true');
    await waitFor(() => expect(broken).toHaveAccessibleDescription(/“today”, which doesn't exist/));
    expect(menu.getByRole('link', { name: 'My region' })).toHaveAttribute('href', '/apps/desk/hr_employee/data');
  });
});
