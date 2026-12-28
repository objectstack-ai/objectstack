// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0057 D1 · ADR-0090 Addendum] The one helper every asker of a record
 * depth takes it from: the depth is read post by post, a post's write depth
 * counts with a write that post, a direct grant or the `everyone` baseline
 * grants, the legs are canonical, and a context that does not state its posts
 * is answered the same.
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import { AUTHZ_GRANTS_CACHE_TTL_ENV, resolveUserAuthzGrants } from '@objectstack/core';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import type { RecordDepth } from '@objectstack/spec/contracts';
import type { ObjectAccessScope, PermissionSet } from '@objectstack/spec/security';
import { NO_COMPANY_DEPTH } from './company-depth.js';
import { PermissionEvaluator } from './permission-evaluator.js';
import { depthByPost, describeDepthUnits, holdingsAt, recordDepthOver, resolveRecordDepth, type HeldPost, type RecordDepthHost } from './record-depth.js';
import { bindTestSecurityCatalog } from './__tests__/security-catalog.testkit.js';

const OBJ = 'account';
const ORG = 'org_a';
const evaluator = new PermissionEvaluator();

type Grants = Partial<Record<'allowRead' | 'allowEdit' | 'allowDelete' | 'allowTransfer' | 'allowRestoreOwnDeleted' | 'manageRecycleBin' | 'allowCreate' | 'viewAllRecords' | 'modifyAllRecords', boolean>>;

/** A set with one depth for read and write, granting read and edit unless `grants` says otherwise. */
const set = (name: string, depth?: ObjectAccessScope, grants: Grants & { readScope?: ObjectAccessScope; writeScope?: ObjectAccessScope } = {}, packageId?: string): PermissionSet =>
  ({
    name, label: name, ...(packageId ? { _packageId: packageId } : {}),
    objects: { [OBJ]: { allowRead: true, allowEdit: true, ...(depth ? { readScope: depth, writeScope: depth } : {}), ...grants } },
  }) as unknown as PermissionSet;

const at = (position: string | null, unit: string | null): HeldPost => ({ position, unit });
type Held = Array<[PermissionSet, ...HeldPost[]]>;
const over = (opClass: 'read' | 'write', held: Held) =>
  recordDepthOver(evaluator, opClass, OBJ, held.map(([s, ...posts]) => ({ set: s, posts })));
const read = (...held: Held) => over('read', held);
const write = (...held: Held) => over('write', held);

