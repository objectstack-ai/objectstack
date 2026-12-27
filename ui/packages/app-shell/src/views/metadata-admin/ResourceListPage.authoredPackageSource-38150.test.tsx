// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38150 (the ruling on objectstack#38061) — in the App Studio
 * list, an item of a package the author can write reads "New" (新建), and an
 * item a code package ships still reads "System-shipped" (系统自带). The fact
 * is the listed package's `writable` verdict, read by `studioListSource.ts`.
 *
 * It is the classification that changed, not the badge alone, so the three
 * readers are pinned against one fixture on `/studio/~all/metadata/flow`:
 *
 *  - the Source badge of each row, and the words it draws in both locales;
 *  - the source filter: "modified and new" holds the authored package's flow,
 *    "system-shipped" does not, and the dropdown's counts say the same;
 *  - the detail's ‹ › order (`useListOrderedNames`), which walks the names the
 *    filtered list drew.
 *
 * Controls: a package the list reads as read-only, a package the list does
 * not name, a package list that cannot be read, and Setup's list, which reads
 * the provenance as served and asks for no verdict.
 */

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/lint';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import '@objectstack/spec/identity';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { MetadataAreaHostContext, type MetadataAreaHost } from './metadataAreaHost';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';

// The Chinese catalogue is read at collection: the mocked locale hook starts no fetch of it.
await loadStudioCatalogue('zh');

const TYPE = 'flow';
/** A package authored in Studio: the list reads it as writable. */
const AUTHORED = 'com.acme.app';
/** A package shipped in code: the list reads it as read-only. */
const SHIPPED = 'com.example.showcase';
/** A package id no row of the package list names. */
const UNLISTED = 'com.gone.pkg';

type Item = Record<string, unknown>;
const ITEMS: Item[] = [
  { name: 'authored_flow', label: 'Authored', _packageId: AUTHORED },
  { name: 'loose_flow', label: 'Loose' },
  { name: 'shipped_flow', label: 'Shipped', _packageId: SHIPPED },
  { name: 'unlisted_flow', label: 'Unlisted', _packageId: UNLISTED },
];

const fixture = vi.hoisted(() => ({
  locale: 'en-US',
  /** The `/api/v1/packages/summary` answer's status: 200 serves the two packages. */
  packagesStatus: 200,
  /** How many times the package list was asked for. */
  packagesReads: 0,
  /**
   * The package list does not answer within the case: an order that waits on
   * it is never ready. Each held answer is released after the case, so the
   * shared package-list read never carries a held request into the next one.
   */
  packagesHang: false,
  heldPackages: [] as Array<() => void>,
}));

const CLIENT = {
  list: async (type: string) => (type === TYPE ? ITEMS : []),
  listResponse: async (type: string) => ({ items: type === TYPE ? ITEMS : [] }),
  listDrafts: async () => [],
};
const ENTRY = { type: TYPE, label: 'Flow', allowEnvironmentOverlay: false, allowRuntimeCreate: true };

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({ loading: false, error: null, entries: [ENTRY] }),
}));
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => fixture.locale,
}));
vi.mock('../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => true,
}));

import { MetadataResourceListPage } from './ResourceListPage';
import { useListOrderedNames } from './useListOrderedNames';
import { registerDefaultMetadataSchemas } from './default-schemas';
import { t, tFormat } from './i18n';
import {
  isWritablePackageItem,
  studioListSource,
  studioSourceKind,
  type WritablePackageIds,
} from './studioListSource';

