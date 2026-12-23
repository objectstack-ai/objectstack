// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42003 — Studio lists the Setup-written extension types
 * (`position_extension`, `permission_extension`) read-only, with a pointer to
 * Setup, and offers no create, edit or delete for them (rulings 7865852152 on
 * objectstack#42121 and 7867516071 on objectstack#41987). Through the area's
 * real routes and the real list page, on a WRITABLE package, where every other
 * type offers New.
 *
 * Pinned:
 *  - each Setup-written type's list shows its rows, offers no New, and carries
 *    the strip whose link opens Setup's page for the type;
 *  - its create address goes back to its list (no create in the pair either);
 *  - without Setup access the strip still says read-only, with no link;
 *  - CONTROL: the `object` list offers New and draws no strip; `object_extension`
 *    draws no strip (its New is objectstack#43585's).
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches a dynamic `@objectstack/lint` import; its first
// load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const PKG = 'com.example.showcase.custom';

const ROWS: Record<string, Array<Record<string, unknown>>> = {
  object: [{ name: 'note', label: 'Note', _packageId: PKG }],
  object_extension: [{ extend: 'account_ext', _packageId: PKG }],
  // Stored as served: under the adjusted item's name, `extend` and no `name` (objectstack#42387).
  position_extension: [{ extend: 'sales_rep_ext', _packageId: PKG }],
  permission_extension: [{ extend: 'sales_user_ext', package: 'com.example.showcase', _packageId: PKG }],
};

const CLIENT = {
  list: async (type: string) =>
    type === 'package' ? [{ manifest: { id: PKG, scope: 'project', name: 'Showcase customizations' } }] : (ROWS[type] ?? []),
};

const entry = (type: string, domain: string) => ({
  type,
  label: type,
  domain,
  allowEnvironmentOverlay: false,
  allowRuntimeCreate: true,
});

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: [
      entry('object', 'data'),
      entry('object_extension', 'data'),
      entry('position_extension', 'security'),
      entry('permission_extension', 'security'),
    ],
  }),
}));
vi.mock('../metadata-admin/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));
vi.mock('../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => true,
}));
vi.mock('./packageSummaryRead.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchListedPackageSummaries: vi.fn(
    async () => new Map([[PKG, { id: PKG, name: 'Showcase customizations', writable: true, manifest: {} }]]),
  ),
  fetchPackageSummaries: async () => [{ id: PKG, name: 'Showcase customizations', writable: true, namespace: 'showcase' }],
}));

import { StudioMetadataArea, areaRouteType } from './StudioMetadataArea';
import { StudioEntryPermissionsProvider } from './studioEntryPermissions';
import { accessDirectoryPath } from '../setup/accessDirectory';
import { t } from '../metadata-admin/i18n';
import { registerDefaultMetadataSchemas } from '../metadata-admin/default-schemas';

// The app registers these at boot: an extension's identity key is `extend` (objectstack#42387).
registerDefaultMetadataSchemas();

afterEach(cleanup);

vi.stubGlobal(
  'fetch',
  vi.fn(async () => new Response(JSON.stringify({ success: false }), { status: 404, headers: { 'Content-Type': 'application/json' } })),
);

function Where() {
  const { pathname, search } = useLocation();
  return <div data-testid="where">{`${pathname}${search}`}</div>;
}

function mount(url: string, permissions: readonly string[] | undefined = ['setup.access']) {
  return render(
    <StudioEntryPermissionsProvider value={permissions}>
      <MemoryRouter initialEntries={[url]}>
        <Where />
        <Routes>
          <Route path="/studio/:packageId/metadata/*" element={<StudioMetadataArea packageId={PKG} />} />
        </Routes>
      </MemoryRouter>
    </StudioEntryPermissionsProvider>,
  );
}

const where = () => screen.getByTestId('where').textContent ?? '';
const row = (name: string) => screen.queryByTestId(`metadata-row-${name}`);
const createButton = () => screen.queryByRole('button', { name: new RegExp(t('engine.list.create', 'en-US')) });
const WAIT = { timeout: 10_000 };
const base = `/studio/${PKG}/metadata`;

describe('Setup-written extension types are read-only in Studio (objectstack#42003)', () => {
  const cases = [
    ['position_extension', 'sales_rep_ext', 'position'],
    ['permission_extension', 'sales_user_ext', 'permission'],
  ] as const;

  for (const [type, name, setupType] of cases) {
    it(`${type}: the list shows its rows, offers no New, and points to Setup`, async () => {
      mount(`${base}/${type}?package=${PKG}`);
      await waitFor(() => expect(row(name)).not.toBeNull(), WAIT);
      expect(createButton()).toBeNull();
      expect(screen.getByTestId('studio-area-setup-written')).toBeInTheDocument();
      expect(screen.getByTestId('studio-area-setup-written-link')).toHaveAttribute('href', accessDirectoryPath(setupType));
    });

    it(`${type}: its create address goes back to its list`, async () => {
      mount(`${base}/${type}/new?package=${PKG}`);
      await waitFor(() => expect(where()).toBe(`${base}/${type}?package=${PKG}`), WAIT);
    });
  }

  it('without Setup access the strip says read-only, with no link', async () => {
    mount(`${base}/position_extension?package=${PKG}`, []);
    await waitFor(() => expect(row('sales_rep_ext')).not.toBeNull(), WAIT);
    expect(screen.getByTestId('studio-area-setup-written')).toHaveTextContent(t('engine.studio.pkg.readonly', 'en-US'));
    expect(screen.queryByTestId('studio-area-setup-written-link')).toBeNull();
    expect(createButton()).toBeNull();
  });

  it('CONTROL: object on the same writable package offers New and draws no strip', async () => {
    mount(`${base}/object?package=${PKG}`);
    await waitFor(() => expect(row('note')).not.toBeNull(), WAIT);
    await waitFor(() => expect(createButton()).not.toBeNull(), WAIT);
    expect(screen.queryByTestId('studio-area-setup-written')).toBeNull();
  });

  it('CONTROL: object_extension, which Studio writes, draws no strip', async () => {
    mount(`${base}/object_extension?package=${PKG}`);
    await waitFor(() => expect(row('account_ext')).not.toBeNull(), WAIT);
    expect(screen.queryByTestId('studio-area-setup-written')).toBeNull();
  });
});

describe('areaRouteType', () => {
  it('reads the decoded type segment, or null at the root', () => {
    expect(areaRouteType(`${base}/position_extension/x`, base)).toBe('position_extension');
    expect(areaRouteType(`${base}/a%20b`, base)).toBe('a b');
    expect(areaRouteType(base, base)).toBeNull();
    expect(areaRouteType(`${base}/`, base)).toBeNull();
    expect(areaRouteType('/elsewhere/x', base)).toBeNull();
  });
});
