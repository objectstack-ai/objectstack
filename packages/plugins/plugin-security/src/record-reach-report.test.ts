// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The pre-upgrade list (`record-reach-report.ts`): whose reach changes, in
 * either direction, with the units, the object, the access and what to do; and
 * that making it writes nothing.
 *
 * A real engine over SQLite with the real resolver and catalog reader. East has
 * a unit below it, West has one, Home has none; Pat, Lee, Dan and Fay are
 * members of Home.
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
import { buildRecordReachReport, RECORD_REACH_NOT_COVERED, type RecordReachPerson, type RecordReachReport } from './record-reach-report.js';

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
  { name: 'rr_role', objects: { [BADGE]: { allowRead: true, readScope: 'unit' } } },
].map((set) => PermissionSetSchema.parse(set));
/** The app's own default set: package metadata, so it is registered under the app. */
const DEFAULT_SET = PermissionSetSchema.parse({ name: 'rr_default', isDefault: true, objects: { [NOTE]: { allowRead: true, readScope: 'unit' } } });
const POSITIONS = [
  { name: 'rr_lead', label: 'Lead', permissionSets: ['rr_lead'] },
  { name: 'rr_viewer', label: 'Viewer', permissionSets: ['rr_view'] },
  { name: 'rr_boss', label: 'Boss', permissionSets: ['rr_all'] },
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
  const people = ['pat', 'lee', 'dan', 'fay', 'sam', 'una', 'olga', 'exp'];
  await insert('sys_user', people.map((id) => ({ id, name: `${id[0]!.toUpperCase()}${id.slice(1)}`, email: `${id}@example.test` })));
  await insert('sys_member', people.map((id) => ({ id: `m_${id}`, user_id: id, organization_id: ORG, role: id === 'fay' ? 'admin' : 'member' })));
  const unit = (id: string, name: string, parent: string | null = null, organization_id = ORG) => ({ id, name, parent_business_unit_id: parent, organization_id });
  await insert('sys_business_unit', [unit('bu_east', 'East'), unit('bu_west', 'West'), unit('bu_home', 'Home'), unit('bu_far', 'Far', null, OTHER_ORG)]);
  await insert('sys_business_unit', [unit('bu_east_1', 'East One', 'bu_east'), unit('bu_west_1', 'West One', 'bu_west')]);
  await insert('sys_business_unit_member', ['pat', 'lee', 'dan', 'fay'].map((id) => ({ id: `bm_${id}`, user_id: id, business_unit_id: 'bu_home', organization_id: ORG })));
  // A unit of another organization is never reached from this one.
  await insert('sys_business_unit_member', [{ id: 'bm_lee_far', user_id: 'lee', business_unit_id: 'bu_far', organization_id: OTHER_ORG }]);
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
  ]);
  await insert('sys_user_permission_set', [{ id: 'g_dan', user_id: 'dan', permission_set: 'rr_lead', organization_id: ORG }]);
  report = await run();
}, 60_000);

afterAll(async () => { await (engine as unknown as { destroy?: () => Promise<void> }).destroy?.(); });

const person = (id: string): RecordReachPerson | undefined => report.people.find((p) => p.userId === id);
const names = (units: ReadonlyArray<{ name: string }>) => units.map((u) => u.name);
const changes = (id: string) => (person(id)?.changes ?? []).map((c) => ({
  access: c.access, objects: c.objects, before: names(c.reachBefore), after: names(c.reachAfter), gained: names(c.gained), lost: names(c.lost),
  repairs: c.repairs.map((r) => [r.kind, r.position ?? r.permissionSet]),
}));

describe('the people whose reach changes (ADR-0057 D1, ADR-0090 Addendum)', () => {
  it('names a narrower reach: each unit lost, per access, and the position to assign there', () => {
    const repairs = [['assign_position_in_unit', 'rr_lead']];
    expect(changes('pat')).toEqual([
      { access: 'read', objects: [DEAL, QUOTE], before: ['East', 'East One', 'West', 'West One'], after: ['East', 'East One', 'West'], gained: [], lost: ['West One'], repairs },
      { access: 'write', objects: [DEAL, OPEN, QUOTE], before: ['East', 'East One', 'West', 'West One'], after: ['East', 'East One'], gained: [], lost: ['West', 'West One'], repairs },
    ]);
    // The unit a repair names is the top of the lost ones: the ones below it follow.
    expect(person('pat')!.changes[1]!.repairs[0]!.text).toBe("Assign position 'rr_lead' in 'West' as well, if the person is to reach it.");
  });

  it('names a wider reach: an assignment without a unit applies in the own units, and is to be given its unit', () => {
    expect(changes('lee')).toEqual([
      { access: 'read', objects: [DEAL, QUOTE], before: ['West', 'West One'], after: ['Home', 'West'], gained: ['Home'], lost: ['West One'], repairs: [['give_assignment_its_unit', 'rr_lead']] },
      { access: 'write', objects: [DEAL, OPEN, QUOTE], before: ['West', 'West One'], after: ['Home'], gained: ['Home'], lost: ['West', 'West One'], repairs: [['give_assignment_its_unit', 'rr_lead']] },
    ]);
  });

  it('names a direct grant, which has no unit, and the position to replace it with', () => {
    expect(changes('dan').map((c) => c.repairs)).toEqual([[['replace_direct_grant', 'rr_lead']], [['replace_direct_grant', 'rr_lead']]]);
    expect(person('dan')!.changes[1]!.sources).toEqual([{ permissionSet: 'rr_lead', depth: 'unit_and_below', heldBy: 'direct_grant', unit: null }]);
    expect(person('dan')).toMatchObject({ name: 'Dan', email: 'dan@example.test', organization: 'Example Org' });
  });

  it('names a set that comes with a membership role', () => {
    expect(changes('fay')).toEqual([
      { access: 'read', objects: [BADGE], before: ['West'], after: ['Home'], gained: ['Home'], lost: ['West'], repairs: [['review_standing_set', 'rr_role']] },
    ]);
    expect(person('fay')!.changes[0]!.sources).toEqual([{ permissionSet: 'rr_role', depth: 'unit', heldBy: 'standing', position: 'org_admin', unit: null }]);
  });

  it('lists nobody else: one unit, no unit, organization-wide depth, an ended assignment', () => {
    expect(report.people.map((p) => p.userId)).toEqual(['dan', 'fay', 'lee', 'pat']);
    // Una's assignments name no unit; Exp's one valid assignment names one.
    expect(report.checked).toBe(7);
    expect(report.notCovered).toBe(RECORD_REACH_NOT_COVERED);
  });
});

describe('a default set the deployment accepted', () => {
  it('is held without a unit by every member', async () => {
    await insert('sys_audience_binding_suggestion', [{
      id: 's_default', package_id: PKG, permission_set_name: 'rr_default', anchor: 'everyone', status: 'confirmed', deployment_decision: true, organization_id: ORG,
    }]);
    const sam = (await run()).people.find((p) => p.userId === 'sam')!;
    expect(sam.changes).toEqual([expect.objectContaining({
      access: 'read', objects: [NOTE], reachBefore: [{ id: 'bu_east', name: 'East' }], reachAfter: [],
      repairs: [expect.objectContaining({ kind: 'review_standing_set', permissionSet: 'rr_default' })],
    })]);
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
