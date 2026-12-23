// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0057 D1 · ADR-0090 Addendum] The one helper every asker of a record
 * depth takes it from: the canonical legs, the clip to a narrower scope or a
 * wider one, and what a context that does not state its units is answered.
 */

import { describe, it, expect, vi } from 'vitest';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import type { ObjectAccessScope, PermissionSet } from '@objectstack/spec/security';
import { PermissionEvaluator } from './permission-evaluator.js';
import { describeDepthUnits, holdingsAt, recordDepthOver, resolveRecordDepth, type RecordDepthHost } from './record-depth.js';
import { bindTestSecurityCatalog } from './__tests__/security-catalog.testkit.js';

const OBJ = 'account';
const ORG = 'org_a';
const evaluator = new PermissionEvaluator();

const set = (name: string, readScope?: ObjectAccessScope, more: Record<string, unknown> = {}, packageId?: string): PermissionSet =>
  ({
    name, label: name, ...(packageId ? { _packageId: packageId } : {}),
    objects: { [OBJ]: { allowRead: true, allowEdit: true, ...(readScope ? { readScope, writeScope: readScope } : {}), ...more } },
  }) as unknown as PermissionSet;

const depth = (...held: Array<[PermissionSet, Array<string | null>]>) =>
  recordDepthOver(evaluator, 'read', OBJ, held.map(([s, units]) => ({ set: s, units })));

describe('the legs of a depth', () => {
  it('each set\'s depth applies in the units it is held at', () => {
    expect(depth([set('lead', 'unit_and_below'), ['east']], [set('viewer', 'unit'), ['west']])).toEqual({
      scope: 'unit_and_below',
      legs: [{ scope: 'unit', units: ['west'] }, { scope: 'unit_and_below', units: ['east'] }],
    });
  });

  it('a holding without a unit is its own leg, `units: null`', () => {
    expect(depth([set('lead', 'unit'), [null]])).toEqual({ scope: 'unit', legs: [{ scope: 'unit', units: null }] });
    expect(depth([set('lead', 'unit'), ['east', null]])).toEqual({
      scope: 'unit', legs: [{ scope: 'unit', units: ['east'] }, { scope: 'unit', units: null }],
    });
  });

  it('canonical: ids sorted, each unit once at its widest unit depth, whatever the order of the holdings', () => {
    const held: Array<[PermissionSet, Array<string | null>]> = [
      [set('a', 'unit'), ['west', 'east', null]], [set('b', 'unit_and_below'), ['east', null]], [set('c', 'unit'), ['east', 'north']],
    ];
    const expected = {
      scope: 'unit_and_below',
      legs: [{ scope: 'unit', units: ['north', 'west'] }, { scope: 'unit_and_below', units: ['east'] }, { scope: 'unit_and_below', units: null }],
    };
    expect(depth(...held)).toEqual(expected);
    expect(depth(...[...held].reverse())).toEqual(expected);
  });

  it('a set whose own depth is not a unit depth brings no leg', () => {
    expect(depth([set('lead', 'unit'), ['east']], [set('own', 'own'), ['west']], [set('silent'), ['north']], [set('team', 'own_and_reports'), ['south']]))
      .toEqual({ scope: 'unit', legs: [{ scope: 'unit', units: ['east'] }] });
  });

  it.each([
    ['org depth', set('org', 'org')],
    ['View All', set('vama', undefined, { viewAllRecords: true })],
  ])('%s covers every unit: the scope alone', (_, wide) => {
    expect(depth([wide, ['east']], [set('lead', 'unit'), ['west']])).toEqual({ scope: 'org' });
  });

  it('own and own_and_reports are not about units: the scope alone', () => {
    expect(depth([set('a', 'own'), ['east']])).toEqual({ scope: 'own' });
    expect(depth([set('a', 'own_and_reports'), ['east']])).toEqual({ scope: 'own_and_reports' });
  });

  it('the scope is the evaluator\'s widest, for each verb its own', () => {
    const mixed = set('mixed', undefined, { readScope: 'unit_and_below', writeScope: 'own' });
    expect(recordDepthOver(evaluator, 'read', OBJ, [{ set: mixed, units: ['east'] }]).scope).toBe('unit_and_below');
    expect(recordDepthOver(evaluator, 'write', OBJ, [{ set: mixed, units: ['east'] }])).toEqual({ scope: 'own' });
  });
});

describe('where a set is held, from the context\'s addresses', () => {
  it('by package and name; a set no address explains is held without a unit', () => {
    const alpha = set('lead', 'unit', {}, 'com.alpha');
    const beta = set('lead', 'unit', {}, 'com.beta');
    const seeded = set('seeded', 'unit');
    const held = holdingsAt([alpha, beta, seeded], [
      { packageId: 'com.alpha', name: 'lead', units: ['east'] }, { packageId: 'com.beta', name: 'lead', units: ['west'] },
    ]);
    expect(held.map((h) => h.units)).toEqual([['east'], ['west'], [null]]);
  });
});

