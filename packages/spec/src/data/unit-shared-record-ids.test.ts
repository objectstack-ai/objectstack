// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D3] `UnitSharedRecordIds` — the unit-grant leaf, pinned where it is
 * declared: its factory, its guard, the fixed inner read it describes, and the
 * comparand-shape door that admits it only for a caller that names its brand.
 *
 * It defends what `shared-record-ids.test.ts` defends for the first leaf: a
 * copy that crossed JSON, a structured clone or a spread is unbranded, and is
 * refused as a non-list comparand (`INVALID_FILTER` / 400), ⛔ never admitted,
 * never dropped and never read as an empty list. The engine's half (position,
 * verb, person) runs against the seam cases in
 * `./fixed-read-leaf-conformance.ts`.
 */

import { describe, it, expect } from 'vitest';
import { StandardErrorCode } from '../api/errors.zod';
import { DriverCapabilitiesSchema } from './driver.zod';
import { FieldOperatorsSchema, FilterConditionSchema, VALID_AST_OPERATORS, parseFilterAST } from './filter.zod';
import { assertListComparandShapes } from './filter-comparand-shape';
import { FIXED_READ_LEAF_NAMES, fixedInnerReadOf, fixedReadLeafBrandOf, fixedReadLeafNameOf, isFixedReadLeaf } from './fixed-read-leaf';
import { READABLE_IDS_BRAND, ReadableIds } from './readable-ids';
import { SHARED_RECORD_IDS_BRAND, SharedRecordIds, isSharedRecordIds } from './shared-record-ids';
import { UNIT_SHARED_RECORD_IDS_BRAND, UnitSharedRecordIds, isUnitSharedRecordIds } from './unit-shared-record-ids';

type Refusal = Error & { code?: string; status?: number };

const refusalOf = (run: () => unknown): Refusal => {
  try {
    run();
  } catch (e) {
    return e as Refusal;
  }
  throw new Error('expected a refusal, but the call returned');
};

const ENVELOPE = { code: StandardErrorCode.enum.INVALID_FILTER, status: 400 };
const envelopeOf = (err: Refusal) => ({ code: err.code, status: err.status });

const ADMIT = { admitFixedReadLeaves: [UNIT_SHARED_RECORD_IDS_BRAND] } as const;

const INPUTS = { object: 'account', user: 'u1', recipientType: 'business_unit', organization: 'org_a', units: ['bu_1', 'bu_2'] } as const;
const readLeaf = () => UnitSharedRecordIds.read(INPUTS);
const writeLeaf = () => UnitSharedRecordIds.write({ ...INPUTS, accessLevels: ['edit', 'full'] });

/** The factories, called the way an untyped caller could. */
const read = (inputs: unknown) => () => UnitSharedRecordIds.read(inputs as never);
const write = (inputs: unknown) => () => UnitSharedRecordIds.write(inputs as never);

/** A branded value built by hand, for the guard's degraded shapes. */
const handBuilt = (fields: Record<string, unknown>, brandValue: unknown = true, freeze = true) => {
  const value = Object.defineProperty({ ...fields }, UNIT_SHARED_RECORD_IDS_BRAND, { value: brandValue });
  return freeze ? Object.freeze(value) : value;
};
const FIELDS = { ...INPUTS, units: Object.freeze([...INPUTS.units]) };

