// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `validate-form-total-visibility.ts`: a parent total a form adds up from line
 * amounts that a person who may change the lines may not read. The lead
 * fixture is the shape measured on a real server: `amount` is computed from
 * `price`, a set hides `price` and edits the lines, and the stored total stays
 * at its old value while the lines change.
 *
 * And a total over amounts that are each in the currency their line names: the
 * form stores none when the lines are in several.
 */

import { describe, it, expect } from 'vitest';
import { RuntimeAuthoringIssueSchema } from '@objectstack/spec/api';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { FORM_TOTAL_AMOUNT_UNREADABLE, FORM_TOTAL_SEVERAL_CURRENCIES, validateFormTotalVisibility } from './validate-form-total-visibility.js';
import { FORM_TOTAL_VISIBILITY_USER_TEXT } from './validate-form-total-visibility.user-text.js';
import { validateReactPageProps } from './validate-react-page-props.js';
import { validateRollupSourceVisibility } from './validate-rollup-source-visibility.js';
import { FINDING_USER_TEXT_CATALOG, findingUserMessage } from './finding-user-text.js';
import { AUTHORING_RULES } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

type AnyRec = Record<string, unknown>;

const cel = (source: string) => ({ dialect: 'cel', source });

const invoice = (total: AnyRec = { type: 'currency' }): AnyRec => ({
  name: 'invoice',
  label: 'Invoice',
  fields: { number: { type: 'text' }, total: { label: 'Total', ...total } },
});

const line = (fields: AnyRec = {}, extra: AnyRec = {}): AnyRec => ({
  name: 'invoice_line',
  label: 'Invoice line',
  fields: {
    invoice: { type: 'master_detail', reference: 'invoice' },
    product: { type: 'lookup', reference: 'product' },
    quantity: { type: 'number' },
    price: { type: 'currency' },
    amount: { type: 'currency', label: 'Amount', expression: cel('record.quantity * record.price') },
    ...fields,
  },
  ...extra,
});

const product = (cost: AnyRec = {}): AnyRec => ({ name: 'product', fields: { name: { type: 'text' }, cost: { type: 'currency', ...cost } } });

const EDIT = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const READ = { allowRead: true };

/** A set that reads invoices and products and changes the lines, unless a case says otherwise. */
const set = (name: string, extra: AnyRec = {}, lines: AnyRec = EDIT): AnyRec => ({
  name,
  objects: { invoice: EDIT, invoice_line: lines, product: READ },
  ...extra,
});

const HIDES_PRICE = { fields: { 'invoice_line.price': { readable: false } } };

const ENTRY = { childObject: 'invoice_line', relationshipField: 'invoice', amountField: 'amount', totalField: 'total' };

const panel = (props: AnyRec = {}): AnyRec => ({ type: 'record:line_items', properties: { ...ENTRY, ...props } });

const page = (component: AnyRec = panel()): AnyRec => ({
  name: 'invoice_detail',
  label: 'Invoice detail',
  type: 'record',
  object: 'invoice',
  regions: [{ name: 'main', components: [component] }],
});

const stack = (over: AnyRec = {}): AnyRec => ({
  objects: [invoice(), line(), product()],
  permissions: [set('clerk', HIDES_PRICE)],
  pages: [page()],
  ...over,
});

const rules = (s: AnyRec): string[] => validateFormTotalVisibility(s).map((f) => f.rule);

