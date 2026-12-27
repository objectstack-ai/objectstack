// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The pre-upgrade list (`record-reach-report.ts`): whose reach changes, what
 * they gain apart from what they lose, and what to do about each; who holds
 * posts of different depth in different units; every
 * assignment without a unit that brings a unit depth to a person in several
 * units; and that making it writes nothing and resolves each combination of
 * holdings once.
 *
 * A real engine over SQLite with the real resolver and catalog reader. East has
 * two units below it, West has one, Home has none.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { bindSecurityCatalogReader, createSecurityCatalogReader } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SysBusinessUnit, SysBusinessUnitMember, SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SysAudienceBindingSuggestion } from './objects/sys-audience-binding-suggestion.object.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { buildRecordReachReport, RECORD_REACH_NOT_COVERED, type RecordReach, type RecordReachPerson, type RecordReachReport } from './record-reach-report.js';

const SYS = { context: { isSystem: true } } as never;
const NOW = Date.parse('2026-06-01T00:00:00.000Z');
const ORG = 'org_rr';
const OTHER_ORG = 'org_rr_other';
const PKG = 'com.example.rr';
const [DEAL, QUOTE, OPEN, LINE, NOTE, BADGE] = ['rr_deal', 'rr_quote', 'rr_open', 'rr_line', 'rr_note', 'rr_badge'] as const;

const crud = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const lead = { ...crud, readScope: 'unit_and_below', writeScope: 'unit_and_below' };
const SETS = [
  { name: 'rr_lead', objects: { [DEAL]: lead, [QUOTE]: lead, [OPEN]: lead, [LINE]: lead, [BADGE]: { readScope: 'unit_and_below' } } },
  { name: 'rr_view', objects: { [DEAL]: { allowRead: true, readScope: 'unit' }, [QUOTE]: { allowRead: true, readScope: 'unit' } } },
  { name: 'rr_all', objects: { [DEAL]: { ...crud, readScope: 'org', writeScope: 'org' }, [QUOTE]: { ...crud, readScope: 'org', writeScope: 'org' } } },
  { name: 'rr_head', objects: { [DEAL]: { ...crud, readScope: 'own_and_reports', writeScope: 'own_and_reports' } } },
  { name: 'rr_claim', objects: { [DEAL]: { allowRead: true, readScope: 'unit', writeScope: 'org' } } },
  { name: 'rr_edit', objects: { [DEAL]: crud } },
  { name: 'rr_role', objects: { [BADGE]: { allowRead: true, readScope: 'unit' } } },
].map((set) => PermissionSetSchema.parse(set));
/** The app's own default set: package metadata, so it is registered under the app. */
const DEFAULT_SET = PermissionSetSchema.parse({ name: 'rr_default', isDefault: true, objects: { [NOTE]: { allowRead: true, readScope: 'unit' } } });
const POSITIONS = [
  { name: 'rr_lead', label: 'Lead', permissionSets: ['rr_lead'] },
  { name: 'rr_lead_two', label: 'Lead, second unit', permissionSets: ['rr_lead'] },
  { name: 'rr_viewer', label: 'Viewer', permissionSets: ['rr_view'] },
  { name: 'rr_boss', label: 'Boss', permissionSets: ['rr_all'] },
  { name: 'rr_head', label: 'Head', permissionSets: ['rr_head'] },
  { name: 'rr_claimant', label: 'Claimant', permissionSets: ['rr_claim'] },
  { name: 'org_admin', label: 'Admin', permissionSets: ['rr_role'] },
];

let engine: ObjectQL;
let report: RecordReachReport;
const insert = (object: string, rows: unknown) =>
  (engine as unknown as { insert: (o: string, r: unknown, x: never) => Promise<unknown> }).insert(object, rows, SYS);
const run = () => buildRecordReachReport({ ql: engine, nowMs: NOW });

const object = (name: string, sharingModel: string, extra: Record<string, unknown> = {}) => ({
  name, label: name, sharingModel, tenancy: { enabled: false },
  fields: { id: { name: 'id', type: 'text', primaryKey: true }, name: { name: 'name', type: 'text' }, owner_id: { name: 'owner_id', type: 'text' }, ...extra },
});

