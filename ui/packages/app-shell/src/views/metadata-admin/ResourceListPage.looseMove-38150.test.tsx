// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38150 PR-A2 — Studio's cross-package list offers a "Loose" source
 * value, and under it a person who may author selects loose items and moves
 * them into a package (ADR-0084's amendment of 2026-11-26; ruling 7184753035,
 * question 3). Pinned, each with its control:
 *
 *  - `?source=loose` lists exactly the rows `isPackageLessItem` reads as loose
 *    (no `_packageId`, `''`, the `sys_metadata` sentinel), never a `.custom`
 *    pair item or a served overlay, which `classifyProvenance` files as
 *    runtime too; the same list without the filter holds every row;
 *  - the select column and the selection bar are drawn under the filter for
 *    an author, and not for a reader who may not author;
 *  - select all, Move into package…: the package ask (nothing pre-selected),
 *    then the confirm step reads the door's dry run, and Move calls the door
 *    with the selection and no `dryRun`;
 *  - the success toast names the package as the confirm's title does (its
 *    name), and its id only when the package list could not be read;
 *  - a package's own leg offers no "Loose" value: `?source=loose` there is
 *    ignored, as an unoffered filter is.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, waitFor, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
// The page reaches `celAuthoring`'s dynamic `@objectstack/lint` import; its
// first load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/spec/identity';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';

const PKG = 'app.alpha';
const TYPE = 'flow';

const ITEMS: Record<string, unknown>[] = [
  { name: 'loose_none', label: 'No package' },
  { name: 'loose_empty', label: 'Empty package', _packageId: '' },
  { name: 'loose_sentinel', label: 'Sentinel', _packageId: 'sys_metadata' },
  { name: 'packaged_flow', label: 'Packaged', _packageId: PKG },
  { name: 'pair_flow', label: 'Pair item', _packageId: `${PKG}.custom` },
  { name: 'overlay_flow', label: 'Overlay', _packageId: 'com.shipped' },
];
const RAW: unknown[] = ITEMS.map((item) => (item.name === 'overlay_flow' ? { item, source: 'overlay' } : item));
const LOOSE = ['loose_none', 'loose_empty', 'loose_sentinel'];
const NOT_LOOSE = ['packaged_flow', 'pair_flow', 'overlay_flow'];

const CLIENT = {
  list: async (type: string) => (type === TYPE ? RAW : []),
};
const ENTRY = { type: TYPE, label: 'Flow', allowEnvironmentOverlay: false, allowRuntimeCreate: true };

let canAuthor = true;

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({ loading: false, error: null, entries: [ENTRY] }),
}));
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));
vi.mock('../../hooks/useCanAuthorMetadata', () => ({ useCanAuthorMetadata: () => canAuthor }));
/** The package list the page reads; a case may make the read fail. */
let packagesRead: () => Promise<unknown[]> = async () => [];
vi.mock('../studio-design/packageSummaryRead', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchPackageSummaries: () => packagesRead(),
}));
vi.mock('sonner', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  toast: { warning: vi.fn(), error: vi.fn(), success: vi.fn(), info: vi.fn(), message: vi.fn(), dismiss: vi.fn() },
}));

import { toast } from 'sonner';
import { MetadataResourceListPage } from './ResourceListPage';
import { MetadataAreaHostContext, type MetadataAreaHost } from './metadataAreaHost';

const ALL: MetadataAreaHost = { packageId: null, readOnly: false, basePath: '/studio/~all/metadata' };
const ON_PKG: MetadataAreaHost = { packageId: PKG, readOnly: false, basePath: `/studio/${PKG}/metadata` };

/** Every move-in call the page made: its package and body. */
let moveCalls: Array<{ url: string; body: any }> = [];
/** The confirm dialog's title, each time it opened. */
let titles: string[] = [];