describe('validateFormTotalVisibility · what it reports', () => {
  it('names the total, the set and the hidden operand, at the totalField key', () => {
    const findings = validateFormTotalVisibility(stack());
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'warning',
      rule: FORM_TOTAL_AMOUNT_UNREADABLE,
      where: 'page "invoice_detail" · record:line_items',
      path: 'pages[0].regions[0].components[0].properties.totalField',
      userTextParams: { page: 'Invoice detail', object: 'Invoice', total: 'Total', child: 'Invoice line', amount: 'Amount' },
    });
    for (const name of ['"invoice.total"', '"clerk"', '"invoice_line.price"', '"invoice_line.amount"']) {
      expect(findings[0].message).toContain(name);
    }
    expect(findings[0].hint).toContain(
      "summaryOperations: { object: 'invoice_line', function: 'sum', field: 'amount', relationshipField: 'invoice' }",
    );
  });

  it('the remedy it prescribes is quiet', () => {
    const summary = {
      type: 'summary',
      summaryOperations: { object: 'invoice_line', function: 'sum', field: 'amount', relationshipField: 'invoice' },
    };
    const { totalField: _dropped, ...kept } = ENTRY;
    const fixed = stack({
      objects: [invoice(summary), line(), product()],
      pages: [page({ type: 'record:line_items', properties: kept })],
    });
    expect(rules(fixed)).toEqual([]);
    // [#46116] The set hides the price the amount is computed from and still reads
    // the roll-up: the roll-up's own rule says so, as the explanation tells.
    expect(validateRollupSourceVisibility(fixed).map((f) => [f.severity, f.rule, f.where])).toEqual([
      ['warning', 'security-rollup-source-unreadable', 'permission set "clerk" · summary field "invoice.total"'],
    ]);
    // Hiding the total from that set leaves nothing to report.
    const hidden = stack({
      objects: [invoice(summary), line(), product()],
      permissions: [set('clerk', { fields: { 'invoice_line.price': { readable: false }, 'invoice.total': { readable: false } } })],
      pages: [page({ type: 'record:line_items', properties: kept })],
    });
    expect(rules(hidden)).toEqual([]);
    expect(validateRollupSourceVisibility(hidden)).toEqual([]);
  });

  it.each<[string, AnyRec[], AnyRec]>([
    ['the amount itself', [invoice(), line(), product()], { fields: { 'invoice_line.amount': { readable: false } } }],
    [
      'an operand of another computed field',
      [
        invoice(),
        line({
          net: { type: 'currency', expression: cel('record.quantity * record.price') },
          amount: { type: 'currency', expression: 'record.net * 1.1' },
        }),
        product(),
      ],
      HIDES_PRICE,
    ],
    [
      'a field of a referenced record',
      [invoice(), line({ amount: { type: 'currency', expression: cel('record.quantity * record.product.cost') } }), product()],
      { fields: { 'product.cost': { readable: false } } },
    ],
  ])('reports a set that may not read %s', (_case, objects, extra) => {
    expect(rules(stack({ objects, permissions: [set('clerk', extra)] }))).toEqual([FORM_TOTAL_AMOUNT_UNREADABLE]);
  });

  it('reports a set without the capability a field asks for, and not one that holds it', () => {
    const objects = [invoice(), line({ price: { type: 'currency', requiredPermissions: ['view_price'] } }), product()];
    const lacking = validateFormTotalVisibility(stack({ objects, permissions: [set('clerk')] }));
    expect(lacking.map((f) => f.rule)).toEqual([FORM_TOTAL_AMOUNT_UNREADABLE]);
    expect(lacking[0].message).toContain('"view_price"');
    expect(rules(stack({ objects, permissions: [set('clerk', { systemPermissions: ['view_price'] })] }))).toEqual([]);
  });

  it('names every set the same field is kept from, in one finding', () => {
    const findings = validateFormTotalVisibility(
      stack({ permissions: [set('clerk', HIDES_PRICE), set('boss'), set('temp', HIDES_PRICE)] }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('"clerk" and "temp"');
    expect(findings[0].message).not.toContain('boss');
  });

  it('with no set that changes the lines, judges requiredPermissions alone', () => {
    const gated = [invoice(), line({ price: { type: 'currency', requiredPermissions: ['view_price'] } }), product()];
    for (const permissions of [undefined, [], [set('viewer', HIDES_PRICE, READ)]]) {
      expect(rules(stack({ objects: gated, permissions }))).toEqual([FORM_TOTAL_AMOUNT_UNREADABLE]);
      expect(rules(stack({ permissions }))).toEqual([]);
    }
  });

  it('a formula amount is told to become a stored one first', () => {
    const objects = [invoice(), line({ amount: { type: 'formula', expression: cel('record.quantity * record.price') } }), product()];
    expect(validateFormTotalVisibility(stack({ objects }))[0].hint).toContain('A formula cannot be summed');
    expect(validateFormTotalVisibility(stack())[0].hint).not.toContain('A formula cannot be summed');
  });

  it('[#46116] an amount that reads a linked record, itself or through another field, gets the plain remedy', () => {
    const first = 'reads a linked record';
    const hidesCost = [set('clerk', { fields: { 'product.cost': { readable: false } } })];
    const direct = line({ amount: { type: 'currency', expression: cel('record.quantity * record.product.cost') } });
    const through = line({
      unit: { type: 'currency', expression: cel('record.product.cost * 2') },
      amount: { type: 'currency', expression: cel('record.quantity * record.unit') },
    });
    for (const lines of [direct, through]) {
      const [finding] = validateFormTotalVisibility(stack({ objects: [invoice(), lines, product()], permissions: hidesCost }));
      // A stored amount is computed with the platform's rights, whoever saves: no step before the roll-up.
      expect(finding.hint).not.toContain(first);
      expect(finding.hint).toContain("type: 'summary'");
    }
  });

  it('sees a field an object extension adds', () => {
    const { price: _price, ...rest } = line().fields as AnyRec;
    const objects = [invoice(), { ...line(), fields: rest }, product()];
    const objectExtensions = [{ extend: 'invoice_line', fields: { price: { type: 'currency', requiredPermissions: ['view_price'] } } }];
    expect(rules(stack({ objects, objectExtensions, permissions: [set('clerk')] }))).toEqual([FORM_TOTAL_AMOUNT_UNREADABLE]);
  });
});

