// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#28567 (ADR-0146 D4 · Q6) — "New similar" in the Automations
 * pillar's ⋯ menu, over the flow clone door (`POST /automation/<name>/clone`).
 *
 * The pins, each against a control that discriminates it:
 *  - on a read-only base the request carries NO `package` (the door picks the
 *    paired `<base>.custom`), and the copy opens in the package the answer
 *    named, on that package's Automations pillar, with the door's sentence
 *    shown as sent; the base's menu draws no Delete;
 *  - on a writable package the request names the open package, and the copy
 *    opens in this pillar after a re-read, Delete still offered;
 *  - a `409` (name taken) is the server's sentence, verbatim, the dialog stays
 *    open on the names typed, and nothing opens;
 *  - an answer that names no package opens nothing and says so;
 *  - without `manage_metadata` the item draws disabled, and nothing is sent.
 *
 * The harness is `AutomationsPillar.deleteFlow-27356`'s: the metadata server
 * doubled at the client, the `/automation` doors doubled at `fetch`, and the
 * pillar mounted under the Studio's package route, keyed by package as the
 * surface mounts it, so a navigation to another package remounts it.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { I18nProvider, createI18n } from '@object-ui/i18n';
// The surface reaches `@objectstack/lint` through dynamic imports: its first load is paid at collection.
import '@objectstack/lint';
// The reach also holds a lazy `@objectstack/metadata-core` load (a tool binding's
// fields); it is paid at collection as well (`check:test-source-alias`).
import '@objectstack/metadata-core';
// objectstack#29727 — the zh pins read the studio zh catalogue, which loads lazily.
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
await loadStudioCatalogue('zh');

const BASE = 'com.acme.crm';
const PAIR = 'com.acme.crm.custom';
const WRITABLE = 'com.acme.app';

const NOTICE =
  'The copy is switched off and does not run until you switch it on, ' +
  'and it still uses the same subflows, actions and objects as the original.';
const TAKEN =
  'A flow named "approval_copy" already exists. The automation engine keys flows by bare name, so a clone takes a NEW name.';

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
  /** `'entry'`: the real hook, under the console's Studio gate (objectstack#41209). */
  canAuthor: true as boolean | 'entry',
  /** The engine's `_status` rows; `null` answers 404 (the pillar's documented fallback). */
  status: null as null | Array<{ name: string; enabled: boolean; bound: boolean }>,
  /** Each package's served namespace; empty answers the package list with 404. */
  namespaces: {} as Record<string, string>,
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

vi.mock('./packages-io', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./packages-io')>();
  return { ...mod, fetchPackages: vi.fn(async () => []) };
});

vi.mock('@object-ui/react', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@object-ui/react')>();
  return { ...mod, useAdapter: () => dataSource };
});

vi.mock('../../hooks/useCanAuthorMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../hooks/useCanAuthorMetadata')>();
  return {
    ...mod,
    useCanAuthorMetadata: () => {
      const real = mod.useCanAuthorMetadata();
      return server.canAuthor === 'entry' ? real : server.canAuthor;
    },
  };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { AutomationsPillar } from './StudioDesignSurface';
import { StudioEntryPermissionsProvider } from './studioEntryPermissions';
import { t } from '../metadata-admin/i18n';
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
  if (url.endsWith('/packages/summary') && Object.keys(server.namespaces).length > 0) {
    const packages = Object.entries(server.namespaces).map(([id, namespace]) => ({ manifest: { id, namespace }, writable: id === WRITABLE }));
    return new Response(JSON.stringify({ success: true, data: { packages } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  // `/automation/_status` unset: "absent", the pillar's documented fallback.
  return new Response('null', { status: 404, headers: { 'content-type': 'application/json' } });
});
vi.stubGlobal('fetch', fetchMock);

const cloneCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/clone'));
const statusReads = () => fetchMock.mock.calls.filter(([u]) => String(u).split('?')[0].endsWith('/automation/_status')).length;
const cloneBody = (i = 0) => JSON.parse(String(cloneCalls()[i][1]?.body));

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
  server.flows = { [BASE]: [{ name: 'approval', label: 'Approval' }], [WRITABLE]: [{ name: 'approval', label: 'Approval' }], [PAIR]: [] };
  server.clone = null;
  server.canAuthor = true;
  server.status = null;
  server.namespaces = {};
  fetchMock.mockClear();
  for (const fn of Object.values(mockClient)) (fn as unknown as { mockClear: () => void }).mockClear();
});

