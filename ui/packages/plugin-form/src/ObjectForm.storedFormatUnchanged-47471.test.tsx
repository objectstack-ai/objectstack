/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47471, objectstack#47546 — in an edit form, a stored value that
 * breaks its format, its length or its range does not stop a save of something
 * else: the save leaves an unchanged field out. Once changed it is judged; blank and required
 * is refused as before; and a create form judges every value.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { registerAllFields } from '@object-ui/fields';
import { ObjectForm } from './ObjectForm';

registerAllFields();
afterEach(cleanup);

const PHONE = 'Enter a phone number of at least 5 characters, using only digits, spaces and + ( ) - .';
// [case, field, stored value, another bad value, a good one, the sentence]
const CASES: Array<[string, Record<string, unknown>, string | number, string, string | number, string]> = [
  ['phone', { type: 'phone' }, 'abc', 'abc!', '555 0100', PHONE],
  ['email', { type: 'email' }, 'n/a', 'n/a!', 'ada@example.com', 'Please enter a valid email address'],
  ['url', { type: 'url' }, 'not a url', 'not a url!', 'https://example.com', 'Please enter a valid URL'],
  ['a text too short', { type: 'text', minLength: 8 }, 'Abc', 'Abcd', 'Abcdefgh', 'Reach must be at least 8 characters'],
  ['a text too long', { type: 'text', maxLength: 10 }, 'Chief Executive Officer', 'Chief Executive', 'Chief', 'Reach must be at most 10 characters'],
  ['a number over the maximum', { type: 'number', max: 100 }, 500, '400', 100, 'Reach must be at most 100'],
  ['a number under the minimum', { type: 'number', min: 10 }, 3, '4', 10, 'Reach must be at least 10'],
];

async function open(field: Record<string, unknown>, mode: 'create' | 'edit', stored?: string | number) {
  const ds = {
    getObjectSchema: vi.fn(async () => ({
      name: 'contact',
      fields: { name: { type: 'text', label: 'Name' }, reach: { ...field, label: 'Reach', required: true } },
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
  if (stored !== undefined) await waitFor(() => expect(box('reach').value).toBe(String(stored)));
  return ds;
}
const box = (name: string) => document.querySelector<HTMLInputElement>(`[data-field="${name}"] input`)!;
const type = (name: string, value: string | number) => fireEvent.change(box(name), { target: { value: String(value) } });
const save = () => fireEvent.click(screen.getByRole('button', { name: /^(create|update|save)/i }));
const said = (text: string) => waitFor(() => expect(document.querySelector('[data-field="reach"]')!.textContent).toContain(text));

describe.each(CASES)('%s', (_case, field, bad, otherBad, good, message) => {
  it('a stored value nobody changed does not stop the save of another field', async () => {
    const ds = await open(field, 'edit', bad);
    type('name', 'Ada L');
    save();
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect(ds.update.mock.calls[0][2]).toEqual({ name: 'Ada L' });
  });

  it('a value changed to another bad one is refused; put back, it is stored again and saves', async () => {
    const ds = await open(field, 'edit', bad);
    type('name', 'Ada L');
    type('reach', otherBad);
    save();
    await said(message);
    expect(ds.update).not.toHaveBeenCalled();
    type('reach', bad);
    save();
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect(ds.update.mock.calls[0][2]).toEqual({ name: 'Ada L' });
  });

  it('cleared while required is refused as required', async () => {
    const ds = await open(field, 'edit', bad);
    type('reach', '');
    save();
    await said('Reach is required');
    expect(ds.update).not.toHaveBeenCalled();
  });

  it('a create form refuses the bad value and takes the good one', async () => {
    const ds = await open(field, 'create');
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
