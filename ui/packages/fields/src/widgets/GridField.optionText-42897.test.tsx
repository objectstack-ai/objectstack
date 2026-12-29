/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42897: a lookup pick in a line grid copies the picked RECORD's
 * same-named fields into the line, never the picker's own option text.
 *
 * The lookup hands the grid its option: the record with `value`, `label` and
 * `description` built beside it. A rate card with no `description` field still
 * arrived with one, its seniority, and the line's own description became
 * "senior". Every case reads the row the grid hands its host, which is what the
 * form saves, beside what the cell shows.
 */

import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, act, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SchemaRendererContext } from '@object-ui/react';
import { GridFieldWidget as GridField } from './grid-field/GridFieldWidget';
import { lookupAutofillPatch } from './GridField';

afterEach(cleanup);

type Row = Record<string, unknown>;
type Fields = Record<string, { type: string }>;

/** A rate card: no `description`, `label` or `value` field of its own. */
const CARD_FIELDS: Fields = { name: { type: 'text' }, seniority: { type: 'select' }, bill_rate: { type: 'number' } };
const CARDS: Row[] = [
  { id: 'rc1', name: 'Senior consultant', seniority: 'senior', bill_rate: 200 },
  { id: 'rc2', name: 'Junior consultant', seniority: 'junior', bill_rate: 90 },
];

/** A page data source over one object. `fields: null` = its schema cannot be read. */
function source(rows: Row[], fields: Fields | null) {
  return {
    getObjectSchema: vi.fn(async () => {
      if (!fields) throw new Error('schema refused');
      return { name: 'rate_card', nameField: 'name', highlightFields: ['seniority', 'bill_rate'], fields };
    }),
    find: vi.fn(async (_object: string, params?: { $filter?: { id?: { $in?: unknown[] } } }) => {
      const wanted = params?.$filter?.id?.$in;
      const hits = rows.filter((r) => !wanted || wanted.includes(r.id));
      return { data: hits.map((r) => ({ ...r })), total: hits.length };
    }),
    findOne: vi.fn(async (_object: string, id: string) => rows.find((r) => r.id === id) ?? null),
  };
}

const lookupColumn = { name: 'rate_card', label: 'Rate Card', type: 'lookup' as const, reference: 'rate_card' };
const text = (name: string) => ({ name, label: name, type: 'text' as const });

function Host({ ds, columns, line }: { ds: unknown; columns: readonly object[]; line: Row }) {
  const [rows, setRows] = React.useState<Row[]>([line]);
  return (
    <SchemaRendererContext.Provider value={{ dataSource: ds } as never}>
      <GridField value={rows} onChange={(next: Row[]) => setRows(next)} field={{ columns } as never} />
      <output data-testid="rows">{JSON.stringify(rows)}</output>
    </SchemaRendererContext.Provider>
  );
}

const line = (): Row => JSON.parse(screen.getByTestId('rows').textContent || '[]')[0];
const cell = (name: string) => screen.getByRole('textbox', { name });

async function show(ds: ReturnType<typeof source> | null, columns: readonly object[], start: Row) {
  render(<Host ds={ds} columns={columns} line={start} />);
  if (ds) await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalled());
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

/** Pick in the cell's own list. */
async function pickInList(name: string) {
  await act(async () => { fireEvent.click(screen.getAllByTestId('lookup-trigger')[0]); });
  const option = await waitFor(() => {
    const el = screen.getAllByRole('option').find((o) => (o.getAttribute('title') ?? o.textContent ?? '').includes(name));
    if (!el) throw new Error(`${name} not offered`);
    return el;
  }, { timeout: 3000 });
  await act(async () => { fireEvent.click(option); });
}

/** Pick in the browse-all table. */
async function pickInTable(id: string) {
  await act(async () => { fireEvent.click(screen.getAllByTestId('browse-all-records')[0]); });
  const row = await screen.findByTestId(`record-row-${id}`, {}, { timeout: 3000 });
  await act(async () => { fireEvent.click(row); });
}

const pickers = [
  ['the quick picker', (name = 'Senior consultant') => pickInList(name)],
  ['the table picker', () => pickInTable('rc1')],
] as const;

