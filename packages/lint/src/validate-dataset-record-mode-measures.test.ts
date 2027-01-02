// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0144 "At build", ADR-0158 U7 R1] The authoring-time leg of the
// record-mode aggregate rule. The dataset compile refuses a raw measure over a
// record-currency amount or record-unit quantity that no declared dimension
// can group, and a derived sum across units, with `400 DATASET_INVALID`; this
// leg refuses the same datasets at `os validate` / `os build` / `os lint` and
// at the runtime dataset save. The controls hold its accept set to the compile
// leg's: a grouped measure, a count, a fixed or plain number, a dotted path
// and a ratio stay silent.
import { describe, expect, it } from 'vitest';
import { DatasetSchema } from '@objectstack/spec/ui';

import { runAuthoringRules } from './authoring-rules.js';
import {
  MEASURE_DERIVED_UNIT_MIXED_REFUSED as BARREL_DERIVED,
  MEASURE_RECORD_MODE_UNGROUPED_REFUSED as BARREL_UNGROUPED,
} from './index.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import {
  MEASURE_DERIVED_UNIT_MIXED_REFUSED,
  MEASURE_RECORD_MODE_UNGROUPED_REFUSED,
  validateDatasetRecordModeMeasures,
} from './validate-dataset-record-mode-measures.js';

const OBJECTS = [
  {
    name: 'acme_line',
    label: 'Line',
    sharingModel: 'private',
    fields: {
      currency_code: { type: 'text' },
      unit_code: { type: 'text' },
      other_unit: { type: 'text' },
      region: { type: 'text' },
      order: { type: 'master_detail', reference: 'acme_order' },
      amount: {
        type: 'currency',
        currencyConfig: { currencyMode: 'record', currencyField: 'currency_code', homeAmount: { field: 'amount_home', rateDate: 'region' } },
      },
      bare_amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
      parent_amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'order.currency_code' } },
      amount_home: { type: 'currency' },
      qty: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit_code' } },
      other_qty: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'other_unit' } },
      net_kg: { type: 'number', unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
      plain: { type: 'number' },
      computed: { type: 'formula', expression: '1', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
    },
  },
  {
    name: 'acme_order',
    label: 'Order',
    sharingModel: 'private',
    fields: {
      currency_code: { type: 'text' },
      unit_code: { type: 'text' },
      account: { type: 'lookup', reference: 'acme_account' },
      amount: {
        type: 'currency',
        currencyConfig: { currencyMode: 'record', currencyField: 'currency_code', homeAmount: { field: 'amount_home', rateDate: 'unit_code' } },
      },
      account_amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'account.currency_code' } },
      amount_home: { type: 'currency' },
      qty: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit_code' } },
    },
  },
  { name: 'acme_account', label: 'Account', sharingModel: 'private', fields: { currency_code: { type: 'text' } } },
];

const dim = (field: string) => ({ name: field, field, type: 'string' });

const datasetOf = (measures: unknown[], dimensions: unknown[] = [dim('region')]) => ({
  name: 'acme_lines',
  label: 'Lines',
  object: 'acme_line',
  dimensions,
  measures,
});

const stackOf = (measures: unknown[], dimensions?: unknown[]) => ({
  name: 'record_mode_probe',
  objects: OBJECTS,
  datasets: [datasetOf(measures, dimensions)],
});

const findings = (stack: unknown, rule: string) => validateDatasetRecordModeMeasures(stack).filter((f) => f.rule === rule);

