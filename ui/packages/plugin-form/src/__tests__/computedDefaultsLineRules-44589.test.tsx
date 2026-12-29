/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A new line and what its person may set (objectstack#44589): the server
 * refuses a whole save for one key the person may not set, whatever its value,
 * so the form never sends a computed default for one. The line still holds it,
 * as it holds a fixed one, so the totals count what the server will store
 * (objectstack#45672). And one blank test: the line a save skips is the line no
 * total counts.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, render, waitFor, fireEvent, cleanup, screen } from '@testing-library/react';
import React from 'react';
import { LocalizationProvider } from '@object-ui/i18n';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { RecordContextProvider, SchemaRendererProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { LineItemsPanel } from '../LineItemsPanel';
import { MasterDetailForm } from '../MasterDetailForm';
import {
  RecordBodyTableEditor,
  RecordEditSessionContext,
  buildRecordEditBatch,
  type BodyTableEditHandle,
  type RecordEditSession,
} from '../RecordBodyTableEditor';

registerAllFields();

const cel = (source: string) => ({ dialect: 'cel', source });
const FULL = { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true };
const QUOTE = { name: 'quote', fields: { title: { type: 'text', label: 'Title' }, total: { type: 'number', label: 'Total' } } };
const LINE = {
  name: 'quote_line',
  fields: {
    name: { type: 'text', label: 'Name' },
    days: { type: 'number', label: 'Days' },
    code: { type: 'text', label: 'Code', defaultValue: cel("'L-' + string(1)") },
    price: { type: 'number', label: 'Price', defaultValue: cel('40 + 2') },
    quote: { type: 'master_detail', label: 'Quote', reference: 'quote' },
  },
};
const NAME = { name: 'name', label: 'Name', type: 'text' };
const CODE = { name: 'code', label: 'Code', type: 'text' };
const PRICE = { name: 'price', label: 'Price', type: 'number' };

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const cell = (row: number, col: number) => document.querySelector(`[data-cell="${row}-${col}"]`) as HTMLInputElement | null;
const editor = () => document.querySelector('[data-testid="md-row-form"]') as HTMLElement | null;
/** Closes the open line without applying what was typed. */
const dropLine = () => { fireEvent.click(screen.getByTestId('md-row-cancel')); };
const edited = (name: string) => editor()?.querySelector(`[data-field="${name}"] input`) as HTMLInputElement | null;

const permitted = (children: React.ReactElement, fields: Record<string, { readable: boolean; editable: boolean }>, lineGrant: object = FULL) => {
  const answer: MePermissionsAuthenticatedResponse = {
    authenticated: true, userId: 'u1', tenantId: null, hasAnyQueue: false, objectsUsingQueues: [],
    positions: ['member'], permissionSets: ['member'],
    objects: { quote: FULL as never, quote_line: lineGrant as never },
    fields,
  };
  const fetcher = vi.fn(async () => new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } }));
  return (
    <LocalizationProvider value={{ locale: 'en-US', timezone: 'UTC' } as any}>
      <MePermissionsProvider fetcher={fetcher as never}>{children}</MePermissionsProvider>
    </LocalizationProvider>
  );
};

interface Mounted {
  lineGrant?: object;
  stored?: object[];
  /** The line object's schema is answered once this settles. */
  lineSchemaAfter?: Promise<void>;
}
const mount = (detail: Record<string, unknown>, fields: Record<string, { readable: boolean; editable: boolean }> = {}, line: object = LINE, { lineGrant, stored, lineSchemaAfter }: Mounted = {}) => {
  const batchTransaction = vi.fn(async (_ops: any[]) => ({ results: [{ id: 'q1' }, { id: stored ? 'l2' : 'l1' }] }));
  const ds: any = {
    getObjectSchema: vi.fn(async (name: string) => {
      if (name !== 'quote_line') return QUOTE;
      await lineSchemaAfter;
      return line;
    }),
    find: vi.fn(async () => ({ data: (stored ?? []).map((row) => ({ ...row })) })),
    findOne: vi.fn(async () => (stored ? { id: 'q1', title: 'First' } : null)),
    create: vi.fn(async () => ({ id: 'q1' })),
    update: vi.fn(),
    batchTransaction,
    onMutation: () => () => {},
  };
  render(permitted(
    <MasterDetailForm
      schema={{
        objectName: 'quote', ...(stored ? { mode: 'edit', recordId: 'q1' } : { mode: 'create' }), fields: ['title'],
        details: [{ childObject: 'quote_line', relationshipField: 'quote', ...detail }],
        onSuccess: vi.fn(),
      } as any}
      dataSource={ds}
    />, fields, lineGrant));
  const save = async () => {
    fireEvent.click(screen.getByTestId('md-form-submit'));
    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
    return batchTransaction.mock.calls[0][0] as Array<{ object: string; data: Record<string, unknown> }>;
  };
  return { save, batchTransaction };
};
const LOCKED = { 'quote_line.code': { readable: true, editable: false } };
const addLine = async () => fireEvent.click(await screen.findByTestId('line-items-add'));
/** Add on the page as drawn before the line object's schema, in the one commit that schema lands in (objectstack#46101). */
const addAsItLands = async (answer: () => void) => {
  const add = await screen.findByTestId('line-items-add');
  await act(async () => {
    answer();
    for (let i = 0; i < 20; i++) await Promise.resolve();
    add.click();
  });
};