afterEach(cleanup);

/** The pathname + search the router is on, for the navigation pins. */
function Where() {
  const loc = useLocation();
  return <span data-testid="where">{`${loc.pathname}${loc.search}`}</span>;
}

/**
 * The flow's address in a package's area, the designer keyed by package and
 * flow as the area mounts it (objectstack#36903).
 */
function PackageRoute({ readOnlyIds }: { readOnlyIds: readonly string[] }) {
  const { pkg = '', name = '' } = useParams();
  return <AutomationsPillar key={`${pkg}/${name}`} packageId={pkg} flowName={name} readOnly={readOnlyIds.includes(pkg)} />;
}

function mount(packageId: string, readOnlyIds: readonly string[] = [], lang: 'en' | 'zh' = 'en') {
  const tree = (
    <MemoryRouter initialEntries={[`/studio/${packageId}/metadata/flow/approval`]}>
      <Routes>
        <Route path="/studio/:pkg/metadata/flow/:name" element={<><PackageRoute readOnlyIds={readOnlyIds} /><Where /></>} />
      </Routes>
    </MemoryRouter>
  );
  if (lang === 'en') {
    render(tree);
    return;
  }
  const zh = createI18n({ defaultLanguage: 'zh', detectBrowserLanguage: false, resources: { zh: {} } });
  render(<I18nProvider instance={zh}>{tree}</I18nProvider>);
}

/** Open the ⋯ menu on the open flow. */
async function openMenu(): Promise<void> {
  expect(await screen.findByTestId('auto-canvas-caption', undefined, { timeout: 8000 })).toHaveTextContent('Approval');
  fireEvent.pointerDown(await screen.findByTestId('studio-detail-more'), { button: 0, ctrlKey: false });
}

/** Pick New similar: its dialog. */
async function openNewSimilar(): Promise<HTMLElement> {
  await openMenu();
  fireEvent.click(await screen.findByTestId('auto-item-new-similar'));
  return screen.findByTestId('auto-new-similar-dialog');
}

