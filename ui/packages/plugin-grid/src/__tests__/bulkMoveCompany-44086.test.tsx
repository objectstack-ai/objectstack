/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The selection bar's built-in Move to Another Company (objectstack#44086),
 * wired and held back by its host as Change Owner is: the grid judges nothing,
 * and hands the host every selected record.
 *
 * `/api/v1/security/explain` is served permissively by a recording double for
 * the reason `bulkDeleteVisibleWhen.test.tsx` gives (objectui#7307).
 */

import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({
      isLoaded: false,
      checkField: () => true,
      getObjectApiOperations: () => undefined,
      can: () => true,
    }),
  };
});

import { ObjectGrid } from '../ObjectGrid';
import { BulkActionBar } from '../components/SelectionBar';
import { CHANGE_OWNER_BULK_ACTION, MOVE_COMPANY_BULK_ACTION } from '../components/BulkActionBar';
import { registerAllFields } from '@object-ui/fields';

registerAllFields();

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn() as any;
  }
});

const OBJECT = 'crm_deal';
const ROWS = [
  { id: 'd1', name: 'Deal One', owner_id: 'u_amy' },
  { id: 'd2', name: 'Deal Two', owner_id: 'u_bo' },
  { id: 'd3', name: 'Deal Three', owner_id: 'u_cy' },
];

const EXPLAIN_ROUTE = '/api/v1/security/explain';
let fetchCalls: string[] = [];

function installExplainDouble() {
  fetchCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: unknown) => {
      const url = String(
        input && typeof input === 'object' && 'url' in input ? (input as { url: unknown }).url : input,
      );
      fetchCalls.push(url);
      if (url !== EXPLAIN_ROUTE) return { ok: false, status: 404, json: async () => ({}) };
      let body: { recordIds?: unknown } = {};
      try {
        body = JSON.parse(String((init as { body?: unknown } | undefined)?.body ?? '{}'));
      } catch {
        /* not a request this route answers */
      }
      const recordIds = Array.isArray(body.recordIds) ? body.recordIds : null;
      return {
        ok: true,
        status: 200,
        json: async () =>
          recordIds
            ? { records: recordIds.map((recordId) => ({ recordId, visible: true })) }
            : { record: { visible: true } },
      };
    }),
  );
}

function renderGrid(host: { onBulkMoveCompany?: (rows: any[]) => void; bulkMoveCompanyOffered?: boolean }) {
  const dataSource: any = {
    find: vi.fn(async () => ({ data: ROWS.map((r) => ({ ...r })), total: ROWS.length, hasMore: false, pageSize: 50 })),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: async (name: string) => ({
      name,
      fields: { id: { type: 'text' }, name: { type: 'text', label: 'Name' }, owner_id: { type: 'lookup' } },
    }),
  };
  render(
    <ObjectGrid
      schema={{
        type: 'object-grid',
        objectName: OBJECT,
        columns: [{ field: 'name', label: 'Name' }],
        pagination: { pageSize: 50 },
      } as any}
      dataSource={dataSource}
      {...host}
    />,
  );
  return dataSource;
}

function checkboxes(): HTMLElement[] {
  return Array.from(document.querySelectorAll('[role="checkbox"]')) as HTMLElement[];
}

async function selectRows(names: string[]) {
  for (const row of ROWS) {
    await waitFor(() => expect(screen.getByText(row.name)).toBeInTheDocument());
  }
  await waitFor(() => expect(checkboxes().length).toBeGreaterThan(ROWS.length));
  const all = checkboxes();
  for (const name of names) {
    fireEvent.click(all[ROWS.findIndex((r) => r.name === name) + 1]);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  installExplainDouble();
});

afterEach(() => {
  expect(fetchCalls.filter((url) => url !== EXPLAIN_ROUTE)).toEqual([]);
  cleanup();
  vi.unstubAllGlobals();
});

describe('the selection bar offers Move to Another Company where its host wires it (objectstack#44086)', () => {
  it('makes the rows selectable, and hands the host every selected record', async () => {
    const onBulkMoveCompany = vi.fn();
    const dataSource = renderGrid({ onBulkMoveCompany });
    await selectRows(['Deal One', 'Deal Three']);
    fireEvent.click(await screen.findByTestId(`bulk-action-${MOVE_COMPANY_BULK_ACTION}`));
    await waitFor(() => expect(onBulkMoveCompany).toHaveBeenCalledTimes(1));
    expect(onBulkMoveCompany.mock.calls[0][0].map((r: any) => r.id)).toEqual(['d1', 'd3']);
    expect(dataSource.update).not.toHaveBeenCalled();
  });

  it('keeps the rows selectable and draws no entry while the host holds it back', async () => {
    renderGrid({ onBulkMoveCompany: vi.fn(), bulkMoveCompanyOffered: false });
    await selectRows(['Deal One', 'Deal Two']);
    await waitFor(() => expect(checkboxes().filter((c) => c.getAttribute('data-state') === 'checked').length).toBe(2));
    expect(screen.queryByTestId(`bulk-action-${MOVE_COMPANY_BULK_ACTION}`)).not.toBeInTheDocument();
  });

  it('one selected record keeps it, after Change Owner', () => {
    const onAction = vi.fn();
    const row = { id: '7' };
    render(
      <BulkActionBar
        selectedRows={[row]}
        actions={[CHANGE_OWNER_BULK_ACTION, MOVE_COMPANY_BULK_ACTION]}
        onAction={onAction}
        singleRowMenu={{ row, canEdit: false, canDelete: false }}
      />,
    );
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('data-testid')).filter((id) => id?.startsWith('selection-action'));
    expect(names).toEqual([`selection-action-${CHANGE_OWNER_BULK_ACTION}`, `selection-action-${MOVE_COMPANY_BULK_ACTION}`]);
    fireEvent.click(screen.getByTestId(`selection-action-${MOVE_COMPANY_BULK_ACTION}`));
    expect(onAction).toHaveBeenCalledWith(MOVE_COMPANY_BULK_ACTION, [row]);
  });
});
