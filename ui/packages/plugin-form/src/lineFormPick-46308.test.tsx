/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46308 — a record picked in the full form of a line fills what the
 * same pick in the line grid fills, by the same rules, and the two share what
 * earlier picks on the line filled.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { SchemaRendererProvider } from '@object-ui/react';
import { MePermissionsProvider } from '@object-ui/permissions';
import { registerAllFields } from '@object-ui/fields';
import { MasterDetailForm } from './MasterDetailForm';
import { ObjectForm } from './ObjectForm';

registerAllFields();
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

type Row = Record<string, any>;
type Place = 'grid' | 'form';

const PRODUCTS: Row[] = [
  { id: 'p1', name: 'Widget', price: 25, note: 'A widget', cost: 11, rush: true, list_code: 'W-1', memo: 'from p1' },
  { id: 'p2', name: 'Gadget', price: 50, note: 'A gadget', cost: 22, list_code: 'G-2', memo: 'from p2' },
  { id: 'p3', name: 'Bare', price: 70, note: null, cost: 33, list_code: 'B-3', memo: null },
];

interface Setup {
  lines?: Row[];
  /** Over the line's field definitions. */
  fields?: Record<string, Row>;
  /** Over the grid's columns, by field name. */
  columns?: Record<string, Row>;
  productFields?: Record<string, Row>;
  /** Columns after the fixture's own. */
  extraColumns?: Row[];
  /** Over the document. */
  order?: Row;
  /** The fields this person may not write. */
  refused?: string[];
  /** The line's definition cannot be read. */
  unreadable?: boolean;
}

const NEW_LINE: Row[] = [];
const STORED: Row[] = [{ id: 'l1', order: 'o1', product: null, qty: 2, price: null, note: null }];

