// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37139 — the 「⋯」 package menu: the door to the Packages page's
 * development-face actions now that the Studio home is gone.
 *
 * objectstack#37454 — re-pointed: the menu moved from the top bar's left end
 * to 概览 Overview's header (ADR-0084, amended 2026-11-26). Every case below
 * reads it there; case 1 also pins that the top bar no longer draws it.
 *
 * objectstack#37958 — re-pointed again (ADR-0084, amended 2026-11-28): Export
 * became a button of the overview's header and "Revert to last publish" moved
 * to the overview's Publish history tab, so the menu holds four rows. What
 * Export and the revert do is pinned with the page
 * (`StudioPackageOverview-37454.test.tsx`); case 5 still holds both to the
 * development face's one copy.
 *
 * objectstack#38150 — "Adopt loose items" retired with its door
 * (`POST /packages/:id/adopt-orphans`), so the menu holds three rows; loose
 * items move by an explicit selection now (`POST /packages/:id/move-in`).
 *
 * objectstack#41133 — re-pointed (ADR-0084, amended 2026-12-13, question 1
 * re-ruled): the menu also disables, enables and deletes the open package,
 * so an authored package draws five rows; cases 6 to 9 pin the three.
 *
 *  1. A `manage_metadata` holder on a package's overview sees it, at the end
 *     of the header, with its items in their order, in en and zh-CN.
 *  2. Each item's greyed state: on a read-only package Edit package info and
 *     Duplicate are greyed (the server refuses each there). Manage in Setup…
 *     is never greyed.
 *  3. No 「⋯」 on `~all` (no current package), where the retired `~org` lands too: its one home, a
 *     package's overview, is not drawn there at its own address. None for a
 *     user without `manage_metadata`.
 *  4. Each item does what the development face's action does: the same door,
 *     the same confirmation, the same answer; Manage in Setup… opens Setup →
 *     Packages on this package's row.
 *  5. The menu, the overview page and the development face's sheet share one
 *     copy of each action (`metadata-admin/packageActions.tsx`), read off the
 *     source.
 *  6. Disable, Enable and Delete are drawn from the package's served verdicts
 *     (`GET /packages/:id`): Delete only on a `writable` package, Disable only
 *     on an enabled `disableable` one, Enable on a disabled one, none without
 *     an answer, and none to a caller without `manage_metadata`.
 *  7. Disable opens Setup's confirmation (the access it takes, "could not
 *     count" rather than 0, and here the package's unpublished drafts), sends
 *     the one disable, and Studio stays on 概览, which then reads 已停用 and
 *     offers Enable. Enable runs at once.
 *     Both also re-read what the server serves of the package
 *     (objectstack#43593): the left menu's counts and types, "Open app" and
 *     the pending count follow the package's state without a reload.
 *  8. Delete opens Setup's confirmation (mode, what goes, the typed name),
 *     sends the one delete, and Studio leaves for its entry (`/studio`).
 *  9. Setup → Packages' sheet and the menu render the SAME two dialog
 *     components: one function each, in `packageActions.tsx`.
 *
 * The REAL `StudioDesignSurface`, metadata client and permission provider over
 * a fetch stub that serves the package list, each package's detail row, the
 * package's drafts and the package doors, recording every write.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
// The surface's reach loads `@objectstack/lint` lazily; pay that load during
// collection, not inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';
// The reach also holds a lazy `@objectstack/metadata-core` load (a tool binding's
// fields); it is paid at collection as well.
import '@objectstack/metadata-core';
// The surface mounts the command palette, which reaches the record preview's
// `lazy()` detail entry: its first load is paid at collection too.
import '@object-ui/plugin-detail';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { StudioEntryPermissionsProvider } from './studioEntryPermissions';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
await loadStudioCatalogue('zh');

let localeFixture: 'en-US' | 'zh-CN' = 'en-US';
vi.mock('../metadata-admin/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => localeFixture,
}));
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useAdapter: () => ({}) };
});
vi.mock('sonner', () => ({
  toast: { warning: vi.fn(), error: vi.fn(), success: vi.fn(), info: vi.fn(), message: vi.fn(), dismiss: vi.fn() },
  Toaster: () => null,
}));
vi.mock('../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
// objectstack#41133 — the two confirmations are the REAL components, each
// behind a spy that records who rendered it: Setup's sheet and Studio's menu
// import this one module, so both calls land on the same function (case 9).
vi.mock('../metadata-admin/packageActions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../metadata-admin/packageActions')>();
  return {
    ...actual,
    DisablePackageDialog: vi.fn(actual.DisablePackageDialog),
    DeletePackageDialog: vi.fn(actual.DeletePackageDialog),
  };
});
vi.mock('../metadata-admin/AccessExplainPanel', () => ({ AccessExplainPanel: () => null }));
vi.mock('../../preview/DraftChangesPanel', () => ({ DraftChangesPanel: () => null }));

import { toast } from 'sonner';
import { StudioDesignSurface } from './StudioDesignSurface';
// Pay the source's dynamic loads during collection, never inside a clocked case (check:test-source-alias).
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import { StudioPillarRedirect } from './StudioPillarRedirect';
import { t, tFormat } from '../metadata-admin/i18n';
import { setupPackagePath } from '../metadata-admin/packageSource';
import { DeletePackageDialog, DisablePackageDialog, packageLifecycleOffers } from '../metadata-admin/packageActions';
import { PackageDetailSheet, type InstalledPackageRow } from '../metadata-admin/PackagesPage';
import { STUDIO_PACKAGE_MENU_ITEMS, StudioPackageMenu } from './StudioPackageMenu';
import { STUDIO_ROOT_PATH } from './studioAddress';

const OWN = 'com.example.sales';
const INSTALLED = 'com.vendor.crm';

