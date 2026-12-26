// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0144 D5] `currencyConfig.homeAmount: { field, rateDate, rateField }` —
 * a `record`-mode amount declares, by pointer, where the engine stores it
 * converted into the home currency, which date picks the rate, and where the
 * rate used is stored.
 *
 * Two doors, as for `currencyField`: `CurrencyConfigSchema` refuses what one
 * config can see (`homeAmount` outside `record`, a missing, empty or unknown
 * pointer), and the object's `superRefine` refuses what the pointers name.
 * The home and rate fields are platform-written, marked with the existing
 * `readonly: true`.
 */

import { describe, it, expect } from 'vitest';

import { CurrencyConfigSchema } from './field.zod';
import { ObjectExtensionSchema, ObjectSchema } from './object.zod';
import { ObjectStackDefinitionSchema, defineStack } from '../stack.zod';

const HOME = { field: 'amount_home', rateDate: 'invoice_date', rateField: 'amount_rate' } as const;
const RECORD = { currencyMode: 'record', currencyField: 'currency_code', homeAmount: HOME } as const;

/** The fields every accepted invoice carries; a case overrides one of them. */
const BASE_FIELDS = {
  currency_code: { type: 'text', label: 'Currency', valueDomain: 'iso_4217_currency' },
  invoice_date: { type: 'date', label: 'Invoice date' },
  amount: { type: 'currency', label: 'Amount', currencyConfig: RECORD },
  amount_home: { type: 'currency', label: 'Amount (home)', readonly: true },
  amount_rate: { type: 'number', label: 'Rate used', readonly: true },
} as const;

function invoice(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const fields: Record<string, unknown> = { ...BASE_FIELDS, ...overrides };
  for (const [k, v] of Object.entries(fields)) if (v === undefined) delete fields[k];
  return { name: 'invoice', label: 'Invoice', fields };
}

/** The issues of a refused object parse, reduced to what an author is shown. */
function objectIssues(input: unknown): Array<{ code: string; path: string; message: string }> {
  const r = ObjectSchema.safeParse(input);
  if (r.success) return [];
  return r.error.issues.map((i) => ({ code: i.code, path: i.path.join('.'), message: i.message }));
}

const AT = 'fields.amount.currencyConfig.homeAmount';

describe('`CurrencyConfigSchema`: `homeAmount` under `record` only, three required pointers', () => {
  it('accepts a `record` config with all three pointers, keeping them in the parse output', () => {
    const r = CurrencyConfigSchema.safeParse(RECORD);
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.homeAmount).toEqual(HOME);
    expect(CurrencyConfigSchema.parse(r.data)).toEqual(r.data);
  });

  it('a `record` config without `homeAmount` parses as before, with no key added', () => {
    const r = CurrencyConfigSchema.parse({ currencyMode: 'record', currencyField: 'currency_code' });
    expect(JSON.stringify(r)).toBe('{"currencyMode":"record","currencyField":"currency_code"}');
  });

  it.each([
    ['fixed', { currencyMode: 'fixed', defaultCurrency: 'USD' }],
    ['dynamic', { currencyMode: 'dynamic' }],
    ['dynamic (defaulted)', {}],
  ] as const)('refuses `homeAmount` under `%s`, at the key, with the remedy', (_mode, config) => {
    const r = CurrencyConfigSchema.safeParse({ ...config, homeAmount: HOME });
    expect(r.success).toBe(false);
    if (r.success) return;
    expect(r.error.issues).toHaveLength(1);
    expect(r.error.issues[0]!.code).toBe('custom');
    expect(r.error.issues[0]!.path).toEqual(['homeAmount']);
    expect(r.error.issues[0]!.message).toMatch(/^`homeAmount` is read only under `currencyMode: 'record'`/);
  });

  it.each(['field', 'rateDate', 'rateField'] as const)('refuses a `homeAmount` without `%s` (every pointer is required)', (key) => {
    const { [key]: _dropped, ...rest } = HOME;
    const r = CurrencyConfigSchema.safeParse({ ...RECORD, homeAmount: rest });
    expect(r.success).toBe(false);
    if (r.success) return;
    expect(r.error.issues.map((i) => i.path.join('.'))).toEqual([`homeAmount.${key}`]);
    expect(r.error.issues[0]!.code).toBe('invalid_type');
    expect(r.error.issues[0]!.message).toMatch(new RegExp(`^\`homeAmount\` needs \`${key}\`, the name of `));
  });

  it.each(['field', 'rateDate', 'rateField'] as const)('refuses an empty `homeAmount.%s`, at the pointer', (key) => {
    const r = CurrencyConfigSchema.safeParse({ ...RECORD, homeAmount: { ...HOME, [key]: '' } });
    expect(r.success).toBe(false);
    if (r.success) return;
    expect(r.error.issues.map((i) => i.path.join('.'))).toEqual([`homeAmount.${key}`]);
    expect(r.error.issues[0]!.message).toMatch(new RegExp(`^\`homeAmount\\.${key}\` names a field: an empty name points at nothing`));
  });

  it('refuses an unknown key inside `homeAmount`, steering a near-miss to the declared pointer', () => {
    const r = CurrencyConfigSchema.safeParse({ ...RECORD, homeAmount: { field: 'amount_home', rateDate: 'invoice_date', rate: 'amount_rate' } });
    expect(r.success).toBe(false);
    if (r.success) return;
    const paths = r.error.issues.map((i) => i.path.join('.'));
    expect(paths).toContain('homeAmount.rateField');
    const unknown = r.error.issues.find((i) => i.code === 'unrecognized_keys');
    expect(unknown?.message).toContain('rateField');
  });
});

