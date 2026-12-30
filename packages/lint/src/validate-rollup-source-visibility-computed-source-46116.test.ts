// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46116; ADR-0079, addendum of 2026-12-27] A roll-up over a COMPUTED child
// field, read by a permission set that is not served that field because of
// what it is computed from.
//
// A stored computed field is computed with the platform's rights, whoever
// saves, and the runtime does not serve it to a reader who may not read a
// field it reads: on its own record, through another computed field, or on the
// record it reads through a reference. A roll-up over it still sums every row
// and follows only the parent field's own permissions. So:
//
//  - `security-rollup-source-unreadable` (warning) reports a set that reads the
//    roll-up and is not served its computed source, as it reports a set whose
//    own entry hides the source;
//  - `security-rollup-source-row-scoped` (note) reports a set that reads every
//    field involved and only some rows of the linked object the source copies
//    a value from.
//
// Each positive case has its control beside it: the same stack without the one
// thing that withholds. Every fixture goes through `specValid`, and every case
// through the registry runner, for the reason
// `validate-rollup-source-visibility.test.ts` gives.
import { describe, expect, it } from 'vitest';
import { ObjectStackSchema } from '@objectstack/spec';

import { AUTHORING_COMMANDS, runAuthoringRules, type AuthoringCommand } from './authoring-rules.js';

const UNREADABLE = 'security-rollup-source-unreadable';
const ROW_SCOPED = 'security-rollup-source-row-scoped';

type Rec = Record<string, unknown>;

const MANIFEST = { id: 'com.example.rollup-computed-source', name: 'rollup_computed_source', version: '1.0.0', type: 'app' } as const;

/** A fixture is only a fixture if the spec accepts it. */
function specValid(stack: Rec): Rec {
  const result = ObjectStackSchema.safeParse({ manifest: MANIFEST, ...stack });
  if (!result.success) {
    throw new Error(
      'fixture is not spec-valid: '
        + result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '),
    );
  }
  return result.data as unknown as Rec;
}

/** The linked object: a product with a cost. */
const product = (extra: Rec = {}, fields: Rec = {}): Rec => ({
  name: 'shop_product',
  label: 'Product',
  sharingModel: 'public_read',
  fields: {
    name: { type: 'text', label: 'Name' },
    cost: { type: 'currency', label: 'Cost' },
    list_price: { type: 'currency', label: 'List Price' },
    ...fields,
  },
  ...extra,
});

/** The parent: `total` sums the line's computed `amount`; `line_count` counts lines. */
const order = (fields: Rec = {}): Rec => ({
  name: 'shop_order',
  label: 'Order',
  sharingModel: 'public_read',
  fields: {
    name: { type: 'text', label: 'Name' },
    total: { type: 'summary', label: 'Total', summaryOperations: { object: 'shop_order_line', field: 'amount', function: 'sum' } },
    // A count names the computed field on purpose: it reads no value.
    line_count: { type: 'summary', label: 'Line Count', summaryOperations: { object: 'shop_order_line', field: 'amount', function: 'count' } },
    ...fields,
  },
});

/** The child: `amount` is stored, computed from the linked product's cost. */
const line = (fields: Rec = {}, amount = 'record.quantity * record.product.cost'): Rec => ({
  name: 'shop_order_line',
  label: 'Order Line',
  sharingModel: 'public_read',
  fields: {
    name: { type: 'text', label: 'Name' },
    order: { type: 'master_detail', label: 'Order', reference: 'shop_order', required: true, deleteBehavior: 'cascade' },
    product: { type: 'lookup', label: 'Product', reference: 'shop_product' },
    quantity: { type: 'number', label: 'Quantity' },
    unit_price: { type: 'currency', label: 'Unit Price' },
    amount: { type: 'currency', label: 'Amount', expression: amount },
    ...fields,
  },
});

const READ = { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false };
const HIDDEN = { readable: false, editable: false };