beforeAll(async () => {
  engine = new ObjectQL();
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never, true);
  await engine.init();
  engine.registerApp({
    id: PKG, name: 'Record reach', version: '1.0.0', type: 'plugin', scope: 'system',
    objects: [
      SysUserPosition, SysUserPermissionSet, SysAudienceBindingSuggestion, SysOrganization, SysUser, SysMember, SysBusinessUnit, SysBusinessUnitMember,
      object(DEAL, 'private'), object(QUOTE, 'private'), object(OPEN, 'public_read'), object(NOTE, 'private'), object(BADGE, 'private'),
      object(LINE, 'controlled_by_parent', { deal: { name: 'deal', type: 'master_detail', reference: DEAL, required: true } }),
    ],
  } as never);
  await engine.syncSchemas();
  engine.registry.registerItem('permission', { ...DEFAULT_SET }, 'name', PKG);
  bindSecurityCatalogReader(engine, createSecurityCatalogReader({
    registry: engine.registry as never,
    metadata: {
      get: async (type: string, name: string) => (type === 'permission' ? SETS : type === 'position' ? POSITIONS : []).find((item) => item.name === name) ?? null,
      list: async (type: string) => (type === 'permission' ? SETS : type === 'position' ? POSITIONS : []),
    } as never,
  }));

  await insert('sys_organization', [{ id: ORG, name: 'Example Org', slug: 'default' }, { id: OTHER_ORG, name: 'Other Org', slug: 'other' }]);
  const people = ['pat', 'lee', 'dan', 'fay', 'sam', 'una', 'olga', 'exp', 'cam', 'gil', 'hal', 'ian', 'kim', 'uma', 'rex', 'rob', 'amy', 'ben'];
  const manager: Record<string, string> = { rex: 'gil', rob: 'ian' };
  await insert('sys_user', people.map((id) => ({
    id, name: `${id[0]!.toUpperCase()}${id.slice(1)}`, email: `${id}@example.test`, manager_id: manager[id] ?? null,
  })));
  await insert('sys_member', people.map((id) => ({ id: `m_${id}`, user_id: id, organization_id: ORG, role: id === 'fay' ? 'admin' : 'member' })));
  const unit = (id: string, name: string, parent: string | null = null, organization_id = ORG) => ({ id, name, parent_business_unit_id: parent, organization_id });
  await insert('sys_business_unit', [unit('bu_east', 'East'), unit('bu_west', 'West'), unit('bu_home', 'Home'), unit('bu_far', 'Far', null, OTHER_ORG)]);
  await insert('sys_business_unit', [unit('bu_east_1', 'East One', 'bu_east'), unit('bu_east_2', 'East Two', 'bu_east'), unit('bu_west_1', 'West One', 'bu_west')]);
  await insert('sys_business_unit_member', ['pat', 'lee', 'dan', 'fay', 'ian', 'uma'].map((id) => ({ id: `bm_${id}`, user_id: id, business_unit_id: 'bu_home', organization_id: ORG })));
  // A unit of another organization is never reached from this one.
  await insert('sys_business_unit_member', [{ id: 'bm_lee_far', user_id: 'lee', business_unit_id: 'bu_far', organization_id: OTHER_ORG }]);
  await insert('sys_business_unit_member', [{ id: 'bm_uma_west', user_id: 'uma', business_unit_id: 'bu_west', organization_id: ORG }]);
  const post = (user_id: string, position: string, business_unit_id: string | null, extra: Record<string, unknown> = {}) =>
    ({ id: `p_${user_id}_${position}`, user_id, position, business_unit_id, organization_id: ORG, ...extra });
  await insert('sys_user_position', [
    post('pat', 'rr_lead', 'bu_east'), post('pat', 'rr_viewer', 'bu_west'),
    post('lee', 'rr_lead', null), post('lee', 'rr_viewer', 'bu_west'),
    post('dan', 'rr_viewer', 'bu_west'),
    post('fay', 'rr_viewer', 'bu_west'),
    post('sam', 'rr_lead', 'bu_east'),
    post('una', 'rr_lead', null), post('una', 'rr_viewer', null),
    post('olga', 'rr_boss', 'bu_east'), post('olga', 'rr_viewer', 'bu_west'),
    post('exp', 'rr_lead', 'bu_east'), post('exp', 'rr_viewer', 'bu_west', { valid_until: '2026-01-01T00:00:00.000Z' }),
    post('cam', 'rr_lead', 'bu_east_1'), post('cam', 'rr_viewer', 'bu_east_2'),
    post('gil', 'rr_lead', 'bu_east'), post('gil', 'rr_head', 'bu_east'),
    post('hal', 'rr_lead', 'bu_east'), post('hal', 'rr_head', 'bu_east'),
    post('ian', 'rr_lead', null), post('ian', 'rr_head', null),
    post('kim', 'rr_lead', 'bu_east'), post('kim', 'rr_claimant', 'bu_east'),
    post('uma', 'rr_lead', null),
    post('amy', 'rr_claimant', 'bu_east'),
    post('ben', 'rr_lead', 'bu_east'), post('ben', 'rr_lead_two', 'bu_west'),
  ]);
  await insert('sys_user_permission_set', [{ id: 'g_dan', user_id: 'dan', permission_set: 'rr_lead', organization_id: ORG }, { id: 'g_amy', user_id: 'amy', permission_set: 'rr_edit', organization_id: ORG }]);
  report = await run();
}, 60_000);

