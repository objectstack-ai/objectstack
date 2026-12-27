// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42387 — Studio's lists of a shared picklist's added options, a
 * position's adjustments and a permission set's adjustments name each row by
 * the item it extends.
 *
 * Measured on the card (fresh showcase, PR #42383's head): each of these types
 * is stored under the extended item's name, and the list read serves the body
 * as stored, `{ extend, …, _packageId }`, with no `name` and no `label`
 * (`PicklistExtensionSchema`, `PositionExtensionSchema`,
 * `PermissionExtensionSchema`). The list read `name`, so every row was named
 * "—" and linked to `…/(unnamed-N)`. Each type now declares `extend` as its
 * identity key (`default-schemas.ts`, as #29569 did for `object_extension`),
 * and the column is headed by the extended item's type.
 *
 * Pinned, for each of the three types, on the app's writable pair:
 *  - the row's first cell names the extended item, never "—", and no row is
 *    `(unnamed-N)`;
 *  - its link opens that item in the pair;
 *  - the column is headed by the extended type ("Picklist", "Position",
 *    "Permission Set"), never object_extension's "Object";
 *  - the search box matches `extend`.
 * CONTROL: `object_extension` keeps its "Object" header.
 */

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, within, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
// The switch column waits on `audienceAnchorsOf`'s dynamic import of this exact
// specifier (see `ResourceListPage.environmentScope-7611.test.tsx`).
import '@objectstack/spec/identity';
import { MetadataAreaHostContext, type MetadataAreaHost } from './metadataAreaHost';

const BASE = 'com.example.showcase';
const PAIR = 'com.example.showcase.custom';

/** What the list read serves: each body as stored, no `name`, no `label`. */
const LISTS: Record<string, Record<string, unknown>[]> = {
  picklist_extension: [
    { extend: 'industry', options: [{ label: 'Robotics', value: 'robotics' }], _packageId: PAIR },
    { extend: 'region', options: [{ label: 'Antarctica', value: 'aq' }], _packageId: PAIR },
  ],
  position_extension: [
    { extend: 'sales_rep', addSets: [{ name: 'showcase_reader', package: PAIR }], _packageId: PAIR },
    { extend: 'support_agent', removeSets: ['showcase_editor'], _packageId: PAIR },
  ],
  permission_extension: [
    { extend: 'showcase_reader', package: BASE, objects: { showcase_task: { allowEdit: true } }, _packageId: PAIR },
    { extend: 'showcase_editor', package: BASE, systemPermissions: { add: ['export_data'] }, _packageId: PAIR },
  ],
  object_extension: [{ extend: 'showcase_task', fields: { note__c: { type: 'text' } }, _packageId: PAIR }],
};

const PACKAGES = [
  { manifest: { id: BASE, name: 'Showcase', scope: 'installed' } },
  { manifest: { id: PAIR, name: 'Showcase (custom)' } },
];

/** Stable singleton — the page's load effect keys on the client identity. */
const CLIENT = {
  list: async (type: string) => (type === 'package' ? PACKAGES : (LISTS[type] ?? [])),
};

const entry = (type: string, label: string, domain: string) => ({
  type,
  label,
  domain,
  allowEnvironmentOverlay: false,
  allowRuntimeCreate: true,
});
const ENTRIES = [
  entry('picklist_extension', 'Picklist Extension', 'data'),
  entry('position_extension', 'Position Extension', 'security'),
  entry('permission_extension', 'Permission Extension', 'security'),
  entry('object_extension', 'Object Extension', 'data'),
];

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({ loading: false, error: null, entries: ENTRIES }),
}));
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));
vi.mock('../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => true,
}));

import { MetadataResourceListPage } from './ResourceListPage';
import { registerDefaultMetadataSchemas } from './default-schemas';
import { t, translateMetadataType } from './i18n';

registerDefaultMetadataSchemas();

const fetchMock = vi.fn(async (url: string) => {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const u = String(url);
  if (u === '/api/v1/packages/summary') {
    return json(200, { success: true, data: { packages: [{ manifest: { id: PAIR, name: 'Showcase (custom)' }, writable: true }] } });
  }
  if (u.startsWith('/api/v1/data/sys_metadata_activation')) {
    return json(200, { object: 'sys_metadata_activation', records: [], hasMore: false });
  }
  return json(404, { success: false });
});

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The pair as Studio's area hosts a Setup-written type there: read-only (objectstack#42003). */
const PAIR_AREA: MetadataAreaHost = { packageId: PAIR, readOnly: true, basePath: `/studio/${PAIR}/metadata` };

function mountList(type: string) {
  return render(
    <MetadataAreaHostContext.Provider value={PAIR_AREA}>
      <MemoryRouter initialEntries={[`${PAIR_AREA.basePath}/${type}?package=${PAIR}`]}>
        <Routes>
          <Route path={`${PAIR_AREA.basePath}/${type}`} element={<MetadataResourceListPage type={type} />} />
        </Routes>
      </MemoryRouter>
    </MetadataAreaHostContext.Provider>,
  );
}

const trOf = (el: HTMLElement) => el.closest('tr') as HTMLElement;
const linkOf = (row: HTMLElement) => within(row).getAllByRole('link')[0]!;
const firstHeader = () => screen.getAllByRole('columnheader')[0]!.textContent?.trim();

describe('an extension row is named by the item it extends (objectstack#42387)', () => {
  const cases = [
    ['picklist_extension', 'picklist', 'industry', 'region', 'Picklist'],
    ['position_extension', 'position', 'sales_rep', 'support_agent', 'Position'],
    ['permission_extension', 'permission', 'showcase_reader', 'showcase_editor', 'Permission Set'],
  ] as const;

  for (const [type, target, first, second, header] of cases) {
    it(`${type}: each row names and opens the ${target} it extends, under a "${header}" header`, async () => {
      mountList(type);
      const row = trOf(await screen.findByTestId(`metadata-row-${first}`));

      const cell = within(row).getAllByRole('cell')[0]!;
      expect(cell).toHaveTextContent(first);
      expect(cell).not.toHaveTextContent('—');
      expect(linkOf(row)).toHaveTextContent(new RegExp(`^${first}$`));
      expect(screen.getByTestId(`metadata-row-${second}`)).toBeInTheDocument();
      expect(screen.queryByTestId(/^metadata-row-\(unnamed-/)).toBeNull();
      expect(linkOf(row).getAttribute('href')).toBe(
        `/studio/${PAIR}/metadata/${type}/${first}?package=${encodeURIComponent(PAIR)}`,
      );

      expect(firstHeader()).toBe(translateMetadataType(target, 'en-US'));
      expect(translateMetadataType(target, 'en-US')).toBe(header);
      expect(firstHeader()).not.toBe(t('engine.list.col.extend', 'en-US'));
    });

    it(`${type}: the search box matches \`extend\``, async () => {
      mountList(type);
      await screen.findByTestId(`metadata-row-${first}`);

      fireEvent.change(screen.getByRole('textbox'), { target: { value: second } });
      expect(screen.getByTestId(`metadata-row-${second}`)).toBeInTheDocument();
      expect(screen.queryByTestId(`metadata-row-${first}`)).toBeNull();
    });
  }

  it('CONTROL: object_extension keeps its "Object" header', async () => {
    mountList('object_extension');
    await screen.findByTestId('metadata-row-showcase_task');
    expect(firstHeader()).toBe(t('engine.list.col.extend', 'en-US'));
    expect(t('engine.list.col.extend', 'en-US')).toBe('Object');
  });
});
