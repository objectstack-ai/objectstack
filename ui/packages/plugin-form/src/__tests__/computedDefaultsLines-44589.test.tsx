/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The line surfaces end to end (objectstack#44589): the master-detail header,
 * its line grid and line editor, and the record page's line table.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, waitFor, fireEvent, cleanup, act, screen } from '@testing-library/react';
import React from 'react';
import { LocalizationProvider } from '@object-ui/i18n';
import { RecordContextProvider, SchemaRendererProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { LineItemsPanel } from '../LineItemsPanel';
import { MasterDetailForm } from '../MasterDetailForm';
import {
  RecordBodyTableEditor,
  RecordEditSessionContext,
  type BodyTableEditHandle,
  type RecordEditSession,
} from '../RecordBodyTableEditor';
import { FormDirtyReportContext } from '../formDirtyReport';

registerAllFields();

const cel = (source: string) => ({ dialect: 'cel', source });
const QUOTE = {
  name: 'quote',
  fields: {
    title: { type: 'text', label: 'Title' },
    quote_date: { type: 'date', label: 'Quote date', defaultValue: cel('today()') },
  },
};
const LINE = {
  name: 'quote_line',
  fields: {
    name: { type: 'text', label: 'Name', required: true },
    days: { type: 'number', label: 'Days', defaultValue: 7 },
    code: { type: 'text', label: 'Code', defaultValue: cel("'L-' + string(record.days)") },
    memo: { type: 'text', label: 'Memo', defaultValue: cel("'memo ' + record.code") },
    quote: { type: 'master_detail', label: 'Quote', reference: 'quote' },
  },
};
const COLUMNS = [
  { name: 'name', label: 'Name', type: 'text', required: true },
  { name: 'days', label: 'Days', type: 'number' },
  { name: 'code', label: 'Code', type: 'text' },
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T12:00:00.000Z') });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const cell = (row: number, col: number) => document.querySelector(`[data-cell="${row}-${col}"]`) as HTMLInputElement | null;
const editor = () => document.querySelector('[data-testid="md-row-form"]') as HTMLElement | null;
const edited = (name: string) => editor()?.querySelector(`[data-field="${name}"] input`) as HTMLInputElement | null;

describe('MasterDetailForm', () => {
  const mount = (detail: Record<string, unknown> = {}) => {
    const reports: boolean[] = [];
    const batchTransaction = vi.fn(async (_ops: any[]) => ({ results: [{ id: 'q1' }, { id: 'l1' }] }));
    const ds: any = {
      getObjectSchema: vi.fn(async (name: string) => (name === 'quote_line' ? LINE : QUOTE)),
      find: vi.fn(async () => ({ data: [] })),
      findOne: vi.fn(async () => null),
      create: vi.fn(),
      update: vi.fn(),
      batchTransaction,
      onMutation: () => () => {},
    };
    render(
      <LocalizationProvider value={{ locale: 'en-US', timezone: 'UTC' } as any}>
        <FormDirtyReportContext.Provider value={(dirty: boolean) => { reports.push(dirty); }}>
          <MasterDetailForm
            schema={{
              objectName: 'quote',
              mode: 'create',
              fields: ['title', 'quote_date'],
              details: [{ childObject: 'quote_line', relationshipField: 'quote', columns: COLUMNS, formFields: ['name', 'days', 'code', 'memo'], ...detail }],
              onSuccess: vi.fn(),
            } as any}
            dataSource={ds}
          />
        </FormDirtyReportContext.Provider>
      </LocalizationProvider>,
    );
    const save = async () => {
      fireEvent.click(screen.getByTestId('md-form-submit'));
      await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
      return batchTransaction.mock.calls[0][0] as Array<{ object: string; data: Record<string, unknown> }>;
    };
    return { reports, save };
  };

  it('shows them in the header and in a new line, follows a cell, and writes what it shows', async () => {
    const { save } = mount();
    await waitFor(() => expect((document.querySelector('[data-field="quote_date"] input') as HTMLInputElement)?.value).toBe('12/24/2026'));
    await screen.findByTestId('line-items-add');
    fireEvent.click(screen.getByTestId('line-items-add'));
    await waitFor(() => expect(cell(0, 2)?.value).toBe('L-7'));
    fireEvent.change(cell(0, 1)!, { target: { value: '3' } });
    await waitFor(() => expect(cell(0, 2)?.value).toBe('L-3'));
    fireEvent.change(cell(0, 0)!, { target: { value: 'Bolts' } });
    const ops = await save();
    expect(ops[0].data).toMatchObject({ quote_date: '2026-12-24' });
    expect(ops[1].data).toMatchObject({ name: 'Bolts', days: 3, code: 'L-3' });
  });

  it('an untouched form with starting lines is not dirty', async () => {
    const { reports } = mount({ initialRows: 2 });
    await waitFor(() => expect(cell(1, 2)?.value).toBe('L-7'));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- yields one macrotask to prove that no dirty report follows the fill
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(reports).not.toContain(true);
  });

  it('the line editor works them out too, and an applied line goes on following', async () => {
    mount({ initialRows: 1 });
    await waitFor(() => expect(cell(0, 2)?.value).toBe('L-7'));
    fireEvent.click(document.querySelector('[data-testid^="line-items-expand"]')!);
    await waitFor(() => expect(edited('memo')?.value).toBe('memo L-7'));
    fireEvent.change(edited('days')!, { target: { value: '5' } });
    await waitFor(() => expect(edited('memo')?.value).toBe('memo L-5'));
    fireEvent.change(edited('name')!, { target: { value: 'Bolts' } });
    fireEvent.submit(editor()!.querySelector('form')!);
    await waitFor(() => expect(editor()).toBeNull());
    expect(cell(0, 2)?.value).toBe('L-5');
    fireEvent.change(cell(0, 1)!, { target: { value: '9' } });
    await waitFor(() => expect(cell(0, 2)?.value).toBe('L-9'));
  });
});

describe('RecordBodyTableEditor', () => {
  it('a new line shows them and follows; a stored line keeps its blank; nothing is reported dirty for it', async () => {
    const reportDirty = vi.fn();
    let handle: BodyTableEditHandle | null = null;
    const session: RecordEditSession = { register: (h) => { handle = h; return () => {}; }, reportDirty, saving: false };
    const ds = {
      getObjectSchema: vi.fn(async () => LINE),
      find: vi.fn(async () => ({ data: [{ id: 'l1', name: 'Stored', days: 1, code: null, quote: 'q1' }] })),
      onMutation: () => () => {},
    };
    render(
      <LocalizationProvider value={{ locale: 'en-US', timezone: 'UTC' } as any}>
        <RecordContextProvider objectName="quote" recordId="q1" dataSource={ds as never}>
          <RecordEditSessionContext.Provider value={session}>
            <RecordBodyTableEditor objectName="quote_line" relationshipField="quote" />
          </RecordEditSessionContext.Provider>
        </RecordContextProvider>
      </LocalizationProvider>,
    );
    const rows = () => (handle as BodyTableEditHandle | null)?.snapshot()?.rows ?? [];
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0].code).toBeNull();
    expect(reportDirty).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('line-items-add'));
    await waitFor(() => expect(rows()[1]).toMatchObject({ days: 7, code: 'L-7' }));
    expect(rows()[0].code).toBeNull();
  });
});