afterAll(async () => { await (engine as unknown as { destroy?: () => Promise<void> }).destroy?.(); });

const person = (id: string): RecordReachPerson | undefined => report.people.find((p) => p.userId === id);
const reach = (r: RecordReach | null): string[] =>
  r === null ? [] : [...(r.organizationWide ? ['everything'] : []), ...r.units.map((u) => u.name), ...(r.reports ? ['reports'] : [])];
const changes = (id: string) => (person(id)?.changes ?? []).map((c) => ({
  access: c.access, objects: c.objects, before: reach(c.reachBefore), after: reach(c.reachAfter), gained: reach(c.gained), lost: reach(c.lost),
  repairs: c.repairs.map((r) => [r.kind, r.position ?? r.permissionSet]),
}));
const EAST = ['East', 'East One', 'East Two'];

describe('the people whose reach changes (ADR-0057 D1, ADR-0090 Addendum)', () => {
  it('names what is lost, per access, and to assign the position there as well', () => {
    const repairs = [['assign_in_second_unit', 'rr_lead']];
    expect(changes('pat')).toEqual([
      { access: 'read', objects: [DEAL, QUOTE], before: [...EAST, 'West', 'West One'], after: [...EAST, 'West'], gained: [], lost: ['West One'], repairs },
      { access: 'write', objects: [DEAL, OPEN, QUOTE], before: [...EAST, 'West', 'West One'], after: EAST, gained: [], lost: ['West', 'West One'], repairs },
    ]);
    // The unit a repair names is the top of the lost ones: the ones below it follow.
    const text = person('pat')!.changes[1]!.repairs[0]!.text;
    expect(text).toContain("If the person is to reach 'West' too, assign position 'rr_lead' there as well");
    expect(text).toContain('to prepare before the upgrade, assign a second position there');
  });

  it('names the common parent an assignment can be anchored at, where there is one', () => {
    expect(changes('cam').find((c) => c.access === 'write')).toMatchObject({
      after: ['East One'], lost: ['East Two'], repairs: [['anchor_at_common_parent', 'rr_lead'], ['assign_in_second_unit', 'rr_lead']],
    });
    expect(person('cam')!.changes.at(-1)!.repairs[0]!.text).toContain("anchor that assignment at 'East'");
  });

  it('names what is gained: an assignment without a unit applies in the own units, and is to be given its unit', () => {
    expect(changes('lee')).toEqual([
      { access: 'read', objects: [DEAL, QUOTE], before: ['West', 'West One'], after: ['Home', 'West'], gained: ['Home'], lost: ['West One'], repairs: [['give_assignment_its_unit', 'rr_lead']] },
      { access: 'write', objects: [DEAL, OPEN, QUOTE], before: ['West', 'West One'], after: ['Home'], gained: ['Home'], lost: ['West', 'West One'], repairs: [['give_assignment_its_unit', 'rr_lead']] },
    ]);
  });

  it('names the people a post brings down the manager chain, with an anchored assignment and without one', () => {
    const repairs = [['review_reports_depth', 'rr_head']];
    expect(changes('gil')).toEqual(['read', 'write'].map((access) =>
      ({ access, objects: [DEAL], before: EAST, after: [...EAST, 'reports'], gained: ['reports'], lost: [], repairs })));
    expect(changes('ian').map((c) => [c.before, c.gained, c.lost])).toEqual([[['Home'], ['reports'], []], [['Home'], ['reports'], []]]);
    // Nobody reports to Hal, who holds what Gil holds.
    expect(person('hal')).toBeUndefined();
  });

  it('names a write depth that does not count, and the grant that makes it count', () => {
    expect(changes('kim')).toEqual([
      { access: 'write', objects: [DEAL], before: ['everything'], after: EAST, gained: [], lost: ['everything'], repairs: [['grant_write_with_depth', 'rr_claimant']] },
    ]);
    expect(Object.fromEntries(person('kim')!.changes[0]!.sources.map((s) => [s.position, s.counts]))).toEqual({ rr_lead: true, rr_claimant: false });
  });

  it('names a direct grant, which has no unit, and the position to replace it with', () => {
    expect(changes('dan').map((c) => c.repairs)).toEqual([[['replace_direct_grant', 'rr_lead']], [['replace_direct_grant', 'rr_lead']]]);
    expect(person('dan')!.changes[1]!.sources).toEqual([{ permissionSet: 'rr_lead', depth: 'unit_and_below', heldBy: 'direct_grant', unit: null, counts: true }]);
    expect(person('dan')).toMatchObject({ name: 'Dan', email: 'dan@example.test', organization: 'Example Org' });
  });

  it('names a set that comes with a membership role', () => {
    expect(changes('fay')).toEqual([
      { access: 'read', objects: [BADGE], before: ['West'], after: ['Home'], gained: ['Home'], lost: ['West'], repairs: [['review_standing_set', 'rr_role']] },
    ]);
    expect(person('fay')!.changes[0]!.sources).toEqual([{ permissionSet: 'rr_role', depth: 'unit', heldBy: 'standing', position: 'org_admin', unit: null, counts: true }]);
  });

  it('the people who gain come first, and gains and losses are counted apart', () => {
    expect(report.people.map((p) => p.userId)).toEqual(['dan', 'fay', 'gil', 'ian', 'lee', 'cam', 'kim', 'pat']);
    expect(report).toMatchObject({ gaining: 5, losing: 6 });
  });

  it('lists nobody else: one unit, no unit, posts of the same depth in two units, organization-wide depth, an ended assignment, a direct write grant beside the depth', () => {
    for (const id of ['sam', 'una', 'olga', 'exp', 'uma', 'rex', 'amy', 'ben']) expect(person(id)).toBeUndefined();
    expect(report.checked).toBe(18);
    expect(report.notCovered).toBe(RECORD_REACH_NOT_COVERED);
  });
});

