// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42387 — on a Setup-written type (`isStudioSetupWrittenType`:
 * `position_extension`, `permission_extension`, objectstack#42003), Studio's
 * read-only reason names Setup, in the strip's own words ("Read-only · Open in
 * Setup"). Measured on the card: on the app's WRITABLE pair, where #42003
 * makes these types read-only, the header's state badge said "switch to or
 * create a writable package to edit", which no package can satisfy.
 *
 * Pinned:
 *  - the item page under Studio's area (the pair, read-only for the type): the
 *    header badge's tooltip and the read-only banner say Setup, never the
 *    switch-packages hint — for both Setup-written types;
 *  - the badge itself (`WritabilityBadge`, drawn by `PageShell` in the list and
 *    item headers and on the All metadata tiles) defaults to the Setup reason
 *    for these types, and an item's own reason still wins;
 *  - CONTROL: another type on the same read-only host keeps the
 *    switch-packages hint, on the badge and the banner.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches a dynamic import of this module: its first load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MetadataAreaHostContext, type MetadataAreaHost } from './metadataAreaHost';

const BASE = 'com.example.showcase';
const PAIR = 'com.example.showcase.custom';

/** The bodies as stored in the pair: under the adjusted item's name, `extend` and no `name`. */
const ITEMS: Record<string, Record<string, unknown>> = {
  position_extension: { extend: 'sales_rep', addSets: [{ name: 'showcase_reader', package: PAIR }] },
  permission_extension: { extend: 'showcase_reader', package: BASE, objects: { showcase_task: { allowEdit: true } } },
  picklist_extension: { extend: 'industry', options: [{ label: 'Robotics', value: 'robotics' }] },
};

const client = {
  list: vi.fn(async () => []),
  listDrafts: vi.fn(async () => []),
  get: vi.fn(async () => null),
  getDraft: vi.fn(async () => null),
  references: vi.fn(async () => []),
  history: vi.fn(async () => ({ events: [] })),
  layered: vi.fn(async (type: string) => {
    const item = ITEMS[type]!;
    return {
      code: { ...item, _packageId: PAIR, _provenance: 'package' },
      overlay: null,
      overlayScope: null,
      effective: item,
      provenance: 'package',
      packageId: PAIR,
      editable: true,
      deletable: true,
    };
  }),
  save: vi.fn(async () => ({})),
};

const entry = (type: string, label: string, domain: string) => ({
  type,
  label,
  domain,
  allowEnvironmentOverlay: false,
  allowRuntimeCreate: true,
});

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: [
      entry('position_extension', 'Position Extension', 'security'),
      entry('permission_extension', 'Permission Extension', 'security'),
      entry('picklist_extension', 'Picklist Extension', 'data'),
    ],
  }),
}));
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));
vi.mock('../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => true,
  useCanReadAuthoringTrail: () => true,
}));
vi.mock('../studio-design/CustomizationMark', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePackageCustomizations: () => ({ status: 'off' }),
}));

import { MetadataResourceEditPage } from './ResourceEditPage';
import { WritabilityBadge, setupWrittenReadOnlyHint } from './PageShell';
import { t } from './i18n';

/** The pair as Studio's area hosts a Setup-written type there: read-only (objectstack#42003). */
const HOST: MetadataAreaHost = { packageId: PAIR, readOnly: true, basePath: `/studio/${PAIR}/metadata` };

const SETUP_HINT = setupWrittenReadOnlyHint('en-US');
const SWITCH_HINT = t('engine.studio.pkg.readonlyHint', 'en-US');

function openItem(type: string, name: string) {
  render(
    <MetadataAreaHostContext.Provider value={HOST}>
      <MemoryRouter initialEntries={[`${HOST.basePath}/${type}/${name}?package=${PAIR}`]}>
        <Routes>
          <Route path="/studio/:pkg/metadata/:type/:name" element={<MetadataResourceEditPage type={type} name={name} />} />
        </Routes>
      </MemoryRouter>
    </MetadataAreaHostContext.Provider>,
  );
}

/** The header's state badge (`WritabilityBadge` carries its state word). */
const stateBadge = async () => (await screen.findAllByText(t('engine.studio.pkg.readonly', 'en-US'), { selector: '[data-state-word]' }))[0]!;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('a Setup-written type says it is changed in Setup (objectstack#42387)', () => {
  it('the hint is the strip\'s own words, never the switch-packages hint', () => {
    expect(SETUP_HINT).toBe('Read-only · Open in Setup');
    expect(SETUP_HINT).not.toBe(SWITCH_HINT);
  });

  for (const [type, name] of [['position_extension', 'sales_rep'], ['permission_extension', 'showcase_reader']] as const) {
    it(`${type}: the item header's badge and the read-only banner name Setup`, async () => {
      openItem(type, name);
      const badge = await stateBadge();
      expect(badge).toHaveAttribute('title', SETUP_HINT);
      const banner = await screen.findByTestId('package-readonly-banner');
      expect(banner).toHaveTextContent(SETUP_HINT);
      expect(banner).not.toHaveTextContent(SWITCH_HINT);
    });
  }

  it('CONTROL: another extension type on the same read-only host keeps the switch-packages hint', async () => {
    openItem('picklist_extension', 'industry');
    expect(await stateBadge()).toHaveAttribute('title', SWITCH_HINT);
    expect(await screen.findByTestId('package-readonly-banner')).toHaveTextContent(SWITCH_HINT);
  });

  it('the badge alone (list header, tiles) defaults to the Setup reason; an item\'s own reason still wins', () => {
    const badge = (type: string, readOnlyHint?: string) => {
      const { container, unmount } = render(
        <WritabilityBadge entry={entry(type, type, 'security') as never} readOnly locale="en-US" readOnlyHint={readOnlyHint} />,
      );
      const title = within(container).getByText(t('engine.studio.pkg.readonly', 'en-US')).getAttribute('title');
      unmount();
      return title;
    };
    expect(badge('position_extension')).toBe(SETUP_HINT);
    expect(badge('permission_extension')).toBe(SETUP_HINT);
    expect(badge('position_extension', 'An item reason')).toBe('An item reason');
    // CONTROL: any other read-only type keeps the package's reason.
    expect(badge('picklist_extension')).toBe(SWITCH_HINT);
  });
});
