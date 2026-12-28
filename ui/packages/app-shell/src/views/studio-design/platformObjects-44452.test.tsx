// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44452 — the organization customization package's object list is
 * the platform's objects an administrator adds fields to: Users and
 * Organizations. One rule (`platformObjects.ts`), read by the list page, ‹ ›,
 * the palette, the menu count and the object extension list's link:
 *
 *  1. it holds those two objects in that package and nothing else anywhere;
 *  2. a row lists there although another package owns it, and opens there;
 *  3. the menu counts the two, not the ones the package already extends on top;
 *  4. CONTROL: another package lists, opens and counts only its own.
 */

import '@testing-library/jest-dom/vitest';
// Reached on demand by the source under test; the first load is paid here (`pnpm check:test-source-alias`).
import '@objectstack/spec/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

const ORG = 'com.objectstack.organization-customization';
const AUTH = 'com.objectstack.plugin-auth';
const CRM = 'com.acme.crm';

const doubles = vi.hoisted(() => {
  /** The served object count: the sweep counts an object the package extends. */
  const server = { extended: 0 };
  const client = {
    diagnostics: async ({ packageId }: { packageId: string }) => ({
      entries: [],
      total: 0,
      scannedTypes: 1,
      scannedItems: 1,
      stats:
        packageId === 'com.objectstack.organization-customization'
          ? server.extended > 0
            ? { object: { count: server.extended, locked: 0, packages: ['com.objectstack.plugin-auth'] } }
            : {}
          : { object: { count: 3, locked: 0, packages: [packageId] } },
    }),
  };
  return { client, server };
});

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => doubles.client,
  useMetadataTypes: () => ({ loading: false, error: null, entries: [{ type: 'object', domain: 'data' }] }),
}));

import { scopeListRows } from '../metadata-admin/metadataListState';
import { extensionTargetListPath } from '../metadata-admin/extensionDoor';
import { isPlatformObjectOfPackage, platformObjectCountOf } from './platformObjects';
import { studioPaletteItemsOf } from './studioPaletteModel';
import { useStudioMenuTypes } from './studioMenuData';

const ROWS = [
  { name: 'sys_user', label: 'User', _packageId: AUTH },
  { name: 'sys_organization', label: 'Organization', _packageId: AUTH },
  { name: 'sys_session', label: 'Session', _packageId: AUTH },
  { name: 'crm_account', label: 'Account', _packageId: CRM },
];

const listed = (activePackage: string | null, type = 'object') =>
  scopeListRows(
    ROWS.map((item) => ({ item })),
    { type, unscoped: false, activePackage, pairId: null },
  ).map((row) => row.item.name);

describe('the rule (objectstack#44452)', () => {
  it('holds Users and Organizations in the organization customization package, as objects only', () => {
    expect(isPlatformObjectOfPackage(ORG, 'object', 'sys_user')).toBe(true);
    expect(isPlatformObjectOfPackage(ORG, 'object', 'sys_organization')).toBe(true);
    expect(isPlatformObjectOfPackage(ORG, 'object', 'sys_session')).toBe(false);
    expect(isPlatformObjectOfPackage(ORG, 'object', undefined)).toBe(false);
    expect(isPlatformObjectOfPackage(ORG, 'view', 'sys_user')).toBe(false);
    expect(isPlatformObjectOfPackage(AUTH, 'object', 'sys_user')).toBe(false);
    expect(isPlatformObjectOfPackage(null, 'object', 'sys_user')).toBe(false);
    expect(platformObjectCountOf(ORG, 'object')).toBe(2);
    expect(platformObjectCountOf(ORG, 'view')).toBe(0);
    expect(platformObjectCountOf(CRM, 'object')).toBe(0);
  });
});

describe('the list and the palette (objectstack#44452)', () => {
  it('list the two objects in the organization customization package, and no other object', () => {
    expect(listed(ORG)).toEqual(['sys_user', 'sys_organization']);
    expect(listed(ORG, 'flow')).toEqual([]);
  });

  it('CONTROL: another package, and none, list what they did', () => {
    expect(listed(CRM)).toEqual(['crm_account']);
    expect(listed(AUTH)).toEqual(['sys_user', 'sys_organization', 'sys_session']);
    expect(listed(null)).toEqual([]);
  });

  it('the palette opens each in the package that lists it, and an installed object in its own', () => {
    expect(studioPaletteItemsOf('object', ROWS, { packageId: ORG, pairId: null })).toEqual([
      { type: 'object', name: 'sys_user', label: 'User', packageId: ORG },
      { type: 'object', name: 'sys_organization', label: 'Organization', packageId: ORG },
    ]);
    expect(studioPaletteItemsOf('object', ROWS, { packageId: CRM, pairId: null })).toEqual([
      { type: 'object', name: 'crm_account', label: 'Account', packageId: CRM },
    ]);
  });

  it('the package\'s object extension list sends to its own object list', () => {
    expect(extensionTargetListPath('object_extension', { packageId: ORG, readOnly: false })).toBe(`/studio/${ORG}/metadata/object`);
    // It takes no picklist extension, so a picklist is still found across every package.
    expect(extensionTargetListPath('picklist_extension', { packageId: ORG, readOnly: false })).toBe('/studio/~all/metadata/picklist');
  });
});

describe('the menu count (objectstack#44452)', () => {
  beforeEach(() => {
    doubles.server.extended = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })),
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function Probe({ packageId }: { packageId: string }) {
    const { counts, settled } = useStudioMenuTypes(packageId);
    return <output data-testid="menu">{`${settled ? 'settled' : 'reading'}:${counts.object ?? '-'}`}</output>;
  }

  it.each([0, 1, 2])('is two while the package extends %i of them', async (extended) => {
    doubles.server.extended = extended;
    render(<Probe packageId={ORG} />);
    await waitFor(() => expect(screen.getByTestId('menu')).toHaveTextContent('settled:2'));
  });

  it('CONTROL: another package counts what the server counted', async () => {
    render(<Probe packageId={CRM} />);
    await waitFor(() => expect(screen.getByTestId('menu')).toHaveTextContent('settled:3'));
  });
});
