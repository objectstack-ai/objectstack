/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40579 — a host's own cells (`hostCells`) draw the phone card's
 * title and subtitle as they draw the table's cells: a metadata list's label
 * cells read the same on a 390 px window as on a desktop one.
 *
 * Control: without `hostCells` the card reads the row's raw values.
 */

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';

registerAllFields();

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn() as any;
  }
});

const ORIGINAL_INNER_WIDTH = window.innerWidth;
function setWidth(px: number) {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: px });
}

afterEach(() => {
  cleanup();
  setWidth(ORIGINAL_INNER_WIDTH);
});

const ROWS = [
  { id: 'r1', f0: 'crm_account_share', f1: 'crm_account', f2: 'role: sales' },
  { id: 'r2', f0: 'crm_deal_share', f1: 'crm_deal', f2: 'role: sales' },
];
const LABELS: Record<string, string> = {
  crm_account_share: 'Account sharing',
  crm_account: 'Account',
  crm_deal_share: 'Deal sharing',
  crm_deal: 'Deal',
};

function renderGrid(hostCells?: Record<string, (value: any, record: any) => React.ReactNode>) {
  const dataSource = {
    find: vi.fn(async () => ({ data: ROWS, total: ROWS.length, hasMore: false, pageSize: 50 })),
    getObjectSchema: async (name: string) => ({
      name,
      fields: {
        id: { type: 'text' },
        f0: { type: 'text', label: 'Name' },
        f1: { type: 'text', label: 'Object' },
        f2: { type: 'text', label: 'Shared with' },
      },
    }),
  } as any;
  const schema: any = {
    type: 'object-grid',
    objectName: 'sharing_rule',
    columns: [{ field: 'f0' }, { field: 'f1' }, { field: 'f2' }],
    pagination: { pageSize: 50 },
  };
  setWidth(390);
  render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource}>
        <ObjectGrid schema={schema} dataSource={dataSource} {...(hostCells ? { hostCells } : {})} />
      </SchemaRendererProvider>
    </ActionProvider>,
  );
}

const label = (value: any) => <span title={String(value)}>{LABELS[String(value)] ?? String(value)}</span>;

describe('the phone card draws the host cells (objectstack#40579)', () => {
  it('the title and the subtitle read the host cells, the machine name on the tooltip', async () => {
    renderGrid({ f0: label, f1: label });
    const titles = await screen.findAllByTestId('grid-card-title');
    expect(titles.map((el) => el.textContent)).toEqual(['Account sharing', 'Deal sharing']);
    const subtitles = screen.getAllByTestId('grid-card-subtitle');
    expect(subtitles.map((el) => el.textContent)).toEqual(['Account · role: sales', 'Deal · role: sales']);
    expect(screen.getByTitle('crm_account')).toHaveTextContent('Account');
  });

  it('CONTROL: without hostCells the card reads the raw values', async () => {
    renderGrid();
    const titles = await screen.findAllByTestId('grid-card-title');
    expect(titles.map((el) => el.textContent)).toEqual(['crm_account_share', 'crm_deal_share']);
    const subtitles = screen.getAllByTestId('grid-card-subtitle');
    expect(subtitles.map((el) => el.textContent)).toEqual(['crm_account · role: sales', 'crm_deal · role: sales']);
  });
});