describe('the object judges what `homeAmount` names', () => {
  it('accepts the honest shape: a readonly `dynamic` home field, a date, a readonly number rate field', () => {
    expect(objectIssues(invoice())).toEqual([]);
    // A `datetime` document date and a home field with an explicit `dynamic` config are honest too.
    expect(objectIssues(invoice({
      invoice_date: { type: 'datetime', label: 'Issued at' },
      amount_home: { type: 'currency', label: 'Amount (home)', readonly: true, currencyConfig: { currencyMode: 'dynamic' } },
    }))).toEqual([]);
    const once = ObjectSchema.parse(invoice());
    expect(ObjectSchema.parse(once)).toEqual(once);
  });

  it('two amounts with the same code field and document date may share one rate field', () => {
    expect(objectIssues(invoice({
      tax: { type: 'currency', label: 'Tax', currencyConfig: { ...RECORD, homeAmount: { ...HOME, field: 'tax_home' } } },
      tax_home: { type: 'currency', label: 'Tax (home)', readonly: true },
    }))).toEqual([]);
  });

  describe('`homeAmount.field`', () => {
    it('refuses a pointer into nothing, naming the candidates', () => {
      const issues = objectIssues(invoice({
        amount: { type: 'currency', label: 'Amount', currencyConfig: { ...RECORD, homeAmount: { ...HOME, field: 'home' } } },
      }));
      expect(issues).toHaveLength(1);
      expect(issues[0]!.code).toBe('custom');
      expect(issues[0]!.path).toBe(`${AT}.field`);
      expect(issues[0]!.message).toMatch(/^`amount\.currencyConfig\.homeAmount\.field` names `home`, but object `invoice` declares no other field `home`/);
      expect(issues[0]!.message).toContain('candidates: `amount_home`');
    });

    it('refuses a pointer at the amount itself', () => {
      const issues = objectIssues(invoice({
        amount: { type: 'currency', label: 'Amount', currencyConfig: { ...RECORD, homeAmount: { ...HOME, field: 'amount' } } },
      }));
      expect(issues.map((i) => i.path)).toEqual([`${AT}.field`]);
      expect(issues[0]!.message).toContain('declares no other field `amount`');
    });

    it('refuses a pointer at a field that is not `currency` (a `number`, a currency `formula`)', () => {
      for (const home of [
        { type: 'number', label: 'Amount (home)', readonly: true },
        { type: 'formula', label: 'Amount (home)', expression: 'record.amount', returnType: 'currency' },
      ]) {
        const issues = objectIssues(invoice({ amount_home: home }));
        expect(issues.map((i) => i.path), home.type).toEqual([`${AT}.field`]);
        expect(issues[0]!.message).toMatch(new RegExp(`^\`amount\\.currencyConfig\\.homeAmount\\.field\` names \`amount_home\`, a \`${home.type}\` field`));
      }
    });

    it.each([
      ['fixed', { currencyMode: 'fixed', defaultCurrency: 'CNY' }],
      ['record', { currencyMode: 'record', currencyField: 'currency_code' }],
    ] as const)('refuses a `%s`-mode home field: metadata never names the home currency', (mode, currencyConfig) => {
      const issues = objectIssues(invoice({ amount_home: { type: 'currency', label: 'Amount (home)', readonly: true, currencyConfig } }));
      expect(issues.map((i) => i.path)).toEqual([`${AT}.field`]);
      expect(issues[0]!.message).toMatch(new RegExp(`^\`amount\\.currencyConfig\\.homeAmount\\.field\` names \`amount_home\`, a \`${mode}\`-mode currency field`));
    });

    it('refuses a home field another amount already stores into', () => {
      const issues = objectIssues(invoice({
        tax: { type: 'currency', label: 'Tax', currencyConfig: RECORD },
      }));
      expect(issues.map((i) => i.path)).toEqual(['fields.tax.currencyConfig.homeAmount.field']);
      expect(issues[0]!.message).toContain('already the home field of `amount`');
    });
  });

  describe('`homeAmount.rateDate`', () => {
    it('refuses a pointer into nothing, naming the date candidates', () => {
      const issues = objectIssues(invoice({
        amount: { type: 'currency', label: 'Amount', currencyConfig: { ...RECORD, homeAmount: { ...HOME, rateDate: 'doc_date' } } },
      }));
      expect(issues).toHaveLength(1);
      expect(issues[0]!.code).toBe('custom');
      expect(issues[0]!.path).toBe(`${AT}.rateDate`);
      expect(issues[0]!.message).toMatch(/^`amount\.currencyConfig\.homeAmount\.rateDate` names `doc_date`, but object `invoice` declares no field `doc_date`/);
      expect(issues[0]!.message).toContain('candidates: `invoice_date`');
    });

    it('refuses a pointer at a field that is not `date` / `datetime`, and says nothing defaults to `created_at`', () => {
      const issues = objectIssues(invoice({ invoice_date: { type: 'text', label: 'Invoice date' } }));
      expect(issues.map((i) => i.path)).toEqual([`${AT}.rateDate`]);
      expect(issues[0]!.message).toMatch(/^`amount\.currencyConfig\.homeAmount\.rateDate` names `invoice_date`, a `text` field/);
      expect(issues[0]!.message).toContain('nothing defaults to `created_at`');
    });
  });

  describe('`homeAmount.rateField`', () => {
    it('refuses a pointer into nothing', () => {
      const issues = objectIssues(invoice({ amount_rate: undefined }));
      expect(issues).toHaveLength(1);
      expect(issues[0]!.code).toBe('custom');
      expect(issues[0]!.path).toBe(`${AT}.rateField`);
      expect(issues[0]!.message).toMatch(/^`amount\.currencyConfig\.homeAmount\.rateField` names `amount_rate`, but object `invoice` declares no field `amount_rate`/);
      expect(issues[0]!.message).toContain('the object has none');
    });

    it('refuses a pointer at a field that is not `number`', () => {
      const issues = objectIssues(invoice({ amount_rate: { type: 'currency', label: 'Rate used', readonly: true } }));
      expect(issues.map((i) => i.path)).toEqual([`${AT}.rateField`]);
      expect(issues[0]!.message).toMatch(/^`amount\.currencyConfig\.homeAmount\.rateField` names `amount_rate`, a `currency` field/);
    });

    it('refuses a rate field shared with an amount that names another document date', () => {
      const issues = objectIssues(invoice({
        due_date: { type: 'date', label: 'Due date' },
        tax: { type: 'currency', label: 'Tax', currencyConfig: { ...RECORD, homeAmount: { ...HOME, field: 'tax_home', rateDate: 'due_date' } } },
        tax_home: { type: 'currency', label: 'Tax (home)', readonly: true },
      }));
      expect(issues.map((i) => i.path)).toEqual(['fields.tax.currencyConfig.homeAmount.rateField']);
      expect(issues[0]!.message).toContain('already stores the rate of `amount`');
    });
  });

  describe('the home and rate fields are platform-written (`readonly: true`, no `expression`)', () => {
    it.each(['amount_home', 'amount_rate'] as const)('refuses `%s` without `readonly: true`', (name) => {
      const issues = objectIssues(invoice({ [name]: { ...BASE_FIELDS[name], readonly: false } }));
      const key = name === 'amount_home' ? 'field' : 'rateField';
      expect(issues.map((i) => i.path)).toEqual([`${AT}.${key}`]);
      expect(issues[0]!.code).toBe('custom');
      expect(issues[0]!.message).toContain('does not declare `readonly: true`');
      expect(issues[0]!.message).toContain(`Add \`readonly: true\` to \`${name}\``);
    });

    it.each(['amount_home', 'amount_rate'] as const)('refuses `%s` declaring an `expression`', (name) => {
      const issues = objectIssues(invoice({ [name]: { ...BASE_FIELDS[name], expression: 'record.amount' } }));
      const key = name === 'amount_home' ? 'field' : 'rateField';
      expect(issues.map((i) => i.path)).toEqual([`${AT}.${key}`]);
      expect(issues[0]!.message).toContain('declares an `expression`');
    });

    it.each(['amount_home', 'amount_rate'] as const)('names both faults in one issue when `%s` has neither mark', (name) => {
      const issues = objectIssues(invoice({ [name]: { ...BASE_FIELDS[name], readonly: false, expression: 'record.amount' } }));
      const key = name === 'amount_home' ? 'field' : 'rateField';
      expect(issues.map((i) => i.path)).toEqual([`${AT}.${key}`]);
      expect(issues[0]!.code).toBe('custom');
      expect(issues[0]!.message).toContain('does not declare `readonly: true`');
      expect(issues[0]!.message).toContain('declares an `expression`');
      expect(issues[0]!.message).toContain(`Add \`readonly: true\` to \`${name}\` and delete its \`expression\``);
    });
  });

  it('refuses `homeAmount` on a `formula` amount, at `homeAmount`, judging no pointer', () => {
    const issues = objectIssues(invoice({
      amount: { type: 'formula', label: 'Net', expression: 'record.gross * 0.9', returnType: 'currency', currencyConfig: RECORD },
      gross: { type: 'currency', label: 'Gross' },
      amount_rate: undefined,
    }));
    expect(issues.map((i) => i.path)).toEqual([AT]);
    expect(issues[0]!.code).toBe('custom');
    expect(issues[0]!.message).toMatch(/^`amount\.currencyConfig\.homeAmount` is declared on a `formula` field of object `invoice`, which computes its value on read/);
  });
});

