// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Studio — unsaved-changes guard on SPA navigation (objectui#2600).
 *
 * The left menu's entries (objectstack#36899; they replaced the pillar links)
 * and 「‹ Back to app」 (objectstack#36501) are pure react-router client
 * navigation, so the editors' `beforeunload` guard never fires; before this
 * guard existed they unmounted a dirty pillar silently and discarded its
 * unsaved edits. Pillars mirror their dirty state up to the surface (same
 * `onDirtyChange` contract as the Access rail guard, PR #2588), and every
 * departure from the surface's chrome gates on a native confirm:
 *
 *   • dirty + a menu entry that leaves the pillar → confirm; cancel keeps the
 *     pillar and its edits,
 *   • dirty + 「‹ Back to app」 → same confirm; cancel stays, confirm leaves,
 *   • dirty OWD overview rows + leaving → same confirm (the overview reports
 *     into the same bit, objectui#2600 follow-up),
 *   • dirty + the menu's default-sharing entry → same confirm, once; cancel
 *     keeps the edit, confirm opens the overview,
 *   • clean navigation never prompts,
 *   • a confirmed discard clears the guard (the pillar resets on unmount).
 *
 * objectui#13253 — a dirty pillar also registers with the shell's
 * unsaved-edits seam, so a shell departure (a header menu, the palette, the
 * inbox, the AI entry) asks too. The seam's capture-phase link guard asks
 * before a menu link leaves, so a menu entry asks once, not twice. The
 * window's URL is kept at the router's, as `BrowserRouter` keeps it, because
 * that guard reads the window's URL to skip a link to the page already shown.
 *
 * A permission set opens on its Access page (`/studio/<package>/access-sets`),
 * and the overview on its own route (`/studio/<package>/owd`); epic decision 12
 * keeps every departure above guarded there.
 *
 * Rendered through the real StudioDesignSurface, its Access section and the
 * overview (mocking only data I/O, the area's pages and heavy siblings), so
 * the dirty report crosses every real seam.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first load is paid at collection.
import '@objectstack/lint';
// objectstack#36900 — the surface mounts the command palette, which reaches the
// record preview's `lazy()` detail entry: its first load is paid at collection too.
import '@object-ui/plugin-detail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';

let clientImpl: any;

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useMetadataClient: () => clientImpl,
    useMetadataTypes: () => ({
      loading: false,
      error: null,
      // objectstack#36899 — the designer types the left menu lists.
      entries: [
        { type: 'object', label: 'Object', domain: 'data' },
        { type: 'flow', label: 'Flow', domain: 'automation' },
        { type: 'permission', label: 'Permission', domain: 'security', allowEnvironmentOverlay: true },
        { type: 'position', label: 'Position', domain: 'security', allowEnvironmentOverlay: true },
      ],
    }),
  };
});

// The surface's package list (header switcher + writability gate) — two
// writable packages so the switcher has somewhere to go.
vi.mock('./packageSummaryRead', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchPackageSummaries: vi.fn(async () => [
    { id: 'app.a', name: 'App A', writable: true, namespace: 'a' },
    { id: 'app.b', name: 'App B', writable: true, namespace: 'b' },
  ]),
}));

// Rail siblings / docks that are irrelevant to the guard — keep the render
// light. (The OWD overview is NOT mocked: its dirty report is under test.)
vi.mock('../../components/SuggestedBindingsPanel', () => ({
  SuggestedBindingsPanel: () => null,
}));
vi.mock('../metadata-admin/AccessExplainPanel', () => ({
  AccessExplainPanel: () => null,
}));
vi.mock('../../preview/DraftChangesPanel', () => ({
  DraftChangesPanel: () => null,
}));
// The area's other pages: a type's list is where a menu entry lands.
vi.mock('../metadata-admin/index.js', () => ({
  MetadataDirectoryPage: () => <div data-testid="area-landed" />,
  MetadataDiagnosticsPage: () => <div data-testid="area-landed" />,
  MetadataResourceListPage: () => <div data-testid="area-landed" />,
  MetadataResourceEditPage: () => <div data-testid="area-landed" />,
  MetadataResourceHistoryPage: () => <div data-testid="area-landed" />,
}));

import { t } from '../metadata-admin/i18n';
import { StudioDesignSurface } from './StudioDesignSurface';
import { StudioPillarRedirect } from './StudioPillarRedirect';
import { confirmUnsavedLeave } from '../../chrome/unsavedEdits';