describe('a depth is read post by post', () => {
  it('each post\'s depth applies in the post\'s own unit', () => {
    expect(read([set('lead', 'unit_and_below'), at('lead', 'east')], [set('viewer', 'unit'), at('viewer', 'west')])).toEqual({
      scope: 'unit_and_below',
      legs: [{ scope: 'unit', units: ['west'] }, { scope: 'unit_and_below', units: ['east'] }],
    });
  });

  it('the sets of one post combine: the widest depth they declare is the post\'s', () => {
    expect(read([set('team', 'own_and_reports'), at('lead', 'east')], [set('unit', 'unit'), at('lead', 'east')]))
      .toEqual({ scope: 'unit', legs: [{ scope: 'unit', units: ['east'] }] });
    expect(write([set('verb', undefined), at('lead', 'east')], [set('depth', 'unit', { allowEdit: false }), at('lead', 'east')]))
      .toEqual({ scope: 'unit', legs: [{ scope: 'unit', units: ['east'] }] });
  });

  it('the sets of two posts do not combine, two positions in one unit included', () => {
    const expected = { scope: 'unit', legs: [{ scope: 'own_and_reports' }, { scope: 'unit', units: ['east'] }] };
    expect(read([set('team', 'own_and_reports'), at('head', 'east')], [set('unit', 'unit'), at('clerk', 'east')])).toEqual(expected);
    expect(write([set('verb', undefined), at('clerk', 'east')], [set('depth', 'unit', { allowEdit: false }), at('viewer', 'east')]))
      .toEqual({ scope: 'own' });
  });

  it('a post without a unit is its own leg, `units: null`', () => {
    expect(read([set('lead', 'unit'), at('lead', null)])).toEqual({ scope: 'unit', legs: [{ scope: 'unit', units: null }] });
    expect(read([set('lead', 'unit'), at('lead', 'east'), at(null, null)])).toEqual({
      scope: 'unit', legs: [{ scope: 'unit', units: ['east'] }, { scope: 'unit', units: null }],
    });
  });

  it('canonical: the reports first, ids sorted, each unit in one leg at its widest, whatever the order of the holdings', () => {
    const held: Held = [
      [set('a', 'unit'), at('a', 'west'), at('a', 'east'), at('a', null)],
      [set('b', 'unit_and_below'), at('b', 'east'), at('b', null)],
      [set('c', 'unit'), at('c', 'east'), at('c', 'north')],
      [set('d', 'own_and_reports'), at('d', 'south')],
    ];
    const expected = {
      scope: 'unit_and_below',
      legs: [
        { scope: 'own_and_reports' }, { scope: 'unit', units: ['north', 'west'] },
        { scope: 'unit_and_below', units: ['east'] }, { scope: 'unit_and_below', units: null },
      ],
    };
    expect(read(...held)).toEqual(expected);
    expect(read(...[...held].reverse())).toEqual(expected);
  });

  it('a post whose depth is own, or that declares none, brings no leg', () => {
    expect(read([set('lead', 'unit'), at('lead', 'east')], [set('own', 'own'), at('own', 'west')], [set('silent'), at('silent', 'north')]))
      .toEqual({ scope: 'unit', legs: [{ scope: 'unit', units: ['east'] }] });
  });

  it.each([
    ['org depth', set('org', 'org')],
    ['View All and Modify All', set('vama', undefined, { viewAllRecords: true, modifyAllRecords: true })],
  ])('%s covers every unit and the reports: the scope alone, for both verbs', (_, wide) => {
    const others: Held = [[set('lead', 'unit'), at('lead', 'west')], [set('team', 'own_and_reports'), at('team', null)]];
    expect(read([wide, at('wide', 'east')], ...others)).toEqual({ scope: 'org' });
    expect(write([wide, at('wide', 'east')], ...others)).toEqual({ scope: 'org' });
  });

  it('own, and own_and_reports without a unit depth, are the scope alone', () => {
    expect(read([set('a', 'own'), at('a', 'east')])).toEqual({ scope: 'own' });
    expect(read([set('a', 'own_and_reports'), at('a', 'east')])).toEqual({ scope: 'own_and_reports' });
    expect(write([set('a', 'own_and_reports'), at('a', 'east')], [set('b', 'own'), at('b', 'west')])).toEqual({ scope: 'own_and_reports' });
  });

  it('own_and_reports is a leg of its own beside another post\'s unit depth, for read and for write', () => {
    const held: Held = [[set('head', 'own_and_reports'), at('head', 'west')], [set('lead', 'unit_and_below'), at('lead', 'east')]];
    const expected = { scope: 'unit_and_below', legs: [{ scope: 'own_and_reports' }, { scope: 'unit_and_below', units: ['east'] }] };
    expect(read(...held)).toEqual(expected);
    expect(write(...held)).toEqual(expected);
  });

  it('each verb is read from its own depth', () => {
    const mixed = set('mixed', undefined, { readScope: 'unit_and_below', writeScope: 'own' });
    expect(read([mixed, at('m', 'east')]).scope).toBe('unit_and_below');
    expect(write([mixed, at('m', 'east')])).toEqual({ scope: 'own' });
  });
});

