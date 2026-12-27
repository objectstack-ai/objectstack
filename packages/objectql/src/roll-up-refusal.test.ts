// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #44447 — `SchemaRegistry.rollUpRefusal`: what a roll-up `summary` field would
 * be refused for, asked by the metadata save of an object extension
 * (`@objectstack/metadata-protocol`), which cannot import this package.
 */

import { describe, expect, it } from 'vitest';
import type { RollUpDeclaration } from './roll-up-refusal.js';
import { SchemaRegistry } from './registry.js';

const objects: Record<string, unknown> = {
  person: { name: 'person', fields: { email: { type: 'email' }, nick: { type: 'email' }, seed: { type: 'text', internal: true }, pin: { type: 'password' } } },
  visit: {
    name: 'visit',
    fields: {
      person_id: { type: 'lookup', reference: 'person' },
      code: { type: 'text', internal: true },
      key: { type: 'secret' },
      host_id: { type: 'user' },
      host_ids: { type: 'user', multiple: true },
      person_ids: { type: 'lookup', reference: 'person', multiple: true },
      visit_id: { type: 'lookup', reference: 'visit' },
      place: { type: 'text' },
      cost: { type: 'number' },
      ends_at: { type: 'datetime' },
      long: { type: 'formula', expression: { dialect: 'cel', source: 'record.cost > 5' } },
    },
  },
  party: {
    name: 'party',
    fields: {
      guest_ids: { type: 'lookup', reference: 'person', multiple: true },
      host_id: { type: 'lookup', reference: 'person' },
    },
  },
  meeting: { name: 'meeting', fields: { guest_ids: { type: 'lookup', reference: 'person', multiple: true } } },
  badge: { name: 'badge', fields: { holder: { type: 'lookup', reference: 'person', internal: true } } },
};
const registry = new SchemaRegistry({ multiTenant: false });
const ask = (over: Partial<RollUpDeclaration>) => {
  const refused = registry.rollUpRefusal({ parent: 'person', object: 'visit', relationshipField: 'person_id', function: 'count', ...over }, (name) => objects[name]);
  return refused && [refused.key, refused.column, refused.withheld];
};

