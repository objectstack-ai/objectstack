// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import type { CompanyReach } from '@objectstack/spec/contracts';
import { companyReachAdmits, companyReachColumns, companyReachFilter, recordsNameACompany, recordsNameAnOrganization, NO_COMPANY_REACHED, reachesNoCompany, unitedCompanyReach } from './company-reach.js';

const reach = (withoutCompany: boolean, ...companies: string[]): CompanyReach => ({ companies, withoutCompany });

const row = (company: unknown, organization?: string) => ({ owning_company_id: company, ...(organization ? { organization_id: organization } : {}) });

/** The filter's own meaning on one row, as SQL has it: a list never meets an empty column. */
function matches(filter: any, on: Record<string, unknown>): boolean {
  if (filter.$or) return filter.$or.some((one: unknown) => matches(one, on));
  if (filter.$and) return filter.$and.every((one: unknown) => matches(one, on));
  const [[column, want], ...more] = Object.entries<any>(filter);
  expect(more).toEqual([]);
  const value = on[column!] ?? null;
  if (want === null || typeof want === 'string') return value === want;
  expect(Object.keys(want)).toHaveLength(1);
  return value !== null && (want.$in ? want.$in.includes(value) : !want.$nin.includes(value));
}

describe('[ADR-0117 D6] the company condition', () => {
  const COUNTED = { countedUnits: ['east', 'group', 'south'] };
  const REACHES: CompanyReach[] = [
    NO_COMPANY_REACHED, reach(true), reach(false, 'east'), reach(true, 'east', 'group'),
    { ...reach(true, 'east', 'group'), ...COUNTED },
    { ...reach(true, 'east'), ...COUNTED, organization: 'org_a' }, { ...reach(true), organization: 'org_a' },
    { ...reach(false), wholeOrganizations: ['org_b'] }, { ...reach(true, 'east'), ...COUNTED, organization: 'org_a', wholeOrganizations: ['org_b'] },
  ];

  it('the condition of a query and the judgement of one row are one answer', () => {
    for (const one of REACHES) {
      for (const company of ['east', 'south', 'group', 'was_a_company', null]) for (const organization of ['org_a', 'org_b', 'org_c']) {
        const on = row(company, organization);
        expect([one, on, matches(companyReachFilter(one), on)]).toEqual([one, on, companyReachAdmits(one, on)]);
      }
    }
    expect(companyReachAdmits(reach(true, 'east'), {})).toBe(true);
    expect(companyReachAdmits(reach(true, 'east'), row(''))).toBe(false);
    expect(companyReachAdmits(reach(false, '7'), row(7))).toBe(true);
  });

  it('a mark that names no company now is none, where the units that count are known', () => {
    const top = { ...reach(true, 'east', 'group'), ...COUNTED };
    expect(companyReachAdmits(top, row('was_a_company'))).toBe(true);
    expect(companyReachAdmits(top, row('south'))).toBe(false);
    expect(companyReachAdmits(reach(true, 'east'), row('was_a_company'))).toBe(false);
    expect(companyReachAdmits({ ...reach(false, 'east'), ...COUNTED }, row('was_a_company'))).toBe(false);
  });

  it('judges a record by its own organization where several are read', () => {
    const one: CompanyReach = { ...reach(true, 'east'), ...COUNTED, organization: 'org_a', wholeOrganizations: ['org_b'] };
    expect(companyReachColumns(one)).toEqual(['owning_company_id', 'organization_id']);
    expect(companyReachColumns(reach(true, 'east'))).toEqual(['owning_company_id']);
    // An object may lack the column its condition does not read.
    expect(companyReachColumns({ ...reach(false), wholeOrganizations: ['org_b'] })).toEqual(['organization_id']);
    expect(companyReachColumns(NO_COMPANY_REACHED)).toEqual([]);
    expect(companyReachAdmits(one, row(null, 'org_a'))).toBe(true);
    expect(companyReachAdmits(one, row('theirs', 'org_b'))).toBe(true);
    for (const company of [null, 'theirs']) expect(companyReachAdmits(one, row(company, 'org_c'))).toBe(false);
    expect(companyReachAdmits(one, row(null))).toBe(false);
  });

  it('a depth that covers nothing reaches nothing, and is a condition nothing meets', () => {
    expect(reachesNoCompany(NO_COMPANY_REACHED)).toBe(true);
    expect(companyReachFilter(NO_COMPANY_REACHED)).toEqual({ owning_company_id: { $in: [] } });
    expect(REACHES.slice(1).some(reachesNoCompany)).toBe(false);
  });

  it('several reaches together: every company once, sorted, and the records without one where any reaches them', () => {
    expect(unitedCompanyReach([reach(false, 'south', 'east'), reach(true, 'east')])).toEqual(reach(true, 'east', 'south'));
    expect(unitedCompanyReach([{ ...reach(true, 'north'), topOf: ['north'] }, { ...reach(true, 'east'), topOf: ['group', 'north'] }]))
      .toEqual({ ...reach(true, 'east', 'north'), topOf: ['group', 'north'] });
    expect(unitedCompanyReach([])).toBe(NO_COMPANY_REACHED);
    expect(unitedCompanyReach([NO_COMPANY_REACHED, NO_COMPANY_REACHED])).toBe(NO_COMPANY_REACHED);
  });

  it('knows the objects whose records name their company, and their organization, and no other', () => {
    const fields = { name: { type: 'text' } };
    expect(recordsNameAnOrganization({ name: 'deal', fields })).toBe(true);
    expect(recordsNameAnOrganization({ name: 'remote', fields, external: { remoteName: 'r' } })).toBe(false);
    expect(recordsNameACompany({ name: 'deal', fields })).toBe(true);
    // No owning person, so no company.
    expect(recordsNameACompany({ name: 'rate', fields, ownership: 'org' })).toBe(false);
    // A remote table does not have the column.
    expect(recordsNameACompany({ name: 'remote', fields, external: { remoteName: 'r' } })).toBe(false);
  });
});
