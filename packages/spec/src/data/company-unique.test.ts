// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0120, the note of 2026-12-27 under D1] Where `unique: 'company'` may be
 * declared: on an object with the platform's company column and storage behind
 * it. Elsewhere it is refused at the declaration, and never read as another
 * scope.
 */

import { describe, expect, it } from 'vitest';
import { defineStack } from '../stack.zod';
import { companyUniqueWithoutCompany } from './injected-system-column-provenance';
import { ObjectExtensionSchema, ObjectSchema } from './object.zod';

const FIELDS = {
  title: { type: 'text', label: 'Title' },
  erp_ref: { type: 'text', label: 'ERP number', unique: 'company' },
};
const INDEX = { fields: ['title', 'erp_ref'], unique: 'company' };
const invoice = (over: Record<string, unknown> = {}) => ({ name: 'crm_invoice', label: 'Invoice', fields: FIELDS, indexes: [INDEX], ...over });
const issuesOf = (body: unknown): Array<[string, string]> => {
  const result = ObjectSchema.safeParse(body);
  return result.success ? [] : result.error.issues.map((i) => [i.path.join('.'), i.message]);
};

/** Every declaration that leaves an object without the column, or without storage behind it. */
const WITHOUT_COMPANY: Array<[string, Record<string, unknown>]> = [
  ["ownership 'none'", { ownership: 'none', sharingModel: 'public_read' }],
  ["ownership 'org'", { ownership: 'org' }],
  ["ownership 'business_unit'", { ownership: 'business_unit' }],
  ['systemFields: false', { systemFields: false }],
  // The one kind a connector or datasource pull writes into, so a pull never matches by a per-company key.
  ['a synced object', { managedBy: 'synced' }],
  ['an external object', { external: { remoteName: 'INVOICES' }, datasource: 'erp' }],
];

describe("unique: 'company' on an object", () => {
  it('is accepted on a user-owned object, on a field and on an index, and kept as written', () => {
    const parsed = ObjectSchema.parse(invoice());
    expect((parsed.fields as any).erp_ref.unique).toBe('company');
    expect(parsed.indexes?.[0]?.unique).toBe('company');
    expect(issuesOf(invoice({ ownership: 'user' }))).toEqual([]);
  });

  it('is accepted on an index that lists the company column itself', () => {
    expect(issuesOf(invoice({ indexes: [{ fields: ['owning_company_id', 'title'], unique: 'company' }] }))).toEqual([]);
  });

  it.each(WITHOUT_COMPANY)('is refused with %s, once at each declaration', (_what, over) => {
    const issues = issuesOf(invoice(over)).filter(([, message]) => message.includes("unique: 'company'"));
    expect(issues.map(([at]) => at)).toEqual(['fields.erp_ref.unique', 'indexes.0.unique']);
    expect(issues[0]![1]).toBe(
      "Object `crm_invoice` declares `unique: 'company'` on field `erp_ref`, but the platform writes no company on that "
      + "object's records. It does so where a record has a user owner (`ownership: 'user'`, the default) and the platform "
      + "stores the table. Declare `unique: 'organization'` (one holder per organization), or make the records user-owned.",
    );
    expect(issues[1]![1]).toContain('on the index on (title, erp_ref)');
  });

  it.each([[true], ['organization'], ['global']])('leaves unique: %s on such an object as it was', (unique) => {
    const body = invoice({ ownership: 'org', fields: { ...FIELDS, erp_ref: { ...FIELDS.erp_ref, unique } }, indexes: [] });
    expect(issuesOf(body)).toEqual([]);
  });

  it('answers for a body that was never parsed', () => {
    expect(companyUniqueWithoutCompany(undefined)).toEqual([]);
    expect(companyUniqueWithoutCompany({ fields: null, indexes: 'x' })).toEqual([]);
    expect(companyUniqueWithoutCompany({ ownership: 'org', fields: { a: null, b: { unique: 'company' } } }).map((b) => b.path)).toEqual([['fields', 'b', 'unique']]);
  });
});

describe("unique: 'company' in an extension", () => {
  const extension = { extend: 'crm_invoice', fields: { erp_ref__c: { type: 'text', label: 'ERP number', unique: 'company' } }, indexes: [INDEX] };
  const stack = (over: Record<string, unknown>, at: 'top' | 'packages' = 'top') => {
    const { fields: { title }, ...rest } = invoice({ indexes: [], ...over }) as any;
    const objects = [{ ...rest, fields: { title, erp_ref: { type: 'text', label: 'ERP number' } } }];
    const manifest = { id: 'com.example.crm', name: 'crm', version: '1.0.0', type: 'app', namespace: 'crm' };
    return at === 'top'
      ? { manifest, objects, objectExtensions: [extension] }
      : { manifest, packages: [
        { manifest: { ...manifest, objects } },
        { manifest: { ...manifest, id: 'com.example.more', name: 'more', namespace: 'more', objectExtensions: [extension] } },
      ] };
  };

  it('parses on its own: its text does not say what the object is', () => {
    expect(ObjectExtensionSchema.safeParse(extension).success).toBe(true);
  });

  it('is accepted by defineStack on a user-owned object', () => {
    expect(() => defineStack(stack({}) as any)).not.toThrow();
  });

  it.each([['top', 'objectExtensions[0]'], ['packages', 'packages[1].manifest.objectExtensions[0]']] as const)(
    'is refused by defineStack where the stack holds an object without a company (%s)',
    (at, path) => {
      let message = '';
      try { defineStack(stack({ ownership: 'org' }, at) as any); } catch (e) { message = String((e as Error).message); }
      expect(message).toContain(`${path}.fields.erp_ref__c.unique: The extension of object \`crm_invoice\` declares \`unique: 'company'\``);
      expect(message).toContain(`${path}.indexes.0.unique:`);
    },
  );

  it('is left to the registry where the stack does not hold the object', () => {
    const { objects: _objects, ...rest } = stack({ ownership: 'org' }) as any;
    expect(() => defineStack(rest)).not.toThrow();
  });
});