describe('LineItemsPanel', () => {
  const PRICED = {
    name: 'quote_line',
    fields: {
      ...LINE.fields,
      fee: { type: 'number', label: 'Fee', defaultValue: cel('record.days * 2') },
      amount: { type: 'number', label: 'Amount' },
    },
  };
  const COLS = [
    ...COLUMNS,
    { name: 'fee', label: 'Fee', type: 'number' },
    { name: 'amount', label: 'Amount', type: 'number', computed: true, expr: 'days + fee' },
  ];

  const mount = async (rows: object[] = []) => {
    const batchTransaction = vi.fn(async (_ops: any[]) => ({ results: [{ id: 'q1' }, { id: 'l2' }] }));
    const ds: any = {
      getObjectSchema: vi.fn(async () => PRICED),
      find: vi.fn(async () => ({ data: rows.map((r) => ({ ...r })) })),
      batchTransaction,
      onMutation: () => () => {},
    };
    render(
      <LocalizationProvider value={{ locale: 'en-US', timezone: 'UTC' } as any}>
        <SchemaRendererProvider dataSource={ds}>
          <LineItemsPanel
            schema={{ childObject: 'quote_line', relationshipField: 'quote', parentObject: 'quote', parentId: 'q1', columns: COLS, amountField: 'amount', totalField: 'total' } as any}
          />
        </SchemaRendererProvider>
      </LocalizationProvider>,
    );
    await screen.findByTestId('line-items-add');
    const saveButton = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    const save = async () => {
      fireEvent.click(saveButton());
      await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
      return batchTransaction.mock.calls[0][0] as Array<{ object: string; data: Record<string, unknown> }>;
    };
    return { save, saveButton };
  };

  it('a new line shows them and follows, and the amount and the stored total count them', async () => {
    const { save } = await mount();
    fireEvent.click(screen.getByTestId('line-items-add'));
    fireEvent.change(cell(0, 1)!, { target: { value: '3' } });
    await waitFor(() => expect(cell(0, 2)?.value).toBe('L-3'));
    expect(cell(0, 3)?.value).toBe('6');
    expect(screen.getByTestId('line-items-total').textContent).toBe('9');
    fireEvent.change(cell(0, 0)!, { target: { value: 'Bolts' } });
    const ops = await save();
    expect(ops.find((op) => op.object === 'quote_line')!.data).toMatchObject({ name: 'Bolts', days: 3, code: 'L-3', fee: 6, amount: 9 });
    expect(ops.find((op) => op.object === 'quote')!.data).toEqual({ total: 9 });
  });

  it('a stored line keeps its blank, and nothing is to be saved for it', async () => {
    const { saveButton } = await mount([{ id: 'l1', name: 'Stored', days: 1, code: null, fee: null, amount: null, quote: 'q1' }]);
    await waitFor(() => expect(cell(0, 1)?.value).toBe('1'));
    expect([cell(0, 2)?.value, cell(0, 3)?.value]).toEqual(['', '']);
    expect(saveButton().disabled).toBe(true);
  });
});
