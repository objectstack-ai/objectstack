// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40005 — a flow's "New similar" copy opens with its landing strip
 * THROUGH the area. The copy's address names no `?package=`, so the area's
 * redirect (`areaLocationRedirect`) settles it first; the strip rides the
 * navigation's state, which the redirect must carry across, or the copy's
 * designer mounts with no word that it is a copy (checklist
 * `automation.setup-packaged-automation-board` acceptance[6]).
 *
 * The harness is `AutomationsPillar.newSimilar-28567`'s (the metadata server
 * doubled at the client, the `/automation` doors at `fetch`), with the real
 * `StudioMetadataArea` mounted where that suite mounts the pillar alone.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
// The surface reaches `@objectstack/lint` through dynamic imports: its first load is paid at collection.
import '@objectstack/lint';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';

const WRITABLE = 'com.acme.app';

const NOTICE =
  'The copy is switched off and does not run until you switch it on, ' +
  'and it still uses the same subflows, actions and objects as the original.';

const FLOW = {
  name: 'approval',
  label: 'Approval',
  type: 'autolaunched',
  status: 'active',
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
  edges: [{ id: 'e1', source: 'start', target: 'end' }],
};

/** The server's state: the flows each package holds, and the clone door's next answer. */
const server = vi.hoisted(() => ({
  flows: {} as Record<string, Array<{ name: string; label: string }>>,
  clone: null as null | { status: number; body: unknown },
  canAuthor: true,
  /** The engine's `_status` rows; `null` answers 404 (the pillar's documented fallback). */
  status: null as null | Array<{ name: string; enabled: boolean; bound: boolean }>,
}));

const mockClient = vi.hoisted(() => ({
  list: vi.fn(async (_type: string, opts?: { packageId?: string }) => (opts?.packageId ? server.flows[opts.packageId] ?? [] : [])),
  listDrafts: vi.fn(async () => []),
  listTypes: vi.fn(async () => ({ entries: [] })),
  get: vi.fn(async () => null),
  references: vi.fn(async () => []),
  layered: vi.fn(async (_t: string, name: string) => ({
    code: null,
    overlay: null,
    effective: { ...FLOW, name, label: name === 'approval' ? 'Approval' : 'Approval (copy)' },
    lock: 'none',
  })),
  getDraft: vi.fn(async (type: string, name: string) => {
    throw Object.assign(new Error(`No pending draft exists for ${type}/${name}.`), { code: 'NO_DRAFT', status: 404 });
  }),
  save: vi.fn(async (type: string, name: string, item: unknown) => ({ type, name, item })),
  reset: vi.fn(async () => ({})),
}));

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return { ...mod, useMetadataClient: () => mockClient, useMetadataTypes: () => ({ entries: [] }) };
});

// The area reads which packages are writable from the listed manifests.
vi.mock('./packageSummaryRead', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchListedPackageSummaries: vi.fn(
    async () => new Map([[WRITABLE, { id: WRITABLE, name: 'App', writable: true, manifest: {} }]]),
  ),
  fetchPackageSummaries: vi.fn(async () => []),
}));

vi.mock('@object-ui/react', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@object-ui/react')>();
  return { ...mod, useAdapter: () => dataSource };
});

vi.mock('../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => server.canAuthor,
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { StudioMetadataArea } from './StudioMetadataArea';
import { createEmptyDataSource } from './__tests__/emptyDataSource';
import { registerMetadataPreview } from '../metadata-admin/preview-registry';
import { FlowPreview } from '../metadata-admin/previews/FlowPreview';
// The source under test reaches these dynamic imports (the command palette's
// record preview, the drafts panel's lint, the code editor): their first load
// is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@object-ui/plugin-detail';

const dataSource = createEmptyDataSource();
// The flow header's meta (its Status pill) draws only over a registered flow preview.
registerMetadataPreview('flow', FlowPreview);

// ── The `/automation` doors, doubled at `fetch` ───────────────────────────

const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith('/clone') && server.clone) {
    return new Response(JSON.stringify(server.clone.body), {
      status: server.clone.status,
      headers: { 'content-type': 'application/json' },
    });
  }
  if (url.split('?')[0].endsWith('/automation/_status') && server.status) {
    return new Response(JSON.stringify({ success: true, data: { flows: server.status, total: server.status.length } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  // `/automation/_status` unset: "absent", the pillar's documented fallback.
  return new Response('null', { status: 404, headers: { 'content-type': 'application/json' } });
});
vi.stubGlobal('fetch', fetchMock);

const cloneCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/clone'));

/** The clone door's success answer (`CloneFlowResponseSchema`); `noticeCode` only when given. */
function landedIn(packageId: string | undefined, noticeCode?: string) {
  return {
    status: 200,
    body: {
      success: true,
      data: {
        flow: { ...FLOW, name: 'approval_copy', label: 'Approval (copy)', status: 'obsolete' },
        ...(packageId ? { packageId } : {}),
        notice: NOTICE,
        ...(noticeCode === undefined ? {} : { noticeCode }),
      },
    },
  };
}


beforeEach(() => {
  server.flows = { [WRITABLE]: [{ name: 'approval', label: 'Approval' }] };
  server.clone = null;
  server.canAuthor = true;
  server.status = null;
  fetchMock.mockClear();
  for (const fn of Object.values(mockClient)) (fn as unknown as { mockClear: () => void }).mockClear();
});

afterEach(cleanup);

function Where() {
  const loc = useLocation();
  return <span data-testid="where">{`${loc.pathname}${loc.search}`}</span>;
}

/** The area keyed by package, as the Studio surface mounts it. */
function PackageArea() {
  const { pathname } = useLocation();
  const packageId = decodeURIComponent(pathname.split('/')[2] ?? '');
  return <StudioMetadataArea key={packageId} packageId={packageId} />;
}

function mount(url: string) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/studio/:pkg/metadata/*" element={<><PackageArea /><Where /></>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('a flow copy opens through the area with its landing strip (objectstack#40005)', () => {
  it('the area settles the copy\'s address and the strip survives the redirect', async () => {
    mount(`/studio/${WRITABLE}/metadata/flow/approval?package=${WRITABLE}`);
    await waitFor(() => expect(screen.getByTestId('auto-canvas-caption')).toHaveTextContent('Approval'), { timeout: 8000 });
    fireEvent.pointerDown(await screen.findByTestId('studio-detail-more'), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByTestId('auto-item-new-similar'));
    const dialog = await screen.findByTestId('auto-new-similar-dialog');
    server.clone = landedIn(WRITABLE);
    server.flows[WRITABLE] = [...server.flows[WRITABLE], { name: 'approval_copy', label: 'Approval (copy)' }];
    fireEvent.click(within(dialog).getByTestId('auto-new-similar-submit'));

    await waitFor(() => expect(cloneCalls()).toHaveLength(1));
    // The area's redirect ran: the copy's address now names its package.
    await waitFor(() =>
      expect(screen.getByTestId('where').textContent).toBe(
        `/studio/${WRITABLE}/metadata/flow/approval_copy?package=${WRITABLE}`,
      ),
    );
    await waitFor(() => expect(screen.getByTestId('auto-canvas-caption')).toHaveTextContent('Approval (copy)'), {
      timeout: 8000,
    });
    expect(await screen.findByTestId('auto-new-similar-strip')).toHaveTextContent(
      `Saved the copy approval_copy in package ${WRITABLE}.`,
    );
    expect(screen.getByTestId('auto-new-similar-notice').textContent).toBe(NOTICE);
  });
});
