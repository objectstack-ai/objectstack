/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46852 — the total a document stores (`totalField`) is one amount in one currency.
 * Lines in several currencies have none, and neither have lines in a currency
 * that is not the total's: the save empties the field and the lines say why.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { registerAllFields } from '@object-ui/fields';
import { LocalizationProvider } from '@object-ui/i18n';
import { MePermissionsProvider } from '@object-ui/permissions';
import { RecordContextProvider, SchemaRendererProvider } from '@object-ui/react';
import { LineItemsPanel } from './LineItemsPanel';
import { MasterDetailForm } from './MasterDetailForm';

registerAllFields();
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

type Currency = Record<string, unknown> | undefined;
const LINE: Currency = { currencyMode: 'record', currencyField: 'currency_code' };
const HEADER: Currency = { currencyMode: 'record', currencyField: 'claim.currency_code' };
const EUR: Currency = { currencyMode: 'fixed', defaultCurrency: 'EUR' };
const OWN_CODE: Currency = { currencyMode: 'record', currencyField: 'currency_code' };

const SEVERAL = 'No total is saved: the lines are in several currencies';

interface Case {
  /** The line amount's `currencyConfig`. */
  amount?: Currency;
  /** The document total's `currencyConfig`; `number` for a plain number field. */
  total?: Currency | 'number';
  /** `[code, amount]` of each stored line. */
  lines: [string | null, number][];
  claim?: Record<string, unknown>;
  /** The amount the server gives a line, where it computes it. */
  serverAmount?: (row: Record<string, any>) => number;
}

function server({ amount, total, lines, claim, serverAmount }: Case) {
  const objects: Record<string, any> = {
    claim: {
      name: 'claim',
      fields: {
        title: { type: 'text', label: 'Title' },
        currency_code: { type: 'text', label: 'Currency' },
        total: total === 'number' ? { type: 'number', label: 'Total' } : { type: 'currency', label: 'Total', ...(total ? { currencyConfig: total } : {}) },
      },
    },
    bill: {
      name: 'bill',
      fields: {
        claim: { type: 'master_detail', label: 'Claim', reference: 'claim' },
        item: { type: 'text', label: 'Item' },
        currency_code: { type: 'text', label: 'Currency' },
        amount: {
          type: 'currency', label: 'Amount',
          ...(amount ? { currencyConfig: amount } : {}),
          ...(serverAmount ? { expression: 'record.product.price' } : {}),
        },
      },
    },
  };
  const stored: Record<string, Record<string, any>> = {
    claim: { c1: { id: 'c1', title: 'Trip', total: 1301, ...claim } },
    bill: Object.fromEntries(lines.map(([code, n], i) => [`b${i}`, { id: `b${i}`, claim: 'c1', item: `Bill ${i}`, currency_code: code, amount: n }])),
  };
  const put = (object: string, id: string, data: Record<string, any>) => {
    const row = { ...stored[object][id], ...data, id };
    if (object === 'bill' && serverAmount) row.amount = serverAmount(row);
    stored[object][id] = row;
    return { ...row };
  };
  const dataSource: any = {
    getObjectSchema: vi.fn(async (name: string) => objects[name]),
    find: vi.fn(async (name: string) => ({ data: Object.values(stored[name]).map((r) => ({ ...r })) })),
    findOne: vi.fn(async (name: string, id: string) => ({ ...stored[name][id] })),
    create: vi.fn(),
    update: vi.fn(async (name: string, id: string, data: any) => put(name, id, data)),
    delete: vi.fn(),
    onMutation: () => () => {},
    batchTransaction: vi.fn(async (ops: any[]) => ({ results: ops.map((op) => put(op.object, op.id, op.data ?? {})) })),
  };
  return { dataSource, stored, objects };
}

const ALL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };

const DETAIL = {
  childObject: 'bill', relationshipField: 'claim', amountField: 'amount', totalField: 'total',
  columns: [{ name: 'item' }, { name: 'currency_code' }, { name: 'amount' }],
};

const hosts = {
  form: ({ dataSource }: ReturnType<typeof server>, detail: object) => (
    <MasterDetailForm
      dataSource={dataSource}
      schema={{ objectName: 'claim', mode: 'edit', recordId: 'c1', fields: ['title', 'currency_code'], details: [detail] } as any}
    />
  ),
  panel: ({ dataSource, stored, objects }: ReturnType<typeof server>, detail: object) => (
    <SchemaRendererProvider dataSource={dataSource}>
      <RecordContextProvider objectName="claim" recordId="c1" data={{ ...stored.claim.c1 }} objectSchema={objects.claim} dataSource={dataSource}>
        <LineItemsPanel schema={{ type: 'record:line_items', ...detail } as any} />
      </RecordContextProvider>
    </SchemaRendererProvider>
  ),
};

const note = () => screen.queryByTestId('line-items-no-total')?.textContent ?? null;

