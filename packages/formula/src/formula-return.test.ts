// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #22727 — `inferFormulaReturn`, the declaration authoring stamps onto a
 * formula field. The card's two pins are the first two describes:
 *
 *  - a formula over a currency field declares the currency result;
 *  - CONTROL: a numeric formula stays `number`.
 *
 * Everything this function cannot prove to be money must answer exactly what
 * `inferExpressionType` answered before it existed, so the control is asserted
 * against that function directly rather than against remembered literals.
 */

import { describe, it, expect } from 'vitest';
import { FieldSchema } from '@objectstack/spec/data';

import { inferFormulaReturn, type FormulaSourceField } from './formula-return';
import { inferExpressionType } from './validate';

const USD = { currencyMode: 'fixed', defaultCurrency: 'USD' } as const;
const EUR = { currencyMode: 'fixed', defaultCurrency: 'EUR' } as const;

/** A host object's declared field map, as `ObjectSchema.fields` carries it. */
const FIELDS: Readonly<Record<string, FormulaSourceField>> = {
  amount: { type: 'currency', currencyConfig: USD },
  tax: { type: 'currency', currencyConfig: USD },
  fee_eur: { type: 'currency', currencyConfig: EUR },
  budget: { type: 'currency' },
  spent: { type: 'currency', currencyConfig: { currencyMode: 'dynamic' } },
  probability: { type: 'percent' },
  quantity: { type: 'number' },
  hours: { type: 'number' },
  discount_rate: { type: 'number' },
  flag: { type: 'boolean' },
  name: { type: 'text' },
  start_date: { type: 'date' },
  rollup: { type: 'summary' },
  weighted: { type: 'formula', returnType: 'currency', currencyConfig: USD },
  count_formula: { type: 'formula', returnType: 'number' },
  account: { type: 'lookup' },
  // A formula that declares no `returnType`: its unit cannot be read.
  subtotal: { type: 'formula' },
  broken: { type: 'currency', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'US' } },
  // `fixed` with no code: the spec refuses it rather than filling in CNY (#27157).
  fixed_no_code: { type: 'currency', currencyConfig: { currencyMode: 'fixed' } },
};

const NAMES = Object.keys(FIELDS);

/** The declaration as `inferExpressionType` alone would stamp it. */
function plainStamp(source: string): { returnType?: string } {
  const t = inferExpressionType(source, { fields: NAMES });
  return t === 'unknown' ? {} : { returnType: t };
}

describe('a formula over a currency field declares the currency result', () => {
  it('stamps `currency` and copies a fixed source currency', () => {
    expect(inferFormulaReturn('record.amount * 0.1', FIELDS))
      .toEqual({ returnType: 'currency', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } });
  });

  it('nested to the last level its author has, beside `null` as alone (#46989)', () => {
    const deep = `${'record.tax - ('.repeat(29)}record.tax - record.amount${')'.repeat(29)}`;
    const money = { returnType: 'currency', currencyConfig: USD };
    expect(inferFormulaReturn(deep, FIELDS)).toEqual(money);
    expect(inferFormulaReturn(`record.amount > 1 ? ${deep} : null`, FIELDS)).toEqual(money);
  });

  it('a dynamic source declares no currencyConfig — absent IS dynamic, as on a currency field', () => {
    expect(inferFormulaReturn('record.budget * 2', FIELDS)).toEqual({ returnType: 'currency' });
    // An explicit `dynamic` config reads the same as none.
    expect(inferFormulaReturn('record.budget - record.spent', FIELDS)).toEqual({ returnType: 'currency' });
  });

  it('the two money formulas the example apps ship are proven', () => {
    // examples/app-crm `opportunity.expected_revenue` (amount: currency, probability: percent).
    expect(inferFormulaReturn(
      '(record.amount == null ? 0 : record.amount) * (record.probability == null ? 0 : record.probability) / 100',
      FIELDS,
    )).toEqual({ returnType: 'currency', currencyConfig: USD });
    // examples/app-showcase `project.budget_remaining` (budget, spent: both currency, dynamic).
    expect(inferFormulaReturn(
      '(record.budget == null ? 0 : record.budget) - (record.spent == null ? 0 : record.spent)',
      FIELDS,
    )).toEqual({ returnType: 'currency' });
  });

  it('keeps the unit through the unit-preserving shapes', () => {
    const money = { returnType: 'currency', currencyConfig: USD };
    for (const source of [
      'record.amount + record.tax',
      'record.amount - record.tax',
      'record.amount + 10',
      '-record.amount',
      'record.amount / record.quantity',
      'record.amount * (1 - record.discount_rate)',
      'record.amount * record.probability / 100',
      'round(record.amount)',
      'abs(record.amount - record.tax)',
      'max(record.amount - record.tax, 0)',
      'coalesce(record.amount, 0)',
      'record.flag ? record.amount : null',
      'record.flag ? record.amount * 2 : null',
      'record.flag ? record.amount : record.tax',
      'record.weighted * 2',
    ]) {
      expect(inferFormulaReturn(source, FIELDS), source).toEqual(money);
    }
  });

  it('every stamped declaration is a legal formula field', () => {
    for (const source of ['record.amount * 0.1', 'record.budget * 2']) {
      const decl = inferFormulaReturn(source, FIELDS);
      const r = FieldSchema.safeParse({ name: 'f', label: 'F', type: 'formula', expression: source, ...decl });
      expect(r.success, `${source}: ${r.success ? '' : JSON.stringify(r.error.issues)}`).toBe(true);
    }
  });
});