// #30103 — ruling 6469382727: an exchange rate carries scale 12. The engine
// stores the rate row's own value in the rate field whatever `scale` the field
// declares, so a declared `scale` below 12 only rounds the rate a reader sees.
// Judged through the stack parse `os validate` and `os compile` run
// (`ObjectStackDefinitionSchema.safeParse`), so the pins hold the door an
// author actually meets, not only the object schema.
describe('`homeAmount.rateField` declares no `scale` below the rate\'s twelve decimals', () => {
  const stackIssues = (rate: Record<string, unknown>): Array<{ code: string; path: string; message: string }> => {
    const r = ObjectStackDefinitionSchema.safeParse({ objects: [invoice({ amount_rate: { ...BASE_FIELDS.amount_rate, ...rate } })] });
    if (r.success) return [];
    return r.error.issues.map((i) => ({ code: i.code, path: i.path.join('.'), message: i.message }));
  };

  it('refuses `scale: 4`, at the pointer, naming the field and the floor 12, with the prescription', () => {
    const issues = stackIssues({ scale: 4 });
    expect(issues).toHaveLength(1);
    expect(issues[0]!.code).toBe('custom');
    expect(issues[0]!.path).toBe(`objects.0.${AT}.rateField`);
    expect(issues[0]!.message).toMatch(
      /^`amount\.currencyConfig\.homeAmount\.rateField` names `amount_rate`, a `number` field declaring `scale: 4`, below the 12 decimal places an exchange rate carries\./,
    );
    expect(issues[0]!.message).toContain('Declare `scale: 12` (or more) on `amount_rate`, or delete its `scale`');
    // A runtime string carries no tracker number.
    expect(issues[0]!.message).not.toMatch(/#\d/);
  });

  it('refuses every declared `scale` below 12 (0 and 11, the edges)', () => {
    for (const scale of [0, 11]) {
      const issues = stackIssues({ scale });
      expect(issues.map((i) => i.path), String(scale)).toEqual([`objects.0.${AT}.rateField`]);
      expect(issues[0]!.message).toContain(`declaring \`scale: ${scale}\``);
    }
  });

  it.each([12, 14])('accepts `scale: %i` — the full rate shows, padded at most', (scale) => {
    expect(stackIssues({ scale })).toEqual([]);
  });

  it('accepts an undeclared `scale`: a `number` field then declares no fixed width and shows every stored digit', () => {
    expect('scale' in BASE_FIELDS.amount_rate).toBe(false);
    expect(stackIssues({})).toEqual([]);
  });

  it('judges the shared column once: two amounts storing one rate into a `scale: 4` field meet one issue', () => {
    const r = ObjectStackDefinitionSchema.safeParse({ objects: [invoice({
      amount_rate: { ...BASE_FIELDS.amount_rate, scale: 4 },
      tax: { type: 'currency', label: 'Tax', currencyConfig: { ...RECORD, homeAmount: { ...HOME, field: 'tax_home' } } },
      tax_home: { type: 'currency', label: 'Tax (home)', readonly: true },
    })] });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.path.join('.'))).toEqual([`objects.0.${AT}.rateField`]);
  });
});