/** Opens the lines, changes the last one's item so that a save has something to write, and saves. */
async function editAndSave(host: keyof typeof hosts, of: Case, detail: object = DETAIL, within = (ui: React.ReactElement) => ui) {
  const held = server(of);
  const { container } = render(
    <LocalizationProvider value={{ locale: 'en-US', timezone: 'UTC', currency: 'USD' } as any}>{within(hosts[host](held, detail))}</LocalizationProvider>,
  );
  const item = await screen.findByDisplayValue(`Bill ${of.lines.length - 1}`);
  await act(async () => { fireEvent.change(item, { target: { value: 'Changed' } }); });
  const said = note();
  if (host === 'form') await act(async () => { fireEvent.submit(container.querySelector('form')!); });
  else await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
  await waitFor(() => expect(held.dataSource.batchTransaction).toHaveBeenCalled());
  await waitFor(() => expect(Object.values(held.stored.bill).at(-1)!.item).toBe('Changed'));
  return { ...held, said, total: () => held.stored.claim.c1.total };
}

describe.each(['form', 'panel'] as const)('the %s', (host) => {
  it('lines in two currencies: the stored total is emptied, and the lines say why', async () => {
    const { total, said } = await editAndSave(host, { amount: LINE, lines: [['JPY', 1200], ['USD', 101]] });
    expect(said).toBe(SEVERAL);
    expect(total()).toBeNull();
  });

  it('a plain number total is no home for the sum of two currencies either', async () => {
    const { total, said } = await editAndSave(host, { amount: LINE, total: 'number', lines: [['JPY', 1200], ['USD', 101]] });
    expect(said).toBe(SEVERAL);
    expect(total()).toBeNull();
  });

  it('lines in one currency that is not the total\'s: no total under a false sign', async () => {
    const { total, said } = await editAndSave(host, { amount: LINE, lines: [['JPY', 1200], ['JPY', 800]] });
    expect(said).toBe('No total is saved: the lines are in JPY and the total is in USD');
    expect(total()).toBeNull();
  });

  it.each<[string, Case, number]>([
    ['each line in the total\'s currency', { amount: LINE, lines: [['USD', 1200], ['USD', 101.5]] }, 1301.5],
    ['each line in the document\'s own currency, the total too', { amount: LINE, total: OWN_CODE, claim: { currency_code: 'JPY' }, lines: [['JPY', 1200], ['JPY', 800]] }, 2000],
    ['amounts that follow the document\'s currency, the total too', { amount: HEADER, total: OWN_CODE, claim: { currency_code: 'EUR' }, lines: [[null, 10], [null, 20]] }, 30],
    ['a fixed currency on both', { amount: EUR, total: EUR, lines: [[null, 10], [null, 20]] }, 30],
    ['amounts in the organization\'s currency', { lines: [[null, 10], [null, 20]] }, 30],
    ['amounts that state no currency under a document that has one', { total: OWN_CODE, claim: { currency_code: 'EUR' }, lines: [[null, 10], [null, 20]] }, 30],
    ['yen into a plain number total', { amount: LINE, total: 'number', lines: [['JPY', 1200], ['JPY', 800]] }, 2000],
  ])('%s: the sum is stored and nothing is said', async (_case, of, sum) => {
    const { total, said } = await editAndSave(host, of);
    expect(said).toBeNull();
    expect(total()).toBe(sum);
  });

  it('an amount the server gives in a second currency empties the total after the save', async () => {
    // The grid holds no amount for the changed line, so it knows of yen alone.
    const { dataSource, total, said } = await editAndSave(host, {
      amount: LINE, total: OWN_CODE, claim: { currency_code: 'JPY' }, lines: [['JPY', 1200], ['USD', null as unknown as number]],
      serverAmount: (row) => (row.currency_code === 'USD' ? 101 : 1200),
    });
    expect(said).toBeNull();
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledWith('claim', 'c1', { total: null }));
    expect(total()).toBeNull();
  });

  it('a reader who is not sent the lines\' currency writes no total: yen and dollars look alike to them', async () => {
    // The server leaves the codes out of what it sends them.
    const closed = { objects: { claim: ALL, bill: ALL }, fields: { 'bill.currency_code': { readable: false, editable: false } } };
    const { dataSource, total, said } = await editAndSave(
      host, { amount: LINE, lines: [[null, 1200], [null, 101]] }, DETAIL,
      (ui) => (
        <MePermissionsProvider
          initialPermissions={{ authenticated: true, userId: 'u1', tenantId: null, roles: [], permissionSets: [], systemPermissions: [], ...closed } as any}
        >
          {ui}
        </MePermissionsProvider>
      ),
    );
    expect(said).toBeNull();
    expect(dataSource.batchTransaction.mock.calls[0][0].map((op: any) => op.object)).toEqual(['bill']);
    expect(total()).toBe(1301);
  });

  it('with no `totalField` nothing is stored and nothing is said', async () => {
    const { totalField: _none, ...detail } = DETAIL;
    const { total, said } = await editAndSave(host, { amount: LINE, lines: [['JPY', 1200], ['USD', 101]] }, detail);
    expect(said).toBeNull();
    expect(total()).toBe(1301);
  });
});

it('the note follows the lines: one currency again, and the total is back', async () => {
  const held = server({ amount: LINE, lines: [['USD', 1200], ['JPY', 101]] });
  render(<LocalizationProvider value={{ locale: 'en-US', timezone: 'UTC', currency: 'USD' } as any}>{hosts.form(held, DETAIL)}</LocalizationProvider>);
  const code = await screen.findByDisplayValue('JPY');
  await waitFor(() => expect(note()).toBe(SEVERAL));
  await act(async () => { fireEvent.change(code, { target: { value: 'USD' } }); });
  expect(note()).toBeNull();
});
