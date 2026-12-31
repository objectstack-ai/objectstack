/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47471 — in an edit form, a stored phone, email or web address
 * that breaks its format does not stop a save of something else: the save
 * leaves an unchanged field out. Once changed it is judged; blank and required
 * is refused as before; and a create form judges every value.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { registerAllFields } from '@object-ui/fields';
import { ObjectForm } from './ObjectForm';

registerAllFields();
afterEach(cleanup);

const PHONE = 'Enter a phone number of at least 5 characters, using only digits, spaces and + ( ) - .';
const TYPES = [
  ['phone', 'abc', '555 0100', PHONE],
  ['email', 'n/a', 'ada@example.com', 'Please enter a valid email address'],
  ['url', 'not a url', 'https://example.com', 'Please enter a valid URL'],
] as const;

async function open(type: string, mode: 'create' | 'edit', stored?: string) {
  const ds = {
    getObjectSchema: vi.fn(async () => ({
      name: 'contact',
      fields: { name: { type: 'text', label: 'Name' }, reach: { type, label: 'Reach', required: true } },
    })),
    findOne: vi.fn(async () => ({ id: 'r1', name: 'Ada', reach: stored })),
    create: vi.fn(async () => ({ id: 'r1' })),
    update: vi.fn(async () => ({ id: 'r1' })),
  } as any;
  render(
    <ObjectForm
      schema={{ type: 'object-form', objectName: 'contact', mode, recordId: mode === 'edit' ? 'r1' : undefined, fields: ['name', 'reach'] } as any}
      dataSource={ds}
    />,
  );
  await waitFor(() => expect(box('reach')).not.toBeNull());
  if (stored) await waitFor(() => expect(box('reach').value).toBe(stored));
  return ds;
}
const box = (name: string) => document.querySelector<HTMLInputElement>(`[data-field="${name}"] input`)!;
const type = (name: string, value: string) => fireEvent.change(box(name), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: /^(create|update|save)/i }));
const said = (text: string) => waitFor(() => expect(document.querySelector('[data-field="reach"]')!.textContent).toContain(text));

describe.each(TYPES)('%s', (fieldType, bad, good, message) => {
  it('a stored value nobody changed does not stop the save of another field', async () => {
    const ds = await open(fieldType, 'edit', bad);
    type('name', 'Ada L');
    save();
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect(ds.update.mock.calls[0][2]).toEqual({ name: 'Ada L' });
  });

  it('a value changed to another bad one is refused; put back, it is stored again and saves', async () => {
    const ds = await open(fieldType, 'edit', bad);
    type('name', 'Ada L');
    type('reach', `${bad}!`);
    save();
    await said(message);
    expect(ds.update).not.toHaveBeenCalled();
    type('reach', bad);
    save();
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect(ds.update.mock.calls[0][2]).toEqual({ name: 'Ada L' });
  });

  it('cleared while required is refused as required', async () => {
    const ds = await open(fieldType, 'edit', bad);
    type('reach', '');
    save();
    await said('Reach is required');
    expect(ds.update).not.toHaveBeenCalled();
  });

  it('a create form refuses the bad value and takes the good one', async () => {
    const ds = await open(fieldType, 'create');
    type('reach', bad);
    save();
    await said(message);
    expect(ds.create).not.toHaveBeenCalled();
    type('reach', good);
    save();
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0][1]).toMatchObject({ reach: good });
  });
});
