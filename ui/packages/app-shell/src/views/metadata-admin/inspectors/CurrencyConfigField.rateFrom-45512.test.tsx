// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0144 D5 as amended, in the Studio field editor: a `homeAmount` may name
 * the record whose exchange rate it takes over, `rateFrom: '<lookup>.<amount>'`.
 * The picker offers the pairs the spec accepts, on this object and on another,
 * and a stored pair reads as the author's pick. The spec is the oracle: what is
 * picked must parse, and what is left out must be refused.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { ObjectSchema } from '@objectstack/spec/data';
// The source's dynamic imports, paid during collection and never inside a case's
// clock (`check:test-source-alias`).
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/lint';
import { homeAmountCandidates, rateFromCandidates, rateFromLookups, setHomeAmountPointer } from './CurrencyConfigField';

const state = vi.hoisted(() => ({
  objects: {} as Record<string, unknown>,
  reads: [] as string[],
  /** Unset: every read answers at once. Set: reads wait for it. */
  gate: undefined as Promise<void> | undefined,
}));

vi.mock('../useMetadata', () => {
  const client = {
    list: vi.fn().mockResolvedValue([]),
    listDrafts: vi.fn().mockResolvedValue([]),
    get: vi.fn(async (_type: string, name: string) => {
      state.reads.push(name);
      if (state.gate) await state.gate;
      return state.objects[name];
    }),
    withPreviewDrafts() {
      return client;
    },
  };
  return { useMetadataClient: () => client };
});

vi.mock('../previews/useObjectFields', () => ({
  useObjectFields: () => ({ fields: [], loading: false, error: null }),
}));

import { ObjectFieldInspector } from './ObjectFieldInspector';

afterEach(() => {
  cleanup();
  state.objects = {};
  state.reads = [];
  state.gate = undefined;
});

beforeAll(() => {
  for (const m of ['hasPointerCapture', 'setPointerCapture', 'releasePointerCapture'] as const) {
    if (!Element.prototype[m]) {
      // @ts-expect-error test shim
      Element.prototype[m] = m === 'hasPointerCapture' ? () => false : () => {};
    }
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
});

type Fields = Record<string, Record<string, unknown>>;

const HOME = { field: 'amount_home', rateDate: 'bill_date', rateField: 'amount_rate' };
const amount = (homeAmount: Record<string, unknown> | undefined, label = 'Amount') => ({
  type: 'currency',
  label,
  currencyConfig: { currencyMode: 'record', currencyField: 'currency_code', ...(homeAmount ? { homeAmount } : {}) },
});
const lookup = (reference: string, extra: Record<string, unknown> = { deleteBehavior: 'restrict' }) => ({ type: 'lookup', label: 'Lookup', reference, ...extra });
const BASE: Fields = {
  currency_code: { type: 'text', label: 'Currency', valueDomain: 'iso_4217_currency' },
  bill_date: { type: 'date', label: 'Bill date' },
  amount_home: { type: 'currency', label: 'Home', readonly: true },
  amount_rate: { type: 'number', label: 'Rate', readonly: true },
};
/** A bill that may reverse another bill, or a contract; the other lookups cannot carry a rate. */
const BILL = (homeAmount: Record<string, unknown> | undefined = HOME): Fields => ({
  ...BASE,
  reverses: lookup('bill'),
  contract: lookup('contract'),
  loose: lookup('bill', {}),
  several: lookup('bill', { deleteBehavior: 'restrict', multiple: true }),
  amount: amount(homeAmount),
});
const CONTRACT = {
  name: 'contract',
  label: 'Contract',
  fields: { ...BASE, value: amount(HOME, 'Value'), plain: amount(undefined, 'Plain') },
};

const entriesOf = (fields: Fields) => Object.entries(fields).map(([name, def]) => ({ name, def }));
const parses = (fields: Fields) => ObjectSchema.safeParse({ name: 'bill', label: 'Bill', fields }).success;
const PICKER = 'Take the rate from';

function renderAmount(initial: Fields) {
  const onPatch = vi.fn();
  function Live() {
    const [fields, setFields] = React.useState(initial);
    return (
      <ObjectFieldInspector
        type="object"
        name="bill"
        draft={{ name: 'bill', fields }}
        selection={{ kind: 'field', id: 'amount' }}
        onPatch={(patch) => {
          onPatch(patch);
          setFields(patch.fields as Fields);
        }}
        onClearSelection={vi.fn()}
        onSelectionChange={vi.fn()}
        readOnly={false}
        locale="en-US"
      />
    );
  }
  render(<Live />);
  const saved = () => onPatch.mock.calls.at(-1)![0].fields as Fields;
  const savedHome = () => (saved().amount.currencyConfig as { homeAmount?: unknown }).homeAmount;
  return { onPatch, saved, savedHome };
}

async function options(label: string) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: label }), { key: 'ArrowDown' });
  await waitFor(() => expect(screen.queryAllByRole('option').length).toBeGreaterThan(0));
  return screen.getAllByRole('option').map((o) => o.textContent);
}
async function pick(label: string, option: string) {
  await options(label);
  // A field pick reads `Label (pointer)` (objectstack#46635); the cases name the pointer.
  fireEvent.click(screen.getByRole('option', { name: (name) => name === option || name.endsWith(` (${option})`) }));
}

