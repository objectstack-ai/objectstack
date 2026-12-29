// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The public share-link answer's field shape, read off a security service
 * double whose answers are given per context, and off the object's own
 * declarations where no service answers. The end-to-end pins over the real
 * security plugin live beside each mount
 * (`plugin-security/src/share-link-public-answer-field-security.test.ts`,
 * `runtime/src/domains/share-links-public-answer-field-shape.test.ts`).
 */

import { describe, it, expect } from 'vitest';
import {
  declaredShareLinkFieldShape, readShareLinkFieldShape, shapeSharedRecord, shareLinkNoFieldShape, shareLinkOwnerOf,
  type ShareLinkShapeSecurity,
} from './share-link-field-shape.js';

const SCHEMA = {
  name: 'deal',
  fields: {
    id: { type: 'text' },
    title: { type: 'text' },
    phone: { type: 'text', maskingRule: 'phone' },
    ssn: { type: 'text', requiredPermissions: ['view_ssn'] },
    note: { type: 'text' },
    score: { type: 'formula', expression: 'record.title' },
  },
};
const ALL = ['id', 'title', 'phone', 'ssn', 'note', 'score'];
const ROW = { id: 'd1', title: 'SYNTH', phone: '13812345678', ssn: 'SYNTH-SSN', note: 'SYNTH-NOTE', score: 'SYNTH' };
const OWNER = { userId: 'u1', permissions: ['owner_set'] };

/** A service answering readable/whole fields per context: system, the holder, the owner. */
function service(over: { owner?: string[] | null; ownerReadsObject?: boolean } = {}): ShareLinkShapeSecurity {
  return {
    getReadableFields: async (_o, ctx) =>
      ctx?.isSystem ? ALL : !ctx?.userId ? ['id', 'title', 'phone', 'note', 'score'] : over.owner === null ? undefined : (over.owner ?? ALL),
    getQueryableFields: async () => ['id', 'title', 'note', 'score'],
    canReadObject: async () => over.ownerReadsObject ?? true,
  };
}