describe('UnitSharedRecordIds.read / .write — the branded leaf', () => {
  it('builds a frozen read form, branded under its own registered symbol, invisibly to enumeration and JSON', () => {
    const leaf = readLeaf();
    expect(isUnitSharedRecordIds(leaf)).toBe(true);
    expect(leaf).toEqual(INPUTS);
    expect(Object.prototype.hasOwnProperty.call(leaf, 'accessLevels')).toBe(false);
    expect(Object.isFrozen(leaf)).toBe(true);
    expect(UNIT_SHARED_RECORD_IDS_BRAND).toBe(Symbol.for('objectstack.filter.unitSharedRecordIds'));
    expect(UNIT_SHARED_RECORD_IDS_BRAND).not.toBe(SHARED_RECORD_IDS_BRAND);
    expect(Object.getOwnPropertyDescriptor(leaf, UNIT_SHARED_RECORD_IDS_BRAND)).toEqual({
      value: true, enumerable: false, writable: false, configurable: false,
    });
    expect(JSON.parse(JSON.stringify(leaf))).toEqual(INPUTS);
  });

  it('carries frozen COPIES of the lists the producer supplies', () => {
    const units = ['bu_1'];
    const accessLevels = ['edit'];
    const leaf = UnitSharedRecordIds.write({ ...INPUTS, units, accessLevels });
    units.push('bu_9');
    accessLevels.push('read');
    expect(leaf.units).toEqual(['bu_1']);
    expect(leaf.accessLevels).toEqual(['edit']);
    expect(Object.isFrozen(leaf.units)).toBe(true);
    expect(Object.isFrozen(leaf.accessLevels)).toBe(true);
    expect(() => { (leaf.units as string[]).push('bu_9'); }).toThrow(TypeError);
    expect(() => { (leaf as { user: string }).user = 'u2'; }).toThrow(TypeError);
  });

  it('builds a leaf for each of the two unit row types, and for a composition with no organizations', () => {
    for (const recipientType of ['business_unit', 'unit_and_subordinates'] as const) {
      expect(UnitSharedRecordIds.read({ ...INPUTS, recipientType }).recipientType).toBe(recipientType);
    }
    expect(UnitSharedRecordIds.read({ ...INPUTS, organization: null }).organization).toBeNull();
  });

  const NOT_NAMES: unknown[] = ['', '  ', undefined, null, 42, {}, ['account']];
  for (const [argument, bad] of [
    ['object', NOT_NAMES],
    ['user', NOT_NAMES],
    ['recipientType', [...NOT_NAMES, 'user', 'group', 'BUSINESS_UNIT']],
    // `null` is the spelling of "no organizations"; an omitted one is refused.
    ['organization', NOT_NAMES.filter((v) => v !== null)],
    ['units', [[], undefined, null, 'bu_1', [''], ['  '], ['bu_1', 7], [null], Array(2)]],
  ] as Array<[string, unknown[]]>) {
    it(`refuses a bad ${argument} with a TypeError that names it, on both forms`, () => {
      for (const value of bad) {
        const inputs = { ...INPUTS, [argument]: value };
        const how = `${argument} ${JSON.stringify(value)}`;
        for (const build of [read(inputs), write({ ...inputs, accessLevels: ['edit'] })]) {
          const err = refusalOf(build);
          expect(err, how).toBeInstanceOf(TypeError);
          expect(err.message, how).toContain(`needs ${argument},`);
        }
      }
    });
  }

  it('refuses a write form whose levels admit nothing, or are not a list of names', () => {
    for (const accessLevels of [[], undefined, null, 'edit', [''], ['edit', 7]] as unknown[]) {
      const err = refusalOf(write({ ...INPUTS, accessLevels }));
      expect(err, JSON.stringify(accessLevels)).toBeInstanceOf(TypeError);
      expect(err.message, JSON.stringify(accessLevels)).toContain('needs accessLevels,');
    }
  });

  it('refuses an input the form does not take: levels handed to the read form would admit every level', () => {
    for (const [build, extra] of [
      [read({ ...INPUTS, accessLevels: ['edit'] }), 'accessLevels'],
      [write({ ...INPUTS, accessLevels: ['edit'], tenant: 'org_a' }), 'tenant'],
    ] as const) {
      const err = refusalOf(build);
      expect(err).toBeInstanceOf(TypeError);
      expect(err.message).toContain(`received ${extra}`);
    }
    for (const inputs of [undefined, null, 'account', [INPUTS]]) expect(read(inputs), String(inputs)).toThrow(TypeError);
  });

  it('a refusal never prints the value it refused', () => {
    const err = refusalOf(read({ ...INPUTS, recipientType: 'u-secret-42' }));
    expect(err.message).not.toContain('u-secret-42');
  });
});