describe('CONTROL — a numeric formula stays `number`', () => {
  it('a formula over plain quantities stamps `number`, with no currency', () => {
    expect(inferFormulaReturn('record.quantity * 2', FIELDS)).toEqual({ returnType: 'number' });
    expect(inferFormulaReturn('record.count_formula + 1', FIELDS)).toEqual({ returnType: 'number' });
  });

  it('nothing it cannot prove is money: a numeric expression over declared non-money units, or one that is not numeric, gets exactly the plain inference', () => {
    for (const source of [
      'record.quantity * 2',
      'record.amount > 100',
      'upper(record.name)',
      'today()',
      'record.amount + record.name',
      'size(record.name)',
    ]) {
      expect(inferFormulaReturn(source, FIELDS), source).toEqual(plainStamp(source));
      expect(inferFormulaReturn(source, FIELDS).returnType, source).not.toBe('currency');
    }
  });

  it('CONTROL — a `count` roll-up is a plain number: no amount is read', () => {
    const withCount = { ...FIELDS, line_count: { type: 'summary', summaryOperations: { object: 'line', function: 'count' } } };
    expect(inferFormulaReturn('record.line_count * 2', withCount)).toEqual({ returnType: 'number' });
  });
  it('without the host\'s fields it never claims money, nor proves a plain number: no read has a declared unit', () => {
    // #35631 — every read names a field the (empty) map does not declare, so
    // the numeric path is unproven; the CEL type alone would say `number`.
    expect(inferExpressionType('record.amount * 0.1')).toBe('number');
    expect(inferFormulaReturn('record.amount * 0.1')).toEqual({});
    expect(inferFormulaReturn('record.budget - record.spent')).toEqual({});
    // A constant needs no field: the unit proof succeeds.
    expect(inferFormulaReturn('2 * 3')).toEqual({ returnType: 'number' });
    // A non-numeric result is not on the numeric path.
    expect(inferFormulaReturn('record.amount > 100')).toEqual({ returnType: 'boolean' });
  });

  it('an empty, missing or non-string source declares nothing', () => {
    expect(inferFormulaReturn('', FIELDS)).toEqual({});
    expect(inferFormulaReturn('   ', FIELDS)).toEqual({});
    expect(inferFormulaReturn(null, FIELDS)).toEqual({});
    expect(inferFormulaReturn(undefined, FIELDS)).toEqual({});
    expect(inferFormulaReturn({ source: 1 } as never, FIELDS)).toEqual({});
  });

  it('reads an expression envelope the way it reads a string', () => {
    expect(inferFormulaReturn({ dialect: 'cel', source: 'record.amount * 0.1' }, FIELDS))
      .toEqual(inferFormulaReturn('record.amount * 0.1', FIELDS));
  });

  it('an expression that does not type-check is never money', () => {
    expect(inferFormulaReturn('record.amount *', FIELDS)).toEqual({});
  });
});

