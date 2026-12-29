/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A required address that was typed and then cleared stops the save, on create
 * and on edit, with the field's "is required" message (objectstack#44677).
 */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { registerAllFields } from '@object-ui/fields';
import { ObjectForm } from '../ObjectForm';

registerAllFields();

const makeDS = (required: boolean) => ({
  getObjectSchema: vi.fn().mockResolvedValue({
    name: 'delivery',
    fields: { ship_to: { name: 'ship_to', type: 'address', label: 'Ship to', required } },
  }),
  findOne: vi.fn(async () => ({ id: 'd1', ship_to: { street: '1 Main St' } })),
  create: vi.fn(async (_object: string, data: any) => ({ id: 'd1', ...data })),
  update: vi.fn(async (_object: string, id: string, data: any) => ({ id, ...data })),
});

function renderForm(ds: ReturnType<typeof makeDS>, mode: 'create' | 'edit') {
  return render(
    <ObjectForm
      schema={{ type: 'object-form', objectName: 'delivery', mode, ...(mode === 'edit' ? { recordId: 'd1' } : {}) } as any}
      dataSource={ds as any}
    />,
  ).container;
}

const setStreet = (text: string) => fireEvent.change(screen.getByLabelText('Street Address'), { target: { value: text } });
const submit = (container: HTMLElement) => fireEvent.submit(container.querySelector('form') as HTMLFormElement);

describe('ObjectForm: a required address that was cleared', () => {
  it('is refused on create, and saved once a part is filled', async () => {
    const ds = makeDS(true);
    const container = renderForm(ds, 'create');
    await screen.findByLabelText('Street Address');
    setStreet('1 Main St');
    setStreet('');
    submit(container);
    expect(await screen.findByText('Ship to is required')).toBeTruthy();
    expect(ds.create).not.toHaveBeenCalled();

    setStreet('2 Main St');
    submit(container);
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0][1]).toEqual({ ship_to: { street: '2 Main St' } });
  });

  it('is refused on edit', async () => {
    const ds = makeDS(true);
    const container = renderForm(ds, 'edit');
    await waitFor(() => expect((screen.getByLabelText('Street Address') as HTMLInputElement).value).toBe('1 Main St'));
    setStreet('');
    submit(container);
    expect(await screen.findByText('Ship to is required')).toBeTruthy();
    expect(ds.update).not.toHaveBeenCalled();
  });

  it('saves null for an optional address', async () => {
    const ds = makeDS(false);
    const container = renderForm(ds, 'edit');
    await waitFor(() => expect((screen.getByLabelText('Street Address') as HTMLInputElement).value).toBe('1 Main St'));
    setStreet('');
    submit(container);
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect(ds.update.mock.calls[0][2]).toEqual({ ship_to: null });
  });
});