// jsdom has no matchMedia — useIsMobile / useIsWideViewport need a stub.
window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as any;

// Radix Popover (PackageSwitcher) floats via floating-ui, which observes size.
(globalThis as any).ResizeObserver =
  (globalThis as any).ResizeObserver ??
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

interface Server {
  byName: Record<string, Record<string, unknown>>;
  saved: Array<Record<string, unknown>>;
}

function freshServer(): Server {
  return {
    saved: [],
    byName: {
      set_a: {
        name: 'set_a',
        label: 'Set A',
        objects: { a_account: { allowRead: true } },
        fields: {},
      },
    },
  };
}

function makeClient(server: Server) {
  return {
    // Serves the Access rail (list('permission')), the embedded matrix
    // (list('object') + object get), the header's app probe (list('app')),
    // and — after a pillar switch — the Automations rail's list.
    // objectstack#26840 — the Access matrix reads its objects through the draft-overlaid door.
    withPreviewDrafts() { return this; },
    list: async (type: string) => {
      if (type === 'permission') {
        return Object.values(server.byName).map((s) => ({ name: s.name, label: s.label }));
      }
      if (type === 'object') return [{ name: 'a_account' }];
      return [];
    },
    listDrafts: async () => [],
    layered: async (_type: string, name: string) => ({
      effective: server.byName[name],
      code: null,
      overlay: null,
      overlayScope: null,
    }),
    getDraft: async () => null,
    get: async (type: string) =>
      type === 'object' ? { fields: [{ name: 'name', label: 'Name' }] } : null,
    save: async (_t: string, _n: string, payload: Record<string, unknown>) => {
      server.saved.push(payload);
      return payload;
    },
  } as any;
}

// This jsdom environment ships no window.confirm at all — install a mock
// outright rather than spying.
let confirmSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  clientImpl = makeClient(freshServer());
  confirmSpy = vi.fn();
  window.confirm = confirmSpy as unknown as typeof window.confirm;
  // The surface's pending-drafts counter polls over raw fetch — stub it flat.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => [],
    })) as unknown as typeof fetch,
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

/** The router's query, so a case can wait for the pillar to mirror its open set into it. */
function SearchProbe() {
  return <output data-testid="router-search">{useLocation().search}</output>;
}

const SET_ADDRESS = '/studio/app.a/access-sets?set=set_a';

async function renderSurfaceAt(url: string, basename?: string) {
  window.history.replaceState(null, '', url);
  render(
    <MemoryRouter initialEntries={[url]} basename={basename}>
      <Routes>
        <Route path="/studio/:packageId/:tab" element={<StudioPillarRedirect><StudioDesignSurface /></StudioPillarRedirect>} />
        {/* objectstack#36899 — a menu type entry opens that type's area list. */}
        <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
        <Route path="/studio" element={<div data-testid="studio-landing-page" />} />
        <Route path="*" element={<div data-testid="left-studio" />} />
      </Routes>
      <SearchProbe />
    </MemoryRouter>,
  );
}

/** The set's page in the Access group. */
async function renderSurfaceOnSet() {
  await renderSurfaceAt(SET_ADDRESS);
  // Wait for its object row so the whole page (not just the header) has
  // loaded before a test flips a cell.
  await screen.findByTestId('permission-set-object-row', undefined, { timeout: 8000 });
  await waitFor(() => expect(screen.getByTestId('studio-access-set-body')).toHaveAttribute('aria-busy', 'false'));
}

/** objectstack#36905 — the overview's own route. */
async function renderSurfaceOnOwd() {
  await renderSurfaceAt('/studio/app.a/owd');
  await screen.findByTestId('owd-internal-a_account', undefined, { timeout: 8000 });
}

/** objectstack#36899 — a left-menu entry: a real router Link. */
const menuEntry = (key: string) => within(screen.getByTestId('studio-menu')).getByTestId(`studio-menu-entry-${key}`);
/** The entry that leaves the page: the flows' list in the area. */
const leave = () => fireEvent.click(menuEntry('type:flow'));
/** The default-sharing overview's entry. */
const openOwd = () => fireEvent.click(menuEntry('owd'));