async function mount({ lines = NEW_LINE, fields = {}, columns = {}, productFields = {}, extraColumns = [], order = {}, refused, unreadable }: Setup = {}) {
  const lineFields: Record<string, Row> = {
    order: { type: 'master_detail', label: 'Order', reference: 'order' },
    product: { type: 'lookup', label: 'Product', reference: 'product' },
    qty: { type: 'number', label: 'Qty', defaultValue: 1 },
    price: { type: 'number', label: 'Price' },
    note: { type: 'text', label: 'Note' },
    // In the full form only: the grid has no column for it.
    memo: { type: 'text', label: 'Memo' },
    amount: { type: 'number', label: 'Amount' },
  };
  for (const [name, def] of Object.entries(fields)) lineFields[name] = { ...lineFields[name], ...def };
  const schemas: Record<string, unknown> = {
    order: { name: 'order', fields: { name: { type: 'text', label: 'Name' }, currency: { type: 'text', label: 'Currency' } } },
    product: {
      name: 'product', nameField: 'name',
      fields: {
        name: { type: 'text', label: 'Name' }, price: { type: 'number', label: 'Price' }, note: { type: 'text', label: 'Note' },
        cost: { type: 'number', label: 'Cost' }, list_code: { type: 'text', label: 'Code' }, memo: { type: 'text', label: 'Memo' }, ...productFields,
      },
    },
    order_line: { name: 'order_line', fields: lineFields },
  };
  const gridColumns = ['product', 'qty', 'price', 'note', 'amount'].map((name) => ({
    name,
    label: lineFields[name].label,
    type: lineFields[name].type,
    ...(name === 'product' ? { reference: 'product' } : {}),
    ...(name === 'amount' ? { computed: true, expr: 'qty * price' } : {}),
    ...columns[name],
  }));
  gridColumns.push(...(extraColumns as typeof gridColumns));
  const stored = lines.map((r) => ({ ...r }));
  const dataSource: any = {
    getObjectSchema: vi.fn(async (name: string) => {
      if (unreadable && name === 'order_line') throw new Error('unreadable');
      return schemas[name];
    }),
    find: vi.fn(async (name: string, params?: { $filter?: { id?: { $in?: unknown[] } } }) => {
      const wanted = params?.$filter?.id?.$in;
      const all = name === 'product' ? PRODUCTS.filter((r) => !wanted || wanted.includes(r.id)) : stored;
      return { data: all.map((r) => ({ ...r })), total: all.length };
    }),
    findOne: vi.fn(async (name: string, id: string) =>
      name === 'product' ? { ...PRODUCTS.find((r) => r.id === id) } : { id: 'o1', name: 'First', ...order }),
    create: vi.fn(),
    update: vi.fn(),
    batchTransaction: vi.fn(async (ops: any[]) => ({ results: ops.map((op, i) => ({ id: op.id ?? `new${i}`, ...op.data })) })),
    onMutation: () => () => {},
  };
  const may = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
  const permissions: any = {
    authenticated: true,
    objects: { order: may, order_line: may, product: may },
    fields: Object.fromEntries((refused ?? []).map((name) => [`order_line.${name}`, { readable: true, editable: false }])),
    permissionSets: ['sales'],
  };
  const form = (
    <MasterDetailForm
      dataSource={dataSource}
      schema={{
        type: 'object-master-detail-form', objectName: 'order', mode: 'edit', recordId: 'o1',
        details: [{ childObject: 'order_line', relationshipField: 'order', columns: gridColumns, amountField: 'amount', formFields: ['product', 'qty', 'price', 'note', 'memo'] }],
      } as any}
    />
  );
  const { container } = render(
    <SchemaRendererProvider dataSource={dataSource}>
      {refused ? <MePermissionsProvider initialPermissions={permissions}>{form}</MePermissionsProvider> : form}
    </SchemaRendererProvider>,
  );
  await screen.findByTestId(lines.length > 0 ? 'line-items-expand-0' : 'line-items-add');
  const dialog = () => screen.getByTestId('md-row-form');
  /** A field of the open full form, else the cell of the grid's line. */
  const scope = () => within(screen.queryByTestId('md-row-form') ?? (container as HTMLElement));
  const input = (label: string) =>
    scope().getAllByLabelText(label, { exact: false }).find((el) => el instanceof HTMLInputElement) as HTMLInputElement;
  const click = (el: HTMLElement) => act(async () => { fireEvent.click(el); });
  const api = {
    container,
    dataSource,
    dialog,
    /** What the field holds; the full form draws one that a rule locks as text (objectstack#46430). */
    value: (label: string) => {
      const control = input(label);
      if (control) return control.value;
      const text = dialog().querySelector(`[data-field="${label.toLowerCase()}"]`)!.textContent!;
      return text.replace(label, '').replace(/^[—-]$/, '');
    },
    text: () => (screen.queryByTestId('md-row-form') ?? container).textContent ?? '',
    type: (label: string, value: string) => act(async () => { fireEvent.change(input(label), { target: { value } }); }),
    addLine: () => click(screen.getByTestId('line-items-add')),
    open: async (row = 0) => {
      await click(screen.getByTestId(`line-items-expand-${row}`));
      await waitFor(() => expect(within(dialog()).getByTestId(/^lookup-trigger/)).toBeInTheDocument());
      await waitFor(() => expect(dataSource.getObjectSchema).toHaveBeenCalledWith('product'));
      await act(async () => {});
    },
    press: async (id: string) => { await click(within(dialog()).getByTestId(id)); },
    apply: async () => {
      await click(within(dialog()).getByTestId('md-row-apply'));
      await waitFor(() => expect(screen.queryByTestId('md-row-form')).toBeNull());
    },
    choose: async (name: string) => {
      await click(scope().getAllByTestId(/^lookup-trigger/)[0]);
      const option = await waitFor(() => {
        const el = screen.getAllByRole('option', { hidden: true }).find((o) => (o.getAttribute('title') ?? o.textContent ?? '').includes(name));
        if (!el) throw new Error(`${name} not offered`);
        return el;
      });
      await click(option);
    },
    pick: async (name: string) => {
      await api.choose(name);
      await waitFor(() => expect(scope().getAllByTestId(/^lookup-trigger/)[0].textContent).toContain(name));
    },
    save: async () => {
      await waitFor(() => expect(screen.getByTestId('md-form-submit')).toBeEnabled());
      await act(async () => { fireEvent.submit(container.querySelector('form')!); });
      await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalled());
      return (dataSource.batchTransaction.mock.calls[0][0] as any[]).filter((op) => op.object === 'order_line');
    },
  };
  return api;
}

/** A line of `setup`, picked on in the grid or in its full form. */
async function lineIn(place: Place, setup: Setup = {}) {
  const line = await mount(setup);
  if (!setup.lines?.length) await line.addLine();
  if (place === 'form') await line.open();
  return line;
}

const STATES: [string, Row[]][] = [['a new line', NEW_LINE], ['a stored line', STORED]];

/** What a pick on the line answers in each place: the two must agree. */
async function inBoth(setup: Setup, act: (line: Awaited<ReturnType<typeof mount>>) => Promise<unknown>) {
  const answers: unknown[] = [];
  for (const place of ['grid', 'form'] as const) {
    answers.push(await act(await lineIn(place, setup)));
    cleanup();
  }
  expect(answers[1]).toEqual(answers[0]);
  return answers[1];
}

