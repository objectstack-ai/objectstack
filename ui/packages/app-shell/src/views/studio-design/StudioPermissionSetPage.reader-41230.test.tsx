// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack-ai/objectstack#41230 — a permission set's page for a Studio
 * reader: a principal Studio's entry gate let in holding `studio.access`
 * without `manage_metadata`, on a WRITABLE package. The metadata door refuses
 * that reader's save, so the page offers no edit and claims nothing a save
 * would do:
 *
 *  - the header's status place says nothing (no "live on save" chip), where a
 *    holder is told what a save does;
 *  - ⋯ holds no "Edit name / label" (the matrix hands its menu item only where
 *    the set can be saved), and the header draws no ⋯ of the page's own when
 *    that leaves it empty;
 *  - the matrix names the reason in its capability note;
 *  - a pending draft, the person's own or the AI's, is offered no Discard:
 *    the door's draft reset refuses that reader as its save does.
 *
 * The REAL `useCanAuthorMetadata` answers here, from the set the entry gate
 * loaded (`StudioEntryPermissionsProvider`), with no session permission
 * provider around it, as the console draws `/studio/*`. The holder is the
 * control.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
// The matrix reaches `@objectstack/lint`'s dynamic imports; their first load is
// paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
// The reach also holds a lazy `@objectstack/metadata-core` load (a tool binding's
// fields); it is paid at collection as well (`check:test-source-alias`).
import '@objectstack/metadata-core';

const BASE_PKG = 'hotcrm';
const PAIR_PKG = 'hotcrm.custom';
const APP_PKG = 'com.acme.fieldservice';
const SET = 'hotcrm_sales_rep';
const BODY = { name: SET, label: 'Sales rep', objects: { crm_lead: { allowRead: true } }, fields: {} };

/** The package's pending drafts, and the set's draft as the strict draft read serves it. */
let drafts: string[] = [];
let draft: Record<string, unknown> | null = null;
/** The set's pending draft, written by `by`. */
function draftOf(by: 'copilot' | 'studio') {
  return {
    type: 'permission',
    name: SET,
    item: { ...BODY, label: 'Sales rep (draft)' },
    draftChanges: [{ path: ['label'], by, actor: 'u1', at: '2026-12-14T10:00:00.000Z' }],
  };
}