describe('measure-record-mode-ungrouped-refused', () => {
  const RULE = MEASURE_RECORD_MODE_UNGROUPED_REFUSED;

  it.each(['sum', 'avg', 'min', 'max'])('a %s over a record-currency amount with no dimension over its code field', (aggregate) => {
    const [f, ...rest] = findings(stackOf([{ name: 'total', aggregate, field: 'amount' }]), RULE);
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ severity: 'error', where: 'dataset "acme_lines" › measure "total"', path: 'datasets[0].measures[0].field' });
    expect(f!.message).toContain('each record\'s "currency_code"');
    expect(f!.hint).toContain('Add a dimension over "currency_code"');
    expect(f!.hint).toContain('point the measure at "amount_home"');
  });

  it.each(['sum', 'avg', 'min', 'max'])('a %s over a record-unit quantity with no dimension over its unit field', (aggregate) => {
    const [f, ...rest] = findings(stackOf([{ name: 'total', aggregate, field: 'qty' }]), RULE);
    expect(rest).toEqual([]);
    expect(f!.message).toContain('each record\'s "unit_code"');
    expect(f!.hint).toContain('Add a dimension over "unit_code"');
  });

  it('a total over a formula field is told to store the amount before grouping it (#47978)', () => {
    const [f] = findings(stackOf([{ name: 'total', aggregate: 'sum', field: 'computed' }]), RULE);
    expect(f!.hint).toMatch(/^Computed on read, the field stores no value: .* Once it is stored, add a dimension over "currency_code"/);
  });

  it('an amount with no home field names the declaration to add', () => {
    const [f] = findings(stackOf([{ name: 'total', aggregate: 'sum', field: 'bare_amount' }]), RULE);
    expect(f!.hint).toContain('declare `currencyConfig.homeAmount`');
  });

  it("an amount whose code follows its parent, even beside a dimension over the parent's code: the home field alone", () => {
    const [f] = findings(stackOf([{ name: 'total', aggregate: 'sum', field: 'parent_amount' }], [dim('order.currency_code')]), RULE);
    expect(f!.message).toContain('its parent\'s "order.currency_code"');
    expect(f!.hint).not.toContain('Add a dimension');
  });

  it('CONTROL: grouped by the code and unit fields, every measure is silent', () => {
    expect(validateDatasetRecordModeMeasures(stackOf(
      [
        { name: 'total', aggregate: 'sum', field: 'amount' },
        { name: 'largest', aggregate: 'max', field: 'bare_amount' },
        { name: 'qty_total', aggregate: 'sum', field: 'qty' },
      ],
      [dim('currency_code'), dim('unit_code')],
    ))).toEqual([]);
  });

  it('CONTROL: a count, a count_distinct, a home amount, a fixed-unit or plain number and an undeclared field are silent', () => {
    expect(validateDatasetRecordModeMeasures({
      ...stackOf([
        { name: 'lines', aggregate: 'count' },
        { name: 'priced', aggregate: 'count', field: 'amount' },
        { name: 'distinct_qty', aggregate: 'count_distinct', field: 'qty' },
        { name: 'home', aggregate: 'sum', field: 'amount_home' },
        { name: 'kg', aggregate: 'sum', field: 'net_kg' },
        { name: 'plain_total', aggregate: 'sum', field: 'plain' },
        { name: 'missing', aggregate: 'sum', field: 'no_such_field' },
      ]),
    })).toEqual([]);
  });

  it('CONTROL: a dataset over an object this stack does not define is not judged', () => {
    const stack = stackOf([{ name: 'total', aggregate: 'sum', field: 'amount' }]);
    expect(validateDatasetRecordModeMeasures({ ...stack, datasets: [{ ...stack.datasets[0], object: 'elsewhere' }] })).toEqual([]);
  });
});