/** A set reading all three objects, with `extra` merged over it. */
const clerk = (extra: Rec = {}): Rec => ({
  name: 'shop_clerk',
  label: 'Clerk',
  objects: { shop_order: READ, shop_order_line: READ, shop_product: READ },
  ...extra,
});

const stackOf = (permission: Rec, objects: Rec[] = [product(), order(), line()]): Rec => ({ objects, permissions: [permission] });

/** What the registry runs under `command` reports for the two ids, over the spec-parsed stack. */
const viaRegistry = (stack: Rec, command: AuthoringCommand = 'lint') =>
  runAuthoringRules(command, { normalized: specValid(stack) }).filter((f) => f.rule === UNREADABLE || f.rule === ROW_SCOPED);

const pairs = (findings: readonly { rule: string; where: string }[]) => findings.map((f) => [f.rule, f.where]);

const W_TOTAL = 'permission set "shop_clerk" · summary field "shop_order.total"';

describe('security-rollup-source-unreadable: the source is computed from a field of the linked record', () => {
  it('warns where the set\'s own entry hides the linked field, and names it', () => {
    const findings = viaRegistry(stackOf(clerk({ fields: { 'shop_product.cost': HIDDEN } })));
    // The count reads no value, so what the field is computed from does not reach it.
    expect(pairs(findings)).toEqual([[UNREADABLE, W_TOTAL]]);
    const [f] = findings;
    expect(f.severity).toBe('warning');
    expect(f.path).toBe('permissions[0].fields["shop_order.total"]');
    expect(f.message).toContain('"shop_order_line.amount"');
    expect(f.message).toContain('"shop_product.cost"');
    expect(f.message).toContain('"shop_order_line.product"');
    // The remedy is the parent field's own entry.
    expect(f.hint).toContain('fields["shop_order.total"]: { readable: false }');
  });

  it('CONTROL: a set that reads the linked field is not reported', () => {
    expect(viaRegistry(stackOf(clerk()))).toEqual([]);
    // Hiding a linked field the expression does not read changes nothing.
    expect(viaRegistry(stackOf(clerk({ fields: { 'shop_product.list_price': HIDDEN } })))).toEqual([]);
  });

  it('runs on all three commands, and never as an error', () => {
    const stack = stackOf(clerk({ fields: { 'shop_product.cost': HIDDEN } }));
    for (const command of AUTHORING_COMMANDS) {
      const findings = viaRegistry(stack, command);
      expect(pairs(findings), `os ${command}`).toEqual([[UNREADABLE, W_TOTAL]]);
      expect(findings.every((f) => f.severity !== 'error'), `os ${command}`).toBe(true);
    }
  });

  it('warns where the linked field needs a capability the set lacks; CONTROL: a set holding it', () => {
    const objects = [product({}, { cost: { type: 'currency', label: 'Cost', requiredPermissions: ['view_costs'] } }), order(), line()];
    const findings = viaRegistry(stackOf(clerk(), objects));
    expect(pairs(findings)).toEqual([[UNREADABLE, W_TOTAL]]);
    expect(findings[0].message).toContain('"view_costs"');
    expect(viaRegistry(stackOf(clerk({ systemPermissions: ['view_costs'] }), objects))).toEqual([]);
  });

  it('warns where the set cannot read the linked object at all; CONTROL: a set granted it', () => {
    const findings = viaRegistry(stackOf(clerk({ objects: { shop_order: READ, shop_order_line: READ } })));
    expect(pairs(findings)).toEqual([[UNREADABLE, W_TOTAL]]);
    expect(findings[0].message).toContain('object "shop_product"');
    expect(viaRegistry(stackOf(clerk()))).toEqual([]);
  });

  it('an acknowledged pair is a note quoting the reason', () => {
    const findings = viaRegistry(stackOf(clerk({
      fields: {
        'shop_product.cost': HIDDEN,
        'shop_order.total': { readable: true, rollupSourceUnreadableReason: 'Clerks see order totals.' },
      },
    })));
    expect(pairs(findings)).toEqual([[UNREADABLE, W_TOTAL]]);
    expect(findings[0].severity).toBe('info');
    expect(findings[0].message).toContain('Clerks see order totals.');
  });

  it('a set that does not read the roll-up is not reported', () => {
    expect(viaRegistry(stackOf(clerk({ fields: { 'shop_product.cost': HIDDEN, 'shop_order.total': HIDDEN } })))).toEqual([]);
  });
});

