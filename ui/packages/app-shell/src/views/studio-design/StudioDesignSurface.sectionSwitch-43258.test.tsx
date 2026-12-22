// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43258 — the surface stays mounted while its left menu moves
 * between a package's section pages and its "All metadata" area.
 *
 * That the ROUTE keeps it is pinned on the console's real `studioRoutes`
 * (`StudioRoute.builderMount-43258.test.tsx`). Here the REAL surface runs under
 * the same element shape, and what is measured is what follows from staying:
 *
 *  - its own reads are sent once for the package, not once per move;
 *  - what the remount used to reset is reset by the address (the Changes
 *    sheet) or by the page that held it (an unsaved edit);
 *  - what the remount used to lose for no reason is kept (a refused publish's
 *    reason, which the item's own page shows);
 *  - another package still starts clean, and a base and its `.custom` pair are
 *    one package.
 *
 * The pages are stubs; the flow designer's stub reports its edit through the
 * real `useHeldEditReport` and `useStudioSaveEntry`, as the designer does.
 */

// The source under test reaches these through a dynamic `import()`: pay their load at
// collection, never inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import * as React from 'react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams, type NavigateFunction } from 'react-router-dom';

const PKG = 'app.r34d';
const OTHER = 'app.other';
const PAIR = `${PKG}.custom`;

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), dismiss: vi.fn() },
  Toaster: () => null,
}));

const mockClient = vi.hoisted(() => ({
  list: vi.fn(async () => []),
  listDrafts: vi.fn(async () => []),
  listTypes: vi.fn(async () => ({
    entries: [
      { type: 'object', domain: 'data' },
      { type: 'flow', domain: 'automation' },
      { type: 'agent', domain: 'ai' },
    ],
  })),
  diagnostics: vi.fn(async (_query: unknown) => ({ entries: [], stats: { object: { count: 1 }, flow: { count: 1 } } })),
  layered: vi.fn(async (_t: string, name: string) => ({ effective: { name } })),
  getDraft: vi.fn(async () => null),
  get: vi.fn(async () => undefined),
  save: vi.fn(async () => ({})),
  publishPackageDrafts: vi.fn(async () => ({
    success: false,
    outcome: 'refused',
    published: [],
    failed: [{ type: 'flow', name: 'approval', error: 'refused by the gate', code: 'invalid_metadata' }],
  })),
}));

// The registry and sweep hooks stay real, over this client: their requests are counted below.
vi.mock('../metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => mockClient,
}));

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => null,
}));

