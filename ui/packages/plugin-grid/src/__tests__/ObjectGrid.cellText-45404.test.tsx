/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A cell copied and typed into through the list itself (objectstack#45404):
 * Ctrl/Cmd+C writes what the cell shows, and a key typed over a percent cell is
 * read in percentage points. The readings are pinned in
 * `objectGridCellText-45404.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { __clearRecordCrudVerdictCache } from '../hooks/useRecordCrudVerdicts';
import { __resetApprovalsServiceLatch } from '../hooks/useRowApprovalLocks';
import { installExplainDouble } from './explainDouble';

registerAllFields();

const copied: string[] = [];
beforeEach(() => {
  copied.length = 0;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: vi.fn(async (text: string) => { copied.push(text); }) },
  });
  __clearRecordCrudVerdictCache();
  __resetApprovalsServiceLatch();
  installExplainDouble();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const SCHEMAS: Record<string, unknown> = {
  deal: {
    name: 'deal',
    fields: {
      id: { type: 'text' },
      name: { type: 'text', label: 'Name' },
      margin: { type: 'percent', label: 'Margin' },
      contract: { type: 'lookup', label: 'Contract', reference: 'contract' },
    },
  },
  contract: { name: 'contract', nameField: 'contract_no', fields: { contract_no: { type: 'text' }, title: { type: 'text' } } },
};

async function renderGrid() {
  const rows = [{ id: 'd1', name: 'alpha', margin: 0.25, contract: { id: 'c1', contract_no: 'HT-2027-01', title: 'Renewal' } }];
  const dataSource = {
    find: async () => ({ data: rows, total: 1, hasMore: false, pageSize: 50 }),
    getObjectSchema: async (name: string) => SCHEMAS[name],
    update: vi.fn(),
  } as any;
  const { container } = render(
    <SchemaRendererProvider dataSource={dataSource}>
      <ActionProvider>
        <ObjectGrid
          schema={{ type: 'object-grid', objectName: 'deal', editable: true, columns: ['name', 'margin', 'contract'].map((field) => ({ field })) } as any}
          dataSource={dataSource}
        />
      </ActionProvider>
    </SchemaRendererProvider>,
  );
  await screen.findByText('HT-2027-01');
  /** Select a cell; the keys typed next go to it. */
  const select = (field: string) => {
    fireEvent.click(container.querySelector<HTMLElement>(`tbody [data-cell-column="${field}"]`)!);
    return container.querySelector<HTMLInputElement>('[data-slot="cell-type-catcher"]')!;
  };
  return { container, select };
}

describe('a list cell as text, through the list', () => {
  it('copies a percent with its sign and a lookup by the name its cell shows', async () => {
    const { select } = await renderGrid();
    fireEvent.keyDown(select('margin'), { key: 'c', ctrlKey: true });
    fireEvent.keyDown(select('contract'), { key: 'c', ctrlKey: true });
    await waitFor(() => expect(copied).toEqual(['25%', 'HT-2027-01']));
  });

  it('a figure typed over a percent cell opens the editor on that many percent', async () => {
    const { container, select } = await renderGrid();
    fireEvent.input(select('margin'), { target: { value: '2' } });
    await waitFor(() => expect(container.querySelector<HTMLInputElement>('td[data-editing-cell] input')).toHaveValue(2));
  });
});