describe('a computed default of a field the person may read but not set', () => {
  it('is not sent for a line entered in its full form', async () => {
    const { save } = mount({ inlineMode: 'form', columns: [NAME, CODE, PRICE], formFields: ['name', 'code', 'price'] }, LOCKED);
    await addLine();
    await waitFor(() => expect(edited('price')?.value).toBe('42'));
    fireEvent.change(edited('name')!, { target: { value: 'Bolts' } });
    fireEvent.submit(editor()!.querySelector('form')!);
    await waitFor(() => expect(editor()).toBeNull());
    const [, line] = await save();
    expect(line.data).toMatchObject({ name: 'Bolts', price: 42 });
    expect(line.data).not.toHaveProperty('code');
  });

  it('is not sent for a grid column behind the column chooser', async () => {
    const { save } = mount({ columns: [NAME, PRICE, { ...CODE, defaultHidden: true }] }, LOCKED);
    await addLine();
    await waitFor(() => expect(cell(0, 1)?.value).toBe('42'));
    fireEvent.change(cell(0, 0)!, { target: { value: 'Bolts' } });
    const [, line] = await save();
    expect(line.data).toMatchObject({ name: 'Bolts', price: 42 });
    expect(line.data).not.toHaveProperty('code');
  });

  it('CONTROL: is sent for a person who may set it', async () => {
    const { save } = mount({ inlineMode: 'form', columns: [NAME, CODE, PRICE], formFields: ['name', 'code', 'price'] });
    await addLine();
    await waitFor(() => expect(edited('code')?.value).toBe('L-1'));
    fireEvent.change(edited('name')!, { target: { value: 'Bolts' } });
    fireEvent.submit(editor()!.querySelector('form')!);
    await waitFor(() => expect(editor()).toBeNull());
    expect((await save())[1].data).toMatchObject({ code: 'L-1' });
  });

  it('is shown on a new line of the record page, and not sent', async () => {
    let handle: BodyTableEditHandle | null = null;
    const session: RecordEditSession = { register: (h) => { handle = h; return () => {}; }, reportDirty: vi.fn(), saving: false };
    const ds = { getObjectSchema: vi.fn(async () => LINE), find: vi.fn(async () => ({ data: [] })), onMutation: () => () => {} };
    render(permitted(
      <RecordContextProvider objectName="quote" recordId="q1" dataSource={ds as never}>
        <RecordEditSessionContext.Provider value={session}>
          <RecordBodyTableEditor objectName="quote_line" relationshipField="quote" />
        </RecordEditSessionContext.Provider>
      </RecordContextProvider>, LOCKED));
    const snapshot = () => (handle as BodyTableEditHandle | null)?.snapshot();
    await addLine();
    await waitFor(() => expect(snapshot()?.rows[0]).toMatchObject({ price: 42, code: 'L-1' }));
    const { ops } = buildRecordEditBatch('quote', 'q1', { title: 'x' }, [{ id: 't', ...snapshot()! }]);
    expect(JSON.stringify(ops)).not.toContain('L-1');
  });
});

describe('the line editor and a cell it does not draw', () => {
  it('keeps the cell', async () => {
    mount({ initialRows: 1, columns: [NAME, CODE, PRICE], formFields: ['name', 'days', 'price'] });
    await waitFor(() => expect(cell(0, 1)?.value).toBe('L-1'));
    fireEvent.click(document.querySelector('[data-testid^="line-items-expand"]')!);
    await waitFor(() => expect(edited('price')?.value).toBe('42'));
    fireEvent.change(edited('name')!, { target: { value: 'Bolts' } });
    fireEvent.submit(editor()!.querySelector('form')!);
    await waitFor(() => expect(editor()).toBeNull());
    expect(cell(0, 1)?.value).toBe('L-1');
  });

  const priced = (extra: object, object: object = {}) => ({ ...LINE, ...object, fields: { ...LINE.fields, price: { ...LINE.fields.price, ...extra } } });
  const FULL_FORM = { inlineMode: 'form', columns: [NAME, PRICE], amountField: 'price', totalField: 'total' };
  const apply = async () => {
    fireEvent.change(edited('name')!, { target: { value: 'Bolts' } });
    fireEvent.submit(editor()!.querySelector('form')!);
    await waitFor(() => expect(editor()).toBeNull());
  };

  it.each<[string, object, object?]>([
    ['locked by uiReadonly', priced({ uiReadonly: true })],
    ['readonly', priced({ readonly: true })],
    ['hidden by its object', priced({ hidden: true })],
    ['hidden by its rule', priced({ visibleWhen: cel('record.days == 99') })],
    ['in a closed group', priced({ group: 'pricing' }, { fieldGroups: [{ key: 'pricing', label: 'Pricing', collapse: 'collapsed' }] }), {}],
  ])('keeps the cell of a field %s, and the total counts it', async (_name, line, layout = { formFields: ['name', 'days', 'price'] }) => {
    const { save } = mount({ ...FULL_FORM, ...layout }, {}, line);
    await addLine();
    await waitFor(() => expect(edited('name')).not.toBeNull());
    await apply();
    const [quote, sent] = await save();
    expect(quote.data).toMatchObject({ total: 42 });
    expect(sent.data).toMatchObject({ name: 'Bolts' });
  });

  it('CONTROL: a cell the person emptied in it is empty', async () => {
    const { save } = mount({ ...FULL_FORM, formFields: ['name', 'price'] });
    await addLine();
    await waitFor(() => expect(edited('price')?.value).toBe('42'));
    fireEvent.change(edited('price')!, { target: { value: '' } });
    await apply();
    const [quote, sent] = await save();
    expect(quote.data).toMatchObject({ total: 0 });
    expect(sent.data.price ?? null).toBeNull();
  });
});

