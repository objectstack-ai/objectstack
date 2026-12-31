/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40204 — every app-shell surface that opens a menu target in the
 * same tab opens a server path (`/api/…`, `/_auth/…`, `/_account/…`) with a
 * full-page load, by the url action's rule (`isServerPath`, `@object-ui/core`).
 *
 * The sidebar row and the phone bottom bar are pinned in `@object-ui/layout`
 * (`urlNavServerPath-40204.test.tsx`). Here:
 *
 * 1. `NavTargetLink`, the one link the link-drawing surfaces share: a server
 *    path is a plain link whose click the router does not take; a console
 *    route is a router link (CONTROL); a query string that names a server path
 *    (`?next=/api/…`) is a console route.
 * 2. The `nav:menu` page block, rendered: the server entry is a plain link, the
 *    console entry a router link.
 * 3. A table over every surface: each draws through `NavTargetLink` or reads
 *    `resolveHref`'s `server` answer, and none hands a menu target's href to a
 *    router `Link` of its own.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { render, screen, within, fireEvent } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

// Module scope, never a `beforeAll` (AGENTS.md §测试纪律, objectui#3010).
import '@object-ui/components';
import { SchemaRenderer, MetadataCtx } from '@object-ui/react';
import { NavTargetLink } from '@object-ui/layout';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import '../nav-menu-renderer';
// The source under test loads these on first use; their load is paid at collection.
import '@objectstack/formula/eval-permissions';

const SERVER_URL = '/api/v1/cloud/environments/production/detail';

/** `fireEvent.click` answers false when a handler prevented the default: the router took the click. */
const routerTookClick = (a: HTMLElement) => !fireEvent.click(a);

/** jsdom does not implement navigation: a plain link's click logs that, which is the point. */
function quietNavigation<T>(fn: () => T): T {
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    return fn();
  } finally {
    err.mockRestore();
  }
}

describe('objectstack#40204 — NavTargetLink', () => {
  it.each([
    ['a server path', SERVER_URL, false],
    ['/_auth/…', '/_auth/sign-in', false],
    ['/_account/…', '/_account/profile', false],
    ['CONTROL: a console route', '/apps/crm/page/home', true],
    ['a console route whose query names a server path', '/apps/crm/page/home?next=/api/v1/x', true],
    ['`/api/` deeper in the path (an app named api)', '/apps/api/page/home', true],
  ])('%s', (_name, to, routed) => {
    render(
      <MemoryRouter>
        <NavTargetLink to={to} data-testid="link">
          Go
        </NavTargetLink>
      </MemoryRouter>,
    );
    const link = screen.getByTestId('link');
    expect(link).toHaveAttribute('href', to);
    expect(link).not.toHaveAttribute('target');
    expect(quietNavigation(() => routerTookClick(link))).toBe(routed);
  });
});

const ANSWER: MePermissionsAuthenticatedResponse = {
  authenticated: true,
  userId: 'u_member',
  tenantId: null,
  positions: [],
  hasAnyQueue: false,
  objectsUsingQueues: [],
  permissionSets: ['member'],
  systemPermissions: [],
  objects: {},
  fields: {},
};

const METADATA = {
  apps: [
    {
      name: 'crm',
      label: 'Sales',
      navigation: [
        { id: 'nav_org', type: 'url', url: SERVER_URL, label: 'Org settings' },
        { id: 'nav_home', type: 'url', url: '/apps/crm/page/home', label: 'Home' },
      ],
    },
  ],
  objects: [],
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

describe('objectstack#40204 — the `nav:menu` block opens a server path with a full-page load', () => {
  it('the server entry is a plain link; CONTROL: the console entry is a router link', () => {
    render(
      <MePermissionsProvider initialPermissions={ANSWER}>
        <MemoryRouter initialEntries={['/apps/crm']}>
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
    const menu = within(screen.getByRole('navigation', { name: 'App navigation' }));
    const server = menu.getByRole('link', { name: 'Org settings' });
    expect(server).toHaveAttribute('href', SERVER_URL);
    expect(server).not.toHaveAttribute('target');
    expect(quietNavigation(() => routerTookClick(server))).toBe(false);
    const home = menu.getByRole('link', { name: 'Home' });
    expect(home).toHaveAttribute('href', '/apps/crm/page/home');
    expect(routerTookClick(home)).toBe(true);
  });
});

describe('objectstack#40204 — every surface that opens a menu target shares the rule', () => {
  const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

  // Surfaces that DRAW a same-tab link to a menu target: each through `NavTargetLink`.
  it.each([
    ['the `nav:menu` block', '../nav-menu-renderer.tsx', /<NavTargetLink to=\{href\}/],
    ['the design-mode menu', '../../layout/DesignModeMenu.tsx', /<NavTargetLink to=\{href\}/],
    ['the search results page', '../SearchResultsPage.tsx', /<NavTargetLink key=\{item\.id\} to=\{item\.href\}/],
    ['the workbench favourite row', '../../layout/workbenchMenuFavorites.tsx', /<NavTargetLink\s+to=\{face\.href\}\s+data-testid="workbench-favorite-row"\s+\{\.\.\.\(drag/],
    ['the All favourites row', '../../layout/sidebarContentFavorites.tsx', /<NavTargetLink\s+to=\{href\}\s+title=/],
    // Its Recent and Starred rows keep router links: their hrefs are console
    // routes (records, objects, dashboards, pages), never a menu entry's url.
    ['the sidebar favourite row', '../../layout/UnifiedSidebar.tsx', /<NavTargetLink\s+to=\{item\.href\}\s+\{\.\.\.\(drag/, false],
  ])('%s draws through NavTargetLink', (_name, file, pattern, onlyLink = true) => {
    const src = read(file);
    expect(src).toMatch(pattern);
    // No router link of its own takes a menu target's href.
    if (onlyLink) expect(src).not.toMatch(/<Link\s+(key=\{item\.id\}\s+)?to=\{(href|item\.href|favorite\.href|face\.href)\}/);
  });

  // Surfaces that NAVIGATE imperatively: each reads `server` and loads the document.
  it.each([
    ['the ⌘K palette (openNavEntry)', '../../chrome/CommandPalette.tsx', /const \{ href, external, server \} = resolveHref\([\s\S]{0,400}else if \(server \|\|/],
    ['the account menu', '../../layout/AccountMenu.tsx', /const \{ href, external, server \} = resolveHref\([\s\S]{0,300}leaves = external \|\| Boolean\(server\)/],
  ])('%s reads `server` and loads the document', (_name, file, pattern) => {
    expect(read(file)).toMatch(pattern);
  });
});
