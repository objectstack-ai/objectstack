// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37454 — 概览 Overview, the open package's own page (ADR-0084,
 * amended 2026-11-26), in its thin build:
 *
 *  1. The header: the package's name, a 系统自带 (with a lock) or 可写 chip from
 *     the server's writable verdict, a 使用中 or 已停用 chip from the row's
 *     `enabled`, the description, and the ⋯ package menu — moved here from
 *     the top bar, which no longer draws it.
 *  2. 信息 Info: the business fields, read-only, with id, namespace and type
 *     folded away.
 *  3. 待发布 Pending: the changes panel drawn in place, wired exactly as the
 *     top bar's review sheet is — the same publish, the same drafts, the same
 *     entry notes, the same read-only gate. (What a publish from it says is
 *     pinned through both doors in `StudioDesignSurface.publishCount-11807`.)
 *  4. A read-only package keeps its posture: 系统自带 with a lock, no Publish
 *     from either door.
 *  5. The overview's branch order: an unknown package lands on the surface's
 *     not-found state, not on an overview; the retired package-less scope's
 *     `~org/overview` redirects to the Loose list of flows; inside the page, the row read's
 *     loading state (announced) comes before its failure, which comes before
 *     the fields.
 *
 * objectstack#37958 — the full page (ADR-0084, amended 2026-11-28), pinned in
 * its own blocks at the end of this file:
 *
 *  6. Export is a button of the header; the ⋯ menu holds neither it nor the
 *     revert.
 *  7. 发布历史 Publish history: the package's publishes, newest first, and
 *     "Revert to last publish" with its confirmation; a list and that one
 *     revert, no revert per entry.
 *  8. A read-only package with a `<base>.custom` pair: Export, the history and
 *     the revert all act on the pair, the package Pending and Publish act on.
 *     The revert is greyed only where nothing can be published or nothing is
 *     pending.
 *  9. objectstack#37687 — where nothing can be published, the Pending tab says
 *     why in words and as its accessible description, and the greyed revert
 *     names its reason the same way.
 *
 * The REAL `StudioDesignSurface`, metadata client and permission provider over
 * a fetch stub serving the package list, the package's drafts, its publishes
 * and its export and revert doors, recording every request to a package door.
 * `DraftChangesPanel` is a probe recording each mount's props, so the two
 * doors' wiring is compared prop by prop; the panel's embedded drawing has its
 * own pins (`../../preview/__tests__/DraftChangesPanel.posture-12517.test.tsx`).
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
// The surface's reach loads `@objectstack/lint` lazily; pay that load during
// collection, not inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';
// The reach also holds a lazy `@objectstack/metadata-core` load (a tool binding's
// fields); it is paid at collection as well.
import '@objectstack/metadata-core';
// The surface mounts the command palette, which reaches the record preview's
// `lazy()` detail entry: its first load is paid at collection too.
import '@object-ui/plugin-detail';
import { setDisplayTimeZone } from '@object-ui/core';
import { PackageExportManifestSchema } from '@objectstack/spec/api';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
await loadStudioCatalogue('zh');

let localeFixture: 'en-US' | 'zh-CN' = 'en-US';
vi.mock('../metadata-admin/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => localeFixture,
}));
// One adapter per case, held as a host holds one: the directory read that
// names a publish's actor keys its answers by the adapter's identity. A case
// that names actors gives it a `find`.
let adapterFixture: { find?: (object: string, query: unknown) => Promise<unknown> } = {};
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useAdapter: () => adapterFixture };
});
vi.mock('sonner', () => ({
  toast: { warning: vi.fn(), error: vi.fn(), success: vi.fn(), info: vi.fn(), message: vi.fn(), dismiss: vi.fn() },
  Toaster: () => null,
}));
vi.mock('../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
// objectstack#39472 — whether the customization door is walled off for this caller; open unless a case says so.
let walledFixture = false;
vi.mock('./customizeOverride', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCustomizeDoorWalled: () => walledFixture,
}));
vi.mock('../metadata-admin/AccessExplainPanel', () => ({ AccessExplainPanel: () => null }));
// objectstack#41119 — whether the runtime config reported a code-project deployment; off unless a case says so.
let codeProjectFixture = false;
vi.mock('../../runtime-config', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isCodeProjectRuntime: () => codeProjectFixture,
}));

/** Each mounted panel's latest props: the top bar's sheet, and the Pending tab's (`embedded`). */
const panels: { sheet: Record<string, unknown> | null; embedded: Record<string, unknown> | null } = { sheet: null, embedded: null };
vi.mock('../../preview/DraftChangesPanel', () => ({
  DraftChangesPanel: (props: Record<string, unknown>) => {
    if (props.embedded) panels.embedded = props;
    else panels.sheet = props;
    return props.embedded ? <div data-testid="pending-panel-probe" /> : null;
  },
}));

import { toast } from 'sonner';
import { StudioDesignSurface } from './StudioDesignSurface';
// Pay the source's dynamic loads during collection, never inside a clocked case (check:test-source-alias).
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import { StudioPillarRedirect } from './StudioPillarRedirect';
import { t, tFormat } from '../metadata-admin/i18n';
import { LEFT_OUT_WHY_KEYS } from '../metadata-admin/packageActions';
import { formatChangedAt } from '../metadata-admin/listChangedAt';
import { STUDIO_PACKAGE_MENU_ITEMS } from './StudioPackageMenu';
import { StudioPackageOverviewPage, type StudioPackageOverviewPageProps } from './StudioPackageOverviewPage';
import { retiredOrgScopeTarget } from './studioOrgScopeRetired';
import { StudioEntryPermissionsProvider } from './studioEntryPermissions';

const OWN = 'com.example.sales';
const INSTALLED = 'com.vendor.crm';
/** The installed package's paired customization package, listed only by the cases that say so. */
const PAIR = 'com.vendor.crm.custom';
const PAUSED = 'com.example.paused';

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

const PACKAGE_LIST = {
  success: true,
  data: [
    {
      manifest: { id: OWN, name: 'Sales', namespace: 'sales', version: '0.1.0', type: 'app', description: 'Pipeline and orders' },
      writable: true,
      enabled: true,
      source: 'authored',
    },
    {
      manifest: { id: INSTALLED, name: 'Vendor CRM', namespace: 'vcrm', version: '2.0.0', type: 'app' },
      writable: false,
      enabled: true,
      source: 'marketplace',
    },
    {
      manifest: { id: PAUSED, name: 'Paused', namespace: 'paused', version: '1.0.0', type: 'module' },
      writable: true,
      enabled: false,
      source: 'authored',
    },
  ],
};

/** The pair's listed row: a read-only base has a pair once this is served. */
const PAIR_ROW = {
  manifest: { id: PAIR, name: 'Vendor CRM customizations', namespace: 'vcrm_custom', version: '0.0.1', type: 'module' },
  writable: true,
  enabled: true,
  source: 'authored',
};

/** Each package's pending drafts. */
let drafts: Record<string, Array<{ type: string; name: string }>> = {};
/** The rows `GET /api/v1/packages` serves. */
let listed: unknown[] = PACKAGE_LIST.data;
/** Each package's publishes, newest first; a function answers the request itself. */
let commits: Record<string, unknown[] | (() => Response)> = {};
/** Every request to a package door (`/api/v1/packages/<id>/…`), in order: `METHOD path`. */
let doors: string[] = [];
/** What an export answers beside the package's id and version; a function answers the request itself. */
let exported: Record<string, unknown> | (() => Response) = {};

