// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37269 — a review link reaches a permission set's draft review.
 *
 * The producer writes `?review=1` for any draft item, a permission set
 * included, and names no package. There were two; the Packages page's
 * per-draft link retired with the page's development face (objectstack#37401).
 * Setup's metadata route (`SetupMetadataRoute` in `AppContent.tsx`, re-stated
 * below from the same two helpers; the route itself is pinned in
 * `AppContent.setupMetadataStudio-28578.test.tsx`) still sends a bookmarked
 * `APP/metadata/TYPE/NAME?review=1` on to Studio:
 *  - the chat's 「Review N change(s)」 (`DraftReviewNavigator` in
 *    `AppContent.tsx`), which navigates to `setupMetadataStudioPath(item,
 *    'review=1')`, called here with the same arguments.
 *
 * Both land on Studio's cross-package leg, which reads who holds the set and
 * opens it on that package's Access page (objectstack#45242), where the review
 * opens: the pending draft against the published set. A set no package holds
 * keeps the REAL matrix (`PermissionMatrixEditPage`, the editor
 * `builtinComponents` registers), which opens the generic draft review
 * (`DraftReviewSheet`), the draft read by name.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
// The matrix reaches `@objectstack/lint`'s dynamic imports; their first load is
// paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';

const PKG = 'com.acme.crm';
const SET = 'acme_sales_rep';
const PUBLISHED = { name: SET, label: 'Sales rep', objects: { acme_lead: { allowRead: true } }, fields: {} };
const DRAFT = {
  type: 'permission',
  name: SET,
  version: 'v1',
  item: { ...PUBLISHED, objects: { acme_lead: { allowRead: true, allowEdit: true } } },
};

/** `holder`: the package the set is served from; `null`, this environment's own set. */
function makeClient(draft: typeof DRAFT | null, holder: string | null = PKG) {
  return {
    save: vi.fn(async (_t: string, _n: string, body: Record<string, unknown>) => body),
    reset: vi.fn(async () => ({})),
    withPreviewDrafts() {
      return this;
    },
    list: vi.fn(async (type: string) => {
      if (type === 'object') return [{ name: 'acme_lead', label: 'Lead' }];
      return type === 'permission' ? [{ name: SET, label: 'Sales rep', _packageId: holder ?? 'sys_metadata' }] : [];
    }),
    listDrafts: vi.fn(async () => (draft ? [{ type: 'permission', name: SET, packageId: holder }] : [])),
    layered: vi.fn(async () => ({ effective: PUBLISHED, code: null, overlay: null, overlayScope: null, draft: draft?.item ?? null })),
    getDraft: vi.fn(async () => draft),
    get: vi.fn(async () => ({ fields: [] })),
  };
}

let clientImpl: ReturnType<typeof makeClient>;
vi.mock('../metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => clientImpl,
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: [{ type: 'permission', label: 'Permission', allowEnvironmentOverlay: false, allowRuntimeCreate: true }],
  }),
}));
vi.mock('../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => true,
  useCanReadAuthoringTrail: () => true,
}));
vi.mock('../metadata-admin/catalog-scope', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWalledCatalogReadOnly: () => false,
}));
vi.mock('./packageSummaryRead.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchListedPackageSummaries: vi.fn(async () => new Map()),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { t } from '../metadata-admin/i18n';
import { registerMetadataResource } from '../metadata-admin/registry';
import { PermissionMatrixEditPage } from '../metadata-admin/PermissionMatrixEditor';
import { StudioAccessSetsSection } from './access/StudioAccessSetsSection';
import { StudioMetadataArea } from './StudioMetadataArea';
import { setupMetadataRest, setupMetadataStudioPath } from './setupMetadataRedirect';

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

function respond(body: unknown) {
  const text = JSON.stringify(body);
  return { ok: true, status: 200, text: async () => text, headers: new Headers(), json: async () => JSON.parse(text) } as unknown as Response;
}

/** Setup's metadata route as `AppContent` declares it (`SetupMetadataRoute`): on to Studio, query kept. */
function SetupMetadataRoute() {
  const location = useLocation();
  const target = setupMetadataStudioPath(setupMetadataRest(location.pathname) ?? '', location.search, location.hash);
  return target ? <Navigate to={target} replace /> : <div data-testid="setup-kept" />;
}

/** The chat's 「Review N change(s)」, as `DraftReviewNavigator` navigates it. */
function ChatReview({ type, name }: { type: string; name: string }) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      data-testid="chat-review"
      onClick={() => {
        const item = `${encodeURIComponent(type)}/${encodeURIComponent(name)}`;
        navigate(setupMetadataStudioPath(item, 'review=1') ?? `/apps/setup/metadata/${item}?review=1`);
      }}
    />
  );
}

function Where() {
  const { pathname, search } = useLocation();
  return <span data-testid="where">{pathname + search}</span>;
}

