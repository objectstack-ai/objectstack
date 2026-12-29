/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#12244 — a write to a CHILD in a related list refreshes the parent
 * record's displayed rollups, in place.
 *
 * The reported reach (hosted HotCRM 4.0.1, QTE-0007 → Related): edit a line's
 * quantity, then delete a line. The server recalculated the quote's
 * `total_price` each time (an `afterInsert` / `afterUpdate` / `afterDelete`
 * hook on the line-item object rolls it up), yet the header kept showing the
 * old total until a browser reload.
 *
 * Mechanism: every block of the record page — the header's highlight strip
 * included — reads the ONE row `RecordDetailView` loads. That load re-ran on
 * the invalidation bus (objectui#2269) only for a change to THIS record or THIS
 * object, while a child write reaches the bus under the CHILD's name: through
 * the console's MutationEvent bridge for a dataSource write (a row delete, the
 * form overlay's save), or through `notifyRelatedChanged` for a row action.
 * Neither ever matched the parent, so the parent row stayed as first loaded.
 *
 * What this file pins, through the real page and the real bridge:
 *
 *   1. A row Delete in the related list re-reads the parent and the header
 *      shows the server's recomputed total.
 *   2. A child UPDATE through the dataSource (the write the form overlay makes)
 *      does the same.
 *   3. A child row action that bypasses the dataSource (posted as an
 *      object-wide change by `notifyRelatedChanged`) does the same.
 *   4. The refetch is IN PLACE (AGENTS.md #8): the header is the same DOM node
 *      and the related list's whole face (`?related=`, which took the Related
 *      tab's place in objectstack#27524) stays open.
 *   5. Scope stays tight: a write to an object that is not one of the page's
 *      related children does not re-read the parent, and a `'*'` or a change
 *      to the parent itself reads it once, not twice.
 *
 * The fake backend recomputes the rollup itself, the way the server's hook
 * does, so the figure the header shows can only have come from a fresh read
 * of the parent — the client computes no rollup (the card's premise: the
 * server returns the recalculated value on the parent's read).
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, act, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MetadataCtx, notifyDataChanged, useMutationInvalidationBridge } from '@object-ui/react';
import { RelatedCountStore } from '@object-ui/components';
import type { DataSourceMutationEvent } from '@object-ui/types';

// The page's authenticated fetch. Answers nothing (a bare `vi.fn()`) unless a
// test gives it an implementation: only the header-action describe does.
const authFetchSpy = vi.hoisted(() => vi.fn());
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => authFetchSpy,
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

// Orthogonal chrome — same posture as RecordDetailView.relatedListFilter-4664.
vi.mock('./ActionConfirmDialog', () => ({ ActionConfirmDialog: () => null }));
vi.mock('./ActionParamDialog', () => ({ ActionParamDialog: () => null }));
vi.mock('./ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

// The related list draws its rows through the registered `object-grid`. The
// console registers it in `register-plugins.ts`; this page reached it only
// through `@object-ui/plugin-view`'s entry until the shell took its view
// helpers from `@object-ui/plugin-view/core` (objectstack#33581), so the
// registration it renders through is loaded here, by name.
import '@object-ui/plugin-grid';
import { RecordDetailView } from './RecordDetailView';
// Paid at collection, not inside a clocked case: the page reaches this module lazily
// (check:test-source-alias, the source reach).
import '@objectstack/formula/eval-permissions';

/**
 * Desktop, pinned (objectui#8399): below the 768 breakpoint a related list
 * renders as cards with no row-actions menu, and the delete case drives that
 * menu.
 */
beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});

const APP = 'crm';
const PARENT = 'quote';
const CHILD = 'quote_line';
const UNRELATED = 'task';
const RECORD_ID = 'q-7';

const parentObject = {
  name: PARENT,
  label: 'Quote',
  fields: {
    id: { type: 'text', label: 'Id' },
    name: { type: 'text', label: 'Name' },
    total_price: { type: 'number', label: 'Total' },
  },
  // The header's highlight strip carries the rollup, as HotCRM's quote does.
  highlightFields: ['total_price'],
  // The line list's columns (objectstack#41415: the parent's entry, the FK's
  // `relatedListColumns` retired in 19.1).
  relatedLists: [{ list: CHILD, columns: ['name', 'quantity'] }, '*'],
};

const childObject = {
  name: CHILD,
  label: 'Quote Line',
  fields: {
    id: { type: 'text', label: 'Id' },
    name: { type: 'text', label: 'Name' },
    quantity: { type: 'number', label: 'Quantity' },
    unit_price: { type: 'number', label: 'Unit Price' },
    [PARENT]: {
      type: 'master_detail',
      reference: PARENT,
      label: 'Quote',
      // No group of the parent names it, so it is a side list (objectstack#41413).
    },
  },
};

/** An object with no relationship to the parent at all. */
const unrelatedObject = {
  name: UNRELATED,
  label: 'Task',
  fields: {
    id: { type: 'text', label: 'Id' },
    name: { type: 'text', label: 'Name' },
  },
};

const OBJECTS = [parentObject, childObject, unrelatedObject];

/**
 * A backend that owns the rollup: every child write recomputes the parent's
 * `total_price` server-side, and the client only ever learns the new figure by
 * reading the parent again. Writes are announced through `onMutation`, the
 * event the console's MutationEvent bridge fans out onto the bus.
 */
function makeBackend() {
  const lines = [
    { id: 'l-1', name: 'Seat licence', quantity: 3, unit_price: 2000, [PARENT]: RECORD_ID },
    { id: 'l-2', name: 'Onboarding', quantity: 1, unit_price: 3000, [PARENT]: RECORD_ID },
  ];
  const rollup = () => lines.reduce((sum, l) => sum + l.quantity * l.unit_price, 0);
  const listeners = new Set<(e: DataSourceMutationEvent) => void>();
  const emit = (e: DataSourceMutationEvent) => {
    for (const l of Array.from(listeners)) l(e);
  };
  const ds = {
    find: vi.fn(async (objectName: string) => {
      if (objectName !== CHILD) return { data: [], total: 0 };
      return { data: lines.map((l) => ({ ...l })), total: lines.length };
    }),
    findOne: vi.fn(async (objectName: string, id: string) => {
      if (objectName !== PARENT || id !== RECORD_ID) return null;
      return { id: RECORD_ID, name: 'QTE-0007', total_price: rollup() };
    }),
    create: vi.fn(async (_o: string, row: Record<string, unknown>) => row),
    update: vi.fn(async (objectName: string, id: string, patch: { quantity?: number; name?: string }) => {
      if (objectName === CHILD) {
        const line = lines.find((l) => l.id === id);
        if (line) Object.assign(line, patch);
      }
      emit({ type: 'update', resource: objectName, id });
      return { id, ...patch };
    }),
    delete: vi.fn(async (objectName: string, id: string) => {
      if (objectName === CHILD) {
        const at = lines.findIndex((l) => l.id === id);
        if (at >= 0) lines.splice(at, 1);
      }
      emit({ type: 'delete', resource: objectName, id });
      return true;
    }),
    onMutation: (cb: (e: DataSourceMutationEvent) => void) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
  return { ds, rollup, lines };
}

type FakeDataSource = ReturnType<typeof makeBackend>['ds'];

/** The console mounts the MutationEvent bridge once, in `AppContent`. */
function ConsoleHost({ dataSource, children }: { dataSource: unknown; children: React.ReactNode }) {
  useMutationInvalidationBridge(dataSource);
  return <>{children}</>;
}

function renderPage(ds: FakeDataSource, objects: readonly unknown[] = OBJECTS) {
  const metadata = {
    objects,
    pages: [],
    loading: false,
    error: null,
    refresh: async () => {},
    invalidate: () => {},
    ensureType: async () => [],
    getItem: async () => null,
    getItemsByType: () => [],
  } as unknown as React.ContextType<typeof MetadataCtx>;
  return render(
    <MemoryRouter initialEntries={[`/apps/${APP}/${PARENT}/record/${RECORD_ID}?related=${CHILD}.${PARENT}`]}>
      <MetadataCtx.Provider value={metadata}>
        <ConsoleHost dataSource={ds}>
          <Routes>
            <Route
              path="/apps/:appName/:objectName/record/:recordId"
              element={<RecordDetailView dataSource={ds} objects={objects as typeof OBJECTS} onEdit={() => {}} />}
            />
          </Routes>
        </ConsoleHost>
      </MetadataCtx.Provider>
    </MemoryRouter>,
  );
}

/** Reads of the PARENT record — the read every header block draws from. */
const parentReads = (ds: FakeDataSource) =>
  ds.findOne.mock.calls.filter(([objectName, id]) => objectName === PARENT && id === RECORD_ID).length;

/** Is `figure` (e.g. 9000) on screen, in any grouping the number formatter picks? */
const figureShown = (figure: number) => {
  const plain = String(figure);
  const grouped = figure.toLocaleString('en-US');
  const text = document.body.textContent ?? '';
  return text.includes(plain) || text.includes(grouped);
};

async function settledPage(objects: readonly unknown[] = OBJECTS) {
  const backend = makeBackend();
  renderPage(backend.ds, objects);
  await waitFor(() => expect(parentReads(backend.ds)).toBe(1));
  await screen.findByText('Seat licence');
  // objectstack#35595 — the key fields (the rollup among them) are the 概览
  // tab's: the list's tab, open here, draws none.
  expect(figureShown(backend.rollup())).toBe(false);
  return backend;
}

/** Back to 概览, where the highlight strip draws the parent's rollup. */
async function toOverview() {
  await act(async () => {
    fireEvent.click(document.querySelector('[role="tab"][data-record-tab="overview"]') as HTMLElement);
  });
}

beforeEach(() => {
  cleanup();
  RelatedCountStore._reset();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// The record's header: its own row, or, on a page, the name it draws into the
// top bar's one row (objectstack#35593). Either is the same element across a
// re-read that does not remount the page.
const HEADER = 'header, [data-record-header-title]';

describe('RecordDetailView — a child write in a related list refreshes the parent (objectui#12244)', () => {
  it('a row Delete in the related list re-reads the parent and shows the recomputed total', async () => {
    const { ds, rollup } = await settledPage();
    expect(rollup()).toBe(9000);
    const headerBefore = document.querySelector(HEADER);
    expect(headerBefore).toBeTruthy();

    const row = screen.getByText('Seat licence').closest('tr')!;
    // The enlarged tab draws the child object's list grid (objectstack#28865),
    // so the row menu is the grid's.
    await userEvent.click(within(row).getByTestId('row-action-trigger'));
    await userEvent.click(await screen.findByTestId('row-action-builtin-delete'));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: /delete/i }));

    await waitFor(() => expect(ds.delete).toHaveBeenCalledWith(CHILD, 'l-1'));
    expect(rollup()).toBe(3000);
    await waitFor(() => expect(parentReads(ds)).toBe(2));
    // In place: the same header node, the list's face still the open one.
    expect(document.querySelector(HEADER)).toBe(headerBefore);
    expect(document.querySelector(`[data-related-enlarged="${CHILD}.${PARENT}"]`)).not.toBeNull();
    // 概览 draws the re-read row: the recomputed total, with no read of its own.
    await toOverview();
    await waitFor(() => expect(figureShown(3000)).toBe(true));
    expect(figureShown(9000)).toBe(false);
    expect(parentReads(ds)).toBe(2);
  });

  it('a child update through the dataSource (the form overlay\'s save) re-reads the parent', async () => {
    const { ds, rollup } = await settledPage();
    const headerBefore = document.querySelector(HEADER);

    await act(async () => {
      await ds.update(CHILD, 'l-2', { quantity: 2 });
    });

    expect(rollup()).toBe(12000);
    await waitFor(() => expect(parentReads(ds)).toBe(2));
    expect(document.querySelector(HEADER)).toBe(headerBefore);
    await toOverview();
    await waitFor(() => expect(figureShown(12000)).toBe(true));
  });

  it('a child row action that bypasses the dataSource (an object-wide child change) re-reads the parent', async () => {
    const { ds } = await settledPage();

    // What `notifyRelatedChanged(child)` posts after a successful row action.
    act(() => {
      notifyDataChanged({ objectName: CHILD });
    });

    await waitFor(() => expect(parentReads(ds)).toBe(2));
  });

  it('a write to an object that is not a related child does not re-read the parent', async () => {
    const { ds } = await settledPage();

    await act(async () => {
      await ds.update(UNRELATED, 't-1', { name: 'Call back' });
    });
    // Let any refetch the change could have scheduled land before reading.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    expect(parentReads(ds)).toBe(1);
  });

  it('a `*` change and a change to the parent itself each read the parent once, not twice', async () => {
    const { ds } = await settledPage();

    act(() => {
      notifyDataChanged({ objectName: '*' });
    });
    await waitFor(() => expect(parentReads(ds)).toBe(2));

    act(() => {
      notifyDataChanged({ objectName: PARENT, recordId: RECORD_ID });
    });
    await waitFor(() => expect(parentReads(ds)).toBe(3));

    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(parentReads(ds)).toBe(3);
  });
});

/**
 * objectstack#30337 item 3 — the reverse direction: a HEADER action on the
 * parent writes its children, and the page's related lists and their counts
 * follow at once.
 *
 * The reported reach: a team's 「添加成员」 header action (`type: 'api'`,
 * `refreshAfter: true`) adds a membership row server-side. The page then said
 * 团队成员 0 on its tab while the list, read when the tab opened, held 2 rows;
 * only a later row action on the membership list (which posts the CHILD's
 * name) brought the count to the truth.
 *
 * Mechanism: `refreshAfter` is "refresh the view after execution" (the spec's
 * own description), and on a record page the view is the record AND its
 * related lists. The page used to post only this record's change, so the
 * child's lists and the count store (both keyed on the CHILD object) never
 * heard of the write. An `api` action is opaque — the client cannot know which
 * objects its target wrote — so the page refreshes what it shows: this record
 * and every child object it lists.
 */
describe('RecordDetailView — a header action with `refreshAfter` refreshes the related lists and their counts (objectstack#30337)', () => {
  const ACTION_DOOR = `/api/v1/actions/${PARENT}/add_line`;
  const parentWithAction = {
    ...parentObject,
    actions: [
      {
        name: 'add_line',
        label: 'Add line',
        objectName: PARENT,
        type: 'api',
        target: '/api/v1/quotes/add-line',
        recordIdParam: 'quoteId',
        locations: ['record_page'],
        refreshAfter: true,
      },
    ],
  };
  const objectsWithAction = [parentWithAction, childObject, unrelatedObject];

  afterEach(() => {
    authFetchSpy.mockReset();
  });

  it('the click adds a child server-side; the list shows it and the count reads 3, with one parent read', async () => {
    const backend = await settledPage(objectsWithAction);
    const { ds, lines } = backend;
    await waitFor(() => expect(RelatedCountStore.get(CHILD, PARENT, RECORD_ID)).toBe(2));
    authFetchSpy.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith(ACTION_DOOR) && init?.method === 'POST') {
        lines.push({ id: 'l-3', name: 'Support plan', quantity: 1, unit_price: 500, [PARENT]: RECORD_ID });
        return new Response(JSON.stringify({ success: true, data: {} }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return undefined;
    });

    await act(async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Add line' }));
    });

    await waitFor(() => expect(authFetchSpy.mock.calls.map((c) => String(c[0]))).toContain(ACTION_DOOR));
    await screen.findByText('Support plan');
    await waitFor(() => expect(RelatedCountStore.get(CHILD, PARENT, RECORD_ID)).toBe(3));
    // The record and its children are refreshed by one dispatch batch: the
    // parent row is read once more, not once per object.
    await waitFor(() => expect(parentReads(ds)).toBe(2));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(parentReads(ds)).toBe(2);
  });
});
