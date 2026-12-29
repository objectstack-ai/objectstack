/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Which fields of a related record a list asks for. What matters is that a
 * record cut down to them is still called what the whole record is called, and
 * that every lookup to one object asks for the same fields: the server then
 * reads that object once (`engine-summaries-and-expansion.test.ts`).
 */
import { describe, expect, it, vi } from 'vitest';
import { getRecordDisplayName } from '../record-title.js';
import { definitionsInHand, relatedReadFields } from '../related-read-fields.js';

const text = { type: 'text' };
const USER = {
  name: 'sys_user', nameField: 'name',
  fields: { name: text, username: text, email: text, image: { type: 'image' }, phone: text, bio: text },
};
const ACCOUNT = {
  name: 'account', nameField: 'name',
  fields: { name: text, industry: { type: 'select' }, billing_address: text, billing_currency: text, notes: text },
};
const SITE = {
  name: 'site', titleFormat: '{street} - {city}',
  fields: { street: text, city: text, notes: text },
};
const DEFINITIONS: Record<string, unknown> = { sys_user: USER, account: ACCOUNT, site: SITE };
const definitionOf = (target: string) => DEFINITIONS[target];

const lookup = (reference: string, more: object = {}) => ({ type: 'lookup', reference, ...more });
const DEAL = {
  name: 'deal',
  fields: {
    name: text,
    account: lookup('account'),
    site: lookup('site'),
    owner: { type: 'user' },
    created_by: lookup('sys_user'),
    updated_by: lookup('sys_user'),
  },
};
const ask = (over: Partial<Parameters<typeof relatedReadFields>[0]> = {}) => relatedReadFields({
  objectDef: DEAL, expand: ['account'], columns: [{ field: 'name' }, { field: 'account' }], definitionOf, ...over,
});