describe('a deployment that ran without a hierarchy resolver', () => {
  let own: RecordReachReport;
  const of = (id: string) => (own.people.find((p) => p.userId === id)?.changes ?? []).map((c) => ({
    access: c.access, objects: c.objects, before: reach(c.reachBefore), after: reach(c.reachAfter), gained: reach(c.gained), lost: reach(c.lost),
    repairs: c.repairs.map((r) => [r.kind, r.position ?? r.permissionSet]),
  }));
  beforeAll(async () => { own = await buildRecordReachReport({ ql: engine, nowMs: NOW, before: 'own_records' }); });

  it('names everyone a declared depth begins to widen, from their own records, and the set to put back', () => {
    // Sam and Hal are on no other list: with a resolver their reach stays.
    const repairs = [['keep_own_records', 'rr_lead']];
    expect(of('sam')).toEqual([
      { access: 'read', objects: [DEAL, QUOTE], before: [], after: EAST, gained: EAST, lost: [], repairs },
      { access: 'write', objects: [DEAL, OPEN, QUOTE], before: [], after: EAST, gained: EAST, lost: [], repairs },
    ]);
    const { repairs: [repair] } = own.people.find((p) => p.userId === 'sam')!.changes[0]!;
    expect(repair).toMatchObject({ kind: 'keep_own_records', permissionSet: 'rr_lead', position: 'rr_lead' });
    expect(repair!.text).toContain("The depth 'unit_and_below' of permission set 'rr_lead' had no effect before the upgrade");
    expect(repair!.text).toContain("set that depth to 'own' before the upgrade");
  });

  it('names the people below on the manager chain as gained, and an assignment that has no unit to give', () => {
    expect(of('gil').find((c) => c.access === 'read' && c.gained.includes('reports'))).toMatchObject({ before: [], gained: [...EAST, 'reports'] });
    expect(of('lee').find((c) => c.access === 'write')).toMatchObject({
      before: [], gained: ['Home'], lost: [], repairs: [['keep_own_records', 'rr_lead'], ['give_assignment_its_unit', 'rr_lead']],
    });
  });

  it('an organization-wide depth needed no resolver: it is neither gained nor taken for own records', () => {
    expect(of('olga')).toEqual([]);
    expect(of('kim').find((c) => c.access === 'write' && c.objects.includes(DEAL))).toMatchObject({ before: ['everything'], lost: ['everything'] });
  });

  it('nobody loses anything a depth gave, and a depth that reaches no unit names nobody', () => {
    expect(own.people.flatMap((p) => p.changes).filter((c) => c.lost && !c.reachBefore.organizationWide)).toEqual([]);
    // Una is in no unit and her assignments name none; Rex reports to somebody and holds nothing.
    for (const id of ['una', 'rex']) expect(of(id)).toEqual([]);
    expect(own.checked).toBe(report.checked);
  });
});

