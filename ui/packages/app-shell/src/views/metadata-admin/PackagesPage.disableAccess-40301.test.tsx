// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40301 — the Disable confirmation states the access a package
 * takes with it: the positions and permission sets it holds (read from the
 * export door) and how many people hold them (read from the assignment and
 * grant lists), before the owner confirms.
 *
 * Pinned through the real `PackageDetailSheet`, plus the two readers on
 * their own:
 *   (1) a package holding access metadata lists each position and permission
 *       set and the number of people, each person once;
 *   (2) a grant bound to another package's set of the same name is not
 *       counted, nor is an expired assignment;
 *   (3) a count that cannot be said reads as unknown, never as `0`;
 *   (4) a package holding no access metadata draws no access block;
 *   (5) an export that cannot be read says so, rather than nothing;
 *   (6) reading writes nothing, and Confirm still sends the one disable.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// The sheet reaches both through a dynamic `import()`; loaded here so the first
// load is paid at collection, never inside a clocked case.
import '@objectstack/formula';
import '@objectstack/lint';

let adapter: { find: ReturnType<typeof vi.fn> } | null = null;
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/react')>()),
  useAdapter: () => adapter,
}));

import {
  PackageDetailSheet,
  countPackageAccessHolders,
  readPackageAccessContents,
  type InstalledPackageRow,
} from './PackagesPage';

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

const ASSIGNMENTS = [
  { id: 'a1', user_id: 'u1', position: 'sales_rep' },
  { id: 'a2', user_id: 'u2', position: 'sales_rep' },
  { id: 'a3', user_id: 'u9', position: 'sales_rep', valid_until: '2000-01-01T00:00:00Z' },
];
const GRANTS = [
  // u1 also holds a set directly: still one person.
  { id: 'g1', user_id: 'u1', permission_set: 'xiaoshou_quanxian', permission_set_package: PKG_ID },
  { id: 'g2', user_id: 'u3', permission_set: 'sales_reports', permission_set_package: '' },
  // Another package's set of the same name: that package's access, not this one's.
  { id: 'g3', user_id: 'u4', permission_set: 'sales_reports', permission_set_package: 'other_app' },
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

function adapterOver(rows: Record<string, unknown[]>) {
  return { find: vi.fn(async (name: string) => ({ data: rows[name] ?? [], total: (rows[name] ?? []).length })) };
}

beforeEach(() => {
  calls = [];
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
    // u1 (position + direct grant), u2 (position), u3 (unbound grant).
    await waitFor(() =>
      expect(within(block).getByTestId('pkg-detail-disable-access-holders')).toHaveTextContent(
        '3 people lose the access they grant.',
      ),
    );
    // An object of the package is not access metadata.
    expect(within(block).queryByTestId('pkg-detail-disable-position-smoke_app_company')).toBeNull();
    expect(adapter!.find.mock.calls.map((c) => c.slice(0, 2))).toEqual([
      ['sys_user_position', { $filter: { position: { $in: ['sales_rep'] } }, $top: 1000 }],
      [
        'sys_user_permission_set',
        { $filter: { permission_set: { $in: ['xiaoshou_quanxian', 'sales_reports'] } }, $top: 1000 },
      ],
    ]);
    expect(writes()).toEqual([]);
  });

  it('(3) a refused holder read reads as unknown, never as 0', async () => {
    adapter = { find: vi.fn(async () => Promise.reject(new Error('PERMISSION_DENIED'))) };
    const dialog = await openDisableDialog();
    const holders = await within(dialog).findByTestId('pkg-detail-disable-access-holders');
    await waitFor(() => expect(holders).toHaveTextContent('Could not count the people who hold them'));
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

  it('(2) skips another package\'s grant and an expired assignment', async () => {
    const contents = readPackageAccessContents(ACCESS_EXPORT);
    const source = adapterOver({ sys_user_position: ASSIGNMENTS, sys_user_permission_set: GRANTS });
    expect(await countPackageAccessHolders(source, PKG_ID, contents)).toBe(3);
  });

  it('(3) a truncated answer or no data source is unknown', async () => {
    const contents = readPackageAccessContents(ACCESS_EXPORT);
    const truncated = {
      find: vi.fn(async (name: string) =>
        name === 'sys_user_position' ? { data: ASSIGNMENTS, total: 5000 } : { data: [], total: 0 },
      ),
    };
    expect(await countPackageAccessHolders(truncated, PKG_ID, contents)).toBeNull();
    expect(await countPackageAccessHolders(null, PKG_ID, contents)).toBeNull();
    // Nothing held: nobody to count, and nothing read.
    const untouched = adapterOver({});
    expect(await countPackageAccessHolders(untouched, PKG_ID, { positions: [], permissionSets: [] })).toBe(0);
    expect(untouched.find).not.toHaveBeenCalled();
  });
});
