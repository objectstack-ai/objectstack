// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#12725, phase 5 (Target item 5) — the item header shows
 * 「草稿 · N 项未发布」 while the open item has a pending draft, and N is the
 * number the 变更 badge shows.
 *
 * The case the line exists for: the copilot writes a draft to the object the
 * author has open. The ledger the badge counts re-reads on the copilot's
 * pulse, and so does the Data pillar's own reading of the open object
 * (objectstack#32610). The line follows the ledger: it shows as the draft
 * lands, and goes when a publish or a discard takes the item off the ledger,
 * an object opened WITH a draft included.
 *
 * Real: the surface, its top bar, `usePendingDrafts`, the Data pillar and its
 * header. Stubbed: the metadata client (the object, no draft of its own),
 * `globalThis.fetch` (the `_drafts` ledger), the copilot (its side — the pulse
 * as a drafted result lands — is pinned in
 * `StudioDesignSurface.copilotDraftBadge-12725.test.tsx`; here the pulse is
 * sent as `ChatPane` sends it), and the Changes panel, reduced to the button
 * that runs the surface's own publish.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';

const PACKAGE_ID = 'com.acme.app';
const DRAFTS = `/api/v1/meta/_drafts?package=${encodeURIComponent(PACKAGE_ID)}`;
const OBJECT = {
  name: 'acme_task',
  label: 'Task',
  fields: [{ name: 'title', label: 'Title', type: 'text' }],
};

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn(), dismiss: vi.fn() },
  Toaster: () => null,
}));

/** What `_drafts` answers: the package's pending drafts, server-side. */
const server = vi.hoisted(() => ({
  drafts: [] as Array<Record<string, unknown>>,
  /** The open object's own pending draft, as stored; `null` for none. */
  objectDraft: null as Record<string, unknown> | null,
}));

const mockClient = {
  save: vi.fn(async () => ({})),
  list: vi.fn(async (type: string) =>
    type === 'app'
      ? [{ name: 'acme_app', label: 'Acme' }]
      : type === 'object'
        ? [{ name: OBJECT.name, label: OBJECT.label }]
        : [],
  ),
  listDrafts: vi.fn(async () => []),
  listTypes: vi.fn(async () => ({ entries: [] })),
  layered: vi.fn(async (type: string, name: string) => {
    if (type === 'app') return { effective: { name: 'acme_app', label: 'Acme', navigation: [] } };
    if (type === 'object') return { effective: OBJECT, code: OBJECT, ...(server.objectDraft ? { draft: server.objectDraft } : {}) };
    return { effective: { name } };
  }),
  getDraft: vi.fn(async (type: string) =>
    type === 'object' && server.objectDraft
      ? { type, name: OBJECT.name, item: { ...server.objectDraft, _draft: true }, version: 'v2' }
      : null,
  ),
  get: vi.fn(async () => undefined),
  references: vi.fn(async () => []),
  publishPackageDrafts: vi.fn(async () => {
    const published = server.drafts.map((d) => ({ type: d.type, name: d.name }));
    server.drafts = [];
    return { success: true, published };
  }),
  withPreviewDrafts() {
    return this;
  },
};

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useMetadataClient: () => mockClient,
    useMetadataTypes: () => ({ loading: false, error: null, entries: [] }),
  };
});
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useAdapter: () => dataSource };
});
vi.mock('../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
vi.mock('../metadata-admin/AccessExplainPanel', () => ({ AccessExplainPanel: () => null }));
vi.mock('../../preview/DraftChangesPanel', () => ({
  DraftChangesPanel: ({ onPublish }: { onPublish?: () => void | Promise<void> }) => (
    <button type="button" data-testid="changes-panel-publish" onClick={() => void onPublish?.()}>
      publish all
    </button>
  ),
}));

// The console's preview and authoring code loads `@objectstack/lint` lazily;
// warmed here so its first load is paid at import, not inside a test's clock.
import '@objectstack/lint';
// The surface mounts the command palette, whose record preview reaches the
// `lazy()` detail entry: its first load is paid here too, not in a test's clock.
import '@object-ui/plugin-detail';
import { StudioDesignSurface } from './StudioDesignSurface';
import { StudioPillarRedirect } from './StudioPillarRedirect';
import { t, tFormat } from '../metadata-admin/i18n';
import { emitMetadataRefresh } from '../../assistant/assistantBus';
import { createEmptyDataSource } from './__tests__/emptyDataSource';

const dataSource = createEmptyDataSource();

const answer = (body: unknown) => ({ headers: new Headers(), ok: true, status: 200, json: async () => body });

beforeEach(() => {
  server.drafts = [];
  server.objectDraft = null;
  window.sessionStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url === '/api/v1/packages/summary') {
        return answer({ success: true, data: { packages: [{ manifest: { id: PACKAGE_ID, name: 'Acme' }, writable: true }] } });
      }
      if (url === DRAFTS) return answer({ drafts: server.drafts });
      return answer([]);
    }),
  );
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
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const SLOW = { timeout: 4000 };
const header = () => screen.getByTestId('data-object-header');
const headerStatus = () => within(header()).queryByTestId('studio-item-status');
const draftLine = (count: number) => tFormat('engine.studio.itemDraftPending', 'en', { count });