vi.mock('../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
vi.mock('../metadata-admin/AccessExplainPanel', () => ({ AccessExplainPanel: () => null }));
vi.mock('./access/StudioAccessOverviewSection.js', () => ({
  StudioAccessOverviewSection: () => <div data-testid="page">access-overview</div>,
}));

vi.mock('./StudioPackageOverviewPage.js', () => ({
  StudioPackageOverviewPage: () => <div data-testid="page">overview</div>,
}));

/** The Changes sheet: whether it is open, the publish the surface hands it, and its entry's note. */
const sheet = vi.hoisted(() => ({ publish: null as null | (() => Promise<void>) }));
vi.mock('../../preview/DraftChangesPanel', () => ({
  DraftChangesPanel: (props: {
    open: boolean;
    onPublish?: () => Promise<void>;
    renderEntryNote?: (entry: unknown) => React.ReactNode;
  }) => {
    sheet.publish = props.onPublish ?? null;
    return (
      <div data-testid="sheet" data-open={String(props.open)}>
        <div data-testid="note">{props.renderEntryNote?.({ type: 'flow', name: 'approval' })}</div>
      </div>
    );
  },
}));

const creates = vi.hoisted(() => ({ mounts: [] as string[] }));
vi.mock('../metadata-admin/index.js', () => ({
  MetadataDirectoryPage: () => <div data-testid="page">directory</div>,
  MetadataDiagnosticsPage: () => <div data-testid="page">diagnostics</div>,
  MetadataResourceListPage: function List() {
    return <div data-testid="page">{`list ${useParams().type}`}</div>;
  },
  MetadataResourceEditPage: function Create() {
    const { type = '' } = useParams();
    // The real page holds its draft in state, for its own life.
    const [openedAs] = React.useState(type);
    React.useEffect(() => {
      creates.mounts.push(openedAs);
    }, [openedAs]);
    return <div data-testid="page">{`create ${type} holding ${openedAs}`}</div>;
  },
  MetadataResourceHistoryPage: () => null,
}));

vi.mock('./AutomationsPillar.js', async () => {
  const { useHeldEditReport } = await vi.importActual<typeof import('./StudioPillarKit')>('./StudioPillarKit');
  const { useStudioSaveEntry } = await vi.importActual<typeof import('./studioSaveBar')>('./studioSaveBar');
  return {
    AutomationsPillar: function FlowDesigner({
      flowName,
      onHeldEditChange,
    }: {
      flowName: string;
      onHeldEditChange?: (clause: string | null) => void;
    }) {
      const [text, setText] = React.useState('');
      useHeldEditReport(onHeldEditChange, text ? 'a title' : null);
      useStudioSaveEntry({
        label: flowName,
        order: 0,
        dirty: text !== '',
        held: null,
        save: async () => ({ kind: 'saved' }),
        cancel: () => setText(''),
      });
      return (
        <div data-testid="page">
          flow {flowName}
          <input aria-label="title" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
      );
    },
  };
});

import { StudioDesignSurface } from './StudioDesignSurface';
import { StudioPillarRedirect } from './StudioPillarRedirect';
// The source under test reaches dynamic imports of `@objectstack/lint`, and the
// command palette the record preview's `lazy()` detail entry: their first load is
// paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
import '@object-ui/plugin-detail';


const answer = (body: unknown) => ({ headers: new Headers(), ok: true, status: 200, json: async () => body });

let requested: string[] = [];
const sent = (prefix: string) => requested.filter((u) => u === prefix || u.startsWith(`${prefix}?`)).length;

let navigate: NavigateFunction = () => {};
function Where() {
  const go = useNavigate();
  React.useEffect(() => {
    navigate = go;
  });
  const { pathname, search } = useLocation();
  return <div data-testid="where">{`${pathname}${search}`}</div>;
}

/** The console's builder element, one for every route of a package (`StudioPackageAddress` in `StudioRoute.tsx`). */
function Address({ area }: { area?: 'metadata' }) {
  return (
    <StudioPillarRedirect area={area}>
      <StudioDesignSurface area={area} />
    </StudioPillarRedirect>
  );
}

function open(...entries: string[]) {
  render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <Where />
      <Routes>
        <Route path="/studio/:packageId" element={<Address />} />
        <Route path="/studio/:packageId/metadata/*" element={<Address area="metadata" />} />
        <Route path="/studio/:packageId/:tab" element={<Address />} />
      </Routes>
    </MemoryRouter>,
  );
}

const page = (text: string | RegExp) =>
  waitFor(() => expect(screen.getAllByTestId('page').map((el) => el.textContent).join('|')).toMatch(text), {
    timeout: 8000,
  });

async function go(to: string | number, text: string | RegExp) {
  await act(async () => {
    void navigate(to as string);
    await new Promise((r) => setTimeout(r, 0));
  });
  await page(text);
}

const list = (type: string, pkg = PKG) => `/studio/${pkg}/metadata/${type}?package=${pkg}`;
/** 概览's row in the menu; its badge, when drawn, is a second link beside it. */
const overviewLink = async () => within(await screen.findByTestId('studio-menu-overview')).getAllByRole('link')[0];
const sheetOpen = () => screen.getByTestId('sheet').getAttribute('data-open') === 'true';