describe('Automations — New similar on a flow (#28567)', () => {
  it('on a read-only base sends no target, and opens the copy in the package the answer named, with its sentence as sent', async () => {
    server.clone = landedIn(PAIR);
    mount(BASE, [BASE]);
    await openMenu();
    // The base offers no Delete: its flows are the package's.
    expect(await screen.findByTestId('auto-item-new-similar')).toBeInTheDocument();
    expect(screen.queryByTestId('auto-item-delete')).toBeNull();
    fireEvent.click(screen.getByTestId('auto-item-new-similar'));
    const dialog = await screen.findByTestId('auto-new-similar-dialog');
    // Both names mandatory, on a submittable default.
    expect(within(dialog).getByTestId('auto-new-similar-name')).toHaveValue('approval_copy');
    expect(within(dialog).getByTestId('auto-new-similar-label')).toHaveValue('Approval (copy)');

    server.flows[PAIR] = [{ name: 'approval_copy', label: 'Approval (copy)' }];
    fireEvent.click(within(dialog).getByTestId('auto-new-similar-submit'));

    await waitFor(() => expect(cloneCalls()).toHaveLength(1));
    expect(String(cloneCalls()[0][0])).toMatch(/\/automation\/approval\/clone$/);
    expect(cloneCalls()[0][1]?.method).toBe('POST');
    // EXACTLY the two members: no `package`, so the door picks the pair.
    expect(cloneBody()).toEqual({ name: 'approval_copy', label: 'Approval (copy)' });

    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent(`/studio/${PAIR}/metadata/flow/approval_copy`),
    );
    expect(await screen.findByTestId('auto-canvas-caption', undefined, { timeout: 8000 })).toHaveTextContent('Approval (copy)');
    const strip = await screen.findByTestId('auto-new-similar-strip');
    expect(strip).toHaveTextContent(`Saved the copy approval_copy in package ${PAIR}.`);
    // The door's sentence, VERBATIM.
    expect(screen.getByTestId('auto-new-similar-notice').textContent).toBe(NOTICE);
    // No lineage (ADR-0126 §9): nothing names what the copy was made from.
    expect(strip).not.toHaveTextContent(/based on|copied from|Approval"/i);
    expect(screen.queryByTestId('auto-new-similar-dialog')).toBeNull();
  });

  it('on a writable package sends that package as the target, and opens the copy on its own address', async () => {
    server.clone = landedIn(WRITABLE);
    mount(WRITABLE);
    await openMenu();
    // CONTROL: a writable package's flow keeps its Delete beside New similar.
    expect(await screen.findByTestId('auto-item-delete')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('auto-item-new-similar'));
    const dialog = await screen.findByTestId('auto-new-similar-dialog');
    fireEvent.change(within(dialog).getByTestId('auto-new-similar-name'), { target: { value: 'approval_escalation' } });
    fireEvent.change(within(dialog).getByTestId('auto-new-similar-label'), { target: { value: 'Escalation approval' } });
    server.clone = {
      status: 200,
      body: { success: true, data: { flow: { ...FLOW, name: 'approval_escalation', label: 'Escalation approval' }, packageId: WRITABLE, notice: NOTICE } },
    };
    server.flows[WRITABLE] = [...server.flows[WRITABLE], { name: 'approval_escalation', label: 'Escalation approval' }];
    fireEvent.click(within(dialog).getByTestId('auto-new-similar-submit'));

    await waitFor(() => expect(cloneCalls()).toHaveLength(1));
    expect(cloneBody()).toEqual({ name: 'approval_escalation', label: 'Escalation approval', package: WRITABLE });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`/studio/${WRITABLE}/metadata/flow/approval_escalation`));
    await waitFor(() => expect(mockClient.layered.mock.calls.map(([, n]) => n)).toContain('approval_escalation'));
    expect(await screen.findByTestId('auto-new-similar-strip')).toHaveTextContent(
      `Saved the copy approval_escalation in package ${WRITABLE}.`,
    );
    expect(screen.getByTestId('auto-new-similar-notice').textContent).toBe(NOTICE);
  });

  // objectstack#42773: the bare name of a flow two packages hold is refused.
  it.each([[BASE, [BASE], 'base'], [WRITABLE, [], 'mine']] as const)('copies the flow of the open package, %s, by its address', async (pkg, readOnlyIds, namespace) => {
    server.namespaces = { [BASE]: 'base', [WRITABLE]: 'mine' };
    server.clone = landedIn(pkg === BASE ? PAIR : WRITABLE);
    mount(pkg, readOnlyIds);
    const dialog = await openNewSimilar();
    fireEvent.click(within(dialog).getByTestId('auto-new-similar-submit'));
    await waitFor(() => expect(cloneCalls()).toHaveLength(1));
    expect(String(cloneCalls()[0][0]).endsWith(`/automation/${namespace}/approval/clone`)).toBe(true);
  });

  it('shows a 409 verbatim, keeps the dialog open on the names typed, and opens nothing', async () => {
    server.clone = { status: 409, body: { success: false, error: { code: 'RESOURCE_CONFLICT', message: TAKEN } } };
    mount(BASE, [BASE]);
    const dialog = await openNewSimilar();
    fireEvent.click(within(dialog).getByTestId('auto-new-similar-submit'));
    expect(await within(dialog).findByTestId('auto-new-similar-refusal')).toHaveTextContent(TAKEN);
    expect(within(dialog).getByTestId('auto-new-similar-refusal').textContent).toBe(TAKEN);
    expect(screen.getByTestId('auto-new-similar-dialog')).toBeInTheDocument();
    expect(within(dialog).getByTestId('auto-new-similar-name')).toHaveValue('approval_copy');
    expect(screen.getByTestId('where')).toHaveTextContent(`/studio/${BASE}/metadata/flow/approval`);
    expect(screen.queryByTestId('auto-new-similar-strip')).toBeNull();
  });

  it('shows any other refusal verbatim too (a 422 on the target)', async () => {
    const sentence = 'Package com.acme.app is read-only: a flow is written into a writable package.';
    server.clone = { status: 422, body: { success: false, error: { code: 'WRITABLE_PACKAGE_REQUIRED', message: sentence } } };
    mount(WRITABLE);
    const dialog = await openNewSimilar();
    fireEvent.click(within(dialog).getByTestId('auto-new-similar-submit'));
    expect((await within(dialog).findByTestId('auto-new-similar-refusal')).textContent).toBe(sentence);
  });

  it('an answer that names no package opens nothing and says so', async () => {
    server.clone = landedIn(undefined);
    mount(BASE, [BASE]);
    const dialog = await openNewSimilar();
    fireEvent.click(within(dialog).getByTestId('auto-new-similar-submit'));
    const strip = await screen.findByTestId('auto-new-similar-strip');
    expect(strip).toHaveTextContent('does not name the package it landed in, so nothing was opened');
    expect(screen.getByTestId('auto-new-similar-notice').textContent).toBe(NOTICE);
    expect(screen.getByTestId('where')).toHaveTextContent(`/studio/${BASE}/metadata/flow/approval`);
    expect(screen.getByTestId('auto-canvas-caption')).toHaveTextContent('Approval');
  });

  it('without manage_metadata the item is disabled and says why, and nothing is sent', async () => {
    server.canAuthor = false;
    mount(BASE, [BASE]);
    await openMenu();
    const item = await screen.findByTestId('auto-item-new-similar');
    expect(item).toHaveAttribute('data-disabled');
    expect(item).toHaveAttribute('title', expect.stringContaining('Manage Metadata'));
    fireEvent.click(item);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('auto-new-similar-dialog')).toBeNull();
    expect(cloneCalls()).toHaveLength(0);
  });

  // objectstack-ai/objectstack#41209 — the console mounts Studio with no
  // session permission provider; the entry gate's loaded set answers.
  it.each([
    [['studio.access'], true],
    [['studio.access', 'manage_metadata'], false],
  ] as const)('under the Studio gate holding %j, New similar is disabled: %s', async (entrySet, disabled) => {
    server.canAuthor = 'entry';
    render(
      <StudioEntryPermissionsProvider value={entrySet}>
        <MemoryRouter initialEntries={[`/studio/${BASE}/metadata/flow/approval`]}>
          <Routes>
            <Route path="/studio/:pkg/metadata/flow/:name" element={<PackageRoute readOnlyIds={[BASE]} />} />
          </Routes>
        </MemoryRouter>
      </StudioEntryPermissionsProvider>,
    );
    await openMenu();
    const item = await screen.findByTestId('auto-item-new-similar');
    if (disabled) {
      expect(item).toHaveAttribute('data-disabled');
      expect(item).toHaveAttribute('title', expect.stringContaining('Manage Metadata'));
    } else {
      expect(item).not.toHaveAttribute('data-disabled');
    }
  });

  // objectstack#38150 — "the package-less scope draws no menu" is removed: the flow designer is a
  // package's now (`packageId` is a string), and the retired scope draws no page. That its
  // addresses redirect is pinned in `StudioDesignSurface.packageLessFlows-11553.test.tsx`.
});

