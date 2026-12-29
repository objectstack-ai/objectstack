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
  withoutOfferedCompany,
} from './owning-company-offer.js';

/** An object as the server serves it: the platform's own column definitions. */
const served = (extra: Record<string, unknown> = {}): any =>
  ({ name: 'deal', fields: { ...structuredClone(injectedSystemColumnDefs({ name: 'deal', fields: {} })), title: { type: 'text' } }, ...extra });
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

  it('leaves a field of the author\'s own under that name alone, where the platform adds no such column', () => {
    setSeveralCompanies(true);
    const platform = served().fields.owning_company_id;
    for (const extra of [{ ownership: 'org' }, { ownership: 'none' }, { managedBy: 'engine-owned' }, { name: 'sys_thing' }]) {
      const own = served(extra);
      expect(applyOwningCompanyOffer(structuredClone(own)), JSON.stringify(extra)).toEqual(own);
      expect(offersOwningCompany('owning_company_id', platform, own)).toBe(false);
    }
    // Another kind of field, or one without the platform's mark, is never the platform's.
    for (const other of [{ ...platform, type: 'text' }, { ...platform, reference: 'account' }, { ...platform, system: undefined }]) {
      expect(offersOwningCompany('owning_company_id', other, served())).toBe(false);
    }
  });

  it('touches nothing else: no fields, a field that is not the platform\'s, no schema', () => {
    setSeveralCompanies(true);
    const own = { fields: { owning_company_id: { type: 'text', hidden: true } } };
    expect(applyOwningCompanyOffer(structuredClone(own))).toEqual(own);
    for (const other of [null, undefined, {}, { fields: [] }]) expect(applyOwningCompanyOffer(other)).toBe(other);
  });
});

// objectstack#44090 — a webhook's Company, the one company it is limited to.
describe('the company a platform object lets a person choose', () => {
  const webhook = (extra: Record<string, unknown> = {}): any =>
    ({ name: 'sys_webhook', fields: { record_company_id: { type: 'lookup', reference: 'sys_business_unit', hidden: true }, url: { type: 'text' } }, ...extra });

  it('is shown by the same answer as the company column, and hidden again with it', () => {
    const schema = webhook();
    expect(applyOwningCompanyOffer(schema)).toEqual(webhook());
    setSeveralCompanies(true);
    expect(hiddenOf(applyOwningCompanyOffer(schema))).toEqual([]);
    setSeveralCompanies(false);
    expect(applyOwningCompanyOffer(schema)).toEqual(webhook());
  });

  it('is that object\'s field alone: another object\'s hidden record_company_id stays hidden', () => {
    setSeveralCompanies(true);
    expect(hiddenOf(applyOwningCompanyOffer(webhook({ name: 'deal' })))).toEqual(['record_company_id']);
  });

  // objectstack#46271: a sharing rule's switch, with nothing to switch while there is one company.
  it('shows the sharing rule option by the same answer, and leaves another hidden field of the rule alone', () => {
    const rule = (): any => ({
      name: 'sys_sharing_rule',
      fields: { within_record_company: { type: 'boolean', hidden: true }, recipient_expand_as: { type: 'text', hidden: true } },
    });
    const schema = rule();
    expect(applyOwningCompanyOffer(schema)).toEqual(rule());
    setSeveralCompanies(true);
    expect(hiddenOf(applyOwningCompanyOffer(schema))).toEqual(['recipient_expand_as']);
    setSeveralCompanies(false);
    expect(applyOwningCompanyOffer(schema)).toEqual(rule());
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

describe('withoutOfferedCompany', () => {
  it('hides the column in a copy, for a layout nobody wrote', () => {
    const one = served();
    expect(withoutOfferedCompany(one)).toBe(one);
    setSeveralCompanies(true);
    const two = applyOwningCompanyOffer(served());
    expect(withoutOfferedCompany(two)).toEqual(one);
    expect(two.fields.owning_company_id.hidden).toBe(false);
  });

  it('answers the same object where there is nothing to leave out, or the author lists the column', () => {
    setSeveralCompanies(true);
    const listed = applyOwningCompanyOffer(served({ fieldGroups: [{ key: 'main' }, { key: 'who', fields: ['owning_company_id'] }] }));
    expect(withoutOfferedCompany(listed)).toBe(listed);
    for (const other of [null, undefined, {}, { fields: [] }, { fields: { title: { type: 'text' } } }]) {
      expect(withoutOfferedCompany(other)).toBe(other);
    }
  });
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

it('filterValueScopeOf narrows the company column alone, also through a lookup, and only while it is shown', () => {
  expect(filterValueScopeOf('owning_company_id', 'sys_business_unit')).toBeUndefined();
  setSeveralCompanies(true);
  expect(filterValueScopeOf('owning_company_id', 'sys_business_unit')).toEqual({ kind: 'company' });
  expect(filterValueScopeOf('account.owning_company_id', 'sys_business_unit')).toEqual({ kind: 'company' });
  expect(filterValueScopeOf('owning_business_unit_id', 'sys_business_unit')).toBeUndefined();
  expect(filterValueScopeOf('owning_company_id', 'account')).toBeUndefined();
});