describe('validateFormTotalVisibility · where the entry stands', () => {
  it('judges each detail of an object-master-detail-form against the form\'s object', () => {
    const form = (objectName: string): AnyRec => ({
      type: 'object-master-detail-form',
      properties: { objectName, details: [{ childObject: 'product' }, ENTRY] },
    });
    const found = validateFormTotalVisibility(stack({ pages: [page(form('invoice'))] }));
    expect(found.map((f) => f.path)).toEqual(['pages[0].regions[0].components[0].properties.details[1].totalField']);
    expect(rules(stack({ pages: [page(form('product'))] }))).toEqual([]);
  });

  it('reads parentObject before the page\'s object', () => {
    const elsewhere = { ...page(panel({ parentObject: 'invoice' })), object: 'product' };
    expect(rules(stack({ pages: [elsewhere] }))).toEqual([FORM_TOTAL_AMOUNT_UNREADABLE]);
    expect(rules(stack({ pages: [page(panel({ parentObject: 'product' }))] }))).toEqual([]);
  });

  it('judges <ObjectForm subforms> in a react page, from that rule\'s own parse', () => {
    const react = (entry: string): AnyRec => ({
      name: 'invoice_entry',
      kind: 'react',
      source: `export default function Page() {
        return <ObjectForm objectName="invoice" mode="create" subforms={[${entry}]} />;
      }`,
    });
    const totalOf = (s: AnyRec) => validateReactPageProps(s).filter((f) => f.rule === FORM_TOTAL_AMOUNT_UNREADABLE);
    const full = `{ childObject: 'invoice_line', relationshipField: 'invoice', amountField: 'amount', totalField: 'total' }`;
    const found = totalOf(stack({ pages: [react(full)] }));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: 'warning', path: 'pages[0].source › subforms[0].totalField' });
    // Controls: nobody is kept from the amount; the entry is built at run time.
    expect(totalOf(stack({ pages: [react(full)], permissions: [set('clerk')] }))).toEqual([]);
    expect(totalOf(stack({ pages: [react('entry')] }))).toEqual([]);
    // The page walk leaves a react page to that rule, so nothing is said twice.
    expect(rules(stack({ pages: [react(full)] }))).toEqual([]);
  });
});