describe('security-rollup-source-unreadable: the source is computed from a field of its own record', () => {
  const NET = 'record.quantity * record.unit_price';
  const objects = [product(), order(), line({}, NET)];

  it('warns where the set hides the field the source is computed from; CONTROL: a set that reads it', () => {
    const findings = viaRegistry(stackOf(clerk({ fields: { 'shop_order_line.unit_price': HIDDEN } }), objects));
    expect(pairs(findings)).toEqual([[UNREADABLE, W_TOTAL]]);
    expect(findings[0].message).toContain('"shop_order_line.unit_price"');
    expect(viaRegistry(stackOf(clerk(), objects))).toEqual([]);
  });

  it('follows a chain of computed fields on the record', () => {
    const chained = [product(), order(), line({ net: { type: 'currency', label: 'Net', expression: NET } }, 'record.net * 1.0')];
    const findings = viaRegistry(stackOf(clerk({ fields: { 'shop_order_line.unit_price': HIDDEN } }), chained));
    expect(pairs(findings)).toEqual([[UNREADABLE, W_TOTAL]]);
    expect(findings[0].message).toContain('"shop_order_line.net"');
    expect(viaRegistry(stackOf(clerk(), chained))).toEqual([]);
  });

  it('follows a chain through a computed field of the linked object', () => {
    const chained = [
      product({}, { margin: { type: 'currency', label: 'Margin', expression: 'record.list_price - record.cost' } }),
      order(),
      line({}, 'record.quantity * record.product.margin'),
    ];
    const findings = viaRegistry(stackOf(clerk({ fields: { 'shop_product.cost': HIDDEN } }), chained));
    expect(pairs(findings)).toEqual([[UNREADABLE, W_TOTAL]]);
    expect(findings[0].message).toContain('"shop_product.margin"');
    expect(viaRegistry(stackOf(clerk(), chained))).toEqual([]);
  });

  it('two computed fields that read each other end, and say nothing by themselves', () => {
    const looped = [
      product(),
      order(),
      line({ mirror: { type: 'currency', label: 'Mirror', expression: 'record.amount * 1.0' } }, 'record.mirror * 1.0'),
    ];
    expect(viaRegistry(stackOf(clerk(), looped))).toEqual([]);
  });
});

describe('security-rollup-source-unreadable: a field the roll-up filters on is computed', () => {
  const objects = [
    product(),
    order({
      big_lines: {
        type: 'summary',
        label: 'Big Lines',
        summaryOperations: { object: 'shop_order_line', field: 'quantity', function: 'sum', filter: { band: 'big' } },
      },
    }),
    line({ band: { type: 'text', label: 'Band', expression: "record.product.cost > 100.0 ? 'big' : 'small'" } }, 'record.quantity * record.unit_price'),
  ];
  const W_BIG = 'permission set "shop_clerk" · summary field "shop_order.big_lines"';

  it('warns where the set is not served the filtered field; CONTROL: a set that reads what it is computed from', () => {
    const findings = viaRegistry(stackOf(clerk({ fields: { 'shop_product.cost': HIDDEN } }), objects));
    expect(pairs(findings)).toEqual([[UNREADABLE, W_BIG]]);
    expect(findings[0].message).toContain('"shop_order_line.band"');
    expect(findings[0].message).toContain('"shop_product.cost"');
    expect(viaRegistry(stackOf(clerk(), objects))).toEqual([]);
  });
});