describe('#35631 — an amount the proof cannot follow is unproven, never `number`', () => {
  // A `number` answer is read by a stamp as "proved not money", so it may
  // withdraw a declared `currency`; each shape below reads an amount (or a
  // roll-up that may sum one) and fails the proof, so it answers `{}`.
  const UNPROVEN_OVER_MONEY = [
    // Shapes that answered `number` before #35631 — each pinned as `{}` now.
    'record.amount * 1.0 + record.fee_eur * 1.0', // two currencies meeting
    '100 / record.amount', // anything divided by an amount
    'record.rollup * 0.9', // a roll-up operand
    'record.amount % 3', // a remainder of an amount
    'record.broken * 2', // a source whose currency does not parse
    'record.fixed_no_code * 2', // a fixed source with no code (#27157)
    'double(record.amount) * double(record.tax)', // an amount times an amount
    // Shapes that already answered `{}` (the CEL type is `dyn`): unchanged.
    'record.amount * record.tax',
    'record.quantity / record.amount',
    'record.amount + record.quantity',
    'record.amount + record.fee_eur',
    'record.amount + record.budget',
    'record.flag ? record.amount : record.fee_eur',
    'max(record.amount, record.quantity)',
    'sqrt(record.amount)', // a function the proof does not name
    'record.weighted * record.weighted',
    // Reads whose unit cannot be read — each answered `number` before.
    'record.account.balance * 0.9', // a hop through a reference
    'record.subtotal * 0.2', // a formula that declares no returnType
    "record['amount'] * 0.1", // the indexed spelling of an amount
    // The optional spellings read through `orValue`: a bare `record.?amount`
    // is an optional, which cel-js does not type as a number, so
    // `record.?amount * 0.1` answers `{}` with or without the unit check and
    // pins nothing. Unwrapped, the read types `double` and is judged.
    'record.?amount.orValue(0) * 0.1', // the optional spelling
    "record[?'amount'].orValue(0) * 0.1", // the optional indexed spelling
    'record.unknown_field * 2', // a name the map does not declare
    // One shape per leg of the unit check.
    '100 / record.weighted', // a formula declared `currency`
    '100 / amount', // a bare identifier naming an amount
  ];

  it('each answers `{}`', () => {
    for (const source of UNPROVEN_OVER_MONEY) {
      expect(inferFormulaReturn(source, FIELDS), source).toEqual({});
    }
  });

  it('CONTROL — proven money still stamps `currency` with its config, and quantities still stamp `number`', () => {
    expect(inferFormulaReturn('record.amount * 0.1', FIELDS))
      .toEqual({ returnType: 'currency', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } });
    expect(inferFormulaReturn('record.quantity * 2', FIELDS)).toEqual({ returnType: 'number' });
  });

  it('CONTROL — every spelling of a quantity read, and a formula declared `number`, still answers `number`', () => {
    for (const source of [
      "record['quantity'] * 2",
      'record.?quantity.orValue(0) * 2',
      "record[?'quantity'].orValue(0) * 2",
      'record.count_formula * 2',
      'quantity * 2',
      'record.probability * 2',
    ]) {
      expect(inferFormulaReturn(source, FIELDS), source).toEqual(plainStamp(source));
      expect(inferFormulaReturn(source, FIELDS), source).toEqual({ returnType: 'number' });
    }
  });
});