describe('a line that holds only what the form filled', () => {
  const total = { name: 'total', label: 'Line total', type: 'number', computed: true, expr: 'price * 2' };

  it.each([
    ['its own amount', 'price'],
    ['a column computed from it', 'total'],
  ])('counts in no total and is not written: %s', async (_name, amountField) => {
    const { save } = mount({ columns: [NAME, PRICE, total], amountField, totalField: 'total' });
    await addLine();
    await waitFor(() => expect(cell(0, 1)?.value).toBe('42'));
    fireEvent.change(cell(0, 0)!, { target: { value: 'Bolts' } });
    fireEvent.change(cell(0, 0)!, { target: { value: '' } });
    const ops = await save();
    expect(ops).toHaveLength(1);
    expect(ops[0].data).toMatchObject({ total: 0 });
  });

  it('CONTROL: a named line counts and is written', async () => {
    const { save } = mount({ columns: [NAME, PRICE, total], amountField: 'total', totalField: 'total' });
    await addLine();
    await waitFor(() => expect(cell(0, 1)?.value).toBe('42'));
    fireEvent.change(cell(0, 0)!, { target: { value: 'Bolts' } });
    const ops = await save();
    expect(ops).toHaveLength(2);
    expect(ops[0].data).toMatchObject({ total: 84 });
  });
});

describe('the full form of a line and the right it asks', () => {
  const ADD_ONLY = { ...FULL, allowEdit: false };
  const EDIT_ONLY = { ...FULL, allowCreate: false };
  const DETAIL = { columns: [NAME, PRICE], formFields: ['name', 'days', 'price'] };
  const STORED = [{ id: 'l1', name: 'Stored', days: 1, price: 5, quote: 'q1' }];
  const open = async (at: number) => {
    await waitFor(() => expect(screen.getByTestId(`line-items-expand-${at}`)).toBeTruthy());
    fireEvent.click(screen.getByTestId(`line-items-expand-${at}`));
    await waitFor(() => expect(edited('days')).toBeTruthy());
  };

  it.each([['grid', {}], ['form', { inlineMode: 'form' }]])('a new line asks the create right (%s)', async (kind, mode) => {
    const { save } = mount({ ...DETAIL, ...mode }, {}, LINE, { lineGrant: ADD_ONLY });
    await addLine();
    if (kind === 'grid') await open(0);
    await waitFor(() => expect(edited('days')).toBeTruthy());
    expect([edited('name')!.disabled, edited('days')!.disabled]).toEqual([false, false]);
    fireEvent.change(edited('name')!, { target: { value: 'Bolts' } });
    fireEvent.change(edited('days')!, { target: { value: '3' } });
    fireEvent.submit(editor()!.querySelector('form')!);
    await waitFor(() => expect(editor()).toBeNull());
    expect((await save())[1].data).toMatchObject({ name: 'Bolts', days: 3 });
  });

  it('a stored line asks the edit right, beside a new one that takes values', async () => {
    mount(DETAIL, {}, LINE, { lineGrant: ADD_ONLY, stored: STORED });
    await open(0);
    expect(edited('days')!.disabled).toBe(true);
    await addLine();
    await open(1);
    await waitFor(() => expect(edited('days')!.disabled).toBe(false));
  });

  it('CONTROL: a person who may edit and not add changes a stored line in it', async () => {
    mount(DETAIL, {}, LINE, { lineGrant: EDIT_ONLY, stored: STORED });
    await open(0);
    expect(edited('days')!.disabled).toBe(false);
  });
});

