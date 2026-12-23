// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#11807 — Studio's publish says how many items went live, and an
 * answer in which nothing went live is never told as a success.
 *
 * ## What was measured before this card
 *
 * The success toast already fired on this surface: with the real review sheet
 * and the real client, a publish of two drafts toasted the one sentence that
 * names no number — "Published all drafts in this package (one atomic
 * release)". So the gap was the count, not the toast. And two zero answers were
 * wrong in opposite directions: the package-less scope toasted its success
 * sentence after publishing nothing, and the batch's `nothing_to_publish`
 * answer (`success: false`, which the spec says not to read as a refusal) was
 * thrown as a failure. A refusal itself reached the author as "Action failed":
 * the batch's own `success` is false on it, and that was read before
 * `failed[]`, where the refused item and its reason are.
 *
 * ## Real vs stubbed
 *
 * Real: the surface, `useMetadataClient` and the client it builds — which is
 * what unwraps the batch route's `{ success, data }` envelope, so `published[]`
 * is read through the same composition the console reads it through. Stubbed:
 * `sonner`, `globalThis.fetch` (the server), `packages-io`'s package list, and
 * `DraftChangesPanel`, reduced to the button that fires `onPublish` (the sheet
 * has its own tests, `../../preview/__tests__/`).
 *
 * objectstack#37454 — the package's publish has a second door, 概览
 * Overview's Pending tab (the panel drawn in place, `embedded`), wired to the
 * same publish: every package-batch case below runs through both doors, the
 * top bar's and the Pending tab's, with the same expectations.
 *
 * The expected sentences are read from the string table through the same
 * `tFormat` the surface calls, so what is pinned is which row and which count,
 * never the prose.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';

const PACKAGE_ID = 'app.b2r4';

vi.mock('sonner', () => ({
  toast: {
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    message: vi.fn(),
    dismiss: vi.fn(),
  },
  Toaster: () => null,
}));

vi.mock('./packageSummaryRead', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchPackageSummaries: vi.fn(async () => [
    { id: PACKAGE_ID, name: PACKAGE_ID, writable: true, namespace: 'b2r4' },
  ]),
}));

vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useAdapter: () => ({}) };
});

vi.mock('../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
vi.mock('../metadata-admin/AccessExplainPanel', () => ({ AccessExplainPanel: () => null }));
vi.mock('../../preview/DraftChangesPanel', () => ({
  DraftChangesPanel: ({ onPublish, embedded }: { onPublish?: () => void | Promise<void>; embedded?: boolean }) =>
    onPublish ? (
      <button
        type="button"
        data-testid={embedded ? 'publish-all-drafts-pending-tab' : 'publish-all-drafts'}
        onClick={() => void onPublish()}
      >
        publish
      </button>
    ) : null,
}));

import { toast } from 'sonner';
// The source under test reaches `@objectstack/lint` through a dynamic import; its
// first load is paid here, at collection, never inside a case's clock
// (`check:test-source-alias`).
import '@objectstack/lint';
import '@object-ui/plugin-detail';
import { StudioDesignSurface } from './StudioDesignSurface';
import { StudioPillarRedirect } from './StudioPillarRedirect';
import { t, tFormat } from '../metadata-admin/i18n';
// The source under test reaches these dynamic imports (the command palette's
// record preview, the drafts panel's lint, the code editor): their first load
// is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@object-ui/plugin-detail';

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
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
  (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

/**
 * A batch answer as the producer sends it: the protocol's result, which carries
 * its own `success` (`=== (outcome === 'published')`, pinned upstream), inside
 * the dispatcher's `{ success: true, data }` envelope — `true` on every 200,
 * the refusals and `nothing_to_publish` included.
 */
function batch(data: Record<string, unknown>) {
  return { success: true, data: { success: data.outcome === 'published', ...data } };
}

const published = (...names: string[]) =>
  names.map((name, i) => ({ type: 'object', name, version: `sha256:${i}` }));

let batchBody: unknown;
let orgDrafts: Array<{ type: string; name: string; packageId: null; label?: string }> = [];
/** Every publish request the surface sent: the batch door and the by-reference one. */
const posts: string[] = [];

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  posts.length = 0;
  orgDrafts = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (/\/publish(-drafts)?$/.test(url)) posts.push(url);
      if (url.includes('/publish-drafts')) return json(batchBody);
      if (/\/meta\/flow\/[^/]+\/publish$/.test(url)) return json({ success: true });
      if (url === '/api/v1/meta/_drafts') return json({ drafts: orgDrafts });
      // Every other read (the package's drafts count, the type registry, the
      // pillar lists) answers empty — none of them is under test here.
      return json([]);
    }) as unknown as typeof fetch,
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function publishAt(path: string, expectPosts: number, button = 'publish-all-drafts'): Promise<void> {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
        <Route path="/studio/:packageId/:tab" element={<StudioPillarRedirect><StudioDesignSurface /></StudioPillarRedirect>} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByTestId(button));
  await waitFor(() => expect(posts).toHaveLength(expectPosts));
}