const client = {
  save: vi.fn(async (_t: string, _n: string, body: Record<string, unknown>) => body),
  reset: vi.fn(async () => ({})),
  withPreviewDrafts() {
    return this;
  },
  list: vi.fn(async (type: string) => {
    if (type === 'object') return [{ name: 'crm_lead', label: 'Lead' }];
    return type === 'permission' ? [{ name: SET, label: 'Sales rep' }] : [];
  }),
  listDrafts: vi.fn(async () => drafts.map((n) => ({ name: n }))),
  layered: vi.fn(async () => ({ effective: BODY, code: null, overlay: null, overlayScope: null })),
  getDraft: vi.fn(async () => draft),
  get: vi.fn(async () => ({ fields: [] })),
};
vi.mock('../metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: [{ type: 'permission', label: 'Permission', allowEnvironmentOverlay: false, allowRuntimeCreate: true }],
  }),
}));
vi.mock('../metadata-admin/catalog-scope', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWalledCatalogReadOnly: () => false,
}));
vi.mock('../item-tools/ItemToolTabs.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ItemToolTabPanel: ({ tab }: { tab: string }) => <div data-testid="tool-panel" data-tab={tab} />,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
vi.mock('../metadata-admin/AccessExplainPanel', () => ({ AccessExplainPanel: () => null }));

import { t, tFormat } from '../metadata-admin/i18n';
import { StudioPermissionSetPage } from './StudioPermissionSetPage';
import { StudioEntryPermissionsProvider } from './studioEntryPermissions';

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

const en = (key: string) => t(key, 'en');
const READER = ['studio.access'] as const;
const HOLDER = ['studio.access', 'manage_metadata'] as const;

function ItemRoute() {
  const { packageId = '', name = '' } = useParams<{ packageId: string; name: string }>();
  return <StudioPermissionSetPage packageId={packageId} name={name} readOnly={false} />;
}

/** The set's page on a writable package, under the Studio entry gate holding `entrySet`. */
async function mount(pkg: string, entrySet: readonly string[]) {
  render(
    <StudioEntryPermissionsProvider value={entrySet}>
      <MemoryRouter initialEntries={[`/studio/${pkg}/metadata/permission/${SET}?package=${pkg}`]}>
        <Routes>
          <Route path="/studio/:packageId/metadata/permission/:name" element={<ItemRoute />} />
        </Routes>
      </MemoryRouter>
    </StudioEntryPermissionsProvider>,
  );
  // The title draws the set's NAME first and its label once the item's read
  // lands: the exact-label read is retried until it holds, never read once
  // off the first draw (objectstack#41637).
  await waitFor(() => expect(screen.getByTestId('studio-detail-title')).toHaveTextContent('Sales rep'), { timeout: 8000 });
  await screen.findByTestId('perm-studio-sections', undefined, { timeout: 8000 });
}

beforeEach(() => {
  drafts = [];
  draft = null;
  window.history.replaceState(null, '', '/');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ success: true, data: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('a permission set\'s status place for a Studio reader who may not author (objectstack#41230)', () => {
  it.each([
    [APP_PKG, 'engine.studio.access.banner'],
    [PAIR_PKG, 'engine.studio.access.bannerPair'],
  ] as const)('on %s: the reader is told nothing a save does; the holder is', async (pkg, bannerKey) => {
    const banner = tFormat(bannerKey, 'en', { package: BASE_PKG });
    await mount(pkg, READER);
    expect(screen.queryByTestId('studio-item-status')).toBeNull();
    expect(screen.queryByText(banner)).toBeNull();
    expect(screen.getByTestId('perm-capability-readonly')).toHaveTextContent(en('engine.edit.capabilityReadOnly'));
    cleanup();

    await mount(pkg, HOLDER);
    expect(await screen.findByTestId('studio-item-status')).toHaveTextContent(banner);
    expect(screen.queryByTestId('perm-capability-readonly')).toBeNull();
  });
});

describe('a permission set\'s ⋯ "Edit name / label" for a Studio reader who may not author (objectstack#41230)', () => {
  it('the reader is offered no name and label editor, and no empty ⋯', async () => {
    await mount(APP_PKG, READER);
    expect(screen.queryByTestId('studio-detail-more')).toBeNull();
    expect(screen.queryByText(en('perm.basics.editHint'))).toBeNull();
    expect(screen.queryByTestId('perm-basics')).toBeNull();
  });

  it('CONTROL — the holder\'s ⋯ offers it, and it opens the name and label fields', async () => {
    await mount(APP_PKG, HOLDER);
    fireEvent.pointerDown(screen.getByTestId('studio-detail-more'), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(await screen.findByText(en('perm.basics.editHint')));
    expect(await screen.findByTestId('perm-basics')).toBeInTheDocument();
  });
});

describe('a permission set\'s draft Discard for a Studio reader who may not author (objectstack#41230)', () => {
  it('a person\'s own draft: the reader is offered no Discard draft; the holder is', async () => {
    drafts = [SET];
    draft = draftOf('studio');
    await mount(APP_PKG, READER);
    await waitFor(() => expect(client.listDrafts).toHaveBeenCalled());
    await waitFor(() => expect(client.getDraft).toHaveBeenCalled());
    expect(screen.queryByTestId('access-discard-draft')).toBeNull();
    cleanup();

    await mount(APP_PKG, HOLDER);
    expect(await screen.findByTestId('access-discard-draft', undefined, { timeout: 8000 })).toBeEnabled();
  });

  it('the AI\'s draft: the reader reads the notice with no Discard; the holder\'s notice offers it', async () => {
    drafts = [SET];
    draft = draftOf('copilot');
    await mount(APP_PKG, READER);
    expect(await screen.findByTestId('studio-ai-draft-notice', undefined, { timeout: 8000 })).toHaveTextContent(
      en('engine.studio.aiDraft.notice'),
    );
    expect(screen.queryByTestId('studio-ai-draft-discard')).toBeNull();
    expect(screen.queryByTestId('access-discard-draft')).toBeNull();
    cleanup();

    await mount(APP_PKG, HOLDER);
    await screen.findByTestId('studio-ai-draft-notice', undefined, { timeout: 8000 });
    expect(screen.getByTestId('studio-ai-draft-discard')).toBeInTheDocument();
  });
});