describe('`homeAmount.rateFrom`: the amount takes over the rate of the record a lookup names', () => {
  const REVERSES = { type: 'lookup', label: 'Reverses', reference: 'invoice', deleteBehavior: 'restrict' } as const;
  const from = (rateFrom: string, home: Record<string, unknown> = {}) =>
    ({ type: 'currency', label: 'Amount', currencyConfig: { ...RECORD, homeAmount: { ...HOME, ...home, rateFrom } } });
  const following = (overrides: Record<string, unknown> = {}) =>
    invoice({ reverses: REVERSES, amount: from('reverses.amount'), ...overrides });

  it('accepts a restrict lookup of the object itself, naming the amount that declares its own `homeAmount`', () => {
    expect(objectIssues(following())).toEqual([]);
    const once = ObjectSchema.parse(following());
    expect(ObjectSchema.parse(once)).toEqual(once);
  });

  it.each([
    ['one segment', 'reverses'],
    ['three segments', 'reverses.reverses.amount'],
    ['an empty segment', 'reverses.'],
    ['an empty string', ''],
    ['a name that is no machine name', 'Reverses.amount'],
  ])('refuses %s at the config, with the spelling', (_what, rateFrom) => {
    const r = CurrencyConfigSchema.safeParse({ ...RECORD, homeAmount: { ...HOME, rateFrom } });
    expect(r.success).toBe(false);
    if (r.success) return;
    expect(r.error.issues.map((i) => i.path.join('.'))).toEqual(['homeAmount.rateFrom']);
    expect(r.error.issues[0]!.message).toMatch(/^`homeAmount\.rateFrom` is `LOOKUP\.AMOUNT`/);
  });

  it('steers a misspelled key to `rateFrom`', () => {
    const r = CurrencyConfigSchema.safeParse({ ...RECORD, homeAmount: { ...HOME, rateSource: 'reverses.amount' } });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]!.message).toContain('rateFrom');
  });

  it.each([
    ['no such field', undefined, /names no other field of 'invoice'\. .*declare one/],
    ['a master_detail', { type: 'master_detail', label: 'Parent', reference: 'invoice' }, /a 'master_detail' field of 'invoice', which makes the record part of/],
    ['a lookup that holds several records', { ...REVERSES, multiple: true }, /holds several records/],
    ['a lookup with the default delete behavior', { type: 'lookup', label: 'Reverses', reference: 'invoice' }, /would clear it.*Add `deleteBehavior: 'restrict'` to 'reverses'/],
    ['a cascade lookup', { ...REVERSES, deleteBehavior: 'cascade' }, /would delete this one with it/],
  ])('refuses a first segment that is %s, at the pointer', (_what, reverses, message) => {
    const issues = objectIssues(following({ reverses }));
    expect(issues.map((i) => i.path)).toEqual([`${AT}.rateFrom`]);
    expect(issues[0]!.message).toMatch(message);
  });

  it('refuses a second segment that stores no rate, naming the amounts that do', () => {
    for (const [target, why] of [['amount_home', 'which stores none'], ['gone', "declares no field 'gone'"]] as const) {
      const issues = objectIssues(following({ amount: from(`reverses.${target}`) }));
      expect(issues.map((i) => i.path)).toEqual([`${AT}.rateFrom`]);
      expect(issues[0]!.message).toContain(why);
      expect(issues[0]!.message).toContain("candidates: 'reverses.amount'");
    }
  });

  it('two amounts share one rate field only when both take their rate through the same lookup', () => {
    const tax = (config: unknown) => ({
      tax: { type: 'currency', label: 'Tax', currencyConfig: config },
      tax_home: { type: 'currency', label: 'Tax (home)', readonly: true },
    });
    expect(objectIssues(following(tax(from('reverses.tax', { field: 'tax_home' }).currencyConfig)))).toEqual([]);
    const issues = objectIssues(following(tax({ ...RECORD, homeAmount: { ...HOME, field: 'tax_home' } })));
    expect(issues.map((i) => i.path)).toEqual(['fields.tax.currencyConfig.homeAmount.rateField']);
    expect(issues[0]!.message).toContain('another `rateFrom` lookup');
  });

  describe('an amount on another object is judged where the stack holds both', () => {
    const creditNote = (rateFrom: string) => ({
      ...following({ reverses: undefined, invoice: REVERSES, amount: from(rateFrom) }), name: 'credit_note', label: 'Credit note',
    });
    const errorsOf = (stack: Record<string, unknown>): string[] => {
      try {
        defineStack(stack as never);
        return [];
      } catch (e) {
        return [(e as Error).message];
      }
    };
    const stackOf = (...objects: unknown[]) => ({ manifest: { id: 'com.example.books', name: 'books', version: '1.0.0', type: 'app' }, objects });

    it('accepts an amount that stores its rate', () => {
      expect(errorsOf(stackOf(invoice(), creditNote('invoice.amount')))).toEqual([]);
    });

    it('refuses one that stores none', () => {
      const [message] = errorsOf(stackOf(invoice(), creditNote('invoice.amount_home')));
      expect(message).toContain("Object 'credit_note' field 'amount' currencyConfig.homeAmount.rateFrom: 'invoice.amount_home' takes the rate of 'invoice.amount_home'");
    });

    it('gives no verdict over an object the stack does not hold', () => {
      expect(objectIssues(creditNote('invoice.amount_home'))).toEqual([]);
    });
  });
});