/**
 * objectstack#37454 — the two doors of the package's publish: the top bar's
 * Publish (its review sheet's button), and 概览 Overview's Pending tab.
 */
const PACKAGE_DOORS = [
  { door: 'the top bar', path: `/studio/${PACKAGE_ID}/interfaces`, button: 'publish-all-drafts' },
  { door: 'the overview\'s Pending tab', path: `/studio/${PACKAGE_ID}/overview?tab=pending`, button: 'publish-all-drafts-pending-tab' },
] as const;

/** Every toast the publish raised, by kind. */
function toasts() {
  return {
    success: vi.mocked(toast.success).mock.calls.map((c) => c[0]),
    info: vi.mocked(toast.info).mock.calls.map((c) => c[0]),
    error: vi.mocked(toast.error).mock.calls.map((c) => c[0]),
  };
}

describe.each(PACKAGE_DOORS)('the package publish names how many items went live, and what was refused (objectui#11807) — from $door', ({ path, button }) => {
  it('two published items: the count row, with 2', async () => {
    batchBody = batch({
      outcome: 'published',
      publishedCount: 2,
      failedCount: 0,
      published: published('repairs_repair_ticket', 'visit'),
      failed: [],
    });
    await publishAt(path, 1, button);
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(toasts().success).toEqual([tFormat('engine.studio.publishedAllCount', 'en', { count: 2 })]);
    expect(toasts().error).toEqual([]);
  });

  it('one published item: the singular row, with 1', async () => {
    batchBody = batch({
      outcome: 'published',
      publishedCount: 1,
      failedCount: 0,
      published: published('visit'),
      failed: [],
    });
    await publishAt(path, 1, button);
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(toasts().success).toEqual([tFormat('engine.studio.publishedAllCountOne', 'en', { count: 1 })]);
  });

  // objectstack#33277 — the registry refused an object of a batch that landed:
  // `success` is false and `failed[]` empty. Studio names the count, as it did
  // while the server answered `published` for this (the object's warning rides
  // its element and reaches the author through the client), never "Action failed".
  it('a published_unregistered batch: the count row, not a failure', async () => {
    batchBody = batch({
      outcome: 'published_unregistered',
      publishedCount: 2,
      failedCount: 0,
      published: published('repairs_repair_ticket', 'visit'),
      failed: [],
      unregistered: [{ type: 'object', name: 'visit', rule: 'object-registry-refused' }],
    });
    await publishAt(path, 1, button);
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(toasts().success).toEqual([tFormat('engine.studio.publishedAllCount', 'en', { count: 2 })]);
    expect(toasts().error).toEqual([]);
  });

  it('nothing to publish: said as such, neither a success nor a failure', async () => {
    batchBody = batch({ outcome: 'nothing_to_publish', publishedCount: 0, failedCount: 0, published: [], failed: [] });
    await publishAt(path, 1, button);
    await waitFor(() => expect(toast.info).toHaveBeenCalled());
    expect(toasts()).toEqual({ success: [], info: [t('engine.studio.publishNoneTitle', 'en')], error: [] });
  });

  it('a refused batch claims no success, and names the refused item with the server’s reason', async () => {
    // The refusal as the producer answers it: the batch's own `success` is
    // false AND `failed[]` carries the reason. Read `success` first and the
    // reason never reaches the author (measured: "Action failed").
    const reason = 'sharingModel is not set';
    batchBody = batch({
      outcome: 'refused',
      publishedCount: 0,
      failedCount: 1,
      published: [],
      failed: [{ type: 'object', name: 'visit', error: reason, code: 'SECURITY_OWD_UNSET' }],
    });
    await publishAt(path, 1, button);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toasts().success).toEqual([]);
    expect(toasts().info).toEqual([]);
    expect(toasts().error).toEqual([tFormat('engine.studio.publishRefusedOne', 'en', { count: 1 })]);
    // objectstack#26730 — the item and its reason ride in the description; the
    // reason is also kept on the item's Pending changes entry.
    const description = (vi.mocked(toast.error).mock.calls[0][1] as { description?: string } | undefined)?.description;
    expect(description).toContain('visit');
    expect(description).toContain(reason);
  });
});