describe('a post\'s write depth counts with a write granted on the object by the post, directly or to everybody', () => {
  const lead: Held[number] = [set('lead', 'unit'), at('lead', 'east')];
  const without = (depth: ObjectAccessScope, grants: Grants = {}) => set('viewer', depth, { allowEdit: false, ...grants });

  it.each(['own_and_reports', 'unit', 'unit_and_below', 'org'] as const)('%s depth on a post no such write stands beside does not count', (depth) => {
    expect(write([without(depth), at('viewer', 'west')])).toEqual({ scope: 'own' });
    expect(write([without(depth), at('viewer', 'west')], lead)).toEqual({ scope: 'unit', legs: [{ scope: 'unit', units: ['east'] }] });
    expect(write([without(depth), at('viewer', 'east')], lead)).toEqual({ scope: 'unit', legs: [{ scope: 'unit', units: ['east'] }] });
  });

  it('the read depth of the same post counts', () => {
    expect(read([without('unit'), at('viewer', 'west')], lead)).toEqual({ scope: 'unit', legs: [{ scope: 'unit', units: ['east', 'west'] }] });
  });

  it('a read depth counts with a read granted by any post: a set that declares one and grants no read brings it', () => {
    const scoped = set('scoped', undefined, { allowRead: false, allowEdit: false, readScope: 'unit' });
    const reader = set('reader', undefined, { allowEdit: false });
    for (const post of [at('clerk', 'east'), at('org_admin', null), at('everyone', null), at(null, null)]) {
      expect(read([scoped, at('viewer', 'west')], [reader, post])).toEqual({ scope: 'unit', legs: [{ scope: 'unit', units: ['west'] }] });
    }
  });

  it.each([
    ['allowEdit', true], ['allowDelete', true], ['allowTransfer', true], ['manageRecycleBin', true], ['modifyAllRecords', true],
    ['allowRestoreOwnDeleted', false], ['allowCreate', false], ['viewAllRecords', false],
  ] as const)('%s: %s', (grant, counts) => {
    const sets: Held = [[without('unit', { [grant]: true }), at('viewer', 'west')]];
    // Modify All is organization-wide by itself; every other grant leaves the declared depth.
    expect(write(...sets)).toEqual(
      !counts ? { scope: 'own' } : grant === 'modifyAllRecords' ? { scope: 'org' } : { scope: 'unit', legs: [{ scope: 'unit', units: ['west'] }] },
    );
  });

  describe('the direct grants and what everybody holds add their write grant at every post', () => {
    const claim: Held[number] = [without('unit_and_below'), at('viewer', 'west')];
    const silent = set('extra');

    it.each([
      ['a direct grant', at(null, null)], ['the everyone baseline', at('everyone', null)], ['an everyone assignment that names a unit', at('everyone', 'east')],
    ])('%s: the depth counts, in the post\'s own unit', (_, post) => {
      const expected = { scope: 'unit_and_below', legs: [{ scope: 'unit_and_below', units: ['west'] }] };
      expect(write(claim, [silent, post])).toEqual(expected);
      expect(write([silent, post], claim, [set('rep', 'own'), at('rep', 'north')])).toEqual(expected);
    });

    it.each([
      ['another position\'s post, in another unit', at('clerk', 'east')], ['another position\'s post, in the same unit', at('clerk', 'west')],
      ['another position\'s post without a unit', at('clerk', null)], ['a membership role', at('org_admin', null)],
    ])('%s does not add its write grant', (_, post) => {
      expect(write(claim, [silent, post])).toEqual({ scope: 'own' });
    });

    it('a position\'s write grant does not make the depth of a direct grant count', () => {
      expect(write([without('unit'), at(null, null)], [silent, at('clerk', 'east')])).toEqual({ scope: 'own' });
    });

    it('a direct grant\'s own depth stays held without a unit', () => {
      expect(write(claim, [set('extra', 'unit'), at(null, null)])).toEqual({
        scope: 'unit_and_below', legs: [{ scope: 'unit', units: null }, { scope: 'unit_and_below', units: ['west'] }],
      });
    });

    it('one answer per post: its position, unit, sets, depth and whether it brings `company`', () => {
      const [viewer, extra, lead] = [claim[0], silent, set('lead', 'unit')];
      const held = [{ set: viewer, posts: [at('viewer', 'west')] }, { set: extra, posts: [at(null, null)] }, { set: lead, posts: [at('lead', 'east'), at('viewer', 'west')] }];
      expect(depthByPost(evaluator, 'write', OBJ, held)).toEqual([
        { position: 'viewer', unit: 'west', sets: [viewer, lead], depth: 'unit_and_below', company: false },
        { position: null, unit: null, sets: [extra], depth: 'own', company: false },
        { position: 'lead', unit: 'east', sets: [lead], depth: 'unit', company: false },
      ]);
    });
  });

  it('the read an edit or a delete needs may come from another post', () => {
    const [edits, deletes] = [{ allowRead: false }, { allowRead: false, allowEdit: false, allowDelete: true }].map((grants) => set('writer', 'unit', grants));
    for (const writer of [edits!, deletes!]) {
      expect(write([writer, at('writer', 'west')], [set('reader', undefined, { allowEdit: false }), at('everyone', null)]))
        .toEqual({ scope: 'unit', legs: [{ scope: 'unit', units: ['west'] }] });
    }
  });

  it('manager at A (edit and delete) and editor without delete at B: the write depth is one value, both units', () => {
    const manager = set('manager', 'unit', { allowDelete: true });
    const editor = set('editor', 'unit');
    expect(write([manager, at('manager', 'a')], [editor, at('editor', 'b')])).toEqual({ scope: 'unit', legs: [{ scope: 'unit', units: ['a', 'b'] }] });
  });

  it('an object no set names stays the evaluator\'s answer', () => {
    expect(recordDepthOver(evaluator, 'write', 'elsewhere', [{ set: set('lead', 'unit'), posts: [at('lead', 'east')] }]))
      .toEqual({ scope: evaluator.getEffectiveScope('write', 'elsewhere', [set('lead', 'unit')]) });
  });
});