describe('an object extension judges `homeAmount` over the fields it adds', () => {
  const FEE = {
    fee: { ...BASE_FIELDS.amount, currencyConfig: { ...RECORD, homeAmount: { field: 'fee_home', rateDate: 'invoice_date', rateField: 'fee_rate' } } },
    fee_home: BASE_FIELDS.amount_home,
    fee_rate: BASE_FIELDS.amount_rate,
  };
  const issues = (fields: Record<string, unknown>) => {
    const r = ObjectExtensionSchema.safeParse({ extend: 'invoice', fields });
    return r.success ? [] : r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  };

  it('takes one whose two results it adds; the code and the document date may be the object\'s own', () => {
    expect(issues(FEE)).toEqual([]);
  });

  it.each([
    ['fee_home', 'field', /`ext_fee_home: Field\.currency\(\{ readonly: true \}\)`/],
    ['fee_rate', 'rateField', /`ext_fee_rate: Field\.number\(\{ readonly: true \}\)`/],
  ])('refuses a result it does not add, `%s`, with a remedy under another name', (name, key, example) => {
    const { [name as 'fee_home']: _left, ...rest } = FEE;
    const [issue, ...more] = issues(rest);
    expect(more).toEqual([]);
    expect(issue!.path).toBe(`fields.fee.currencyConfig.homeAmount.${key}`);
    expect(issue!.message).toContain('which this extension of `invoice` does not add');
    expect(issue!.message).toContain('If `fee` is an amount of the object, declare both result fields of the object again');
    expect(issue!.message).toMatch(example);
  });

  it('asks of what it adds what an object is asked', () => {
    const refused = (change: Record<string, unknown>) => issues({ ...FEE, ...change }).map((i) => i.message);
    expect(refused({ fee_home: { ...FEE.fee_home, readonly: false } })).toEqual([expect.stringContaining('does not declare `readonly: true`')]);
    expect(refused({ fee_rate: { ...FEE.fee_rate, scale: 4 } })).toEqual([expect.stringContaining('below the 12 decimal places')]);
    expect(refused({ invoice_date: { type: 'text' } })).toEqual([expect.stringContaining('a `text` field on object `invoice`')]);
    expect(issues({ ...FEE, fee: { ...FEE.fee, type: 'number' } })).toEqual([{ path: 'fields.fee.currencyConfig.homeAmount', message: expect.any(String) }]);
  });

  it('names the plain example where the refused name is another one', () => {
    const homeAmount = { ...FEE.fee.currencyConfig.homeAmount, field: 'amount_home' };
    expect(issues({ ...FEE, fee: { ...FEE.fee, currencyConfig: { ...FEE.fee.currencyConfig, homeAmount } } }).map((i) => i.message))
      .toEqual([expect.stringContaining('`fee_home: Field.currency({ readonly: true })`')]);
  });
});
