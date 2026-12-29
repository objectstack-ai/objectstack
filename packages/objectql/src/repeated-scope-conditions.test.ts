// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import {
  ReadableIds, SharedRecordIds, UnitSharedRecordIds, filterSubtreeProvenanceOf, markFilterSubtreeProvenance,
} from '@objectstack/spec/data';
import { foldRepeatedScopeConditions as fold } from './repeated-scope-conditions.js';

/** The composed leaf over `object`: a fresh one each call, as two belts compose two. */
const under = (object: string, scope?: Record<string, unknown>) => ({ parent: { $in: ReadableIds.compose(ReadableIds.of(object), scope as never) } });
const shared = (object = 'account', user = 'u1') => ({ id: { $in: SharedRecordIds.read(object, user) } });
const accountScope = (over: Record<string, unknown> = {}) => ({ $or: [{ owner_id: 'u1', organization_id: 'org1', ...over }, shared()] });
const order = (scope: Record<string, unknown> = accountScope()) => under('order', under('account', scope));

describe('foldRepeatedScopeConditions: a scope written twice is kept once', () => {
  it('keeps the first copy, wherever in the outermost AND the repeats sit', () => {
    const asked = { status: 'open' };
    const first = order();
    expect(fold({ $and: [{ $and: [asked, first] }, order()] })).toEqual({ $and: [{ $and: [asked, first] }] });
    const once = fold({ $and: [first, { $and: [order(), { $and: [order(), asked] }] }, order()] });
    expect(once).toEqual({ $and: [first, { $and: [{ $and: [asked] }] }] });
    expect(once.$and[0]).toBe(first);
  });

  it('folds a whole condition that holds the leaf under an $or, and the share-grant leaf', () => {
    const optional = () => ({ $or: [order(), { $and: [{ parent: null }, { owner_id: 'u1' }] }] });
    expect(fold({ $and: [optional(), optional()] })).toEqual({ $and: [optional()] });
    expect(fold({ $and: [accountScope(), accountScope()] })).toEqual({ $and: [accountScope()] });
  });

  it('keeps who wrote a rebuilt AND', () => {
    const inner = markFilterSubtreeProvenance({ $and: [order(), order()] }, 'policy');
    const out = fold({ $and: [{ status: 'open' }, inner] }) as { $and: unknown[] };
    expect(out.$and[1]).not.toBe(inner);
    expect(filterSubtreeProvenanceOf(out.$and[1])).toBe('policy');
  });
});

describe('foldRepeatedScopeConditions: two conditions that differ both stay', () => {
  const unit = (over: Record<string, unknown> = {}) => order({ id: { $in: UnitSharedRecordIds.read({
    object: 'account', user: 'u1', recipientType: 'business_unit', organization: 'org1', units: ['b1'], ...over,
  } as never) } });
  it.each<[string, unknown, unknown]>([
    ['another object', order(), under('invoice', under('account', accountScope()))],
    ['another object one step down', order(), under('order', under('contact', accountScope()))],
    ['another organization', order(), order(accountScope({ organization_id: 'org2' }))],
    ['another reader', order(), order(accountScope({ owner_id: 'u2' }))],
    ['another reader of the shares alone', order({ $or: [shared()] }), order({ $or: [shared('account', 'u2')] })],
    ['a deeper reach', order({ owner_id: { $in: ['u1', 'u2'] } }), order({ owner_id: { $in: ['u1', 'u2', 'u3'] } })],
    ['other units', unit(), unit({ units: ['b1', 'b2'] })],
    ['the units below as well', unit(), unit({ recipientType: 'unit_and_subordinates' })],
    ['the units of another person', unit(), unit({ user: 'u2' })],
    ['the units in another organization', unit(), unit({ organization: 'org2' })],
    ['no row rule beside one', under('order'), order()],
    ['one step less', order(), under('order', accountScope())],
    ['another field', order(), { other: order().parent }],
    ['a wider condition around the leaf', order(), { ...order(), status: 'open' }],
    ['a number beside its text', order({ level: 1 }), order({ level: '1' })],
    ['a missing value beside none', order({ level: undefined }), order({ level: null })],
    ['another day', order({ since: new Date(0) }), order({ since: new Date(1) })],
    ['a value that is not plain data', order({ since: new Map() }), order({ since: new Map() })],
    ['the leaf beside its lost brand', order(), JSON.parse(JSON.stringify(order()))],
  ])('%s', (_what, a, b) => {
    const where = { $and: [a, b] };
    expect(fold(where)).toBe(where);
    const other = { $and: [b, a] };
    expect(fold(other)).toBe(other);
  });

  it('never looks inside an $or or a $not', () => {
    for (const where of [
      { $or: [order(), order()] },
      { $not: { $and: [order(), order()] } },
      { $and: [order(), { $not: order() }] },
      { $and: [order(), { $or: [{ status: 'open' }, order()] }] },
    ]) expect(fold(where)).toBe(where);
  });

  it('hands a read with nothing to fold back by reference, a repeated plain comparison included', () => {
    for (const where of [undefined, {}, { status: 'open' }, { $and: [] }, { $and: [{ a: 1 }, { a: 1 }] }, order()]) {
      expect(fold(where)).toBe(where);
    }
  });

  it('a condition nested past the compared depth stays, and one that holds itself ends', () => {
    let deep: Record<string, unknown> = {};
    for (let i = 0; i < 200; i++) deep = under('order', deep);
    const same = { $and: [deep, structuredCopy(deep)] };
    expect(fold(same)).toBe(same);
    const loop: Record<string, unknown> = { leaf: order() };
    loop.self = loop;
    const other: Record<string, unknown> = { leaf: order() };
    other.self = other;
    const where = { $and: [loop, other] };
    expect(fold(where)).toBe(where);
  });
});

/** `node` rebuilt leaf by leaf, brands included. */
function structuredCopy(node: Record<string, unknown>): Record<string, unknown> {
  const leaf = (node.parent as { $in?: { object: string; scope?: Record<string, unknown> } } | undefined)?.$in;
  return leaf ? under(leaf.object, structuredCopy(leaf.scope!)) : { ...node };
}