describe('along a relationship path (`order.amount`, `order.qty`)', () => {
  const along = (measures: unknown[], dimensions: unknown[] = [dim('region')], include: string[] = ['order']) => ({
    name: 'record_mode_probe',
    objects: OBJECTS,
    datasets: [{ ...datasetOf(measures, dimensions), include }],
  });

  it.each(['sum', 'avg', 'min', 'max'])('a %s over a joined record-currency amount with no dimension over its code names both fixes on the path', (aggregate) => {
    const [f, ...rest] = findings(along([{ name: 'order_total', aggregate, field: 'order.amount' }]), MEASURE_RECORD_MODE_UNGROUPED_REFUSED);
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ severity: 'error', path: 'datasets[0].measures[0].field' });
    expect(f!.message).toContain(`takes the ${aggregate} of "order.amount"`);
    expect(f!.message).toContain('no dimension over "order.currency_code"');
    expect(f!.hint).toContain('Add a dimension over "order.currency_code"');
    expect(f!.hint).toContain('point the measure at "order.amount_home"');
  });

  it('a joined record-unit quantity with no dimension over its unit names the path', () => {
    const [f] = findings(along([{ name: 'order_qty', aggregate: 'sum', field: 'order.qty' }]), MEASURE_RECORD_MODE_UNGROUPED_REFUSED);
    expect(f!.hint).toContain('Add a dimension over "order.unit_code"');
  });

  it("a dimension over the base object's code does not group a joined amount", () => {
    const [f] = findings(along([{ name: 'order_total', aggregate: 'sum', field: 'order.amount' }], [dim('currency_code')]), MEASURE_RECORD_MODE_UNGROUPED_REFUSED);
    expect(f!.message).toContain('no dimension over "order.currency_code"');
  });

  it('a joined amount whose code follows its own parent is refused whatever the dataset declares', () => {
    const [f] = findings(
      along([{ name: 'order_total', aggregate: 'sum', field: 'order.account_amount' }], [dim('order.currency_code')], ['order.account']),
      MEASURE_RECORD_MODE_UNGROUPED_REFUSED,
    );
    expect(f!.message).toContain('its parent\'s "account.currency_code"');
    expect(f!.hint).not.toContain('Add a dimension');
  });

  it('a derived sum of a joined quantity and a base quantity is refused: two records, two units', () => {
    const [f] = findings(along(
      [
        { name: 'order_qty', aggregate: 'sum', field: 'order.qty' },
        { name: 'line_qty', aggregate: 'sum', field: 'qty' },
        { name: 'both', derived: { op: 'sum', of: ['order_qty', 'line_qty'] } },
      ],
      [dim('order.unit_code'), dim('unit_code')],
    ), MEASURE_DERIVED_UNIT_MIXED_REFUSED);
    expect(f).toMatchObject({ path: 'datasets[0].measures[2].derived' });
    expect(f!.message).toContain('each record\'s "order.unit_code"');
    expect(f!.message).toContain('each record\'s "unit_code"');
  });

  it('CONTROL: grouped by the joined code and unit, the home amount, a count and a same-path derived sum are silent', () => {
    expect(validateDatasetRecordModeMeasures(along(
      [
        { name: 'order_total', aggregate: 'sum', field: 'order.amount' },
        { name: 'order_qty', aggregate: 'sum', field: 'order.qty' },
        { name: 'order_qty_max', aggregate: 'max', field: 'order.qty' },
        { name: 'order_home', aggregate: 'sum', field: 'order.amount_home' },
        { name: 'order_count', aggregate: 'count_distinct', field: 'order.amount' },
        { name: 'qty_twice', derived: { op: 'sum', of: ['order_qty', 'order_qty_max'] } },
      ],
      [dim('order.currency_code'), dim('order.unit_code'), dim('region')],
    ))).toEqual([]);
  });

  it('CONTROL: a path the dataset does not include is not judged here (the compile refuses it first)', () => {
    expect(validateDatasetRecordModeMeasures(along([{ name: 'order_total', aggregate: 'sum', field: 'order.amount' }], [dim('region')], []))).toEqual([]);
  });

  it('CONTROL: a dimension the graph cannot place stands the rule down', () => {
    expect(validateDatasetRecordModeMeasures(along([{ name: 'order_total', aggregate: 'sum', field: 'order.amount' }], [dim('order.no_such_field')]))).toEqual([]);
  });
});