describe('a line added through its full form starts on the default of a field the person may not set', () => {
  const FEE = { ...LINE, fields: { ...LINE.fields, price: { type: 'number', label: 'Price', defaultValue: 42 } } };
  const DETAIL = { inlineMode: 'form', columns: [NAME, PRICE], formFields: ['name', 'price'], amountField: 'price', totalField: 'total' };
  const PRICE_LOCKED = { 'quote_line.price': { readable: true, editable: false } };
  const footer = () => screen.getByTestId('line-items-total').textContent;

  it.each([['may not', PRICE_LOCKED], ['may', {}]])('the total counts it once the form is applied (a person who %s set it)', async (_who, fields) => {
    const { save } = mount(DETAIL, fields, FEE);
    await addLine();
    await waitFor(() => expect(edited('price')?.value).toBe('42'));
    // Not applied yet: no line, so nothing to add.
    expect(footer()).toBe('0');
    fireEvent.change(edited('name')!, { target: { value: 'Bolts' } });
    fireEvent.submit(editor()!.querySelector('form')!);
    await waitFor(() => expect(editor()).toBeNull());
    expect(footer()).toBe('42');
    const [quote, line] = await save();
    expect(quote.data).toMatchObject({ total: 42 });
    expect('price' in line.data).toBe(Object.keys(fields).length === 0);
  });

  it('also when it was added before the schema of the line object was read', async () => {
    let answer = () => {};
    const { save } = mount(DETAIL, PRICE_LOCKED, FEE, { lineSchemaAfter: new Promise<void>((resolve) => { answer = resolve; }) });
    await addLine();
    answer();
    await waitFor(() => expect(edited('price')?.value).toBe('42'));
    fireEvent.change(edited('name')!, { target: { value: 'Bolts' } });
    fireEvent.submit(editor()!.querySelector('form')!);
    await waitFor(() => expect(editor()).toBeNull());
    expect(footer()).toBe('42');
    expect((await save())[0].data).toMatchObject({ total: 42 });
  });

  it('also when it was added in the moment that schema lands, before the page is drawn with it', async () => {
    let answer = () => {};
    const { save } = mount(DETAIL, PRICE_LOCKED, FEE, { lineSchemaAfter: new Promise<void>((resolve) => { answer = resolve; }) });
    await addAsItLands(() => answer());
    await waitFor(() => expect(edited('price')?.value).toBe('42'));
    fireEvent.change(edited('name')!, { target: { value: 'Bolts' } });
    fireEvent.submit(editor()!.querySelector('form')!);
    await waitFor(() => expect(editor()).toBeNull());
    expect(footer()).toBe('42');
    expect((await save())[0].data).toMatchObject({ total: 42 });
  });

  it('CONTROL: a line whose form was never applied is not written', async () => {
    const { save } = mount(DETAIL, {}, FEE);
    await addLine();
    await waitFor(() => expect(edited('price')?.value).toBe('42'));
    expect(await save()).toHaveLength(1);
  });
});

describe('a line the grid adds before the schema of the line object is read (objectstack#45891)', () => {
  const PRICED = { ...LINE, fields: { ...LINE.fields, price: { type: 'number', label: 'Price', defaultValue: 42 }, amount: { type: 'number', label: 'Amount' } } };
  const AMOUNT = { name: 'amount', label: 'Amount', type: 'number', computed: true, expr: 'days * price' };
  const DETAIL = { columns: [NAME, { name: 'days', label: 'Days', type: 'number' }, PRICE, AMOUNT], amountField: 'amount', totalField: 'total' };
  const PRICE_LOCKED = { 'quote_line.price': { readable: true, editable: false } };
  const enter = (col: number, value: string) => fireEvent.change(cell(0, col)!, { target: { value } });
  const start = async (fields = {}, detail: Record<string, unknown> = DETAIL) => {
    let answer = () => {};
    const { save } = mount(detail, fields, PRICED, { lineSchemaAfter: new Promise<void>((resolve) => { answer = resolve; }) });
    await addLine();
    expect(cell(0, 2)?.value).toBe('');
    return { save, answer: () => answer() };
  };

  it.each<[string, object, Record<string, unknown>?]>([
    ['may not set it', PRICE_LOCKED],
    ['may set it', {}],
    ['may not set it, columns by name alone', PRICE_LOCKED, { ...DETAIL, columns: [{ name: 'name' }, { name: 'days' }, { name: 'price' }, AMOUNT] }],
  ])('gets its fixed default, and the total counts it: a person who %s', async (_who, fields, detail) => {
    const { save, answer } = await start(fields, detail);
    answer();
    await waitFor(() => expect(cell(0, 2)?.value).toBe('42'));
    enter(1, '3');
    const [quote, line] = await save();
    expect(quote.data).toMatchObject({ total: 126 });
    expect(line.data).toMatchObject({ days: 3, amount: 126 });
    expect('price' in line.data).toBe(Object.keys(fields).length === 0);
  });

  it('also when the person typed in it meanwhile: what they typed stays, the empty cell is filled', async () => {
    const { save, answer } = await start(PRICE_LOCKED);
    enter(0, 'Bolts');
    enter(1, '3');
    answer();
    await waitFor(() => expect(cell(0, 2)?.value).toBe('42'));
    const [quote, line] = await save();
    expect(quote.data).toMatchObject({ total: 126 });
    expect(line.data).toMatchObject({ name: 'Bolts', days: 3, amount: 126 });
  });

  it('also when it was added in the moment that schema lands, and a line added after it starts on the default once', async () => {
    let answer = () => {};
    const { save } = mount(DETAIL, {}, PRICED, { lineSchemaAfter: new Promise<void>((resolve) => { answer = resolve; }) });
    await addAsItLands(() => answer());
    await waitFor(() => expect(cell(0, 2)?.value).toBe('42'));
    enter(1, '3');
    await addLine();
    fireEvent.change(cell(1, 2)!, { target: { value: '' } });
    fireEvent.change(cell(1, 1)!, { target: { value: '2' } });
    expect(cell(1, 2)?.value).toBe('');
    const [quote, line] = await save();
    expect(quote.data).toMatchObject({ total: 126 });
    expect(line.data).toMatchObject({ days: 3, price: 42, amount: 126 });
  });

  it('CONTROL: a value typed over the default stays', async () => {
    const { save, answer } = await start({}, { ...DETAIL, columns: [...DETAIL.columns, CODE] });
    enter(2, '5');
    answer();
    // The schema's computed default says that it has answered.
    await waitFor(() => expect(cell(0, 4)?.value).toBe('L-1'));
    enter(1, '3');
    const [quote, line] = await save();
    expect(quote.data).toMatchObject({ total: 15 });
    expect(line.data).toMatchObject({ price: 5 });
  });

  it('CONTROL: a line nobody typed in is not written and counts in no total', async () => {
    const { save, answer } = await start();
    answer();
    await waitFor(() => expect(cell(0, 2)?.value).toBe('42'));
    const ops = await save();
    expect(ops).toHaveLength(1);
    expect(ops[0].data).toMatchObject({ total: 0 });
  });
});

