// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [ADR-0117] The registry's half of an object's say about the company its records belong to. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OWNING_COMPANY_FIELD_DEF } from '@objectstack/spec/data';
import { ObjectQL } from './engine.js';
import { SchemaRegistry } from './registry.js';

type Body = Record<string, any>;

const COLUMN = 'owning_company_id';
const lookup = (reference: string) => ({ type: 'lookup', reference, label: reference });
const ORDER: Body = {
  name: 'sales_order', label: 'Order', fields: { contract: lookup('contract'), opportunity: lookup('opportunity') },
  owningCompany: { inheritFrom: ['contract', 'opportunity'] },
};

describe('[ADR-0117] the registry and the owning company', () => {
  let registry: SchemaRegistry;
  let warn: ReturnType<typeof vi.spyOn>;

  const own = (body: Body, packageId = 'sales') => registry.registerObject(body as any, packageId);
  const extend = (body: Body, packageId: string, priority = 200) =>
    registry.registerObject({ name: 'sales_order', ...body } as any, packageId, undefined, 'extend', priority);
  const served = (name = 'sales_order') => registry.getObject(name) as Body;
  const list = () => served().owningCompany?.inheritFrom;
  const said = () => warn.mock.calls.map((c: unknown[]) => String(c[0])).filter((m: string) => m.includes('inheritFrom') || m.includes(COLUMN));
  const adding = (field: string, place: Body = {}) => ({ fields: { [field]: lookup(field) }, owningCompany: { inheritFrom: [{ field, ...place }] } });

  beforeEach(() => { registry = new SchemaRegistry(); warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { warn.mockRestore(); });

  it('puts an extension\'s lookup before, after or at the end of the list', () => {
    own(ORDER);
    extend(adding('quote', { before: 'contract' }), 'quotes');
    extend(adding('tender', { after: 'contract' }), 'tenders');
    extend(adding('ticket'), 'tickets');
    expect(list()).toEqual(['quote', 'contract', 'tender', 'opportunity', 'ticket']);
    expect(said()).toEqual([]);
  });

  it('starts a list on an object that declares none, and finds an anchor another extension brings', () => {
    own({ ...ORDER, owningCompany: undefined });
    extend(adding('quote', { after: 'tender' }), 'quotes', 100);
    extend(adding('tender'), 'tenders', 200);
    expect(list()).toEqual(['tender', 'quote']);
  });

  it('asks an entry last where nobody lists its anchor, and skips a field the extension does not add; both are named once', () => {
    own(ORDER);
    extend(adding('quote', { before: 'gone' }), 'quotes');
    extend({ fields: {}, owningCompany: { inheritFrom: [{ field: 'opportunity', before: 'contract' }] } }, 'other');
    expect(list()).toEqual(['contract', 'opportunity', 'quote']);
    served();
    expect(said()).toHaveLength(2);
  });

  it('folds a body that already carries the entries to itself', () => {
    own(ORDER);
    extend(adding('quote', { before: 'contract' }), 'quotes');
    const body = served();
    expect((registry.foldObjectExtendersOnto('sales_order', body) as Body).owningCompany).toEqual(body.owningCompany);
  });

  it('a manifest\'s objectExtensions entry carries the key', () => {
    const engine = new ObjectQL();
    engine.registerApp({ id: 'com.acme.sales', name: 'sales', objects: [ORDER] } as any);
    engine.registerApp({ id: 'com.acme.quotes', name: 'quotes', objectExtensions: [{ extend: 'sales_order', ...adding('quote', { before: 'contract' }) }] } as any);
    expect((engine.registry.getObject('sales_order') as Body).owningCompany.inheritFrom).toEqual(['quote', 'contract', 'opportunity']);
  });

  it('refuses an object\'s own column of the name, and registers nothing', () => {
    expect(() => own({ ...ORDER, fields: { ...ORDER.fields, [COLUMN]: lookup('department') } }))
      .toThrow(expect.objectContaining({ name: 'ObjectOwningCompanyColumnRefusedError', code: 'INVALID_METADATA', status: 422 }));
    expect(served()).toBeUndefined();
  });

  describe("[ADR-0120, note of 2026-12-27] unique: 'company'", () => {
    const STOCK: Body = { name: 'stock', label: 'Stock', ownership: 'org', sharingModel: 'public_read', fields: { code: { type: 'text', label: 'Code' } } };
    const number = (unique: unknown) => ({ erp_ref: { type: 'text', label: 'ERP number', unique } });
    let error: ReturnType<typeof vi.spyOn>;
    beforeEach(() => { error = vi.spyOn(console, 'error').mockImplementation(() => {}); });
    afterEach(() => { error.mockRestore(); });
    const errors = () => error.mock.calls.map((c: unknown[]) => String(c[0]));

    it('registers it on an object whose records have a company', () => {
      own({ ...ORDER, fields: { ...ORDER.fields, ...number('company') }, indexes: [{ fields: ['contract'], unique: 'company' }] });
      expect(served().fields.erp_ref.unique).toBe('company');
      expect(served().indexes).toContainEqual({ fields: ['contract'], unique: 'company' });
    });

    it.each([
      ['a field', { fields: number('company') }, 'field `erp_ref`'],
      ['an index', { indexes: [{ fields: ['code'], unique: 'company' }] }, 'the index on (code)'],
    ])('refuses %s of an object without one, and registers nothing', (_what, over, named) => {
      expect(() => own({ ...STOCK, ...over })).toThrow(expect.objectContaining({
        name: 'ObjectCompanyUniqueRefusedError', code: 'INVALID_METADATA', status: 422, message: expect.stringContaining(named),
      }));
      expect(served('stock')).toBeUndefined();
    });

    it('counts a stored body that still says ownership \'business_unit\' as an object without one', () => {
      expect(() => own({ ...STOCK, ownership: 'business_unit', fields: number('company') }))
        .toThrow(expect.objectContaining({ name: 'ObjectCompanyUniqueRefusedError', message: expect.stringContaining('field `erp_ref`') }));
    });

    it('does not build an extension\'s on an object without one, and names it once at error, whichever registers first', () => {
      registry.registerObject({ name: 'stock', fields: { ...number('company'), note: { type: 'text', label: 'Note' } },
        indexes: [{ fields: ['code'], unique: 'company' }, { fields: ['note'], unique: 'organization' }] } as any, 'other', undefined, 'extend', 200);
      own(STOCK);
      expect(served('stock').fields.erp_ref.unique).toBe(false);
      expect(served('stock').fields.note).toBeDefined();
      const uniques = (served('stock').indexes ?? []).filter((i: Body) => i.unique);
      expect(uniques).toEqual([{ fields: ['note'], unique: 'organization' }]);
      served('stock');
      expect(errors()).toHaveLength(2);
      expect(errors()[0]).toContain('The extension of object "stock" from package "other" declares `unique: \'company\'` on field `erp_ref`');
      expect(errors()[0]).toContain('It is NOT enforced');
    });

    it('serves an extension\'s on an object that has one', () => {
      own(ORDER);
      extend({ fields: number('company'), indexes: [{ fields: ['erp_ref', 'contract'], unique: 'company' }] }, 'other');
      expect(served().fields.erp_ref.unique).toBe('company');
      expect(served().indexes).toContainEqual({ fields: ['erp_ref', 'contract'], unique: 'company' });
      expect(errors()).toEqual([]);
    });
  });

  it('leaves the column to the author on an object owned by a unit, whose company the platform does not write', () => {
    const mine = { type: 'lookup', reference: 'department', label: 'Mine' };
    own({ name: 'stock', label: 'Stock', ownership: 'business_unit', sharingModel: 'public_read', fields: { [COLUMN]: mine } });
    expect(served('stock').fields[COLUMN]).toMatchObject(mine);
    own({ name: 'bin', label: 'Bin', ownership: 'business_unit', sharingModel: 'public_read', fields: {} });
    registry.registerObject({ name: 'bin', fields: { [COLUMN]: mine } } as any, 'other', undefined, 'extend', 200);
    expect(served('bin').fields[COLUMN]).toMatchObject(mine);
    expect(said().filter((m: string) => m.includes('is ignored'))).toEqual([]);
  });

  it('skips an extension\'s entry that is no single-value lookup, and a list on an object with no company; each is named once', () => {
    own(ORDER);
    extend({ fields: { many: { ...lookup('quote'), multiple: true }, parent: { ...lookup('quote'), type: 'master_detail' } },
      owningCompany: { inheritFrom: [{ field: 'many' }, { field: 'parent' }] } }, 'quotes');
    expect(list()).toEqual(['contract', 'opportunity']);
    own({ name: 'stock', label: 'Stock', ownership: 'none', sharingModel: 'public_read', fields: {} });
    registry.registerObject({ name: 'stock', ...adding('quote') } as any, 'other', undefined, 'extend', 200);
    expect(served('stock').owningCompany).toBeUndefined();
    served(); served('stock');
    expect(said()).toHaveLength(3);
  });

  it('names an entry of the object\'s own list that the insert does not follow, once', () => {
    own({ ...ORDER, owningCompany: { inheritFrom: ['contract', 'note', 'gone'] }, fields: { ...ORDER.fields, note: { type: 'text', label: 'Note' } } });
    served(); served();
    expect(said().map((m: string) => /lists `(\w+)`/.exec(m)?.[1])).toEqual(['note', 'gone']);
  });

  it('serves the platform\'s current column in the place of an earlier one a stored body carries', () => {
    const { deleteBehavior: _none, ...earlier } = OWNING_COMPANY_FIELD_DEF;
    own({ ...ORDER, fields: { ...ORDER.fields, [COLUMN]: { ...earlier, description: 'earlier' } } });
    expect(served().fields[COLUMN]).toEqual(OWNING_COMPANY_FIELD_DEF);
  });

  it('ignores an extension\'s own column of the name, whichever registers first', () => {
    extend({ fields: { [COLUMN]: { type: 'text', label: 'Mine' }, note: { type: 'text', label: 'Note' } } }, 'other');
    own(ORDER);
    expect(served().fields[COLUMN]).toEqual(OWNING_COMPANY_FIELD_DEF);
    expect(served().fields.note).toBeDefined();
    served();
    expect(said()).toHaveLength(1);
  });
});