describe('SchemaRegistry.rollUpRefusal', () => {
  it.each<[string, Partial<RollUpDeclaration>, string, string]>([
    ['an internal column as the field', { function: 'max', field: 'code' }, 'field', 'code'],
    ['a credential as the field', { function: 'max', field: 'key' }, 'field', 'key'],
    ['the field of a count, which reads none', { field: 'code' }, 'field', 'code'],
    ['the relationship field', { relationshipField: 'code' }, 'relationshipField', 'code'],
    ['a relationship field the engine finds', { object: 'badge', relationshipField: undefined }, 'relationshipField', 'holder'],
    ['a key of the filter', { filter: { code: { $gte: 'a' } } }, 'filter', 'code'],
    ['a presence check of a credential', { filter: { key: { $ne: null } } }, 'filter', 'key'],
    ['a key under $or', { filter: { $or: [{ place: 'a' }, { $and: [{ code: 'a' }] }] } }, 'filter', 'code'],
    ['a comparand', { filter: { place: { $eq: { $field: 'code' } } } }, 'filter', 'code'],
    ['a key through a relation', { filter: { person_id: { seed: { $gte: 'a' } } } }, 'filter', 'seed'],
    ['a credential through a relation under $or', { filter: { $or: [{ person_id: { pin: { $ne: null } } }] } }, 'filter', 'pin'],
  ])('a column the platform never returns: %s', (_what, over, key, column) => {
    expect(ask(over)).toEqual([key, column, true]);
  });

  it.each<[string, Partial<RollUpDeclaration>, string, string | undefined]>([
    ['a field the child does not have', { function: 'max', field: 'nope' }, 'field', 'nope'],
    ['an empty name as the field', { function: 'sum', field: '' }, 'field', undefined],
    ['a path as the field', { function: 'sum', field: 'cost.value' }, 'field', 'cost.value'],
    ['a relationship field the child does not have', { relationshipField: 'nope' }, 'relationshipField', 'nope'],
    ['an ordinary column as the relationship field', { relationshipField: 'place' }, 'relationshipField', 'place'],
    ['the child\'s id as the relationship field', { relationshipField: 'id' }, 'relationshipField', 'id'],
    ['a reference to another object as the relationship field', { relationshipField: 'visit_id' }, 'relationshipField', 'visit_id'],
    ['a list of people as the relationship field', { parent: 'sys_user', relationshipField: 'host_ids' }, 'relationshipField', 'host_ids'],
    ['a lookup that takes several as the relationship field', { relationshipField: 'person_ids' }, 'relationshipField', 'person_ids'],
    ['a list the engine finds where none is written', { object: 'meeting', relationshipField: undefined }, 'relationshipField', 'guest_ids'],
    ['a function that does not take the field\'s type', { function: 'max', field: 'place' }, 'field', 'place'],
    ['a filter key the child does not have', { filter: { nope: 1 } }, 'filter', 'nope'],
    ['a filter key the related object does not have', { filter: { person_id: { nope: 1 } } }, 'filter', 'nope'],
    ['a filter that cannot be read', { filter: 'place' as never }, 'filter', undefined],
    ['a comparison two relations away with a column only the nearer one has', { filter: { visit_id: { person_id: { email: { $eq: { $field: 'place' } } } } } }, 'filter', 'place'],
    ['a dotted filter key', { filter: { 'person_id.email': 'a' } }, 'filter', undefined],
    ['a formula as a filter key', { filter: { long: true } }, 'filter', undefined],
    ['an operator there is none of', { filter: { person_id: { email: { $near: 'a' } } } }, 'filter', undefined],
    ['a comparison of two columns of different classes', { filter: { cost: { $eq: { $field: 'place' } } } }, 'filter', undefined],
    ['a pattern that is no text', { filter: { place: { $like: 1 } } }, 'filter', undefined],
    ['a text operator over a column', { filter: { place: { $contains: { $field: 'place' } } } }, 'filter', undefined],
    ['a column compared without an operator', { filter: { $not: { place: { $field: 'place' } } } }, 'filter', undefined],
    ['a text operator on a number', { filter: { cost: { $contains: 'a' } } }, 'filter', undefined],
  ])('a roll-up the engine could not compute: %s', (_what, over, key, column) => {
    expect(ask(over)).toEqual([key, column, false]);
  });

  it.each<[string, Partial<RollUpDeclaration>]>([
    ['a count', {}],
    ['a relationship field the engine finds', { relationshipField: undefined }],
    ['a count beside a field the child does not have', { field: 'nope' }],
    ['a written reference beside a list', { object: 'party', relationshipField: 'host_id' }],
    ['the reference the engine finds beside a list', { object: 'party', relationshipField: undefined }],
    ['a user field, on users', { parent: 'sys_user', relationshipField: 'host_id' }],
    ['the latest of a datetime', { function: 'max', field: 'ends_at' }],
    ['a sum with a filter', { function: 'sum', field: 'cost', filter: { place: 'a', cost: { $gt: 5 } } }],
    ['a comparison of two columns', { filter: { $or: [{ cost: { $gt: { $field: 'cost' } } }, { place: { $like: 'a%' } }] } }],
    ['a comparison of two columns of a related object', { filter: { visit_id: { cost: { $gt: { $field: 'cost' } }, person_id: { email: { $eq: { $field: 'nick' } } } } } }],
    ['a filter through a relation', { filter: { person_id: { email: 'a@example.com' } } }],
    ['a filter on the platform\'s own columns', { filter: { $and: [{ id: { $ne: 'a' } }, { created_at: { $gte: '{today}' } }] } }],
    ['a child nobody registered', { object: 'elsewhere', function: 'max', field: 'nope' }],
  ])('CONTROL: taken: %s', (_what, over) => {
    expect(ask(over)).toBeUndefined();
  });
});