describe('relatedReadFields', () => {
  it('asks for the name of the related record, and always for its id', () => {
    expect(ask()).toEqual({ account: { object: 'account', fields: ['id', 'name'] } });
  });

  it('asks for every field a title is written from', () => {
    expect(ask({ expand: ['site'] })).toEqual({ site: { object: 'site', fields: ['id', 'street', 'city'] } });
  });

  it('asks for the face of a person, and the same of the owner, the creator and the editor', () => {
    const asked = ask({ expand: ['owner', 'created_by', 'updated_by'] })!;
    expect(asked.owner).toEqual({ object: 'sys_user', fields: ['id', 'name', 'username', 'email', 'image'] });
    expect(asked.created_by).toEqual(asked.owner);
    expect(asked.updated_by).toEqual(asked.owner);
  });

  it('a column on one lookup is asked of every lookup to that object', () => {
    const asked = ask({ expand: ['owner', 'created_by'], columns: [{ field: 'owner.phone' }, { field: 'created_by' }] })!;
    expect(asked.owner.fields).toContain('phone');
    expect(asked.created_by).toEqual(asked.owner);
  });

  it('asks for the related columns shown, and what their own definition names', () => {
    const withUnit = {
      ...ACCOUNT, fields: { ...ACCOUNT.fields, revenue: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'billing_currency' } } },
    };
    const asked = ask({
      columns: [{ field: 'account.industry' }, 'account.revenue'],
      definitionOf: (target) => (target === 'account' ? withUnit : undefined),
    });
    expect(asked).toEqual({ account: { object: 'account', fields: ['id', 'name', 'industry', 'billing_currency', 'revenue'] } });
  });

  it('asks for the currency code an amount takes from its parent, shown or not', () => {
    const objectDef = {
      ...DEAL,
      fields: { ...DEAL.fields, amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'account.billing_currency' } } },
    };
    expect(ask({ objectDef })!.account.fields).toEqual(['id', 'name', 'billing_currency']);
  });

  it('asks for the display field a lookup names', () => {
    const objectDef = { ...DEAL, fields: { account: lookup('account', { displayField: 'billing_address' }) } };
    expect(ask({ objectDef })!.account.fields).toEqual(['id', 'name', 'billing_address']);
  });

  it('asks for a field an action of the listed object reads', () => {
    const objectDef = { ...DEAL, actions: [{ name: 'open', type: 'url', target: '/x/${record.account.notes}' }] };
    expect(ask({ objectDef })!.account.fields).toEqual(['id', 'name', 'notes']);
  });

  it('never asks for a field only the draft holds', () => {
    const draft = { ...ACCOUNT, fields: { ...ACCOUNT.fields, segment: { type: 'text', _draftOnly: true } } };
    expect(ask({ columns: [{ field: 'account.segment' }], definitionOf: () => draft })!.account.fields).toEqual(['id', 'name']);
  });

  describe('asks for the whole record', () => {
    it('while the definition is not known, beside a relation whose definition is', () => {
      expect(ask({ expand: ['account', 'owner'], definitionOf: (t) => (t === 'account' ? ACCOUNT : undefined) }))
        .toEqual({ account: { object: 'account', fields: ['id', 'name'] }, owner: { object: 'sys_user' } });
      expect(ask({ definitionOf: () => undefined })).toBeUndefined();
    });

    it('when the definition does not say what a record is called', () => {
      expect(ask({ definitionOf: () => ({ name: 'account', fields: { total: { type: 'number' } } }) })).toBeUndefined();
      expect(ask({ definitionOf: () => ({ ...ACCOUNT, nameField: 'gone' }) })).toBeUndefined();
      expect(ask({ definitionOf: () => ({ name: 'account' }) })).toBeUndefined();
    });

    it('of every relation, when one names no object', () => {
      const objectDef = { ...DEAL, fields: { ...DEAL.fields, odd: { type: 'lookup' } } };
      expect(ask({ objectDef, expand: ['account', 'odd'] })).toBeUndefined();
    });
  });

  it.each([
    ['the declared name', ACCOUNT, { id: '1', name: 'Acme', notes: 'n' }],
    ['a title', SITE, { id: '1', street: 'Main St', city: 'Oslo', notes: 'n' }],
    ['a person without a name', USER, { id: '1', name: '', username: 'ada', email: 'ada@example.test', bio: 'n' }],
    ['a derived name', { name: 'policy', fields: { policy_number: text, notes: text } }, { id: '1', policy_number: 'P-7', notes: 'n' }],
    ['an empty declared name', { name: 'part', nameField: 'code', fields: { summary: text, code: text, notes: text } }, { id: '1', code: '', summary: 'Left bracket', notes: 'n' }],
    ['no name at all', ACCOUNT, { id: '1', notes: 'n' }],
  ])('a record cut down to what is asked is still called the same: %s', (_what, def, record: Record<string, unknown>) => {
    const fields = ask({ definitionOf: () => def })!.account.fields!;
    const part = Object.fromEntries(Object.entries(record).filter(([name]) => fields.includes(name)));
    expect(part).not.toHaveProperty('notes');
    expect(getRecordDisplayName(def as never, part)).toBe(getRecordDisplayName(def as never, record));
  });
});

describe('definitionsInHand', () => {
  it('answers what is in hand, and fetches what is not for the next read', () => {
    const getObjectSchema = vi.fn(async () => { throw new Error('refused'); });
    const of = definitionsInHand({ getObjectSchema, peekObjectSchema: (name) => (name === 'account' ? ACCOUNT : undefined) });
    expect(of('account')).toBe(ACCOUNT);
    expect(getObjectSchema).not.toHaveBeenCalled();
    expect(of('site')).toBeUndefined();
    expect(getObjectSchema).toHaveBeenCalledWith('site');
  });

  it('knows none on a source that cannot say, and asks it nothing', () => {
    const getObjectSchema = vi.fn();
    expect(definitionsInHand({ getObjectSchema })('account')).toBeUndefined();
    expect(getObjectSchema).not.toHaveBeenCalled();
  });
});