describe('measure-derived-unit-mixed-refused', () => {
  const RULE = MEASURE_DERIVED_UNIT_MIXED_REFUSED;
  const grouped = [dim('currency_code'), dim('unit_code'), dim('other_unit')];
  const base = [
    { name: 'qty_total', aggregate: 'sum', field: 'qty' },
    { name: 'qty_again', aggregate: 'max', field: 'qty' },
    { name: 'other_total', aggregate: 'sum', field: 'other_qty' },
    { name: 'kg', aggregate: 'sum', field: 'net_kg' },
    { name: 'plain_total', aggregate: 'sum', field: 'plain' },
    { name: 'lines', aggregate: 'count' },
  ];

  for (const op of ['sum', 'difference']) {
    for (const other of ['kg', 'plain_total', 'other_total']) {
      it(`a derived ${op} of a record-unit quantity and "${other}"`, () => {
        const [f, ...rest] = findings(stackOf([...base, { name: 'mixed', derived: { op, of: ['qty_total', other] } }], grouped), RULE);
        expect(rest).toEqual([]);
        expect(f).toMatchObject({ severity: 'error', path: 'datasets[0].measures[6].derived' });
        expect(f!.message).toContain('each record\'s "unit_code"');
      });
    }
  }

  it('a derived measure built on a record-unit derived sum is judged at the next level', () => {
    const found = findings(stackOf([
      ...base,
      { name: 'qty_twice', derived: { op: 'sum', of: ['qty_total', 'qty_again'] } },
      { name: 'mixed', derived: { op: 'sum', of: ['qty_twice', 'kg'] } },
    ], grouped), RULE);
    expect(found.map((f) => f.where)).toEqual(['dataset "acme_lines" › measure "mixed"']);
  });

  it('CONTROL: one unit field with itself, a count beside it, a ratio and a product are silent', () => {
    expect(validateDatasetRecordModeMeasures(stackOf([
      ...base,
      { name: 'qty_twice', derived: { op: 'sum', of: ['qty_total', 'qty_again'] } },
      { name: 'qty_plus_lines', derived: { op: 'sum', of: ['qty_total', 'lines'] } },
      { name: 'qty_per_kg', derived: { op: 'ratio', of: ['qty_total', 'kg'] } },
      { name: 'qty_by_plain', derived: { op: 'product', of: ['qty_total', 'plain_total'] } },
      { name: 'kg_plus_plain', derived: { op: 'sum', of: ['kg', 'plain_total'] } },
    ], grouped))).toEqual([]);
  });
});