beforeEach(() => {
  localeFixture = 'en-US';
  walledFixture = false;
  codeProjectFixture = false;
  adapterFixture = {};
  panels.sheet = null;
  panels.embedded = null;
  drafts = { [OWN]: [{ type: 'object', name: 'sales_lead' }, { type: 'flow', name: 'notify' }] };
  listed = PACKAGE_LIST.data;
  commits = {};
  doors = [];
  exported = {};
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost');
      const path = url.pathname;
      const method = (init?.method ?? 'GET').toUpperCase();
      if (path === '/api/v1/packages' || path === '/api/v1/packages/summary') return json({ success: true, data: listed });
      // objectstack#41133 — the detail door: the listed row with the disable
      // door's verdict beside it (`true` for a writable package). The ⋯ menu
      // draws Disable, Enable and Delete from this answer.
      const detail = /^\/api\/v1\/packages\/([^/]+)$/.exec(path);
      if (detail && method === 'GET') {
        const row = (listed as Array<{ manifest: { id: string }; writable?: boolean }>).find(
          (r) => r.manifest.id === decodeURIComponent(detail[1]),
        );
        return row
          ? json({ success: true, data: { ...row, disableable: row.writable === true, uninstallable: row.writable === true } })
          : json({ success: false, error: { code: 'not_found', message: 'Package not found' } }, 404);
      }
      const door = /^\/api\/v1\/packages\/([^/]+)\/(commits|export|revert)$/.exec(path);
      if (door) {
        const [, id, verb] = door;
        doors.push(`${method} ${path}`);
        if (verb === 'commits') {
          const served = commits[id] ?? [];
          return typeof served === 'function' ? served() : json({ success: true, data: { commits: served } });
        }
        if (verb === 'export') {
          return typeof exported === 'function'
            ? exported()
            : json({ success: true, data: { id, name: id, version: '1.0.0', ...exported } });
        }
        // A revert drops the package's pending drafts.
        drafts = { ...drafts, [id]: [] };
        return json({ success: true, data: { success: true } });
      }
      if (path === '/api/v1/meta/_drafts') return json({ drafts: drafts[url.searchParams.get('package') ?? ''] ?? [] });
      if (path.endsWith('/layers')) return json({ code: null, overlay: null, overlayScope: null, effective: null });
      if (/^\/api\/v1\/meta\/[^/]+\/[^/]+$/.test(path)) return json({}, 404);
      return json([]);
    }) as unknown as typeof fetch,
  );
  // Export downloads a file: the browser half is stubbed, the request is real.
  URL.createObjectURL = vi.fn(() => 'blob:export');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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

function Where() {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
}