window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
  (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

interface Write {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

const srv = {
  /** The open package's pending drafts. */
  drafts: [] as Array<{ type: string; name: string }>,
  /** Every non-GET request; `path` carries the query string when there is one. */
  writes: [] as Write[],
  /** Every GET request's path, in the order asked. */
  reads: [] as string[],
  /** Whether each package is in service: the list's and the detail door's `enabled`. */
  enabled: {} as Record<string, boolean>,
  /**
   * objectstack#41133 — what `GET /packages/:id` stamps on each package beside
   * its manifest: the lifecycle verdicts. A package with no entry answers 404.
   */
  verdicts: {} as Record<string, Record<string, unknown>>,
  /** What `GET /packages/:id/export` answers per package; the bare manifest otherwise. */
  exports: {} as Record<string, unknown>,
  /** Packages duplicated so far: the list holds them (objectstack#43598). */
  copies: [] as Array<{ manifest: { id: string; name: string }; writable: boolean; source: string }>,
  /**
   * The open package's published items by type: what the sweep counts and what
   * the lists serve. As on the server, neither they nor its drafts are served
   * while the package is disabled. `null`: the registry and the sweep answer
   * nothing, as in every case that does not read the left menu's types.
   */
  items: null as Record<string, string[]> | null,
  /** Packages deleted so far: no door serves them any more. */
  deleted: new Set<string>(),
  /** The answer to the NEXT write, when a case has the server refuse it. */
  refuseNextWrite: null as { status: number; body: unknown } | null,
};

const ROWS = [
  {
    manifest: { id: OWN, name: 'Sales', namespace: 'sales', version: '0.1.0', type: 'app', scope: 'project', description: 'Pipeline' },
    writable: true,
    source: 'authored',
  },
  {
    manifest: { id: INSTALLED, name: 'Vendor CRM', namespace: 'vcrm', version: '2.0.0', type: 'app' },
    writable: false,
    source: 'marketplace',
  },
];
/** The list as the server holds it now: each row's `enabled`, less the deleted ones. */
const packageList = () => ({
  success: true,
  data: [...ROWS, ...srv.copies].filter((row) => !srv.deleted.has(row.manifest.id)).map((row) => ({
    ...row,
    enabled: srv.enabled[row.manifest.id],
  })),
});

beforeEach(() => {
  localeFixture = 'en-US';
  srv.drafts = [{ type: 'object', name: 'sales_lead' }];
  srv.writes = [];
  srv.reads = [];
  srv.copies = [];
  srv.enabled = { [OWN]: true, [INSTALLED]: true };
  // An authored package: writable, so disableable and uninstallable. A marketplace app: none of them.
  srv.verdicts = {
    [OWN]: { writable: true, disableable: true, uninstallable: true },
    [INSTALLED]: { writable: false, disableable: false, uninstallable: false },
  };
  srv.exports = {};
  srv.items = null;
  srv.deleted = new Set();
  srv.refuseNextWrite = null;
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.warning).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(DisablePackageDialog).mockClear();
  vi.mocked(DeletePackageDialog).mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost');
      const path = url.pathname;
      const method = (init?.method ?? 'GET').toUpperCase();
      const onPackage = path.match(/^\/api\/v1\/packages\/([^/]+)(\/[a-z-]+)?$/);
      const packageId = onPackage ? decodeURIComponent(onPackage[1]) : null;
      const door = onPackage?.[2] ?? '';
      if (method !== 'GET') {
        srv.writes.push({ method, path: `${path}${url.search}`, body: init?.body ? JSON.parse(String(init.body)) : null });
        if (srv.refuseNextWrite) {
          const { status, body } = srv.refuseNextWrite;
          srv.refuseNextWrite = null;
          return json(body, status);
        }
        if (path.endsWith('/duplicate')) {
          const { targetPackageId, targetName } = JSON.parse(String(init?.body)) as { targetPackageId: string; targetName: string };
          srv.copies.push({ ...ROWS[0], manifest: { ...ROWS[0].manifest, id: targetPackageId, name: targetName } });
          return json({ success: true, data: { success: true, copiedCount: 2, failedCount: 0, targetPackageId, copied: [], failed: [] } });
        }
        if (packageId && method === 'PATCH' && (door === '/enable' || door === '/disable')) srv.enabled[packageId] = door === '/enable';
        if (packageId && method === 'DELETE' && door === '') srv.deleted.add(packageId);
        return json({ success: true, data: {} });
      }
      srv.reads.push(path);
      if (path === '/api/v1/packages' || path === '/api/v1/packages/summary') return json(packageList());
      if (packageId && door === '') {
        const row = ROWS.find((r) => r.manifest.id === packageId);
        const verdicts = srv.verdicts[packageId];
        if (!row || !verdicts || srv.deleted.has(packageId)) {
          return json({ success: false, error: { code: 'not_found', message: `Package '${packageId}' not found` } }, 404);
        }
        return json({ success: true, data: { ...row, ...verdicts, enabled: srv.enabled[packageId] } });
      }
      if (packageId && door === '/export') {
        return json({ success: true, data: srv.exports[packageId] ?? { id: packageId, name: packageId, version: '0.1.0' } });
      }
      if (path === '/api/v1/meta/_drafts') {
        const pkg = url.searchParams.get('package');
        return json({ drafts: pkg === OWN && srv.enabled[OWN] ? srv.drafts : [] });
      }
      if (srv.items && path === '/api/v1/meta') {
        return json({ entries: Object.keys(srv.items).map((type) => ({ type, label: type, domain: type === 'app' ? 'ui' : 'automation' })) });
      }
      if (srv.items && path === '/api/v1/meta/diagnostics') {
        const served = url.searchParams.get('package') === OWN && srv.enabled[OWN];
        const stats = Object.fromEntries(
          Object.entries(srv.items).map(([type, names]) => [
            type,
            { count: served ? names.length : 0, locked: 0, packages: served ? [OWN] : [] },
          ]),
        );
        return json({ entries: [], total: 0, scannedTypes: 0, scannedItems: 0, stats });
      }
      if (path === '/api/v1/meta/app') {
        const names = srv.enabled[OWN] ? (srv.items?.app ?? []) : [];
        return json(names.map((name) => ({ name, label: 'Sales app', _packageId: OWN })));
      }
      if (path === '/api/v1/meta/object') return json([]);
      if (path.endsWith('/layers')) return json({ code: null, overlay: null, overlayScope: null, effective: null });
      if (/^\/api\/v1\/meta\/[^/]+\/[^/]+$/.test(path)) return json({}, 404);
      return json([]);
    }) as unknown as typeof fetch,
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A `/me/permissions` answer holding exactly `held`. */
function answer(held: string[]): MePermissionsAuthenticatedResponse {
  return {
    authenticated: true,
    userId: 'u1',
    tenantId: null,
    positions: [],
    hasAnyQueue: false,
    objectsUsingQueues: [],
    permissionSets: [],
    systemPermissions: held,
    objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
    fields: {},
  } as MePermissionsAuthenticatedResponse;
}

const AUTHOR = answer(['studio.access', 'manage_metadata', 'setup.access', 'manage_platform_settings']);
const STUDIO_ONLY = answer(['studio.access']);

function Elsewhere() {
  const location = useLocation();
  return <p data-testid="elsewhere">{`${location.pathname}${location.search}`}</p>;
}

function renderAt(entry: string, perms = AUTHOR) {
  // The console's Studio gate hands its pages the set it read (`StudioEntryPermissionsProvider`).
  return render(
    <MePermissionsProvider initialPermissions={perms}>
      <StudioEntryPermissionsProvider value={perms.systemPermissions}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
            <Route path="/studio/:packageId/:tab" element={<StudioPillarRedirect><StudioDesignSurface /></StudioPillarRedirect>} />
            <Route path="*" element={<Elsewhere />} />
          </Routes>
        </MemoryRouter>
      </StudioEntryPermissionsProvider>
    </MePermissionsProvider>,
  );
}

/** objectstack#37456 — no top bar: the left column's top rows, where the package is named. */
const header = () => screen.getByTestId('studio-top-left');
/** objectstack#37454 — 概览 Overview's header, where the menu lives now. */
const overviewHeader = () => screen.getByTestId('studio-package-overview-header');

/** The package name settles in the switcher (the list read answered). */
async function settledOn(name: string) {
  await waitFor(() => expect(within(header()).getByTestId('studio-pkg-switcher-name')).toHaveTextContent(name), {
    timeout: 8000,
  });
}

async function openMenu(): Promise<HTMLElement> {
  const trigger = await screen.findByTestId('studio-package-menu', undefined, { timeout: 8000 });
  expect(overviewHeader()).toContainElement(trigger);
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  return screen.findByTestId('studio-package-menu-content');
}

const menuItem = (id: string) => screen.getByTestId(`studio-package-menu-${id}`);
const isGreyed = (id: string) => menuItem(id).hasAttribute('data-disabled');

/** Wait until the pending-changes count is read (概览's badge shows it). */
async function pendingRead(count: number) {
  if (count > 0) {
    await waitFor(() => expect(screen.getByTestId('studio-menu-overview-pending')).toHaveTextContent(String(count)), {
      timeout: 8000,
    });
  }
}

// ---------------------------------------------------------------------------
// 1. Where it is and what it holds
// ---------------------------------------------------------------------------

/** The rows an enabled, authored package draws (objectstack#41133): every item but Enable. */
const AUTHORED_ROWS = ['edit', 'duplicate', 'disable', 'delete', 'manage'] as const;
/** The rows a package draws when its verdicts offer no lifecycle action. */
const PLAIN_ROWS = ['edit', 'duplicate', 'manage'] as const;

const LABELS: Record<'en-US' | 'zh-CN', string[]> = {
  'en-US': ['Edit package info', 'Duplicate as a new package', 'Disable', 'Delete package', 'Manage in Setup…'],
  'zh-CN': ['编辑软件包信息', '复制为新软件包', '禁用', '删除软件包', '在设置中管理…'],
};

const drawnRows = (content: HTMLElement) =>
  within(content)
    .getAllByRole('menuitem')
    .map((i) => i.getAttribute('data-testid')?.replace('studio-package-menu-', ''));

/** The menu has read the open package's verdicts: its Delete row is drawn. */
async function lifecycleRead() {
  await waitFor(() => expect(screen.getByTestId('studio-package-menu-delete')).toBeInTheDocument(), { timeout: 8000 });
}

describe('the 「⋯」 package menu: in the overview header, its items in their order (objectstack#37139, objectstack#37454, objectstack#37958, objectstack#38150, objectstack#41133)', () => {
  it.each(['en-US', 'zh-CN'] as const)('%s: a manage_metadata holder sees it in the overview header, and not in the left column', async (locale) => {
    localeFixture = locale;
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    const trigger = await within(overviewHeader()).findByTestId('studio-package-menu', undefined, { timeout: 8000 });
    expect(trigger).toHaveAccessibleName(locale === 'zh-CN' ? '软件包操作' : 'Package actions');
    // objectstack#37454 — moved: the left column (and, objectstack#37456, no top bar) draws none.
    expect(within(header()).queryByTestId('studio-package-menu')).toBeNull();
    expect(screen.getAllByTestId('studio-package-menu')).toHaveLength(1);
    // The last control of the header's title row.
    const titleRow = within(overviewHeader()).getByTestId('studio-overview-title').parentElement!;
    const order = [...titleRow.querySelectorAll('[data-testid]')].map((n) => n.getAttribute('data-testid'));
    expect(order.indexOf('studio-package-menu')).toBeGreaterThan(order.indexOf('studio-overview-title'));

    const content = await openMenu();
    await lifecycleRead();
    const items = within(content).getAllByRole('menuitem');
    // An enabled authored package draws every item but Enable, in the roster's order.
    expect(items.map((i) => i.getAttribute('data-testid'))).toEqual(
      STUDIO_PACKAGE_MENU_ITEMS.filter((id) => id !== 'enable').map((id) => `studio-package-menu-${id}`),
    );
    expect(drawnRows(content)).toEqual([...AUTHORED_ROWS]);
    expect(items.map((i) => i.textContent?.trim())).toEqual(LABELS[locale]);
    // objectstack#37958 — Export and the revert are the page's own now.
    // objectstack#41133 — Disable (or Enable) and Delete are rows again.
    expect(STUDIO_PACKAGE_MENU_ITEMS).toEqual(['edit', 'duplicate', 'disable', 'enable', 'delete', 'manage']);
    // No 「发布全部草稿」: the top bar's Changes / Publish already do it.
    expect(content.textContent).not.toMatch(locale === 'zh-CN' ? /发布全部|草稿/ : /Publish all|draft/i);
  });
});

// ---------------------------------------------------------------------------
// 2. Each item's greyed state
// ---------------------------------------------------------------------------

describe('which items are greyed (objectstack#37139)', () => {
  it.each(['en-US', 'zh-CN'] as const)('%s: a writable package with changes greys nothing', async (locale) => {
    localeFixture = locale;
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    await pendingRead(1);
    await openMenu();
    await lifecycleRead();
    for (const id of AUTHORED_ROWS) expect(isGreyed(id), id).toBe(false);
  });

  it.each(['en-US', 'zh-CN'] as const)('%s: a read-only installed package greys Edit and Duplicate, and says why', async (locale) => {
    localeFixture = locale;
    renderAt(`/studio/${INSTALLED}/overview`);
    await settledOn('Vendor CRM');
    // The writability verdict has landed when the surface reads read-only.
    await waitFor(() => expect(within(overviewHeader()).getByTestId('studio-package-menu')).toBeInTheDocument(), { timeout: 8000 });
    await openMenu();
    await waitFor(() => expect(isGreyed('edit')).toBe(true), { timeout: 8000 });
    expect({
      edit: isGreyed('edit'),
      duplicate: isGreyed('duplicate'),
      manage: isGreyed('manage'),
    }).toEqual({ edit: true, duplicate: true, manage: false });
    const reason = t('engine.studio.pkg.readonlyHint', locale);
    for (const id of ['edit', 'duplicate']) {
      expect(menuItem(id)).toHaveAttribute('data-disabled-reason', reason);
    }
  });

  it.each(['en-US', 'zh-CN'] as const)('%s: with nothing changed since the last publish, the menu greys nothing', async (locale) => {
    localeFixture = locale;
    srv.drafts = [];
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    await openMenu();
    await lifecycleRead();
    for (const id of AUTHORED_ROWS) expect(isGreyed(id), id).toBe(false);
  });
});

/**
 * objectstack#39742 — a greyed item's reason is seen, by hover and by
 * keyboard. The menu primitive makes a disabled item `pointer-events: none`
 * and skips it on arrow keys, so the reason it carried in a `title` was never
 * shown. It is now a visible second line under the item's label, the item's
 * accessible description; its name stays the label (`DeclaredActionsBar`'s
 * menu form).
 */
describe('a greyed item states its reason as a visible line (objectstack#39742)', () => {
  it.each(['en-US', 'zh-CN'] as const)('%s: Edit and Duplicate on a read-only package show the reason and are described by it', async (locale) => {
    localeFixture = locale;
    renderAt(`/studio/${INSTALLED}/overview`);
    await settledOn('Vendor CRM');
    await openMenu();
    await waitFor(() => expect(isGreyed('edit')).toBe(true), { timeout: 8000 });
    const reason = t('engine.studio.pkg.readonlyHint', locale);
    const [editLabel, duplicateLabel] = LABELS[locale];
    // A marketplace app's verdicts offer no lifecycle row, so nothing else is drawn.
    expect(drawnRows(screen.getByTestId('studio-package-menu-content'))).toEqual([...PLAIN_ROWS]);
    for (const [id, label] of [['edit', editLabel], ['duplicate', duplicateLabel]] as const) {
      const row = menuItem(id);
      const line = within(row).getByTestId(`studio-package-menu-${id}-reason`);
      expect(line).toHaveTextContent(reason);
      expect(line).not.toHaveClass('sr-only');
      expect(row).toHaveAccessibleName(label);
      expect(row).toHaveAccessibleDescription(reason);
      // No reason left in an unreachable title.
      expect(row).not.toHaveAttribute('title');
    }
    // Manage in Setup… is live and carries no reason.
    expect(menuItem('manage')).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByTestId('studio-package-menu-manage-reason')).toBeNull();
  });

  it('CONTROL: a writable package draws no reason line on any item', async () => {
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    await openMenu();
    await lifecycleRead();
    for (const id of AUTHORED_ROWS) {
      expect(menuItem(id)).not.toHaveAttribute('aria-describedby');
      expect(screen.queryByTestId(`studio-package-menu-${id}-reason`)).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Where there is none
// ---------------------------------------------------------------------------

describe('no 「⋯」 without a current package or without manage_metadata (objectstack#37139)', () => {
  // objectstack#37454 — the menu's one home is a package's overview, so the
  // check asks for the overview's own address on the two scopes: neither draws
  // it, so neither draws the menu. (Asked on their other pages it would pass
  // whatever the scopes did, the overview being absent there anyway.)
  // objectstack#38150 — `~org` is retired: its overview address redirects to
  // the Loose list of flows on the cross-package leg, which the leg's
  // switcher names; the page it used to draw is gone.
  it.each(['en-US', 'zh-CN'] as const)('%s: none on ~org/overview and none on ~all/overview', async (locale) => {
    localeFixture = locale;
    renderAt('/studio/~org/overview');
    await waitFor(() => expect(within(header()).getByTestId('studio-pkg-switcher-name')).toHaveTextContent(t('engine.studio.menu.environment', locale)), {
      timeout: 8000,
    });
    expect(screen.queryByTestId('studio-package-overview')).toBeNull();
    expect(screen.queryByTestId('studio-package-menu')).toBeNull();
    cleanup();

    // objectstack#37565 — the cross-package leg draws no overview: its root is
    // Setup's directory page now, so `~all/overview` lands there…
    renderAt('/studio/~all/overview');
    expect(await screen.findByTestId('elsewhere', undefined, { timeout: 8000 })).toHaveTextContent(
      '/apps/setup/component/security/access-directory',
    );
    expect(screen.queryByTestId('studio-package-overview')).toBeNull();
    expect(screen.queryByTestId('studio-package-menu')).toBeNull();
    cleanup();

    // …and a page the leg still draws carries no 「⋯」 either.
    renderAt('/studio/~all/metadata/permission/admin?scope=environment');
    await waitFor(() => expect(within(header()).getByTestId('studio-pkg-switcher-name')).toHaveTextContent(t('engine.studio.menu.environment', locale)), {
      timeout: 8000,
    });
    expect(screen.queryByTestId('studio-package-overview')).toBeNull();
    expect(screen.queryByTestId('studio-package-menu')).toBeNull();
  });

  it.each(['en-US', 'zh-CN'] as const)('%s: none for a user without manage_metadata', async (locale) => {
    localeFixture = locale;
    renderAt(`/studio/${OWN}/overview`, STUDIO_ONLY);
    await settledOn('Sales');
    expect(within(overviewHeader()).getByTestId('studio-overview-title')).toBeInTheDocument();
    expect(screen.queryByTestId('studio-package-menu')).toBeNull();
  });

  it('CONTROL: the same page with manage_metadata draws it', async () => {
    renderAt(`/studio/${OWN}/overview`, AUTHOR);
    await settledOn('Sales');
    expect(await within(overviewHeader()).findByTestId('studio-package-menu', undefined, { timeout: 8000 })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// 4. Each item does what the development face's action does
// ---------------------------------------------------------------------------

describe('each item runs the development face’s action (objectstack#37139)', () => {
  it('Duplicate opens the development face’s form on 「Copy of NAME」 and `<id>-copy`, sends the duplicate, and opens the copy', async () => {
    const listChanged = vi.fn();
    window.addEventListener('objectui:packages-changed', listChanged);
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    await openMenu();
    fireEvent.click(menuItem('duplicate'));
    const dialog = await screen.findByTestId('studio-package-menu-duplicate-dialog');
    const form = within(dialog).getByTestId('pkg-detail-dup-form');
    expect(within(form).getByTestId('pkg-detail-dup-name-input')).toHaveValue(
      tFormat('engine.studio.landing.dupDefaultName', 'en-US', { name: 'Sales' }),
    );
    expect(within(form).getByTestId('pkg-detail-dup-id-input')).toHaveValue(`${OWN}-copy`);
    fireEvent.click(within(form).getByRole('button', { name: t('engine.packages.detail.duplicateGo', 'en-US') }));
    const outcome = await within(dialog).findByTestId('studio-package-menu-duplicate-outcome');
    expect(within(dialog).queryByTestId('pkg-detail-dup-form')).toBeNull();
    // The switcher re-reads its list, so the copy is in it.
    expect(listChanged).toHaveBeenCalledTimes(1);
    window.removeEventListener('objectui:packages-changed', listChanged);
    expect(srv.writes).toEqual([
      {
        method: 'POST',
        path: `/api/v1/packages/${OWN}/duplicate`,
        body: { targetPackageId: `${OWN}-copy`, targetName: tFormat('engine.studio.landing.dupDefaultName', 'en-US', { name: 'Sales' }) },
      },
    ]);
    fireEvent.click(within(outcome).getByTestId('studio-package-menu-duplicate-open'));
    await waitFor(() => expect(screen.queryByTestId('studio-package-menu-duplicate-dialog')).toBeNull());
    await settledOn(tFormat('engine.studio.landing.dupDefaultName', 'en-US', { name: 'Sales' }));
  });

  it('a refused duplicate stays on the form, on the names the person typed, and announces no new package (objectstack#43598)', async () => {
    const listChanged = vi.fn();
    window.addEventListener('objectui:packages-changed', listChanged);
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    await openMenu();
    fireEvent.click(menuItem('duplicate'));
    const dialog = await screen.findByTestId('studio-package-menu-duplicate-dialog');
    srv.refuseNextWrite = { status: 422, body: { success: false, error: { code: 'WRITABLE_PACKAGE_REQUIRED', message: 'Choose another namespace.' } } };
    fireEvent.click(within(dialog).getByRole('button', { name: t('engine.packages.detail.duplicateGo', 'en-US') }));
    // An unrelated 422 carries the server's reason (the control for objectstack#44947 below).
    expect(await within(dialog).findByTestId('studio-package-menu-duplicate-refusal')).toHaveTextContent('Choose another namespace.');
    expect(within(dialog).getByTestId('pkg-detail-dup-id-input')).toHaveValue(`${OWN}-copy`);
    expect(within(dialog).queryByTestId('studio-package-menu-duplicate-outcome')).toBeNull();
    expect(listChanged).not.toHaveBeenCalled();
    window.removeEventListener('objectui:packages-changed', listChanged);
  });

  // objectstack#44947 — a taken copy ID is said in the reader's language: the
  // server answers `409` for a taken package id and `422 NAMESPACE_CONFLICT`
  // for a namespace another package holds; its English diagnostic is not shown.
  it.each([
    ['en-US', 422, 'NAMESPACE_CONFLICT'],
    ['zh-CN', 422, 'NAMESPACE_CONFLICT'],
    ['en-US', 409, 'CONFLICT'],
  ] as const)('%s: a duplicate refused with %s %s says the copy ID is taken, never the wire text', async (locale, status, code) => {
    localeFixture = locale;
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    await openMenu();
    fireEvent.click(menuItem('duplicate'));
    const dialog = await screen.findByTestId('studio-package-menu-duplicate-dialog');
    srv.refuseNextWrite = {
      status,
      body: { success: false, error: { code, message: 'Namespace conflict: namespace "sales" is already owned by package "com.other.sales".' } },
    };
    fireEvent.click(within(dialog).getByRole('button', { name: t('engine.packages.detail.duplicateGo', locale) }));
    const refusal = await within(dialog).findByTestId('studio-package-menu-duplicate-refusal');
    expect(refusal).toHaveTextContent(t('engine.studio.landing.dupIdTaken', locale));
    expect(refusal).toHaveTextContent(locale === 'zh-CN' ? '已被占用' : 'is already taken');
    expect(refusal).not.toHaveTextContent('Namespace conflict');
    expect(within(dialog).getByTestId('pkg-detail-dup-id-input')).toHaveValue(`${OWN}-copy`);
  });

  it('Edit package info opens the development face’s Edit dialog on the listed manifest', async () => {
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    await openMenu();
    fireEvent.click(menuItem('edit'));
    const dialog = await screen.findByRole('dialog', undefined, { timeout: 8000 });
    expect(within(dialog).getByRole('heading', { name: t('engine.packages.edit.title', 'en-US') })).toBeInTheDocument();
    expect(within(dialog).getByText(OWN)).toBeInTheDocument();
    expect(srv.writes).toEqual([]);
  });

  it('Manage in Setup… opens Setup → Packages on this package’s row', async () => {
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    await openMenu();
    fireEvent.click(menuItem('manage'));
    expect(await screen.findByTestId('elsewhere')).toHaveTextContent(setupPackagePath(OWN));
    expect(setupPackagePath(OWN)).toBe(`/apps/setup/component/developer/packages?face=admin&package=${OWN}`);
  });
});

// ---------------------------------------------------------------------------
// 5. One copy of each action
// ---------------------------------------------------------------------------

const HERE = dirname(fileURLToPath(import.meta.url));

describe('the menu and the overview page share one copy of each action (objectstack#37139, objectstack#37958, objectstack#37401)', () => {
  const menu = readFileSync(resolve(HERE, 'StudioPackageMenu.tsx'), 'utf8');
  // objectstack#37958 — Export and the revert are run by the overview page now.
  const overview = readFileSync(resolve(HERE, 'StudioPackageOverviewPage.tsx'), 'utf8');
  const page = readFileSync(resolve(HERE, '../metadata-admin/PackagesPage.tsx'), 'utf8');
  const shared: Array<[string, string]> = [
    ['revertPackage', overview],
    ['exportPackageFile', overview],
    ['DuplicatePackageForm', menu],
    ['EditPackageDialog', menu],
  ];

  // objectstack#37401 — the development face retired; Setup → Packages keeps
  // only the Edit dialog's re-export, and none of the actions.
  it.each(shared)('%s comes from packageActions in Studio', (name, studio) => {
    for (const source of [studio]) {
      const imported = source.match(/import \{([^}]*)\} from '(?:\.\.\/metadata-admin\/|\.\/)packageActions\.js';/)?.[1] ?? '';
      expect(imported.split(',').map((s) => s.trim())).toContain(name);
    }
  });

  it('no surface spells the revert door, nor the retired adopt door (objectstack#38150), itself, and Studio does not spell the export door', () => {
    for (const source of [menu, overview, page]) {
      // A request spelled in place: `${…}/revert` in a template literal.
      expect(source).not.toMatch(/\}\/revert`|\}\/adopt-orphans`/);
    }
    for (const source of [menu, overview]) expect(source).not.toMatch(/\}\/export`/);
  });

  it('the revert’s confirmation has one copy in Studio: the overview page’s, with none left in the menu', () => {
    expect(overview.match(/engine\.studio\.packageMenu\.revertTitle/g)).toHaveLength(1);
    expect(menu).not.toMatch(/revertTitle|revertPackage|exportPackageFile/);
  });

  it('Setup → Packages runs none of the retired development face’s actions (objectstack#37401)', () => {
    expect(page).not.toMatch(/\b(revertPackage|exportPackageFile|DuplicatePackageForm|duplicatePackage|publishPackageDrafts)\b/);
    expect(page).not.toMatch(/\}\/(publish|publish-drafts|discard-drafts)`/);
  });
});

// ---------------------------------------------------------------------------
// 6. Disable, Enable and Delete: drawn from the served verdicts
// ---------------------------------------------------------------------------

/** Let the handlers a click or an answer scheduled run before reading the screen. */
async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

/** The menu has asked the detail door about `id`, and the answer has been drawn. */
async function detailAnswered(id: string) {
  await waitFor(() => expect(srv.reads).toContain(`/api/v1/packages/${id}`), { timeout: 8000 });
  await settle();
}

describe('Disable, Enable and Delete are drawn from the package’s served verdicts (objectstack#41133)', () => {
  it.each(['en-US', 'zh-CN'] as const)('%s: a disabled authored package draws Enable in Disable’s place', async (locale) => {
    localeFixture = locale;
    srv.enabled[OWN] = false;
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    const content = await openMenu();
    await lifecycleRead();
    expect(drawnRows(content)).toEqual(['edit', 'duplicate', 'enable', 'delete', 'manage']);
    expect(menuItem('enable')).toHaveTextContent(locale === 'zh-CN' ? '启用' : 'Enable');
  });

  it('an installed marketplace package draws neither Disable nor Delete: uninstalling it stays Setup’s', async () => {
    renderAt(`/studio/${INSTALLED}/overview`);
    await settledOn('Vendor CRM');
    const content = await openMenu();
    await detailAnswered(INSTALLED);
    expect(drawnRows(content)).toEqual([...PLAIN_ROWS]);
    // The way to its row in Setup → Packages is still there.
    expect(isGreyed('manage')).toBe(false);
  });

  it('a module of an installed app (disableable, not writable) draws Disable and no Delete', async () => {
    srv.verdicts[INSTALLED] = { writable: false, disableable: true, uninstallable: false };
    renderAt(`/studio/${INSTALLED}/overview`);
    await settledOn('Vendor CRM');
    const content = await openMenu();
    await waitFor(() => expect(screen.getByTestId('studio-package-menu-disable')).toBeInTheDocument(), { timeout: 8000 });
    expect(drawnRows(content)).toEqual(['edit', 'duplicate', 'disable', 'manage']);
    expect(isGreyed('disable')).toBe(false);
  });

  it.each(['en-US', 'zh-CN'] as const)(
    '%s: [objectstack#40333] a writable package the platform keeps (never disabled or uninstalled) opens on the 平台固定 mark, Edit and Duplicate greyed, no Disable or Delete',
    async (locale) => {
      localeFixture = locale;
      srv.verdicts[OWN] = { writable: true, disableable: false, uninstallable: false };
      renderAt(`/studio/${OWN}/overview`);
      await settledOn('Sales');
      const content = await openMenu();
      const mark = await within(content).findByTestId('studio-package-menu-platform-fixed', undefined, { timeout: 8000 });
      expect(mark).toHaveTextContent(locale === 'zh-CN' ? '平台固定' : 'Platform-fixed');
      expect(drawnRows(content)).toEqual([...PLAIN_ROWS]);
      expect(isGreyed('edit')).toBe(true);
      expect(isGreyed('duplicate')).toBe(true);
      expect(screen.getByTestId('studio-package-menu-edit-reason')).toHaveTextContent(
        locale === 'zh-CN' ? '由平台保留' : 'The platform keeps this package',
      );
      expect(isGreyed('manage')).toBe(false);
    },
  );

  it('CONTROL: an authored package draws no 平台固定 mark', async () => {
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    const content = await openMenu();
    await lifecycleRead();
    expect(within(content).queryByTestId('studio-package-menu-platform-fixed')).toBeNull();
  });

  it('a detail row that carries no verdict draws none of the three', async () => {
    // The detail row is served, and silent on both verdicts: nothing is
    // inferred from the LIST row, which still says `writable: true`.
    srv.verdicts[OWN] = { writable: undefined, disableable: undefined, uninstallable: undefined };
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    const content = await openMenu();
    await detailAnswered(OWN);
    expect(drawnRows(content)).toEqual([...PLAIN_ROWS]);
  });

  it('a detail read that fails draws none of the three', async () => {
    delete srv.verdicts[OWN];
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    const content = await openMenu();
    await detailAnswered(OWN);
    expect(drawnRows(content)).toEqual([...PLAIN_ROWS]);
  });

  // The host draws no menu at all for a caller without `manage_metadata`
  // (case 3). The three rows ask the capability themselves too, so the menu
  // rendered on its own, over verdicts that offer all of them, draws none.
  function renderMenuAlone(perms: MePermissionsAuthenticatedResponse) {
    return render(
      <MePermissionsProvider initialPermissions={perms}>
        <MemoryRouter>
          <StudioPackageMenu
            packageId={OWN}
            packageName="Sales"
            writable
            locale="en-US"
            onRenamed={() => {}}
            beforeNavigate={() => true}
            navigate={() => {}}
          />
        </MemoryRouter>
      </MePermissionsProvider>,
    );
  }
  async function openMenuAlone(): Promise<HTMLElement> {
    fireEvent.pointerDown(await screen.findByTestId('studio-package-menu'), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    return screen.findByTestId('studio-package-menu-content');
  }

  it('a caller without manage_metadata is drawn none of the three, whatever the verdicts say', async () => {
    renderMenuAlone(STUDIO_ONLY);
    const content = await openMenuAlone();
    await detailAnswered(OWN);
    expect(drawnRows(content)).toEqual([...PLAIN_ROWS]);
  });

  it('CONTROL: the same menu over the same verdicts draws them for a manage_metadata holder', async () => {
    renderMenuAlone(AUTHOR);
    const content = await openMenuAlone();
    await lifecycleRead();
    expect(drawnRows(content)).toEqual([...AUTHORED_ROWS]);
  });

  // The console draws `/studio/*` OUTSIDE the session's permission provider:
  // only the set Studio's entry gate read is there (`StudioEntryPermissionsProvider`),
  // and the session's own answer, with nothing to read, fails open. The rows
  // ask the entry set, so a caller let in on `studio.access` alone is drawn none.
  function renderMenuAsTheConsoleDoes(entrySet: string[]) {
    return render(
      <StudioEntryPermissionsProvider value={entrySet}>
        <MemoryRouter>
          <StudioPackageMenu
            packageId={OWN}
            packageName="Sales"
            writable
            locale="en-US"
            onRenamed={() => {}}
            beforeNavigate={() => true}
            navigate={() => {}}
          />
        </MemoryRouter>
      </StudioEntryPermissionsProvider>,
    );
  }

  it('inside the console’s Studio gate, with no session provider: studio.access alone is drawn none of the three', async () => {
    renderMenuAsTheConsoleDoes(['studio.access']);
    const content = await openMenuAlone();
    await detailAnswered(OWN);
    expect(drawnRows(content)).toEqual([...PLAIN_ROWS]);
  });

  it('CONTROL: the same arrangement with manage_metadata in the entry set draws them', async () => {
    renderMenuAsTheConsoleDoes(['studio.access', 'manage_metadata']);
    const content = await openMenuAlone();
    await lifecycleRead();
    expect(drawnRows(content)).toEqual([...AUTHORED_ROWS]);
  });

  it('the one rule both surfaces ask: packageLifecycleOffers', () => {
    const none = { disable: false, enable: false, delete: false };
    expect(packageLifecycleOffers({ writable: true, disableable: true, uninstallable: true, enabled: true }, true)).toEqual({ disable: true, enable: false, delete: true });
    // A module of an installed app: disableable, never deletable.
    expect(packageLifecycleOffers({ writable: false, disableable: true, uninstallable: false, enabled: true }, true)).toEqual({ disable: true, enable: false, delete: false });
    // Enable has no writability gate; `status` reads disabled the way `enabled: false` does.
    expect(packageLifecycleOffers({ writable: false, disableable: false, enabled: false }, true)).toEqual({ disable: false, enable: true, delete: false });
    expect(packageLifecycleOffers({ writable: true, disableable: true, uninstallable: true, status: 'disabled' }, true)).toEqual({ disable: false, enable: true, delete: true });
    // objectstack#40333 — Delete reads `uninstallable`, never `writable`: the
    // organization customization package is writable and offers none of the three.
    expect(packageLifecycleOffers({ writable: true, disableable: false, uninstallable: false, enabled: true }, true)).toEqual(none);
    expect(packageLifecycleOffers({ writable: true, disableable: true, enabled: true }, true)).toEqual({ disable: true, enable: false, delete: false });
    // Only a served `true` offers: no verdict, nothing.
    expect(packageLifecycleOffers({ enabled: true }, true)).toEqual(none);
    expect(packageLifecycleOffers({ writable: 'yes', disableable: 1, enabled: true } as never, true)).toEqual(none);
    // No `manage_metadata`, or no row: nothing.
    expect(packageLifecycleOffers({ writable: true, disableable: true, enabled: true }, false)).toEqual(none);
    expect(packageLifecycleOffers({ writable: true, disableable: true, enabled: false }, false)).toEqual(none);
    expect(packageLifecycleOffers(null, true)).toEqual(none);
  });
});

// ---------------------------------------------------------------------------
// 7. Disable, then Enable
// ---------------------------------------------------------------------------

describe('Disable asks with Setup’s confirmation, and Studio stays on 概览 (objectstack#41133)', () => {
  const ACCESS_EXPORT = {
    id: OWN,
    name: OWN,
    version: '0.1.0',
    positions: [{ name: 'sales_rep', label: 'Sales rep' }],
    permissions: [{ name: 'sales_access', label: 'Sales access' }],
  };
  const chip = () => screen.getByTestId('studio-overview-chip-state');

  async function openDisable(): Promise<HTMLElement> {
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    await openMenu();
    await lifecycleRead();
    fireEvent.click(menuItem('disable'));
    return screen.findByTestId('pkg-detail-disable-dialog');
  }

  it.each(['en-US', 'zh-CN'] as const)('%s: the confirmation lists the access it takes, says the people could not be counted rather than 0, and states the unpublished drafts', async (locale) => {
    localeFixture = locale;
    srv.exports[OWN] = ACCESS_EXPORT;
    const dialog = await openDisable();
    expect(within(dialog).getByRole('heading')).toHaveTextContent(tFormat('engine.packages.detail.disableTitle', locale, { name: 'Sales' }));
    expect(await within(dialog).findByTestId('pkg-detail-disable-position-sales_rep')).toHaveTextContent('Sales rep');
    expect(within(dialog).getByTestId('pkg-detail-disable-permission-sales_access')).toHaveTextContent('Sales access');
    // No data source answers the holder count here: "could not count", never a number.
    const holders = within(dialog).getByTestId('pkg-detail-disable-access-holders');
    await waitFor(() => expect(holders).toHaveTextContent(t('engine.packages.detail.disableAccessHoldersUnknown', locale)));
    expect(holders.textContent).not.toMatch(/\d/);
    // The package's one unpublished draft is said before the disable (Studio's line).
    expect(await within(dialog).findByTestId('pkg-detail-disable-drafts')).toHaveTextContent(
      tFormat('engine.packages.detail.disableDraftsOne', locale, { count: 1 }),
    );
    // Opening the confirmation sends nothing.
    expect(srv.writes).toEqual([]);
  });

  it('two unpublished drafts are counted; none draws no drafts line', async () => {
    srv.drafts = [{ type: 'object', name: 'sales_lead' }, { type: 'view', name: 'sales_lead_list' }];
    const dialog = await openDisable();
    expect(await within(dialog).findByTestId('pkg-detail-disable-drafts')).toHaveTextContent(
      tFormat('engine.packages.detail.disableDraftsOther', 'en-US', { count: 2 }),
    );
    cleanup();

    srv.drafts = [];
    const second = await openDisable();
    await within(second).findByTestId('pkg-detail-disable-may-refuse');
    await settle();
    expect(within(second).queryByTestId('pkg-detail-disable-drafts')).toBeNull();
  });

  it('Cancel sends nothing and leaves the package enabled', async () => {
    const dialog = await openDisable();
    fireEvent.click(within(dialog).getByTestId('pkg-detail-disable-cancel'));
    await waitFor(() => expect(screen.queryByTestId('pkg-detail-disable-dialog')).toBeNull());
    await settle();
    expect(srv.writes).toEqual([]);
    expect(chip()).toHaveAttribute('data-enabled', 'true');
  });

  it.each(['en-US', 'zh-CN'] as const)('%s: Confirm sends the one disable; 概览 then reads disabled and the menu offers Enable, which runs at once', async (locale) => {
    localeFixture = locale;
    const dialog = await openDisable();
    expect(chip()).toHaveAttribute('data-enabled', 'true');
    fireEvent.click(within(dialog).getByTestId('pkg-detail-disable-confirm'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(t('engine.packages.detail.disabled', locale)));
    expect(srv.writes).toEqual([{ method: 'PATCH', path: `/api/v1/packages/${OWN}/disable`, body: null }]);
    // Studio stays on the package's overview, which shows the disabled state.
    expect(screen.queryByTestId('elsewhere')).toBeNull();
    await waitFor(() => expect(chip()).toHaveAttribute('data-enabled', 'false'), { timeout: 8000 });
    expect(chip()).toHaveTextContent(t('engine.studio.overview.chip.disabled', locale));

    const content = await openMenu();
    await waitFor(() => expect(screen.getByTestId('studio-package-menu-enable')).toBeInTheDocument(), { timeout: 8000 });
    expect(drawnRows(content)).toEqual(['edit', 'duplicate', 'enable', 'delete', 'manage']);

    // Enable asks nothing: one request, and the page reads enabled again.
    fireEvent.click(menuItem('enable'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(t('engine.packages.detail.enabled', locale)));
    expect(screen.queryByTestId('pkg-detail-disable-dialog')).toBeNull();
    expect(srv.writes.map((w) => `${w.method} ${w.path}`)).toEqual([
      `PATCH /api/v1/packages/${OWN}/disable`,
      `PATCH /api/v1/packages/${OWN}/enable`,
    ]);
    await waitFor(() => expect(chip()).toHaveAttribute('data-enabled', 'true'), { timeout: 8000 });
    expect(screen.queryByTestId('elsewhere')).toBeNull();
  });

  it('a disable refused while a validation rule reads the package’s field is shown whole, and the package stays enabled', async () => {
    const sentence =
      'Cannot disable com.example.sales: an active validation rule reads a field it adds.\n- com.example.ops · ops_ticket · needs_lead\nSwitch the rule off, or keep the package enabled.';
    const dialog = await openDisable();
    srv.refuseNextWrite = {
      status: 409,
      body: { success: false, error: { code: 'PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE', message: sentence } },
    };
    fireEvent.click(within(dialog).getByTestId('pkg-detail-disable-confirm'));
    // The console's heading, and under it the server's sentence whole: the
    // rule it names and the remedy after it, line breaks kept.
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        t('engine.packages.detail.disableRestricted', 'en-US'),
        expect.objectContaining({
          description: expect.stringContaining(sentence),
          classNames: { description: 'whitespace-pre-line' },
        }),
      ),
    );
    expect(toast.success).not.toHaveBeenCalled();
    await settle();
    expect(chip()).toHaveAttribute('data-enabled', 'true');
    expect(screen.queryByTestId('elsewhere')).toBeNull();
  });
});

describe('Disable and Enable re-read what the server serves of the package (objectstack#43593)', () => {
  beforeEach(() => {
    // `action` is an advanced type: the menu lists it only where the package holds one.
    srv.items = { app: ['sales_app'], flow: ['sales_flow_a', 'sales_flow_b'], action: ['sales_act'] };
  });

  /** The four places Studio draws from what is served of the package. */
  const drawn = () => ({
    flows: screen.queryByTestId('studio-menu-count-type:flow')?.textContent ?? null,
    advancedType: screen.queryByTestId('studio-menu-entry-type:action') !== null,
    openApp: screen.queryByTestId('studio-overview-open-app')?.textContent ?? null,
    pending: screen.queryByTestId('studio-menu-overview-pending')?.textContent ?? null,
  });
  const IN_SERVICE = { flows: '2', advancedType: true, openApp: 'Sales app', pending: '1' };
  const NOTHING_SERVED = { flows: null, advancedType: false, openApp: null, pending: null };
  const shows = (what: typeof IN_SERVICE | typeof NOTHING_SERVED) =>
    waitFor(() => expect(drawn()).toEqual(what), { timeout: 8000 });

  async function enable() {
    await openMenu();
    fireEvent.click(await screen.findByTestId('studio-package-menu-enable', undefined, { timeout: 8000 }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(t('engine.packages.detail.enabled', 'en-US')));
  }

  it('Disable takes the counts, the types, Open app and the pending count away; Enable brings all four back', async () => {
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    await shows(IN_SERVICE);

    await openMenu();
    await lifecycleRead();
    fireEvent.click(menuItem('disable'));
    fireEvent.click(within(await screen.findByTestId('pkg-detail-disable-dialog')).getByTestId('pkg-detail-disable-confirm'));
    await shows(NOTHING_SERVED);

    await enable();
    await shows(IN_SERVICE);
  });

  it('a page read while the package was disabled shows all four after Enable, with no reload', async () => {
    srv.enabled[OWN] = false;
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    await waitFor(() => expect(srv.reads).toContain('/api/v1/meta/diagnostics'), { timeout: 8000 });
    await settle();
    await shows(NOTHING_SERVED);

    await enable();
    await shows(IN_SERVICE);
  });
});

// ---------------------------------------------------------------------------
// 8. Delete
// ---------------------------------------------------------------------------

describe('Delete asks with Setup’s confirmation, and Studio leaves for its entry (objectstack#41133)', () => {
  async function openDelete(): Promise<HTMLElement> {
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    await openMenu();
    await lifecycleRead();
    fireEvent.click(menuItem('delete'));
    return screen.findByTestId('pkg-detail-delete-dialog');
  }
  const typeName = (dialog: HTMLElement, value: string) =>
    fireEvent.change(within(dialog).getByTestId('pkg-detail-delete-name-input'), { target: { value } });

  it('the confirmation has no default mode, states the drafts that go, and arms only on a mode and the typed name; Cancel sends nothing', async () => {
    const dialog = await openDelete();
    const confirm = within(dialog).getByTestId('pkg-detail-delete-confirm');
    expect(within(dialog).getByTestId('pkg-detail-delete-mode-structure')).toHaveAttribute('aria-checked', 'false');
    expect(within(dialog).getByTestId('pkg-detail-delete-mode-all')).toHaveAttribute('aria-checked', 'false');
    expect(confirm).toBeDisabled();
    expect(await within(dialog).findByTestId('pkg-detail-delete-drafts')).toHaveTextContent(
      tFormat('engine.packages.detail.deleteDraftsOne', 'en-US', { count: 1 }),
    );
    // The name alone does not arm it, and the id is not the name.
    typeName(dialog, 'Sales');
    expect(confirm).toBeDisabled();
    fireEvent.click(within(dialog).getByTestId('pkg-detail-delete-mode-all'));
    typeName(dialog, OWN);
    expect(confirm).toBeDisabled();
    typeName(dialog, 'Sales');
    expect(confirm).not.toBeDisabled();

    fireEvent.click(within(dialog).getByTestId('pkg-detail-delete-cancel'));
    await waitFor(() => expect(screen.queryByTestId('pkg-detail-delete-dialog')).toBeNull());
    await settle();
    expect(srv.writes).toEqual([]);
    expect(screen.queryByTestId('elsewhere')).toBeNull();
  });

  it.each([
    ['structure', '?keepData=true'],
    ['all', ''],
  ] as const)('%s: sends the one delete, says so, and lands on Studio’s entry', async (mode, query) => {
    const dialog = await openDelete();
    fireEvent.click(within(dialog).getByTestId(`pkg-detail-delete-mode-${mode}`));
    typeName(dialog, 'Sales');
    fireEvent.click(within(dialog).getByTestId('pkg-detail-delete-confirm'));
    // `/studio` opens the package the person was last in that is still listed,
    // else the list of packages (`StudioEntryRedirect`).
    const landed = await screen.findByTestId('elsewhere', undefined, { timeout: 8000 });
    expect(landed.textContent).toBe(STUDIO_ROOT_PATH);
    expect(STUDIO_ROOT_PATH).toBe('/studio');
    expect(srv.writes).toEqual([{ method: 'DELETE', path: `/api/v1/packages/${OWN}${query}`, body: null }]);
    expect(toast.success).toHaveBeenCalledWith(tFormat('engine.studio.packageMenu.deleted', 'en-US', { name: 'Sales' }));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('says under the deleted line what the uninstall leaves to know', async () => {
    const dialog = await openDelete();
    fireEvent.click(within(dialog).getByTestId('pkg-detail-delete-mode-structure'));
    typeName(dialog, 'Sales');
    const finding = { rule: 'sync-records-left-shared', path: '', where: 'job "pull_orders"', message: 'for the developer', hint: '', severity: 'info' };
    srv.refuseNextWrite = { status: 200, body: { success: true, data: { advisories: [{ ...finding, userMessage: 'The records stay.' }, finding] } } };
    fireEvent.click(within(dialog).getByTestId('pkg-detail-delete-confirm'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(
      tFormat('engine.studio.packageMenu.deleted', 'en-US', { name: 'Sales' }),
      expect.objectContaining({ description: 'The records stay.\nfor the developer' }),
    ));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('a table the uninstall could not drop is a warning that stays, not a success', async () => {
    const dialog = await openDelete();
    fireEvent.click(within(dialog).getByTestId('pkg-detail-delete-mode-all'));
    typeName(dialog, 'Sales');
    srv.refuseNextWrite = { status: 200, body: { success: true, data: { advisories: [
      { rule: 'object-storage-left', path: '', where: 'object "crm_note"', message: 'for the developer', hint: '', severity: 'warning', userMessage: 'The table stays.' },
    ] } } };
    fireEvent.click(within(dialog).getByTestId('pkg-detail-delete-confirm'));
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(
      tFormat('engine.studio.packageMenu.deleted', 'en-US', { name: 'Sales' }),
      expect.objectContaining({ description: 'The table stays.', duration: Infinity }),
    ));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('a delete the server refuses closes the confirmation, shows the refusal, and Studio stays on the package', async () => {
    const dialog = await openDelete();
    fireEvent.click(within(dialog).getByTestId('pkg-detail-delete-mode-structure'));
    typeName(dialog, 'Sales');
    srv.refuseNextWrite = {
      status: 403,
      body: { success: false, error: { code: 'WRITABLE_PACKAGE_REQUIRED', message: 'This package is read-only in this environment.' } },
    };
    fireEvent.click(within(dialog).getByTestId('pkg-detail-delete-confirm'));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('This package is read-only in this environment.')),
    );
    await waitFor(() => expect(screen.queryByTestId('pkg-detail-delete-dialog')).toBeNull());
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.queryByTestId('elsewhere')).toBeNull();
    expect(screen.getByTestId('studio-package-overview')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// 9. One component for Setup → Packages and Studio
// ---------------------------------------------------------------------------

describe('Setup → Packages and Studio render the same two confirmations (objectstack#41133)', () => {
  const SETUP_ROW: InstalledPackageRow = {
    manifest: { id: OWN, name: 'Sales', version: '0.1.0', type: 'app' },
    enabled: true,
    status: 'installed',
    source: 'authored',
    writable: true,
    disableable: true,
    uninstallable: true,
  };
  function renderSetupSheet() {
    return render(
      <MePermissionsProvider initialPermissions={AUTHOR}>
        <MemoryRouter>
          <PackageDetailSheet pkg={SETUP_ROW} open onOpenChange={() => {}} onChanged={() => {}} />
        </MemoryRouter>
      </MePermissionsProvider>,
    );
  }
  /** Every part a dialog draws, by its test id, in document order. */
  const parts = (dialog: HTMLElement) =>
    [...dialog.querySelectorAll('[data-testid]')].map((n) => n.getAttribute('data-testid'));
  /** The props a surface handed the (spied) component on its last render. */
  const lastProps = <P,>(component: (props: P) => unknown): P => {
    const calls = vi.mocked(component).mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    return calls[calls.length - 1][0];
  };

  it('the Disable confirmation: one component, the same dialog, and only Studio states the drafts', async () => {
    // Setup → Packages' detail sheet.
    renderSetupSheet();
    expect(lastProps(DisablePackageDialog)).toMatchObject({ packageId: OWN, displayName: 'Sales', open: false });
    expect(lastProps(DisablePackageDialog).statesDrafts).toBeUndefined();
    fireEvent.click(await screen.findByRole('button', { name: t('engine.packages.detail.disable', 'en-US') }));
    const setupDialog = await screen.findByTestId('pkg-detail-disable-dialog');
    await within(setupDialog).findByTestId('pkg-detail-disable-may-refuse');
    await settle();
    const setupParts = parts(setupDialog);
    const setupTitle = within(setupDialog).getByRole('heading').textContent;
    // Setup's confirmation is as it was: it does not read, or state, the drafts.
    expect(setupParts).not.toContain('pkg-detail-disable-drafts');
    expect(srv.reads).not.toContain('/api/v1/meta/_drafts');
    expect(lastProps(DisablePackageDialog)).toMatchObject({ packageId: OWN, open: true });
    cleanup();
    vi.mocked(DisablePackageDialog).mockClear();

    // Studio's menu: the same function, called by another surface.
    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    await openMenu();
    await lifecycleRead();
    expect(lastProps(DisablePackageDialog)).toMatchObject({ packageId: OWN, displayName: 'Sales', open: false, statesDrafts: true });
    fireEvent.click(menuItem('disable'));
    const studioDialog = await screen.findByTestId('pkg-detail-disable-dialog');
    await within(studioDialog).findByTestId('pkg-detail-disable-drafts');
    expect(within(studioDialog).getByRole('heading').textContent).toBe(setupTitle);
    expect(parts(studioDialog).filter((id) => id !== 'pkg-detail-disable-drafts')).toEqual(setupParts);
  });

  it('the Delete confirmation: one component, the same dialog part for part', async () => {
    renderSetupSheet();
    expect(lastProps(DeletePackageDialog)).toMatchObject({ packageId: OWN, displayName: 'Sales', open: false, deleting: false });
    fireEvent.click(await screen.findByRole('button', { name: t('engine.packages.detail.deletePackage', 'en-US') }));
    const setupDialog = await screen.findByTestId('pkg-detail-delete-dialog');
    await within(setupDialog).findByTestId('pkg-detail-delete-drafts');
    const setupParts = parts(setupDialog);
    const setupTitle = within(setupDialog).getByRole('heading').textContent;
    cleanup();
    vi.mocked(DeletePackageDialog).mockClear();

    renderAt(`/studio/${OWN}/overview`);
    await settledOn('Sales');
    await openMenu();
    await lifecycleRead();
    expect(lastProps(DeletePackageDialog)).toMatchObject({ packageId: OWN, displayName: 'Sales', open: false, deleting: false });
    fireEvent.click(menuItem('delete'));
    const studioDialog = await screen.findByTestId('pkg-detail-delete-dialog');
    await within(studioDialog).findByTestId('pkg-detail-delete-drafts');
    expect(within(studioDialog).getByRole('heading').textContent).toBe(setupTitle);
    expect(parts(studioDialog)).toEqual(setupParts);
  });

  it('the confirmations, the requests and the offer rule are written once, in packageActions.tsx', () => {
    const adminDir = resolve(HERE, '../metadata-admin');
    const sources = [HERE, adminDir].flatMap((dir) =>
      readdirSync(dir)
        .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
        .map((file) => ({ file, text: readFileSync(resolve(dir, file), 'utf8') })),
    );
    // Each dialog's root is spelled in exactly one source file of the two trees.
    for (const id of ['pkg-detail-disable-dialog', 'pkg-detail-delete-dialog']) {
      expect(sources.filter((source) => source.text.includes(id)).map((source) => source.file), id).toEqual(['packageActions.tsx']);
    }
    const menu = readFileSync(resolve(HERE, 'StudioPackageMenu.tsx'), 'utf8');
    const page = readFileSync(resolve(adminDir, 'PackagesPage.tsx'), 'utf8');
    for (const source of [menu, page]) {
      const imported = source.match(/import \{([^}]*)\} from '(?:\.\.\/metadata-admin\/|\.\/)packageActions\.js';/)?.[1] ?? '';
      const names = imported.split(',').map((name) => name.trim());
      for (const name of ['DisablePackageDialog', 'DeletePackageDialog', 'setPackageEnabled', 'deletePackage', 'packageLifecycleOffers']) {
        expect(names, name).toContain(name);
      }
      // Neither surface spells a lifecycle door, or draws a confirmation of its own.
      expect(source).not.toMatch(/\/(enable|disable)['`]|method: 'DELETE'|keepData|AlertDialog/);
    }
  });
});
