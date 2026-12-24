/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43834: a related-record condition the server refuses says what
 * to narrow or remove, by the reference field's label, and the filter stays
 * editable. The reason is the answer's `details`, never its sentence.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { DataSource, ListViewSchema } from '@object-ui/types';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import '@object-ui/components';
import { ListView } from '../ListView';

registerAllFields();
afterEach(cleanup);

const DEFS: Record<string, unknown> = {
  deal: { name: 'deal', nameField: 'name', fields: { name: { type: 'text', label: 'Deal' }, account: { type: 'lookup', label: 'Account', reference: 'account' }, parent: { type: 'lookup', label: 'Parent', reference: 'deal' } } },
  account: { name: 'account', fields: { name: { type: 'text', label: 'Name' }, industry: { type: 'select', label: 'Industry', options: [{ value: 'retail', label: 'Retail' }] } } },
};

const refusal = (details?: unknown) => Object.assign(new Error('find(deal): refused'), { code: 'INVALID_FILTER', httpStatus: 400, status: 400, statusCode: 400, details });

async function mountRefused(details?: unknown) {
  const dataSource = {
    find: vi.fn(async (object: string) => { if (object === 'deal') throw refusal(details); return { data: [], total: 0 }; }),
    findOne: vi.fn(async () => null), create: vi.fn(), update: vi.fn(), delete: vi.fn(), getObjectSchema: vi.fn(async (name: string) => DEFS[name]),
  };
  render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
        <ListView
          schema={{ type: 'list-view', objectName: 'deal', viewType: 'grid', columns: ['name', 'account'] } as unknown as ListViewSchema}
          dataSource={dataSource}
          initialFilters={{ id: 'root', logic: 'and', conditions: [{ id: 'r', field: 'account.industry', operator: 'in', value: ['retail'] }] } as never}
        />
      </SchemaRendererProvider>
    </ActionProvider>,
  );
  return screen.findByTestId('list-error-state');
}

describe('a refused related-record condition', () => {
  it('at the limit: names the reference field and the limit, offers no retry, and the filter opens', async () => {
    const panel = await mountRefused({ reason: 'relation_filter_limit', field: 'account', limit: 1000 });
    await waitFor(() => expect(panel).toHaveTextContent('More than 1,000 records in “Account” match this filter'));
    expect(screen.queryByTestId('list-error-retry')).toBeNull();
    fireEvent.click(screen.getByTestId('filter-chip-open-account.industry'));
    expect(await screen.findByText('Retail', { selector: '[data-testid$="-values-option-retail"] *' })).toBeInTheDocument();
  });

  it('on a driver that cannot serve it: says to remove the condition', async () => {
    const panel = await mountRefused({ reason: 'relation_filter_unsupported', field: 'account' });
    await waitFor(() => expect(panel).toHaveTextContent('Remove the condition on a field of “Account”'));
  });

  it('CONTROL: any other refused filter, and a refusal about a field this list\'s conditions do not cross, keep the general panel', async () => {
    const other = await mountRefused();
    expect(other).toHaveTextContent('query was rejected');
    expect(screen.getByTestId('list-error-retry')).toBeInTheDocument();
    cleanup();
    for (const field of ['parent', 'region']) {
      const panel = await mountRefused({ reason: 'relation_filter_limit', field, limit: 1000 });
      expect(panel).toHaveTextContent('query was rejected');
      expect(panel).not.toHaveTextContent(/parent|region/i);
      cleanup();
    }
  });
});