describe('the assignments without a unit', () => {
  it('names each that brings a unit depth to a person in several units of the organization, whether or not they change', () => {
    expect(report.unitlessAssignments).toEqual([{
      userId: 'uma', name: 'Uma', email: 'uma@example.test', organizationId: ORG, organization: 'Example Org',
      position: 'rr_lead', memberOf: [{ id: 'bu_home', name: 'Home' }, { id: 'bu_west', name: 'West' }],
      depths: [
        { access: 'read', depth: 'unit_and_below', objects: [DEAL, QUOTE] },
        { access: 'write', depth: 'unit_and_below', objects: [DEAL, OPEN, QUOTE] },
      ],
    }]);
  });
});

describe('for information: posts of different depth in different units', () => {
  it('names the people and each post; one unit, posts of the same depth and organization-wide depth are not named', () => {
    expect(report.mixedDepths.map((p) => p.userId)).toEqual(['cam', 'pat']);
    const [east, west] = [{ id: 'bu_east', name: 'East' }, { id: 'bu_west', name: 'West' }];
    expect(report.mixedDepths[1]).toEqual({
      userId: 'pat', name: 'Pat', email: 'pat@example.test', organizationId: ORG, organization: 'Example Org',
      depths: [
        { access: 'read', objects: [DEAL, QUOTE], posts: [{ position: 'rr_lead', unit: east, depth: 'unit_and_below' }, { position: 'rr_viewer', unit: west, depth: 'unit' }] },
        { access: 'write', objects: [DEAL, QUOTE], posts: [{ position: 'rr_lead', unit: east, depth: 'unit_and_below' }, { position: 'rr_viewer', unit: west, depth: 'own' }] },
      ],
    });
  });
});