/**
 * objectstack-ai/objectstack#41229 — a disabled item takes no hover, so the
 * reason in its `title` never shows: a reader who may not author flows reads
 * it as text under the item, which names it as its description.
 */
describe('Automations — New similar: a disabled item says why without hover', () => {
  it('a studio.access reader reads the capability sentence under the disabled item', async () => {
    server.canAuthor = 'entry';
    render(
      <StudioEntryPermissionsProvider value={['studio.access']}>
        <MemoryRouter initialEntries={[`/studio/${BASE}/metadata/flow/approval`]}>
          <Routes>
            <Route path="/studio/:pkg/metadata/flow/:name" element={<PackageRoute readOnlyIds={[BASE]} />} />
          </Routes>
        </MemoryRouter>
      </StudioEntryPermissionsProvider>,
    );
    await openMenu();
    const item = await screen.findByTestId('auto-item-new-similar');
    expect(item).toHaveAttribute('data-disabled');
    const reason = within(screen.getByRole('menu')).getByText(t('engine.edit.capabilityReadOnly', 'en'));
    expect(reason).toBeVisible();
    expect(item).toHaveAttribute('aria-describedby', reason.id);
  });
});

/**
 * objectstack#29727 — the door names its sentence by a code (`data.noticeCode`,
 * `FLOW_CLONE_DISABLED_COPY`), so a zh screen shows the sentence in zh. The
 * wire `notice` stays the sentence for a code this console does not know, and
 * for an answer that sends none (CONTROL).
 */
