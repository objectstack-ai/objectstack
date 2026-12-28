// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { injectedSystemColumnDefs } from './injected-system-column-provenance';
import { summaryRelationOf } from './summary-relation';

const USER = 'sys_user';
const ORG = 'sys_organization';
const UNIT = 'sys_business_unit';
const lookup = (reference: unknown, extra: Record<string, unknown> = {}) => ({ type: 'lookup', reference, ...extra });
const authored = (field: string) => ({ field, platformColumn: false });
const platform = (field: string) => ({ field, platformColumn: true });

/** The answer for the authored document, for the registered one (platform columns first), and for `fields` as an array: one answer. */
function relationOf(fields: Record<string, Record<string, unknown>>, parent: string, rest: Record<string, unknown> = {}) {
  const child = { name: 'badge', ...rest, fields };
  const injected = injectedSystemColumnDefs(child);
  const registered = { ...child, fields: { ...Object.fromEntries(Object.entries(injected).filter(([name]) => !(name in fields))), ...fields } };
  const listed = { ...child, fields: Object.entries(fields).map(([name, def]) => ({ name, ...def })) };
  const answers = [child, registered, listed].map((shape) => summaryRelationOf(shape, parent));
  expect(answers[1]).toEqual(answers[0]);
  expect(answers[2]).toEqual(answers[0]);
  return answers[0];
}

describe('summaryRelationOf: the child field an unnamed roll-up reads through (#44748)', () => {
  it.each([
    ['a lookup', { person: lookup(USER) }, USER, 'person'],
    ['a master_detail', { person: { type: 'master_detail', reference: USER } }, USER, 'person'],
    ['the first of two lookups', { person: lookup(USER), reviewer: lookup(USER) }, USER, 'person'],
    ['a lookup declared after a user field', { reviewer: { type: 'user' }, person: lookup(USER) }, USER, 'person'],
    ['a user field', { person: { type: 'user' } }, USER, 'person'],
    ['an authored owner_id', { owner_id: lookup(USER, { label: 'Rep' }) }, USER, 'owner_id'],
    // The platform adds no such column (ADR-0117), so one the author declares is the author's.
    ['an authored owning_business_unit_id', { owning_business_unit_id: lookup(UNIT, { label: 'Region' }), unit: lookup(UNIT) }, UNIT, 'owning_business_unit_id'],
    ['a link to an ordinary object', { order: lookup('order') }, 'order', 'order'],
  ])('takes %s', (_what, fields, parent, field) => {
    expect(relationOf(fields, parent)).toEqual(authored(field));
  });

  it.each([
    ['created_by', { created_by: lookup(USER, { label: 'Author' }), person: lookup(USER) }, USER, 'person'],
    ['organization_id', { organization_id: lookup(ORG, { label: 'Company' }), client: lookup(ORG) }, ORG, 'client'],
  ])('a relabelled %s is still the platform\'s: a link declared after it wins', (_column, fields, parent, field) => {
    expect(relationOf(fields, parent)).toEqual(authored(field));
  });

  it.each([
    ['nothing', {}, USER, 'created_by'],
    ['a relabelled updated_by', { updated_by: lookup(USER, { label: 'Editor' }) }, USER, 'created_by'],
    ['a relabelled organization_id', { organization_id: lookup(ORG, { label: 'Company' }) }, ORG, 'organization_id'],
    ['no link to a business unit', {}, UNIT, 'owning_company_id'],
    ['a user field that holds several people', { people: { type: 'user', multiple: true } }, USER, 'created_by'],
  ])('with %s of the author\'s own, takes the platform\'s column and says so', (_what, fields, parent, field) => {
    expect(relationOf(fields, parent)).toEqual(platform(field));
  });

  it('a lookup that holds several records is taken only when nothing else points back', () => {
    const watchers = lookup(USER, { multiple: true });
    expect(relationOf({ watchers }, USER)).toEqual(platform('created_by'));
    expect(relationOf({ watchers, assignee: { type: 'user' } }, USER)).toEqual(authored('assignee'));
    expect(relationOf({ watchers, assignee: lookup(USER) }, USER)).toEqual(authored('assignee'));
    expect(relationOf({ orders: lookup('order', { multiple: true }) }, 'order')).toEqual(authored('orders'));
    expect(relationOf({ watchers }, USER, { systemFields: false })).toEqual(authored('watchers'));
  });

  it('a child with no platform columns takes its user field, and answers nothing without one', () => {
    expect(relationOf({ person: { type: 'user' } }, USER, { systemFields: false })).toEqual(authored('person'));
    expect(relationOf({ title: { type: 'text' } }, USER, { systemFields: false })).toBeUndefined();
  });

  it('a user field links to Users and to nothing else', () => {
    expect(relationOf({ person: { type: 'user' } }, 'order')).toBeUndefined();
  });

  it('passes over a reference it cannot read, and reports it', () => {
    const unreadable: string[] = [];
    const child = { name: 'badge', fields: { legacy: lookup({ object: 'order' }), order: lookup('order') } };
    expect(summaryRelationOf(child, 'order', (field) => unreadable.push(field))).toEqual(authored('order'));
    expect(unreadable).toEqual(['legacy']);
  });

  it.each([undefined, null, 'badge', {}, { fields: null }, { fields: [null, { type: 'lookup' }] }])('answers nothing for %j', (child) => {
    expect(summaryRelationOf(child, 'order')).toBeUndefined();
  });
});