describe.each(STATES)('%s: a pick in the full form fills what the same pick in the grid fills (objectstack#46308)', (_state, lines) => {
  it('the columns named as fields of the picked record, and the total follows once the form is applied', async () => {
    const line = await lineIn('form', { lines });
    await line.pick('Widget');
    expect([line.value('Price'), line.value('Note')]).toEqual(['25', 'A widget']);
    await line.apply();
    const qty = lines.length > 0 ? 2 : 1;
    expect(line.text()).toContain(`Total${25 * qty}`);
    const [op] = await line.save();
    expect(op.data).toMatchObject({ product: 'p1', price: 25, note: 'A widget' });
    expect(op.data.memo ?? null).toBeNull();
  });

  it('a declared pair fills its own source, and its target is not copied by name', async () => {
    const answer = await inBoth(
      // One column without its type, so the grid derives its columns from the
      // line's fields. A grid with every type written: objectstack#46433 below.
      { lines, fields: { product: { lookupAutofill: [{ target: 'price', source: 'cost' }] } }, columns: { note: { type: undefined } } },
      async (line) => { await line.pick('Widget'); return [line.value('Price'), line.value('Note')]; },
    );
    expect(answer).toEqual(['11', 'A widget']);
  });

  it('a typed value stays, and the next pick replaces only what a pick filled', async () => {
    const answer = await inBoth({ lines }, async (line) => {
      await line.type('Price', '9');
      await line.pick('Widget');
      const first = [line.value('Price'), line.value('Note')];
      await line.pick('Gadget');
      return [first, [line.value('Price'), line.value('Note')]];
    });
    expect(answer).toEqual([['9', 'A widget'], ['9', 'A gadget']]);
  });

  it('a field the picked record leaves empty takes the earlier fill back out', async () => {
    const answer = await inBoth({ lines }, async (line) => {
      await line.pick('Widget');
      await line.pick('Bare');
      return [line.value('Price'), line.value('Note')];
    });
    expect(answer).toEqual(['70', '']);
  });

  it('a column that opts out (`autofill: false`) copies nothing by name', async () => {
    const answer = await inBoth({ lines, columns: { product: { autofill: false } } }, async (line) => {
      await line.pick('Widget');
      return [line.value('Price'), line.value('Note')];
    });
    expect(answer).toEqual(['', '']);
  });

  it('a field this person may not write is left alone', async () => {
    const answer = await inBoth({ lines, refused: ['price'] }, async (line) => {
      await line.pick('Widget');
      return [line.value('Price'), line.value('Note')];
    });
    expect(answer).toEqual(['', 'A widget']);
  });

  it('a yes/no field nobody answered is filled', async () => {
    const setup: Setup = {
      lines,
      fields: { rush: { type: 'boolean', label: 'Rush' } },
      extraColumns: [{ name: 'rush', label: 'Rush', type: 'boolean' }],
    };
    const line = await lineIn('form', setup);
    await line.pick('Widget');
    await line.apply();
    expect((await line.save())[0].data).toMatchObject({ rush: true });
  });

  it('a field the grid has no column for, or hides behind its column chooser, is not filled', async () => {
    const line = await lineIn('form', { lines, columns: { note: { defaultHidden: true } } });
    await line.pick('Widget');
    expect([line.value('Price'), line.value('Note'), line.value('Memo')]).toEqual(['25', '', '']);
  });

  it('an amount in another currency is held back, with the note the grid gives', async () => {
    const answer = await inBoth({
      lines,
      fields: { price: { type: 'currency', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'EUR' } } },
      productFields: { price: { type: 'currency', label: 'Price', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } } },
    }, async (line) => {
      await line.pick('Widget');
      const note = screen.getAllByRole('status').map((el) => el.textContent).find((text) => text?.includes('EUR'));
      return [line.value('Price'), line.value('Note'), note];
    });
    expect(answer).toEqual(['', 'A widget', expect.stringMatching(/25.*USD|USD.*25|\$25/)]);
  });

  it("an amount that follows the document's currency is judged in the document's code", async () => {
    const follows = { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'order.currency' } };
    const inUsd = { type: 'currency', label: 'Price', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } };
    for (const [currency, price] of [['USD', '25'], ['EUR', '']]) {
      const answer = await inBoth({ lines, order: { currency }, fields: { price: follows }, productFields: { price: inUsd } }, async (line) => {
        await line.pick('Widget');
        return line.value('Price').replace(/\.00$/, '');
      });
      expect(answer).toBe(price);
    }
  });
});