describe('Automations — New similar: the copy notice in the reader\'s language (#29727)', () => {
  /** The zh row for the flow copy notice; a missing row echoes its key. */
  const ZH_NOTICE = t('engine.studio.auto.newSimilar.notice', 'zh-CN');

  async function copyInZh(noticeCode: string | undefined): Promise<HTMLElement> {
    server.clone = landedIn(PAIR, noticeCode);
    mount(BASE, [BASE], 'zh');
    await openMenu();
    fireEvent.click(await screen.findByTestId('auto-item-new-similar'));
    const dialog = await screen.findByTestId('auto-new-similar-dialog');
    server.flows[PAIR] = [{ name: 'approval_copy', label: 'Approval (copy)' }];
    fireEvent.click(within(dialog).getByTestId('auto-new-similar-submit'));
    // The copy opens in the pair, so the code rides the navigation to it.
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent(`/studio/${PAIR}/metadata/flow/approval_copy`),
    );
    await screen.findByTestId('auto-new-similar-strip', undefined, { timeout: 8000 });
    return screen.getByTestId('auto-new-similar-notice');
  }

  it('zh: the known code shows the zh sentence, not the wire English', async () => {
    const notice = await copyInZh('FLOW_CLONE_DISABLED_COPY');
    expect(notice).not.toHaveTextContent(/switched off/i);
    expect(ZH_NOTICE).not.toBe('engine.studio.auto.newSimilar.notice');
    expect(notice.textContent).toBe(ZH_NOTICE);
  });

  it('CONTROL zh: a code this console does not know shows the wire notice as sent', async () => {
    expect((await copyInZh('FLOW_CLONE_SOMETHING_NEWER')).textContent).toBe(NOTICE);
  });

  it('CONTROL zh: an answer with no code shows the wire notice as sent', async () => {
    expect((await copyInZh(undefined)).textContent).toBe(NOTICE);
  });
});

/**
 * objectstack#28567 — the copy reads its runtime state without a reload: the
 * door stores the copy live and switched off, and the engine's `_status`
 * already holds its row. objectstack#36903 — the copy opens on its own
 * address, and the designer that mounts there reads `_status` itself, once.
 */
describe('Automations — New similar: the copy reads its runtime state without a reload', () => {
  /** The header Status pill's value. */
  const headerStatus = () => screen.getByText('Status:').nextElementSibling?.textContent ?? '';

  it('the copy opened on its address reads "Switched off" from one `_status` read of its own', async () => {
    server.status = [{ name: 'approval', enabled: true, bound: true }];
    mount(WRITABLE);
    await openMenu();
    await waitFor(() => expect(headerStatus()).toBe(t('engine.studio.auto.on', 'en')), { timeout: 8000 });
    fireEvent.click(screen.getByTestId('auto-item-new-similar'));
    const dialog = await screen.findByTestId('auto-new-similar-dialog');
    server.clone = landedIn(WRITABLE);
    server.flows[WRITABLE] = [...server.flows[WRITABLE], { name: 'approval_copy', label: 'Approval (copy)' }];
    // The door stored the copy live and switched off: the engine holds its row.
    server.status = [...server.status, { name: 'approval_copy', enabled: false, bound: false }];
    const readsBefore = statusReads();
    fireEvent.click(within(dialog).getByTestId('auto-new-similar-submit'));

    await screen.findByTestId('auto-new-similar-strip', undefined, { timeout: 8000 });
    expect(screen.getByTestId('auto-canvas-caption')).toHaveTextContent('Approval (copy)');
    await waitFor(() => expect(headerStatus()).toBe(t('engine.studio.auto.off', 'en')), { timeout: 8000 });
    expect(headerStatus()).not.toBe(t('engine.studio.unpublishedDraft', 'en'));
    // One read for the copy's designer, not one per render.
    await new Promise((r) => setTimeout(r, 100));
    expect(statusReads()).toBe(readsBefore + 1);
  });
});