describe('validateFormTotalVisibility · amounts in several currencies', () => {
  const LINE_CODE = { currencyMode: 'record', currencyField: 'currency_code' };
  const inCurrency = (currencyConfig: AnyRec | undefined, total?: AnyRec): AnyRec[] => [
    invoice(total),
    line({ currency_code: { type: 'text' }, amount: { type: 'currency', label: 'Amount', ...(currencyConfig ? { currencyConfig } : {}) } }),
    product(),
  ];
  const over = (objects: AnyRec[], more: AnyRec = {}) => stack({ objects, permissions: [set('clerk')], ...more });

  it('names the total, the amount and the line\'s code field, and the way to one total', () => {
    const findings = validateFormTotalVisibility(over(inCurrency(LINE_CODE)));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'warning',
      rule: FORM_TOTAL_SEVERAL_CURRENCIES,
      where: 'page "invoice_detail" · record:line_items',
      path: 'pages[0].regions[0].components[0].properties.totalField',
      userTextParams: { page: 'Invoice detail', object: 'Invoice', total: 'Total', child: 'Invoice line', amount: 'Amount' },
    });
    for (const name of ['"invoice.total"', '"invoice_line.amount"', '"currency_code"']) expect(findings[0].message).toContain(name);
    expect(findings[0].hint).toContain('currencyConfig.homeAmount on "invoice_line.amount"');
    // The total follows the document's currency with the amount: left in the organization's, it is emptied.
    expect(findings[0].hint).toContain(`currencyField: 'invoice.CODE_FIELD' on "invoice_line.amount"`);
    expect(findings[0].hint).toContain(`currencyConfig: { currencyMode: 'record', currencyField: 'CODE_FIELD' } on "invoice.total"`);
  });

  it('names no currency path through a lookup, which the spec refuses', () => {
    const objects = inCurrency(LINE_CODE);
    (objects[1].fields as AnyRec).invoice = { type: 'lookup', reference: 'invoice' };
    const [finding] = validateFormTotalVisibility(over(objects));
    expect(finding.hint).toContain("currencyField: 'MASTER_DETAIL_FIELD.CODE_FIELD'");
  });

  it('names the home amount the line stores already', () => {
    const [finding] = validateFormTotalVisibility(over(inCurrency({ ...LINE_CODE, homeAmount: { field: 'amount_home' } })));
    expect(finding.hint).toContain(
      "summaryOperations: { object: 'invoice_line', function: 'sum', field: 'amount_home', relationshipField: 'invoice' }",
    );
  });

  it('needs no permission set, and stands beside the finding on who may read the amount', () => {
    expect(rules(over(inCurrency(LINE_CODE), { permissions: [] }))).toEqual([FORM_TOTAL_SEVERAL_CURRENCIES]);
    const hidden = set('clerk', { fields: { 'invoice_line.amount': { readable: false } } });
    expect(rules(over(inCurrency(LINE_CODE), { permissions: [hidden] }))).toEqual([FORM_TOTAL_SEVERAL_CURRENCIES, FORM_TOTAL_AMOUNT_UNREADABLE]);
    // Neither advises a roll-up of the amount itself, which the server refuses.
    for (const [config, field, says] of [
      [LINE_CODE, 'HOME_AMOUNT_FIELD', 'First store each line\'s home amount'],
      [{ ...LINE_CODE, homeAmount: { field: 'amount_home' } }, 'amount_home', 'Roll up its home amount "invoice_line.amount_home"'],
    ] as const) {
      const hints = validateFormTotalVisibility(over(inCurrency(config), { permissions: [hidden] })).map((f) => f.hint);
      expect(hints).toHaveLength(2);
      for (const hint of hints) expect(hint).toContain(`field: '${field}', relationshipField: 'invoice' }, currencyConfig: { currencyMode: 'dynamic' }`);
      expect(hints[1]).toContain(says);
      for (const hint of hints) expect(hint).toContain('Give the rate field the same field permissions as the amount; the home amount follows the amount by itself. Then delete totalField');
    }
  });

  it('judges a master-detail form\'s entry and <ObjectForm subforms> too', () => {
    const form = { type: 'object-master-detail-form', properties: { objectName: 'invoice', details: [ENTRY] } };
    expect(rules(over(inCurrency(LINE_CODE), { pages: [page(form)] }))).toEqual([FORM_TOTAL_SEVERAL_CURRENCIES]);
    const react = {
      name: 'invoice_entry',
      kind: 'react',
      source: `export default function Page() {
        return <ObjectForm objectName="invoice" mode="create" subforms={[{ childObject: 'invoice_line', amountField: 'amount', totalField: 'total' }]} />;
      }`,
    };
    const found = validateReactPageProps(over(inCurrency(LINE_CODE), { pages: [react] })).filter((f) => f.rule === FORM_TOTAL_SEVERAL_CURRENCIES);
    expect(found.map((f) => [f.severity, f.path])).toEqual([['warning', 'pages[0].source › subforms[0].totalField']]);
  });

  it.each<[string, AnyRec[]]>([
    ['the amount follows the document\'s currency', inCurrency({ currencyMode: 'record', currencyField: 'invoice.currency_code' })],
    ['the amount is fixed', inCurrency({ currencyMode: 'fixed', defaultCurrency: 'EUR' })],
    ['the amount is in the organization\'s currency', inCurrency({ currencyMode: 'dynamic' })],
    ['the amount declares no currency', inCurrency(undefined)],
    ['the server works the total out', inCurrency(LINE_CODE, { type: 'summary' })],
  ])('says nothing when %s', (_case, objects) => {
    expect(rules(over(objects))).toEqual([]);
  });

  it('renders in every platform locale, each naming what it is about', () => {
    expect(Object.keys(FORM_TOTAL_VISIBILITY_USER_TEXT[FORM_TOTAL_SEVERAL_CURRENCIES]).sort()).toEqual([...PLATFORM_LOCALE_TAGS].sort());
    const [finding] = validateFormTotalVisibility(over(inCurrency(LINE_CODE)));
    const sentences = PLATFORM_LOCALE_TAGS.map((tag) => findingUserMessage(finding, [tag]) ?? '');
    expect(new Set(sentences).size).toBe(PLATFORM_LOCALE_TAGS.length);
    for (const sentence of sentences) {
      for (const name of ['Invoice detail', 'Invoice line', 'Amount', 'Total']) expect(sentence).toContain(name);
      expect(sentence).not.toContain('undefined');
    }
  });
});

