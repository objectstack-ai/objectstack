/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * On an edit form, the picker of a `tree` field does not list the record being
 * edited: a record is never its own parent. The step every layout draws its
 * fields through adds the filter (`gateFormFields`, `recordFormStamp.ts`).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, waitFor, cleanup, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { registerAllFields } from '@object-ui/fields';
import { SchemaRendererProvider } from '@object-ui/react';
import '@object-ui/components';
import { ObjectForm } from '../ObjectForm';
import { ModalForm } from '../ModalForm';
import { stampRecordFormFields } from '../recordFormStamp';

registerAllFields();
afterEach(cleanup);

const AREA = {
  name: 'area',
  fields: {
    name: { type: 'text', label: 'Name' },
    parent: { type: 'tree', label: 'Parent', reference: 'area' },
    twin: { type: 'lookup', label: 'Twin', reference: 'area' },
  },
};
const ROW = { id: 'a1', name: 'Floor 1', parent: null, twin: null };

function dataSource() {
  const filters: unknown[] = [];
  const ds = {
    getObjectSchema: async () => AREA,
    findOne: async () => ROW,
    find: async (_object: string, params: any) => {
      filters.push(params?.$filter);
      return { data: [], total: 0 };
    },
    create: async () => ROW,
    update: async () => ROW,
  };
  return { ds, filters };
}

async function open(field: string) {
  let trigger: HTMLElement | null = null;
  await waitFor(() => {
    trigger = document.querySelector(`[data-testid="lookup-trigger-${field}"]`);
    if (!trigger) throw new Error('form not ready');
  }, { timeout: 5000 });
  await act(async () => {
    fireEvent.click(trigger!);
  });
}

function draw(schema: Record<string, unknown>) {
  const { ds, filters } = dataSource();
  const Form: any = schema.formType === 'modal' ? ModalForm : ObjectForm;
  render(
    <SchemaRendererProvider dataSource={ds as any}>
      <Form schema={{ type: 'object-form', objectName: 'area', ...schema }} dataSource={ds} />
    </SchemaRendererProvider>,
  );
  return filters;
}

describe('the parent picker of a tree field (#43730)', () => {
  it('an edit form asks for every record but the one being edited, once', async () => {
    const filters = draw({ mode: 'edit', recordId: 'a1' });
    await open('parent');
    await waitFor(() => expect(filters.length).toBeGreaterThan(0), { timeout: 5000 });
    expect(filters).toEqual([{ id: { $ne: 'a1' } }]);
  });

  it('an authored section in a modal form asks the same', async () => {
    const filters = draw({
      mode: 'edit', recordId: 'a1', formType: 'modal', open: true,
      sections: [{ label: 'S', fields: ['name', 'parent'] }],
    });
    await open('parent');
    await waitFor(() => expect(filters.length).toBeGreaterThan(0), { timeout: 5000 });
    expect(filters).toEqual([{ id: { $ne: 'a1' } }]);
  });

  it('a create form has no record to leave out', async () => {
    const filters = draw({ mode: 'create' });
    await open('parent');
    await waitFor(() => expect(filters.length).toBeGreaterThan(0), { timeout: 5000 });
    expect(filters).toEqual([undefined]);
  });

  it('a plain lookup to the same object still offers the record itself', async () => {
    const filters = draw({ mode: 'edit', recordId: 'a1' });
    await open('twin');
    await waitFor(() => expect(filters.length).toBeGreaterThan(0), { timeout: 5000 });
    expect(filters).toEqual([undefined]);
  });
});

describe('stampRecordFormFields on a tree field', () => {
  const own = { field: 'id', operator: 'ne', value: 'a1' };

  it('adds to the filters the field declares, on both faces, and leaves the input alone', () => {
    const declared = { field: 'active', operator: 'eq', value: true };
    const field = { name: 'parent', type: 'field:lookup', field: { type: 'tree', reference: 'area', lookupFilters: [declared] } };
    const [out] = stampRecordFormFields([field], AREA.fields, 'a1')!;
    expect((out as any).field.lookupFilters).toEqual([declared, own]);
    expect(field.field.lookupFilters).toEqual([declared]);
  });

  it('adds nothing while the record has no id', () => {
    const field = { name: 'parent', type: 'field:lookup', field: { type: 'tree', reference: 'area' } };
    for (const id of [undefined, null, '']) expect(stampRecordFormFields([field], AREA.fields, id)![0]).toBe(field);
  });
});