function renderAt(entry: string, perms = AUTHOR) {
  return render(
    <MePermissionsProvider initialPermissions={perms}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
          <Route
            path="/studio/:packageId/:tab"
            element={
              <>
                <StudioPillarRedirect>
                  <StudioDesignSurface />
                </StudioPillarRedirect>
                <Where />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </MePermissionsProvider>,
  );
}

const overviewHeader = () => screen.getByTestId('studio-package-overview-header');
/** objectstack#37456 — the top bar is gone; the left column's top rows stand where it was. */
const topLeft = () => screen.getByTestId('studio-top-left');

/** The overview has read its row: the Info card lists its fields. */
async function overviewRead(name: string) {
  await waitFor(() => expect(screen.getByTestId('studio-overview-field-name')).toHaveTextContent(name), { timeout: 8000 });
}

// ---------------------------------------------------------------------------
// 1. The header
// ---------------------------------------------------------------------------

describe('the overview header: name, two chips, the description, and the ⋯ menu (objectstack#37454)', () => {
  it.each(['en-US', 'zh-CN'] as const)('%s: a writable package in use', async (locale) => {
    localeFixture = locale;
    renderAt(`/studio/${OWN}/overview`);
    await overviewRead('Sales');
    const header = overviewHeader();
    expect(within(header).getByTestId('studio-overview-title')).toHaveTextContent('Sales');
    await waitFor(() => expect(within(header).getByTestId('studio-overview-chip-access')).toHaveAttribute('data-writable', 'true'));
    expect(within(header).getByTestId('studio-overview-chip-access')).toHaveTextContent(
      t('engine.studio.overview.chip.writable', locale),
    );
    expect(within(header).getByTestId('studio-overview-chip-state')).toHaveTextContent(t('engine.studio.overview.chip.enabled', locale));
    expect(within(header).getByTestId('studio-overview-description')).toHaveTextContent('Pipeline and orders');
    if (locale === 'zh-CN') {
      expect(within(header).getByTestId('studio-overview-chip-access')).toHaveTextContent('可写');
      expect(within(header).getByTestId('studio-overview-chip-state')).toHaveTextContent('使用中');
    }
  });

  it.each(['en-US', 'zh-CN'] as const)('%s: a read-only package reads 系统自带, with a lock', async (locale) => {
    localeFixture = locale;
    renderAt(`/studio/${INSTALLED}/overview`);
    await overviewRead('Vendor CRM');
    await waitFor(() => expect(within(overviewHeader()).getByTestId('studio-overview-chip-access')).toHaveAttribute('data-writable', 'false'));
    const chip = within(overviewHeader()).getByTestId('studio-overview-chip-access');
    expect(chip).toHaveTextContent(t('engine.studio.overview.chip.readOnly', locale));
    expect(chip.querySelector('svg')).not.toBeNull();
    // objectstack#39472 — an installed package Studio customizes: its edits are saved as this environment's customization.
    expect(chip).toHaveAttribute('title', t('engine.studio.pkg.customizableHint', locale));
    if (locale === 'zh-CN') expect(chip).toHaveTextContent('系统自带');
  });

  it('a disabled package reads 已停用; CONTROL: the writable chip is unchanged', async () => {
    localeFixture = 'zh-CN';
    renderAt(`/studio/${PAUSED}/overview`);
    await overviewRead('Paused');
    expect(within(overviewHeader()).getByTestId('studio-overview-chip-state')).toHaveTextContent('已停用');
    await waitFor(() => expect(within(overviewHeader()).getByTestId('studio-overview-chip-access')).toHaveTextContent('可写'));
  });

  it('the ⋯ menu is in the header with its rows; the left column draws none', async () => {
    renderAt(`/studio/${OWN}/overview`);
    await overviewRead('Sales');
    const trigger = await within(overviewHeader()).findByTestId('studio-package-menu', undefined, { timeout: 8000 });
    expect(within(topLeft()).queryByTestId('studio-package-menu')).toBeNull();
    expect(screen.getAllByTestId('studio-package-menu')).toHaveLength(1);
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    const content = await screen.findByTestId('studio-package-menu-content');
    // objectstack#41133 — an enabled, authored package draws every row but
    // Enable; the rows and what each does are pinned in the menu's own file.
    await waitFor(() => expect(within(content).getByTestId('studio-package-menu-delete')).toBeInTheDocument(), { timeout: 8000 });
    expect(within(content).getAllByRole('menuitem').map((i) => i.getAttribute('data-testid'))).toEqual(
      STUDIO_PACKAGE_MENU_ITEMS.filter((id) => id !== 'enable').map((id) => `studio-package-menu-${id}`),
    );
  });

  it('the state chip follows the package list when it is announced changed (objectstack#41133)', async () => {
    renderAt(`/studio/${OWN}/overview`);
    await overviewRead('Sales');
    const chip = () => within(overviewHeader()).getByTestId('studio-overview-chip-state');
    expect(chip()).toHaveAttribute('data-enabled', 'true');
    // The package is disabled elsewhere (the ⋯ menu's Disable announces it).
    listed = PACKAGE_LIST.data.map((row) => (row.manifest.id === OWN ? { ...row, enabled: false } : row));
    window.dispatchEvent(new CustomEvent('objectui:packages-changed'));
    await waitFor(() => expect(chip()).toHaveAttribute('data-enabled', 'false'), { timeout: 8000 });
    expect(chip()).toHaveTextContent('Disabled');
    // Still the same page: the row stayed on screen through the re-read.
    expect(within(overviewHeader()).getByTestId('studio-overview-title')).toHaveTextContent('Sales');
  });

  it('CONTROL: no ⋯ for a user without manage_metadata; the header is still drawn', async () => {
    renderAt(`/studio/${OWN}/overview`, STUDIO_ONLY);
    await overviewRead('Sales');
    expect(within(overviewHeader()).queryByTestId('studio-package-menu')).toBeNull();
    expect(within(overviewHeader()).getByTestId('studio-overview-title')).toHaveTextContent('Sales');
  });
});

// ---------------------------------------------------------------------------
// 2. 信息 Info
// ---------------------------------------------------------------------------

describe('the Info tab: business fields, technical ones folded away (objectstack#37454)', () => {
  it.each(['en-US', 'zh-CN'] as const)('%s: name, description, source and version; id, namespace and type folded', async (locale) => {
    localeFixture = locale;
    renderAt(`/studio/${OWN}/overview`);
    await overviewRead('Sales');
    expect(screen.getByTestId('studio-package-overview')).toHaveAttribute('data-tab', 'info');
    expect(screen.getByTestId('studio-overview-field-description')).toHaveTextContent('Pipeline and orders');
    expect(screen.getByTestId('studio-overview-field-source')).toHaveTextContent(t('engine.packages.source.authored', locale));
    expect(screen.getByTestId('studio-overview-field-version')).toHaveTextContent('0.1.0');
    const technical = screen.getByTestId('studio-overview-technical') as HTMLDetailsElement;
    expect(technical.tagName).toBe('DETAILS');
    expect(technical.open).toBe(false);
    expect(within(technical).getByTestId('studio-overview-field-id')).toHaveTextContent(OWN);
    expect(within(technical).getByTestId('studio-overview-field-namespace')).toHaveTextContent('sales');
    expect(within(technical).getByTestId('studio-overview-field-type')).toHaveTextContent('app');
    // Read-only: the Info tab offers nothing to type into.
    expect(within(screen.getByTestId('studio-overview-info')).queryAllByRole('textbox')).toEqual([]);
  });

  it('a read-only package says so beside its source', async () => {
    renderAt(`/studio/${INSTALLED}/overview`);
    await overviewRead('Vendor CRM');
    await waitFor(() =>
      expect(screen.getByTestId('studio-overview-field-source')).toHaveTextContent(
        tFormat('engine.studio.overview.readOnlySource', 'en-US', { source: t('engine.packages.source.marketplace', 'en-US') }),
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// 3. 待发布 Pending
// ---------------------------------------------------------------------------

describe('the Pending tab: the changes panel in place, wired as the top bar’s (objectstack#37454)', () => {
  it('the tab carries the pending count, and opening it puts `?tab=pending` in the address', async () => {
    renderAt(`/studio/${OWN}/overview`);
    await overviewRead('Sales');
    await waitFor(() => expect(screen.getByTestId('studio-overview-tab-pending-count')).toHaveTextContent('2'), { timeout: 8000 });
    expect(screen.queryByTestId('pending-panel-probe')).toBeNull();
    fireEvent.click(screen.getByTestId('studio-overview-tab-pending'));
    expect(await screen.findByTestId('pending-panel-probe')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent(`/studio/${OWN}/overview?tab=pending`);
    expect(screen.getByTestId('studio-overview-tab-pending')).toHaveAttribute('aria-pressed', 'true');
  });

  it('CONTROL: with nothing pending the tab carries no number', async () => {
    drafts = {};
    renderAt(`/studio/${OWN}/overview`);
    await overviewRead('Sales');
    await waitFor(() => expect(panels.sheet).not.toBeNull());
    expect(screen.queryByTestId('studio-overview-tab-pending-count')).toBeNull();
  });

  it('the embedded panel gets the top bar sheet’s publish, drafts, notes and pair, prop for prop', async () => {
    renderAt(`/studio/${OWN}/overview?tab=pending`);
    await screen.findByTestId('pending-panel-probe', undefined, { timeout: 8000 });
    await waitFor(() => expect(panels.sheet?.onPublish).toBeTypeOf('function'));
    const embedded = panels.embedded!;
    const sheet = panels.sheet!;
    expect(embedded.open).toBe(true);
    for (const prop of ['onPublish', 'packageId', 'renderEntryNote', 'customizationOf', 'publishing', 'include'] as const) {
      expect(embedded[prop], prop).toBe(sheet[prop]);
    }
    expect(embedded.packageId).toBe(OWN);
  });

  it('a read-only package keeps its posture: neither door offers Publish', async () => {
    renderAt(`/studio/${INSTALLED}/overview?tab=pending`);
    await screen.findByTestId('pending-panel-probe', undefined, { timeout: 8000 });
    await waitFor(() => expect(within(overviewHeader()).getByTestId('studio-overview-chip-access')).toHaveAttribute('data-writable', 'false'));
    await waitFor(() => expect(panels.sheet?.onPublish).toBeUndefined());
    expect(panels.embedded?.onPublish).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 5. The branch order
// ---------------------------------------------------------------------------

/** The page alone, with its address printed outside it. */
function pageElement(entry = `/studio/${OWN}/overview`, props: Partial<StudioPackageOverviewPageProps> = {}) {
  return (
    <MemoryRouter initialEntries={[entry]}>
      <StudioPackageOverviewPage
        packageId={OWN}
        packageName="Sales"
        writable
        pairId={null}
        publishReadOnly={false}
        canManage
        apps={[]}
        app={null}
        pendingCount={null}
        locale="en-US"
        menu={null}
        pending={null}
        refreshKey={0}
        onChanged={() => {}}
        beforeNavigate={() => true}
        navigate={() => {}}
        {...props}
      />
      <Where />
    </MemoryRouter>
  );
}

function renderPage(entry = `/studio/${OWN}/overview`, props: Partial<StudioPackageOverviewPageProps> = {}) {
  return render(pageElement(entry, props));
}

/**
 * The surface with its address printed outside the routes, so a redirect that
 * leaves the route is still read. `bare` mounts the surface without the
 * pillar redirect in front of it, to read the surface's own guard.
 */
function renderSurfaceAt(entry: string, { bare = false } = {}) {
  return render(
    <MePermissionsProvider initialPermissions={AUTHOR}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
          <Route
            path="/studio/:packageId/:tab"
            element={
              bare ? (
                <StudioDesignSurface />
              ) : (
                <StudioPillarRedirect>
                  <StudioDesignSurface />
                </StudioPillarRedirect>
              )
            }
          />
        </Routes>
        <Where />
      </MemoryRouter>
    </MePermissionsProvider>,
  );
}

describe('the overview\'s branch order (objectstack#37454)', () => {
  it('the row read fails: the failure is said in place of the fields; the header stays', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ success: false, error: { message: 'list is down' } }, 503)) as unknown as typeof fetch,
    );
    renderPage();
    const failed = await screen.findByTestId('studio-overview-load-failed', undefined, { timeout: 8000 });
    expect(failed).toHaveAttribute('role', 'alert');
    expect(failed).toHaveTextContent(tFormat('engine.studio.overview.loadFailed', 'en-US', { error: '' }).replace(/\s*$/, ''));
    expect(screen.queryByTestId('studio-overview-loading')).toBeNull();
    expect(screen.queryByTestId('studio-overview-field-name')).toBeNull();
    expect(screen.getByTestId('studio-overview-title')).toHaveTextContent('Sales');
  });

  it('the row read still on the wire: an announced loading row, neither a failure nor fields; CONTROL: once it answers, the fields', async () => {
    let answer!: (r: Response) => void;
    const wire = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    vi.stubGlobal('fetch', vi.fn(() => wire) as unknown as typeof fetch);
    renderPage();
    const loading = screen.getByTestId('studio-overview-loading');
    expect(loading).toHaveAttribute('role', 'status');
    expect(loading).toHaveTextContent(t('engine.studio.overview.loading', 'en-US'));
    expect(screen.queryByTestId('studio-overview-load-failed')).toBeNull();
    expect(screen.queryByTestId('studio-overview-field-name')).toBeNull();

    answer(json(PACKAGE_LIST));
    await waitFor(() => expect(screen.getByTestId('studio-overview-field-name')).toHaveTextContent('Sales'));
    expect(screen.queryByTestId('studio-overview-loading')).toBeNull();
  });

  it('an unknown package at its overview address lands on the not-found state, not on an overview', async () => {
    renderSurfaceAt('/studio/com.nowhere.pkg/overview');
    expect(await screen.findByTestId('studio-package-not-found', undefined, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByTestId('studio-package-overview')).toBeNull();
    expect(screen.queryByTestId('studio-package-menu')).toBeNull();
  });

  // Two doors stand in front of it: the pillar redirect, which sends every
  // address of the retired package-less scope to the Loose list of flows
  // (objectstack#38150), and the surface's own guard behind it. Each is read
  // on its own.
  it.each([
    ['through the route as the console mounts it', false],
    ['the surface alone: its own guard', true],
  ])('the retired package-less scope has no overview: ~org/overview redirects to the Loose list of flows (%s)', async (_door, bare) => {
    renderSurfaceAt('/studio/~org/overview', { bare });
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(retiredOrgScopeTarget()), { timeout: 8000 });
    expect(retiredOrgScopeTarget()).toBe('/studio/~all/metadata/flow?source=loose');
    expect(screen.queryByTestId('studio-package-overview')).toBeNull();
    expect(screen.queryByTestId('studio-package-menu')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 6. objectstack#37958 — Export is the header's own button
// ---------------------------------------------------------------------------

const exportButton = () => within(overviewHeader()).getByTestId('studio-overview-export');
/** The package doors asked so far, without the history's reads. */
const doorsBut = (verb: string) => doors.filter((d) => !d.endsWith(`/${verb}`));

/** The header has the package's name (the Info card is not drawn on another tab). */
async function headerNamed(name: string) {
  await waitFor(() => expect(within(overviewHeader()).getByTestId('studio-overview-title')).toHaveTextContent(name), { timeout: 8000 });
}

async function openMenu(): Promise<HTMLElement> {
  const trigger = await within(overviewHeader()).findByTestId('studio-package-menu', undefined, { timeout: 8000 });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  return screen.findByTestId('studio-package-menu-content');
}

describe('Export is a button of the overview header, and has left the ⋯ menu with the revert (objectstack#37958)', () => {
  it.each([
    ['en-US', 'Export'],
    ['zh-CN', '导出'],
  ] as const)('%s: named %s, before the ⋯ menu; it reads the open package’s export door and downloads the file', async (locale, name) => {
    localeFixture = locale;
    renderAt(`/studio/${OWN}/overview`);
    await overviewRead('Sales');
    const button = await within(overviewHeader()).findByRole('button', { name }, { timeout: 8000 });
    expect(button).toBe(exportButton());
    expect(button).toHaveAttribute('data-target', OWN);
    const titleRow = within(overviewHeader()).getByTestId('studio-overview-title').parentElement!;
    const order = [...titleRow.querySelectorAll('[data-testid]')].map((n) => n.getAttribute('data-testid'));
    expect(order.indexOf('studio-overview-export')).toBeGreaterThan(order.indexOf('studio-overview-title'));
    expect(order.indexOf('studio-package-menu')).toBeGreaterThan(order.indexOf('studio-overview-export'));

    fireEvent.click(button);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(t('engine.packages.detail.exported', locale)));
    expect(doors).toEqual([`GET /api/v1/packages/${OWN}/export`]);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });

  // objectstack#38150 — the adopt row retired with its door (`POST /packages/:id/adopt-orphans`).
  // objectstack#41133 — Disable and Delete are rows again on an enabled, authored package.
  it('the ⋯ menu holds edit info, duplicate, disable, delete and Manage in Setup: no export row, no revert row, no adopt row', async () => {
    renderAt(`/studio/${OWN}/overview`);
    await overviewRead('Sales');
    const content = await openMenu();
    await waitFor(() => expect(within(content).getByTestId('studio-package-menu-delete')).toBeInTheDocument(), { timeout: 8000 });
    expect(within(content).getAllByRole('menuitem').map((i) => i.getAttribute('data-testid'))).toEqual([
      'studio-package-menu-edit',
      'studio-package-menu-duplicate',
      'studio-package-menu-disable',
      'studio-package-menu-delete',
      'studio-package-menu-manage',
    ]);
    expect(within(content).queryByText(t('engine.packages.detail.export', 'en-US'))).toBeNull();
    expect(within(content).queryByText(t('engine.studio.packageMenu.revert', 'en-US'))).toBeNull();
  });

  it('CONTROL: a user without manage_metadata gets neither Export nor the revert; the history is still listed', async () => {
    commits = { [OWN]: [{ id: 'c1', operation: 'apply', itemCount: 2, createdAt: '2026-11-20T08:00:00.000Z' }] };
    renderAt(`/studio/${OWN}/overview?tab=history`, STUDIO_ONLY);
    await headerNamed('Sales');
    expect(await screen.findAllByTestId('studio-overview-history-entry', undefined, { timeout: 8000 })).toHaveLength(1);
    expect(screen.queryByTestId('studio-overview-export')).toBeNull();
    expect(screen.queryByTestId('studio-overview-revert')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 7. objectstack#37958 — 发布历史 Publish history
// ---------------------------------------------------------------------------

const PUBLISHES = [
  { id: 'c3', operation: 'apply', message: 'Add the renewal flow', actor: 'ada@example.com', itemCount: 3, createdAt: '2026-11-27T09:30:00.000Z' },
  { id: 'c2', operation: 'revert', itemCount: 1, createdAt: '2026-11-25T14:00:00.000Z' },
  { id: 'c1', operation: 'apply', itemCount: 1, createdAt: '2026-11-20T08:00:00.000Z' },
];

const revertButton = (locale: string = 'en-US') => screen.getByRole('button', { name: t('engine.studio.packageMenu.revert', locale) });
const historyEntries = () => screen.findAllByTestId('studio-overview-history-entry', undefined, { timeout: 8000 });

describe('the Publish history tab: the package’s publishes and one revert (objectstack#37958)', () => {
  it.each([
    ['en-US', 'Publish history'],
    ['zh-CN', '发布历史'],
  ] as const)('%s: the third tab, named %s; opening it puts `?tab=history` in the address', async (locale, name) => {
    localeFixture = locale;
    renderAt(`/studio/${OWN}/overview`);
    await overviewRead('Sales');
    const tabIds = [...overviewHeader().querySelectorAll('button[data-testid^="studio-overview-tab-"]')].map((b) =>
      b.getAttribute('data-testid'),
    );
    expect(tabIds).toEqual(['studio-overview-tab-info', 'studio-overview-tab-pending', 'studio-overview-tab-history']);
    const tab = within(overviewHeader()).getByRole('button', { name });
    expect(tab).toBe(screen.getByTestId('studio-overview-tab-history'));
    // Read only once it is open.
    expect(doors).toEqual([]);
    fireEvent.click(tab);
    expect(await screen.findByTestId('studio-overview-history')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent(`/studio/${OWN}/overview?tab=history`);
    expect(tab).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('studio-package-overview')).toHaveAttribute('data-tab', 'history');
    await waitFor(() => expect(doors).toEqual([`GET /api/v1/packages/${OWN}/commits`]));
  });

  it.each(['en-US', 'zh-CN'] as const)('%s: lists the publishes as served, newest first: what each was, when, how much, and who', async (locale) => {
    localeFixture = locale;
    commits = { [OWN]: PUBLISHES };
    renderAt(`/studio/${OWN}/overview?tab=history`);
    const entries = await historyEntries();
    expect(entries.map((e) => e.getAttribute('data-operation'))).toEqual(['apply', 'revert', 'apply']);
    expect(screen.getByTestId('studio-overview-history-list').tagName).toBe('OL');

    const [newest, undone, oldest] = entries;
    expect(newest).toHaveTextContent(t('engine.studio.overview.history.published', locale));
    expect(newest).toHaveTextContent('Add the renewal flow');
    expect(newest).toHaveTextContent(tFormat('engine.studio.overview.history.items', locale, { count: 3 }));
    expect(newest).toHaveTextContent('ada@example.com');
    const time = newest.querySelector('time')!;
    expect(time).toHaveAttribute('datetime', '2026-11-27T09:30:00.000Z');
    expect(time).toHaveTextContent(formatChangedAt('2026-11-27T09:30:00.000Z', locale)!);

    expect(undone).toHaveTextContent(t('engine.studio.overview.history.undone', locale));
    expect(oldest).toHaveTextContent(tFormat('engine.studio.overview.history.itemsOne', locale, { count: 1 }));
    expect(screen.getByTestId('studio-overview-history-note')).toHaveTextContent(t('engine.studio.overview.history.note', locale));
    if (locale === 'zh-CN') {
      expect(newest).toHaveTextContent('发布');
      expect(newest).toHaveTextContent('3 项');
    }
  });

  it('a list on screen before the workspace’s zone arrives is drawn again in it (objectstack#43098)', async () => {
    commits = { [OWN]: [{ id: 'c1', operation: 'apply', itemCount: 1, createdAt: '2026-12-21T21:04:05.000Z' }] };
    // The page alone: nothing around it is drawn again for the zone.
    renderPage(`/studio/${OWN}/overview?tab=history`);
    const [entry] = await historyEntries();
    const time = () => entry.querySelector('time')!;
    try {
      expect(time()).toHaveTextContent('Dec 21, 2026 9:04 pm');
      act(() => setDisplayTimeZone('Asia/Shanghai'));
      expect(time()).toHaveTextContent('Dec 22, 2026 5:04 am');
    } finally {
      act(() => setDisplayTimeZone(undefined));
    }
  });

  it('names who published: the user’s name from the directory, the id kept on its title; an actor with no row is shown as recorded', async () => {
    commits = {
      [OWN]: [
        { id: 'c3', operation: 'apply', actor: 'u_ada', itemCount: 2, createdAt: '2026-11-27T09:30:00.000Z' },
        { id: 'c2', operation: 'apply', actor: 'ai:assistant', itemCount: 1, createdAt: '2026-11-25T14:00:00.000Z' },
        { id: 'c1', operation: 'apply', actor: 'u_ada', itemCount: 1, createdAt: '2026-11-20T08:00:00.000Z' },
        { id: 'c0', operation: 'apply', itemCount: 1, createdAt: '2026-11-19T08:00:00.000Z' },
      ],
    };
    const find = vi.fn(async (_object: string, _query: unknown) => ({ data: [{ id: 'u_ada', name: 'Ada Lovelace' }] }));
    adapterFixture = { find };
    renderAt(`/studio/${OWN}/overview?tab=history`);
    const [newest, byAssistant, older, unsigned] = await historyEntries();

    const named = await within(newest).findByText('Ada Lovelace');
    expect(named).toBe(within(newest).getByTestId('studio-overview-history-actor'));
    expect(named).toHaveAttribute('title', 'u_ada');
    expect(newest).not.toHaveTextContent('u_ada');
    expect(within(older).getByTestId('studio-overview-history-actor')).toHaveTextContent('Ada Lovelace');
    // No row behind it: what was recorded, and no title to repeat it.
    const recorded = within(byAssistant).getByTestId('studio-overview-history-actor');
    expect(recorded).toHaveTextContent('ai:assistant');
    expect(recorded).not.toHaveAttribute('title');
    // A publish that recorded no actor names none.
    expect(within(unsigned).queryByTestId('studio-overview-history-actor')).toBeNull();

    // One read of the user directory, for the distinct actors of the list.
    expect(find).toHaveBeenCalledTimes(1);
    const [object, query] = find.mock.calls[0] as [string, { $filter: { id: { $in: string[] } } }];
    expect(object).toBe('sys_user');
    expect([...query.$filter.id.$in].sort()).toEqual(['ai:assistant', 'u_ada']);
  });

  it('a directory that cannot be read leaves every actor as recorded, and the list still draws', async () => {
    commits = { [OWN]: PUBLISHES };
    adapterFixture = {
      find: vi.fn(async () => {
        throw new Error('OBJECT_API_DISABLED');
      }),
    };
    renderAt(`/studio/${OWN}/overview?tab=history`);
    const [newest] = await historyEntries();
    await waitFor(() => expect(adapterFixture.find).toHaveBeenCalledTimes(1));
    expect(within(newest).getByTestId('studio-overview-history-actor')).toHaveTextContent('ada@example.com');
    expect(await historyEntries()).toHaveLength(PUBLISHES.length);
  });

  it('a list and one revert: no entry carries a revert of its own', async () => {
    commits = { [OWN]: PUBLISHES };
    renderAt(`/studio/${OWN}/overview?tab=history`);
    const entries = await historyEntries();
    for (const entry of entries) expect(within(entry).queryAllByRole('button')).toEqual([]);
    expect(within(screen.getByTestId('studio-overview-history')).getAllByRole('button')).toEqual([revertButton()]);
  });

  it('nothing published yet: the list says so', async () => {
    renderAt(`/studio/${OWN}/overview?tab=history`);
    expect(await screen.findByTestId('studio-overview-history-empty', undefined, { timeout: 8000 })).toHaveTextContent(
      t('engine.studio.overview.history.empty', 'en-US'),
    );
    expect(screen.queryByTestId('studio-overview-history-list')).toBeNull();
  });

  it('a refused read says the server’s sentence; an unreachable store says it is not known', async () => {
    commits = { [OWN]: () => json({ success: false, error: { code: 'PERMISSION_DENIED', message: 'studio.access is required' } }, 403) };
    renderAt(`/studio/${OWN}/overview?tab=history`);
    const failed = await screen.findByTestId('studio-overview-history-failed', undefined, { timeout: 8000 });
    expect(failed).toHaveAttribute('role', 'alert');
    expect(failed).toHaveTextContent(
      tFormat('engine.studio.overview.history.loadFailed', 'en-US', { error: 'studio.access is required' }),
    );
    cleanup();

    commits = { [OWN]: () => json({ success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'Internal server error' } }, 503) };
    renderAt(`/studio/${OWN}/overview?tab=history`);
    expect(await screen.findByTestId('studio-overview-history-failed', undefined, { timeout: 8000 })).toHaveTextContent(
      t('engine.studio.overview.history.unreachable', 'en-US'),
    );
    expect(screen.queryByTestId('studio-overview-history-empty')).toBeNull();
  });

  it('the history still on the wire: an announced loading row, neither a list nor "nothing published"', async () => {
    let answer!: (r: Response) => void;
    const wire = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => (String(input).endsWith('/commits') ? wire : json(PACKAGE_LIST))) as unknown as typeof fetch,
    );
    renderPage(`/studio/${OWN}/overview?tab=history`);
    const loading = screen.getByTestId('studio-overview-history-loading');
    expect(loading).toHaveAttribute('role', 'status');
    expect(loading).toHaveTextContent(t('engine.studio.overview.history.loading', 'en-US'));
    expect(screen.queryByTestId('studio-overview-history-empty')).toBeNull();
    answer(json({ success: true, data: { commits: [] } }));
    expect(await screen.findByTestId('studio-overview-history-empty')).toBeInTheDocument();
  });

  it('the revert asks first: Cancel sends nothing; confirm sends the revert, and the pending count re-reads', async () => {
    renderAt(`/studio/${OWN}/overview?tab=history`);
    await headerNamed('Sales');
    await waitFor(() => expect(screen.getByTestId('studio-overview-tab-pending-count')).toHaveTextContent('2'), { timeout: 8000 });
    expect(revertButton()).not.toHaveAttribute('aria-disabled');
    fireEvent.click(revertButton());
    let dialog = await screen.findByTestId('studio-overview-revert-dialog');
    expect(within(dialog).getByRole('heading')).toHaveTextContent(
      tFormat('engine.studio.packageMenu.revertTitle', 'en-US', { name: 'Sales' }),
    );
    expect(dialog).toHaveTextContent(tFormat('engine.studio.packageMenu.revertDescription', 'en-US', { count: 2 }));
    fireEvent.click(within(dialog).getByTestId('studio-overview-revert-cancel'));
    await waitFor(() => expect(screen.queryByTestId('studio-overview-revert-dialog')).toBeNull());
    expect(doorsBut('commits')).toEqual([]);

    fireEvent.click(revertButton());
    dialog = await screen.findByTestId('studio-overview-revert-dialog');
    fireEvent.click(within(dialog).getByTestId('studio-overview-revert-confirm'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(t('engine.packages.detail.reverted', 'en-US')));
    expect(doorsBut('commits')).toEqual([`POST /api/v1/packages/${OWN}/revert`]);
    // The host re-reads: nothing is left to publish, and the revert greys with its reason.
    await waitFor(() => expect(screen.queryByTestId('studio-overview-tab-pending-count')).toBeNull(), { timeout: 8000 });
    await waitFor(() => expect(revertButton()).toHaveAttribute('aria-disabled', 'true'));
    expect(revertButton()).toHaveAccessibleDescription(t('engine.studio.packageMenu.noChanges', 'en-US'));
  });

  it.each(['en-US', 'zh-CN'] as const)('%s: with nothing pending the revert is greyed, says why, and a click opens nothing', async (locale) => {
    localeFixture = locale;
    drafts = {};
    renderAt(`/studio/${OWN}/overview?tab=history`);
    await headerNamed('Sales');
    await waitFor(() => expect(revertButton(locale)).toHaveAttribute('aria-disabled', 'true'), { timeout: 8000 });
    const reason = t('engine.studio.packageMenu.noChanges', locale);
    expect(revertButton(locale)).toHaveAccessibleDescription(reason);
    // Said on the page, not in a tooltip alone.
    expect(screen.getByTestId('studio-overview-revert-reason')).toBeVisible();
    expect(screen.getByTestId('studio-overview-revert-reason')).toHaveTextContent(reason);
    fireEvent.click(revertButton(locale));
    expect(screen.queryByTestId('studio-overview-revert-dialog')).toBeNull();
    expect(doorsBut('commits')).toEqual([]);
  });

  it('CONTROL: a pending count not learned yet greys nothing', () => {
    renderPage(`/studio/${OWN}/overview?tab=history`, { pendingCount: null });
    expect(revertButton()).not.toHaveAttribute('aria-disabled');
    expect(screen.queryByTestId('studio-overview-revert-reason')).toBeNull();
  });
});

// objectstack#43589 — the revert drops the unpublished drafts and touches
// nothing live. The words are the contract here: what each text promises is
// pinned literally, in both languages.
describe('the revert and the publish history promise only what they do (objectstack#43589)', () => {
  const NUMBERS = {
    'en-US': [
      [3, '3 unpublished changes will be discarded'],
      [1, '1 unpublished change will be discarded'],
      [null, 'All unpublished changes will be discarded'],
    ],
    'zh-CN': [
      [3, '3 项未发布的改动会被丢弃'],
      [1, '1 项未发布的改动会被丢弃'],
      [null, '所有未发布的改动都会被丢弃'],
    ],
  } as const;
  const WORDS = {
    'en-US': {
      stays: 'What is already live stays as it is, including changes saved live since the last publish.',
      note: 'changes saved live are not listed.',
      done: 'Unpublished changes discarded.',
      nothing: 'There are no unpublished changes.',
    },
    'zh-CN': {
      stays: '已生效的内容保持不变，包括上次发布之后保存并立即生效的改动。',
      note: '保存后立即生效的改动不列在这里。',
      done: '已丢弃未发布的改动。',
      nothing: '没有未发布的改动。',
    },
  } as const;
  const LOCALES = ['en-US', 'zh-CN'] as const;

  it.each(LOCALES.flatMap((locale) => NUMBERS[locale].map(([count, says]) => [locale, count, says] as const)))(
    '%s: with %s pending the dialog says “%s”, and that what is live stays',
    async (locale, pendingCount, says) => {
      renderPage(`/studio/${OWN}/overview?tab=history`, { locale, pendingCount });
      fireEvent.click(revertButton(locale));
      const dialog = await screen.findByTestId('studio-overview-revert-dialog');
      expect(dialog).toHaveTextContent(says);
      expect(dialog).toHaveTextContent(WORDS[locale].stays);
      fireEvent.click(within(dialog).getByTestId('studio-overview-revert-confirm'));
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(WORDS[locale].done));
    },
  );

  it.each(LOCALES)('%s: the history’s note leaves out what was saved live, and the greyed revert speaks of unpublished changes', (locale) => {
    renderPage(`/studio/${OWN}/overview?tab=history`, { locale, pendingCount: 0 });
    expect(screen.getByTestId('studio-overview-history-note')).toHaveTextContent(WORDS[locale].note);
    expect(screen.getByTestId('studio-overview-revert-reason')).toHaveTextContent(WORDS[locale].nothing);
    cleanup();
    renderPage(`/studio/${INSTALLED}/overview?tab=history`, { locale, writable: false, pairId: PAIR });
    expect(screen.getByTestId('studio-overview-history-note')).toHaveTextContent(WORDS[locale].note);
  });
});

// ---------------------------------------------------------------------------
// 8. objectstack#37958 — a read-only package with a pair: everything acts on the pair
// ---------------------------------------------------------------------------

describe('on a read-only package with a pair, Export, the history and the revert act on the pair (objectstack#37958)', () => {
  beforeEach(() => {
    listed = [...PACKAGE_LIST.data, PAIR_ROW];
    drafts = { [PAIR]: [{ type: 'view', name: 'vcrm_account.all' }] };
    commits = {
      [PAIR]: [{ id: 'p1', operation: 'apply', itemCount: 2, createdAt: '2026-11-26T10:00:00.000Z' }],
      [INSTALLED]: [{ id: 'b1', operation: 'apply', message: 'the base’s own', itemCount: 9, createdAt: '2026-11-01T10:00:00.000Z' }],
    };
  });

  /** The surface has found the pair: the Pending tab counts the pair's drafts. */
  async function pairRead() {
    await headerNamed('Vendor CRM');
    await waitFor(() => expect(screen.getByTestId('studio-overview-tab-pending-count')).toHaveTextContent('1'), { timeout: 8000 });
  }

  it.each([
    ['en-US', 'Export customizations of Vendor CRM'],
    ['zh-CN', '导出 Vendor CRM 的定制'],
  ] as const)('%s: Export is named 「%s」 and downloads the pair, never the base', async (locale, name) => {
    localeFixture = locale;
    renderAt(`/studio/${INSTALLED}/overview`);
    await pairRead();
    const button = within(overviewHeader()).getByRole('button', { name });
    expect(button).toHaveAttribute('data-target', PAIR);
    fireEvent.click(button);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(t('engine.packages.detail.exported', locale)));
    expect(doors).toEqual([`GET /api/v1/packages/${PAIR}/export`]);
  });

  it.each(['en-US', 'zh-CN'] as const)('%s: the history lists the pair’s publishes and says whose they are', async (locale) => {
    localeFixture = locale;
    renderAt(`/studio/${INSTALLED}/overview?tab=history`);
    await pairRead();
    await waitFor(() => expect(screen.getByTestId('studio-overview-history')).toHaveAttribute('data-target', PAIR));
    const entries = await historyEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toHaveTextContent(tFormat('engine.studio.overview.history.items', locale, { count: 2 }));
    expect(screen.getByTestId('studio-overview-history')).not.toHaveTextContent('the base’s own');
    expect(screen.getByTestId('studio-overview-history-note')).toHaveTextContent(
      tFormat('engine.studio.overview.history.noteCustomizations', locale, { name: 'Vendor CRM' }),
    );
    // The base's publishes are never asked for: the read waits until the
    // surface knows what the open package is, and then it is the pair's.
    expect(doors).toEqual([`GET /api/v1/packages/${PAIR}/commits`]);
  });

  it('while the surface is still asking what the package is, nothing is read or run; once it knows, only the pair is', async () => {
    const asking = { packageId: INSTALLED, packageName: 'Vendor CRM', writable: undefined, pendingCount: 1 } as const;
    const view = renderPage(`/studio/${INSTALLED}/overview?tab=history`, asking);
    await headerNamed('Vendor CRM');
    expect(screen.getByTestId('studio-overview-history-loading')).toBeInTheDocument();
    expect(exportButton()).toBeDisabled();
    expect(revertButton()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(revertButton());
    expect(screen.queryByTestId('studio-overview-revert-dialog')).toBeNull();
    expect(doors).toEqual([]);

    view.rerender(pageElement(`/studio/${INSTALLED}/overview?tab=history`, { ...asking, writable: false, pairId: PAIR }));
    expect(await historyEntries()).toHaveLength(1);
    expect(exportButton()).toBeEnabled();
    expect(exportButton()).toHaveAttribute('data-target', PAIR);
    expect(revertButton()).not.toHaveAttribute('aria-disabled');
    expect(doors).toEqual([`GET /api/v1/packages/${PAIR}/commits`]);
  });

  it('the revert is offered while the pair has changes pending, and reverts the pair, never the base', async () => {
    renderAt(`/studio/${INSTALLED}/overview?tab=history`);
    await pairRead();
    // The base is read-only: the surface knows it, and the revert is still offered.
    await waitFor(() => expect(within(overviewHeader()).getByTestId('studio-overview-chip-access')).toHaveAttribute('data-writable', 'false'));
    expect(revertButton()).not.toHaveAttribute('aria-disabled');
    expect(screen.queryByTestId('studio-overview-revert-reason')).toBeNull();

    fireEvent.click(revertButton());
    const dialog = await screen.findByTestId('studio-overview-revert-dialog');
    expect(within(dialog).getByRole('heading')).toHaveTextContent(
      tFormat('engine.studio.packageMenu.revertTitle', 'en-US', { name: 'Vendor CRM' }),
    );
    fireEvent.click(within(dialog).getByTestId('studio-overview-revert-confirm'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(t('engine.packages.detail.reverted', 'en-US')));
    expect(doorsBut('commits')).toEqual([`POST /api/v1/packages/${PAIR}/revert`]);
    // Nothing is pending on the pair any more: the count goes and the revert greys.
    await waitFor(() => expect(screen.queryByTestId('studio-overview-tab-pending-count')).toBeNull(), { timeout: 8000 });
    await waitFor(() => expect(revertButton()).toHaveAttribute('aria-disabled', 'true'));
    expect(revertButton()).toHaveAccessibleDescription(t('engine.studio.packageMenu.noChanges', 'en-US'));
  });

  it('with nothing pending on the pair the revert is greyed for that reason, not for read-only', async () => {
    drafts = {};
    renderAt(`/studio/${INSTALLED}/overview?tab=history`);
    await headerNamed('Vendor CRM');
    await waitFor(() => expect(screen.getByTestId('studio-overview-history')).toHaveAttribute('data-target', PAIR), { timeout: 8000 });
    await waitFor(() => expect(revertButton()).toHaveAttribute('aria-disabled', 'true'), { timeout: 8000 });
    expect(revertButton()).toHaveAccessibleDescription(t('engine.studio.packageMenu.noChanges', 'en-US'));
  });

  it('CONTROL: a read-only package with no pair exports itself, lists its own publishes, and its revert is greyed: nothing to revert', async () => {
    listed = PACKAGE_LIST.data;
    drafts = {};
    renderAt(`/studio/${INSTALLED}/overview?tab=history`);
    await headerNamed('Vendor CRM');
    // objectstack#39472 — the package takes a customization, and none exists yet.
    await waitFor(() => expect(revertButton()).toHaveAccessibleDescription(t('engine.studio.packageMenu.noChanges', 'en-US')), { timeout: 8000 });
    expect(revertButton()).toHaveAttribute('aria-disabled', 'true');
    expect(await screen.findByText('the base’s own')).toBeInTheDocument();
    expect(screen.getByTestId('studio-overview-history')).toHaveAttribute('data-target', INSTALLED);
    const button = within(overviewHeader()).getByRole('button', { name: t('engine.packages.detail.export', 'en-US') });
    expect(button).toHaveAttribute('data-target', INSTALLED);
    fireEvent.click(revertButton());
    expect(screen.queryByTestId('studio-overview-revert-dialog')).toBeNull();
    expect(doorsBut('commits')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 9. objectstack#37687 — why nothing can be published, said to everyone
// ---------------------------------------------------------------------------

describe('a read-only package’s Pending tab says why nothing can be published (objectstack#37687)', () => {
  it.each(['en-US', 'zh-CN'] as const)('%s: the tab is described by the reason before it is opened, and the open tab says it in words', async (locale) => {
    localeFixture = locale;
    drafts = {};
    // objectstack#39472 — an installed package Studio customizes: the reason says where an edit goes.
    const reason = t('engine.studio.pkg.customizableHint', locale);
    renderAt(`/studio/${INSTALLED}/overview`);
    await overviewRead('Vendor CRM');
    // Found by role, name and description: what a screen reader announces at the tab.
    const tab = await screen.findByRole(
      'button',
      { name: t('engine.studio.overview.tab.pending', locale), description: reason },
      { timeout: 8000 },
    );
    expect(tab).toBe(screen.getByTestId('studio-overview-tab-pending'));
    expect(screen.queryByTestId('studio-overview-pending-readonly')).toBeNull();

    fireEvent.click(tab);
    const line = await screen.findByTestId('studio-overview-pending-readonly');
    expect(line).toBeVisible();
    expect(line).toHaveTextContent(reason);
    expect(screen.getByTestId('studio-overview-pending')).toContainElement(line);
    // Still the tab's description, now the visible line: one element carries it.
    expect(screen.getByRole('button', { name: t('engine.studio.overview.tab.pending', locale), description: reason })).toBe(tab);
    expect(document.querySelectorAll(`[id="${tab.getAttribute('aria-describedby')}"]`)).toHaveLength(1);
  });

  it('CONTROL: a writable package’s Pending tab carries no such description, and its body no such line', async () => {
    renderAt(`/studio/${OWN}/overview?tab=pending`);
    await screen.findByTestId('pending-panel-probe', undefined, { timeout: 8000 });
    await waitFor(() => expect(within(overviewHeader()).getByTestId('studio-overview-chip-access')).toHaveAttribute('data-writable', 'true'));
    expect(screen.getByTestId('studio-overview-tab-pending')).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByTestId('studio-overview-pending-readonly')).toBeNull();
  });

  it('CONTROL: a read-only package with a pair can publish its customizations, so its Pending tab carries none either', async () => {
    listed = [...PACKAGE_LIST.data, PAIR_ROW];
    drafts = { [PAIR]: [{ type: 'view', name: 'vcrm_account.all' }] };
    renderAt(`/studio/${INSTALLED}/overview?tab=pending`);
    await screen.findByTestId('pending-panel-probe', undefined, { timeout: 8000 });
    await waitFor(() => expect(panels.embedded?.onPublish).toBeTypeOf('function'), { timeout: 8000 });
    expect(screen.getByTestId('studio-overview-tab-pending')).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByTestId('studio-overview-pending-readonly')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// objectstack#39472 — the read-only reason on a package Studio customizes
// ---------------------------------------------------------------------------

describe('a read-only package Studio customizes says its edits are saved as a customization (objectstack#39472)', () => {
  const KERNEL = 'com.objectstack.system';
  const KERNEL_ROW = {
    manifest: { id: KERNEL, name: 'System', namespace: 'sys', version: '1.0.0', type: 'module', scope: 'system' },
    writable: false,
    enabled: true,
    source: 'code',
  };
  const chip = () => screen.getByTestId('studio-overview-chip-access');

  it.each(['en-US', 'zh-CN'] as const)('%s: an installed package: the reason says the edit is saved as this environment’s customization', async (locale) => {
    renderPage(`/studio/${INSTALLED}/overview`, { packageId: INSTALLED, packageName: 'Vendor CRM', writable: false, publishReadOnly: true, locale });
    await waitFor(() => expect(chip()).toHaveAttribute('title', t('engine.studio.pkg.customizableHint', locale)), { timeout: 8000 });
    expect(chip().getAttribute('title')).not.toBe(t('engine.studio.pkg.readonlyHint', locale));
  });

  it('CONTROL: a kernel package takes no customization: the true read-only reason stays', async () => {
    listed = [...PACKAGE_LIST.data, KERNEL_ROW];
    renderPage(`/studio/${KERNEL}/overview`, { packageId: KERNEL, packageName: 'System', writable: false, publishReadOnly: true });
    // The row is read (its version shows) before the verdict is judged.
    await waitFor(() => expect(screen.getByTestId('studio-overview-field-version')).toHaveTextContent('1.0.0'), { timeout: 8000 });
    expect(chip()).toHaveAttribute('title', t('engine.studio.pkg.readonlyHint', 'en-US'));
  });

  it('CONTROL: where the customization door is walled off for this caller, the true read-only reason stays', async () => {
    walledFixture = true;
    renderPage(`/studio/${INSTALLED}/overview`, { packageId: INSTALLED, packageName: 'Vendor CRM', writable: false, publishReadOnly: true });
    await waitFor(() => expect(screen.getByTestId('studio-overview-field-version')).toHaveTextContent('2.0.0'), { timeout: 8000 });
    expect(chip()).toHaveAttribute('title', t('engine.studio.pkg.readonlyHint', 'en-US'));
  });
});

// ---------------------------------------------------------------------------
// objectstack-ai/objectstack#41209 — Studio as the console mounts it
// ---------------------------------------------------------------------------

/**
 * The console draws `/studio/*` with no session permission provider; the
 * entry gate hands its pages the set it loaded. The ⋯ menu (Edit package
 * info, Duplicate) and Export ask that set, so a `studio.access`-only reader
 * is offered neither and the server's 403 is never reached.
 */
function renderInStudio(entry: string, entrySet: readonly string[]) {
  return render(
    <StudioEntryPermissionsProvider value={entrySet}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route
            path="/studio/:packageId/:tab"
            element={
              <StudioPillarRedirect>
                <StudioDesignSurface />
              </StudioPillarRedirect>
            }
          />
        </Routes>
      </MemoryRouter>
    </StudioEntryPermissionsProvider>,
  );
}

describe('under the console’s Studio gate the overview asks the entry gate’s loaded set (objectstack#41209)', () => {
  it('a studio.access-only reader gets neither the ⋯ menu nor Export; the header is still drawn', async () => {
    renderInStudio(`/studio/${OWN}/overview`, ['studio.access']);
    await overviewRead('Sales');
    expect(within(overviewHeader()).getByTestId('studio-overview-title')).toHaveTextContent('Sales');
    expect(screen.queryByTestId('studio-package-menu')).toBeNull();
    expect(screen.queryByTestId('studio-overview-export')).toBeNull();
  });

  it('CONTROL: a manage_metadata holder gets both', async () => {
    renderInStudio(`/studio/${OWN}/overview`, ['studio.access', 'manage_metadata']);
    await overviewRead('Sales');
    expect(await within(overviewHeader()).findByTestId('studio-package-menu', undefined, { timeout: 8000 })).toBeInTheDocument();
    expect(exportButton()).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// objectstack#41119 — a package Studio created, on a code-project deployment
// ---------------------------------------------------------------------------

describe('a package Studio created says it lives in this database, on a code-project deployment (objectstack#41119)', () => {
  const CODE = 'com.example.fromsource';
  const CODE_ROW = {
    manifest: { id: CODE, name: 'From source', namespace: 'fromsource', version: '1.0.0', type: 'app' },
    writable: false,
    enabled: true,
    source: 'code',
  };
  const note = () => within(overviewHeader()).queryByTestId('studio-overview-environment-note');

  it('signal on: the header of a Studio-created package draws the line, naming the export command', async () => {
    codeProjectFixture = true;
    renderAt(`/studio/${OWN}/overview`);
    await overviewRead('Sales');
    expect(note()).not.toBeNull();
    expect(note()).toHaveTextContent('os package export');
    // The description stays beside it.
    expect(within(overviewHeader()).getByTestId('studio-overview-description')).toHaveTextContent('Pipeline and orders');
  });

  it('a syncable package says that its files are kept in step, and not that only an export takes it out (objectstack#46783)', async () => {
    codeProjectFixture = true;
    listed = PACKAGE_LIST.data.map((r) => (r.manifest.id === OWN ? { ...r, syncedTypes: ['object', 'view'] } : r));
    renderAt(`/studio/${OWN}/overview`);
    await overviewRead('Sales');
    expect(note()).toBeNull();
    expect(screen.getByTestId('studio-overview-synced-note')).toHaveTextContent(tFormat('engine.studio.synced.note', 'en', { id: OWN }));
  });

  it('signal on: a package from the project’s source draws no line; CONTROL: its header is read', async () => {
    codeProjectFixture = true;
    listed = [...PACKAGE_LIST.data, CODE_ROW];
    renderAt(`/studio/${CODE}/overview`);
    await overviewRead('From source');
    expect(note()).toBeNull();
  });

  it('signal on: a marketplace package draws no line', async () => {
    codeProjectFixture = true;
    renderAt(`/studio/${INSTALLED}/overview`);
    await overviewRead('Vendor CRM');
    expect(note()).toBeNull();
  });

  it('signal off (a hosted environment): a Studio-created package draws no line', async () => {
    codeProjectFixture = false;
    renderAt(`/studio/${OWN}/overview`);
    await overviewRead('Sales');
    expect(note()).toBeNull();
    expect(within(overviewHeader()).getByTestId('studio-overview-description')).toHaveTextContent('Pipeline and orders');
  });
});

// ---------------------------------------------------------------------------
// objectstack#47741 — after an export, the page says what the file lacks
// ---------------------------------------------------------------------------

describe('after an export the page lists what the file lacks (objectstack#47741)', () => {
  const REASONS = PackageExportManifestSchema.shape.leftOut.unwrap().element.shape.reason.options;
  const lacks = () => screen.getByTestId('studio-overview-export-lacks');
  const entries = () => within(lacks()).getAllByTestId('studio-overview-export-lacks-entry').map((li) => li.textContent);

  async function runExport() {
    renderAt(`/studio/${OWN}/overview`);
    await overviewRead('Sales');
    await waitFor(() => expect(exportButton()).toBeEnabled(), { timeout: 8000 });
    fireEvent.click(exportButton());
  }

  it('has words of its own, in English and Chinese, for every reason the contract lists', () => {
    expect(Object.keys(LEFT_OUT_WHY_KEYS).sort()).toEqual([...REASONS].sort());
    for (const key of Object.values(LEFT_OUT_WHY_KEYS)) {
      expect(t(key, 'en-US')).not.toBe(key);
      expect(t(key, 'zh-CN')).not.toBe(t(key, 'en-US'));
    }
  });

  it.each(['en-US', 'zh-CN'] as const)('%s: every known reason, with its type, count and names', async (locale) => {
    localeFixture = locale;
    exported = { leftOut: REASONS.map((reason) => ({ type: 'datasource', count: 2, names: ['ds_a', 'ds_b'], reason })) };
    await runExport();
    await waitFor(() => expect(entries()).toHaveLength(REASONS.length));
    for (const [i, reason] of REASONS.entries()) {
      expect(entries()[i]).toContain('ds_a, ds_b');
      expect(entries()[i]).toContain(t(LEFT_OUT_WHY_KEYS[reason], locale));
    }
    expect(entries()[REASONS.indexOf('connection_details')]).toContain(locale === 'zh-CN' ? '数据源（2）' : 'Datasource (2)');
    // A manifest key reads as it is spelled, not as a type.
    expect(entries()[REASONS.indexOf('code')]).toMatch(/^datasource/);
    expect(toast.success).toHaveBeenCalledWith(t('engine.packages.leftOut.exported', locale));
    expect(toast.error).not.toHaveBeenCalled();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(within(lacks()).getByRole('heading'));
  });

  it.each(['en-US', 'zh-CN'] as const)('%s: a reason of a newer server is shown as sent; an entry without names shows its count', async (locale) => {
    localeFixture = locale;
    exported = { leftOut: [{ type: 'flow', count: 3, reason: 'made_up_later' }, { type: 'syncable', count: 1, reason: 'not_supported' }] };
    await runExport();
    await waitFor(() => expect(entries()).toHaveLength(2));
    expect(entries()[0]).toBe(
      `${tFormat('engine.packages.leftOut.what', locale, { type: locale === 'zh-CN' ? '流程' : 'Flow', count: 3 })}${tFormat('engine.packages.leftOut.unknownReason', locale, { reason: 'made_up_later' })}`,
    );
    expect(entries()[1]).toContain(t('engine.packages.leftOut.syncable', locale));
  });

  it.each(['en-US', 'zh-CN'] as const)('%s: a connector map that may hold credentials is named by its connector and its place', async (locale) => {
    localeFixture = locale;
    exported = { withheldMaps: [{ type: 'connector', name: 'billing', path: 'providerConfig.headers' }] };
    await runExport();
    await waitFor(() => expect(entries()).toHaveLength(1));
    expect(entries()[0]).toContain('providerConfig.headers');
    expect(entries()[0]).toContain('billing');
    expect(entries()[0]).toContain(t('engine.packages.leftOut.withheldMap', locale));
  });

  it('stays until the person closes it, on every tab; the next export starts without it', async () => {
    exported = { leftOut: [{ type: 'datasource', count: 1, names: ['erp'], reason: 'connection_details' }] };
    await runExport();
    await waitFor(() => expect(entries()).toHaveLength(1));
    fireEvent.click(screen.getByTestId('studio-overview-tab-history'));
    await screen.findByTestId('studio-overview-history');
    expect(entries()).toHaveLength(1);
    fireEvent.click(screen.getByTestId('studio-overview-export-lacks-close'));
    expect(screen.queryByTestId('studio-overview-export-lacks')).toBeNull();

    fireEvent.click(exportButton());
    await waitFor(() => expect(entries()).toHaveLength(1));
    exported = {};
    fireEvent.click(exportButton());
    await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith(t('engine.packages.detail.exported', 'en-US')));
    expect(screen.queryByTestId('studio-overview-export-lacks')).toBeNull();
  });

  it.each([
    ['names nothing', {}],
    ['an empty list', { leftOut: [], withheldMaps: [] }],
  ])('%s: the page says what it always said, and no list is drawn', async (_name, answer) => {
    exported = answer;
    await runExport();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(t('engine.packages.detail.exported', 'en-US')));
    expect(screen.queryByTestId('studio-overview-export-lacks')).toBeNull();
  });

  it('a refused export says the refusal, downloads nothing and draws no list', async () => {
    exported = () => json({ success: false, error: { code: 'PERMISSION_DENIED', message: 'You may not export this package.' } }, 403);
    await runExport();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('You may not export this package. (PERMISSION_DENIED)'));
    expect(toast.success).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(screen.queryByTestId('studio-overview-export-lacks')).toBeNull();
  });
});