beforeEach(() => {
  canAuthor = true;
  moveCalls = [];
  titles = [];
  packagesRead = async () => [{ id: PKG, name: 'Alpha', writable: true, namespace: 'alpha' }];
  vi.mocked(toast.success).mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/move-in')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        moveCalls.push({ url, body });
        const moved = body.items.map((i: { type: string; name: string }) => ({
          type: i.type,
          name: i.name,
          states: ['active'],
          environmentAddress: `_env/${i.name}`,
          qualifiedAddress: `alpha/${i.name}`,
        }));
        return new Response(
          JSON.stringify({
            success: true,
            data: { outcome: body.dryRun ? 'would_move' : 'moved', targetPackageId: PKG, moved, refused: [] },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ object: 'x', records: [], hasMore: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount(host: MetadataAreaHost, search: string) {
  return render(
    <MetadataAreaHostContext.Provider value={host}>
      <MemoryRouter initialEntries={[`${host.basePath}/${TYPE}${search}`]}>
        <Routes>
          <Route path={`${host.basePath}/:type`} element={<MetadataResourceListPage type={TYPE} />} />
        </Routes>
      </MemoryRouter>
    </MetadataAreaHostContext.Provider>,
  );
}

const shown = (names: readonly string[]) => names.filter((n) => screen.queryByText(n) !== null);

describe('the cross-package list: "Loose" (objectstack#38150)', () => {
  it('?source=loose lists exactly the package-less rows, never a .custom pair item or an overlay', async () => {
    mount(ALL, '?source=loose');
    await waitFor(() => expect(shown(LOOSE)).toEqual(LOOSE));
    expect(shown(NOT_LOOSE)).toEqual([]);
  });

  it('control: with no source filter the list holds every row', async () => {
    mount(ALL, '');
    await waitFor(() => expect(shown([...LOOSE, ...NOT_LOOSE])).toEqual([...LOOSE, ...NOT_LOOSE]));
    expect(screen.queryByTestId('loose-selection-bar')).toBeNull();
  });

  it('draws a select box per row and the selection bar for an author', async () => {
    mount(ALL, '?source=loose');
    await screen.findByTestId('loose-selection-bar');
    for (const name of LOOSE) expect(await screen.findByTestId(`loose-select-${name}`)).toBeInTheDocument();
    expect(screen.getByTestId('loose-move-start')).toBeDisabled();
  });

  it('control: a reader who may not author sees the loose rows, with no select box and no bar', async () => {
    canAuthor = false;
    mount(ALL, '?source=loose');
    await waitFor(() => expect(shown(LOOSE)).toEqual(LOOSE));
    expect(screen.queryByTestId('loose-selection-bar')).toBeNull();
    expect(screen.queryByTestId('loose-select-loose_none')).toBeNull();
  });

  it('select all, Move into package…: the ask opens with nothing picked, the confirm reads a dry run, and Move moves the selection', async () => {
    mount(ALL, '?source=loose');
    fireEvent.click(await screen.findByTestId('loose-select-all'));
    expect(screen.getByTestId('loose-selected-count')).toHaveTextContent('3');
    fireEvent.click(screen.getByTestId('loose-move-start'));

    const ask = await screen.findByTestId('package-create-ask');
    const option = await within(ask).findByTestId(`package-create-ask-option-${PKG}`);
    expect(option).toHaveAttribute('data-state', 'unchecked');
    expect(within(ask).getByText('Which package should the selected items move into?')).toBeInTheDocument();
    fireEvent.click(option);
    fireEvent.click(within(ask).getByTestId('package-create-ask-continue'));

    const dialog = await screen.findByTestId('loose-move-dialog');
    await within(dialog).findByTestId('loose-move-items');
    expect(moveCalls).toHaveLength(1);
    expect(moveCalls[0].url).toContain(`/packages/${encodeURIComponent(PKG)}/move-in`);
    expect(moveCalls[0].body.dryRun).toBe(true);
    expect(moveCalls[0].body.items.map((i: { name: string }) => i.name).sort()).toEqual([...LOOSE].sort());
    expect(moveCalls[0].body.items.every((i: { type: string }) => i.type === TYPE)).toBe(true);
    expect(within(dialog).getByText('_env/loose_none')).toBeInTheDocument();
    expect(within(dialog).getByText('alpha/loose_none')).toBeInTheDocument();
    expect(within(dialog).getByTestId('loose-move-notes')).toBeInTheDocument();
    expect(within(dialog).getByText('Move into Alpha')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByTestId('loose-move-confirm'));
    await waitFor(() => expect(moveCalls).toHaveLength(2));
    expect(moveCalls[1].body.dryRun).toBeUndefined();
    expect(moveCalls[1].body.items).toEqual(moveCalls[0].body.items);
    await waitFor(() => expect(screen.queryByTestId('loose-move-dialog')).toBeNull());
  });

  /** Select one loose row, pick the package, confirm the move; resolves once the dialog closed. */
  async function moveOneRow(beforeContinue: () => void = () => {}) {
    mount(ALL, '?source=loose');
    fireEvent.click(await screen.findByTestId('loose-select-loose_sentinel'));
    fireEvent.click(screen.getByTestId('loose-move-start'));
    const ask = await screen.findByTestId('package-create-ask');
    fireEvent.click(await within(ask).findByTestId(`package-create-ask-option-${PKG}`));
    beforeContinue();
    fireEvent.click(within(ask).getByTestId('package-create-ask-continue'));
    const dialog = await screen.findByTestId('loose-move-dialog');
    await within(dialog).findByTestId('loose-move-items');
    titles.push(within(dialog).getByText(/^Move into /).textContent ?? '');
    fireEvent.click(within(dialog).getByTestId('loose-move-confirm'));
    await waitFor(() => expect(screen.queryByTestId('loose-move-dialog')).toBeNull());
  }

  it('the success toast names the package by its name, as the confirm title does', async () => {
    await moveOneRow();
    expect(titles).toEqual(['Move into Alpha']);
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith('Moved into Alpha: 1.');
  });

  it('control: when the package list cannot be read the confirm and the toast both fall back to the id', async () => {
    // The ask has read the list already; the read the confirm's label makes fails.
    await moveOneRow(() => {
      packagesRead = async () => {
        throw new Error('unreadable');
      };
    });
    expect(titles).toEqual([`Move into ${PKG}`]);
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith(`Moved into ${PKG}: 1.`);
  });

  it('one row selected moves that row alone', async () => {
    mount(ALL, '?source=loose');
    fireEvent.click(await screen.findByTestId('loose-select-loose_sentinel'));
    expect(screen.getByTestId('loose-selected-count')).toHaveTextContent('1');
    fireEvent.click(screen.getByTestId('loose-move-start'));
    const ask = await screen.findByTestId('package-create-ask');
    fireEvent.click(await within(ask).findByTestId(`package-create-ask-option-${PKG}`));
    fireEvent.click(within(ask).getByTestId('package-create-ask-continue'));
    await screen.findByTestId('loose-move-items');
    expect(moveCalls[0].body.items).toEqual([{ type: TYPE, name: 'loose_sentinel' }]);
  });

  it("control: a package's own leg offers no \"Loose\": ?source=loose is ignored and draws no selection", async () => {
    mount(ON_PKG, '?source=loose');
    await waitFor(() => expect(shown(['packaged_flow', 'pair_flow'])).toEqual(['packaged_flow', 'pair_flow']));
    expect(screen.queryByTestId('loose-selection-bar')).toBeNull();
  });
});
