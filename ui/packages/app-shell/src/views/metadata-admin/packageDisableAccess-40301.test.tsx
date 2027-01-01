// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40301 — the Disable confirmation states the access a package
 * takes with it: the positions and permission sets it holds (read from the
 * export door) and how many people hold them (read from the assignment and
 * grant lists), before the owner confirms.
 *
 * Pinned through the real `PackageDetailSheet`, plus the readers of
 * `packageDisableAccess.ts` on their own:
 *   (1) a package holding access metadata lists each position and permission
 *       set and the number of people, each person once;
 *   (2) a person who holds a set of the package through a position of ANOTHER
 *       package is counted; a grant the resolver reads as another package's
 *       set (bound to it, or unbound on a name two packages hold) is not, nor
 *       is an expired assignment;
 *   (3) a count that cannot be read says so, never `0`; a set the `everyone`
 *       anchor lists says every member; a truncated read is a lower bound;
 *   (4) a package holding no access metadata draws no access block;
 *   (5) an export that cannot be read says so, rather than nothing;
 *   (6) reading writes nothing, and Confirm still sends the one disable;
 *   (7) objectstack#44017 — a person who holds a set of the package through a
 *       position the organization ADJUSTED to add it (the served
 *       `_adjustment.addedSets`) is counted; an added entry naming another
 *       package is not.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// The sheet reaches both through a dynamic `import()`; loaded here so the first
// load is paid at collection, never inside a clocked case.
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

let adapter: { find: ReturnType<typeof vi.fn> } | null = null;
let registry: Record<string, unknown[]>;
const metadataStore = { ensureType: async (type: string) => registry[type] ?? [] };
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/react')>()),
  useAdapter: () => adapter,
  useMetadata: () => metadataStore,
}));

import { PackageDetailSheet, type InstalledPackageRow } from './PackagesPage';
import { readPackageAccessContents, readPackageAccessHolderCount } from './packageDisableAccess';

const PKG_ID = 'company_access';
const PKG: InstalledPackageRow = {
  manifest: { id: PKG_ID, name: 'Company access', version: '1.0.0', type: 'app' },
  enabled: true,
  status: 'installed',
  source: 'authored',
  writable: true,
  disableable: true,
};

const ACCESS_EXPORT = {
  id: PKG_ID,
  name: PKG_ID,
  version: '1.0.0',
  positions: [{ name: 'sales_rep', label: 'Sales rep' }],
  permissions: [{ name: 'xiaoshou_quanxian', label: 'Sales access' }, { name: 'sales_reports' }],
  objects: [{ name: 'smoke_app_company', label: 'Company', fields: {} }],
};

/** The served registries: a second package holds `sales_reports` too, and a third distributes it. */
const REGISTRY: Record<string, unknown[]> = {
  permission: [
    { name: 'xiaoshou_quanxian', _packageId: PKG_ID },
    { name: 'sales_reports', _packageId: PKG_ID },
    { name: 'sales_reports', _packageId: 'other_app' },
  ],
  position: [
    { name: 'sales_rep', _packageId: PKG_ID, permissionSets: ['xiaoshou_quanxian'] },
    // Another package's position listing this package's set.
    { name: 'manager', _packageId: 'hr_app', permissionSets: ['xiaoshou_quanxian'] },
    { name: 'clerk', _packageId: 'hr_app', permissionSets: ['unrelated_set'] },
  ],
};

const ASSIGNMENTS = [
  { id: 'a1', user_id: 'u1', position: 'sales_rep' },
  { id: 'a2', user_id: 'u2', position: 'sales_rep' },
  { id: 'a3', user_id: 'u9', position: 'sales_rep', valid_until: '2000-01-01T00:00:00Z' },
  { id: 'a4', user_id: 'u5', position: 'manager' },
  { id: 'a5', user_id: 'u7', position: 'clerk' },
];
const GRANTS = [
  // u1 also holds a set directly: still one person.
  { id: 'g1', user_id: 'u1', permission_set: 'xiaoshou_quanxian', permission_set_package: PKG_ID },
  // Unbound, on a name only this package holds: this package's set.
  { id: 'g2', user_id: 'u3', permission_set: 'xiaoshou_quanxian', permission_set_package: '' },
  // Bound to the other holder: that package's access, not this one's.
  { id: 'g3', user_id: 'u4', permission_set: 'sales_reports', permission_set_package: 'other_app' },
  // Unbound on a name two packages hold: the resolver reads it as granting nothing.
  { id: 'g4', user_id: 'u6', permission_set: 'sales_reports', permission_set_package: null },
];