registerDefaultMetadataSchemas();

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const fetchMock = vi.fn(async (url: string) => {
  const u = String(url);
  if (u === '/api/v1/packages/summary') {
    fixture.packagesReads += 1;
    if (fixture.packagesHang) {
      return new Promise<Response>((resolve) => fixture.heldPackages.push(() => resolve(json(503, { success: false }))));
    }
    if (fixture.packagesStatus !== 200) return json(fixture.packagesStatus, { success: false });
    return json(200, {
      success: true,
      data: {
        packages: [
          // The verdict is the server's, on each row: an authored package's manifest names no scope.
          { manifest: { id: AUTHORED, name: 'Acme' }, writable: true },
          { manifest: { id: SHIPPED, name: 'Showcase', scope: 'project' }, writable: false },
        ],
      },
    });
  }
  if (u.endsWith('/customizations')) {
    return json(200, {
      success: true,
      data: {
        packageId: AUTHORED,
        overrides: [],
        extensions: [],
        switchedOff: [],
        arrangements: [],
        contributions: [],
        counts: { overrides: 0, extensions: 0, switchedOff: 0, arrangements: 0, contributions: 0 },
      },
    });
  }
  return json(404, { success: false });
});

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  fixture.locale = 'en-US';
  fixture.packagesStatus = 200;
  fixture.packagesReads = 0;
  fixture.packagesHang = false;
});
afterEach(async () => {
  cleanup();
  for (const release of fixture.heldPackages.splice(0)) release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  vi.unstubAllGlobals();
});

/** The area's cross-package leg. */
const ALL: MetadataAreaHost = { packageId: null, readOnly: false, basePath: '/studio/~all/metadata' };
/** The authored package's own leg. */
const ON_AUTHORED: MetadataAreaHost = { packageId: AUTHORED, readOnly: false, basePath: `/studio/${AUTHORED}/metadata` };

/** The flow list in the area (a host), or in Setup (`/apps/setup`, no host). */
const SETUP_EVERY_PACKAGE = '?scope=environment';
function mount(host: MetadataAreaHost | null, search = '') {
  const base = host?.basePath ?? '/apps/setup/metadata';
  const tree = (
    <MemoryRouter initialEntries={[`${base}/${TYPE}${search}`]}>
      <Routes>
        <Route path={host ? `${base}/:type` : '/apps/:appName/metadata/:type'} element={<MetadataResourceListPage />} />
        <Route path="*" element={null} />
      </Routes>
    </MemoryRouter>
  );
  return render(host ? <MetadataAreaHostContext.Provider value={host}>{tree}</MetadataAreaHostContext.Provider> : tree);
}

const rowOf = (name: string) => screen.getByTestId(`metadata-row-${name}`).closest('tr') as HTMLElement;
const badge = (name: string) => within(rowOf(name)).getByTestId('metadata-row-source');
const rowOrder = () =>
  screen
    .getAllByTestId(/^metadata-row-(?!api-name$|source$|lock$)/)
    .map((cell) => cell.getAttribute('data-testid')!.slice('metadata-row-'.length));
/** The package list has answered and the authored package's row reads it. */
const settled = async () => {
  await screen.findByTestId('metadata-row-authored_flow');
  await waitFor(() => expect(badge('authored_flow')).toHaveAttribute('data-source-kind', 'new'));
};
/** The names ‹ › walk on the cross-package leg, for a detail opened from the list at `search`. */
async function orderedNames(search: string): Promise<readonly string[]> {
  const hook = renderHook(() => useListOrderedNames(TYPE), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <MetadataAreaHostContext.Provider value={ALL}>
        <MemoryRouter initialEntries={[`/studio/~all/metadata/${TYPE}/authored_flow${search}`]}>{children}</MemoryRouter>
      </MetadataAreaHostContext.Provider>
    ),
  });
  await waitFor(() => expect(hook.result.current.status).toBe('ready'));
  const names = hook.result.current.names;
  hook.unmount();
  return names;
}

