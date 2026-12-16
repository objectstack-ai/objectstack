// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37565 — Setup's access directory page, the environment catalog
 * moved out of Studio (ADR-0084, amended 2026-11-26):
 *
 *  1. Behind Studio's entry capability (`studio.access`): without it the page
 *     reads nothing and says what it needs. CONTROL: with it, the page serves.
 *  2. The page mounts a type's list under the cross-package leg's host shape
 *     (no package, writable), rooted at the page. objectstack#41584 — its root
 *     no longer draws the four-tile directory: it lands on the positions list,
 *     replacing the history entry, on either app segment.
 *  3. A list outside the environment scope gets it; an item, a create and a
 *     history open in Studio, on the environment scope's editor.
 *  4. objectstack#41277 — except positions: the list and everything below it
 *     are Setup's own positions pages, never Studio.
 *
 * The metadata-admin pages are stubs printing the host they read; the gate is
 * `usePermissions`' answer, stubbed.
 */

import '@testing-library/jest-dom/vitest';
// The page's source reach loads this lazily; pay that load during collection (check:test-source-alias).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigationType, useParams } from 'react-router-dom';
import { useMetadataAreaHost } from '../metadata-admin/metadataAreaHost';

function PageStub({ page }: { page: string }) {
  const host = useMetadataAreaHost();
  const { type } = useParams();
  return <div data-testid="area-page" data-page={page} data-type={type ?? ''} data-host={JSON.stringify(host)} />;
}

vi.mock('../metadata-admin/index.js', () => ({
  MetadataDirectoryPage: () => <PageStub page="directory" />,
  MetadataResourceListPage: () => <PageStub page="list" />,
}));

vi.mock('./positions/SetupPositionsPage.js', () => ({
  SetupPositionsPage: () => {
    const rest = useParams()['*'] ?? '';
    return <div data-testid="positions-page" data-rest={rest} />;
  },
}));

// objectstack#41280 — permission sets are Setup's own pages too.
vi.mock('./permission-sets/SetupPermissionSetsPage.js', () => ({
  SetupPermissionSetsPage: () => {
    const rest = useParams()['*'] ?? '';
    return <div data-testid="permission-sets-page" data-rest={rest} />;
  },
}));

const held = vi.hoisted(() => ({ capabilities: ['studio.access'] as string[] | undefined }));
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({
    systemPermissions: held.capabilities,
    hasCapabilities: (caps: string[]) => !held.capabilities || caps.every((c) => held.capabilities!.includes(c)),
  }),
}));

import { AccessDirectoryPage } from './AccessDirectoryPage';

const SETUP = '/apps/setup/component/security/access-directory';

function Where() {
  const { pathname, search } = useLocation();
  const navigation = useNavigationType();
  return <div data-testid="where" data-navigation={navigation}>{`${pathname}${search}`}</div>;
}

function mount(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Where />
      <Routes>
        <Route path="/apps/:appName/component/:ns/:name/*" element={<AccessDirectoryPage />} />
        <Route path="/studio/*" element={<div data-testid="studio" />} />
      </Routes>
    </MemoryRouter>,
  );
}

const where = () => screen.getByTestId('where').textContent;
async function page() {
  const el = await screen.findByTestId('area-page');
  return { page: el.getAttribute('data-page'), type: el.getAttribute('data-type'), host: JSON.parse(el.getAttribute('data-host')!) };
}

afterEach(() => {
  cleanup();
  held.capabilities = ['studio.access'];
});

describe('the gate: Studio\'s entry capability (objectstack#37565)', () => {
  it('without studio.access the page reads nothing and names the capability', () => {
    held.capabilities = ['setup.access', 'manage_platform_settings'];
    mount(SETUP);
    expect(screen.getByTestId('access-directory-not-allowed')).toHaveTextContent('studio.access');
    expect(screen.queryByTestId('area-page')).toBeNull();
  });

  // Parity with the Studio gate: every answer its own policy cases name, with the same verdict.
  it.each([
    ['a tenant owner', ['manage_org_users', 'setup.access', 'setup.write']],
    ['a reported empty set', []],
    ['an answer that reports no capability set', undefined],
  ] as const)('parity with the Studio gate: %s is refused', (_label, capabilities) => {
    held.capabilities = capabilities === undefined ? undefined : [...capabilities];
    mount(SETUP);
    expect(screen.getByTestId('access-directory-not-allowed')).toHaveTextContent('studio.access');
    expect(screen.queryByTestId('area-page')).toBeNull();
  });

  it.each([
    ['studio.access alone', ['studio.access']],
    ['a platform operator', ['manage_org_users', 'setup.access', 'setup.write', 'studio.access']],
  ] as const)('CONTROL — parity with the Studio gate: %s gets the page', async (_label, capabilities) => {
    held.capabilities = [...capabilities];
    mount(SETUP);
    expect(await screen.findByTestId('positions-page')).toBeInTheDocument();
    expect(screen.queryByTestId('access-directory-not-allowed')).toBeNull();
  });
});