describe('security-rollup-source-unreadable: silence where the source cannot be read off the metadata', () => {
  it('a linked object this stack does not define is not judged', () => {
    const objects = [order(), line({ product: { type: 'lookup', label: 'Product', reference: 'other_pkg_product' } })];
    expect(viaRegistry(stackOf(clerk({ objects: { shop_order: READ, shop_order_line: READ } }), objects))).toEqual([]);
  });

  it('a field the linked object does not declare is no field to withhold', () => {
    const objects = [product(), order(), line({}, 'record.quantity * record.product.no_such_field')];
    expect(viaRegistry(stackOf(clerk({ fields: { 'shop_product.no_such_field': HIDDEN } }), objects))).toEqual([]);
  });

  it('an expression that does not parse is not judged', () => {
    const objects = [product(), order(), line({}, 'record.quantity * (record.product.cost')];
    expect(viaRegistry(stackOf(clerk({ fields: { 'shop_product.cost': HIDDEN } }), objects))).toEqual([]);
  });
});

describe('security-rollup-source-row-scoped: the source copies a value of a linked object the set reads only some rows of', () => {
  const policy = { name: 'own_products', object: 'shop_product', operation: 'select', using: 'record.owner_id == current_user.id' };

  it('notes a row-level policy on the linked object; CONTROL: no policy', () => {
    const findings = viaRegistry(stackOf(clerk({ rowLevelSecurity: [policy] })));
    expect(pairs(findings)).toEqual([[ROW_SCOPED, W_TOTAL]]);
    const [f] = findings;
    expect(f.severity).toBe('info');
    expect(f.path).toBe('permissions[0].fields["shop_order.total"]');
    expect(f.message).toContain('"own_products"');
    expect(f.message).toContain('"shop_product.cost"');
    expect(viaRegistry(stackOf(clerk()))).toEqual([]);
  });

  it('notes the linked object\'s default row scope; CONTROL: none declared', () => {
    const scoped = product({ defaultRowScope: { name: 'region_rows', operation: 'select', using: 'record.region == current_user.region' } });
    const findings = viaRegistry(stackOf(clerk(), [scoped, order(), line()]));
    expect(pairs(findings)).toEqual([[ROW_SCOPED, W_TOTAL]]);
    expect(findings[0].message).toContain('"region_rows"');
    expect(viaRegistry(stackOf(clerk(), [product(), order(), line()]))).toEqual([]);
  });

  it('notes a private linked object; CONTROLS: View All on it, and a public one', () => {
    const privateProduct = product({ sharingModel: 'private' });
    const findings = viaRegistry(stackOf(clerk(), [privateProduct, order(), line()]));
    expect(pairs(findings)).toEqual([[ROW_SCOPED, W_TOTAL]]);
    expect(findings[0].severity).toBe('info');
    expect(findings[0].message).toContain('"shop_product"');
    const viewAll = clerk({ objects: { shop_order: READ, shop_order_line: READ, shop_product: { ...READ, viewAllRecords: true } } });
    expect(viaRegistry(stackOf(viewAll, [privateProduct, order(), line()]))).toEqual([]);
    expect(viaRegistry(stackOf(clerk(), [product({ sharingModel: 'public_read' }), order(), line()]))).toEqual([]);
  });

  it('a read of the reference\'s own id copies nothing, so it is not noted', () => {
    const objects = [product({ sharingModel: 'private' }), order(), line({}, "record.product.id != '' ? record.quantity * 1.0 : 0.0")];
    expect(viaRegistry(stackOf(clerk(), objects))).toEqual([]);
  });

  it('a `formula` source is computed on each read and holds no copy, so it is not noted', () => {
    const live = [
      product({ sharingModel: 'private' }),
      order(),
      {
        ...line(),
        fields: { ...(line().fields as Rec), amount: { type: 'formula', label: 'Amount', expression: 'record.quantity * record.product.cost' } },
      },
    ];
    expect(viaRegistry(stackOf(clerk(), live))).toEqual([]);
  });

  it('a source that is not computed is not noted for the linked object', () => {
    const plain = [
      product({ sharingModel: 'private' }),
      order(),
      { ...line(), fields: { ...(line().fields as Rec), amount: { type: 'currency', label: 'Amount' } } },
    ];
    expect(viaRegistry(stackOf(clerk(), plain))).toEqual([]);
  });

  it('one finding per pair: the warning wins over the note, and the child\'s own row policy is named first', () => {
    const hiddenAndScoped = viaRegistry(stackOf(clerk({ fields: { 'shop_product.cost': HIDDEN }, rowLevelSecurity: [policy] })));
    expect(pairs(hiddenAndScoped)).toEqual([[UNREADABLE, W_TOTAL]]);

    const childPolicy = { name: 'own_lines', object: 'shop_order_line', operation: 'select', using: 'record.owner_id == current_user.id' };
    const both = viaRegistry(stackOf(clerk({ rowLevelSecurity: [childPolicy, policy] })));
    // The count is over the child's rows too, so the child's policy is noted on both roll-ups.
    expect(both.map((f) => f.rule)).toEqual([ROW_SCOPED, ROW_SCOPED]);
    expect(both[0].where).toBe(W_TOTAL);
    expect(both[0].message).toContain('"own_lines"');
    expect(both[0].message).not.toContain('"own_products"');
  });
});