describe('#35815 — a proven plain number whose CEL type is `dyn` answers `number`', () => {
  // A field read is `dyn` to cel-js, so an operator over two field reads types
  // `dyn` and the CEL type alone proves nothing. The unit proof read both
  // operands' declared units: the result is a plain number, proved not money,
  // so a stamp may withdraw a declared `currency` on it.
  it('field-over-field quantity arithmetic answers `number`', () => {
    for (const source of [
      'record.quantity * record.hours',
      'record.quantity / record.hours',
      'record.quantity + record.hours',
      'quantity * hours', // bare identifiers resolve like `record.<field>`
      'record.flag ? record.quantity : record.hours',
      'max(record.quantity, record.probability)',
    ]) {
      expect(inferExpressionType(source, { fields: NAMES }), source).toBe('unknown');
      expect(inferFormulaReturn(source, FIELDS), source).toEqual({ returnType: 'number' });
    }
  });

  it('a ratio of two amounts in one currency answers `number`', () => {
    expect(inferExpressionType('record.amount / record.tax', { fields: NAMES })).toBe('unknown');
    expect(inferFormulaReturn('record.amount / record.tax', FIELDS)).toEqual({ returnType: 'number' });
    expect(inferFormulaReturn('record.budget / record.spent', FIELDS)).toEqual({ returnType: 'number' });
  });

  it('CONTROL — money over two field reads still stamps `currency`, and an unproven `dyn` stays `{}`', () => {
    expect(inferFormulaReturn('record.amount * record.quantity', FIELDS))
      .toEqual({ returnType: 'currency', currencyConfig: USD });
    for (const source of [
      'record.amount / record.fee_eur', // a ratio across two currencies
      'record.quantity / record.amount', // a quantity divided by an amount
      'record.amount * record.tax', // an amount times an amount
      'record.quantity * record.subtotal', // a formula that declares no returnType
      'record.quantity * record.rollup', // a roll-up operand
      'record.quantity * record.name', // a text operand
      'record.quantity * record.unknown_field', // a name the map does not declare
    ]) {
      expect(inferFormulaReturn(source, FIELDS), source).toEqual({});
    }
  });

  it('accepted limit — a quantity read through a relationship stays unproven: its unit is not in the host map', () => {
    // The producer header records this limit: the related object's fields are
    // not an input, so the leaf's unit cannot be read.
    expect(inferExpressionType('record.account.employee_count * 2', { fields: NAMES })).toBe('number');
    expect(inferFormulaReturn('record.account.employee_count * 2', FIELDS)).toEqual({});
  });
});

describe('a formula over a record-mode amount carries the record currency (ADR-0144 D2)', () => {
  const RECORD = { currencyMode: 'record', currencyField: 'currency_code' } as const;
  const RECORD_FIELDS: Readonly<Record<string, FormulaSourceField>> = {
    currency_code: { type: 'text' },
    other_code: { type: 'text' },
    amount: { type: 'currency', currencyConfig: RECORD },
    tax: { type: 'currency', currencyConfig: RECORD },
    fee: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'other_code' } },
    budget: { type: 'currency' },
    usd: { type: 'currency', currencyConfig: USD },
    quantity: { type: 'number' },
  };

  it('stamps `record` mode with the source amount\'s code field, never the tenant default', () => {
    expect(inferFormulaReturn('record.amount * 0.1', RECORD_FIELDS))
      .toEqual({ returnType: 'currency', currencyConfig: RECORD });
    expect(inferFormulaReturn('record.amount + record.tax', RECORD_FIELDS))
      .toEqual({ returnType: 'currency', currencyConfig: RECORD });
    expect(inferFormulaReturn('round(record.amount * record.quantity)', RECORD_FIELDS))
      .toEqual({ returnType: 'currency', currencyConfig: RECORD });
  });

  it('an amount over its own currency is a plain ratio', () => {
    expect(inferFormulaReturn('record.tax / record.amount', RECORD_FIELDS).returnType).not.toBe('currency');
  });

  it('two different currencies meeting are not one amount', () => {
    for (const source of [
      'record.amount + record.fee', // two code fields
      'record.amount + record.budget', // record + the tenant default
      'record.amount + record.usd', // record + fixed USD
    ]) {
      expect(inferFormulaReturn(source, RECORD_FIELDS).returnType, source).not.toBe('currency');
    }
  });
});
