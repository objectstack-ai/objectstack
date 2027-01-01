/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The column conditions of a `grid` field in an `object-form` read the form
 * around it as `parent`, live while the person edits (objectstack#47790). The
 * header is typed into and never saved in these tests.
 */
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { registerAllFields } from '@object-ui/fields';
import { ObjectFormContainer } from './ObjectFormContainer';

registerAllFields();
afterEach(cleanup);

const OBJECT = {
  name: 'invoice',
  fields: { status: { type: 'text', label: 'Status' }, lines: { type: 'json', label: 'Lines' } },
};
const when = (source: string) => ({ dialect: 'cel', source });
const GRID = {
  name: 'lines',
  label: 'Lines',
  type: 'grid',
  columns: [
    { name: 'item', label: 'Item', type: 'text' },
    { name: 'shelf', label: 'Shelf', type: 'text', visibleWhen: when("parent.status == 'open'") },
    { name: 'qty', label: 'Qty', type: 'text', readonlyWhen: when("parent.status == 'paid'") },
    { name: 'reason', label: 'Reason', type: 'text', requiredWhen: when("parent.status == 'paid'") },
  ],
};
const IN_CUSTOM_FIELDS = { fields: ['status', 'lines'], customFields: [GRID] };
const IN_A_SECTION = { sections: [{ name: 'main', label: 'Main', fields: ['status', GRID] }] };
const WITH_ID = { id: 'l1', item: 'Bolt', qty: '1' };
const WITHOUT_ID = { item: 'Nut', qty: '2' };

async function open(schema: Record<string, unknown>, lines: Array<Record<string, unknown>> = [WITHOUT_ID]) {
  const dataSource = {
    getObjectSchema: vi.fn().mockResolvedValue(OBJECT),
    findOne: vi.fn().mockResolvedValue({ id: 'r1', status: 'draft', lines }),
    create: vi.fn(),
    update: vi.fn(),
  };
  const values = schema.mode === 'edit' ? {} : { mode: 'create', initialValues: { status: 'draft', lines } };
  render(
    <ObjectFormContainer
      dataSource={dataSource as never}
      schema={{ type: 'object-form', objectName: 'invoice', ...values, ...schema } as never}
    />,
  );
  await waitFor(() => expect(cells('Qty')).toHaveLength(lines.length));
}
const headers = () => [...document.querySelectorAll('thead th')].map((th) => th.textContent).filter((text) => text && text !== '#');
const cells = (label: string) => [...document.querySelectorAll<HTMLInputElement>(`tbody input[aria-label="${label}"]`)];
const typeStatus = (value: string) =>
  act(async () => {
    fireEvent.change(document.querySelector('[data-field="status"] input')!, { target: { value } });
  });

const SHAPES = [
  ['a create form, the grid in customFields', IN_CUSTOM_FIELDS],
  ['an edit form, the grid inline in a section', { mode: 'edit', recordId: 'r1', ...IN_A_SECTION }],
] as const;

describe.each(SHAPES)('a grid column condition in %s', (_shape, schema) => {
  it('visibleWhen: the column comes and goes with the header', async () => {
    await open(schema);
    expect(headers()).toEqual(['Item', 'Qty', 'Reason']);
    await typeStatus('open');
    expect(headers()).toEqual(['Item', 'Shelf', 'Qty', 'Reason']);
    await typeStatus('draft');
    expect(headers()).toEqual(['Item', 'Qty', 'Reason']);
  });

  it('requiredWhen: an empty cell is marked while the header asks for it', async () => {
    await open(schema);
    const marked = () => cells('Reason').map((cell) => cell.getAttribute('aria-invalid') === 'true');
    expect(marked()).toEqual([false]);
    await typeStatus('paid');
    expect(marked()).toEqual([true]);
    await typeStatus('draft');
    expect(marked()).toEqual([false]);
  });

  it('readonlyWhen: locks a line that has an id, and not yet one that has none', async () => {
    await open(schema, [WITH_ID, WITHOUT_ID]);
    const locked = () => cells('Qty').map((cell) => cell.disabled || cell.readOnly);
    expect(locked()).toEqual([false, false]);
    await typeStatus('paid');
    expect(locked()).toEqual([true, false]);
    await typeStatus('draft');
    expect(locked()).toEqual([false, false]);
  });
});