describe('the doors', () => {
  const refused = stackOf([{ name: 'total', aggregate: 'sum', field: 'qty' }, { name: 'kg', aggregate: 'sum', field: 'net_kg' }, { name: 'mixed', derived: { op: 'sum', of: ['total', 'kg'] } }]);

  it('the fixtures are documents the spec accepts — the rule judges declarations, not shapes', () => {
    expect(DatasetSchema.safeParse(refused.datasets[0]).success).toBe(true);
  });

  it('fires through runAuthoringRules on all three commands, gating, and is exported from the barrel with its explanations', () => {
    expect(BARREL_UNGROUPED).toBe(MEASURE_RECORD_MODE_UNGROUPED_REFUSED);
    expect(BARREL_DERIVED).toBe(MEASURE_DERIVED_UNIT_MIXED_REFUSED);
    for (const command of ['validate', 'build', 'lint'] as const) {
      const rules = runAuthoringRules(command, { normalized: refused, parsed: refused }).filter((f) => f.severity === 'error').map((f) => f.rule);
      expect(rules, command).toContain(MEASURE_RECORD_MODE_UNGROUPED_REFUSED);
      expect(rules, command).toContain(MEASURE_DERIVED_UNIT_MIXED_REFUSED);
    }
    expect(explainRule(MEASURE_RECORD_MODE_UNGROUPED_REFUSED)).toBeDefined();
    expect(explainRule(MEASURE_DERIVED_UNIT_MIXED_REFUSED)).toBeDefined();
  });

  it('refuses the runtime dataset save, and a grouped dataset saves clean', () => {
    const write = (item: unknown) => runRuntimeAuthoringRules({ type: 'dataset', item, context: { objects: OBJECTS } });
    const errors = write(refused.datasets[0]).errors.map((f) => f.rule);
    expect(errors).toContain(MEASURE_RECORD_MODE_UNGROUPED_REFUSED);
    expect(errors).toContain(MEASURE_DERIVED_UNIT_MIXED_REFUSED);
    const clean = datasetOf([{ name: 'total', aggregate: 'sum', field: 'qty' }], [dim('unit_code')]);
    expect(write(clean).errors.filter((f) => f.rule === MEASURE_RECORD_MODE_UNGROUPED_REFUSED)).toEqual([]);
  });

  describe('the runtime object save: a field newly made record-mode under a stored dataset that totals it', () => {
    const LINE = OBJECTS[0]!;
    /** The line object before the edit: `plain` is a plain number. */
    const before = LINE;
    /** The edit: `plain` becomes a record-unit quantity over `unit_code`. */
    const after = {
      ...LINE,
      fields: { ...LINE.fields, plain: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit_code' } } },
    };
    const objectWrite = (item: unknown, datasets: unknown[]) =>
      runRuntimeAuthoringRules({ type: 'object', item, context: { objects: [before, OBJECTS[1]!, OBJECTS[2]!], datasets } });
    const ruleIds = (r: ReturnType<typeof objectWrite>) => r.errors.map((f) => f.rule);
    const sumsPlain = datasetOf([{ name: 'plain_total', aggregate: 'sum', field: 'plain' }], [dim('region')]);

    it('is refused, naming the stored dataset that would stop compiling', () => {
      const result = objectWrite(after, [sumsPlain]);
      expect(ruleIds(result)).toContain(MEASURE_RECORD_MODE_UNGROUPED_REFUSED);
      const f = result.errors.find((e) => e.rule === MEASURE_RECORD_MODE_UNGROUPED_REFUSED)!;
      expect(f.message).toContain('no dimension over "unit_code"');
      // The object write's finding is spelled on the dataset it breaks, so the
      // 422 names the dataset to fix, not the object being saved.
      expect(f.where).toContain('dataset "acme_lines"');
      expect(f.path).toBe('datasets.acme_lines.measures[0].field');
    });

    it('CONTROL: the same edit saves clean when the stored dataset already groups by the unit field', () => {
      const grouped = datasetOf([{ name: 'plain_total', aggregate: 'sum', field: 'plain' }], [dim('unit_code')]);
      expect(ruleIds(objectWrite(after, [grouped]))).not.toContain(MEASURE_RECORD_MODE_UNGROUPED_REFUSED);
    });

    it('CONTROL: an unrelated object edit is not refused for a dataset that was already ungrouped', () => {
      const alreadyBroken = datasetOf([{ name: 'total', aggregate: 'sum', field: 'amount' }], [dim('region')]);
      const relabelled = { ...before, label: 'Order line' };
      expect(ruleIds(objectWrite(relabelled, [alreadyBroken]))).not.toContain(MEASURE_RECORD_MODE_UNGROUPED_REFUSED);
    });

    describe('in a publish batch, whose objects already hold the written draft', () => {
      // The batch door folds the written object's own draft into
      // `context.objects` and states the fold without it as `subjectObjects`.
      const batchWrite = (item: unknown, datasets: unknown[], subjectObjects?: unknown[]) =>
        runRuntimeAuthoringRules({
          type: 'object',
          item,
          context: { objects: [OBJECTS[1]!, OBJECTS[2]!, item], datasets },
          ...(subjectObjects !== undefined ? { subjectObjects } : {}),
        });
      const live = [before, OBJECTS[1]!, OBJECTS[2]!];

      it('is refused against the live self the host states, once', () => {
        const result = batchWrite(after, [sumsPlain], live);
        expect(ruleIds(result).filter((r) => r === MEASURE_RECORD_MODE_UNGROUPED_REFUSED)).toHaveLength(1);
        expect(result.errors.find((e) => e.rule === MEASURE_RECORD_MODE_UNGROUPED_REFUSED)!.path)
          .toBe('datasets.acme_lines.measures[0].field');
      });

      it('CONTROL: stated nothing, the stored self is the draft and the finding cancels', () => {
        expect(ruleIds(batchWrite(after, [sumsPlain]))).not.toContain(MEASURE_RECORD_MODE_UNGROUPED_REFUSED);
      });

      it('CONTROL: a dataset already ungrouped before the edit still cancels against the live self', () => {
        const alreadyBroken = datasetOf([{ name: 'total', aggregate: 'sum', field: 'amount' }], [dim('region')]);
        const relabelled = { ...before, label: 'Order line' };
        expect(ruleIds(batchWrite(relabelled, [alreadyBroken], live))).not.toContain(MEASURE_RECORD_MODE_UNGROUPED_REFUSED);
      });
    });
  });

  describe('[#42541] the runtime extension save: a field an extension adds, newly made record-mode', () => {
    const quantity = (record: boolean, label = 'Extra'): object =>
      ({ name: 'extra', type: 'number', label, ...(record ? { unitConfig: { unitMode: 'record', unitField: 'unit_code' } } : {}) });
    const entry = (field: object, priority?: number) =>
      ({ extend: 'acme_line', ...(priority !== undefined ? { priority } : {}), fields: { extra: field } });
    const sumsExtra = (by = 'region') => datasetOf([{ name: 'extra_total', aggregate: 'sum', field: 'extra' }], [dim(by)]);
    // The door hands the target without the written package's live extension.
    const extensionWrite = (
      item: unknown,
      dataset: unknown,
      host: Pick<Parameters<typeof runRuntimeAuthoringRules>[0], 'liveObjectExtension' | 'storedObjectExtensions'> = {},
    ) =>
      runRuntimeAuthoringRules({ type: 'object_extension', item, context: { objects: OBJECTS, datasets: [dataset] }, ...host })
        .errors.filter((f) => f.rule === MEASURE_RECORD_MODE_UNGROUPED_REFUSED);

    it('is refused once, naming the stored dataset', () => {
      const errors = extensionWrite(entry(quantity(true)), sumsExtra(), { liveObjectExtension: entry(quantity(false)) });
      expect(errors.map((f) => f.path)).toEqual(['datasets.acme_lines.measures[0].field']);
      expect(errors[0]!.where).toContain('dataset "acme_lines"');
    });

    it('is refused for a first extension, which has no live self', () => {
      expect(extensionWrite(entry(quantity(true)), sumsExtra())).toHaveLength(1);
    });

    it('CONTROL: a dataset grouped by the unit field, and a field left out of record mode, save clean', () => {
      const live = { liveObjectExtension: entry(quantity(false)) };
      expect(extensionWrite(entry(quantity(true)), sumsExtra('unit_code'), live)).toEqual([]);
      expect(extensionWrite(entry(quantity(false, 'Renamed')), sumsExtra(), live)).toEqual([]);
    });

    it('CONTROL: a dataset already ungrouped under the live extension is not charged to a relabel', () => {
      expect(extensionWrite(entry(quantity(true, 'Renamed')), sumsExtra(), { liveObjectExtension: entry(quantity(true)) })).toEqual([]);
    });

    it("another package's extension that outranks the written one decides the served field", () => {
      const other = [{ ...entry(quantity(false), 300), packageId: 'com.acme.other' }];
      expect(extensionWrite(entry(quantity(true)), sumsExtra(), { storedObjectExtensions: other })).toEqual([]);
      expect(extensionWrite(entry(quantity(true), 400), sumsExtra(), { storedObjectExtensions: other })).toHaveLength(1);
      // Raising the priority is what puts the record-mode definition in force.
      expect(extensionWrite(entry(quantity(true), 400), sumsExtra(), {
        storedObjectExtensions: other,
        liveObjectExtension: entry(quantity(true), 100),
      })).toHaveLength(1);
    });
  });
});
