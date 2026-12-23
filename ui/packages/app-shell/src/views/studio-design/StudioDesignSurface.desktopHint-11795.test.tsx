// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#11795 — Studio stays a desktop tool, and on a phone it says so: one
 * line under the strip that opens the menu (`engine.studio.desktopHint`;
 * objectstack#37456 — Studio has no top bar), shown below `md` (the
 * width `useIsMobile` answers for), and nowhere wider.
 *
 * The REAL surface on its Data tab; the chat dock and the panels it does not
 * need are stubbed as in the sibling surface pins.
 */

import '@testing-library/jest-dom/vitest';
// The surface's reach loads `@objectstack/lint` lazily; pay that load during
// collection, not inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';
import '@object-ui/plugin-detail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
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
import { t } from '../metadata-admin/i18n';

const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

const realInnerWidth = window.innerWidth;
function setViewportWidth(px: number) {
  Object.defineProperty(window, 'innerWidth', { value: px, configurable: true, writable: true });
}

beforeEach(() => {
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
            data: { packages: [{ manifest: { id: PACKAGE_ID, name: 'Field Ops' }, writable: true }] },
          })
        : answer([]),
    ),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setViewportWidth(realInnerWidth);
});

function renderSurfaceAt(width: number) {
  setViewportWidth(width);
  return render(
    <MemoryRouter initialEntries={[`/studio/${PACKAGE_ID}/data`]}>
      <Routes>
        <Route path="/studio/:packageId/metadata/*" element={<StudioDesignSurface area="metadata" />} />
        <Route path="/studio/:packageId/:tab" element={<StudioPillarRedirect><StudioDesignSurface /></StudioPillarRedirect>} />
      </Routes>
    </MemoryRouter>,
  );
}

const HINT = t('engine.studio.desktopHint', 'en');

describe('StudioDesignSurface — the one-line desktop hint on a phone (objectui#11795)', () => {
  it('a phone-width window shows the hint once, under the strip that opens the menu', async () => {
    renderSurfaceAt(390);

    const hint = await screen.findByText(HINT);
    expect(hint).toHaveAttribute('role', 'note');
    expect(screen.getAllByText(HINT)).toHaveLength(1);
    // Directly below the phone's strip (the menu's drawer control), above the pillar.
    expect(hint.previousElementSibling).toHaveAttribute('data-testid', 'studio-mobile-strip');
  });

  it('the control: from `md` up, no hint', async () => {
    renderSurfaceAt(768);

    // The left column is up (its way back drawn), and the phone's line is not.
    await screen.findByTestId('studio-package-back');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.queryByText(HINT)).toBeNull();
  });
});
