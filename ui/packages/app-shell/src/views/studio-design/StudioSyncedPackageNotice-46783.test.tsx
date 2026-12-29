// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46783 (ADR-0171 D2) — in a syncable package, the pages of a type
 * `os pull` and `os push` do not carry say so, above the page: before an item
 * is created, and on one that is there. The types are the package row's own
 * `syncedTypes`; the row of any other package has none, and nothing is said.
 *
 * The REAL surface; the panels it does not need are stubbed as in the sibling
 * surface pins.
 */

import '@testing-library/jest-dom/vitest';
// The surface's reach loads `@objectstack/lint` lazily; pay that load during
// collection, not inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';
import '@object-ui/plugin-detail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';

const PACKAGE_ID = 'app.b2r4';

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
import { tFormat } from '../metadata-admin/i18n';

const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

let row: Record<string, unknown>;

beforeEach(() => {
  row = { manifest: { id: PACKAGE_ID, name: 'Field Ops' }, writable: true, syncedTypes: ['object', 'view', 'dataset'] };
  vi.stubGlobal(
    'matchMedia',
    (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) =>
      String(input) === '/api/v1/packages/summary'
        ? answer({
            success: true,
            data: { packages: [row] },
          })
        : answer([]),
    ),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderAt(page: string) {
  return render(
    <MemoryRouter initialEntries={[`/studio/${PACKAGE_ID}/${page}`]}>
      <Routes>
        <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
        <Route path="/studio/:packageId/:tab" element={<StudioPillarRedirect><StudioDesignSurface /></StudioPillarRedirect>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('a synced package says which types cannot be synced (objectstack#46783)', () => {
  it.each([
    ['metadata/flow', 'Flow'],
    ['metadata/page/new', 'Page'],
    ['metadata/form/contact_us', 'Form'],
    ['access-sets', 'Permission Set'],
    ['access-positions?position=clerk', 'Position'],
  ])('on /%s', async (page, type) => {
    renderAt(page);
    await waitFor(() =>
      expect(screen.getByTestId('studio-synced-package-notice')).toHaveTextContent(tFormat('engine.studio.synced.otherType', 'en', { type })),
    );
  });

  it.each(['metadata/object', 'metadata/dataset/new', 'metadata', 'metadata/_diagnostics', 'overview'])('and says nothing on /%s', async (page) => {
    renderAt(page);
    await screen.findByTestId('studio-package-back');
    await act(async () => {
      // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that no notice appears once the package row is in
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.queryByTestId('studio-synced-package-notice')).toBeNull();
  });

  it('nor in a package that is not synced', async () => {
    row = { manifest: { id: PACKAGE_ID, name: 'Field Ops' }, writable: true };
    renderAt('metadata/flow');
    await screen.findByTestId('studio-package-back');
    await act(async () => {
      // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that no notice appears once the package row is in
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.queryByTestId('studio-synced-package-notice')).toBeNull();
  });
});