describe.each(STATES)('%s: a grid whose every column gives its type follows the declared pairs (objectstack#46433)', (_state, lines) => {
  const withPairs = (...pairs: Row[]): Setup => ({ lines, fields: { product: { lookupAutofill: pairs } } });

  it('a pair fills its own source, in the grid and in the full form, and both save it', async () => {
    const answer = await inBoth(withPairs({ target: 'price', source: 'cost' }), async (line) => {
      await line.pick('Widget');
      const shown = [line.value('Price'), line.value('Note')];
      if (screen.queryByTestId('md-row-form')) await line.apply();
      const [op] = await line.save();
      return [shown, op.data.product, op.data.price, op.data.note];
    });
    expect(answer).toEqual([['11', 'A widget'], 'p1', 11, 'A widget']);
  });

  it('a pair that overwrites replaces a typed value', async () => {
    const answer = await inBoth(withPairs({ target: 'price', source: 'price', overwrite: true }), async (line) => {
      await line.type('Price', '9');
      await line.pick('Widget');
      return line.value('Price');
    });
    expect(answer).toBe('25');
  });

  it('a pair applies where the column turns the same-named copy off', async () => {
    const answer = await inBoth(
      { ...withPairs({ target: 'price', source: 'cost' }), columns: { product: { autofill: false } } },
      async (line) => { await line.pick('Widget'); return [line.value('Price'), line.value('Note')]; },
    );
    expect(answer).toEqual(['11', '']);
  });
});

describe('what the pairs leave alone in a grid whose every column gives its type (objectstack#46433)', () => {
  const PAIRS = { lookupAutofill: [{ target: 'price', source: 'cost' }] };

  it('the columns stay as written, whatever the field definitions say', async () => {
    const line = await mount({
      lines: STORED,
      fields: { product: PAIRS, qty: { label: 'Quantity ordered' }, note: { type: 'select', options: [{ label: 'Short', value: 's' }] } },
      columns: {
        qty: { label: 'Pieces', width: 77 },
        note: { type: 'select', label: 'Remark', options: [{ label: 'Written by the author', value: 'a' }] },
      },
    });
    const headers = () => within(line.container).getAllByRole('columnheader').map((th) => th.textContent);
    expect(headers()).toEqual(expect.arrayContaining(['Pieces', 'Remark']));
    expect(headers().join()).not.toContain('Quantity ordered');
    expect(within(line.container).getAllByRole('columnheader').find((th) => th.textContent === 'Pieces')!.style.width).toBe('77px');
    await act(async () => { fireEvent.click(within(line.container).getByRole('combobox', { name: /Remark/ })); });
    expect(screen.getAllByRole('option', { hidden: true }).map((o) => o.textContent)).toContain('Written by the author');
    expect(screen.queryByText('Short')).toBeNull();
  });

  it('a definition that cannot be read leaves the same-named copy', async () => {
    const line = await lineIn('grid', { fields: { product: PAIRS }, unreadable: true });
    await line.pick('Widget');
    expect([line.value('Price'), line.value('Note')]).toEqual(['25', 'A widget']);
  });
});

describe("a new line's own rules in its full form (objectstack#46308)", () => {
  it('a default nobody confirmed is filled over; one typed back in is not', async () => {
    const answer = await inBoth({ fields: { price: { defaultValue: 5 } } }, async (line) => {
      const start = line.value('Price');
      await line.pick('Widget');
      const picked = line.value('Price');
      await line.type('Price', '5');
      await line.pick('Gadget');
      return [start, picked, line.value('Price')];
    });
    expect(answer).toEqual(['5', '25', '5']);
  });

  it('a default typed back in the form is still input in the grid', async () => {
    const line = await lineIn('form', { fields: { price: { defaultValue: 5 } } });
    await line.pick('Widget');
    await line.type('Price', '5');
    await line.apply();
    await line.pick('Gadget');
    expect(line.value('Price')).toBe('5');
  });

  it('a cell emptied after a pick in the grid stays empty when the form opens', async () => {
    const line = await lineIn('grid');
    await line.pick('Widget');
    await line.type('Price', '');
    await line.open();
    expect([line.value('Price'), line.value('Note')]).toEqual(['', 'A widget']);
  });
});

