// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39046 — Setup's access directory was titled 「元数据」 and its
 * tiles printed each type's machine name; it was then drawn on an
 * administrator's face. objectstack#41584 retired that face: Setup's Access &
 * Sharing group opens Positions and Permission Sets directly, and the
 * directory's root lands on the positions list, so Setup draws no directory
 * at all. What stays pinned here:
 *
 *  1. Setup's root draws no directory — no heading, no tile — and lands on the
 *     positions list, at the alias and at the package-id address;
 *  2. CONTROL — Studio's directory, on the cross-package leg's host and on a
 *     package, keeps its own title (元数据), each type's machine name, and
 *     every instrument (lock count, state chips, Quick Find).
 *
 * Over the real Setup page and the real directory page; the metadata reads and
 * the capability answer are stubbed.
 */

import '@testing-library/jest-dom/vitest';
// The page's source reach loads these lazily; pay that load during collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { MetadataAreaHostContext, type MetadataAreaHost } from '../metadata-admin/metadataAreaHost';
import type { RichMetadataTypeEntry } from '../metadata-admin/useMetadata';

const ZH = await loadStudioCatalogue('zh');

const PKG = 'com.example.crm';

/** The environment catalog's types, with the labels the type registry serves for them. */
const SERVED_LABELS = {
  position: 'Position',
  capability: 'Capability',
  permission: 'Permission Set',
  sharing_rule: 'Sharing Rule',
} as const;
const TYPES = Object.keys(SERVED_LABELS) as (keyof typeof SERVED_LABELS)[];
const ENTRIES: RichMetadataTypeEntry[] = TYPES.map((type) => ({
  type,
  label: SERVED_LABELS[type],
  domain: 'security',
  allowEnvironmentOverlay: false,
  allowRuntimeCreate: true,
  overrideSource: 'registry',
}));

const CLIENT = { list: async () => [] };

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({ loading: false, error: null, entries: ENTRIES }),
  useGlobalDiagnostics: () => ({
    loading: false,
    error: null,
    summary: { entries: [], total: 0, scannedTypes: 0, scannedItems: 0 },
    byType: {},
    warnByType: {},
    countsByType: {},
    // One type carries locked items, so a lock count has something to draw.
    lockedByType: { permission: 2 },
    packagesByType: Object.fromEntries(TYPES.map((type) => [type, [PKG]])),
    allPackages: [PKG],
    reload: () => {},
  }),
}));

vi.mock('../metadata-admin/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'zh-CN',
}));

vi.mock('./positions/SetupPositionsPage.js', () => ({
  SetupPositionsPage: () => <div data-testid="positions-page" />,
}));

vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ systemPermissions: ['studio.access'], hasCapabilities: () => true }),
}));

// A package's directory reads the base's customizations; there are none to serve.
vi.stubGlobal(
  'fetch',
  vi.fn(async () =>
    new Response(JSON.stringify({ success: true, data: { packages: [] } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  ),
);

import { AccessDirectoryPage } from './AccessDirectoryPage';
// The page loads the directory lazily, by this specifier; pay that load during collection, not in a test's window.
import '../metadata-admin/index.js';
import { MetadataDirectoryPage } from '../metadata-admin/DirectoryPage';

const SETUP = '/apps/setup/component/security/access-directory';

afterEach(cleanup);

function Where() {
  const { pathname, search } = useLocation();
  return <div data-testid="where">{`${pathname}${search}`}</div>;
}

function mountSetup(url = SETUP) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/apps/:appName/component/:ns/:name/*" element={<AccessDirectoryPage />} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
}

function mountStudio(host: MetadataAreaHost) {
  return render(
    <MetadataAreaHostContext.Provider value={host}>
      <MemoryRouter>
        <MetadataDirectoryPage />
      </MemoryRouter>
    </MetadataAreaHostContext.Provider>,
  );
}

async function heading(): Promise<string> {
  return ((await screen.findByRole('heading', { level: 1 })).textContent ?? '').trim();
}

const tile = (type: string) => screen.getByTestId(`directory-tile-${type}`);
const lockBadge = () => screen.queryByLabelText('2 个条目已锁定');

/** Press ⌘⇧M, the Quick Find shortcut, and let the palette open if one listens. */
async function pressQuickFind() {
  await act(async () => {
    fireEvent.keyDown(window, { key: 'M', metaKey: true, shiftKey: true });
  });
}

describe('Setup draws no directory: its root is the positions list (objectstack#41584)', () => {
  it.each([
    ['the setup alias', SETUP],
    ['the package-id address the shell serves Setup at', '/apps/com.objectstack.setup/component/security/access-directory'],
  ])('%s: no heading, no tile, and the positions list', async (_label, from) => {
    mountSetup(from);
    expect(await screen.findByTestId('positions-page')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent(`${from}/position?scope=environment`);
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    for (const type of TYPES) expect(screen.queryByTestId(`directory-tile-${type}`)).toBeNull();
  });
});

describe('CONTROL — Studio\'s directory keeps its own title, machine names and instruments (objectstack#39046)', () => {
  it.each([
    ['the cross-package leg', { packageId: null, readOnly: false, basePath: '/studio/~all/metadata' }],
    ['a package', { packageId: PKG, readOnly: false, basePath: `/studio/${PKG}/metadata` }],
  ] as const)('%s: titled 元数据, with machine names, lock count, state chips and Quick Find', async (_label, host) => {
    mountStudio(host);
    expect(await heading()).toBe(ZH['engine.directory.title']);
    expect(ZH['engine.directory.title']).toBe('元数据');
    for (const type of TYPES) {
      expect(tile(type).querySelector('code')).toHaveTextContent(type);
      expect(tile(type).querySelector('[data-state-word]'), `${type} tile draws a state chip`).not.toBeNull();
    }
    expect(lockBadge()).not.toBeNull();
    expect(tile('permission')).toContainElement(lockBadge());
    expect(screen.getByTestId('directory-description')).toHaveTextContent(ZH['engine.directory.description']);
    expect(screen.getByTestId('directory-quick-find-hint')).toHaveTextContent(ZH['engine.directory.quickFind']);
    await pressQuickFind();
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});
