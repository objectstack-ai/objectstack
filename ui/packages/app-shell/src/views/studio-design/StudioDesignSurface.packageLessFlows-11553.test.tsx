// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#11553 — a package-less flow (a clone of a packaged flow, which
 * ADR-0126 §7.1 makes "an ordinary org/install-owned flow") is reachable in
 * Studio, and a deep link naming it opens it and no other flow.
 *
 * Measured on objectstack 17.6.0 with the console at the pin: the clone's row
 * names no package; the package-scoped flow list omits it and the bare list
 * includes it; Studio's every route was keyed by a package, its Automations
 * rail read the package-scoped list, and a deep link naming the clone as the
 * surface opened the package's first flow instead.
 *
 * objectstack#38150 — the package-less scope that answered this
 * (`/studio/~org/…`) is retired (ADR-0084, amended 2026-11-26,
 * `#amendment-2026-11-26-org`). What this file pins now:
 *
 *  - every address of the retired scope lands on the Loose list of flows on
 *    the cross-package leg, `/studio/~all/metadata/flow?source=loose`, which
 *    lists the clone and none of a package's flows;
 *  - the clone's row there opens its item page on that leg; a package's
 *    address that names the clone lands on that page too, and still opens no
 *    other flow;
 *  - that item page opens writable, and an edit saved there writes a draft
 *    naming no package; a draft of the clone is published, or discarded, from
 *    that page;
 *  - no menu row, no Changes row and no changes sheet is drawn for the
 *    retired scope; a package keeps its own.
 *
 * Rendered through the REAL `StudioDesignSurface` on the REAL route shape, with
 * the real registered `FlowPreview` / `FlowInspector`. The server double
 * answers the metadata reads the way the platform does: a `packageId` list
 * keeps only rows whose `_packageId` equals it, and the unscoped list returns
 * every row. The packaged control (the read-only package below stays
 * read-only, as objectui#11124 pins at the pillar) is unchanged.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';

const SHOWCASE = 'com.example.showcase';
/** objectstack#36903 — the showcase's paired customization package, listed only where a case says so. */
const PAIR = 'com.example.showcase.custom';
const NODES = [
  { id: 'start', type: 'start', label: 'Start' },
  { id: 'end', type: 'end', label: 'End' },
];
const EDGES = [{ id: 'e1', source: 'start', target: 'end' }];
const flow = (name: string, label: string, packageId?: string) => ({
  name,
  label,
  type: 'autolaunched',
  status: 'active',
  nodes: NODES,
  edges: EDGES,
  ...(packageId ? { _packageId: packageId } : {}),
});

const server = vi.hoisted(() => ({
  active: new Map<string, Record<string, unknown>>(),
  drafts: [] as Array<{ type: string; name: string; packageId: string | null }>,
  saves: [] as Array<{ type: string; name: string; options: Record<string, unknown> | undefined; body: Record<string, unknown> }>,
  publishedByRef: [] as Array<{ type: string; name: string }>,
  packageBatches: [] as string[],
  /** The item page's own publish and discard, as the client was called. */
  itemPublishes: [] as Array<{ type: string; name: string; options: Record<string, unknown> | undefined }>,
  itemResets: [] as Array<{ type: string; name: string; options: Record<string, unknown> | undefined }>,
}));

const mockClient = vi.hoisted(() => ({
  list: vi.fn(async (type: string, options?: { packageId?: string }) =>
    [...server.active.values()]
      .filter((row) => row.__type === type)
      .filter((row) => !options?.packageId || row._packageId === options.packageId)
      .map(({ __type: _t, ...row }) => row),
  ),
  listDrafts: vi.fn(async (options: { packageId?: string; type?: string } = {}) =>
    server.drafts.filter(
      (d) => (!options.type || d.type === options.type) && (!options.packageId || d.packageId === options.packageId),
    ),
  ),
  listTypes: vi.fn(async () => ({ entries: [] })),
  get: vi.fn(async () => null),
  references: vi.fn(async () => []),
  layered: vi.fn(async (type: string, name: string) => {
    const row = server.active.get(`${type}/${name}`);
    const { __type: _t, ...eff } = row ?? {};
    return { code: null, overlay: row ? eff : null, overlayScope: row ? 'env' : null, effective: row ? eff : null };
  }),
  getDraft: vi.fn(async (type: string, name: string) => {
    // A pending draft's stored body, where the ledger holds a row for the item.
    const row = server.active.get(`${type}/${name}`);
    if (row && server.drafts.some((d) => d.type === type && d.name === name)) {
      const { __type: _t, ...item } = row;
      return { item: { ...item, label: `${String(item.label)} (draft)` } };
    }
    throw Object.assign(new Error(`No pending draft exists for ${type}/${name}.`), { code: 'NO_DRAFT', status: 404 });
  }),
  save: vi.fn(async (type: string, name: string, item: unknown, options?: Record<string, unknown>) => {
    server.saves.push({ type, name, options, body: JSON.parse(JSON.stringify(item)) as Record<string, unknown> });
    return { type, name, item };
  }),
  publishDraft: vi.fn(async (type: string, name: string) => {
    server.publishedByRef.push({ type, name });
    return { success: true };
  }),
  publishPackageDrafts: vi.fn(async (packageId: string) => {
    server.packageBatches.push(packageId);
    return { success: true, failed: [] };
  }),
  publish: vi.fn(async (type: string, name: string, options?: Record<string, unknown>) => {
    server.itemPublishes.push({ type, name, options });
    server.drafts = server.drafts.filter((d) => !(d.type === type && d.name === name));
    return { success: true, version: 2 };
  }),
  reset: vi.fn(async (type: string, name: string, options?: Record<string, unknown>) => {
    server.itemResets.push({ type, name, options });
    server.drafts = server.drafts.filter((d) => !(d.type === type && d.name === name));
    return {};
  }),
}));

/** Whether the package list serves the showcase's pair (objectstack#36903, the pair's bookmarks). */
const listing = vi.hoisted(() => ({ pair: false }));

/** What the surface handed the pending-changes sheet, last render. */
const panel = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
/** Read through a call, so a reset between renders does not narrow it away. */
const panelProps = (): Record<string, unknown> | null => panel.props;

/**
 * The type registry the surface is served. Empty by default, as this file has
 * always run; the item-page cases serve the platform's own `flow` row, because
 * the item page's Publish and Discard are offered by that row's flags.
 */
const registry = vi.hoisted(() => ({ entries: [] as Array<Record<string, unknown>> }));

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return { ...mod, useMetadataClient: () => mockClient, useMetadataTypes: () => ({ entries: registry.entries }) };
});