/** The copilot's draft rows: the open object, and a view of it. */
const COPILOT_DRAFTS = [
  { type: 'object', name: OBJECT.name, label: 'Task', packageId: PACKAGE_ID, updatedAt: null, updatedBy: 'u1' },
  { type: 'view', name: `${OBJECT.name}.board`, label: 'Board', packageId: PACKAGE_ID, updatedAt: null, updatedBy: 'u1' },
];

/** Open the object designer on the Task object, with an empty ledger. */
async function openTask() {
  render(
    <MemoryRouter initialEntries={[`/studio/${PACKAGE_ID}/metadata/object/acme_task`]}>
      <Routes>
        <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
        <Route path="/studio/:packageId/:tab" element={<StudioPillarRedirect><StudioDesignSurface /></StudioPillarRedirect>} />
      </Routes>
    </MemoryRouter>,
  );
  // objectstack#36904 — the object designer opens on the object's address.
  await waitFor(() => expect(within(header()).getAllByText('Task')[0]).toBeInTheDocument(), SLOW);
  expect(headerStatus()).toBeNull();
  expect(screen.queryByTestId('studio-menu-overview-pending')).toBeNull();
}

/** The copilot's tool wrote drafts server-side, and its result landed. */
async function copilotDrafts(rows: Array<Record<string, unknown>>) {
  server.drafts = rows;
  await act(async () => {
    emitMetadataRefresh();
  });
}

describe('the item header\'s draft line follows the badge\'s ledger (objectui#12725)', () => {
  it('shows 「草稿 · N 项未发布」 on the open object as the copilot\'s draft lands, N the badge\'s number', async () => {
    await openTask();
    await copilotDrafts(COPILOT_DRAFTS);

    await waitFor(() => expect(headerStatus()).toHaveTextContent(draftLine(2)));
    expect(screen.getByTestId('studio-menu-overview-pending')).toHaveTextContent('2');
    // The longer sentence says what N counts.
    expect(headerStatus()).toHaveAccessibleDescription(tFormat('engine.studio.itemDraftPendingTitle', 'en', { count: 2 }));
    // The pillar's own reading re-read the object, which has no draft of its own here.
    expect(screen.queryByText(t('engine.studio.unpublishedDraft', 'en'))).toBeNull();
  });

  it('is gone after a publish', async () => {
    await openTask();
    await copilotDrafts(COPILOT_DRAFTS);
    await waitFor(() => expect(headerStatus()).toHaveTextContent(draftLine(2)));

    await act(async () => {
      fireEvent.click(screen.getByTestId('changes-panel-publish'));
    });

    expect(mockClient.publishPackageDrafts).toHaveBeenCalledWith(PACKAGE_ID);
    await waitFor(() => expect(headerStatus()).toBeNull());
    expect(screen.queryByTestId('studio-menu-overview-pending')).toBeNull();
  });

  it('is gone after a discard takes the item off the ledger', async () => {
    await openTask();
    await copilotDrafts(COPILOT_DRAFTS);
    await waitFor(() => expect(headerStatus()).toHaveTextContent(draftLine(2)));

    // The object's draft is discarded (the view's stays), and the discarding
    // door announces it.
    await copilotDrafts(COPILOT_DRAFTS.slice(1));

    await waitFor(() => expect(headerStatus()).toBeNull());
    expect(screen.getByTestId('studio-menu-overview-pending')).toHaveTextContent('1');
  });

  it('CONTROL: a draft of another item is counted by the badge and marks no header', async () => {
    await openTask();
    await copilotDrafts([
      { type: 'object', name: 'acme_project', label: 'Project', packageId: PACKAGE_ID, updatedAt: null, updatedBy: 'u1' },
    ]);

    await waitFor(() => expect(screen.getByTestId('studio-menu-overview-pending')).toHaveTextContent('1'));
    expect(headerStatus()).toBeNull();
  });
});

