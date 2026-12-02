// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39046 — Setup → Access control → Positions and permissions opened
 * a page titled 「元数据」 whose tiles printed each type's machine name. The
 * directory is the Setup page's own, so it is named as its navigation entry and
 * drawn for an administrator (ADR-0146 D1, as amended 2026-11-26):
 *
 *  1. its heading is the entry's name (zh 岗位与权限, the string Studio's
 *     switcher gives the same catalog), in each locale the namespace carries;
 *  2. each tile names its type by its label, with no machine name;
 *  3. the metadata browser's instruments are not drawn: no lock count, no
 *     state chip (可新增 / 只读) nor the lead sentence that explains them, no
 *     Quick Find hint, and ⌘⇧M opens no palette;
 *  4. CONTROL — Studio's directory, on the cross-package leg's host and on a
 *     package, keeps its own title (元数据), each type's machine name, and every
 *     instrument above.
 *
 * Over the real Setup page and the real directory page; the metadata reads and
 * the capability answer are stubbed.
 */

import '@testing-library/jest-dom/vitest';
// The page's source reach loads this lazily; pay that load during collection (check:test-source-alias).
import '@objectstack/lint';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { MetadataAreaHostContext, type MetadataAreaHost } from '../metadata-admin/metadataAreaHost';
import type { RichMetadataTypeEntry } from '../metadata-admin/useMetadata';

const EN = await loadStudioCatalogue('en');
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

const held = vi.hoisted(() => ({ locale: 'zh-CN' }));
vi.mock('../metadata-admin/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => held.locale,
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

afterEach(() => {
  cleanup();
  held.locale = 'zh-CN';
});

function mountSetup() {
  return render(
    <MemoryRouter initialEntries={[SETUP]}>
      <Routes>
        <Route path="/apps/:appName/component/:ns/:name/*" element={<AccessDirectoryPage />} />
      </Routes>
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
const lockBadge = () => screen.queryByLabelText('2 locked items');

/** Press ⌘⇧M, the Quick Find shortcut, and let the palette open if one listens. */
async function pressQuickFind() {
  await act(async () => {
    fireEvent.keyDown(window, { key: 'M', metaKey: true, shiftKey: true });
  });
}

describe('Setup → Positions and permissions: titled as its navigation entry (objectstack#39046)', () => {
  it('zh: the heading is 岗位与权限, the entry\'s name, never 元数据', async () => {
    mountSetup();
    expect(await heading()).toBe(ZH['engine.studio.menu.environment']);
    expect(ZH['engine.studio.menu.environment']).toBe('岗位与权限');
    expect(screen.queryByRole('heading', { level: 1, name: ZH['engine.directory.title'] })).toBeNull();
  });

  it('en: the heading is the entry\'s name in English, never the type directory\'s', async () => {
    held.locale = 'en';
    mountSetup();
    expect(await heading()).toBe(EN['engine.studio.menu.environment']);
    expect(EN['engine.studio.menu.environment']).not.toBe(EN['engine.directory.title']);
  });

  it('each tile names its type by its label, with no machine name', async () => {
    mountSetup();
    await heading();
    for (const type of TYPES) {
      const el = tile(type);
      expect(el.querySelector('code'), `${type} tile prints no machine name`).toBeNull();
      expect(el.textContent).not.toContain(type);
    }
    // CONTROL on the same render: the labels are there, so the tile is not simply empty.
    expect(tile('position')).toHaveTextContent('岗位');
    expect(tile('permission')).toHaveTextContent('权限集');
  });

  it('draws no lock count, no state chip and not the sentence that explains the chips', async () => {
    mountSetup();
    await heading();
    expect(lockBadge()).toBeNull();
    expect(document.querySelectorAll('[data-state-word]')).toHaveLength(0);
    for (const word of ['可新增', '只读', '可写', '可定制']) {
      for (const type of TYPES) expect(tile(type).textContent).not.toContain(word);
    }
    expect(screen.queryByTestId('directory-description')).toBeNull();
  });

  it('offers no Quick Find: no hint, and ⌘⇧M opens no palette', async () => {
    mountSetup();
    await heading();
    expect(screen.queryByTestId('directory-quick-find-hint')).toBeNull();
    expect(screen.queryByText(ZH['engine.directory.quickFind'])).toBeNull();
    await pressQuickFind();
    expect(screen.queryByRole('dialog')).toBeNull();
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