// objectstack#38150 — the package-less scope's batch publish retired with the scope, and the four
// cases that stood here went with it: the count row for two flow drafts, the label for one, the
// flows named in the toast's description, and the zero that claims no success. No page raises
// those toasts now. A draft of no package publishes from Home's Publish all
// (`preview/__tests__/usePublishAllDrafts.refusal-11922.test.tsx`, the package-less drafts after
// the batch) and from its own item page (`StudioDesignSurface.packageLessFlows-11553.test.tsx`).
describe('the retired package-less scope publishes nothing from Studio (objectstack#38150)', () => {
  function Where() {
    const { pathname, search } = useLocation();
    return <div data-testid="where-retired">{`${pathname}${search}`}</div>;
  }

  it('its old address, with package-less drafts pending, lands on the Loose list: no publish door, nothing sent, no toast', async () => {
    orgDrafts = [
      { type: 'flow', name: 'qa_alert_clone', packageId: null },
      { type: 'flow', name: 'qa_digest_clone', packageId: null },
    ];
    render(
      <MemoryRouter initialEntries={['/studio/~org/automations']}>
        <Where />
        <Routes>
          <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
          <Route path="/studio/:packageId/:tab" element={<StudioPillarRedirect><StudioDesignSurface /></StudioPillarRedirect>} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByTestId('where-retired').textContent).toBe('/studio/~all/metadata/flow?source=loose'), {
      timeout: 8000,
    });
    // The surface is up on the leg (its menu is drawn), and the leg mounts no review sheet.
    await screen.findByTestId('studio-menu', undefined, { timeout: 8000 });
    expect(screen.queryByTestId('publish-all-drafts')).toBeNull();
    expect(screen.queryByTestId('publish-all-drafts-pending-tab')).toBeNull();
    expect(screen.queryByTestId('studio-scope-changes')).toBeNull();
    expect(posts).toEqual([]);
    expect(toasts()).toEqual({ success: [], info: [], error: [] });
  });

  // CONTROL: the sheet's stand-in does draw its button where a package's publish is offered —
  // every case of the block above clicks it — so its absence here is the leg's, not the stub's.
});

// objectstack#27521 (Studio row 35) — a published app or object reaches
// members only through a permission set, and nothing said so: the author found
// out when a member reported an empty app. The toast now says it and offers
// the way to Access.
describe('a publish that put an app or object live points the author to Access (objectstack#27521)', () => {
  function LocationProbe() {
    const { pathname, search } = useLocation();
    return <div data-testid="location">{`${pathname}${search}`}</div>;
  }

  it('an object went live: the hint, and "Open Access" leads to the package\'s permission sets', async () => {
    batchBody = batch({
      outcome: 'published',
      publishedCount: 1,
      failedCount: 0,
      published: published('visit'),
      failed: [],
    });
    render(
      <MemoryRouter initialEntries={[`/studio/${PACKAGE_ID}/data`]}>
        <Routes>
          <Route path="/studio/:packageId/metadata/*" element={<><StudioDesignSurface area="metadata" /><LocationProbe /></>} />
          <Route path="/studio/:packageId/:tab" element={<><StudioPillarRedirect><StudioDesignSurface /></StudioPillarRedirect><LocationProbe /></>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByTestId('publish-all-drafts'));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const [title, options] = vi.mocked(toast.success).mock.calls[0] as [
      string,
      { description?: string; action?: { label: string; onClick: () => void } },
    ];
    expect(title).toBe(tFormat('engine.studio.publishedAllCountOne', 'en', { count: 1 }));
    expect(options.description).toBe(t('engine.studio.publishedAccessHint', 'en'));
    expect(options.action?.label).toBe(t('engine.studio.publishedOpenAccess', 'en'));
    options.action!.onClick();
    // objectstack#36909 — the package's permission sets, in one hop: not the retired Access pillar's address.
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(`/studio/${PACKAGE_ID}/metadata/permission?package=${PACKAGE_ID}`),
    );
  });

  it('CONTROL — only a flow went live: the plain toast, no Access hint', async () => {
    batchBody = batch({
      outcome: 'published',
      publishedCount: 1,
      failedCount: 0,
      published: [{ type: 'flow', name: 'visit_reminder', version: 'sha256:0' }],
      failed: [],
    });
    await publishAt(`/studio/${PACKAGE_ID}/automations`, 1);
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(vi.mocked(toast.success).mock.calls[0]).toEqual([tFormat('engine.studio.publishedAllCountOne', 'en', { count: 1 })]);
  });
});
