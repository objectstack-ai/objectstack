// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44357 — Studio's list of flows marks the flows that are switched
 * off, with the word the open flow's header uses. On the real list page inside
 * the area's host, and the real flow designer for the way there and back:
 *
 *  - a writable package's flow by its own `status`, with no `_status` read; a
 *    flow that is on, or a draft, carries no mark;
 *  - switched on in the open flow, the mark is gone on the way back; a refused
 *    switch leaves it;
 *  - a read-only package's flow by its `GET /automation/_status` row, never by
 *    its `status`, read once per open of the list; a flow its customization
 *    package adds by its own `status`;
 *  - while that read is pending, or failed, no mark and a working list.
 */

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/spec/identity';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useParams } from 'react-router-dom';

const PKG = 'com.acme.repair';
const BASE = `/studio/${PKG}/metadata`;

type Item = Record<string, unknown>;
const server = vi.hoisted(() => ({
  live: [] as Array<Record<string, unknown>>,
  draft: null as null | Record<string, unknown>,
  refuse: false,
  writable: true,
}));

const flow = (name: string, status: string, over: Item = {}): Item => ({
  name,
  label: `Flow ${name}`,
  type: 'autolaunched',
  status,
  _packageId: PKG,
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
  edges: [{ id: 'e1', source: 'start', target: 'end' }],
  ...over,
});

const CLIENT = vi.hoisted(() => {
  const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  const rows = (type: string) => (type === 'flow' || type === 'object' ? copy(server.live) : []);
  return {
    list: async (type: string) => rows(type),
    listResponse: async (type: string) => ({ items: rows(type) }),
    listDrafts: async () => [],
    listTypes: async () => ({ entries: [] }),
    get: async () => null,
    references: async () => [],
    layered: async (_type: string, name: string) => {
      const effective = copy(server.live.find((f) => f.name === name) ?? null);
      return { code: null, overlay: effective, overlayScope: 'env', effective, draft: null, editable: true, deletable: true, resettable: false, lock: 'none' };
    },
    getDraft: async (type: string, name: string) => {
      throw Object.assign(new Error(`No pending draft exists for ${type}/${name}.`), { code: 'NO_DRAFT', status: 404 });
    },
    save: async (type: string, name: string, item: Record<string, unknown>) => {
      if (server.refuse) throw Object.assign(new Error('The save was refused.'), { code: 'PERMISSION_DENIED', status: 403 });
      server.draft = copy(item);
      return { type, name, item };
    },
    publish: async (_type: string, name: string) => {
      server.live = server.live.map((f) => (f.name === name && server.draft ? { ...server.draft, _packageId: f._packageId } : f));
      server.draft = null;
      return { success: true };
    },
    reset: async () => ({}),
  };
});

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({ loading: false, error: null, entries: [{ type: 'flow', label: 'Flow', allowRuntimeCreate: true }] }),
}));
vi.mock('../studio-design/packageSummaryRead', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchPackageSummaries: async () => [],
  fetchListedPackageSummaries: async () =>
    new Map([[PKG, { id: PKG, name: 'Repair', writable: server.writable, manifest: {} }]]),
}));
vi.mock('../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => true,
}));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => dataSource,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn(), warning: vi.fn() } }));

import { MetadataResourceListPage } from './ResourceListPage';
import { AutomationsPillar } from '../studio-design/AutomationsPillar';
import { createEmptyDataSource } from '../studio-design/__tests__/emptyDataSource';
import { StudioSaveHarness } from '../studio-design/__tests__/studioSaveHarness';
import { MetadataAreaHostContext } from './metadataAreaHost';
import { registerDefaultMetadataSchemas } from './default-schemas';
import { registerMetadataPreview } from './preview-registry';
import { registerMetadataInspector } from './inspector-registry';
import { FlowPreview } from './previews/FlowPreview';
import { FlowInspector } from './inspectors/FlowInspector';
import { t } from './i18n';
import '@object-ui/plugin-detail';