describe('who is resolved', () => {
  it('one person per combination of holdings, and each person who is listed', async () => {
    const crowd = Array.from({ length: 12 }, (_, i) => `crowd_${i}`);
    await insert('sys_user', crowd.map((id) => ({ id, name: id, email: `${id}@example.test` })));
    await insert('sys_member', crowd.map((id) => ({ id: `m_${id}`, user_id: id, organization_id: ORG, role: 'member' })));
    await insert('sys_user_position', crowd.map((id) => ({ id: `p_${id}`, user_id: id, position: 'rr_lead', business_unit_id: 'bu_west', organization_id: ORG })));
    const find = vi.spyOn(engine as any, 'find');
    try {
      const again = await run();
      const resolved = new Set(find.mock.calls
        .filter(([object]) => object === 'sys_user_position').map(([, query]) => (query as any)?.where?.user_id).filter((id) => typeof id === 'string'));
      expect(again).toMatchObject({ checked: 30, gaining: 5, losing: 6 });
      expect(crowd.filter((id) => resolved.has(id))).toHaveLength(1);
      for (const { userId } of again.people) expect(resolved).toContain(userId);
    } finally {
      find.mockRestore();
    }
  });
});

describe('a default set the deployment accepted', () => {
  it('is held without a unit by every member', async () => {
    await insert('sys_audience_binding_suggestion', [{
      id: 's_default', package_id: PKG, permission_set_name: 'rr_default', anchor: 'everyone', status: 'confirmed', deployment_decision: true, organization_id: ORG,
    }]);
    const sam = (await run()).people.find((p) => p.userId === 'sam')!;
    expect(sam.changes).toEqual([expect.objectContaining({
      access: 'read', objects: [NOTE],
      reachBefore: { organizationWide: false, reports: false, units: [{ id: 'bu_east', name: 'East' }] },
      reachAfter: { organizationWide: false, reports: false, units: [] },
      repairs: [expect.objectContaining({ kind: 'review_standing_set', permissionSet: 'rr_default' })],
    })]);
  });
});

describe('rows that name no organization', () => {
  /** The engine with one more row under `table`, as a database from before the columns were filled holds it. */
  const withRow = (table: string, row: Record<string, unknown>) => Object.create(engine, {
    find: { value: async (name: string, query: never) => {
      const rows = await (engine as never as { find(o: string, q: never): Promise<unknown[]> }).find(name, query);
      return name === table ? [...rows, { id: 'zz_unplaced', user_id: 'sam', organization_id: null, ...row }] : rows;
    } },
  });

  it.each([
    ['sys_user_position', { position: 'rr_lead', business_unit_id: 'bu_east' }],
    ['sys_member', { role: 'member' }],
    ['sys_user_permission_set', { permission_set: 'rr_lead' }],
  ])('%s: the list refuses and says what to run, rather than leaving the person out', async (table, row) => {
    await expect(buildRecordReachReport({ ql: withRow(table, row), nowMs: NOW })).rejects
      .toThrow(new RegExp(`cannot be made: 1 row\\(s\\) of ${table} name no organization.*os migrate organization-ownership`));
  });

  it('one that is outside its dates holds nothing and stops nothing', async () => {
    const ql = withRow('sys_user_position', { position: 'rr_lead', valid_until: '2026-01-01T00:00:00.000Z' });
    expect(await buildRecordReachReport({ ql, nowMs: NOW })).toEqual(await run());
  });
});

describe('it is read-only', () => {
  it('calls no write verb of the engine', async () => {
    const verbs = ['insert', 'update', 'delete', 'upsert', 'transaction', 'execute'].filter((verb) => typeof (engine as any)[verb] === 'function');
    expect(verbs).toEqual(expect.arrayContaining(['insert', 'update', 'delete']));
    const spies = verbs.map((verb) => vi.spyOn(engine as any, verb));
    try {
      expect((await run()).people.length).toBeGreaterThan(0);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('refuses an engine with no security catalog, rather than answering that nobody changes', async () => {
    await expect(buildRecordReachReport({ ql: { find: async () => [] } })).rejects.toThrow('No security catalog is bound');
  });
});