describe('a document saved while the full form of a new line is open', () => {
  const FIELDS = ['name', 'days', 'price'];
  const STORED = [{ id: 'l1', name: 'Stored', days: 1, price: 5, quote: 'q1' }];
  const type = (name: string, value: string) => fireEvent.change(edited(name)!, { target: { value } });
  const open = async (at: number) => {
    fireEvent.click(await screen.findByTestId(`line-items-expand-${at}`));
    await waitFor(() => expect(edited('name')).toBeTruthy());
  };
  const button = () => screen.getByTestId('md-form-submit') as HTMLButtonElement;
  const titled = (value: string) => fireEvent.change(document.querySelector('input[name="title"]')!, { target: { value } });
  const start = (detail: Record<string, unknown>, stored: object[] | null = STORED) => {
    const batch = mount({ columns: [NAME, PRICE], formFields: FIELDS, ...detail }, {}, LINE, { stored: stored ?? undefined }).batchTransaction;
    const save = async (nth: number) => {
      await waitFor(() => expect(button().disabled).toBe(false));
      // The header has a change of its own, so there is always something to save.
      titled(`Title ${nth}`);
      fireEvent.click(button());
      await waitFor(() => expect(batch).toHaveBeenCalledTimes(nth));
      await waitFor(() => expect(button().disabled).toBe(false));
      return (batch.mock.calls[nth - 1][0] as Array<{ object: string; data: Record<string, unknown> }>).filter((op) => op.object === 'quote_line');
    };
    const apply = async () => {
      fireEvent.submit(editor()!.querySelector('form')!);
      await waitFor(() => expect(editor()).toBeNull());
    };
    return { batch, save, apply };
  };
  const held = () => screen.queryByTestId('md-open-line-hold')?.textContent ?? '';

  it('keeps the line, and Apply still puts what is typed on it', async () => {
    const { save, apply } = start({ inlineMode: 'form' });
    await screen.findByTestId('line-items-expand-0');
    await addLine();
    await waitFor(() => expect(edited('name')).toBeTruthy());
    // Nothing is typed there yet, so it holds no save.
    expect(await save(1)).toEqual([]);
    expect(held()).toBe('');
    type('name', 'Bolts');
    await apply();
    expect((await save(2)).map((op) => op.data.name)).toEqual(['Bolts']);
  });

  it('applies to its own line, with an untouched one above it and one below', async () => {
    const { save, apply } = start({});
    await screen.findByTestId('line-items-expand-0');
    await addLine();
    await addLine();
    await addLine();
    await open(2);
    expect(await save(1)).toEqual([]);
    type('name', 'Bolts');
    await apply();
    expect([0, 1, 2, 3].map((row) => cell(row, 0)?.value)).toEqual(['Stored', '', 'Bolts', '']);
    expect((await save(2)).map((op) => op.data.name)).toEqual(['Bolts']);
  });

  describe('with changes that are not applied (objectstack#45671)', () => {
    /** Press Save twice over: the button, and an Enter in the header. */
    const pressSave = async () => {
      titled('Title 1');
      fireEvent.click(button());
      await waitFor(() => expect(held()).toMatch(/Apply.*Cancel/));
      fireEvent.submit(document.querySelector('input[name="title"]')!.closest('form')!);
      await waitFor(() => expect(button().disabled).toBe(false));
    };

    it('a stored document: a line applied, opened again and changed keeps the change', async () => {
      const { batch, save, apply } = start({ inlineMode: 'form' });
      await screen.findByTestId('line-items-expand-0');
      await addLine();
      await waitFor(() => expect(edited('name')).toBeTruthy());
      type('name', 'Bolts');
      await apply();
      await open(1);
      type('name', 'Long bolts');
      await pressSave();
      expect(batch).not.toHaveBeenCalled();
      expect(edited('name')!.value).toBe('Long bolts');
      await apply();
      expect(held()).toBe('');
      expect((await save(1)).map((op) => op.data.name)).toEqual(['Long bolts']);
    });

    it('a new document: the line typed in its full form is still there to apply', async () => {
      const { batch, save, apply } = start({ inlineMode: 'form' }, null);
      await addLine();
      await waitFor(() => expect(edited('name')).toBeTruthy());
      type('name', 'Bolts');
      await pressSave();
      expect(batch).not.toHaveBeenCalled();
      expect(edited('name')!.value).toBe('Bolts');
      await apply();
      expect((await save(1)).map((op) => op.data.name)).toEqual(['Bolts']);
    });

    it('Cancel in the open line, and taking the change back, both free the save', async () => {
      const { save } = start({ inlineMode: 'form' });
      await open(0);
      type('name', 'Other');
      await pressSave();
      type('name', 'Stored');
      await waitFor(() => expect(held()).toBe(''));
      type('name', 'Other');
      // Only a press of Save says it.
      expect(held()).toBe('');
      dropLine();
      await waitFor(() => expect(editor()).toBeNull());
      expect(await save(1)).toEqual([]);
    });

    it('another line, and Add, wait for it too, and an open line nobody changed gives way', async () => {
      const { save, apply } = start({ inlineMode: 'form' }, [...STORED, { ...STORED[0], id: 'l2', name: 'Second' }]);
      await open(0);
      type('name', 'Other');
      fireEvent.click(screen.getByTestId('line-items-expand-1'));
      await waitFor(() => expect(held()).toMatch(/Apply.*Cancel/));
      await addLine();
      expect(edited('name')!.value).toBe('Other');
      expect(screen.queryByTestId('line-items-expand-2')).toBeNull();
      await apply();
      expect(held()).toBe('');
      await open(0);
      fireEvent.click(screen.getByTestId('line-items-expand-1'));
      await waitFor(() => expect(edited('name')!.value).toBe('Second'));
      expect((await save(1)).map((op) => op.data)).toEqual([{ name: 'Other' }]);
    });

    it('a new document saved with an untouched open line closes it: its line is gone', async () => {
      const { save } = start({ inlineMode: 'form' }, null);
      await addLine();
      await waitFor(() => expect(edited('name')).toBeTruthy());
      await save(1);
      await waitFor(() => expect(editor()).toBeNull());
    });
  });
});