describe('the posts a set is held through, from the context\'s addresses', () => {
  it('by package and name; a set no address explains is held through the post without a unit', () => {
    const alpha = set('lead', 'unit', {}, 'com.alpha');
    const beta = set('lead', 'unit', {}, 'com.beta');
    const seeded = set('seeded', 'unit');
    const held = holdingsAt([alpha, beta, seeded], [
      { packageId: 'com.alpha', name: 'lead', posts: [at('lead', 'east')] }, { packageId: 'com.beta', name: 'lead', posts: [at('lead', 'west')] },
    ]);
    expect(held.map((h) => h.posts)).toEqual([[at('lead', 'east')], [at('lead', 'west')], [at(null, null)]]);
  });

  it('a set known to come from the person\'s grants that their addresses no longer name is held through no post', () => {
    const [kept, ended, seeded] = [set('kept', 'unit'), set('lead', 'unit', {}, 'com.alpha'), set('lead', 'unit', {}, 'com.beta')];
    const held = holdingsAt([kept, ended, seeded], [{ packageId: null, name: 'kept', posts: [at('kept', 'east')] }], [
      { packageId: null, name: 'kept' }, { packageId: 'com.alpha', name: 'lead' },
    ]);
    expect(held.map((h) => h.posts)).toEqual([[at('kept', 'east')], [], [at(null, null)]]);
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
const host = (ql: unknown, warn = vi.fn()): RecordDepthHost => ({ permissionEvaluator: evaluator, ql, logger: { warn }, companyDepth: NO_COMPANY_DEPTH });
const context = (more: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ userId: 'u1', tenantId: ORG, permissions: ['lead'], ...more });
const positionReads = (ql: ReturnType<typeof store>) => ql.find.mock.calls.filter(([object]) => object === 'sys_user_position').length;

describe('the depth of a context', () => {
  it('a context that states its posts is answered from them, with no read', async () => {
    const ql = store([]);
    const stated = context({ permissionSetAddresses: [{ packageId: null, name: 'lead', posts: [at('lead', 'west')] }] });
    expect(await resolveRecordDepth(host(ql), 'read', OBJ, stated, [LEAD])).toEqual({ scope: 'unit_and_below', legs: [{ scope: 'unit_and_below', units: ['west'] }] });
    expect(ql.find).not.toHaveBeenCalled();
  });

  it.each([
    ['no addresses', {}],
    ['an empty list', { permissionSetAddresses: [] }],
    ['addresses with no posts', { permissionSetAddresses: [{ packageId: null, name: 'lead' }] }],
  ])('%s: the grants are read again, once per operation context', async (_, stated) => {
    const addresses = () => structuredClone(stated);
    const ql = store([{ position: 'lead', business_unit_id: 'east' }]);
    const h = host(ql);
    const ctx = context(addresses());
    const expected = { scope: 'unit_and_below', legs: [{ scope: 'unit_and_below', units: ['east'] }] };
    expect(await resolveRecordDepth(h, 'read', OBJ, ctx, [LEAD])).toEqual(expected);
    expect(await resolveRecordDepth(h, 'write', OBJ, ctx, [LEAD])).toEqual(expected);
    expect(positionReads(ql)).toBe(1);
    await resolveRecordDepth(h, 'read', OBJ, context(addresses()), [LEAD]);
    expect(positionReads(ql)).toBe(2);
  });

  it('a held set the read does not explain is held through a post without a unit', async () => {
    const ql = store([{ position: 'lead', business_unit_id: 'east' }]);
    expect(await resolveRecordDepth(host(ql), 'read', OBJ, context(), [LEAD, set('seeded', 'unit')])).toEqual({
      scope: 'unit_and_below', legs: [{ scope: 'unit', units: null }, { scope: 'unit_and_below', units: ['east'] }],
    });
  });

  it('two operations of one run segment, which carry one address list, share one read; another person\'s do not', async () => {
    const ql = store([{ position: 'lead', business_unit_id: 'east' }]);
    const permissionSetAddresses = [{ packageId: null, name: 'lead' }];
    for (let i = 0; i < 3; i += 1) await resolveRecordDepth(host(ql), 'read', OBJ, context({ permissionSetAddresses }), [LEAD]);
    expect(positionReads(ql)).toBe(1);
    expect(await resolveRecordDepth(host(ql), 'read', OBJ, context({ userId: 'u2', permissionSetAddresses }), [LEAD])).toEqual({ scope: 'own' });
    expect(positionReads(ql)).toBe(2);
  });

  describe('with the grants cache on', () => {
    afterEach(() => { vi.unstubAllEnvs(); });

    it('the read made when a run goes on is a fresh read, still one for the operations of a segment', async () => {
      vi.stubEnv(AUTHZ_GRANTS_CACHE_TTL_ENV, '60000');
      // The two seams the cache asks of an engine. Nothing here retires an entry.
      const ql = Object.assign(store([{ position: 'lead', business_unit_id: 'east' }]), {
        writeEpoch: { current: 0, bump: () => 0, subscribe: () => () => {} }, registerMiddleware: () => {},
      });
      const cached = async () => (await resolveUserAuthzGrants(ql, 'u1', { tenantId: ORG })).positions;
      expect(await cached()).toContain('lead');

      const stored = ql.find.getMockImplementation()!;
      ql.find.mockImplementation(async (object, query) => (object === 'sys_user_position' ? [] : stored(object, query)));
      ql.find.mockClear();
      expect(await cached(), 'CONTROL: the entry is live').toContain('lead');
      expect(positionReads(ql)).toBe(0);

      const permissionSetAddresses = [{ packageId: null, name: 'lead' }];
      for (const opClass of ['read', 'write'] as const) {
        expect(await resolveRecordDepth(host(ql), opClass, OBJ, context({ permissionSetAddresses }), [LEAD])).toEqual({ scope: 'own' });
      }
      expect(positionReads(ql)).toBe(1);
    });
  });

  describe('a context older than the read: a set it addresses without posts, which the person no longer holds', () => {
    const older = (...names: string[]) => ({ permissions: ['lead', ...names], permissionSetAddresses: names.map((name) => ({ packageId: null, name })) });
    const EAST = { scope: 'unit_and_below', legs: [{ scope: 'unit_and_below', units: ['east'] }] };

    it('brings no depth: the person\'s own records, or what their other posts bring', async () => {
      const ended = set('ended', 'unit');
      expect(await resolveRecordDepth(host(store([])), 'read', OBJ, context(older('lead')), [LEAD])).toEqual({ scope: 'own' });
      expect(await resolveRecordDepth(host(store([])), 'write', OBJ, context(older('lead')), [LEAD])).toEqual({ scope: 'own' });
      const h = host(store([{ position: 'lead', business_unit_id: 'east' }]));
      expect(await resolveRecordDepth(h, 'read', OBJ, context(older('lead', 'ended')), [LEAD, ended])).toEqual(EAST);
    });

    it.each(['own_and_reports', 'unit', 'unit_and_below', 'org'] as const)('brings no %s depth, alone or beside a post still held', async (scope) => {
      const ended = set('ended', scope);
      expect(await resolveRecordDepth(host(store([])), 'read', OBJ, context(older('ended')), [ended])).toEqual({ scope: 'own' });
      const h = host(store([{ position: 'lead', business_unit_id: 'east' }]));
      expect(await resolveRecordDepth(h, 'read', OBJ, context(older('lead', 'ended')), [LEAD, ended])).toEqual(EAST);
    });

    it('is the same set where another holder carries its name now', async () => {
      const moved = set('ended', 'unit', {}, 'com.example.pack');
      expect(await resolveRecordDepth(host(store([])), 'read', OBJ, context(older('ended')), [moved])).toEqual({ scope: 'own' });
    });

    it('CONTROL: a set still held brings its depth, whatever its width', async () => {
      const h = host(store([{ position: 'lead', business_unit_id: null }]));
      for (const scope of ['own_and_reports', 'org'] as const) {
        expect(await resolveRecordDepth(h, 'read', OBJ, context(older('lead')), [set('lead', scope)])).toEqual({ scope });
      }
    });

    it('a context that carries names and no addresses: a set the read does not explain counts as given by name', async () => {
      for (const addresses of [{}, { permissionSetAddresses: [] }]) {
        expect(await resolveRecordDepth(host(store([])), 'read', OBJ, context(addresses), [LEAD]))
          .toEqual({ scope: 'unit_and_below', legs: [{ scope: 'unit_and_below', units: null }] });
        expect(await resolveRecordDepth(host(store([])), 'read', OBJ, context(addresses), [set('lead', 'org')])).toEqual({ scope: 'org' });
      }
    });

    it('adds no write grant to the write depth of another post', async () => {
      const claim = set('lead', 'unit_and_below', { allowEdit: false });
      const edits = set('ended');
      const h = host(store([{ position: 'lead', business_unit_id: 'east' }]));
      expect(await resolveRecordDepth(h, 'write', OBJ, context(older('lead', 'ended')), [claim, edits])).toEqual({ scope: 'own' });
      // CONTROL: the same set, given by name, adds it.
      expect(await resolveRecordDepth(h, 'write', OBJ, context(older('lead')), [claim, edits])).toEqual(EAST);
    });

    it('a set given by name beside it keeps its depth, held without a unit', async () => {
      expect(await resolveRecordDepth(host(store([])), 'read', OBJ, context(older('lead')), [LEAD, set('seeded', 'unit')]))
        .toEqual({ scope: 'unit', legs: [{ scope: 'unit', units: null }] });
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

  it('nothing is read where the posts cannot move the answer, on behalf of someone, or with no person', async () => {
    const ql = store([]);
    const h = host(ql);
    const grantsNoWrite = set('viewer', 'org', { allowEdit: false });
    expect(await resolveRecordDepth(h, 'read', OBJ, context(), [set('org', 'org'), set('team', 'own_and_reports')])).toEqual({ scope: 'org' });
    expect(await resolveRecordDepth(h, 'read', OBJ, context(), [set('own', 'own')])).toEqual({ scope: 'own' });
    expect(await resolveRecordDepth(h, 'read', OBJ, context(), [set('team', 'own_and_reports')])).toEqual({ scope: 'own_and_reports' });
    expect(await resolveRecordDepth(h, 'write', OBJ, context(), [grantsNoWrite])).toEqual({ scope: 'own' });
    expect(await resolveRecordDepth(h, 'read', OBJ, context({ onBehalfOf: { userId: 'u2' } }), [LEAD])).toEqual({ scope: 'unit_and_below' });
    expect(await resolveRecordDepth(h, 'read', OBJ, { positions: ['lead'] }, [LEAD]))
      .toEqual({ scope: 'unit_and_below', legs: [{ scope: 'unit_and_below', units: null }] });
    expect(ql.find).not.toHaveBeenCalled();
  });

  it('the posts are read where a write granted by one set could belong to the depth of another', async () => {
    const depthOnly = set('depth', 'org', { allowEdit: false });
    const ql = store([{ position: 'lead', business_unit_id: 'east' }]);
    // `lead` is held at East; `depth` is the seeded set, held through a post without a unit.
    expect(await resolveRecordDepth(host(ql), 'write', OBJ, context(), [set('lead'), depthOnly])).toEqual({ scope: 'own' });
    expect(positionReads(ql)).toBe(1);
  });
});

describe('what is answered without reading the posts', () => {
  it('is the answer of every way to share the sets out over posts', async () => {
    const pool = [set('silent'), set('edits', 'own'), set('team', 'own_and_reports'), set('org', 'org'),
      ...(['own_and_reports', 'org'] as const).map((depth) => set(`claims ${depth}`, depth, { allowEdit: false }))];
    const places = [at(null, null), at('everyone', null), at('a', 'east'), at('b', 'west')];
    const combinations = pool.flatMap((a, i) => [[a], ...pool.slice(i + 1).flatMap((b, j) => [[a, b], ...pool.slice(i + j + 2).map((c) => [a, b, c])])]);
    let unread = 0;
    for (const sets of combinations) {
      const ql = store([]);
      const answer = await resolveRecordDepth(host(ql), 'write', OBJ, context(), sets);
      if (ql.find.mock.calls.length > 0) continue;
      unread += 1;
      for (let n = 0; n < places.length ** sets.length; n += 1) {
        expect(write(...sets.map((s, i): Held[number] => [s, places[Math.floor(n / places.length ** i) % places.length]!]))).toEqual(answer);
      }
    }
    expect(combinations).toHaveLength(41);
    expect(unread).toBeGreaterThan(10);
    expect(unread).toBeLessThan(41);
  });
});

describe('the legs of a depth, in words', () => {
  it('names each unit, falls back to its id, and says what no unit and the reports mean', async () => {
    const words = await describeDepthUnits(store([]), {
      scope: 'unit_and_below',
      legs: [{ scope: 'own_and_reports' }, { scope: 'unit', units: ['east', 'gone'] }, { scope: 'unit_and_below', units: null }],
    }, 'legs');
    expect(words).toContain("'own_and_reports' down the manager chain");
    expect(words).toContain("'unit' in East, gone");
    expect(words).toContain("'unit_and_below' in the person's own units");
  });

  it('says nothing for a depth with no legs, and shows ids when the names cannot be read', async () => {
    const ql = store([]);
    expect(await describeDepthUnits(ql, { scope: 'org' }, 'legs')).toBe('');
    expect(ql.find).not.toHaveBeenCalled();
    ql.find.mockRejectedValue(new Error('store down'));
    expect(await describeDepthUnits(ql, { scope: 'unit', legs: [{ scope: 'unit', units: ['east'] }] }, 'legs')).toContain("'unit' in east");
  });

  it('names no unit where enforcement applies none: no resolver, one that applies the scope alone, or no service to say', async () => {
    const ql = store([]);
    const depth: RecordDepth = { scope: 'unit', legs: [{ scope: 'unit', units: ['east'] }] };
    expect(await describeDepthUnits(ql, depth, 'none')).toContain("'unit' is applied as 'own'");
    expect(await describeDepthUnits(ql, { scope: 'own_and_reports' }, 'none')).toContain("'own_and_reports' is applied as 'own'");
    expect(await describeDepthUnits(ql, depth, 'scope')).toContain("'unit' applies as a whole");
    expect(await describeDepthUnits(ql, { scope: 'own_and_reports' }, 'scope')).toBe('');
    expect(await describeDepthUnits(ql, depth, undefined)).toBe('');
    for (const scope of ['own', 'org'] as const) expect(await describeDepthUnits(ql, { scope }, 'none')).toBe('');
    expect(ql.find).not.toHaveBeenCalled();
  });
});