describe('a field `readonlyWhen` locks on a stored line is left alone (objectstack#46308)', () => {
  it.each([
    ["the line's own value", 'record.qty == 2', false],
    ['the value typed over a stored one that locks', 'record.qty == 2', true],
    ['the document', "parent.name == 'First'", false],
  ])('by %s', async (_name, readonlyWhen, typed) => {
    const answer = await inBoth({ lines: STORED, fields: { price: { readonlyWhen } }, columns: { price: { readonlyWhen } } }, async (line) => {
      if (typed) await line.type('Qty', '3');
      await line.pick('Widget');
      return [line.value('Price'), line.value('Note')];
    });
    expect(answer).toEqual(['', 'A widget']);
  });

  it('a declared target the grid has no column for too', async () => {
    const line = await lineIn('form', {
      lines: STORED,
      fields: { product: { lookupAutofill: [{ target: 'memo', source: 'list_code' }] }, memo: { readonlyWhen: 'record.qty == 2' } },
    });
    await line.pick('Widget');
    expect([line.value('Price'), line.value('Memo')]).toEqual(['25', '']);
  });

  it('CONTROL: a new line has no lock', async () => {
    const line = await lineIn('form', { fields: { price: { readonlyWhen: 'record.qty == 1' } }, columns: { price: { readonlyWhen: 'record.qty == 1' } } });
    await line.pick('Widget');
    expect(line.value('Price')).toBe('25');
  });
});

describe.each(STATES)('%s: the line remembers what picks filled, wherever they were made (objectstack#46308)', (_state, lines) => {
  it('picked in the grid, changed in the form, then in the grid again', async () => {
    const line = await lineIn('grid', { lines });
    await line.pick('Widget');
    await line.open();
    await line.pick('Gadget');
    expect([line.value('Price'), line.value('Note')]).toEqual(['50', 'A gadget']);
    await line.apply();
    await line.pick('Widget');
    expect([line.value('Price'), line.value('Note')]).toEqual(['25', 'A widget']);
  });

  it('a form left by Cancel leaves the memory as it was', async () => {
    const line = await lineIn('grid', { lines });
    await line.pick('Widget');
    await line.open();
    await line.pick('Gadget');
    await line.press('md-row-cancel');
    await line.pick('Bare');
    expect([line.value('Price'), line.value('Note')]).toEqual(['70', '']);
  });
});

describe('the buttons pressed right after a pick (objectstack#46308)', () => {
  it.each([['Next', 'md-row-next', 0, 1], ['Previous', 'md-row-previous', 1, 0]] as const)('%s keeps the fill on the line picked on', async (_name, button, from, to) => {
    const line = await mount({ lines: [STORED[0], { ...STORED[0], id: 'l2', qty: 3 }] });
    await line.open(from);
    await line.choose('Widget');
    await line.press(button);
    await waitFor(() => expect(line.value('Qty')).toBe(to === 1 ? '3' : '2'));
    expect(line.value('Price')).toBe('');
    await line.press('md-row-cancel');
    expect((await line.save()).map((op) => [op.id, op.data])).toEqual([[from === 0 ? 'l1' : 'l2', expect.objectContaining({ product: 'p1', price: 25, note: 'A widget' })]]);
  });

  it('Add another line keeps the fill and opens an empty line', async () => {
    const line = await lineIn('form');
    await line.choose('Widget');
    await line.press('md-row-add-another');
    await waitFor(() => expect(line.value('Price')).toBe(''));
    await line.pick('Gadget');
    await line.apply();
    expect((await line.save()).map((op) => op.data)).toMatchObject([
      { product: 'p1', price: 25, note: 'A widget' }, { product: 'p2', price: 50, note: 'A gadget' },
    ]);
  });
});

it('CONTROL: the form of a record on its own copies nothing by name (objectstack#46308)', async () => {
  const dataSource: any = {
    getObjectSchema: async (name: string) => name === 'product'
      ? { name, nameField: 'name', fields: { name: { type: 'text', label: 'Name' }, price: { type: 'number', label: 'Price' } } }
      : { name, fields: { product: { type: 'lookup', label: 'Product', reference: 'product' }, price: { type: 'number', label: 'Price' } } },
    find: async () => ({ data: PRODUCTS, total: PRODUCTS.length }),
    findOne: async () => PRODUCTS[0],
  };
  render(
    <SchemaRendererProvider dataSource={dataSource}>
      <ObjectForm schema={{ type: 'object-form', objectName: 'order_line', mode: 'create', fields: ['product', 'price'] } as any} dataSource={dataSource} />
    </SchemaRendererProvider>,
  );
  const trigger = await screen.findByTestId(/^lookup-trigger/);
  await act(async () => { fireEvent.click(trigger); });
  const option = await screen.findByRole('option', { name: /Widget/ });
  await act(async () => { fireEvent.click(option); });
  await waitFor(() => expect(screen.getByTestId(/^lookup-trigger/).textContent).toContain('Widget'));
  expect((screen.getByLabelText(/Price/) as HTMLInputElement).value).toBe('');
});