const dataSource = createEmptyDataSource();
registerDefaultMetadataSchemas();
registerMetadataPreview('flow', FlowPreview);
registerMetadataInspector('flow', FlowInspector);

const OFF = t('engine.studio.auto.off', 'en');
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
/** The engine's answer to `GET /automation/_status`. */
let engine: () => Promise<Response>;
const rowsAnswer = (...flows: Item[]) => json(200, { success: true, data: { flows } });
const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
  String(input).endsWith('/automation/_status') ? engine() : json(404, { success: false }),
);
const statusReads = () => fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/automation/_status')).length;

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  Object.assign(server, { live: [], draft: null, refuse: false, writable: true });
  engine = async () => json(404, null);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function OpenFlow() {
  const { name = '' } = useParams();
  return (
    <>
      <Link to={`${BASE}/flow`}>back to the list</Link>
      <StudioSaveHarness>
        <AutomationsPillar packageId={PKG} flowName={name} readOnly={!server.writable} />
      </StudioSaveHarness>
    </>
  );
}

function mount(type = 'flow', packageId: string | null = PKG) {
  render(
    <MetadataAreaHostContext.Provider value={{ packageId, readOnly: packageId !== null && !server.writable, basePath: BASE }}>
      <MemoryRouter initialEntries={[`${BASE}/${type}`]}>
        <Routes>
          <Route path={`${BASE}/:type`} element={<MetadataResourceListPage />} />
          <Route path={`${BASE}/:type/:name`} element={<OpenFlow />} />
        </Routes>
      </MemoryRouter>
    </MetadataAreaHostContext.Provider>,
  );
}

const nameCell = (name: string) => screen.getByTestId(`metadata-row-${name}`);
const marked = () =>
  screen
    .queryAllByTestId('flow-off-mark')
    .map((mark) => mark.closest('[data-testid^="metadata-row-"]')!.getAttribute('data-testid')!.slice('metadata-row-'.length));
const listed = (name: string) => screen.findByTestId(`metadata-row-${name}`, undefined, { timeout: 8000 });

/** Open `nightly` from the list and flip its switch, which must read off. */
async function openAndFlip(): Promise<HTMLElement> {
  fireEvent.click(within(await listed('nightly')).getByRole('link'));
  const toggle = await screen.findByRole('switch', undefined, { timeout: 8000 });
  await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'), { timeout: 8000 });
  fireEvent.click(toggle);
  return toggle;
}

