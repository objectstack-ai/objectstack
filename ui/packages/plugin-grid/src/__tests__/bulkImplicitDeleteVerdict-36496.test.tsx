/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#36496 (contract review M1, analysis 7268428687's confidence gap)
 * — the grid's built-in bulk Delete is switched off by a view's authored
 * `bulkActionDefs` only when the user can run one of them: the defs are
 * counted AFTER the verdict filter that decides which defs the bar draws, as
 * the grid counted them before the move. A caller who holds delete but not
 * edit, on a view whose only def is a bulk field update, sees no update
 * button, so the built-in Delete stays. Under the full grant the update def
 * is drawn, and the built-in Delete gives way to it as before.
 *
 * Measured through the REAL `ObjectGrid` and `MePermissionsProvider`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import React from 'react';

import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { ObjectGrid } from '../ObjectGrid';
import { __clearRecordCrudVerdictCache } from '../hooks/useRecordCrudVerdicts';
import { installExplainDouble } from './explainDouble';

registerAllFields();

const OBJECT = 'crm_deal';
const ROWS = [
  { id: 'd1', name: 'Alpha', stage: 'open' },
  { id: 'd2', name: 'Beta', stage: 'open' },
];
const UPDATE_ONLY_DEFS = [{ name: 'mark_won', label: 'Mark won', operation: 'update', patch: { stage: 'won' } }];

const envelope = (bits: Record<string, unknown>): MePermissionsAuthenticatedResponse => ({
  authenticated: true,
  userId: 'u-pin',
  tenantId: null,
  hasAnyQueue: false,
  objectsUsingQueues: [],
  positions: ['member'],
  permissionSets: ['member'],
  objects: { [OBJECT]: bits as never },
  fields: {},
});

function mount(bits: Record<string, boolean>) {
  const dataSource: any = {
    getObjectSchema: async (name: string) => ({
      name,
      fields: { id: { type: 'text' }, name: { type: 'text', label: 'Name' }, stage: { type: 'text', label: 'Stage' } },
    }),
  };
  return render(
    <MePermissionsProvider initialPermissions={envelope(bits)}>
      <ActionProvider>
        <SchemaRendererProvider dataSource={dataSource}>
          <ObjectGrid
            schema={{
              type: 'object-grid',
              objectName: OBJECT,
              columns: [{ field: 'name', label: 'Name' }],
              data: { provider: 'value', items: ROWS },
              bulkActionDefs: UPDATE_ONLY_DEFS,
            } as any}
            dataSource={dataSource}
            onDelete={() => {}}
            onBulkDelete={() => {}}
          />
        </SchemaRendererProvider>
      </ActionProvider>
    </MePermissionsProvider>,
  );
}

async function selectLastRow() {
  await waitFor(() => expect(screen.getByText('Alpha')).toBeInTheDocument());
  await waitFor(() => expect(screen.getByText('Beta')).toBeInTheDocument());
  const boxes = screen.queryAllByRole('checkbox');
  expect(boxes.length, 'selection is on').toBeGreaterThan(0);
  await userEvent.click(boxes[boxes.length - 1]);
}

beforeEach(() => {
  __clearRecordCrudVerdictCache();
  installExplainDouble();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the built-in bulk Delete beside defs the user cannot run (objectstack#36496)', () => {
  it('delete without edit: the update def is not drawn, so the built-in Delete stays', async () => {
    mount({ allowCreate: false, allowRead: true, allowEdit: false, allowDelete: true });
    await selectLastRow();
    await waitFor(() => expect(screen.getByTestId('bulk-action-delete')).toBeInTheDocument());
    expect(screen.queryByTestId('bulk-action-mark_won')).not.toBeInTheDocument();
  });

  it('the full grant: the update def is drawn, and the built-in Delete gives way to it', async () => {
    mount({ allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true });
    await selectLastRow();
    await waitFor(() => expect(screen.getByTestId('bulk-action-mark_won')).toBeInTheDocument());
    expect(screen.queryByTestId('bulk-action-delete')).not.toBeInTheDocument();
  });
});