/** The departure is done and nothing is held: a shell departure goes at once. */
async function leftAndGuardCleared(asked: number) {
  await screen.findByTestId('area-landed');
  expect(screen.queryByText('set_a')).not.toBeInTheDocument();
  const go = vi.fn();
  confirmUnsavedLeave(go);
  expect(go).toHaveBeenCalledTimes(1);
  expect(confirmSpy).toHaveBeenCalledTimes(asked);
}

/** The set's page is on screen, on `set_a`. */
const expectOnSet = () => expect(screen.getByTestId('studio-access-set-page')).toHaveAttribute('data-set', 'set_a');

/** Edit a row of the (real) OWD overview. */
async function dirtyTheOwdOverview() {
  const owdPrivate = t('engine.studio.settings.sharingPrivate', 'en-US');
  fireEvent.keyDown(screen.getByTestId('owd-internal-a_account'), { key: 'ArrowDown' });
  const listbox = await screen.findByRole('listbox');
  fireEvent.click(within(listbox).getByRole('option', { name: owdPrivate }));
  return owdPrivate;
}

const readFlag = () => within(screen.getByTestId('permission-set-object-row')).getByTestId('permission-set-flag-allowRead');

/** Flip a cell in the open set so the page reports dirty. */
function dirtyTheMatrix() {
  fireEvent.click(readFlag());
}

const matrixEditSurvived = () => {
  // Read is left unticked: a remount would read `allowRead: true` again.
  expect(readFlag()).not.toBeChecked();
};

