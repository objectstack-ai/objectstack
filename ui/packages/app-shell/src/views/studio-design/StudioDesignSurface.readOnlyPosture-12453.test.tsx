// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#12453 — a read-only package says so, the same in every pillar: one
 * read-only mark at the right of the item header. (The app chip's lock and
 * "Read-only" left the top bar with the chip, objectstack#36501: the bar's left
 * end is 「‹ Back to app」 now, and the item header's mark is the posture.) With no item open (these pillars list nothing here) the mark
 * reads "Read-only" and links nowhere: it offers an overlay only for an open
 * item whose type accepts one (#27356 row 13, `StudioReadOnlyLink.overlay-27356`).
 *
 * The count reads the text a sighted author sees: text inside an `sr-only`
 * element is left out, because those are the disabled controls' reasons,
 * which objectui#12303 puts in a visually hidden copy beside the tooltip.
 * A writable package is the control: no lock, no link.
 */

import '@testing-library/jest-dom/vitest';
// The surface's reach loads `@objectstack/lint` lazily; pay that load during
// collection, not inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';
// objectstack#36900 — the surface mounts the command palette, which reaches the
// record preview's `lazy()` detail entry: its first load is paid at collection too.
import '@object-ui/plugin-detail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';

const PACKAGE_ID = 'app.r34d';

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), dismiss: vi.fn() },
  Toaster: () => null,
}));

const mockClient = {
  list: vi.fn(async () => []),
  listDrafts: vi.fn(async () => []),
  layered: vi.fn(async (_t: string, name: string) => ({ effective: { name } })),
  getDraft: vi.fn(async () => null),
  get: vi.fn(async () => undefined),
  save: vi.fn(async () => ({})),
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
  return { ...actual, useAdapter: () => ({}) };
});

vi.mock('../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
vi.mock('../metadata-admin/AccessExplainPanel', () => ({ AccessExplainPanel: () => null }));
vi.mock('../../preview/DraftChangesPanel', () => ({ DraftChangesPanel: () => null }));

import { StudioDesignSurface } from './StudioDesignSurface';
import { StudioPillarRedirect } from './StudioPillarRedirect';
import { t } from '../metadata-admin/i18n';
// The source under test reaches these dynamic imports (the command palette's
// record preview, the drafts panel's lint, the code editor): their first load
// is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@object-ui/plugin-detail';

const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
// objectstack#36904, objectstack#36903 — an object and a flow open their
// designer on their own address; the old Data and Interfaces addresses land on
// the object list, which is no item. objectstack#36905 — the sharing
// overview's own page took the Access pillar's place here.
const PILLARS = ['metadata/object/fo_job', 'metadata/flow/notify_owner', 'owd'] as const;
const READ_ONLY = t('engine.studio.pkg.readonly', 'en');

function servePackage(writable: boolean) {
  vi.stubGlobal(
    'fetch',
    // The headers a real Response carries: the package list reads them through the authenticated fetch.
    vi.fn(async (input: unknown) => ({
      headers: new Headers(),
      ...(String(input) === '/api/v1/packages/summary'
        ? answer({ success: true, data: { packages: [{ manifest: { id: PACKAGE_ID, name: 'Field Ops' }, writable }] } })
        : answer([])),
    })),
  );
}

function renderPillar(pillar: (typeof PILLARS)[number]) {
  render(
    <MemoryRouter initialEntries={[`/studio/${PACKAGE_ID}/${pillar}`]}>
      <Routes>
        <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
        <Route path="/studio/:packageId/:tab" element={<StudioPillarRedirect><StudioDesignSurface /></StudioPillarRedirect>} />
      </Routes>
    </MemoryRouter>,
  );
}

/** How often `Read-only` appears in the text a sighted author sees. */
function visibleReadOnlyCount(): number {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let text = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement?.closest('.sr-only')) text += node.textContent ?? '';
  }
  return (text.match(/Read-only/g) ?? []).length;
}

beforeEach(() => {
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
});

describe('Studio read-only posture: the item header link (objectui#12453)', () => {
  it.each(PILLARS)('%s: the item header carries one read-only mark that links nowhere', async (pillar) => {
    servePackage(false);
    renderPillar(pillar);

    const links = await screen.findAllByTestId('studio-readonly-link');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent(READ_ONLY);
    expect(links[0].tagName).toBe('SPAN');
    expect(links[0]).not.toHaveAttribute('href');
    expect(links[0]).toHaveAttribute('title');

    expect(visibleReadOnlyCount()).toBe(1);
  });

  it.each(PILLARS)('CONTROL — %s on a writable package: no lock, no link', async (pillar) => {
    servePackage(true);
    renderPillar(pillar);

    // Settled: the package list has answered, and the surface has read it.
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('/api/v1/packages/summary', expect.anything()));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.queryByTestId('studio-readonly-link')).toBeNull();
    expect(visibleReadOnlyCount()).toBe(0);
  });
});
