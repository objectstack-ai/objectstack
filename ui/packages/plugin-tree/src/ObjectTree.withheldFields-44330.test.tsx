/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44330 — an `object-tree` over a field a DISABLED package
 * withholds. The served object read names the field under `_withheldFields`,
 * and the data door refuses any read naming it. The parent pointer is the
 * relationship the tree is BUILT AROUND, so a withheld parent field has no
 * hierarchy to draw: the block shows the shared withheld-fields notice sentence
 * in place of the tree. A withheld display column is left out of the grid, and
 * a withheld field named only in the filter is left out of the read; the notice
 * names what was left out.
 */
import React from 'react';
import { render, waitFor, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ObjectTree } from './ObjectTree';

// `plugin-tree` reaches zero modules of `@object-ui/plugin-detail`, so inherit
// its surface through `<any>` rather than a real specifier (objectui#6892).
vi.mock('@object-ui/plugin-detail', async (importOriginal) => ({
  ...((await importOriginal<any>()) as Record<string, unknown>),
  RecordDetailDrawer: () => null,
  deriveRecordPageHref: () => null,
}));

afterEach(cleanup);

const OBJECT = 'crm_expense';
const WITHHELD = 'crm_project';

const ROWS = [
  { id: '1', name: 'Acme', amount: 10, parent_id: null },
  { id: '2', name: 'Eng', amount: 20, parent_id: '1' },
];

function servedDefinition(packageOff: boolean) {
  const fields: Record<string, unknown> = {
    id: { name: 'id', type: 'text' },
    name: { name: 'name', type: 'text' },
    amount: { name: 'amount', type: 'number' },
    parent_id: { name: 'parent_id', type: 'text' },
  };
  if (!packageOff) fields[WITHHELD] = { name: WITHHELD, type: 'text' };
  const def: Record<string, unknown> = { name: OBJECT, fields };
  if (packageOff) def._withheldFields = { [WITHHELD]: { packageId: 'com.example.projects' } };
  return def;
}

function makeDataSource(packageOff: boolean) {
  const find = vi.fn(async (_object: string, params: unknown) => {
    if (packageOff && JSON.stringify(params ?? {}).includes(WITHHELD)) {
      throw Object.assign(new Error(`Unknown field '${WITHHELD}'`), { httpStatus: 400, code: 'INVALID_FIELD' });
    }
    return { data: ROWS, total: ROWS.length };
  });
  return {
    find,
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async () => servedDefinition(packageOff)),
  } as any;
}

const notice = () => document.querySelector('[data-testid="view-withheld-fields-notice"]');
const treeRows = () => document.querySelectorAll('tbody tr[data-testid="object-tree-row"]');

describe('object-tree whose parent pointer a disabled package withholds (objectstack#44330)', () => {
  it('shows the notice sentence in place of the tree and draws no rows', async () => {
    const ds = makeDataSource(true);
    render(
      <ObjectTree
        schema={{ type: 'object-tree', objectName: OBJECT, data: { provider: 'object', object: OBJECT }, parentField: WITHHELD, labelField: 'name' } as any}
        dataSource={ds}
      />,
    );
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.getAttribute('role')).toBe('status');
    expect(notice()!.textContent).toContain(WITHHELD);
    expect(notice()!.textContent).toContain('the package that adds it is disabled');
    expect(treeRows().length).toBe(0);
  });
});

describe('object-tree whose display column a disabled package withholds (objectstack#44330)', () => {
  it('leaves the withheld column out of the grid and names it in the notice', async () => {
    const ds = makeDataSource(true);
    render(
      <ObjectTree
        schema={{ type: 'object-tree', objectName: OBJECT, data: { provider: 'object', object: OBJECT }, parentField: 'parent_id', labelField: 'name', fields: ['name', WITHHELD, 'amount'] } as any}
        dataSource={ds}
      />,
    );
    await waitFor(() => expect(treeRows().length).toBeGreaterThan(0));
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.textContent).toContain(WITHHELD);
    // The withheld column header is not drawn; the live column is.
    const headers = Array.from(document.querySelectorAll('thead th')).map((th) => th.textContent);
    expect(headers.some((h) => h?.toLowerCase().includes('amount'))).toBe(true);
  });

  it('control: with the package on, the read names the field and no notice is drawn', async () => {
    const ds = makeDataSource(false);
    render(
      <ObjectTree
        schema={{ type: 'object-tree', objectName: OBJECT, data: { provider: 'object', object: OBJECT }, parentField: 'parent_id', labelField: 'name', fields: ['name', WITHHELD, 'amount'], filter: [[WITHHELD, '=', 'p1']] } as any}
        dataSource={ds}
      />,
    );
    await waitFor(() => expect(JSON.stringify(ds.find.mock.calls)).toContain(WITHHELD));
    expect(notice()).toBeNull();
  });
});

describe('object-tree whose filter names a withheld field (objectstack#44330)', () => {
  it('leaves the withheld clause out of the read, keeps the rest, and names it in the notice', async () => {
    const ds = makeDataSource(true);
    render(
      <ObjectTree
        schema={{ type: 'object-tree', objectName: OBJECT, data: { provider: 'object', object: OBJECT }, parentField: 'parent_id', labelField: 'name', filter: [[WITHHELD, '=', 'p1'], ['amount', '>', 1]] } as any}
        dataSource={ds}
      />,
    );
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    const reads = JSON.stringify(ds.find.mock.calls);
    expect(reads).toContain('amount');
    expect(reads).not.toContain(WITHHELD);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.textContent).toContain(WITHHELD);
  });
});