/** An engine double: the person's posts, in one organization, over a catalog that declares `lead`. */
function store(posts: Array<{ position: string; business_unit_id: string | null }>) {
  const tables: Record<string, Array<Record<string, unknown>>> = {
    sys_user: [{ id: 'u1', email: 'u1@example.com' }],
    sys_member: [{ user_id: 'u1', organization_id: ORG, role: 'member' }],
    sys_user_position: posts.map((p, i) => ({ id: `p${i}`, user_id: 'u1', organization_id: ORG, ...p })),
    sys_business_unit: [{ id: 'east', name: 'East' }],
  };
  const matches = (row: Record<string, unknown>, where: Record<string, unknown> = {}) =>
    Object.entries(where).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`this double reads field predicates only, not ${k}`);
      const list = (v as { $in?: unknown } | null)?.$in;
      return Array.isArray(list) ? list.includes(row[k]) : (row[k] ?? null) === v;
    });
  const find = vi.fn(async (object: string, query?: { where?: Record<string, unknown>; limit?: number }) => {
    const rows = (tables[object] ?? []).filter((r) => matches(r, query?.where));
    return typeof query?.limit === 'number' ? rows.slice(0, query.limit) : rows;
  });
  return bindTestSecurityCatalog({
    find,
    findOne: async (object: string, query?: EngineFindOneQueryInput) => {
      assertEngineFindOnePredicate(object, query);
      return (tables[object] ?? []).find((r) => matches(r, query?.where as Record<string, unknown>)) ?? null;
    },
  }, { permissions: [{ name: 'lead' }], positions: [{ name: 'lead', permissionSets: ['lead'] }] });
}

const LEAD = set('lead', 'unit_and_below');
const host = (ql: unknown, warn = vi.fn()): RecordDepthHost => ({ permissionEvaluator: evaluator, ql, logger: { warn } });
const context = (more: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ userId: 'u1', tenantId: ORG, permissions: ['lead'], ...more });
const positionReads = (ql: ReturnType<typeof store>) => ql.find.mock.calls.filter(([object]) => object === 'sys_user_position').length;

describe('the depth of a context', () => {
  it('a context that states its units is answered from them, with no read', async () => {
    const ql = store([]);
    const stated = context({ permissionSetAddresses: [{ packageId: null, name: 'lead', units: ['west'] }] });
    expect(await resolveRecordDepth(host(ql), 'read', OBJ, stated, [LEAD])).toEqual({ scope: 'unit_and_below', legs: [{ scope: 'unit_and_below', units: ['west'] }] });
    expect(ql.find).not.toHaveBeenCalled();
  });

  it.each([
    ['no addresses', {}],
    ['an empty list', { permissionSetAddresses: [] }],
    ['addresses with no units', { permissionSetAddresses: [{ packageId: null, name: 'lead' }] }],
  ])('%s: the grants are read again, once per operation context', async (_, addresses) => {
    const ql = store([{ position: 'lead', business_unit_id: 'east' }]);
    const h = host(ql);
    const ctx = context(addresses);
    const expected = { scope: 'unit_and_below', legs: [{ scope: 'unit_and_below', units: ['east'] }] };
    expect(await resolveRecordDepth(h, 'read', OBJ, ctx, [LEAD])).toEqual(expected);
    expect(await resolveRecordDepth(h, 'write', OBJ, ctx, [LEAD])).toEqual(expected);
    expect(positionReads(ql)).toBe(1);
    await resolveRecordDepth(h, 'read', OBJ, context(addresses), [LEAD]);
    expect(positionReads(ql)).toBe(2);
  });

  it('a held set the read does not explain is held without a unit', async () => {
    const ql = store([{ position: 'lead', business_unit_id: 'east' }]);
    expect(await resolveRecordDepth(host(ql), 'read', OBJ, context(), [LEAD, set('seeded', 'unit')])).toEqual({
      scope: 'unit_and_below', legs: [{ scope: 'unit', units: null }, { scope: 'unit_and_below', units: ['east'] }],
    });
  });

  it('a read that fails, or no engine: the person\'s own records, said once', async () => {
    const failing = store([]);
    failing.find.mockRejectedValue(new Error('store down'));
    for (const ql of [failing, undefined, {}]) {
      const warn = vi.fn();
      const h = host(ql, warn);
      const ctx = context();
      expect(await resolveRecordDepth(h, 'read', OBJ, ctx, [LEAD])).toEqual({ scope: 'own' });
      expect(await resolveRecordDepth(h, 'write', OBJ, ctx, [LEAD])).toEqual({ scope: 'own' });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![1]).toMatchObject({ userId: 'u1' });
    }
  });

  it('nothing is read when no unit depth is in play, on behalf of someone, or with no person', async () => {
    const ql = store([]);
    expect(await resolveRecordDepth(host(ql), 'read', OBJ, context(), [set('org', 'org')])).toEqual({ scope: 'org' });
    expect(await resolveRecordDepth(host(ql), 'read', OBJ, context(), [set('own', 'own')])).toEqual({ scope: 'own' });
    expect(await resolveRecordDepth(host(ql), 'read', OBJ, context({ onBehalfOf: { userId: 'u2' } }), [LEAD])).toEqual({ scope: 'unit_and_below' });
    expect(await resolveRecordDepth(host(ql), 'read', OBJ, { positions: ['lead'] }, [LEAD]))
      .toEqual({ scope: 'unit_and_below', legs: [{ scope: 'unit_and_below', units: null }] });
    expect(ql.find).not.toHaveBeenCalled();
  });
});

describe('the units of a depth, in words', () => {
  it('names each unit, falls back to its id, and says what no unit means', async () => {
    const words = await describeDepthUnits(store([]), {
      scope: 'unit_and_below',
      legs: [{ scope: 'unit', units: ['east', 'gone'] }, { scope: 'unit_and_below', units: null }],
    });
    expect(words).toContain("'unit' in East, gone");
    expect(words).toContain("'unit_and_below' in the person's own units");
  });

  it('says nothing for a depth with no legs, and shows ids when the names cannot be read', async () => {
    const ql = store([]);
    expect(await describeDepthUnits(ql, { scope: 'org' })).toBe('');
    expect(ql.find).not.toHaveBeenCalled();
    ql.find.mockRejectedValue(new Error('store down'));
    expect(await describeDepthUnits(ql, { scope: 'unit', legs: [{ scope: 'unit', units: ['east'] }] })).toContain("'unit' in east");
  });
});