describe('Studio — unsaved pillar edits guard (#2600)', () => {
  it('asks before a menu entry leaves the pillar when dirty; cancel keeps the pillar and its edits', async () => {
    await renderSurfaceOnSet();
    dirtyTheMatrix();

    confirmSpy.mockReturnValueOnce(false);
    leave();

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expectOnSet();
    matrixEditSurvived();

    // Confirming the same departure discards and leaves; the unmounted
    // pillar reset the guard.
    confirmSpy.mockReturnValueOnce(true);
    leave();
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    await leftAndGuardCleared(2);
  });

  it('gates leaving on dirty OWD overview rows (#2600 follow-up)', async () => {
    await renderSurfaceOnOwd();
    const owdPrivate = await dirtyTheOwdOverview();

    confirmSpy.mockReturnValueOnce(false);
    leave();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    // Still on the overview, edit intact.
    expect(screen.getByTestId('owd-internal-a_account').textContent).toBe(owdPrivate);

    confirmSpy.mockReturnValueOnce(true);
    leave();
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    await leftAndGuardCleared(2);
  });

  it('leaves without prompting when clean', async () => {
    await renderSurfaceOnSet();
    leave();
    expect(confirmSpy).not.toHaveBeenCalled();
    await screen.findByTestId('area-landed');
  });

  it('the default-sharing entry, from a dirty set: it asks once; cancel keeps the edit, confirm opens the overview', async () => {
    await renderSurfaceOnSet();
    dirtyTheMatrix();

    confirmSpy.mockReturnValueOnce(false);
    openOwd();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expectOnSet();
    matrixEditSurvived();

    confirmSpy.mockReturnValueOnce(true);
    openOwd();
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    await screen.findByTestId('owd-internal-a_account', undefined, { timeout: 8000 });
    expect(menuEntry('owd')).toHaveAttribute('aria-current', 'page');
  });

  it('CONTROL: clean, the default-sharing entry opens the overview without asking', async () => {
    await renderSurfaceOnSet();
    openOwd();
    await screen.findByTestId('owd-internal-a_account', undefined, { timeout: 8000 });
    expect(screen.getByTestId('router-search').textContent).toBe('');
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it('gates 「‹ Back to app」; cancel stays, confirm leaves Studio (objectstack#36501)', async () => {
    await renderSurfaceOnSet();
    dirtyTheMatrix();

    confirmSpy.mockReturnValueOnce(false);
    fireEvent.click(screen.getByTestId('studio-package-back'));
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expectOnSet();
    matrixEditSurvived();

    confirmSpy.mockReturnValueOnce(true);
    fireEvent.click(screen.getByTestId('studio-package-back'));
    expect(await screen.findByTestId('left-studio')).toBeInTheDocument();
  });

  it('never prompts a clean 「‹ Back to app」', async () => {
    await renderSurfaceOnSet();

    fireEvent.click(screen.getByTestId('studio-package-back'));

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(await screen.findByTestId('left-studio')).toBeInTheDocument();
  });
});

describe('a dirty pillar registers with the shell seam (objectui#13253)', () => {
  it('dirty OWD rows (only the surface registers them): a shell departure asks once; Cancel keeps the edit', async () => {
    await renderSurfaceOnOwd();
    const owdPrivate = await dirtyTheOwdOverview();

    confirmSpy.mockReturnValueOnce(false);
    const go = vi.fn();
    confirmUnsavedLeave(go);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy).toHaveBeenCalledWith(t('engine.edit.unsavedLeaveConfirm', 'en-US'));
    expect(go).not.toHaveBeenCalled();
    expect(screen.getByTestId('owd-internal-a_account').textContent).toBe(owdPrivate);
  });

  it('a dirty matrix: a shell departure asks once, though the page and the surface could both register', async () => {
    await renderSurfaceOnSet();
    dirtyTheMatrix();

    confirmSpy.mockReturnValueOnce(true);
    const go = vi.fn();
    confirmUnsavedLeave(go);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it('CONTROL: a clean pillar registers nothing — a shell departure goes at once', async () => {
    await renderSurfaceOnSet();

    const go = vi.fn();
    confirmUnsavedLeave(go);
    expect(go).toHaveBeenCalledTimes(1);
    expect(confirmSpy).not.toHaveBeenCalled();
  });
});

/**
 * objectstack#46596 — the open set and the open position are only in the query,
 * so leaving one for its list changes no path. `/_console` is where a server
 * serves the Console: the router's path leaves that prefix out, a link's does not.
 */
describe.each(['', '/_console'])('an item open in the query, the Console served at "%s/"', (prefix) => {
  const ITEMS = [
    {
      kind: 'set',
      address: SET_ADDRESS,
      otherTab: 'system',
      entry: 'type:permission',
      edit: () => fireEvent.click(screen.getByTestId('permission-set-flag-allowRead')),
      ready: 'permission-set-object-row',
    },
    {
      kind: 'position',
      address: '/studio/app.a/access-positions?position=pos_a',
      otherTab: 'what',
      entry: 'type:position',
      edit: () => fireEvent.change(screen.getByTestId('studio-access-position-label'), { target: { value: 'Renamed' } }),
      ready: 'studio-access-position-label',
    },
  ];

  describe.each(ITEMS)('the $kind page', ({ kind, address, otherTab, entry, edit, ready }) => {
    const page = () => screen.queryByTestId(`studio-access-${kind}-page`);
    const unsaved = () => screen.queryByTestId(`studio-access-${kind}-save`);
    const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));

    beforeEach(async () => {
      const server = freshServer();
      const position = { name: 'pos_a', label: 'Position A', permissionSets: ['set_a'] };
      const client = makeClient(server);
      const list = client.list;
      client.list = async (type: string) => (type === 'position' ? [position] : list(type));
      server.byName.pos_a = position;
      clientImpl = client;
      await renderSurfaceAt(prefix + address, prefix || undefined);
      await screen.findByTestId(ready, undefined, { timeout: 8000 });
      await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
    });

    it('its breadcrumb asks once: Cancel keeps the edit, OK opens the list', async () => {
      edit();
      await waitFor(() => expect(unsaved()).toBeInTheDocument());

      confirmSpy.mockReturnValueOnce(false);
      click(`studio-access-${kind}-crumb`);
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(unsaved()).toBeInTheDocument();

      confirmSpy.mockReturnValueOnce(true);
      click(`studio-access-${kind}-crumb`);
      expect(confirmSpy).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(page()).not.toBeInTheDocument());
    });

    it('its own menu entry still asks once', async () => {
      edit();
      await waitFor(() => expect(unsaved()).toBeInTheDocument());

      confirmSpy.mockReturnValue(true);
      fireEvent.click(menuEntry(entry));
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(page()).not.toBeInTheDocument());
    });

    it('its tabs ask nothing and keep the edit', async () => {
      edit();
      await waitFor(() => expect(unsaved()).toBeInTheDocument());

      click(`studio-access-${kind}-tab-${otherTab}`);
      await waitFor(() => expect(screen.getByTestId('router-search')).toHaveTextContent(`tab=${otherTab}`));
      expect(confirmSpy).not.toHaveBeenCalled();
      expect(unsaved()).toBeInTheDocument();
    });
  });
});
