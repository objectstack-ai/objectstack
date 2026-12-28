// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import {
  COMPANY_SHARING_MODELS, companyDefaultVisibilityRefusal, defaultVisibilityOf, defaultVisibilityReach, isCompanySharingModel,
  narrowsDefaultVisibility, objectRecordsNameACompany, splitSharingModel, widensDefaultVisibility,
} from './default-visibility';
import { CUSTOM_SHARING_MODELS } from './field-customization';
import { ObjectSchema } from './object.zod';

const base = { name: 'crm_quote', label: 'Quote', fields: { name: { type: 'text' as const, label: 'Name' } } };
const parse = (more: Record<string, unknown>) => ObjectSchema.safeParse({ ...base, ...more });

describe('[ADR-0168 D3.1] what a default visibility says', () => {
  it('splits each value into who reads and who changes', () => {
    // 0 the owner, 1 the record's company, 2 everyone.
    expect(Object.fromEntries(CUSTOM_SHARING_MODELS.map((value) => {
      const { read, write } = defaultVisibilityReach(value);
      return [value, [splitSharingModel(value).bucket, read, write]];
    }))).toEqual({
      private: ['private', 0, 0],
      company_read: ['private', 1, 0],
      company_read_write: ['private', 1, 1],
      public_read: ['read', 2, 0],
      public_read_company_write: ['read', 2, 1],
      public_read_write: ['public', 2, 2],
    });
  });

  it('nobody changes what they do not read', () => {
    for (const value of CUSTOM_SHARING_MODELS) {
      const { read, write } = defaultVisibilityReach(value);
      expect(write, value).toBeLessThanOrEqual(read);
    }
  });

  it('an unknown value is private, and none is private outside the platform\'s own objects', () => {
    for (const value of ['everyone', 'COMPANY_READ', '', true, 1, null, {}]) expect(splitSharingModel(value).bucket, String(value)).toBe('private');
    expect(defaultVisibilityOf({ name: 'crm_quote' }).bucket).toBe('private');
    expect(defaultVisibilityOf(undefined).bucket).toBe('private');
    expect(defaultVisibilityOf({ name: 'sys_thing', isSystem: true }).bucket).toBe('public');
    expect(defaultVisibilityOf({ security: { sharingModel: 'company_read' } }).companyReads).toBe(true);
    expect(isCompanySharingModel('public_read')).toBe(false);
  });

  it('compares the two answers apart: a change that widens one and narrows the other widens and narrows', () => {
    const crossing = [['public_read', 'company_read_write'], ['company_read_write', 'public_read']] as const;
    for (const [from, to] of crossing) {
      expect(widensDefaultVisibility(from, to), `${from} ${to}`).toBe(true);
      expect(narrowsDefaultVisibility(from, to), `${from} ${to}`).toBe(true);
    }
    expect(widensDefaultVisibility('private', 'company_read')).toBe(true);
    expect(widensDefaultVisibility('public_read_company_write', 'public_read')).toBe(false);
    expect(narrowsDefaultVisibility('public_read_company_write', 'public_read')).toBe(true);
    for (const value of CUSTOM_SHARING_MODELS) expect(widensDefaultVisibility(value, value)).toBe(false);
  });

  it('an unknown value reaches what `private` reaches, whatever shape it has', () => {
    for (const value of ['nonsense', undefined, null, {}, { bucket: 'nonsense' }, { bucket: 'nonsense', companyReads: true, companyWrites: true }]) {
      expect(defaultVisibilityReach(value as never), JSON.stringify(value)).toEqual(defaultVisibilityReach('private'));
    }
  });
});

describe('[ADR-0168 D3.1] an "own company" value needs records that name a company', () => {
  it.each(COMPANY_SHARING_MODELS)('%s parses on an object with a user owner, and is refused on one without', (sharingModel) => {
    expect(parse({ sharingModel }).success).toBe(true);
    for (const more of [{ ownership: 'org' }, { ownership: 'none' }]) {
      const issues = parse({ sharingModel, ...more }).error?.issues ?? [];
      expect(issues.filter(({ path }) => path.join('.') === 'sharingModel').map(({ message }) => message).join(), JSON.stringify(more))
        .toContain("company on this object's records");
    }
  });

  it('is refused where the platform does not store the table, and says so of an adjustment too', () => {
    const external = { ...base, datasource: 'erp', external: { remoteName: 'quotes' } };
    expect(objectRecordsNameACompany(external)).toBe(false);
    expect(companyDefaultVisibilityRefusal(external, 'company_read')).toContain('crm_quote');
    expect(companyDefaultVisibilityRefusal({ ...base, ownership: 'org' }, 'public_read')).toBeUndefined();
    expect(companyDefaultVisibilityRefusal(base, 'company_read')).toBeUndefined();
  });

  it('CONTROL: the values of today are parsed on an object without a user owner as before', () => {
    for (const sharingModel of ['public_read', 'public_read_write']) expect(parse({ sharingModel, ownership: 'org' }).success).toBe(true);
  });
});