// [ADR-0144 D5, the maintainer's ruling of 2026-12-29 for the home amount;
// ADR-0158 U7 R2, the same rule extended to the base quantity] A stored home
// amount and a stored base quantity follow the field permission of the amount
// or quantity that declares them, as a computed field follows its inputs. The
// runtime's half of this pair is
// `packages/plugins/plugin-security/src/converted-value-field-permissions.integration.test.ts`
// ("a roll-up over a converted value stays the parent field's"): there the set
// reads the total and is not served the lines' converted values; here the
// author is told so.
describe('security-rollup-source-unreadable: the source is a stored home amount or base quantity', () => {
  const W_HOME = 'permission set "shop_clerk" · summary field "shop_order.total_home"';
  const W_KG = 'permission set "shop_clerk" · summary field "shop_order.total_kg"';
  const sum = (field: string, label: string): Rec =>
    ({ type: 'summary', label, summaryOperations: { object: 'shop_order_line', field, function: 'sum' } });
  /** The line, with a record-currency amount and a record-unit weight, each stored converted beside it. */
  const convertedLine = (amount: Rec = {}, weight: Rec = {}): Rec => line({
    currency_code: { type: 'text', label: 'Currency', valueDomain: 'iso_4217_currency' },
    doc_date: { type: 'date', label: 'Date' },
    weight_unit: { type: 'text', label: 'Unit' },
    price: {
      type: 'currency', label: 'Price',
      currencyConfig: { currencyMode: 'record', currencyField: 'currency_code', homeAmount: { field: 'price_home', rateDate: 'doc_date', rateField: 'price_rate' } },
      ...amount,
    },
    price_home: { type: 'currency', label: 'Price (home)', readonly: true },
    price_rate: { type: 'number', label: 'Rate', scale: 12, readonly: true },
    weight: {
      type: 'number', label: 'Weight', scale: 3,
      unitConfig: { unitMode: 'record', unitField: 'weight_unit', baseQuantity: { field: 'weight_kg', factorUsedField: 'weight_factor' } },
      ...weight,
    },
    weight_kg: { type: 'number', label: 'Weight (kg)', scale: 3, readonly: true, unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
    weight_factor: { type: 'number', label: 'Factor', scale: 12, readonly: true },
  }, 'record.quantity * 1.0');
  const objectsWith = (lineObject: Rec): Rec[] =>
    [product(), order({ total_home: sum('price_home', 'Total (home)'), total_kg: sum('weight_kg', 'Total weight') }), lineObject];
  const objects = objectsWith(convertedLine());

  it('warns where the set\'s own entry hides the amount or the quantity, and names it', () => {
    const findings = viaRegistry(stackOf(clerk({ fields: { 'shop_order_line.price': HIDDEN, 'shop_order_line.weight': HIDDEN } }), objects));
    expect(pairs(findings)).toEqual([[UNREADABLE, W_HOME], [UNREADABLE, W_KG]]);
    const [home, kg] = findings;
    expect(home.severity).toBe('warning');
    expect(home.path).toBe('permissions[0].fields["shop_order.total_home"]');
    expect(home.message).toContain('"shop_order_line.price_home"');
    expect(home.message).toContain('"shop_order_line.price"');
    expect(home.hint).toContain('fields["shop_order.total_home"]: { readable: false }');
    expect(kg.message).toContain('"shop_order_line.weight_kg"');
    expect(kg.message).toContain('"shop_order_line.weight"');
  });

  it('CONTROL: a set that reads the amount and the quantity is not reported', () => {
    expect(viaRegistry(stackOf(clerk(), objects))).toEqual([]);
    // The rate and the factor stored beside the result are not what it is computed from.
    expect(viaRegistry(stackOf(clerk({ fields: { 'shop_order_line.price_rate': HIDDEN, 'shop_order_line.weight_factor': HIDDEN } }), objects)))
      .toEqual([]);
  });

  it('warns where the amount or the quantity needs a capability the set lacks; CONTROL: a set holding it', () => {
    const gated = objectsWith(convertedLine({ requiredPermissions: ['view_prices'] }, { requiredPermissions: ['view_prices'] }));
    const findings = viaRegistry(stackOf(clerk(), gated));
    expect(pairs(findings)).toEqual([[UNREADABLE, W_HOME], [UNREADABLE, W_KG]]);
    for (const f of findings) expect(f.message).toContain('"view_prices"');
    expect(viaRegistry(stackOf(clerk({ systemPermissions: ['view_prices'] }), gated))).toEqual([]);
  });

  it('follows a source that is itself computed from a field the set cannot read', () => {
    const derived = objectsWith(convertedLine(
      { readonly: true, expression: 'record.quantity * record.unit_price' },
      { readonly: true, expression: 'record.quantity * 2.0' },
    ));
    const findings = viaRegistry(stackOf(clerk({ fields: { 'shop_order_line.unit_price': HIDDEN } }), derived));
    expect(pairs(findings)).toEqual([[UNREADABLE, W_HOME]]);
    expect(findings[0].message).toContain('"shop_order_line.price"');
    expect(viaRegistry(stackOf(clerk(), derived))).toEqual([]);
  });

  it('a set that hides only the stored result is reported for its own entry, as for any hidden source', () => {
    const findings = viaRegistry(stackOf(clerk({ fields: { 'shop_order_line.price_home': HIDDEN } }), objects));
    expect(pairs(findings)).toEqual([[UNREADABLE, W_HOME]]);
    expect(findings[0].message).not.toContain('computed from');
  });

  it('a declaration outside `record` mode converts nothing, so the field it names follows nothing', () => {
    // Not spec-valid on purpose (the spec refuses `homeAmount` outside `record` mode): the rule reads what the engine reads.
    const fields = { ...((convertedLine().fields ?? {}) as Rec) };
    fields.price = { type: 'currency', label: 'Price', currencyConfig: { currencyMode: 'dynamic', homeAmount: { field: 'price_home', rateDate: 'doc_date', rateField: 'price_rate' } } };
    fields.weight = { type: 'number', label: 'Weight', unitConfig: { unitMode: 'fixed', unit: 'KGM', baseQuantity: { field: 'weight_kg', factorUsedField: 'weight_factor' } } };
    const stack = stackOf(
      clerk({ fields: { 'shop_order_line.price': HIDDEN, 'shop_order_line.weight': HIDDEN } }),
      objectsWith({ ...convertedLine(), fields }),
    );
    const findings = runAuthoringRules('lint', { normalized: stack }).filter((f) => f.rule === UNREADABLE || f.rule === ROW_SCOPED);
    expect(findings).toEqual([]);
  });
});