describe('validateFormTotalVisibility · silence', () => {
  it.each<[string, AnyRec]>([
    ['everyone who changes the lines reads the amount', { permissions: [set('clerk')] }],
    ['the set that hides the price only reads the lines', { permissions: [set('clerk'), set('viewer', HIDES_PRICE, READ)] }],
    ['the hidden field is not one the amount reads', { permissions: [set('clerk', { fields: { 'invoice_line.product': { readable: false } } })] }],
    ['the entry saves no total', { pages: [page(panel({ totalField: undefined }))] }],
    ['the total is a summary', { objects: [invoice({ type: 'summary' }), line(), product()] }],
    ['the total is a formula', { objects: [invoice({ type: 'formula', expression: 'record.number' }), line(), product()] }],
    ['the total is a stored computed field', { objects: [invoice({ type: 'currency', expression: '1 + 1' }), line(), product()] }],
    ['the child is another package\'s', { objects: [invoice(), product()] }],
    ['the parent is another package\'s', { objects: [line(), product()] }],
    ['the total names no field', { pages: [page(panel({ totalField: 'grand_total' }))] }],
    ['the amount names no field', { pages: [page(panel({ amountField: 'sum' }))] }],
    ['the amount does not parse', { objects: [invoice(), line({ amount: { type: 'currency', expression: 'record.price *' } }), product()] }],
    [
      'the capability to change the lines is missing too',
      {
        objects: [
          invoice(),
          line({}, { requiredPermissions: { create: ['edit_lines'], update: ['edit_lines'], delete: ['edit_lines'] } }),
          product(),
        ],
      },
    ],
  ])('says nothing when %s', (_case, over) => {
    expect(rules(stack(over))).toEqual([]);
  });

  it('ends on computed fields that read each other', () => {
    const objects = [
      invoice(),
      line({ amount: { type: 'currency', expression: 'record.net' }, net: { type: 'currency', expression: 'record.amount' } }),
      product(),
    ];
    expect(rules(stack({ objects }))).toEqual([]);
  });

  it('tolerates a stack with nothing in it', () => {
    expect(rules({})).toEqual([]);
    expect(rules({ pages: [null, { name: 'x' }] })).toEqual([]);
  });
});

