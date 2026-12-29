/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The line items panel's save met a starting environment that executed nothing
 * (objectstack#43218): the lines stay as typed and the panel says the save was
 * not submitted. A refused LOAD keeps its own words.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act, cleanup } from '@testing-library/react';
import React from 'react';
import { registerAllFields } from '@object-ui/fields';
import { SchemaRendererProvider } from '@object-ui/react';
import { LineItemsPanel } from './LineItemsPanel';

registerAllFields();
afterEach(cleanup);

const schema = {
  childObject: 'po_line',
  relationshipField: 'po',
  parentObject: 'po',
  parentId: 'p1',
  columns: [{ name: 'amount', label: 'Amount', type: 'number' }],
} as any;

const declared = () =>
  Object.assign(new Error('The environment is starting.'), { httpStatus: 503, retryable: true, retryAfterSeconds: 15 });
const amount = () => screen.getAllByLabelText('Amount')[0] as HTMLInputElement;
const saveButton = () => screen.getByRole('button', { name: /^(Save|Saving…)$/ }) as HTMLButtonElement;

async function editAndSave(err: unknown) {
  const batchTransaction = vi.fn().mockRejectedValue(err);
  const ds: any = {
    getObjectSchema: vi.fn().mockResolvedValue(null),
    find: vi.fn(async () => ({ data: [{ id: 'l1', amount: 10 }] })),
    batchTransaction,
  };
  render(<SchemaRendererProvider dataSource={ds}><LineItemsPanel schema={schema} /></SchemaRendererProvider>);
  await waitFor(() => expect(amount().value).toBe('10'));
  await act(async () => { fireEvent.change(amount(), { target: { value: '15' } }); });
  await act(async () => { fireEvent.click(saveButton()); });
  await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(saveButton().disabled).toBe(false));
  return batchTransaction;
}

describe('LineItemsPanel: a save the starting environment did not execute (#43218)', () => {
  it('says so, keeps the typed line and offers Save again', async () => {
    const batchTransaction = await editAndSave(declared());
    expect(screen.getByRole('alert').textContent).toContain('this save was not submitted');
    expect(amount().value).toBe('15');
    expect(batchTransaction).toHaveBeenCalledTimes(1);
  });

  it('a plain 503 keeps today\'s line', async () => {
    await editAndSave(Object.assign(new Error('Service Unavailable'), { httpStatus: 503 }));
    expect(screen.queryByText(/was not submitted/)).toBeNull();
    expect(screen.getByText('Service Unavailable')).toBeTruthy();
    expect(amount().value).toBe('15');
  });

  it('a load refused with the same answer is not called a save', async () => {
    const ds: any = {
      getObjectSchema: vi.fn().mockResolvedValue(null),
      find: vi.fn().mockRejectedValue(declared()),
      batchTransaction: vi.fn(),
    };
    render(<SchemaRendererProvider dataSource={ds}><LineItemsPanel schema={schema} /></SchemaRendererProvider>);
    // The panel's own sentence, as every view keeps (objectstack#43217, #45161).
    await screen.findByText('Failed to load line items');
    expect(screen.queryByText(/was not submitted/)).toBeNull();
  });
});
