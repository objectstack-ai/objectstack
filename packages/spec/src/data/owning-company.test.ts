// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { OWNING_COMPANY_FIELD_DEF } from './injected-system-column-provenance';
import { ObjectExtensionSchema, ObjectSchema } from './object.zod';

const lookup = (reference: string, extra: Record<string, unknown> = {}) => ({ type: 'lookup', label: reference, reference, ...extra });
const FIELDS = {
  title: { type: 'text', label: 'Title' },
  account: { type: 'master_detail', label: 'Account', reference: 'account' },
  sales_order: lookup('sales_order'),
  contract: lookup('contract'),
  related: lookup('contract', { multiple: true }),
};
const object = (over: Record<string, unknown> = {}) => ({ name: 'invoice', label: 'Invoice', fields: FIELDS, ...over });
const extension = (over: Record<string, unknown> = {}) => ({ extend: 'sales_order', fields: { quote: lookup('quote'), note: { type: 'text', label: 'Note' } }, ...over });

const issuesOf = (schema: { safeParse(v: unknown): any }, body: unknown): Array<[string, string]> => {
  const result = schema.safeParse(body);
  return result.success ? [] : result.error.issues.map((i: any) => [i.path.join('.'), i.message]);
};
const inheriting = (...inheritFrom: unknown[]) => ({ owningCompany: { inheritFrom } });

describe('[ADR-0117] ObjectSchema.owningCompany', () => {
  it('takes single-value lookups of the object, in the order written', () => {
    const parsed = ObjectSchema.parse(object(inheriting('sales_order', 'contract')));
    expect(parsed.owningCompany).toEqual({ inheritFrom: ['sales_order', 'contract'] });
    expect(ObjectSchema.parse(object()).owningCompany).toBeUndefined();
  });

  it.each([
    ['crm_order', 'declares no field `crm_order`'],
    ['title', '`title` is a `text` field'],
    ['account', '`account` is a `master_detail` field'],
    ['related', '`multiple: true` lookup'],
  ])('refuses %s at its place in the list', (name, why) => {
    const issues = issuesOf(ObjectSchema, object(inheriting('sales_order', name)));
    expect(issues).toHaveLength(1);
    expect(issues[0][0]).toBe('owningCompany.inheritFrom.1');
    expect(issues[0][1]).toContain(why);
  });

  it('refuses a repeat, an empty list, and a key it does not know', () => {
    expect(issuesOf(ObjectSchema, object(inheriting('contract', 'contract'))).map(([at]) => at)).toEqual(['owningCompany.inheritFrom.1']);
    expect(issuesOf(ObjectSchema, object(inheriting())).map(([at]) => at)).toEqual(['owningCompany.inheritFrom']);
    expect(issuesOf(ObjectSchema, object({ owningCompany: { inheritFrom: ['contract'], default: 'group' } }))[0][1]).toContain('`default`');
  });

  it.each([
    [{ ownership: 'none', sharingModel: 'public_read' }],
    [{ ownership: 'business_unit', sharingModel: 'public_read' }],
    [{ datasource: 'erp', external: { remoteName: 'invoices' } }],
  ])('refuses the key where the platform writes no company: %j', (over) => {
    expect(issuesOf(ObjectSchema, object({ ...over, ...inheriting('contract') })).map(([at]) => at)).toEqual(['owningCompany']);
  });
});

describe('[ADR-0117] a field of the author\'s own named owning_company_id', () => {
  const withColumn = (def: unknown, over: Record<string, unknown> = {}) => object({ fields: { ...FIELDS, owning_company_id: def }, ...over });

  it.each([
    [{ type: 'text', label: 'Unit' }],
    [lookup('sys_business_unit')],
    [lookup('department', { system: true })],
  ])('is refused where the platform writes the company: %j', (def) => {
    const issues = issuesOf(ObjectSchema, withColumn(def));
    expect(issues.map(([at]) => at)).toEqual(['fields.owning_company_id']);
    expect(issues[0][1]).toContain('Rename the field');
  });

  it('is the author\'s to declare where the platform writes none', () => {
    const own = lookup('sys_business_unit');
    expect(issuesOf(ObjectSchema, withColumn(own, { ownership: 'none', sharingModel: 'public_read' }))).toEqual([]);
    expect(issuesOf(ObjectSchema, withColumn(own, { ownership: 'business_unit', sharingModel: 'public_read' }))).toEqual([]);
    expect(issuesOf(ObjectSchema, withColumn(own, { datasource: 'erp', external: { remoteName: 'invoices' } }))).toEqual([]);
  });

  it('the platform\'s own column coming back passes, as an earlier version described it too', () => {
    const { deleteBehavior: _none, ...earlier } = OWNING_COMPANY_FIELD_DEF;
    expect(issuesOf(ObjectSchema, withColumn({ ...OWNING_COMPANY_FIELD_DEF }))).toEqual([]);
    expect(issuesOf(ObjectSchema, withColumn({ ...earlier, description: 'NULL until the stamping middleware lands.' }))).toEqual([]);
  });

  it('is refused on an extension', () => {
    const issues = issuesOf(ObjectExtensionSchema, extension({ fields: { owning_company_id: lookup('sys_business_unit') } }));
    expect(issues.map(([at]) => at)).toEqual(['fields.owning_company_id']);
    expect(issues[0][1]).toContain('an extension does not say which ownership the object it extends has');
  });
});

describe('[ADR-0117] ObjectExtensionSchema.owningCompany', () => {
  it('takes a lookup the extension adds, with its place', () => {
    const body = extension(inheriting({ field: 'quote', before: 'contract' }));
    expect(ObjectExtensionSchema.parse(body).owningCompany).toEqual({ inheritFrom: [{ field: 'quote', before: 'contract' }] });
    expect(issuesOf(ObjectExtensionSchema, extension(inheriting({ field: 'quote' })))).toEqual([]);
  });

  it.each([
    ['a field it does not add', [{ field: 'contract' }], 'owningCompany.inheritFrom.0.field'],
    ['a field that is no lookup', [{ field: 'note' }], 'owningCompany.inheritFrom.0.field'],
    ['both anchors', [{ field: 'quote', after: 'a', before: 'b' }], 'owningCompany.inheritFrom.0.before'],
    ['itself as the anchor', [{ field: 'quote', after: 'quote' }], 'owningCompany.inheritFrom.0.after'],
    ['the same lookup twice', [{ field: 'quote' }, { field: 'quote' }], 'owningCompany.inheritFrom.1.field'],
  ])('refuses %s', (_what, entries, at) => {
    expect(issuesOf(ObjectExtensionSchema, extension(inheriting(...entries))).map(([path]) => path)).toEqual([at]);
  });
});
