/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A New form asks for the `id` of an external object that declares it required,
 * and sends it (objectstack#46593). The key of a table that is not ours can be
 * an order number, which nobody but the person knows. Every other generated
 * form shows and sends no id, as before: an edit, an object of the platform's
 * own, and an external object that does not require one. An edit whose own
 * sections list the id shows it locked.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, fireEvent, act, cleanup } from '@testing-library/react';
import React from 'react';

import { registerAllFields } from '@object-ui/fields';
import { SchemaRendererContext } from '@object-ui/react';
import { ModalForm } from './ModalForm';
import { DrawerForm } from './DrawerForm';
import { ObjectForm } from './ObjectForm';
import { formWritePayload } from './writePayload';
import { createAsksForId, editKeepsId } from './requiredRecordId';

registerAllFields();
afterEach(cleanup);

type Def = Record<string, unknown>;
const ORDERS = {
  name: 'erp_orders',
  external: { remoteName: 'orders', columnMap: { order_no: 'id' } },
  fields: { id: { type: 'text', label: 'Order No', required: true } as Def, title: { type: 'text', label: 'Title' } as Def },
};
const withId = (id: Def) => ({ ...ORDERS, fields: { ...ORDERS.fields, id } });
const GROUPED = {
  ...ORDERS,
  fieldGroups: [{ key: 'main', label: 'Main' }],
  fields: { id: { ...ORDERS.fields.id, group: 'main' }, title: { ...ORDERS.fields.title, group: 'main' } },
};
const NOT_ASKED: Array<[string, any]> = [
  ['an external object that does not require it', withId({ type: 'text', label: 'Order No' })],
  ['one whose id is readonly', withId({ type: 'text', label: 'Order No', required: true, readonly: true })],
  ["an object of the platform's own, whatever it declares", { ...ORDERS, external: undefined }],
];

const makeDS = (objectSchema: unknown) => ({
  getObjectSchema: vi.fn(async () => objectSchema),
  findOne: vi.fn(async () => ({ id: 'A-1', title: 'first' })),
  find: vi.fn(async () => ({ data: [], total: 0 })),
  create: vi.fn(async (_o: string, d: Def) => ({ ...d })),
  update: vi.fn(async (_o: string, id: string, d: Def) => ({ id, ...d })),
});

const FORMS = [['the dialog', ModalForm], ['the drawer', DrawerForm], ['the page', ObjectForm]] as Array<[string, React.ComponentType<any>]>;

async function open(Form: React.ComponentType<any>, objectSchema: unknown, extra: Def = {}) {
  const ds = makeDS(objectSchema);
  render(
    <SchemaRendererContext.Provider value={{ dataSource: ds } as never}>
      <Form schema={{ type: 'object-form', objectName: 'erp_orders', mode: 'create', open: true, ...extra }} dataSource={ds} />
    </SchemaRendererContext.Provider>,
  );
  await waitFor(() => expect(input('title')).toBeTruthy());
  return ds;
}
const input = (name: string) => document.querySelector(`input[name="${name}"]`) as HTMLInputElement | null;
const type = (name: string, value: string) => act(async () => { fireEvent.change(input(name)!, { target: { value } }); });
const submit = () => act(async () => { fireEvent.submit(document.querySelector('form') as HTMLFormElement); });