describe('the share-link field shape', () => {
  it('from the declarations alone: a rule masks, a capability gate withholds, and a computed field is withheld while any is', () => {
    const shape = declaredShareLinkFieldShape(SCHEMA);
    expect(shape.masked).toEqual({ phone: 'phone' });
    expect([...shape.withheld].sort()).toEqual(['score', 'ssn']);
    expect(shapeSharedRecord(ROW, shape)).toEqual({ id: 'd1', title: 'SYNTH', phone: '138****5678', note: 'SYNTH-NOTE' });
  });

  it('an owner reads the object by a grant or serves no field: a read admitted for particular records is not one', async () => {
    const reads = (granted: boolean): ShareLinkShapeSecurity => ({
      ...service(),
      canReadObject: async (_object, _context, question) => granted || question?.byGrant !== true,
    });
    // The shared record as one under review, and as a detail of one.
    for (const schema of [SCHEMA, { ...SCHEMA, name: 'deal_line', sharingModel: 'controlled_by_parent' }]) {
      const shapeFor = (granted: boolean) =>
        readShareLinkFieldShape({ object: schema.name, schema, security: reads(granted), owner: async () => OWNER });
      expect(shapeSharedRecord(ROW, await shapeFor(false)), schema.name).toEqual({});
      expect(shapeSharedRecord(ROW, await shapeFor(true)), `${schema.name}, by a grant`).toMatchObject({ title: 'SYNTH' });
    }
  });

  it('with no security service the declarations\' shape is the answer', async () => {
    const shape = await readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security: undefined, owner: async () => OWNER });
    expect(shapeSharedRecord(ROW, shape)).toEqual(shapeSharedRecord(ROW, declaredShareLinkFieldShape(SCHEMA)));
  });

  it('with a security service, the holder\'s answer decides and a computed field it serves is served', async () => {
    const shape = await readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security: service(), owner: async () => OWNER });
    expect(shapeSharedRecord(ROW, shape)).toEqual({ id: 'd1', title: 'SYNTH', phone: '138****5678', note: 'SYNTH-NOTE', score: 'SYNTH' });
  });

  it('is capped to the owner\'s readable fields', async () => {
    const shape = await readShareLinkFieldShape({
      object: 'deal', schema: SCHEMA, security: service({ owner: ['id', 'title', 'phone', 'ssn'] }), owner: async () => OWNER,
    });
    expect(shapeSharedRecord(ROW, shape)).toEqual({ id: 'd1', title: 'SYNTH', phone: '138****5678' });
  });

  it('serves no field when the owner is found but may not read the object', async () => {
    const noRead = service({ owner: ['id'], ownerReadsObject: false });
    const shape = await readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security: noRead, owner: async () => OWNER });
    expect(shapeSharedRecord(ROW, shape)).toEqual({});
    expect(shapeSharedRecord({ ...ROW, undeclared: 'SYNTH-EXTRA' }, shape)).toEqual({});
  });

  it('serves no field when the owner is found but the service answers no readable fields for them', async () => {
    const shape = await readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security: service({ owner: null }), owner: async () => OWNER });
    expect(shapeSharedRecord(ROW, shape)).toEqual({});
  });

  it('serves no field when the owner is no longer a member of the link\'s organization', async () => {
    const read = (owner: Record<string, unknown>) =>
      readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security: service(), organization: 'o1', owner: async () => owner });
    expect(shapeSharedRecord(ROW, await read({ ...OWNER, tenantId: 'o1' }))).toEqual({
      id: 'd1', title: 'SYNTH', phone: '138****5678', note: 'SYNTH-NOTE', score: 'SYNTH',
    });
    expect(shapeSharedRecord(ROW, await read(OWNER))).toEqual({});
    expect(shapeSharedRecord(ROW, await read({ ...OWNER, tenantId: 'o2' }))).toEqual({});
  });

  it('applies no owner cap when the owner cannot be found', async () => {
    const noOwner = await readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security: service({ owner: ['id'], ownerReadsObject: false }), owner: async () => null });
    expect(shapeSharedRecord(ROW, noOwner)).toEqual({ id: 'd1', title: 'SYNTH', phone: '138****5678', note: 'SYNTH-NOTE', score: 'SYNTH' });
  });

  it('the no-field shape serves no field of a record, row by row', () => {
    const shape = shareLinkNoFieldShape();
    expect(shapeSharedRecord(ROW, shape)).toEqual({});
    expect(shapeSharedRecord([ROW, ROW], shape)).toEqual([{}, {}]);
  });

  it('withholds a field served masked whose rule it cannot read', async () => {
    const security: ShareLinkShapeSecurity = { ...service(), getQueryableFields: async () => ['id', 'title', 'score'] };
    const shape = await readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security, owner: async () => null });
    expect('note' in (shapeSharedRecord(ROW, shape) as object)).toBe(false);
  });

  it('lets a service fault propagate rather than serve a wider shape', async () => {
    const security: ShareLinkShapeSecurity = { getReadableFields: async () => { throw new Error('store down'); } };
    await expect(readShareLinkFieldShape({ object: 'deal', schema: SCHEMA, security, owner: async () => null })).rejects.toThrow('store down');
  });

  it('names the link owner and the organization it is resolved in', () => {
    expect(shareLinkOwnerOf({ created_by: 'u1', organization_id: 'o1' })).toEqual({ userId: 'u1', tenantId: 'o1' });
    expect(shareLinkOwnerOf({ created_by: 'u1' })).toEqual({ userId: 'u1' });
    expect(shareLinkOwnerOf({ created_by: null })).toBeNull();
  });
});