vi.mock('./packageSummaryRead', () => ({
  fetchUnloadedPackageSummaries: vi.fn(async () => new Map()),
  // objectstack#36903 — a flow opens in the area now, whose courtesy gate reads
  // the listed packages.
  fetchListedPackageSummaries: vi.fn(
    async () =>
      new Map([
        [SHOWCASE, { id: SHOWCASE, name: 'Showcase', writable: false, manifest: { scope: 'installed', version: '1.0.0' } }],
        ...(listing.pair
          ? [[PAIR, { id: PAIR, name: 'Showcase customizations', writable: true, manifest: { namespace: 'showcase_custom' } }] as const]
          : []),
      ]),
  ),
  // The stock showcase: its one installed package is read-only.
  fetchPackageSummaries: vi.fn(async () => [{ id: SHOWCASE, name: 'Showcase', writable: false, namespace: 'showcase' }]),
}));

vi.mock('@object-ui/react', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@object-ui/react')>();
  return { ...mod, useAdapter: () => dataSource };
});

vi.mock('../../preview/DraftChangesPanel', async () => {
  const { createElement } = await import('react');
  const { useSurfaceNavigator } = await import('./surfaceDeepLinkChannel');
  return {
    DraftChangesPanel: (props: Record<string, unknown>) => {
      panel.props = props;
      // objectstack#36903 — an entry asks the host to open the flow a draft names.
      const openSurface = useSurfaceNavigator();
      return createElement(
        'button',
        { type: 'button', onClick: () => openSurface?.({ type: 'flow', name: 'qa_urgent_alert_clone' }) },
        'Pending flow/qa_urgent_alert_clone',
      );
    },
  };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

// The console's preview and authoring code loads `@objectstack/lint` lazily;
// warmed here so its first load is paid at import, not inside a test's clock.
import '@objectstack/lint';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { StudioDesignSurface } from './StudioDesignSurface';
import { StudioPillarRedirect } from './StudioPillarRedirect';
import { StudioEntryPermissionsProvider, studioEntryFallbackPath } from './studioEntryPermissions';
import { packageLessItemPath } from './studioScope';
import { createEmptyDataSource, failOnAbsorbedFetchError } from './__tests__/emptyDataSource';
import { getMetadataPreview, registerMetadataPreview } from '../metadata-admin/preview-registry';
import { registerMetadataInspector } from '../metadata-admin/inspector-registry';
import { FlowPreview } from '../metadata-admin/previews/FlowPreview';
import { FlowInspector } from '../metadata-admin/inspectors/FlowInspector';
import { t } from '../metadata-admin/i18n';
// The source under test reaches these dynamic imports (the command palette's
// record preview, the drafts panel's lint, the code editor): their first load
// is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@object-ui/plugin-detail';

const dataSource = createEmptyDataSource();
failOnAbsorbedFetchError();

// The two global-`fetch` reads on this surface: the pending-drafts feed
// (`/meta/_drafts`, the header count and the package-less publish) and the
// rail's `/automation/_status` probe (answered "absent", so no dots).
vi.stubGlobal(
  'fetch',
  vi.fn(async (input: unknown) => {
    const url = String(input);
    if (url.startsWith('/api/v1/meta/_drafts')) {
      const qs = new URL(url, 'http://x').searchParams.get('package');
      const drafts = server.drafts.filter((d) => !qs || d.packageId === qs);
      return new Response(JSON.stringify({ drafts }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('null', { status: 404, headers: { 'content-type': 'application/json' } });
  }),
);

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
(globalThis as { ResizeObserver?: unknown }).ResizeObserver =
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

registerMetadataPreview('flow', FlowPreview);
registerMetadataInspector('flow', FlowInspector);

function seed(row: Record<string, unknown>) {
  server.active.set(`flow/${String(row.name)}`, { __type: 'flow', ...row });
}

beforeEach(() => {
  server.active.clear();
  server.drafts.length = 0;
  server.saves.length = 0;
  server.publishedByRef.length = 0;
  server.packageBatches.length = 0;
  server.itemPublishes.length = 0;
  server.itemResets.length = 0;
  panel.props = null;
  registry.entries = [];
  listing.pair = false;
  for (const fn of Object.values(mockClient)) (fn as unknown as { mockClear: () => void }).mockClear();
  // Two packaged flows on the read-only showcase, and the clone, which names no package.
  seed(flow('showcase_urgent_task_alert', 'Urgent task alert', SHOWCASE));
  seed(flow('showcase_daily_digest', 'Daily digest', SHOWCASE));
  seed(flow('qa_urgent_alert_clone', 'QA urgent alert clone'));
});

afterEach(cleanup);

function LocationProbe() {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
}

/** The capability set the host's Studio entry gate read; `undefined` mounts no provider, as a bare surface has none. */
function renderAt(url: string, systemPermissions?: readonly string[]) {
  const routes = (
    <Routes>
      <Route path="/studio/:packageId" element={<StudioPillarRedirect />} />
      <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
      <Route path="/studio/:packageId/:tab" element={<StudioPillarRedirect><StudioDesignSurface /></StudioPillarRedirect>} />
      <Route path="*" element={<div data-testid="outside-studio" />} />
    </Routes>
  );
  return render(
    <MemoryRouter initialEntries={[url]}>
      <LocationProbe />
      {systemPermissions ? (
        <StudioEntryPermissionsProvider value={systemPermissions}>{routes}</StudioEntryPermissionsProvider>
      ) : (
        routes
      )}
    </MemoryRouter>,
  );
}

const location = () => screen.getByTestId('location').textContent ?? '';

/** objectstack#38150 — where every address of the retired scope lands. */
const LOOSE_FLOWS = '/studio/~all/metadata/flow?source=loose';
/** The clone's item page on the cross-package leg, the page its row of the Loose list opens. */
const CLONE_PAGE = '/studio/~all/metadata/flow/qa_urgent_alert_clone';

/**
 * The canvas's own status pill. With the `_status` probe answered "absent" it
 * reads the open flow's `draft.status`, in the switch's words (objectui#11779).
 */
function canvasStatus(): string {
  return screen.getByText('Status:').nextElementSibling?.textContent ?? '';
}

async function openedFlow(name: string): Promise<void> {
  await screen.findByTitle(`API name: ${name}`, undefined, { timeout: 8000 });
  await waitFor(() => expect(canvasStatus()).toBe(t('engine.studio.auto.enabled', 'en')), { timeout: 8000 });
}

/** The Loose list, read: the clone's row is on it. */
async function looseListShown(): Promise<void> {
  await waitFor(() => expect(location()).toBe(LOOSE_FLOWS), { timeout: 8000 });
  expect(await screen.findByText('qa_urgent_alert_clone', {}, { timeout: 8000 })).toBeInTheDocument();
}

describe('every address of the retired package-less scope lands on the Loose list of flows (objectstack#38150)', () => {
  it.each([
    // The scope's root, its one pillar, and the pillars it never had.
    ['/studio/~org'],
    ['/studio/~org/automations'],
    ['/studio/~org/data'],
    // Its leg of the area: the root, the list, a type it never listed.
    ['/studio/~org/metadata'],
    ['/studio/~org/metadata/flow?source=runtime'],
    ['/studio/~org/metadata/object'],
    // A flow of it, by either address it had, and the flow's history: the list, not the flow.
    ['/studio/~org/metadata/flow/qa_urgent_alert_clone?source=runtime'],
    ['/studio/~org/metadata/flow/qa_urgent_alert_clone/history'],
    ['/studio/~org/automations?surface=flow%3Aqa_urgent_alert_clone'],
    // A link from another leg that names the scope as its package.
    [`/studio/${SHOWCASE}/metadata/flow?package=~org`],
    ['/studio/~all/metadata/flow?package=~org'],
    // Query keys the list has no use for go.
    ['/studio/~org/metadata/flow?source=runtime&changes=review&scope=package&page=2'],
  ])('%s', async (from) => {
    renderAt(from);
    await waitFor(() => expect(location()).toBe(LOOSE_FLOWS), { timeout: 8000 });
  });

  it('keeps the search and the sort the old address carried', async () => {
    renderAt('/studio/~org/metadata/flow?source=runtime&q=urgent&sort=label.desc');
    await waitFor(() => expect(location()).toBe(`${LOOSE_FLOWS}&q=urgent&sort=label.desc`), { timeout: 8000 });
    expect(await screen.findByText('qa_urgent_alert_clone', {}, { timeout: 8000 })).toBeInTheDocument();
  });

  it('the list it lands on holds the clone and none of a package’s flows, read unscoped', async () => {
    renderAt('/studio/~org/automations');
    await looseListShown();
    // A package-scoped read cannot see a package-less row.
    const flowReads = mockClient.list.mock.calls.filter(([type]) => type === 'flow');
    expect(flowReads.length).toBeGreaterThan(0);
    for (const [, options] of flowReads) expect(options?.packageId).toBeUndefined();
    expect(screen.queryByText('showcase_urgent_task_alert')).toBeNull();
    expect(screen.queryByText('showcase_daily_digest')).toBeNull();
  });

  it('CONTROL: without the Loose filter the same leg lists the packaged flows too', async () => {
    renderAt('/studio/~all/metadata/flow');
    expect(await screen.findByText('qa_urgent_alert_clone', {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByText('showcase_urgent_task_alert')).toBeInTheDocument();
    expect(location()).toBe('/studio/~all/metadata/flow');
  });

  it('an empty Loose list is an empty list: no old scope guidance, no flow read', async () => {
    server.active.delete('flow/qa_urgent_alert_clone');
    renderAt('/studio/~org/automations');
    await waitFor(() => expect(location()).toBe(LOOSE_FLOWS), { timeout: 8000 });
    await waitFor(() => expect(mockClient.list.mock.calls.some(([type]) => type === 'flow')).toBe(true), { timeout: 8000 });
    await screen.findByTestId('studio-metadata-area', undefined, { timeout: 8000 });
    expect(screen.queryByText('qa_urgent_alert_clone')).toBeNull();
    expect(screen.queryByText('showcase_urgent_task_alert')).toBeNull();
    expect(document.body.textContent).not.toContain('The link names flow');
    expect(mockClient.layered).not.toHaveBeenCalled();
  });
});

describe('the Loose list is the retired scope’s page: what it draws, and for whom (objectstack#38150)', () => {
  it('the clone’s row opens its item page on the cross-package leg', async () => {
    renderAt(LOOSE_FLOWS);
    await looseListShown();
    const row = screen.getByText('qa_urgent_alert_clone').closest('tr') ?? screen.getByText('qa_urgent_alert_clone').closest('li');
    const link = (row ? within(row as HTMLElement).getAllByRole('link') : screen.getAllByRole('link')).find((a) =>
      (a.getAttribute('href') ?? '').split('?')[0] === CLONE_PAGE,
    );
    expect(link, 'a link to the clone’s item page').toBeTruthy();
    // The same address `packageLessItemPath` builds, which the palette and a package's address use.
    expect(packageLessItemPath({ type: 'flow', name: 'qa_urgent_alert_clone' })).toBe(CLONE_PAGE);
  });

  it('draws no menu row for the retired scope, no Changes row, no changes sheet, and no page under `~org`', async () => {
    server.drafts.push({ type: 'flow', name: 'qa_urgent_alert_clone', packageId: null });
    renderAt('/studio/~org/metadata/flow?source=runtime');
    await looseListShown();

    const menu = within(screen.getByTestId('studio-menu'));
    expect(menu.queryByTestId('studio-menu-entry-orgFlows')).toBeNull();
    for (const a of screen.getAllByRole('link')) expect(a.getAttribute('href') ?? '').not.toMatch(/^\/studio\/~org(\/|$|\?)/);
    // The Changes row was the scope's one door to its batch publish (objectstack#37456).
    expect(screen.queryByTestId('studio-scope-changes')).toBeNull();
    expect(screen.queryByTestId('studio-changes-count')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Changes/ })).toBeNull();
    // The sheet is a package's: the cross-package leg mounts none, so nothing here publishes a batch.
    expect(panelProps()).toBeNull();
    expect(server.publishedByRef).toEqual([]);
    expect(server.packageBatches).toEqual([]);
    // The leg is named by the package row's switcher, beside the way back to the apps home.
    const row = within(screen.getByTestId('studio-package-row'));
    expect(row.getByTestId('studio-pkg-switcher-name').textContent).toBe(t('engine.studio.menu.environment', 'en'));
    expect(row.getByTestId('studio-package-back')).toHaveAccessibleName('Leave App Studio and go back to your apps');
    expect(screen.queryByTestId('studio-right-slot')).toBeNull();
  });

  // The landing of a principal who may enter Studio and not open Setup → Packages
  // (`studioEntryFallbackPath`): measured on the real surface, not read off the redirect.
  it.each([
    ['may enter Studio and author', ['studio.access', 'manage_metadata']],
    ['may enter Studio alone', ['studio.access']],
    ['may open Setup but not its Packages page', ['studio.access', 'setup.access']],
  ] as const)('a principal who %s opens the list: it stays in Studio and lists the clone', async (_who, held) => {
    expect(studioEntryFallbackPath(held)).toBe(LOOSE_FLOWS);
    renderAt(studioEntryFallbackPath(held), held);
    await looseListShown();
    expect(screen.queryByTestId('outside-studio')).toBeNull();
    expect(screen.queryByTestId('studio-not-found')).toBeNull();
  });
});

describe('a link naming a package-less flow opens that flow’s page, not another flow (objectui#11553)', () => {
  it('the measured link, through the showcase pillar: lands on the clone’s item page on the cross-package leg', async () => {
    renderAt(`/studio/${SHOWCASE}/automations?surface=flow%3Aqa_urgent_alert_clone`);

    await waitFor(() => expect(location()).toBe(CLONE_PAGE), { timeout: 8000 });
    await waitFor(() => expect(mockClient.layered).toHaveBeenCalledWith('flow', 'qa_urgent_alert_clone', expect.anything()), {
      timeout: 8000,
    });
    // The defect's own signature: the package's first flow was opened instead.
    expect(mockClient.layered).not.toHaveBeenCalledWith('flow', 'showcase_urgent_task_alert');
    expect(mockClient.layered).not.toHaveBeenCalledWith('flow', 'showcase_urgent_task_alert', expect.anything());
  });

  it('the package’s own address naming the clone lands there too', async () => {
    renderAt(`/studio/${SHOWCASE}/metadata/flow/qa_urgent_alert_clone`);
    await waitFor(() => expect(location()).toBe(CLONE_PAGE), { timeout: 8000 });
  });

  it('a link naming a flow nowhere held opens no other flow, and says so', async () => {
    renderAt(`/studio/${SHOWCASE}/automations?surface=flow%3Anobody_has_this`);

    await screen.findByText('The link names flow “nobody_has_this”, which is not here.', undefined, { timeout: 8000 });
    expect(location()).toBe(`/studio/${SHOWCASE}/metadata/flow/nobody_has_this?package=${SHOWCASE}`);
    expect(mockClient.layered).not.toHaveBeenCalled();
  });
});

describe('the packaged control: a read-only package stays read-only (objectui#11124)', () => {
  it('opens the package’s flow and offers no edit', async () => {
    renderAt(`/studio/${SHOWCASE}/metadata/flow/showcase_urgent_task_alert`);
    await openedFlow('showcase_urgent_task_alert');

    await waitFor(() => expect(screen.getByRole('switch')).toBeDisabled());
    expect(screen.queryAllByRole('button', { name: 'Add connected node' })).toHaveLength(0);
  });
});

describe('a package-less flow is edited, and its draft published or discarded, from its item page (objectstack#38150)', () => {
  beforeEach(() => {
    // The platform's own row for the type (`allowRuntimeCreate: true`), read from the spec.
    const flowRow = DEFAULT_METADATA_TYPE_REGISTRY.find((row) => row.type === 'flow');
    expect(flowRow?.allowRuntimeCreate).toBe(true);
    registry.entries = [{ ...flowRow }];
    server.drafts.push(
      { type: 'flow', name: 'qa_urgent_alert_clone', packageId: null },
      { type: 'object', name: 'org_loose_object', packageId: null },
      { type: 'flow', name: 'showcase_daily_digest', packageId: SHOWCASE },
    );
  });

  it('Publish on the item page publishes that one draft, naming no package', async () => {
    renderAt(CLONE_PAGE);
    const publish = await screen.findByTestId('resource-draft-publish', undefined, { timeout: 8000 });
    expect(screen.getByTestId('resource-unpublished-changes')).toBeInTheDocument();
    await waitFor(() => expect(publish).toBeEnabled(), { timeout: 8000 });

    fireEvent.click(publish);
    await waitFor(() => expect(server.itemPublishes).toHaveLength(1), { timeout: 8000 });
    const [published] = server.itemPublishes;
    expect([published!.type, published!.name]).toEqual(['flow', 'qa_urgent_alert_clone']);
    expect(published!.options ?? {}).not.toHaveProperty('packageId');
    // One item, by reference: neither batch door is called.
    expect(server.publishedByRef).toEqual([]);
    expect(server.packageBatches).toEqual([]);
  });

  it('Discard on the item page drops that one draft, naming no package', async () => {
    renderAt(CLONE_PAGE);
    fireEvent.click(await screen.findByTestId('resource-draft-discard', undefined, { timeout: 8000 }));
    // The page's own confirm (objectui#13333): its action carries the discard's name.
    const dialog = await screen.findByRole('alertdialog', undefined, { timeout: 8000 });
    fireEvent.click(within(dialog).getByRole('button', { name: t('engine.edit.discardDraft', 'en') }));

    await waitFor(() => expect(server.itemResets).toHaveLength(1), { timeout: 8000 });
    const [reset] = server.itemResets;
    expect([reset!.type, reset!.name]).toEqual(['flow', 'qa_urgent_alert_clone']);
    expect(reset!.options).toMatchObject({ state: 'draft' });
    expect(reset!.options ?? {}).not.toHaveProperty('packageId');
    expect(server.itemPublishes).toEqual([]);
  });

  // objectstack#38150 — the retired scope's page opened the clone in the flow designer, editable, and an
  // edit there saved a draft bound to no package. The item page is that door now (the ruling keeps an
  // in-place save of a loose row open: comment 7184753035, question 2), so the same two facts are pinned on it.
  // The second entry is a read-only package's address that names the clone: the surface that opened on that
  // package redirects to the clone's page, which must not take the package's read-only state with it.
  it.each([
    ['its own address', CLONE_PAGE],
    ['a read-only package’s address that names it', `/studio/${SHOWCASE}/metadata/flow/qa_urgent_alert_clone`],
  ])('the item page opens writable, and an edit saved there writes a draft naming no package (%s)', async (_entry, url) => {
    // No draft of the clone is pending in this case: the plain edit of a live loose row.
    server.drafts = server.drafts.filter((d) => d.name !== 'qa_urgent_alert_clone');
    renderAt(url);
    await waitFor(() => expect(location()).toBe(CLONE_PAGE), { timeout: 8000 });
    const save = await screen.findByTestId('resource-save', undefined, { timeout: 8000 });
    // Writable: the designer's add controls are drawn, and Save waits only for an edit.
    expect(screen.getAllByRole('button', { name: 'Add connected node' }).length).toBeGreaterThan(0);
    expect(save).toBeDisabled();

    const label = await waitFor(() => {
      const input = document.getElementById('mdf-label') as HTMLInputElement | null;
      expect(input?.value).toBe('QA urgent alert clone');
      return input!;
    });
    fireEvent.change(label, { target: { value: 'QA urgent alert clone, edited' } });
    await waitFor(() => expect(save).toBeEnabled(), { timeout: 8000 });

    fireEvent.click(save);
    await waitFor(() => expect(server.saves).toHaveLength(1), { timeout: 8000 });
    const [saved] = server.saves;
    expect([saved!.type, saved!.name]).toEqual(['flow', 'qa_urgent_alert_clone']);
    expect(saved!.body.label).toBe('QA urgent alert clone, edited');
    expect(saved!.options?.mode).toBe('draft');
    expect(saved!.options ?? {}).not.toHaveProperty('packageId');
    // Save takes effect at once (objectstack#36902): that one item's own publish, naming no package either.
    await waitFor(() => expect(server.itemPublishes).toHaveLength(1), { timeout: 8000 });
    expect([server.itemPublishes[0]!.type, server.itemPublishes[0]!.name]).toEqual(['flow', 'qa_urgent_alert_clone']);
    expect(server.itemPublishes[0]!.options ?? {}).not.toHaveProperty('packageId');
    expect(server.packageBatches).toEqual([]);
  });

  it('CONTROL: a package draws no Changes row; its count is 概览\'s badge, and its sheet is not narrowed', async () => {
    renderAt(`/studio/${SHOWCASE}/metadata/flow/showcase_urgent_task_alert`);
    await openedFlow('showcase_urgent_task_alert');
    await waitFor(() => expect(screen.getByTestId('studio-menu-overview-pending')).toHaveTextContent('1'));
    expect(screen.queryByTestId('studio-scope-changes')).toBeNull();
    expect(panelProps()).not.toBeNull();
    expect(panelProps()?.packageId).toBe(SHOWCASE);
    expect(panelProps()?.include).toBeUndefined();
  });
});

/**
 * objectui#11591 — the "no designers" notice keys on the designer registry,
 * never on the absence of an open flow. On a deep-link miss no flow is open,
 * and the canvas chip used to read the registry for the OPEN flow's type —
 * none — so it said "No metadata designers are registered in this session…"
 * on a page whose designers are registered (this file registers `FlowPreview`
 * / `FlowInspector` above, and the controls below read the registry back).
 * That the notice still shows when the registry really is empty, open flow or
 * none, is pinned beside its other sites, in
 * `StudioDesignSurface.designerRegistryMissing.test.tsx`.
 *
 * objectstack#38150 — the card's measured miss was on the package-less page (a
 * link there naming a packaged flow), and its empty-list case was that scope's
 * list. Both pages are retired: their addresses redirect, pinned above. The
 * package page's miss and the open-flow control keep the rule.
 */
describe('a deep-link miss shows no "no designers" notice (objectui#11591)', () => {
  const NO_DESIGNERS = 'No metadata designers are registered';

  it('a package page’s miss', async () => {
    renderAt(`/studio/${SHOWCASE}/automations?surface=flow%3Anobody_has_this`);

    await screen.findByText('The link names flow “nobody_has_this”, which is not here.', undefined, { timeout: 8000 });
    expect(getMetadataPreview('flow')).toBe(FlowPreview);
    expect(document.body.textContent).not.toContain(NO_DESIGNERS);
    expect(screen.getByText('Visual orchestration · click a node to configure')).toBeInTheDocument();
    // No flow was opened in the missing one's place.
    expect(mockClient.layered).not.toHaveBeenCalled();
  });

  it('control: an open flow on the same page reads the same chip', async () => {
    renderAt(`/studio/${SHOWCASE}/metadata/flow/showcase_urgent_task_alert`);
    await openedFlow('showcase_urgent_task_alert');

    expect(screen.getByText('Visual orchestration · click a node to configure')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(NO_DESIGNERS);
  });
});

/**
 * objectstack#36903 — the retired Automations pillar's bookmarks, opened
 * through the REAL surface: each lands on the flow's own address with the
 * designer open on that flow. A read-only base's pair-added flow opens at the
 * base's address, writable at the pair (the designer reads the pair's flows
 * with the base's); the pair's own old address — where New similar sent the
 * author before this card — lands on the pair's own area.
 */
describe('an old Automations bookmark lands on the flow’s address, the designer open on it (objectstack#36903)', () => {
  const pairChip = () => screen.queryByTestId('studio-pair-item-chip');

  it('a package’s flow: its address on the package, the designer open read-only', async () => {
    renderAt(`/studio/${SHOWCASE}/automations?surface=flow%3Ashowcase_daily_digest`);

    await waitFor(() => expect(location()).toBe(`/studio/${SHOWCASE}/metadata/flow/showcase_daily_digest?package=${SHOWCASE}`), {
      timeout: 8000,
    });
    await openedFlow('showcase_daily_digest');
    await waitFor(() => expect(screen.getByRole('switch')).toBeDisabled());
    expect(mockClient.layered).not.toHaveBeenCalledWith('flow', 'showcase_urgent_task_alert');
  });

  describe('a read-only base with a pair', () => {
    beforeEach(() => {
      listing.pair = true;
      seed(flow('showcase_alert_copy', 'Alert copy', PAIR));
    });

    it('the base’s old address naming a pair-added flow: the base’s address, open writable, with the pair chip', async () => {
      renderAt(`/studio/${SHOWCASE}/automations?surface=flow%3Ashowcase_alert_copy`);

      await waitFor(() => expect(location()).toBe(`/studio/${SHOWCASE}/metadata/flow/showcase_alert_copy?package=${SHOWCASE}`), {
        timeout: 8000,
      });
      await openedFlow('showcase_alert_copy');
      await waitFor(() => expect(screen.getByRole('switch')).toBeEnabled(), { timeout: 8000 });
      expect(pairChip()).toBeInTheDocument();
    });

    it('the pair’s old address: the pair’s own address, the copy open writable', async () => {
      renderAt(`/studio/${PAIR}/automations?surface=flow%3Ashowcase_alert_copy`);

      await waitFor(() => expect(location().split('?')[0]).toBe(`/studio/${PAIR}/metadata/flow/showcase_alert_copy`), {
        timeout: 8000,
      });
      await openedFlow('showcase_alert_copy');
      await waitFor(() => expect(screen.getByRole('switch')).toBeEnabled(), { timeout: 8000 });
    });

    // CONTROL: with the pair listed, the base's own flow stays read-only on the base.
    it('CONTROL: the base’s own flow, through the same old address, stays read-only and carries no pair chip', async () => {
      renderAt(`/studio/${SHOWCASE}/automations?surface=flow%3Ashowcase_daily_digest`);

      await waitFor(() => expect(location()).toBe(`/studio/${SHOWCASE}/metadata/flow/showcase_daily_digest?package=${SHOWCASE}`), {
        timeout: 8000,
      });
      await openedFlow('showcase_daily_digest');
      await waitFor(() => expect(screen.getByRole('switch')).toBeDisabled());
      expect(pairChip()).toBeNull();
    });
  });
});