describe('the classification: a row of a package the author can write is new', () => {
  const read = (...ids: string[]): WritablePackageIds => ({ status: 'read', ids: new Set(ids) });

  it('the package verdict makes an artifact row new, after the mark and before the provenance', () => {
    expect(studioSourceKind('artifact', null, true)).toBe('new');
    // CONTROL: without the verdict the same row is system-shipped.
    expect(studioSourceKind('artifact', null, false)).toBe('system');
    // The mark is read first: a served override stays "modified".
    expect(studioSourceKind('artifact', 'customized', true)).toBe('modified');
    expect(studioSourceKind('artifact', 'added', false)).toBe('new');
    expect(studioSourceKind('runtime', null, false)).toBe('new');
    expect(studioListSource(studioSourceKind('artifact', null, true))).toBe('runtime');
    expect(studioListSource(studioSourceKind('artifact', null, false))).toBe('artifact');
  });

  it('only a package list that was read names a writable package', () => {
    const item = { name: 'authored_flow', _packageId: AUTHORED };
    expect(isWritablePackageItem(item, read(AUTHORED))).toBe(true);
    expect(isWritablePackageItem(item, read(SHIPPED))).toBe(false);
    expect(isWritablePackageItem({ name: 'loose_flow' }, read(AUTHORED))).toBe(false);
    expect(isWritablePackageItem(item, { status: 'off' })).toBe(false);
    expect(isWritablePackageItem(item, { status: 'loading' })).toBe(false);
    expect(isWritablePackageItem(item, { status: 'failed' })).toBe(false);
  });
});

