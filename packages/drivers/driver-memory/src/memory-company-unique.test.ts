// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `unique: 'company'` in memory (ADR-0120 D1, the note of 2026-12-27): the same
 * key as `driver-sql`'s, on both declaration surfaces. The records without a
 * company are one group; every other empty key part still exempts the record.
 */

import { describe, expect, it, vi } from 'vitest';
import { InMemoryDriver } from './memory-driver.js';
import {
  UNIQUE_VIOLATION_CODE,
  UNIQUE_VIOLATION_STATUS,
  companyUniqueConstraints,
  uniqueConstraintsFromDeclaredIndexes,
  uniqueConstraintsFromFields,
  type DeclaredIndexInput,
} from './memory-unique-constraint.js';

const ORG = 'organization_id';
const CO = 'owning_company_id';
const T = 'invoice';

const invoice = (scope: unknown, indexes?: DeclaredIndexInput[], company = true) => ({
  name: T,
  fields: {
    [ORG]: { type: 'text' },
    ...(company ? { [CO]: { type: 'text' } } : {}),
    code: { type: 'text', ...(scope === undefined ? {} : { unique: scope }) },
  },
  ...(indexes ? { indexes } : {}),
});

const open = async (schema: any) => {
  const driver = new InMemoryDriver({ persistence: false } as any);
  const error = vi.fn();
  (driver as any).logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error };
  await driver.connect();
  await driver.syncSchema(T, schema);
  return { driver, error };
};

let serial = 0;
const row = (company: string | null | undefined, code: string | null, org = 'org_a') => ({
  id: `r${++serial}`, [ORG]: org, ...(company === undefined ? {} : { [CO]: company }), code,
});

describe("unique: 'company' in memory", () => {
  describe.each([
    ['a field', invoice('company')],
    ['a declared index', invoice(undefined, [{ fields: ['code'], unique: 'company' }])],
    ['a declared index listing the company', invoice(undefined, [{ fields: [CO, 'code'], unique: 'company' }])],
  ])('%s', (_, schema) => {
    it('one holder per company, one among the records without a company, on create and on update', async () => {
      const { driver, error } = await open(schema);
      const refusal = { code: UNIQUE_VIOLATION_CODE, status: UNIQUE_VIOLATION_STATUS };
      await driver.create(T, row('bu_north', 'INV-001'));
      const south = row('bu_south', 'INV-001');
      await driver.create(T, south);
      await expect(driver.create(T, row('bu_north', 'INV-001'))).rejects.toMatchObject(refusal);
      await driver.create(T, row('bu_south_branch', 'INV-001'));
      await driver.create(T, row(null, 'INV-001'));
      await expect(driver.create(T, row(null, 'INV-001'))).rejects.toMatchObject(refusal);
      await expect(driver.create(T, row(undefined, 'INV-001'))).rejects.toMatchObject(refusal);
      // A move into a company that holds the number is refused, and the record stays where it was.
      await expect(driver.update(T, south.id, { [CO]: 'bu_north' })).rejects.toMatchObject(refusal);
      expect(await driver.findOne(T, { where: { id: south.id } })).toMatchObject({ [CO]: 'bu_south' });
      expect(await driver.find(T, {})).toHaveLength(4);
      // Another organization, and an empty value, are not compared.
      await driver.create(T, row(null, 'INV-001', 'org_b'));
      await driver.create(T, row('bu_north', null));
      await driver.create(T, row('bu_north', null));
      expect(error).not.toHaveBeenCalled();
    });
  });

  it('keys the organization, the folded company, then the listed columns', () => {
    const scope = { nullSafeColumns: [CO], scopeColumns: [ORG, CO] };
    expect(companyUniqueConstraints(invoice('company', [{ fields: ['code', ORG], unique: 'company' }]), ORG).enforced).toEqual([
      { columns: [ORG, CO, 'code'], ...scope },
      { columns: ['code', ORG, CO], ...scope },
    ]);
    expect(companyUniqueConstraints(invoice('company'), null).enforced).toEqual([
      { columns: [CO, 'code'], nullSafeColumns: [CO], scopeColumns: [CO] },
    ]);
  });

  it('without a company column nothing is enforced in its place, and the log says so', async () => {
    const { driver, error } = await open(invoice('company', undefined, false));
    await driver.create(T, { id: 'a', [ORG]: 'org_a', code: 'INV-001' });
    await driver.create(T, { id: 'b', [ORG]: 'org_a', code: 'INV-001' });
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]![0])).toMatch(/NOT enforced: the object has no 'owning_company_id' column/);
  });

  it('the three spellings authors have today are read as before', () => {
    for (const [unique, field, declared] of [
      [true, { field: 'code', scopeField: ORG }, { columns: ['code'], nullSafeColumns: [] }],
      ['organization', { field: 'code', scopeField: ORG }, { columns: [ORG, 'code'], nullSafeColumns: [], scopeColumns: [ORG] }],
      ['global', { field: 'code', scopeField: null }, { columns: ['code'], nullSafeColumns: [] }],
    ] as const) {
      expect([unique, uniqueConstraintsFromFields(invoice(unique), ORG)]).toEqual([unique, [expect.objectContaining(field)]]);
      expect([unique, uniqueConstraintsFromDeclaredIndexes(invoice(undefined, [{ fields: ['code'], unique }]), ORG)]).toEqual([
        unique, [expect.objectContaining(declared)],
      ]);
      expect(companyUniqueConstraints(invoice(unique, [{ fields: ['code'], unique }]), ORG)).toEqual({ enforced: [], unenforced: [] });
    }
  });
});