describe.each(FORMS)('%s, on a create', (_, Form) => {
  it.each([['flat', ORDERS], ['in field groups', GROUPED]])('%s: asks for the key by its label, and sends it', async (_layout, objectSchema) => {
    const ds = await open(Form, objectSchema);
    expect(document.body.textContent).toContain('Order No');
    await type('title', 'made here');
    await submit();
    await waitFor(() => expect(document.body.textContent).toMatch(/Order No is required/));
    expect(ds.create).not.toHaveBeenCalled();

    await type('id', 'A-7');
    await submit();
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0]![1]).toEqual({ id: 'A-7', title: 'made here' });
  });

  it.each(NOT_ASKED)('%s: no id is shown or sent', async (_label, objectSchema) => {
    const ds = await open(Form, objectSchema);
    expect(input('id')).toBeNull();
    await type('title', 'made here');
    await submit();
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0]![1]).toEqual({ title: 'made here' });
  });

  it('an edit neither shows nor sends it', async () => {
    const ds = await open(Form, ORDERS, { mode: 'edit', recordId: 'A-1' });
    await waitFor(() => expect(input('title')!.value).toBe('first'));
    expect(input('id')).toBeNull();
    await type('title', 'second');
    await submit();
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect(ds.update.mock.calls[0]!.slice(1, 3)).toEqual(['A-1', { title: 'second' }]);
  });

  const SECTIONS = { sections: [{ label: 'Main', fields: ['id', 'title'] }] };

  it('sections that list it: a create asks for it, an edit shows it locked', async () => {
    const made = await open(Form, ORDERS, SECTIONS);
    expect(input('id')!.disabled).toBe(false);
    await type('id', 'A-7');
    await type('title', 'made here');
    await submit();
    await waitFor(() => expect(made.create).toHaveBeenCalledTimes(1));
    expect(made.create.mock.calls[0]![1]).toEqual({ id: 'A-7', title: 'made here' });
    cleanup();

    const ds = await open(Form, ORDERS, { ...SECTIONS, mode: 'edit', recordId: 'A-1' });
    await waitFor(() => expect(input('id')!.value).toBe('A-1'));
    expect(input('id')!.disabled).toBe(true);
    await type('title', 'second');
    await submit();
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect(ds.update.mock.calls[0]!.slice(1, 3)).toEqual(['A-1', { title: 'second' }]);
  });
});

describe('what a create sends', () => {
  const save = (values: Def, { objectSchema = ORDERS as unknown, form = {}, canEdit }: { objectSchema?: unknown; form?: Def; canEdit?: (f: string) => boolean } = {}) =>
    formWritePayload(values, { objectName: 'erp_orders', mode: 'create', ...form } as never, { objectSchema, canEdit, snapshot: null, createBaseline: {} } as never).writePayload;

  it('a number key as the number it is, zero included', () => {
    const numbered = withId({ type: 'number', label: 'Order No', required: true });
    expect(save({ id: 41, title: 'a' }, { objectSchema: numbered })).toEqual({ id: 41, title: 'a' });
    expect(save({ id: 0, title: 'a' }, { objectSchema: numbered })).toEqual({ id: 0, title: 'a' });
  });

  it.each([[''], [null], [undefined]])('no blank id (%j)', (id) => {
    expect(save({ id, title: 'a' })).toEqual({ title: 'a' });
  });

  it('no id the person may not write', () => {
    expect(save({ id: 'A-7', title: 'a' }, { canEdit: (f) => f !== 'id' })).toEqual({ title: 'a' });
  });

  it('the id beside fields a form defines itself', () => {
    expect(save({ id: 'A-7', note: 'b' }, { form: { customFields: [{ name: 'note', type: 'input' }] } })).toEqual({ id: 'A-7', note: 'b' });
  });

  it('and a readonly id is asked of nobody', () => {
    expect(createAsksForId(ORDERS)).toBe(true);
    expect(createAsksForId(withId({ ...ORDERS.fields.id, readonly: true }))).toBe(false);
  });

  it('and only the id of an external record is locked, on an edit alone', () => {
    const edit = { mode: 'edit', recordId: 'A-1' };
    expect(editKeepsId('id', edit, ORDERS)).toBe(true);
    expect(editKeepsId('id', { recordId: 'A-1' }, ORDERS)).toBe(true); // opened on a record without a mode
    expect(editKeepsId('title', edit, ORDERS)).toBe(false);
    expect(editKeepsId('id', { mode: 'create' }, ORDERS)).toBe(false);
    expect(editKeepsId('id', edit, { ...ORDERS, external: undefined })).toBe(false);
  });

  it('and an object that cannot be read asks for none', () => {
    expect(createAsksForId(null)).toBe(false);
    expect(createAsksForId({ external: {} })).toBe(false);
  });
});
