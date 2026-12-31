/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A record form refuses an address that lacks a part its field requires, and
 * writes the error under the blank input. A stored address that lacks the part
 * does not hold up a save that leaves it alone.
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
    fields: {
      note: { name: 'note', type: 'text', label: 'Note' },
      ship_to: { name: 'ship_to', type: 'address', label: 'Ship to', required, requiredParts: ['street', 'city'] },
    },
  }),
  findOne: vi.fn(async () => ({ id: 'd1', note: 'old', ship_to: { street: '1 Main St' } })),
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

const input = (label: string) => screen.getByLabelText(new RegExp(`^${label}`)) as HTMLInputElement;
const type = (label: string, text: string) => fireEvent.change(input(label), { target: { value: text } });
const submit = (container: HTMLElement) => fireEvent.submit(container.querySelector('form') as HTMLFormElement);
const partErrors = () => [...document.querySelectorAll('[data-address-part-error]')].map((el) => el.textContent);
/** Error text a sighted reader sees, one entry per line. */
const visibleErrors = (container: HTMLElement) =>
  [...container.querySelectorAll('[data-field] p.text-destructive:not(.sr-only)')].map((el) => el.textContent);

describe('ObjectForm: an address with a listed part missing', () => {
  it.each([[true], [false]])('is refused on create and saved once the part is filled (field required: %s)', async (required) => {
    const ds = makeDS(required);
    const container = renderForm(ds, 'create');
    await screen.findByLabelText(/^Street Address/);
    type('Street Address', '1 Main St');
    submit(container);
    await waitFor(() => expect(partErrors()).toEqual(['City is required']));
    expect(visibleErrors(container)).toEqual(['City is required']);
    expect(input('City').getAttribute('aria-invalid')).toBe('true');
    expect(input('Street Address').getAttribute('aria-invalid')).toBe('false');
    expect(screen.getByText('Ship to must include City').className).toContain('sr-only');
    expect(document.activeElement).toBe(input('City'));
    expect(ds.create).not.toHaveBeenCalled();

    type('City', 'Oslo');
    await waitFor(() => expect(partErrors()).toEqual([]));
    submit(container);
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0][1].ship_to).toEqual({ street: '1 Main St', city: 'Oslo' });
  });

  it('a required address left empty has the error under every listed input', async () => {
    const ds = makeDS(true);
    const container = renderForm(ds, 'create');
    await screen.findByLabelText(/^Street Address/);
    submit(container);
    await waitFor(() => expect(visibleErrors(container)).toEqual(['Street Address is required', 'City is required']));
    expect(ds.create).not.toHaveBeenCalled();
  });

  it('an optional address left empty is saved', async () => {
    const ds = makeDS(false);
    const container = renderForm(ds, 'create');
    await screen.findByLabelText(/^Street Address/);
    type('Note', 'x');
    submit(container);
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
  });

  it('a stored address lacking the part holds up only a save that changes it', async () => {
    const ds = makeDS(true);
    const container = renderForm(ds, 'edit');
    await waitFor(() => expect(input('Street Address').value).toBe('1 Main St'));
    type('Street Address', '2 Main St');
    submit(container);
    await waitFor(() => expect(partErrors()).toEqual(['City is required']));
    expect(ds.update).not.toHaveBeenCalled();

    type('Street Address', '1 Main St');
    type('Note', 'called');
    submit(container);
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect(ds.update.mock.calls[0][2]).toEqual({ note: 'called' });
  });
});