describe.each([
  ['', LINE],
  [', in a collection that numbers its lines', { ...LINE, fields: { ...LINE.fields, position: { type: 'number', label: 'Position' } } }],
])('the open full form keeps its line (objectstack#45671)%s', (_label, line) => {
  const at = (n: number, name: string) => ({ id: `l${n}`, position: n - 1, name, days: n, price: n, quote: 'q1' });
  const start = (inlineMode: 'form' | 'grid' = 'form') =>
    mount({ inlineMode, columns: [{ name: 'name' }, { name: 'price' }], formFields: ['name', 'days', 'price'] }, {}, line, { stored: [at(1, 'One'), at(2, 'Two'), at(3, 'Three')] });
  const openAt = async (row: number, name: string) => {
    fireEvent.click(await screen.findByTestId(`line-items-expand-${row}`));
    await waitFor(() => expect(edited('name')?.value).toBe(name));
  };
  const remove = (row: number) => fireEvent.click(screen.getByTestId(`line-items-remove-${row}`));
  const type = (value: string) => fireEvent.change(edited('name')!, { target: { value } });
  const submit = async () => {
    fireEvent.submit(editor()!.querySelector('form')!);
    await waitFor(() => expect(editor()).toBeNull());
  };
  const names = () => [...document.querySelectorAll('[data-testid^="line-items-expand-"]')].map((b) => b.closest('tr')!.textContent!.match(/[A-Z][a-z]+/)?.[0]);

  it('Apply lands on it after an earlier line is removed', async () => {
    const { save } = start();
    await openAt(1, 'Two');
    type('Second');
    remove(0);
    await waitFor(() => expect(names()).toEqual(['Two', 'Three']));
    expect(edited('name')!.value).toBe('Second');
    await submit();
    expect(names()).toEqual(['Second', 'Three']);
    const ops = (await save()) as Array<{ object: string; action: string; id?: string; data?: Record<string, unknown> }>;
    expect(ops.filter((op) => op.action === 'delete').map((op) => op.id)).toEqual(['l1']);
    expect(ops.find((op) => op.id === 'l2')?.data).toMatchObject({ name: 'Second', ...('position' in line.fields ? { position: 0 } : {}) });
    expect(ops.find((op) => op.id === 'l3')?.data?.name).toBeUndefined();
  });

  it('Apply lands on it after it is moved', async () => {
    start('grid');
    const cells = () => [0, 1, 2].map((row) => cell(row, 0)?.value);
    await openAt(1, 'Two');
    type('Second');
    fireEvent.dragStart(screen.getByTestId('line-items-drag-1'));
    fireEvent.drop(screen.getByTestId('line-items-drag-2').closest('tr')!);
    await waitFor(() => expect(cells()).toEqual(['One', 'Three', 'Two']));
    expect(edited('name')!.value).toBe('Second');
    await submit();
    expect(cells()).toEqual(['One', 'Three', 'Second']);
  });

  it('Cancel of a line just added takes that one out', async () => {
    start();
    await screen.findByTestId('line-items-expand-2');
    await addLine();
    await waitFor(() => expect(edited('name')).toBeTruthy());
    type('Fourth');
    remove(0);
    await waitFor(() => expect(names().slice(0, 2)).toEqual(['Two', 'Three']));
    expect(edited('name')!.value).toBe('Fourth');
    dropLine();
    await waitFor(() => expect(editor()).toBeNull());
    expect(names()).toEqual(['Two', 'Three']);
  });

  it('closes with it, and holds no save after that', async () => {
    const { save } = start();
    await openAt(1, 'Two');
    type('Second');
    remove(1);
    await waitFor(() => expect(editor()).toBeNull());
    const ops = (await save()) as Array<{ action?: string; id?: string }>;
    expect(ops.filter((op) => op.action === 'delete').map((op) => op.id)).toEqual(['l2']);
  });
});