type Call = { url: string; method: string };
let calls: Call[];
let exportAnswer: { status: number; body: unknown };

function respond(body: unknown, status = 200) {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    text: async () => text,
    json: async () => JSON.parse(text),
  } as unknown as Response;
}

/** A data source that answers each list filtered by its one `$in` filter, as the server would. */
function adapterOver(rows: Record<string, unknown[]>) {
  return {
    find: vi.fn(async (name: string, params?: { $filter?: Record<string, { $in?: unknown[] }> }) => {
      const [[field, cond]] = Object.entries(params?.$filter ?? { _: {} });
      const data = (rows[name] ?? []).filter(
        (r) => !cond?.$in || cond.$in.includes((r as Record<string, unknown>)[field]),
      );
      return { data, total: data.length };
    }),
  };
}

beforeEach(() => {
  calls = [];
  registry = REGISTRY;
  adapter = adapterOver({ sys_user_position: ASSIGNMENTS, sys_user_permission_set: GRANTS });
  exportAnswer = { status: 200, body: { success: true, data: ACCESS_EXPORT } };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const method = (init.method ?? 'GET').toUpperCase();
      calls.push({ url: input, method });
      if (input.startsWith('/api/v1/meta/_drafts')) return respond({ success: true, data: { drafts: [] } });
      if (input === `/api/v1/packages/${PKG_ID}/export` && method === 'GET') {
        return respond(exportAnswer.body, exportAnswer.status);
      }
      return respond({ success: true, data: {} });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openDisableDialog() {
  render(
    <MemoryRouter>
      <PackageDetailSheet pkg={PKG} open onOpenChange={() => {}} onChanged={() => {}} />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Disable' }));
  return screen.findByTestId('pkg-detail-disable-dialog');
}

const writes = () => calls.filter((c) => c.method !== 'GET');

describe('Disable confirmation — the access it takes (objectstack#40301)', () => {
  it('(1) lists the positions and permission sets and counts each holder once', async () => {
    const dialog = await openDisableDialog();
    const block = await within(dialog).findByTestId('pkg-detail-disable-access');
    expect(within(block).getByTestId('pkg-detail-disable-position-sales_rep')).toHaveTextContent('Sales rep');
    expect(within(block).getByTestId('pkg-detail-disable-permission-xiaoshou_quanxian')).toHaveTextContent('Sales access');
    expect(within(block).getByTestId('pkg-detail-disable-permission-sales_reports')).toHaveTextContent('sales_reports');
    expect(within(block).getByTestId('pkg-detail-disable-access-headline')).toHaveTextContent('positions (1)');
    expect(within(block).getByTestId('pkg-detail-disable-access-headline')).toHaveTextContent('permission sets (2)');
    // u1 (position + direct grant), u2 (position), u3 (unbound grant of a
    // single-holder set), u5 (another package's position listing the set).
    await waitFor(() =>
      expect(within(block).getByTestId('pkg-detail-disable-access-holders')).toHaveTextContent(
        '4 people lose the access they grant.',
      ),
    );
    // An object of the package is not access metadata.
    expect(within(block).queryByTestId('pkg-detail-disable-position-smoke_app_company')).toBeNull();
    expect(adapter!.find.mock.calls.map((c) => c.slice(0, 2))).toEqual([
      [
        'sys_user_permission_set',
        { $filter: { permission_set: { $in: ['xiaoshou_quanxian', 'sales_reports'] } }, $top: 1000 },
      ],
      ['sys_user_position', { $filter: { position: { $in: ['sales_rep', 'manager'] } }, $top: 1000 }],
    ]);
    expect(writes()).toEqual([]);
  });

  it('[objectstack#47393] draws a stored name only beside a label two items of one kind share', async () => {
    exportAnswer.body = {
      success: true,
      data: {
        ...ACCESS_EXPORT,
        positions: [{ name: 'front_desk', label: 'Front desk' }],
        permissions: [
          // A set labelled as the position is told apart by its kind, not its name.
          { name: 'front_desk_ax4', label: 'Front desk' },
          { name: 'sales_read', label: 'Sales access' },
          { name: 'sales_write', label: 'Sales access' },
        ],
      },
    };
    const block = await within(await openDisableDialog()).findByTestId('pkg-detail-disable-access');
    const label = (testId: string) => within(block).getByTestId(testId).firstElementChild?.textContent;
    expect(label('pkg-detail-disable-position-front_desk')).toBe('Front desk');
    expect(label('pkg-detail-disable-permission-front_desk_ax4')).toBe('Front desk');
    expect(label('pkg-detail-disable-permission-sales_read')).toBe('Sales accesssales_read');
    expect(label('pkg-detail-disable-permission-sales_write')).toBe('Sales accesssales_write');
  });

  it('(3) a refused holder read says the count could not be read, never 0', async () => {
    adapter = { find: vi.fn(async () => Promise.reject(new Error('PERMISSION_DENIED'))) };
    const dialog = await openDisableDialog();
    const holders = await within(dialog).findByTestId('pkg-detail-disable-access-holders');
    await waitFor(() => expect(holders).toHaveTextContent('Could not count the people who hold them'));
  });

  it('(3) a set the everyone anchor lists says every signed-in member loses it', async () => {
    registry = {
      ...REGISTRY,
      position: [...REGISTRY.position!, { name: 'everyone', permissionSets: ['xiaoshou_quanxian'] }],
    };
    const dialog = await openDisableDialog();
    const holders = await within(dialog).findByTestId('pkg-detail-disable-access-holders');
    await waitFor(() => expect(holders).toHaveTextContent('every signed-in member loses that access'));
    expect(holders).not.toHaveTextContent(/\b0 people/);
  });

  it('(4) a package holding no access metadata draws no access block', async () => {
    exportAnswer = { status: 200, body: { success: true, data: { id: PKG_ID, name: PKG_ID, version: '1.0.0', objects: [] } } };
    const dialog = await openDisableDialog();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    await waitFor(() => expect(within(dialog).queryByTestId('pkg-detail-disable-access-loading')).toBeNull());
    expect(within(dialog).queryByTestId('pkg-detail-disable-access')).toBeNull();
    expect(adapter!.find).not.toHaveBeenCalled();
  });

  it('(5) an export that cannot be read says so', async () => {
    exportAnswer = { status: 500, body: { success: false, error: { message: 'boom' } } };
    const dialog = await openDisableDialog();
    expect(await within(dialog).findByTestId('pkg-detail-disable-access-failed')).toBeInTheDocument();
  });

  it('(6) Confirm still sends the one disable', async () => {
    const dialog = await openDisableDialog();
    await within(dialog).findByTestId('pkg-detail-disable-access');
    fireEvent.click(within(dialog).getByTestId('pkg-detail-disable-confirm'));
    await waitFor(() =>
      expect(writes()).toEqual([{ url: `/api/v1/packages/${PKG_ID}/disable`, method: 'PATCH' }]),
    );
  });
});

describe('the readers on their own (objectstack#40301)', () => {
  it('readPackageAccessContents reads only positions and permission sets', () => {
    expect(readPackageAccessContents(ACCESS_EXPORT)).toEqual({
      positions: [{ name: 'sales_rep', label: 'Sales rep' }],
      permissionSets: [
        { name: 'xiaoshou_quanxian', label: 'Sales access' },
        { name: 'sales_reports', label: 'sales_reports' },
      ],
    });
    expect(readPackageAccessContents(null)).toEqual({ positions: [], permissionSets: [] });
  });

  it('(2) counts another package\'s distributing position; skips another package\'s grant, an ambiguous grant and an expired assignment', async () => {
    const contents = readPackageAccessContents(ACCESS_EXPORT);
    const source = adapterOver({ sys_user_position: ASSIGNMENTS, sys_user_permission_set: GRANTS });
    expect(await readPackageAccessHolderCount(source, metadataStore, PKG_ID, contents)).toEqual({
      count: 4,
      truncated: false,
      everyone: false,
    });
  });

  it('(3) a set only the everyone anchor lists is said as every member, never 0 people', async () => {
    const contents = { positions: [], permissionSets: [{ name: 'xiaoshou_quanxian', label: 'Sales access' }] };
    const everyoneOnly = {
      ensureType: async (type: string) =>
        type === 'position'
          ? [{ name: 'everyone', permissionSets: ['xiaoshou_quanxian'] }]
          : [{ name: 'xiaoshou_quanxian', _packageId: PKG_ID }],
    };
    expect(await readPackageAccessHolderCount(adapterOver({}), everyoneOnly, PKG_ID, contents)).toEqual({
      count: 0,
      truncated: false,
      everyone: true,
    });
  });

  it('(3) a truncated answer is a lower bound; no data source or a refused read rejects', async () => {
    const contents = readPackageAccessContents(ACCESS_EXPORT);
    const truncated = {
      find: vi.fn(async (name: string) =>
        name === 'sys_user_position' ? { data: ASSIGNMENTS.slice(0, 2), total: 5000 } : { data: [], total: 0 },
      ),
    };
    expect(await readPackageAccessHolderCount(truncated, metadataStore, PKG_ID, contents)).toEqual({
      count: 2,
      truncated: true,
      everyone: false,
    });
    await expect(readPackageAccessHolderCount(null, metadataStore, PKG_ID, contents)).rejects.toThrow();
    const refused = { find: vi.fn(async () => Promise.reject(new Error('PERMISSION_DENIED'))) };
    await expect(readPackageAccessHolderCount(refused, metadataStore, PKG_ID, contents)).rejects.toThrow();
    // Nothing held: nobody to count, and nothing read.
    const untouched = adapterOver({});
    expect(
      await readPackageAccessHolderCount(untouched, metadataStore, PKG_ID, { positions: [], permissionSets: [] }),
    ).toEqual({ count: 0, truncated: false, everyone: false });
    expect(untouched.find).not.toHaveBeenCalled();
  });

  it('(7) [#44017] counts a position adjusted to add the set; skips one whose added entry names another package', async () => {
    const contents = { positions: [], permissionSets: [{ name: 'xiaoshou_quanxian', label: 'Sales access' }] };
    const adjusted = (addedSets: unknown[]) => ({ status: 'adjusted', adjusted: true, addedSets, removedSets: [], appPermissionSets: ['crm_user'] });
    const store = {
      ensureType: async (type: string) =>
        type === 'position'
          ? [
              // An app's position whose own list does not name the set: the organization added it.
              { name: 'sales_manager', _packageId: 'crm', permissionSets: ['crm_user'], _adjustment: adjusted([{ name: 'xiaoshou_quanxian', package: PKG_ID }]) },
              // Added unbound: the environment's reference, which only this package holds.
              { name: 'buyer', _packageId: 'crm', permissionSets: ['crm_user'], _adjustment: adjusted([{ name: 'xiaoshou_quanxian' }]) },
              // Added from another package that holds the same name: not this package's access.
              { name: 'auditor', _packageId: 'crm', permissionSets: ['crm_user'], _adjustment: adjusted([{ name: 'xiaoshou_quanxian', package: 'other_app' }]) },
              { name: 'clerk', _packageId: 'crm', permissionSets: ['crm_user'], _adjustment: adjusted([]) },
            ]
          : [{ name: 'xiaoshou_quanxian', _packageId: PKG_ID }],
    };
    const source = adapterOver({
      sys_user_position: [
        { id: 'p1', user_id: 'm1', position: 'sales_manager' },
        { id: 'p2', user_id: 'b1', position: 'buyer' },
        { id: 'p3', user_id: 'x1', position: 'auditor' },
        { id: 'p4', user_id: 'c1', position: 'clerk' },
      ],
      sys_user_permission_set: [],
    });
    expect(await readPackageAccessHolderCount(source, store, PKG_ID, contents)).toEqual({ count: 2, truncated: false, everyone: false });
    const positionsAsked = source.find.mock.calls.find(([name]) => name === 'sys_user_position')![1] as { $filter: { position: { $in: string[] } } };
    expect(positionsAsked.$filter.position.$in.sort()).toEqual(['buyer', 'sales_manager']);
  });
});
