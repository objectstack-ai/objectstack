// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37401 — Studio's package publish announces itself on the
 * metadata-refresh pulse (`emitMetadataRefresh`, objectui#5801), so the chat
 * bar, home banner and draft cards converge without polling of their own.
 *
 * The Packages page's development face pinned this for its own Publish
 * (`PackagesPage.publishPulse-13057`, retired with the face). Studio's publish
 * (`studioSurfacePublish.ts`) is now the only package publish a person can
 * reach, so the pulse is pinned here, on both of its doors (the top bar and
 * 概览's Pending tab, objectstack#37454): once for a batch that published, and
 * once for a batch answered with `failed[]` (the `refused` outcome), whose
 * listeners re-read the pending drafts either way.
 *
 * Harness: the one `StudioDesignSurface.publishCount-11807` uses (real surface
 * and client; `sonner`, `fetch`, the package list and the review sheet stubbed).
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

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

vi.mock('./packages-io', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    fetchPackages: vi.fn(async () => [
      { id: PACKAGE_ID, name: PACKAGE_ID, writable: true, namespace: 'b2r4' },
    ]),
  };
});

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
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@object-ui/plugin-detail';
import { StudioDesignSurface } from './StudioDesignSurface';
import { StudioPillarRedirect } from './StudioPillarRedirect';
import { subscribeMetadataRefresh } from '../../assistant/assistantBus.js';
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
/** The batch door's HTTP status: a host's plan refusal answers 403 (objectstack#42136). */
let batchStatus = 200;
let orgDrafts: Array<{ type: string; name: string; packageId: null; label?: string }> = [];
/** Every publish request the surface sent: the batch door and the by-reference one. */
const posts: string[] = [];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  posts.length = 0;
  orgDrafts = [];
  batchStatus = 200;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (/\/publish(-drafts)?$/.test(url)) posts.push(url);
      if (url.includes('/publish-drafts')) return json(batchBody, batchStatus);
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


let pulses = 0;
let unsubscribe: (() => void) | undefined;
beforeEach(() => {
  pulses = 0;
  unsubscribe = subscribeMetadataRefresh(() => {
    pulses += 1;
  });
});
afterEach(() => {
  unsubscribe?.();
});

describe.each(PACKAGE_DOORS)('Studio\'s package publish sends the metadata-refresh pulse once (objectstack#37401) — from $door', ({ path, button }) => {
  it('a published batch sends it once', async () => {
    batchBody = batch({
      outcome: 'published',
      publishedCount: 2,
      failedCount: 0,
      published: published('repairs_repair_ticket', 'visit'),
      failed: [],
    });
    await publishAt(path, 1, button);
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await waitFor(() => expect(pulses).toBe(1));
  });

  it('a batch answered with failed[] (a refusal) still sends it once', async () => {
    batchBody = batch({
      outcome: 'refused',
      publishedCount: 0,
      failedCount: 1,
      published: [],
      failed: [{ type: 'object', name: 'visit', error: 'sharingModel is not set', code: 'SECURITY_OWD_UNSET' }],
    });
    await publishAt(path, 1, button);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await waitFor(() => expect(pulses).toBe(1));
  });
});

/**
 * objectstack#42136 — a host that refuses the batch for its plan (an agent
 * among the drafts) answers 403 naming `details.reason`; Studio's publish
 * words that reason in the console's language instead of toasting the host's
 * English sentence. The control: a 403 naming no reason keeps the host's text.
 */
describe('Studio\'s package publish words a plan refusal (objectstack#42136)', () => {
  const HOST = 'Customer agents are not available on the Free plan.';
  const refused = (details?: Record<string, unknown>) => ({
    success: false,
    error: { code: 'PERMISSION_DENIED', httpStatus: 403, message: HOST, ...(details ? { details } : {}) },
  });

  it('a 403 naming free_plan toasts the localized sentence, not the host\'s', async () => {
    batchStatus = 403;
    batchBody = refused({ reason: 'free_plan' });
    await publishAt(PACKAGE_DOORS[0].path, 1, PACKAGE_DOORS[0].button);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    const said = String(vi.mocked(toast.error).mock.calls[0]?.[0]);
    expect(said).toContain('The Free plan does not include AI agents');
    expect(said).not.toContain(HOST);
  });

  it('CONTROL: a 403 naming no reason toasts the host\'s message', async () => {
    batchStatus = 403;
    batchBody = refused();
    await publishAt(PACKAGE_DOORS[0].path, 1, PACKAGE_DOORS[0].button);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(String(vi.mocked(toast.error).mock.calls[0]?.[0])).toContain(HOST);
  });
});