describe('on /studio/~all/metadata/flow, the Source badge', () => {
  it("the authored package's flow reads New; the code-shipped flow still reads System-shipped", async () => {
    mount(ALL);
    await settled();
    expect(badge('authored_flow')).toHaveTextContent(t('engine.list.source.new', 'en-US'));
    expect(badge('shipped_flow')).toHaveAttribute('data-source-kind', 'system');
    expect(badge('shipped_flow')).toHaveTextContent(t('engine.list.source.system', 'en-US'));
  });

  it('draws the Chinese words for the two: the catalogue’s 新建 and 系统自带 entries', async () => {
    fixture.locale = 'zh-CN';
    mount(ALL);
    await settled();
    const fresh = t('engine.list.source.new', 'zh-CN');
    const system = t('engine.list.source.system', 'zh-CN');
    // The locale reached the badge: the two words are not the English ones.
    expect(fresh).not.toBe(t('engine.list.source.new', 'en-US'));
    expect(system).not.toBe(t('engine.list.source.system', 'en-US'));
    expect(badge('authored_flow')).toHaveTextContent(fresh);
    expect(badge('shipped_flow')).toHaveTextContent(system);
  });

  it('CONTROL — a package the list does not name, and no package at all, read as before', async () => {
    mount(ALL);
    await settled();
    expect(badge('unlisted_flow')).toHaveAttribute('data-source-kind', 'system');
    // A loose flow was authored at runtime: new by its provenance, as it was.
    expect(badge('loose_flow')).toHaveAttribute('data-source-kind', 'new');
  });

  it('explains the badge as authored here, naming the package, never as shipped by a code package', async () => {
    mount(ALL);
    await settled();
    expect(badge('authored_flow')).toHaveAttribute('title', `${t('engine.list.source.runtimeDesc', 'en-US')} (${AUTHORED})`);
    expect(badge('shipped_flow')).toHaveAttribute('title', `${t('engine.list.source.artifactDesc', 'en-US')} (${SHIPPED})`);
  });

  it('CONTROL — a package list that cannot be read names no writable package: the row reads its provenance', async () => {
    fixture.packagesStatus = 500;
    mount(ALL);
    await screen.findByTestId('metadata-row-authored_flow');
    await waitFor(() => expect(fixture.packagesReads).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(badge('authored_flow')).toHaveAttribute('data-source-kind', 'system');
    expect(badge('loose_flow')).toHaveAttribute('data-source-kind', 'new');
  });
});

describe('on /studio/~all/metadata/flow, the source filter and ‹ › agree with the badge', () => {
  const CHANGED = ['authored_flow', 'loose_flow'];
  const SYSTEM = ['shipped_flow', 'unlisted_flow'];

  it('"modified and new" holds the authored package’s flow, and its count says so', async () => {
    mount(ALL, '?source=runtime');
    await screen.findByTestId('metadata-row-authored_flow');
    await waitFor(() => expect(rowOrder()).toEqual(CHANGED));
    expect(screen.getByTestId('metadata-source-filter')).toHaveTextContent(
      tFormat('engine.list.sourceFilter.changed', 'en-US', { count: CHANGED.length }),
    );
    // Every row the filter kept draws a badge the filter's name covers.
    for (const name of CHANGED) expect(badge(name)).toHaveAttribute('data-source-kind', 'new');
  });

  it('"system-shipped" holds the code-shipped flow and not the authored package’s', async () => {
    mount(ALL, '?source=artifact');
    await screen.findByTestId('metadata-row-shipped_flow');
    await waitFor(() => expect(rowOrder()).toEqual(SYSTEM));
    expect(screen.getByTestId('metadata-source-filter')).toHaveTextContent(
      tFormat('engine.list.sourceFilter.system', 'en-US', { count: SYSTEM.length }),
    );
    expect(screen.queryByTestId('metadata-row-authored_flow')).toBeNull();
  });

  it("the detail's ‹ › walk the names the filtered list drew, under each of the two values", async () => {
    expect(await orderedNames('?source=runtime')).toEqual(CHANGED);
    expect(await orderedNames('?source=artifact')).toEqual(SYSTEM);
    // CONTROL: with no narrowing the order is every flow, and no verdict is asked for.
    fixture.packagesReads = 0;
    expect(await orderedNames('')).toEqual([...CHANGED, ...SYSTEM].sort());
    expect(fixture.packagesReads).toBe(0);
  });

  it('CONTROL — with the package list unreadable, ‹ › still agree with the badge: the flow is system-shipped in both', async () => {
    fixture.packagesStatus = 500;
    expect(await orderedNames('?source=artifact')).toEqual(['authored_flow', ...SYSTEM]);
    expect(await orderedNames('?source=runtime')).toEqual(['loose_flow']);
  });
});

describe('objectstack#38620 — ‹ › under "Loose" never ask for the package list', () => {
  it('source=loose walks the package-less flows with no package-list request, and does not wait on one', async () => {
    fixture.packagesHang = true;
    expect(await orderedNames('?source=loose')).toEqual(['loose_flow']);
    expect(fixture.packagesReads).toBe(0);
  });

  it('CONTROL — a source value the package verdict narrows still asks for the package list', async () => {
    expect(await orderedNames('?source=runtime')).toEqual(['authored_flow', 'loose_flow']);
    expect(fixture.packagesReads).toBeGreaterThan(0);
  });
});

describe("on the authored package's own leg", () => {
  it('its flow is under "modified and new", and "system-shipped" is empty', async () => {
    mount(ON_AUTHORED, '?source=runtime');
    await screen.findByTestId('metadata-row-authored_flow');
    await waitFor(() =>
      expect(screen.getByTestId('metadata-source-filter')).toHaveTextContent(
        tFormat('engine.list.sourceFilter.changed', 'en-US', { count: 1 }),
      ),
    );
    expect(rowOrder()).toEqual(['authored_flow']);
    cleanup();
    mount(ON_AUTHORED, '?source=artifact');
    await waitFor(() =>
      expect(screen.getByTestId('metadata-source-filter')).toHaveTextContent(
        tFormat('engine.list.sourceFilter.system', 'en-US', { count: 0 }),
      ),
    );
    expect(screen.queryByTestId('metadata-row-authored_flow')).toBeNull();
  });
});

describe("CONTROL — Setup's list is left alone: it reads the provenance as served", () => {
  it("the authored package's flow reads as an artifact there, and the package list is not asked for a verdict", async () => {
    mount(null, SETUP_EVERY_PACKAGE);
    await screen.findByTestId('metadata-row-authored_flow');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(badge('authored_flow')).toHaveTextContent(t('engine.list.source.artifact', 'en-US'));
    expect(badge('authored_flow')).not.toHaveAttribute('data-source-kind');
    expect(badge('loose_flow')).toHaveTextContent(t('engine.list.source.runtime', 'en-US'));
    expect(fixture.packagesReads).toBe(0);
  });

  it('its "runtime" filter does not hold the authored package’s flow', async () => {
    mount(null, `${SETUP_EVERY_PACKAGE}&source=runtime`);
    await screen.findByTestId('metadata-row-loose_flow');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByTestId('metadata-row-authored_flow')).toBeNull();
  });
});