describe('the "switched off" mark in Studio\'s list of flows (objectstack#44357)', () => {
  it('a writable package: marked by the flow\'s own status, with a word; on and draft are not; `_status` is not read', async () => {
    server.live = [flow('nightly', 'obsolete'), flow('weekly', 'invalid'), flow('manual', 'active'), flow('sketch', 'draft')];
    mount();
    await listed('nightly');
    expect(marked().sort()).toEqual(['nightly', 'weekly']);
    expect(nameCell('nightly')).toHaveTextContent(OFF);
    expect(statusReads()).toBe(0);
  }, 30_000);

  it('the name gives way to the mark: the cell is bounded, the link truncates, the badge never shrinks', async () => {
    server.live = [flow('nightly', 'obsolete')];
    mount();
    const cell = await listed('nightly');
    expect(cell).toHaveClass('max-w-full');
    expect(within(cell).getByRole('link')).toHaveClass('truncate');
    expect(within(cell).getByTestId('flow-off-mark')).toHaveClass('shrink-0');
  }, 30_000);

  it('switched on in the open flow, the mark is gone back in the list, and after a reload', async () => {
    server.live = [flow('nightly', 'obsolete'), flow('weekly', 'obsolete')];
    mount();
    const toggle = await openAndFlip();
    await waitFor(() => expect(server.live[0].status).toBe('active'), { timeout: 8000 });
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));
    fireEvent.click(screen.getByText('back to the list'));
    await listed('nightly');
    expect(marked()).toEqual(['weekly']);
    cleanup();
    mount();
    await listed('nightly');
    expect(marked()).toEqual(['weekly']);
  }, 40_000);

  it('a refused switch: back in the list the mark still stands', async () => {
    server.live = [flow('nightly', 'obsolete')];
    server.refuse = true;
    mount();
    const toggle = await openAndFlip();
    await screen.findByText('The save was refused.', { exact: false }, { timeout: 8000 });
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
    fireEvent.click(screen.getByText('back to the list'));
    await listed('nightly');
    expect(marked()).toEqual(['nightly']);
  }, 40_000);

  it('a read-only package: marked by the engine\'s row, not the status; one read per open; a flow its pair adds by its own status', async () => {
    server.writable = false;
    server.live = [
      flow('digest', 'active'),
      flow('second', 'active'),
      flow('running', 'obsolete'),
      flow('added', 'obsolete', { _packageId: `${PKG}.custom` }),
    ];
    let digestOn = false;
    engine = async () =>
      rowsAnswer(
        { name: 'digest', packageId: PKG, enabled: digestOn, bound: false },
        { name: 'second', packageId: PKG, enabled: false, bound: false },
        { name: 'running', packageId: PKG, enabled: true, bound: true },
        { name: 'added', enabled: true, bound: true },
      );
    mount();
    await listed('digest');
    await waitFor(() => expect(marked().sort()).toEqual(['added', 'digest', 'second']));
    expect(statusReads()).toBe(1);
    // Switched on through the activation door meanwhile: the next open asks again.
    cleanup();
    await act(async () => {});
    digestOn = true;
    mount();
    await listed('digest');
    await waitFor(() => expect(marked().sort()).toEqual(['added', 'second']));
    expect(statusReads()).toBe(2);
  }, 30_000);

  it('`_status` late: no mark until it lands, whatever the status says; then the mark', async () => {
    server.writable = false;
    server.live = [flow('digest', 'active'), flow('running', 'obsolete')];
    let land!: (r: Response) => void;
    engine = () => new Promise((resolve) => (land = resolve));
    mount();
    await listed('digest');
    await waitFor(() => expect(statusReads()).toBe(1));
    expect(marked()).toEqual([]);
    // The mark's room is kept, unseen and unread, so the columns do not move when it lands.
    expect(within(nameCell('digest')).getByTestId('flow-off-room')).toHaveClass('invisible');
    expect(within(nameCell('digest')).getByTestId('flow-off-room')).toHaveAttribute('aria-hidden', 'true');
    await act(async () =>
      land(rowsAnswer({ name: 'digest', enabled: false, bound: false }, { name: 'running', enabled: true, bound: true })),
    );
    await waitFor(() => expect(marked()).toEqual(['digest']));
  }, 30_000);

  it.each([
    ['refused', async () => json(503, { success: false })],
    ['unreachable', async () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('`_status` %s: no mark, and the list works', async (_case, answer) => {
    server.writable = false;
    server.live = [flow('digest', 'obsolete')];
    engine = answer;
    mount();
    await listed('digest');
    await waitFor(() => expect(statusReads()).toBe(1));
    await act(async () => {});
    expect(marked()).toEqual([]);
    expect(within(nameCell('digest')).getByRole('link')).toHaveAttribute('href', expect.stringContaining('/flow/digest'));
  }, 30_000);

  it('the cross-package list asks each row\'s own package', async () => {
    server.live = [flow('nightly', 'obsolete'), flow('digest', 'active', { _packageId: 'com.vendor.app' })];
    engine = async () => rowsAnswer({ name: 'digest', enabled: false, bound: false }, { name: 'nightly', enabled: true, bound: true });
    mount('flow', null);
    await listed('digest');
    await waitFor(() => expect(marked().sort()).toEqual(['digest', 'nightly']));
  }, 30_000);

  it('CONTROL — only for flows: an object with such a status carries no mark', async () => {
    server.live = [flow('nightly', 'obsolete')];
    mount('object');
    await listed('nightly');
    expect(marked()).toEqual([]);
  }, 30_000);
});