/** The Access group's permission sets, as the surface mounts them. */
function AccessSets() {
  const { packageId = '' } = useParams<{ packageId: string }>();
  return <StudioAccessSetsSection packageId={packageId} packageName={packageId} namespace={null} readOnly={false} />;
}

function mount(start: string) {
  render(
    <MemoryRouter initialEntries={[start]}>
      <Where />
      <Routes>
        <Route
          path="/apps/setup/component/packages"
          element={
            <ChatReview type="permission" name={SET} />
          }
        />
        <Route path="/apps/setup/metadata/*" element={<SetupMetadataRoute />} />
        <Route path="/studio/~all/metadata/*" element={<StudioMetadataArea packageId={null} />} />
        <Route path="/studio/:packageId/access-sets" element={<AccessSets />} />
      </Routes>
    </MemoryRouter>,
  );
}

const where = () => screen.getByTestId('where').textContent ?? '';
const reviewPanel = () => screen.findByTestId('draft-review-panel', undefined, { timeout: 8000 });
const SET_ON_ALL_LEG = `/studio/~all/metadata/permission/${SET}`;
const SET_ACCESS_PAGE = `/studio/${PKG}/access-sets?set=${SET}`;
/** The matrix's grant cells of the set's one object (`hidden`: a modal sheet hides the page from the role tree). */
const leadCells = () => screen.findAllByRole('checkbox', { name: /^acme_lead /, hidden: true }, { timeout: 8000 });

beforeEach(() => {
  clientImpl = makeClient(DRAFT);
  // As builtinComponents registers it: the matrix is the set's own item page.
  registerMetadataResource({ type: 'permission', EditPage: PermissionMatrixEditPage });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) =>
      String(input).startsWith('/api/v1/meta/_drafts')
        ? respond({ success: true, data: { drafts: [{ type: 'permission', name: SET }] } })
        : respond({ success: true, data: {} }),
    ),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

/** The review is open: the draft's grant against the published one. */
async function expectReview() {
  const panel = await reviewPanel();
  expect(screen.getByRole('dialog')).toHaveTextContent(t('designer.draftReview.title', 'en'));
  expect(within(panel).getByText('objects')).toBeInTheDocument();
  expect(within(panel).queryByText('label')).toBeNull();
}

const doors: ReadonlyArray<[string, () => void]> = [
  ['a bookmarked Setup review address', () => mount(`/apps/setup/metadata/permission/${SET}?review=1`)],
  [
    'the chat\'s 「Review N change(s)」',
    () => {
      mount('/apps/setup/component/packages');
      fireEvent.click(screen.getByTestId('chat-review'));
    },
  ],
];

describe('a review link reaches a permission set\'s draft review (objectstack#37269)', () => {
  it.each(doors)('%s opens a package\'s set on its Access page with the review shown', async (_door, go) => {
    go();
    await expectReview();
    // `?review=1` leaves the address once the review is open.
    await waitFor(() => expect(where()).toBe(SET_ACCESS_PAGE));
    expect(clientImpl.getDraft).toHaveBeenCalledWith('permission', SET, { packageId: PKG });
  });

  it('CONTROL: the same page without `?review=1` opens no review', async () => {
    mount(`/apps/setup/metadata/permission/${SET}`);
    await screen.findByTestId('studio-access-set-title', undefined, { timeout: 8000 });
    expect(where()).toBe(SET_ACCESS_PAGE);
    expect(screen.queryByTestId('draft-review-panel')).toBeNull();
  });

  it('a set with no pending draft opens no review, and the address still drops `?review=1`', async () => {
    clientImpl = makeClient(null);
    mount(`/apps/setup/metadata/permission/${SET}?review=1`);
    await screen.findByTestId('studio-access-set-title', undefined, { timeout: 8000 });
    await waitFor(() => expect(where()).toBe(SET_ACCESS_PAGE), { timeout: 8000 });
    expect(screen.queryByTestId('draft-review-panel')).toBeNull();
  });
});

describe('a set no package holds keeps the matrix, whose review opens over it (objectstack#37269)', () => {
  it.each(doors)('%s opens the matrix with the review shown', async (_door, go) => {
    clientImpl = makeClient(DRAFT, null);
    go();
    await expectReview();
    // The matrix is the page under it, still editable, read by name: the
    // address names no package.
    const cells = await leadCells();
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) expect(cell).toBeEnabled();
    expect(clientImpl.getDraft).toHaveBeenCalledWith('permission', SET, {});
    await waitFor(() => expect(where()).toBe(SET_ON_ALL_LEG));
  });

  it('CONTROL: the same page without `?review=1` opens no review', async () => {
    clientImpl = makeClient(DRAFT, null);
    mount(`/apps/setup/metadata/permission/${SET}`);
    await leadCells();
    expect(where()).toBe(SET_ON_ALL_LEG);
    expect(screen.queryByTestId('draft-review-panel')).toBeNull();
    // The routed matrix reads no draft at all without a package or a review.
    expect(clientImpl.getDraft).not.toHaveBeenCalled();
  });
});