describe('the pages it mounts (objectstack#37565)', () => {
  const HOST = { packageId: null, readOnly: false, basePath: SETUP };

  // objectstack#41584 — no hub: the root is the positions list, on whichever
  // app segment it was opened at, and Back does not return to the root.
  it.each([
    ['the setup alias', SETUP],
    ['the package id', '/apps/com.objectstack.setup/component/security/access-directory'],
    ['a trailing slash', `${SETUP}/`],
  ])('the root (%s) lands on the positions list, replacing the entry, and draws no directory', async (_label, from) => {
    mount(from);
    expect(await screen.findByTestId('positions-page')).toBeInTheDocument();
    expect(where()).toBe(`${from.replace(/\/+$/, '')}/position?scope=environment`);
    expect(screen.getByTestId('where')).toHaveAttribute('data-navigation', 'REPLACE');
    expect(screen.queryByTestId('area-page')).toBeNull();
  });

  it.each(['capability', 'sharing_rule'])('a type\'s list in the environment scope: %s', async (type) => {
    mount(`${SETUP}/${type}?scope=environment`);
    expect(await page()).toEqual({ page: 'list', type, host: HOST });
    expect(where()).toBe(`${SETUP}/${type}?scope=environment`);
  });

  it('a list outside the environment scope gets it, and drops the package', async () => {
    mount(`${SETUP}/sharing_rule?package=crm`);
    expect(await page()).toMatchObject({ page: 'list', type: 'sharing_rule' });
    expect(where()).toBe(`${SETUP}/sharing_rule?scope=environment`);
  });

  it.each([
    [`${SETUP}/sharing_rule/admin?scope=environment`, '/studio/~all/metadata/sharing_rule/admin?scope=environment'],
    [`${SETUP}/sharing_rule/new?scope=environment`, '/studio/~all/metadata/sharing_rule/new?scope=environment'],
    [`${SETUP}/flow`, '/studio/~all/metadata/flow'],
  ])('%s opens in Studio, in one hop: %s', async (from, to) => {
    mount(from);
    expect(await screen.findByTestId('studio')).toBeInTheDocument();
    expect(where()).toBe(to);
    expect(screen.queryByTestId('area-page')).toBeNull();
  });
});

describe('positions are Setup\'s own pages (objectstack#41277)', () => {
  it.each([
    [`${SETUP}/position?scope=environment`, ''],
    [`${SETUP}/position/manager`, 'manager'],
    [`${SETUP}/position/manager/members`, 'manager/members'],
    [`${SETUP}/position/manager/history?scope=environment`, 'manager/history'],
    [`${SETUP}/position/new?scope=environment`, 'new'],
  ])('%s is served by the positions page, in Setup', async (from, rest) => {
    mount(from);
    const el = await screen.findByTestId('positions-page');
    expect(el.getAttribute('data-rest')).toBe(rest);
    expect(where()).toBe(from);
    expect(screen.queryByTestId('studio')).toBeNull();
    expect(screen.queryByTestId('area-page')).toBeNull();
  });

  it('the bare list gets the environment scope, as every directory list does', async () => {
    mount(`${SETUP}/position`);
    expect(await screen.findByTestId('positions-page')).toBeInTheDocument();
    expect(where()).toBe(`${SETUP}/position?scope=environment`);
  });
});

describe('permission sets are Setup\'s own pages (objectstack#41280)', () => {
  it.each([
    [`${SETUP}/permission?scope=environment`, ''],
    [`${SETUP}/permission/admin`, 'admin'],
    [`${SETUP}/permission/admin/usage`, 'admin/usage'],
    [`${SETUP}/permission/new?scope=environment`, 'new'],
  ])('%s is served by the permission-sets page, in Setup', async (from, rest) => {
    mount(from);
    const el = await screen.findByTestId('permission-sets-page');
    expect(el.getAttribute('data-rest')).toBe(rest);
    expect(where()).toBe(from);
    expect(screen.queryByTestId('studio')).toBeNull();
    expect(screen.queryByTestId('area-page')).toBeNull();
  });

  it('the bare list gets the environment scope, as every directory list does', async () => {
    mount(`${SETUP}/permission`);
    expect(await screen.findByTestId('permission-sets-page')).toBeInTheDocument();
    expect(where()).toBe(`${SETUP}/permission?scope=environment`);
  });
});