// A stored home amount (`currencyConfig.homeAmount.field`, ADR-0144 D5) and a
// stored base quantity (`unitConfig.baseQuantity.field`, ADR-0158 U7) follow
// the amount or quantity that declares them, in the shape read off the
// declarations alone as in the one a security service answers.
describe('the share-link field shape from the declarations: a home amount and a base quantity follow their source', () => {
  type Def = Record<string, unknown>;
  const amount = (over: Def = {}, config: Def = {}): Def => ({
    type: 'currency',
    currencyConfig: { currencyMode: 'record', currencyField: 'code', homeAmount: { field: 'amount_home', rateDate: 'day', rateField: 'amount_rate' }, ...config },
    ...over,
  });
  const quantity = (over: Def = {}, config: Def = {}): Def => ({
    type: 'number',
    unitConfig: { unitMode: 'record', unitField: 'unit', baseQuantity: { field: 'weight_kg', factorUsedField: 'weight_factor' }, ...config },
    ...over,
  });
  const BESIDE: Record<string, Def> = {
    id: { type: 'text' }, note: { type: 'text' }, cost: { type: 'number' },
    code: { type: 'text' }, day: { type: 'date' }, unit: { type: 'text' },
    amount_home: { type: 'currency', readonly: true }, amount_rate: { type: 'number', readonly: true },
    weight_kg: { type: 'number', readonly: true }, weight_factor: { type: 'number', readonly: true },
  };
  const schemaOf = (fields: Record<string, Def>) => ({ name: 'line', fields: { ...BESIDE, ...fields } });
  const LINE = {
    id: 'l1', note: 'SYNTH-NOTE', cost: 7, code: 'EUR', day: '2026-01-01', unit: 'GRM',
    amount: 100, amount_home: 125, amount_rate: 0.8, weight: 1500, weight_kg: 1.5, weight_factor: 0.001,
  };
  const MASK = { keepHead: 1, keepTail: 0 };
  const GATE = { requiredPermissions: ['see_amounts'] };
  const NO_OWNER = async () => null;

  /**
   * The keys of the line each reading of the declarations serves: the shape
   * itself, the reader with no security service, and the reader whose service
   * has no answer for the object. The three are one shape.
   */
  async function servedKeys(schema: { name: string; fields: Record<string, Def> }, row: Record<string, unknown> = LINE): Promise<string[]> {
    const unanswering: ShareLinkShapeSecurity = { getReadableFields: async () => undefined };
    const shapes = [
      declaredShareLinkFieldShape(schema),
      await readShareLinkFieldShape({ object: schema.name, schema, security: undefined, owner: NO_OWNER }),
      await readShareLinkFieldShape({ object: schema.name, schema, security: unanswering, owner: NO_OWNER }),
    ];
    const [first, ...rest] = shapes.map((shape) => Object.keys(shapeSharedRecord(row, shape) as object).sort());
    for (const other of rest) expect(other).toEqual(first);
    return first;
  }
  const without = (...names: string[]) => Object.keys(LINE).filter((key) => !names.includes(key)).sort();

  it('a source served masked takes its converted value with it; the rate, the factor, the codes and the date stay', async () => {
    expect(await servedKeys(schemaOf({ amount: amount({ maskingRule: MASK }), weight: quantity() }))).toEqual(without('amount_home'));
    expect(await servedKeys(schemaOf({ amount: amount(), weight: quantity({ maskingRule: MASK }) }))).toEqual(without('weight_kg'));
    // The source itself is served, masked.
    const shape = declaredShareLinkFieldShape(schemaOf({ amount: amount({ maskingRule: MASK }), weight: quantity({ maskingRule: MASK }) }));
    expect(shape.masked).toEqual({ amount: MASK, weight: MASK });
    expect([...shape.withheld].sort()).toEqual(['amount_home', 'weight_kg']);
  });

  it('a source withheld by a capability takes its converted value with it', async () => {
    expect(await servedKeys(schemaOf({ amount: amount(GATE), weight: quantity() }))).toEqual(without('amount', 'amount_home'));
    expect(await servedKeys(schemaOf({ amount: amount(), weight: quantity(GATE) }))).toEqual(without('weight', 'weight_kg'));
  });

  it('a source that is itself withheld as a computed field takes its converted value with it', async () => {
    const computed = {
      amount: amount({ expression: 'record.cost * 2.0' }),
      weight: quantity({ expression: 'record.cost * 10.0' }),
    };
    // Some field is not served whole, so every `expression` field is withheld, and each converted value after it.
    expect(await servedKeys(schemaOf({ ...computed, note: { type: 'text', maskingRule: 'phone' } })))
      .toEqual(without('amount', 'amount_home', 'weight', 'weight_kg'));
    // CONTROL: with every field served whole, nothing is withheld.
    expect(await servedKeys(schemaOf(computed))).toEqual(without());
  });

  it('follows a chain of conversions, whatever the order of the fields', async () => {
    const chain: Array<[string, Def]> = [
      ['weight', quantity({ maskingRule: MASK })],
      ['weight_kg', quantity({ readonly: true }, { baseQuantity: { field: 'weight_std', factorUsedField: 'weight_std_factor' } })],
      ['weight_std', { type: 'number', readonly: true }],
      ['weight_std_factor', { type: 'number', readonly: true }],
    ];
    const row = { ...LINE, weight_std: 0.0015, weight_std_factor: 0.001 };
    const expected = Object.keys(row).filter((key) => key !== 'weight_kg' && key !== 'weight_std').sort();
    for (const order of [chain, [...chain].reverse()]) {
      const schema = { name: 'line', fields: { ...Object.fromEntries(order), ...BESIDE, ...Object.fromEntries(order), amount: amount() } };
      expect(await servedKeys(schema, row), Object.keys(schema.fields).join(',')).toEqual(expected);
    }
  });

  it('a result named by two sources is withheld when either is', async () => {
    const two = { amount: amount(), list_amount: amount(GATE), weight: quantity() };
    expect(await servedKeys(schemaOf(two), { ...LINE, list_amount: 90 })).toEqual(without('amount_home'));
  });

  it('CONTROL: an unrelated field that is masked or withheld takes no converted value away', async () => {
    const plain = { amount: amount(), weight: quantity() };
    expect(await servedKeys(schemaOf({ ...plain, note: { type: 'text', maskingRule: 'phone' } }))).toEqual(without());
    expect(await servedKeys(schemaOf({ ...plain, note: { type: 'text', ...GATE } }))).toEqual(without('note'));
    // Nor does the rate, the factor, a code or the date.
    expect(await servedKeys(schemaOf({
      ...plain, amount_rate: { type: 'number', ...GATE }, weight_factor: { type: 'number', ...GATE }, code: { type: 'text', ...GATE },
    }))).toEqual(without('amount_rate', 'weight_factor', 'code'));
  });

  it('CONTROL: a converted value restricted on its own leaves its source served', async () => {
    const restricted = {
      amount: amount(), weight: quantity(),
      amount_home: { type: 'currency', readonly: true, ...GATE },
      weight_kg: { type: 'number', readonly: true, ...GATE },
    };
    expect(await servedKeys(schemaOf(restricted))).toEqual(without('amount_home', 'weight_kg'));
  });

  it('CONTROL: a declaration outside `record` mode, on another field type, or naming no field of the object converts nothing', async () => {
    expect(await servedKeys(schemaOf({
      amount: amount({ maskingRule: MASK }, { currencyMode: 'dynamic' }),
      weight: quantity({ maskingRule: MASK }, { unitMode: 'fixed', unit: 'KGM' }),
    }))).toEqual(without());
    expect(await servedKeys(schemaOf({
      amount: { ...amount(GATE), type: 'text' },
      weight: quantity(GATE, { baseQuantity: { field: 'no_such_field', factorUsedField: 'weight_factor' } }),
    }))).toEqual(without('amount', 'weight'));
    // A name every object inherits is a field only where the object declares it; the declaring field is not its own result.
    const inherited = { toString: 'SYNTH', constructor: 'SYNTH' };
    expect(await servedKeys(schemaOf({
      amount: amount(GATE, { homeAmount: { field: 'toString', rateDate: 'day', rateField: 'amount_rate' } }),
      weight: quantity(GATE, { baseQuantity: { field: 'weight', factorUsedField: 'weight_factor' } }),
    }), { ...LINE, ...inherited })).toEqual([...without('amount', 'weight'), 'constructor', 'toString'].sort());
  });

  it('CONTROL: where a security service answers, a converted value is withheld only if the service withholds it: the declared conversions add nothing', async () => {
    const schema = schemaOf({ amount: amount({ maskingRule: MASK }), weight: quantity(GATE) });
    const all = Object.keys(schema.fields);
    const security: ShareLinkShapeSecurity = {
      getReadableFields: async () => all,
      getQueryableFields: async () => all.filter((name) => name !== 'amount'),
    };
    const shape = await readShareLinkFieldShape({ object: 'line', schema, security, owner: NO_OWNER });
    expect(Object.keys(shapeSharedRecord(LINE, shape) as object).sort()).toEqual(without('weight'));
    expect([...shape.withheld]).toEqual(['weight']);
  });
});