describe('a lookup pick in a line grid leaves the line its own text (objectstack#42897)', () => {
  const columns = [lookupColumn, text('description')];

  it.each(pickers)('%s: a description typed before the pick stays', async (_name, pick) => {
    await show(source(CARDS, CARD_FIELDS), columns, { rate_card: null, description: 'Discovery workshops' });
    await pick();
    await waitFor(() => expect(line().rate_card).toBe('rc1'));
    expect(line().description).toBe('Discovery workshops');
    expect(cell('description')).toHaveValue('Discovery workshops');
  });

  it.each(pickers)('%s: an empty description stays empty', async (_name, pick) => {
    await show(source(CARDS, CARD_FIELDS), columns, { rate_card: null, description: null });
    await pick();
    await waitFor(() => expect(line()).toEqual({ rate_card: 'rc1', description: null }));
    expect(cell('description')).toHaveValue('');
  });

  it.each(pickers)("%s: the option's label and value do not reach columns of those names", async (_name, pick) => {
    await show(source(CARDS, CARD_FIELDS), [lookupColumn, text('label'), text('value')], { rate_card: null, label: null, value: null });
    await pick();
    await waitFor(() => expect(line()).toEqual({ rate_card: 'rc1', label: null, value: null }));
  });

  it('a multi-value lookup writes its ids and nothing else', async () => {
    await show(source(CARDS, CARD_FIELDS), [{ ...lookupColumn, multiple: true }, text('description'), text('label')], {
      rate_card: null, description: 'Discovery workshops', label: null,
    });
    await pickInList('Senior consultant');
    await waitFor(() => expect(line()).toEqual({ rate_card: ['rc1'], description: 'Discovery workshops', label: null }));
  });

  it("an authored option is no record: its text is not the line's", async () => {
    const options = [{ value: 'senior', label: 'Senior consultant', description: 'Ten years or more', color: 'teal' }];
    await show(null, [{ name: 'rate_card', label: 'Rate Card', type: 'lookup' as const, options }, text('description'), text('color')], {
      rate_card: null, description: null, color: null,
    });
    await pickInList('Senior consultant');
    await waitFor(() => expect(line()).toEqual({ rate_card: 'senior', description: null, color: null }));
  });
});

describe("a lookup pick still fills the picked record's own same-named fields (objectstack#42897)", () => {
  const own = CARDS.map((c) => ({ ...c, description: `Card of a ${c.seniority}`, label: `L-${c.seniority}` }));
  const ownFields: Fields = { ...CARD_FIELDS, description: { type: 'text' }, label: { type: 'text' } };

  it.each(pickers)('%s: description, label and rate come from the record', async (_name, pick) => {
    await show(source(own, ownFields), [lookupColumn, text('description'), text('label'), { name: 'bill_rate', label: 'bill_rate', type: 'number' as const }], {
      rate_card: null, description: null, label: null, bill_rate: null,
    });
    await pick();
    await waitFor(() => expect(line()).toEqual({
      rate_card: 'rc1', description: 'Card of a senior', label: 'L-senior', bill_rate: 200,
    }));
  });

  it('with the schema unreadable the description served with the record still fills, and the built label does not', async () => {
    await show(source(own.map(({ label: _label, ...r }) => r), null), [lookupColumn, text('description'), text('label')], {
      rate_card: null, description: null, label: null,
    });
    await pickInList('Senior consultant');
    await waitFor(() => expect(line()).toEqual({ rate_card: 'rc1', description: 'Card of a senior', label: null }));
  });
});

describe("a lookup pick in a line grid stores the record's id, whatever fields the record has (objectstack#43251)", () => {
  const own = CARDS.map((c, i) => ({ ...c, value: 42 + i, label: `L-${c.seniority}` }));
  const ownFields: Fields = { ...CARD_FIELDS, value: { type: 'number' }, label: { type: 'text' } };

  it.each(pickers)('%s: a field named `value` does not become the reference', async (_name, pick) => {
    await show(source(own, ownFields), [lookupColumn], { rate_card: null });
    await pick();
    await waitFor(() => expect(line()).toEqual({ rate_card: 'rc1' }));
  });

  it.each(pickers)('%s: `value` and `label` fields still copy into columns of those names', async (_name, pick) => {
    await show(source(own, ownFields), [lookupColumn, { name: 'value', label: 'value', type: 'number' as const }, text('label')], {
      rate_card: null, value: null, label: null,
    });
    await pick();
    await waitFor(() => expect(line()).toEqual({ rate_card: 'rc1', value: 42, label: 'L-senior' }));
  });

  it('the picked line reads as the record, and a second pick replaces the reference', async () => {
    await show(source(own, ownFields), [lookupColumn], { rate_card: null });
    await pickInList('Senior consultant');
    await waitFor(() => expect(screen.getAllByTestId('lookup-trigger')[0]).toHaveTextContent('Senior consultant'));
    await pickInList('Junior consultant');
    await waitFor(() => expect(line()).toEqual({ rate_card: 'rc2' }));
    expect(screen.getAllByTestId('lookup-trigger')[0]).toHaveTextContent('Junior consultant');
  });

  it('with the schema unreadable the id is stored and both fields copy', async () => {
    await show(source(own, null), [lookupColumn, text('value'), text('label')], { rate_card: null, value: null, label: null });
    await pickInList('Senior consultant');
    await waitFor(() => expect(line()).toEqual({ rate_card: 'rc1', value: 42, label: 'L-senior' }));
  });
});

describe('planLookupAutofill reads the id of a record that has a `value` field (objectstack#43251)', () => {
  const card = { id: 'rc1', code: 'RC-1', value: 42 };
  it('stores the id, or the column\'s `idField`', () => {
    expect(lookupAutofillPatch([], lookupColumn, card)).toEqual({ rate_card: 'rc1' });
    expect(lookupAutofillPatch([], { ...lookupColumn, idField: 'code' }, card)).toEqual({ rate_card: 'RC-1' });
  });
  it("stores an authored option's value, which has no id", () => {
    expect(lookupAutofillPatch([], lookupColumn, { value: 'senior', label: 'Senior' })).toEqual({ rate_card: 'senior' });
  });
});