beforeEach(() => {
  requested = [];
  creates.mounts = [];
  for (const fn of Object.values(mockClient)) (fn as unknown as { mockClear: () => void }).mockClear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      requested.push(url);
      if (url === '/api/v1/packages' || url === '/api/v1/packages/summary') {
        return answer({
          success: true,
          data: {
            packages: [
              { manifest: { id: PKG, name: 'Field Ops', version: '1.0.0' }, writable: true },
              { manifest: { id: PAIR, name: 'Field Ops custom' }, writable: true },
              { manifest: { id: OTHER, name: 'Other' }, writable: true },
            ],
          },
        });
      }
      if (url.startsWith('/api/v1/meta/_drafts')) {
        return answer({ drafts: [{ type: 'flow', name: 'approval', packageId: PKG }] });
      }
      return answer([]);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Studio keeps its surface across a package\'s pages (objectstack#43258)', () => {
  it('section page, type list, section page, another list: the registry, the sweeps and the ledger are read once', async () => {
    open(`/studio/${PKG}/overview`);
    await page('overview');
    await screen.findByTestId('studio-menu-entry-type:flow');
    const before = {
      types: mockClient.listTypes.mock.calls.length,
      sweeps: mockClient.diagnostics.mock.calls.length,
      drafts: sent('/api/v1/meta/_drafts'),
    };
    expect(before.types).toBeGreaterThan(0);
    expect(before.sweeps).toBeGreaterThan(0);
    expect(before.drafts).toBeGreaterThan(0);

    await go(list('object'), 'list object');
    await go(`/studio/${PKG}/access-overview`, 'access-overview');
    await go(list('agent'), 'list agent');

    expect({
      types: mockClient.listTypes.mock.calls.length,
      sweeps: mockClient.diagnostics.mock.calls.length,
      drafts: sent('/api/v1/meta/_drafts'),
    }).toEqual(before);
  });

  it('an unsaved edit is asked about on the way to a section page, and is gone when the author agrees', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    open(`/studio/${PKG}/metadata/flow/approval?package=${PKG}`);
    await page('flow approval');
    fireEvent.change(screen.getByLabelText('title'), { target: { value: 'half a tit' } });
    expect(await screen.findByTestId('studio-save')).toBeInTheDocument();

    fireEvent.click(await overviewLink());
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('title')).toHaveValue('half a tit');

    confirm.mockReturnValue(true);
    fireEvent.click(await overviewLink());
    await page('overview');
    expect(confirm).toHaveBeenCalledTimes(2);

    // Nothing of it is left on the surface: no Save, no question, no publish held back.
    await waitFor(() => expect(screen.queryByTestId('studio-save')).toBeNull());
    await act(async () => {
      await sheet.publish!();
    });
    expect(mockClient.publishPackageDrafts).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('studio-menu-entry-type:flow'));
    await page('list flow');
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('the Changes sheet closes when a Back leaves the section it was opened on', async () => {
    open(list('object'), `/studio/${PKG}/overview?changes=review`);
    await page('overview');
    await waitFor(() => expect(sheetOpen()).toBe(true));
    await go(-1, 'list object');
    expect(sheetOpen()).toBe(false);
  });

  it('an address that asks for the sheet on another section opens it there', async () => {
    open(list('object'));
    await page('list object');
    expect(sheetOpen()).toBe(false);
    await go(`/studio/${PKG}/overview?changes=review`, 'overview');
    await waitFor(() => expect(sheetOpen()).toBe(true));
  });

  it('a refused publish keeps its reason on the way to the item, and another package never shows it', async () => {
    open(`/studio/${PKG}/overview`);
    await page('overview');
    await waitFor(() => expect(sent('/api/v1/meta/_drafts')).toBeGreaterThan(0));
    await act(async () => {
      await sheet.publish!();
    });
    expect(screen.getByTestId('note')).not.toBeEmptyDOMElement();

    await go(list('flow'), 'list flow');
    expect(screen.getByTestId('note')).not.toBeEmptyDOMElement();

    // The other package's ledger lists a draft of the same type and name.
    await go(`/studio/${OTHER}/overview`, 'overview');
    expect(screen.getByTestId('note')).toBeEmptyDOMElement();
  });

  it('another package reads its own; a base and its pair are one package', async () => {
    open(list('object'));
    await page('list object');
    await screen.findByTestId('studio-menu-entry-type:flow');
    const once = mockClient.listTypes.mock.calls.length;

    await go(list('object', PAIR), 'list object');
    expect(mockClient.listTypes.mock.calls.length).toBe(once);

    await go(`/studio/${OTHER}/overview`, 'overview');
    await waitFor(() => expect(mockClient.listTypes.mock.calls.length).toBeGreaterThan(once));
  });

  it('a create page never carries one type\'s draft onto another type', async () => {
    open(`/studio/${PKG}/metadata/object/new?package=${PKG}`);
    await page('create object holding object');
    await go(`/studio/${PKG}/metadata/agent/new?package=${PKG}`, 'create agent holding agent');
    await go(`/studio/${PKG}/metadata/skill/new?package=${PKG}`, 'create skill holding skill');
    expect(creates.mounts).toEqual(['object', 'agent', 'skill']);
  });
});