describe('Studio homeAmount editor: the record whose rate is taken over (ADR-0144 D5 as amended)', () => {
  it('lists the single-value lookups that restrict deletion, with the amounts that store a rate', () => {
    const entries = entriesOf(BILL());
    expect(rateFromLookups(entries, 'amount').map((l) => l.via)).toEqual(['reverses', 'contract']);
    const targets = { bill: entries, contract: entriesOf(CONTRACT.fields) };
    expect(rateFromCandidates(entries, 'amount', targets)).toEqual(['reverses.amount', 'contract.value']);
    expect(rateFromCandidates(entries, 'amount', {})).toEqual([]);
  });

  it('ORACLE: a pair offered on this object parses, and each one left out is refused', () => {
    expect(parses(BILL({ ...HOME, rateFrom: 'reverses.amount' }))).toBe(true);
    for (const rateFrom of ['loose.amount', 'several.amount', 'reverses.amount_home', 'reverses.gone']) {
      expect(parses(BILL({ ...HOME, rateFrom })), rateFrom).toBe(false);
    }
  });

  it('two amounts on one rate field are offered one source of it, whichever is declared first', () => {
    const OWN = { field: 'tax_home', rateDate: 'bill_date', rateField: 'tax_rate' };
    const target = entriesOf({
      ...BASE, tax_home: BASE.amount_home, tax_rate: BASE.amount_rate, value: amount(HOME), tax: amount(OWN),
    });
    const sharer = amount({ ...HOME, field: 'fee_home', rateFrom: 'contract.value' }, 'Fee');
    for (const fields of [{ ...BILL(), fee: sharer }, { fee: sharer, ...BILL() }]) {
      const offered = rateFromCandidates(entriesOf(fields), 'amount', { contract: target });
      expect(offered).toEqual(['contract.value']);
    }
    // CONTROL: on a rate field of its own, the amount may take either rate.
    const alone = { ...BILL({ ...HOME, rateField: 'other_rate' }), other_rate: BASE.amount_rate, fee: sharer };
    expect(rateFromCandidates(entriesOf(alone), 'amount', { contract: target })).toEqual(['contract.value', 'contract.tax']);
  });

  it('a rate field is offered to a second amount only when both name the same lookup, as the spec judges', () => {
    const shared = (rateFrom?: string): Fields => ({
      ...BILL({ ...HOME, rateFrom: 'reverses.amount' }),
      fee: amount({ field: 'fee_home', rateDate: 'bill_date', rateField: 'amount_rate', ...(rateFrom ? { rateFrom } : {}) }, 'Fee'),
      fee_home: BASE.amount_home,
    });
    expect(homeAmountCandidates(entriesOf(shared()), 'fee').rateField).toEqual([]);
    expect(parses(shared())).toBe(false);
    expect(homeAmountCandidates(entriesOf(shared('reverses.fee')), 'fee').rateField).toEqual(['amount_rate']);
    expect(parses(shared('reverses.fee'))).toBe(true);
  });

  it('is drawn once the three required fields are set; a pair picked is saved, and the object parses', async () => {
    const { saved, savedHome } = renderAmount(BILL({ field: 'amount_home', rateDate: 'bill_date', rateField: 'amount_rate' }));
    expect(screen.getByRole('combobox', { name: PICKER })).toHaveTextContent('The document date');
    await pick(PICKER, 'reverses.amount');
    expect(savedHome()).toEqual({ ...HOME, rateFrom: 'reverses.amount' });
    expect(parses(saved())).toBe(true);
    await pick(PICKER, '— The document date —');
    expect(savedHome()).toEqual(HOME);
    cleanup();
    renderAmount({ ...BILL(), amount: amount(undefined) });
    expect(screen.getByRole('combobox', { name: 'Rate field' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: PICKER })).toBeNull();
  });

  it('offers the amounts of another object once it is read, and reads this one from the draft', async () => {
    state.objects = { contract: CONTRACT };
    renderAmount(BILL());
    await waitFor(async () => expect(await options(PICKER)).toEqual(['— The document date —', 'Lookup (reverses.amount)', 'Lookup (contract.value)']));
    expect(state.reads).toEqual(['contract']);
  });

  it('a stored pair reads as the pick while its object is read, and as not found once that object lacks the amount', async () => {
    state.objects = { contract: CONTRACT };
    let open = () => {};
    state.gate = new Promise<void>((resolve) => { open = resolve; });
    renderAmount(BILL({ ...HOME, rateFrom: 'contract.gone' }));
    const picker = screen.getByRole('combobox', { name: PICKER });
    expect(picker).toHaveTextContent('contract.gone');
    expect(picker).not.toHaveTextContent('not found');
    open();
    await waitFor(() => expect(picker).toHaveTextContent('not found'));
  });

  it('another pointer changed keeps the pair; the three cleared drop it with the homeAmount', async () => {
    const stored = { ...HOME, rateFrom: 'reverses.amount' };
    const { onPatch, saved, savedHome } = renderAmount({ ...BILL(stored), other_rate: BASE.amount_rate });
    await pick('Rate field', 'other_rate');
    expect(savedHome()).toEqual({ ...stored, rateField: 'other_rate' });
    onPatch.mockClear();
    await pick('Home amount field', '— Not stored —');
    await pick('Document date', '— Pick a date field —');
    expect(onPatch).not.toHaveBeenCalled();
    await pick('Rate field', '— Pick a number field —');
    expect(onPatch).toHaveBeenCalledTimes(1);
    expect(saved().amount.currencyConfig).toEqual({ currencyMode: 'record', currencyField: 'currency_code' });
    expect(parses(saved())).toBe(true);
    expect(setHomeAmountPointer({ homeAmount: { rateField: 'r', rateFrom: 'a.b' } }, 'rateField', '')).toEqual({});
  });
});