describe('isUnitSharedRecordIds — every copy and every forgery answers false', () => {
  it('a JSON round-trip, a structured clone, a spread and Object.assign all drop the brand', () => {
    const leaf = writeLeaf();
    for (const [how, copy] of Object.entries({
      json: JSON.parse(JSON.stringify(leaf)),
      structuredClone: structuredClone(leaf),
      spread: { ...leaf },
      assign: Object.assign({}, leaf),
    })) {
      expect(copy, how).toEqual({ ...INPUTS, accessLevels: ['edit', 'full'] });
      expect(isUnitSharedRecordIds(copy), how).toBe(false);
      expect(isFixedReadLeaf(copy), how).toBe(false);
    }
  });

  it('only the declared shape, frozen, answers true', () => {
    expect(isUnitSharedRecordIds(handBuilt(FIELDS)), 'the read form, built by hand').toBe(true);
    expect(isUnitSharedRecordIds(handBuilt({ ...FIELDS, accessLevels: Object.freeze(['edit']) })), 'the write form').toBe(true);
    const { organization: _organization, ...noOrganization } = FIELDS;
    const refused: Array<[string, unknown]> = [
      ['a brand holding another value', handBuilt(FIELDS, 'true')],
      ['unfrozen', handBuilt(FIELDS, true, false)],
      ['an extra key', handBuilt({ ...FIELDS, scope: undefined })],
      ['a blank object', handBuilt({ ...FIELDS, object: ' ' })],
      ['a blank person', handBuilt({ ...FIELDS, user: '' })],
      ['another row type', handBuilt({ ...FIELDS, recipientType: 'user' })],
      ['no organization key', handBuilt(noOrganization)],
      ['an undefined organization', handBuilt({ ...FIELDS, organization: undefined })],
      ['a blank organization', handBuilt({ ...FIELDS, organization: '' })],
      ['unfrozen units', handBuilt({ ...FIELDS, units: ['bu_1'] })],
      ['no unit', handBuilt({ ...FIELDS, units: Object.freeze([]) })],
      ['a blank unit', handBuilt({ ...FIELDS, units: Object.freeze(['bu_1', '']) })],
      ['unfrozen levels', handBuilt({ ...FIELDS, accessLevels: ['edit'] })],
      ['empty levels', handBuilt({ ...FIELDS, accessLevels: Object.freeze([]) })],
      ['undefined levels', handBuilt({ ...FIELDS, accessLevels: undefined })],
      ['inherited', Object.freeze(Object.create(readLeaf()))],
      ['a list', Object.freeze(Object.defineProperty([], UNIT_SHARED_RECORD_IDS_BRAND, { value: true }))],
    ];
    for (const [how, value] of refused) {
      expect(isUnitSharedRecordIds(value), how).toBe(false);
      expect(isFixedReadLeaf(value), how).toBe(false);
    }
  });

  it('a frozen look-alike with an accessor, a hidden field or a list index that is one is refused everywhere', () => {
    let reads = 0;
    const getterUnits = Object.freeze(Object.defineProperty([], 0, { get: () => (reads++ === 0 ? 'bu_1' : 'bu_9'), enumerable: true }));
    const withGetter = { ...FIELDS } as Record<string, unknown>;
    Object.defineProperty(withGetter, 'user', { get: () => (reads++ === 0 ? 'u1' : 'u2'), enumerable: true });
    Object.defineProperty(withGetter, UNIT_SHARED_RECORD_IDS_BRAND, { value: true });
    const hidden = { ...FIELDS } as Record<string, unknown>;
    Object.defineProperty(hidden, 'user', { value: 'u1', enumerable: false });
    Object.defineProperty(hidden, UNIT_SHARED_RECORD_IDS_BRAND, { value: true });
    for (const [how, value] of [
      ['a getter person', Object.freeze(withGetter)],
      ['a non-enumerable person', Object.freeze(hidden)],
      ['a getter unit', handBuilt({ ...FIELDS, units: getterUnits })],
    ] as const) {
      expect(isUnitSharedRecordIds(value), how).toBe(false);
      expect(() => UnitSharedRecordIds.innerRead(value as never), how).toThrow(TypeError);
      expect(reads, `${how}: no getter was asked`).toBe(0);
      expect(envelopeOf(refusalOf(() => assertListComparandShapes({ id: { $in: value } }, undefined, 'where', ADMIT))), how).toEqual(ENVELOPE);
      reads = 0; // the door's own message prints the comparand
    }
  });

  it('one brand, one meaning: a value carrying a second leaf brand is neither leaf', () => {
    for (const other of [SHARED_RECORD_IDS_BRAND, READABLE_IDS_BRAND]) {
      const both = Object.defineProperty({ ...FIELDS }, UNIT_SHARED_RECORD_IDS_BRAND, { value: true });
      Object.freeze(Object.defineProperty(both, other, { value: true }));
      expect(isUnitSharedRecordIds(both)).toBe(false);
      expect(isSharedRecordIds(both)).toBe(false);
      expect(fixedReadLeafBrandOf(both)).toBeUndefined();
    }
  });

  it('the other leaves, the plain-object spelling, lists, null and primitives are not one', () => {
    for (const value of [SharedRecordIds.read('account', 'u1'), ReadableIds.of('account'), { ...INPUTS }, null, undefined, 'u1', 0, true, [], ['d1']]) {
      expect(isUnitSharedRecordIds(value), String(value)).toBe(false);
    }
    expect(isSharedRecordIds(readLeaf())).toBe(false);
  });
});