const objectDraftReads = () =>
  (mockClient.getDraft.mock.calls as unknown as Array<[string, string]>).filter(
    ([type, name]) => type === 'object' && name === OBJECT.name,
  ).length;

describe('the item header\'s draft line after the copilot\'s undo, the object opened WITH a draft (objectstack#32610)', () => {
  it('goes once the undo empties the ledger, and the pillar re-reads its own reading of the object', async () => {
    server.objectDraft = { ...OBJECT, description: 'copilot draft' };
    server.drafts = COPILOT_DRAFTS;
    render(
      <MemoryRouter initialEntries={[`/studio/${PACKAGE_ID}/metadata/object/acme_task`]}>
        <Routes>
          <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
          <Route path="/studio/:packageId/:tab" element={<StudioPillarRedirect><StudioDesignSurface /></StudioPillarRedirect>} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(headerStatus()).toHaveTextContent(draftLine(2)), SLOW);
    const before = objectDraftReads();
    expect(before).toBeGreaterThan(0);

    // Undo all: both drafts are discarded server-side, and the undo announces it.
    server.objectDraft = null;
    await copilotDrafts([]);

    await waitFor(() => expect(headerStatus()).toBeNull());
    expect(screen.queryByTestId('studio-menu-overview-pending')).toBeNull();
    await waitFor(() => expect(objectDraftReads()).toBe(before + 1));
    expect(screen.queryByText(t('engine.studio.unpublishedDraft', 'en'))).toBeNull();
  });
});

describe('a draft an agent stages outside the tab reaches the open item when the tab is visible again (objectstack#32592)', () => {
  function switchTab(hidden: boolean): void {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (hidden ? 'hidden' : 'visible'),
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }
  afterEach(() => {
    switchTab(false);
  });

  it('the badge, the header line and the pillar\'s own draft read all move on the one return, with no pulse sent by anyone', async () => {
    await openTask();
    const before = objectDraftReads();

    // The user is in the MCP client; the agent stages drafts of the open object.
    switchTab(true);
    server.objectDraft = { ...OBJECT, description: 'mcp draft' };
    server.drafts = COPILOT_DRAFTS;

    switchTab(false);

    await waitFor(() => expect(screen.getByTestId('studio-menu-overview-pending')).toHaveTextContent('2'), SLOW);
    await waitFor(() => expect(headerStatus()).toHaveTextContent(draftLine(2)));
    // The Data pillar re-read its open object on the same pulse — where its
    // draft marks are read from (objectstack#32610).
    await waitFor(() => expect(objectDraftReads()).toBeGreaterThan(before));
  });

  it('CONTROL: a return that finds the ledger unchanged re-reads no item', async () => {
    await openTask();
    const before = objectDraftReads();
    switchTab(true);
    switchTab(false);
    // Give the return read time to answer.
    await new Promise((r) => setTimeout(r, 100));
    expect(objectDraftReads()).toBe(before);
    expect(headerStatus()).toBeNull();
  });
});