describe('validateFormTotalVisibility · registry, publish door and user text', () => {
  it('is one advisory entry on every command and the page publish door', () => {
    expect(AUTHORING_RULES.find((r) => r.name === 'validateFormTotalVisibility')).toMatchObject({
      tier: 'advisory',
      commands: ['validate', 'build', 'lint'],
      surfaces: ['cli', 'runtime-publish'],
      runtimeTypes: ['page'],
    });
  });

  it('a page write returns the advisory without refusing, judged against the live permission sets', () => {
    const { objects, permissions } = stack() as { objects: AnyRec[]; permissions: AnyRec[] };
    const write = (context: AnyRec) => runRuntimeAuthoringRules({ type: 'page', item: page(), context });
    const result = write({ objects, permissions });
    expect((result.errors ?? []).filter((f) => f.rule === FORM_TOTAL_AMOUNT_UNREADABLE)).toEqual([]);
    const advisory = result.advisories.find((f) => f.rule === FORM_TOTAL_AMOUNT_UNREADABLE);
    expect(advisory).toBeDefined();
    const issue = RuntimeAuthoringIssueSchema.parse({
      rule: advisory!.rule,
      path: advisory!.path,
      where: advisory!.where,
      message: advisory!.message,
      hint: advisory!.hint,
      severity: advisory!.severity,
      userMessage: findingUserMessage(advisory!, ['zh-CN']),
    });
    expect(issue.userMessage).toContain('页面“Invoice detail”');
    // A snapshot without the object judges nothing.
    expect(write({ objects: [invoice()], permissions }).advisories.filter((f) => f.rule === FORM_TOTAL_AMOUNT_UNREADABLE)).toEqual([]);
  });

  it('renders the finding in every platform locale, each naming what it is about', () => {
    expect(FINDING_USER_TEXT_CATALOG[FORM_TOTAL_AMOUNT_UNREADABLE]).toBe(
      FORM_TOTAL_VISIBILITY_USER_TEXT[FORM_TOTAL_AMOUNT_UNREADABLE],
    );
    expect(Object.keys(FORM_TOTAL_VISIBILITY_USER_TEXT[FORM_TOTAL_AMOUNT_UNREADABLE]).sort()).toEqual([...PLATFORM_LOCALE_TAGS].sort());
    const [finding] = validateFormTotalVisibility(stack());
    const sentences = PLATFORM_LOCALE_TAGS.map((tag) => findingUserMessage(finding, [tag]) ?? '');
    expect(new Set(sentences).size).toBe(PLATFORM_LOCALE_TAGS.length);
    for (const sentence of sentences) {
      for (const name of ['Invoice detail', 'Invoice line', 'Amount', 'Total']) expect(sentence).toContain(name);
      expect(sentence).not.toContain('undefined');
    }
  });
});

// A stored home amount and a stored base quantity follow the field permission
// of the amount or quantity that declares them (ADR-0144 D5, the maintainer's
// ruling of 2026-12-29 for the home amount; ADR-0158 U7 R2, the same rule
// extended to the base quantity), so a form that adds one up is judged by that
// field too.
describe('validateFormTotalVisibility · an amount that is a stored home amount or base quantity', () => {
  const converted = line({
    currency_code: { type: 'text' },
    doc_date: { type: 'date' },
    unit: { type: 'text' },
    net: {
      type: 'currency', label: 'Net',
      currencyConfig: { currencyMode: 'record', currencyField: 'currency_code', homeAmount: { field: 'net_home', rateDate: 'doc_date', rateField: 'net_rate' } },
    },
    net_home: { type: 'currency', label: 'Net (home)', readonly: true },
    net_rate: { type: 'number', readonly: true },
    weight: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit', baseQuantity: { field: 'weight_kg', factorUsedField: 'weight_factor' } } },
    weight_kg: { type: 'number', label: 'Weight (kg)', readonly: true, unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
    weight_factor: { type: 'number', readonly: true },
  });
  const hides = (field: string) => ({ fields: { [`invoice_line.${field}`]: { readable: false } } });
  const over = (amountField: string, permission: AnyRec): AnyRec =>
    stack({ objects: [invoice(), converted, product()], permissions: [set('clerk', permission)], pages: [page(panel({ amountField }))] });

  it('a set that may not read the amount is reported for the home amount, and the message names both', () => {
    const findings = validateFormTotalVisibility(over('net_home', hides('net')));
    expect(findings.map((f) => f.rule)).toEqual([FORM_TOTAL_AMOUNT_UNREADABLE]);
    expect(findings[0]!.message).toContain('"invoice_line.net"');
    expect(findings[0]!.message).toContain('which "invoice_line.net_home" is computed from');
  });

  it('a set that may not read the quantity is reported for the base quantity', () => {
    const findings = validateFormTotalVisibility(over('weight_kg', hides('weight')));
    expect(findings.map((f) => f.rule)).toEqual([FORM_TOTAL_AMOUNT_UNREADABLE]);
    expect(findings[0]!.message).toContain('"invoice_line.weight"');
  });

  it('CONTROL: a set that reads the amount and the quantity is not reported; nor one that hides only the rate or the factor', () => {
    for (const amountField of ['net_home', 'weight_kg']) {
      expect(rules(over(amountField, {})), amountField).toEqual([]);
      expect(rules(over(amountField, { fields: { 'invoice_line.net_rate': { readable: false }, 'invoice_line.weight_factor': { readable: false } } })), amountField)
        .toEqual([]);
    }
  });
});
