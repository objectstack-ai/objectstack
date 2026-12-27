// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** objectstack#44083 — one rule decides whether the company of a record is shown. */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { injectedSystemColumnDefs } from '@objectstack/spec/data';
import {
  applyOwningCompanyOffer,
  filterValueScopeOf,
  offersOwningCompany,
  owningCompanyLabelOf,
  owningCompanyNameOf,
  setSeveralCompanies,
  subscribeSeveralCompanies,
} from './owning-company-offer.js';

/** An object as the server serves it: the platform's own column definitions. */
const served = (extra: Record<string, unknown> = {}): any =>
  ({ name: 'deal', fields: { ...injectedSystemColumnDefs({ name: 'deal', fields: {} }), title: { type: 'text' } }, ...extra });
const hiddenOf = (schema: any) => Object.keys(schema.fields).filter((name) => schema.fields[name].hidden === true);

afterEach(() => setSeveralCompanies(undefined));

describe('applyOwningCompanyOffer', () => {
  it('leaves the column hidden until the answer is true, and shows only that column then', () => {
    const before = hiddenOf(served());
    expect(before).toContain('owning_company_id');
    for (const answer of [undefined, false]) {
      setSeveralCompanies(answer);
      expect(applyOwningCompanyOffer(served())).toEqual(served());
    }
    setSeveralCompanies(true);
    expect(hiddenOf(applyOwningCompanyOffer(served()))).toEqual(before.filter((name) => name !== 'owning_company_id'));
  });

  it('follows an answer that changes, on the same definition', () => {
    const schema = served();
    setSeveralCompanies(true);
    applyOwningCompanyOffer(schema);
    setSeveralCompanies(false);
    expect(applyOwningCompanyOffer(schema)).toEqual(served());
  });

  it('never shows it on an external object, which has no such column', () => {
    setSeveralCompanies(true);
    const external = served({ external: { remoteName: 'deals' } });
    expect(hiddenOf(applyOwningCompanyOffer(external))).toContain('owning_company_id');
    expect(offersOwningCompany('owning_company_id', external.fields.owning_company_id, external)).toBe(false);
  });

  it('touches nothing else: no fields, a field that is not the platform\'s, no schema', () => {
    setSeveralCompanies(true);
    const own = { fields: { owning_company_id: { type: 'text', hidden: true } } };
    expect(applyOwningCompanyOffer(structuredClone(own))).toEqual(own);
    for (const other of [null, undefined, {}, { fields: [] }]) expect(applyOwningCompanyOffer(other)).toBe(other);
  });
});

it('tells its subscribers only when the answer changes', () => {
  const listener = vi.fn();
  const stop = subscribeSeveralCompanies(listener);
  setSeveralCompanies(false);
  expect(listener).not.toHaveBeenCalled();
  setSeveralCompanies(true);
  setSeveralCompanies(true);
  expect(listener).toHaveBeenCalledTimes(1);
  stop();
  setSeveralCompanies(false);
  expect(listener).toHaveBeenCalledTimes(1);
});

describe('owningCompanyNameOf', () => {
  it('is the related unit\'s name, and never an id', () => {
    const record = { owning_company_id: { id: 'bu_east', name: 'East Ltd' } };
    expect(owningCompanyNameOf(served(), record)).toBeUndefined();
    setSeveralCompanies(true);
    expect(owningCompanyNameOf(served(), record)).toBe('East Ltd');
    for (const value of ['bu_east', null, undefined, {}, { id: 'bu_east', name: ' ' }]) {
      expect(owningCompanyNameOf(served(), { owning_company_id: value })).toBeUndefined();
    }
    expect(owningCompanyNameOf({ fields: {} }, record)).toBeUndefined();
    expect(owningCompanyLabelOf(served())).toBe('Owning Company');
  });
});

it('filterValueScopeOf narrows the company column alone, also through a lookup', () => {
  expect(filterValueScopeOf('owning_company_id', 'sys_business_unit')).toEqual({ kind: 'company' });
  expect(filterValueScopeOf('account.owning_company_id', 'sys_business_unit')).toEqual({ kind: 'company' });
  expect(filterValueScopeOf('owning_business_unit_id', 'sys_business_unit')).toBeUndefined();
  expect(filterValueScopeOf('owning_company_id', 'account')).toBeUndefined();
});
