/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#37773 (ADR-0162 D4) — one master-detail edit save that edits
 * lines and sets the header's closing state lands whole: the header write is
 * the batch's LAST operation, after every line write, so no line write meets a
 * record the same save already closed.
 *
 * Drives the real `MasterDetailForm`: the header object's served definition
 * declares `closedStates` (read off the header's own schema read), the user
 * moves `status` to `paid` and edits a line, and the batch double records the
 * order. A second save from the same mounted form diffs against what the first
 * one wrote (the parent is found by its position, not at index 0), and a save
 * that does not close keeps the header first.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, waitFor, fireEvent, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import { registerAllFields } from '@object-ui/fields';
import { MasterDetailForm } from './MasterDetailForm';

registerAllFields();

const INVOICE_SCHEMA = {
  name: 'invoice',
  fields: {
    ref: { type: 'text', label: 'Ref' },
    status: {
      type: 'select',
      label: 'Status',
      options: [{ label: 'Draft', value: 'draft' }, { label: 'Paid', value: 'paid' }],
    },
  },
  closedStates: { status: ['paid'] },
};
const LINE_SCHEMA = {
  name: 'invoice_line',
  fields: {
    qty: { type: 'number', label: 'Qty' },
    invoice: { type: 'master_detail', label: 'Invoice', reference: 'invoice' },
  },
};

type Op = { object: string; action?: string; id?: string; data?: Record<string, any> };

function echoBatch() {
  let minted = 0;
  return vi.fn(async (ops: Op[]) => ({
    results: ops.map((op) => {
      if (op.action === 'create') return { id: `new${++minted}`, ...op.data };
      if (op.action === 'delete') return true;
      return { id: op.id, ...op.data };
    }),
  }));
}

function renderForm(batchTransaction: ReturnType<typeof echoBatch>) {
  const ds: any = {
    getObjectSchema: vi.fn(async (o: string) => (o === 'invoice_line' ? LINE_SCHEMA : INVOICE_SCHEMA)),
    findOne: vi.fn().mockResolvedValue({ id: 'inv1', ref: 'INV-1', status: 'draft' }),
    find: vi.fn(async (o: string) => ({ data: o === 'invoice_line' ? [{ id: 'L1', qty: 1, invoice: 'inv1' }] : [] })),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    batchTransaction,
  };
  return render(
    <MasterDetailForm
      schema={{
        objectName: 'invoice',
        mode: 'edit',
        recordId: 'inv1',
        fields: ['ref', 'status'],
        onSuccess: vi.fn(),
        details: [
          {
            childObject: 'invoice_line',
            relationshipField: 'invoice',
            columns: [{ name: 'qty', label: 'Qty', type: 'number' } as any],
          },
        ],
      } as any}
      dataSource={ds}
    />,
  );
}

const saveButton = () => screen.getByTestId('md-form-submit') as HTMLButtonElement;
const qtyInputs = () => screen.queryAllByLabelText('Qty') as HTMLInputElement[];

async function ready(container: HTMLElement) {
  await waitFor(() => {
    const ref = container.querySelector('input[name="ref"]') as HTMLInputElement | null;
    if (!ref || ref.value !== 'INV-1') throw new Error('header not loaded');
  });
  await waitFor(() => expect(qtyInputs()).toHaveLength(1));
  await waitFor(() => expect(saveButton().disabled).toBe(false));
}

async function pickStatus(container: HTMLElement, label: string) {
  const trigger = container.querySelector('[data-testid="select-trigger-status"]') as HTMLElement;
  await userEvent.click(trigger);
  await userEvent.click(await screen.findByRole('option', { name: label }));
}

async function save(batch: ReturnType<typeof echoBatch>) {
  const before = batch.mock.calls.length;
  await act(async () => {
    fireEvent.click(saveButton());
  });
  await waitFor(() => expect(batch.mock.calls.length).toBeGreaterThan(before));
  await waitFor(() => expect(saveButton().disabled).toBe(false));
  return batch.mock.calls[batch.mock.calls.length - 1][0] as Op[];
}

describe('MasterDetailForm — a save that closes the header writes it last (objectstack#37773)', () => {
  it('lines first, the closing header last; the next save diffs against what this one wrote', async () => {
    const batch = echoBatch();
    const { container } = renderForm(batch);
    await ready(container);

    await act(async () => {
      fireEvent.change(qtyInputs()[0], { target: { value: '5' } });
    });
    await pickStatus(container, 'Paid');
    const ops = await save(batch);
    expect(ops.map((op) => `${op.action} ${op.object}`)).toEqual(['update invoice_line', 'update invoice']);
    expect(ops[0]).toEqual({ object: 'invoice_line', action: 'update', id: 'L1', data: { qty: 5 } });
    expect(ops[1]).toMatchObject({ object: 'invoice', action: 'update', id: 'inv1', data: { status: 'paid' } });

    // The baseline advanced from the closing batch, the parent found at its
    // own index: the same line, unchanged, is not written again.
    await act(async () => {
      fireEvent.change(qtyInputs()[0], { target: { value: '6' } });
    });
    const next = await save(batch);
    expect(next.filter((op) => op.object === 'invoice_line')).toEqual([
      { object: 'invoice_line', action: 'update', id: 'L1', data: { qty: 6 } },
    ]);
  });

  it('control: a save that does not close keeps the header first', async () => {
    const batch = echoBatch();
    const { container } = renderForm(batch);
    await ready(container);
    await act(async () => {
      fireEvent.change(qtyInputs()[0], { target: { value: '5' } });
    });
    await act(async () => {
      fireEvent.change(container.querySelector('input[name="ref"]') as HTMLInputElement, { target: { value: 'INV-2' } });
    });
    const ops = await save(batch);
    expect(ops.map((op) => `${op.action} ${op.object}`)).toEqual(['update invoice', 'update invoice_line']);
  });
});