describe('the open full form of a line among like lines, and beside its own cells (objectstack#45941)', () => {
  const NUMBERED = { ...LINE, fields: { ...LINE.fields, position: { type: 'number', label: 'Position' } } };
  const detail = { inlineMode: 'grid', columns: [{ name: 'name' }, { name: 'price' }], formFields: ['name', 'days', 'price'] };
  const type = (name: string, value: string) => fireEvent.change(edited(name)!, { target: { value } });
  const typeCell = (row: number, col: number, value: string) => {
    fireEvent.change(cell(row, col)!, { target: { value } });
    fireEvent.blur(cell(row, col)!);
  };
  const open = async (row: number) => {
    fireEvent.click(await screen.findByTestId(`line-items-expand-${row}`));
    await waitFor(() => expect(edited('name')).toBeTruthy());
  };
  const apply = async () => {
    fireEvent.submit(editor()!.querySelector('form')!);
    await waitFor(() => expect(editor()).toBeNull());
  };
  const move = (from: number, to: number) => {
    fireEvent.dragStart(screen.getByTestId(`line-items-drag-${from}`));
    fireEvent.drop(screen.getByTestId(`line-items-drag-${to}`).closest('tr')!);
  };
  const names = () => [0, 1, 2].map((row) => cell(row, 0)?.value).filter((name) => name !== undefined);

  describe('two unsaved lines alike in every cell', () => {
    const twins = async () => {
      mount(detail, {}, NUMBERED);
      await addLine();
      fireEvent.click(await screen.findByTestId('line-items-duplicate-0'));
      await open(1);
      type('name', 'Typed');
    };

    it('the open one removed closes its form', async () => {
      await twins();
      fireEvent.click(screen.getByTestId('line-items-remove-1'));
      await waitFor(() => expect(names()).toEqual(['']));
      expect(editor()).toBeNull();
    });

    it('the other one removed leaves it open', async () => {
      await twins();
      fireEvent.click(screen.getByTestId('line-items-remove-0'));
      await waitFor(() => expect(names()).toEqual(['']));
      expect(edited('name')!.value).toBe('Typed');
    });

    it('the open one moved past the other takes its form along', async () => {
      await twins();
      move(1, 0);
      await apply();
      expect(names()).toEqual(['Typed', '']);
    });

    it('a copy made of the open line is another line, also above it', async () => {
      mount(detail, {}, NUMBERED);
      await addLine();
      await open(0);
      type('name', 'Typed');
      fireEvent.click(screen.getByTestId('line-items-duplicate-0'));
      await waitFor(() => expect(names()).toEqual(['', '']));
      move(1, 0);
      await apply();
      expect(names()).toEqual(['', 'Typed']);
    });
  });

  describe('a cell of the open line edited in the grid', () => {
    const start = () => mount(detail, {}, LINE, { stored: [{ id: 'l1', name: 'One', days: 1, price: 5, quote: 'q1' }] });
    const saved = async (batch: ReturnType<typeof start>['batchTransaction']) => {
      fireEvent.click(screen.getByTestId('md-form-submit'));
      await waitFor(() => expect(batch).toHaveBeenCalledTimes(1));
      return (batch.mock.calls[0][0] as Array<{ object: string; data: Record<string, unknown> }>).find((op) => op.object === 'quote_line')?.data;
    };

    it('shows there, and what was typed stays, holds the save and is applied', async () => {
      const { batchTransaction } = start();
      await open(0);
      type('days', '8');
      typeCell(0, 1, '9');
      await waitFor(() => expect(edited('price')!.value).toBe('9'));
      expect(edited('days')!.value).toBe('8');
      fireEvent.click(screen.getByTestId('md-form-submit'));
      await waitFor(() => expect(screen.queryByTestId('md-open-line-hold')).toBeTruthy());
      expect(batchTransaction).not.toHaveBeenCalled();
      await apply();
      await waitFor(() => expect((screen.getByTestId('md-form-submit') as HTMLButtonElement).disabled).toBe(false));
      expect(await saved(batchTransaction)).toEqual({ days: 8, price: 9 });
    });

    it('gives way to another value typed for the same field', async () => {
      start();
      await open(0);
      type('price', '7');
      typeCell(0, 1, '9');
      await waitFor(() => expect(cell(0, 1)!.value).toBe('9'));
      expect(edited('price')!.value).toBe('7');
      await apply();
      expect(cell(0, 1)!.value).toBe('7');
    });

    it('CONTROL: a form nobody changed, or changed to that very value, holds nothing', async () => {
      const { batchTransaction } = start();
      await open(0);
      typeCell(0, 0, 'First');
      await waitFor(() => expect(edited('name')!.value).toBe('First'));
      type('price', '9');
      typeCell(0, 1, '9');
      await waitFor(() => expect(cell(0, 1)!.value).toBe('9'));
      expect(await saved(batchTransaction)).toEqual({ name: 'First', price: 9 });
    });

    it('a new line: a default emptied in the form stays empty', async () => {
      mount(detail);
      await addLine();
      await open(0);
      await waitFor(() => expect(edited('price')!.value).toBe('42'));
      type('price', '');
      typeCell(0, 0, 'Bolts');
      await waitFor(() => expect(edited('name')!.value).toBe('Bolts'));
      expect(edited('price')!.value).toBe('');
      await apply();
      expect(cell(0, 1)!.value).toBe('');
    });
  });
});

