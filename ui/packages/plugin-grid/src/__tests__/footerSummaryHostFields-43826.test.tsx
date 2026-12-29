/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A list returned to draws its last rows at once, before this grid has read its
 * own object definition (objectstack#43826). The rows are formatted from the
 * host's field catalogue by then, and the figure under them reads the same one:
 * it does not start as a bare number and turn into money a moment later.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { DataSource, ObjectGridSchema } from '@object-ui/types';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider } from '@object-ui/react';
import { ObjectGrid } from '../ObjectGrid';
import { __clearRecordCrudVerdictCache } from '../hooks/useRecordCrudVerdicts';
import { installExplainDouble } from './explainDouble';

beforeAll(() => registerAllFields());
beforeEach(() => {
  __clearRecordCrudVerdictCache();
  installExplainDouble();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const FIELDS = {
  name: { type: 'text', label: 'Name' },
  budget: { type: 'currency', label: 'Budget', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } },
};

describe('the footer of a grid whose host knows the fields', () => {
  it('draws money while the grid still awaits its own object definition', async () => {
    const dataSource = {
      find: vi.fn(async () => ({ data: [], total: 0 })),
      getObjectSchema: vi.fn(() => new Promise(() => {})),
    };
    render(
      <ActionProvider>
        <ObjectGrid
          schema={{
            type: 'object-grid',
            objectName: 'project',
            columns: [{ field: 'name' }, { field: 'budget', summary: 'sum' }],
            data: { provider: 'value', items: [{ id: '1', name: 'A', budget: 100 }, { id: '2', name: 'B', budget: 250 }] },
          } as unknown as ObjectGridSchema}
          dataSource={dataSource as unknown as DataSource}
          objectFields={FIELDS}
        />
      </ActionProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('data-table-summary-budget')).toHaveTextContent('$350.00'));
  });
});
