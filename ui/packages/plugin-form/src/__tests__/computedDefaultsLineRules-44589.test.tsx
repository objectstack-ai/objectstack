/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A new line and what its person may set (objectstack#44589): the server
 * refuses a whole save for one key the person may not set, whatever its value,
 * so the form never puts a computed default there. And one blank test: the
 * line a save skips is the line no total counts.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, waitFor, fireEvent, cleanup, screen } from '@testing-library/react';
import React from 'react';
import { LocalizationProvider } from '@object-ui/i18n';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { RecordContextProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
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

  it('is not put on a new line of the record page', async () => {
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
    await waitFor(() => expect(snapshot()?.rows[0]).toMatchObject({ price: 42 }));
    expect(snapshot()!.rows[0].code ?? null).toBeNull();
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

  it('CONTROL: a line whose form was never applied is not written', async () => {
    const { save } = mount(DETAIL, {}, FEE);
    await addLine();
    await waitFor(() => expect(edited('price')?.value).toBe('42'));
    expect(await save()).toHaveLength(1);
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
  const start = (detail: Record<string, unknown>) => {
    const batch = mount({ columns: [NAME, PRICE], formFields: FIELDS, ...detail }, {}, LINE, { stored: STORED }).batchTransaction;
    const save = async (nth: number) => {
      const button = screen.getByTestId('md-form-submit') as HTMLButtonElement;
      await waitFor(() => expect(button.disabled).toBe(false));
      // The header has a change of its own, so there is always something to save.
      fireEvent.change(document.querySelector('input[name="title"]')!, { target: { value: `Title ${nth}` } });
      fireEvent.click(button);
      await waitFor(() => expect(batch).toHaveBeenCalledTimes(nth));
      await waitFor(() => expect(button.disabled).toBe(false));
      return (batch.mock.calls[nth - 1][0] as Array<{ object: string; data: Record<string, unknown> }>).filter((op) => op.object === 'quote_line');
    };
    const apply = async () => {
      fireEvent.submit(editor()!.querySelector('form')!);
      await waitFor(() => expect(editor()).toBeNull());
    };
    return { save, apply };
  };

  it('keeps the line, and Apply still puts what was typed on it', async () => {
    const { save, apply } = start({ inlineMode: 'form' });
    await screen.findByTestId('line-items-expand-0');
    await addLine();
    await waitFor(() => expect(edited('name')).toBeTruthy());
    type('name', 'Bolts');
    expect(await save(1)).toEqual([]);
    expect(edited('name')!.value).toBe('Bolts');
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
    type('name', 'Bolts');
    expect(await save(1)).toEqual([]);
    await apply();
    expect([0, 1, 2, 3].map((row) => cell(row, 0)?.value)).toEqual(['Stored', '', 'Bolts', '']);
    expect((await save(2)).map((op) => op.data.name)).toEqual(['Bolts']);
  });
});