describe('an amount built on a computed default the person may not set (objectstack#45672)', () => {
  const FEE_LINE = {
    ...LINE,
    fields: {
      ...LINE.fields,
      fee: { type: 'number', label: 'Fee', defaultValue: cel('record.days * 5') },
      amount: { type: 'number', label: 'Amount' },
    },
  };
  const DAYS = { name: 'days', label: 'Days', type: 'number' };
  const FEE = { name: 'fee', label: 'Fee', type: 'number' };
  const AMOUNT = { name: 'amount', label: 'Amount', type: 'number', computed: true, expr: 'days * 40 + fee' };
  const DETAIL = { columns: [NAME, DAYS, FEE, AMOUNT], amountField: 'amount', totalField: 'total' };
  const MAY_NOT_SET = { 'quote_line.fee': { readable: true, editable: false } };
  const footer = () => screen.getByTestId('line-items-total').textContent;
  const enter = async () => {
    await addLine();
    await waitFor(() => expect(cell(0, 0)).not.toBeNull());
    fireEvent.change(cell(0, 0)!, { target: { value: 'Bolts' } });
    fireEvent.change(cell(0, 1)!, { target: { value: '2' } });
  };

  it.each<[string, Record<string, { readable: boolean; editable: boolean }>, object]>([
    ['may not set it', MAY_NOT_SET, DETAIL],
    ['may not set it, in no column', MAY_NOT_SET, { ...DETAIL, columns: [NAME, DAYS, AMOUNT] }],
    ['may set it', {}, DETAIL],
    ['may set it, in no column', {}, { ...DETAIL, columns: [NAME, DAYS, AMOUNT] }],
  ])('record form: the total on screen and the stored one count it, for a person who %s', async (_who, fields, detail) => {
    const { save } = mount(detail as Record<string, unknown>, fields, FEE_LINE);
    await enter();
    await waitFor(() => expect(footer()).toBe('90'));
    fireEvent.change(cell(0, 1)!, { target: { value: '3' } });
    await waitFor(() => expect(footer()).toBe('135'));
    const [quote, line] = await save();
    expect(quote.data).toMatchObject({ total: 135 });
    expect(line.data).toMatchObject({ name: 'Bolts', days: 3, amount: 135 });
    if (fields === MAY_NOT_SET) expect(line.data).not.toHaveProperty('fee');
    else expect(line.data).toMatchObject({ fee: 15 });
  });

  it('record form: a copy of the line and one applied from its full form count it too', async () => {
    mount({ ...DETAIL, formFields: ['name', 'days', 'price'] }, MAY_NOT_SET, FEE_LINE);
    await enter();
    await waitFor(() => expect(footer()).toBe('90'));
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate row' }));
    await waitFor(() => expect(footer()).toBe('180'));
    fireEvent.click(screen.getByTestId('line-items-expand-1'));
    await waitFor(() => expect(edited('days')).toBeTruthy());
    fireEvent.change(edited('days')!, { target: { value: '4' } });
    fireEvent.submit(editor()!.querySelector('form')!);
    await waitFor(() => expect(footer()).toBe('270'));
  });

  it('the amount can be the field itself', async () => {
    const { save } = mount({ columns: [NAME, DAYS, FEE], amountField: 'fee', totalField: 'total' }, MAY_NOT_SET, FEE_LINE);
    await enter();
    await waitFor(() => expect(footer()).toBe('10'));
    const [quote, line] = await save();
    expect(quote.data).toMatchObject({ total: 10 });
    expect(line.data).not.toHaveProperty('fee');
  });

  it('a line that holds nothing else is still nobody\'s: not counted, not written', async () => {
    const { save } = mount(DETAIL, MAY_NOT_SET, FEE_LINE);
    await enter();
    await waitFor(() => expect(footer()).toBe('90'));
    fireEvent.change(cell(0, 0)!, { target: { value: '' } });
    fireEvent.change(cell(0, 1)!, { target: { value: '' } });
    expect(await save()).toHaveLength(1);
  });

  it('a person who may not read it is shown neither it nor an amount built on it', async () => {
    const { save } = mount(DETAIL, { 'quote_line.fee': { readable: false, editable: false } }, FEE_LINE);
    await enter();
    // The amount keeps to what the server stores, so a new line has none yet.
    expect(footer()).toBe('0');
    expect(document.querySelector('[data-testid="md-collection"]')!.textContent).not.toMatch(/Fee|90/);
    const [, line] = await save();
    expect(line.data).not.toHaveProperty('fee');
  });

  it('record:line_items counts it on screen and in the stored total, and does not send it', async () => {
    const batchTransaction = vi.fn(async (_ops: any[]) => ({ results: [{ id: 'q1' }, { id: 'l1' }] }));
    const ds: any = {
      getObjectSchema: vi.fn(async () => FEE_LINE),
      find: vi.fn(async () => ({ data: [] })),
      batchTransaction,
      onMutation: () => () => {},
    };
    render(permitted(
      <SchemaRendererProvider dataSource={ds}>
        <LineItemsPanel schema={{ childObject: 'quote_line', relationshipField: 'quote', parentObject: 'quote', parentId: 'q1', ...DETAIL } as any} />
      </SchemaRendererProvider>, MAY_NOT_SET));
    await enter();
    await waitFor(() => expect(footer()).toBe('90'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
    const ops = batchTransaction.mock.calls[0][0] as Array<{ object: string; data: Record<string, unknown> }>;
    expect(ops.find((op) => op.object === 'quote')!.data).toEqual({ total: 90 });
    expect(ops.find((op) => op.object === 'quote_line')!.data).not.toHaveProperty('fee');
  });
});
