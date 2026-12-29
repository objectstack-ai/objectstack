/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42493 — `record:alert`'s call to action runs its declared action
 * the way `record:quick_actions` does, and had the same gap: dispatched by
 * name, with no `params._rowRecord`, so a `defaultFromRow` param opened empty.
 * The CTA now hands the runner the record it is bound to
 * (`recordActionDispatch`).
 */

import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

const RECORD = { id: 'org_1', name: 'Acme Holdings' };
const RENAME = {
  name: 'rename_organization',
  label: 'Rename',
  type: 'script',
  target: '"ok"',
  params: [{ name: 'name', label: 'Organization name', type: 'text', defaultFromRow: true }],
};

// Only the metadata fetch behind the CTA is doubled.
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/react')>();
  return { ...actual, useMetadataItem: () => ({ item: { actions: [RENAME] } }) };
});

import { RecordAlertRenderer } from '../record-alert';
import { RecordContextProvider, ActionProvider } from '@object-ui/react';

describe('record:alert CTA — the bound record rides the dispatch (objectstack#42493)', () => {
  it('the param prompt receives the record under params._rowRecord', async () => {
    const onParamCollection = vi.fn().mockResolvedValue(null);
    render(
      <RecordContextProvider objectName="sys_organization" recordId={RECORD.id} data={RECORD}>
        <ActionProvider onParamCollection={onParamCollection as any}>
          <RecordAlertRenderer
            schema={{ properties: { title: 'Name pending review', action: { actionName: 'rename_organization', label: 'Rename' } } } as any}
          />
        </ActionProvider>
      </RecordContextProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

    await waitFor(() => expect(onParamCollection).toHaveBeenCalledOnce());
    const [params, action] = onParamCollection.mock.calls[0];
    expect(params.map((p: { name: string }) => p.name)).toEqual(['name']);
    expect(action.params._rowRecord).toEqual(RECORD);
  });
});