describe('UnitSharedRecordIds.innerRead — the fixed inner read each form denotes', () => {
  it('the read form: one row type, one organization, any of the units; the person is not in it', () => {
    const inner = UnitSharedRecordIds.innerRead(readLeaf());
    expect(inner).toEqual({
      table: 'sys_record_share',
      column: 'record_id',
      equals: { object_name: 'account', recipient_type: 'business_unit', source: 'rule', organization_id: 'org_a' },
      memberOf: { recipient_id: ['bu_1', 'bu_2'] },
      tenantScope: 'none',
    });
    expect(JSON.stringify(inner)).not.toContain('u1"');
    for (const part of [inner, inner.equals, inner.memberOf, inner.memberOf.recipient_id]) expect(Object.isFrozen(part)).toBe(true);
  });

  it('the write form adds the levels the leaf carries, inside the subquery', () => {
    const inner = UnitSharedRecordIds.innerRead(writeLeaf());
    expect(inner.memberOf).toEqual({ recipient_id: ['bu_1', 'bu_2'], access_level: ['edit', 'full'] });
    expect(inner.equals).toEqual(UnitSharedRecordIds.innerRead(readLeaf()).equals);
  });

  it('reads only rows a rule wrote, on both forms, and no producer can ask for another source', () => {
    for (const leaf of [readLeaf(), writeLeaf()]) expect(UnitSharedRecordIds.innerRead(leaf).equals.source).toBe('rule');
    for (const build of [read({ ...INPUTS, source: 'manual' }), write({ ...INPUTS, accessLevels: ['edit'], source: 'rule' })]) {
      const err = refusalOf(build);
      expect(err).toBeInstanceOf(TypeError);
      expect(err.message).toContain('received source');
    }
    expect(isUnitSharedRecordIds(handBuilt({ ...FIELDS, source: 'manual' }))).toBe(false);
  });

  it('with no organizations the organization predicate is left out, never bound to null', () => {
    const inner = UnitSharedRecordIds.innerRead(UnitSharedRecordIds.read({ ...INPUTS, organization: null }));
    expect(inner.equals).toEqual({ object_name: 'account', recipient_type: 'business_unit', source: 'rule' });
  });

  it('answers a fresh value per call, and the shared dispatch answers the same description', () => {
    const leaf = readLeaf();
    expect(UnitSharedRecordIds.innerRead(leaf)).not.toBe(UnitSharedRecordIds.innerRead(leaf));
    expect(fixedInnerReadOf(leaf)).toEqual(UnitSharedRecordIds.innerRead(leaf));
  });

  it('refuses to describe anything but its own branded leaf', () => {
    const leaf = readLeaf();
    for (const bad of [{ ...leaf }, SharedRecordIds.read('account', 'u1'), ReadableIds.of('account'), null, 'account', ['d1']] as unknown[]) {
      expect(() => UnitSharedRecordIds.innerRead(bad as never), String(bad)).toThrow(TypeError);
    }
    expect(refusalOf(() => fixedInnerReadOf({ ...leaf } as never)).message).toContain('SharedRecordIds, UnitSharedRecordIds');
  });
});

describe('the fixed-read brand dispatch knows both leaves', () => {
  it('names each leaf by its own brand and factory name', () => {
    expect(FIXED_READ_LEAF_NAMES).toEqual(['SharedRecordIds', 'UnitSharedRecordIds']);
    expect(fixedReadLeafBrandOf(readLeaf())).toBe(UNIT_SHARED_RECORD_IDS_BRAND);
    expect(fixedReadLeafNameOf(readLeaf())).toBe('UnitSharedRecordIds');
    expect(fixedReadLeafNameOf(SharedRecordIds.read('account', 'u1'))).toBe('SharedRecordIds');
    expect(isFixedReadLeaf(readLeaf(), [SHARED_RECORD_IDS_BRAND])).toBe(false);
    expect(isFixedReadLeaf(SharedRecordIds.read('account', 'u1'), [UNIT_SHARED_RECORD_IDS_BRAND])).toBe(false);
  });

  it('a driver may declare either name, or both', () => {
    for (const fixedReadLeaves of [['SharedRecordIds'], ['UnitSharedRecordIds'], ['SharedRecordIds', 'UnitSharedRecordIds']]) {
      expect(DriverCapabilitiesSchema.parse({ fixedReadLeaves }).fixedReadLeaves).toEqual(fixedReadLeaves);
    }
  });
});

describe('the comparand-shape door admits the leaf only for a caller that names its brand, only as $in', () => {
  it('admits either form as $in\'s comparand for that caller, under $and / $or / $not too', () => {
    for (const where of [
      { id: { $in: readLeaf() } },
      { $or: [{ owner_id: 'u1' }, { id: { $in: writeLeaf() } }] },
      { $not: { id: { $in: readLeaf() } } },
    ]) {
      expect(() => assertListComparandShapes(where, undefined, 'where', ADMIT)).not.toThrow();
    }
  });

  it('refuses it for a caller that names no brand, or only the first leaf\'s', () => {
    for (const options of [undefined, {}, { admitReadableIds: true }, { admitFixedReadLeaves: [SHARED_RECORD_IDS_BRAND] }] as const) {
      expect(envelopeOf(refusalOf(() => assertListComparandShapes({ id: { $in: readLeaf() } }, undefined, 'where', options)))).toEqual(ENVELOPE);
    }
    expect(envelopeOf(refusalOf(() => assertListComparandShapes(
      { id: { $in: SharedRecordIds.read('account', 'u1') } }, undefined, 'where', ADMIT,
    )))).toEqual(ENVELOPE);
  });

  it('refuses a copy that crossed a wire, the plain-object spelling and $nin, even for the caller that names the brand', () => {
    for (const where of [
      JSON.parse(JSON.stringify({ id: { $in: writeLeaf() } })),
      structuredClone({ id: { $in: readLeaf() } }),
      { id: { $in: { ...INPUTS } } },
      { id: { $nin: readLeaf() } },
    ]) {
      expect(envelopeOf(refusalOf(() => assertListComparandShapes(where, undefined, 'where', ADMIT)))).toEqual(ENVELOPE);
    }
  });

  it('the authoring lowering refuses the leaf as a composition fault that names it and prints none of its inputs', () => {
    const secret = UnitSharedRecordIds.read({ ...INPUTS, user: 'u-secret-42', units: ['bu-secret-42'] });
    for (const filter of [[['id', 'in', secret]], [['id', 'in', [secret]]], [['id', '!=', secret]]]) {
      const err = refusalOf(() => parseFilterAST(filter, "find('account')"));
      expect(envelopeOf(err)).toEqual({ code: StandardErrorCode.enum.INTERNAL_ERROR, status: 500 });
      expect(err.message).toContain('holds a UnitSharedRecordIds leaf, a fixed read of \'sys_record_share\'');
      expect(err.message).not.toContain('secret-42');
    }
    // A request's copy is no leaf, and keeps the author's refusal.
    const wire = JSON.parse(JSON.stringify([['id', 'in', secret]]));
    expect(envelopeOf(refusalOf(() => parseFilterAST(wire)))).toEqual(ENVELOPE);
  });

  it('the schema doors never admit it, and no operator spells it', () => {
    expect(FieldOperatorsSchema.safeParse({ $in: readLeaf() }).success).toBe(false);
    expect(FilterConditionSchema.safeParse({ id: { $in: readLeaf() } }).success).toBe(false);
    expect([...VALID_AST_OPERATORS].some((op) => /shared|unit/i.test(op))).toBe(false);
  });
});
