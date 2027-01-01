// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D6, the note of 2026-12-27] An approval addressed to a position goes
 * to the holders the record's company leads to, on a real engine (ObjectQL over
 * in-memory SQLite) with the shipped business-unit objects.
 *
 * Four parts: which holders each record's company leads to; the doors at a slot
 * that names the position itself; the steps that were pending when the second
 * company started to count; and the requests opened while an entry could still name
 * another organization, which the companies of this one change nothing for.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { bindSecurityCatalogReader } from '@objectstack/core';
import { SysBusinessUnit, SysBusinessUnitMember } from '@objectstack/platform-objects/identity';
import { ApprovalService, ApproverDirectoryUnreadableError, positionStepSourceOf } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { bindCompanyStructureHook } from './approval-service/approver-reresolution.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const SYS = { context: SYSTEM } as any;
const ORG = 'org_a';

const text = (name: string) => ({ name, label: name, type: 'text' as const });
const objectDef = (name: string, fields: string[]) => ({
  name, label: name,
  fields: Object.fromEntries([['id', { ...text('id'), primaryKey: true }], ...fields.map((f) => [f, text(f)])]),
});

async function packageObjects(): Promise<any[]> {
  let manifest: any;
  await new ApprovalsServicePlugin().init({
    getService: (name: string) => {
      if (name === 'manifest') return { register: (m: any) => { manifest = m; } };
      throw new Error(`no service '${name}'`);
    },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  } as any);
  return manifest.objects;
}

type Unit = [id: string, kind: string, parent: string | null];
/** The group: its head office, company A with a department, company B with company B1 below it. */
const GROUP: Unit[] = [
  ['grp', 'company', null], ['head', 'department', 'grp'],
  ['coA', 'company', 'grp'], ['deptA', 'department', 'coA'],
  ['coB', 'company', 'grp'], ['coB1', 'company', 'coB'], ['deptB1', 'department', 'coB1'],
];
/** One company, B, beside the unit that becomes the second one. */
const ONE: Unit[] = [['grp', 'division', null], ['coB', 'company', 'grp'], ['coA', 'division', 'grp'], ['deptA', 'department', 'coA']];

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (engines.length) await engines.pop()?.destroy();
});

async function boot(units: Unit[], posts: Record<string, Array<[user: string, unit: string | null]>>) {
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(new SqlDriver({
    client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
  }), true);
  await engine.init();
  for (const def of [
    objectDef('sys_user', ['name', 'email']),
    { ...objectDef('sys_organization', ['name', 'slug', 'parent_organization_id']), systemFields: { tenant: false } },
    objectDef('sys_member', ['user_id', 'organization_id', 'role', 'valid_until']),
    objectDef('sys_user_position', ['user_id', 'position', 'organization_id', 'business_unit_id', 'valid_from', 'valid_until']),
    objectDef('sys_user_permission_set', ['user_id', 'permission_set', 'organization_id']),
    objectDef('sys_notification', ['topic', 'source_object', 'source_id']),
    objectDef('crm_deal', ['title', 'owner']),
    SysBusinessUnit, SysBusinessUnitMember, ...(await packageObjects()),
  ]) engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
  await engine.syncSchemas();
  bindSecurityCatalogReader(engine, {
    resolve: async (type: string, name: string) => (type === 'permission' && name === 'organization_admin'
      ? { type, name, definition: { name }, source: 'registry' } : undefined),
    list: async () => [],
  } as any);

  let ids = 0;
  const insert = (object: string, row: Record<string, unknown>) =>
    engine.insert(object, { id: `${object}_${ids++}`, organization_id: ORG, ...row }, SYS);
  const person = async (user: string, role = 'member') => {
    if (await engine.findOne('sys_user', { where: { id: user }, ...SYS })) return;
    await engine.insert('sys_user', { id: user, name: user, email: `${user}@example.com`, organization_id: ORG }, SYS);
    await insert('sys_member', { user_id: user, role });
  };
  const unit = ([id, kind, parent]: Unit) =>
    insert('sys_business_unit', { id, name: id, kind, parent_business_unit_id: parent, active: true });
  // The organization under test is a plant of a group.
  await engine.insert('sys_organization', { id: 'org_g', name: 'Group', slug: 'group' }, SYS);
  await engine.insert('sys_organization', { id: ORG, name: 'Plant', slug: 'plant', parent_organization_id: 'org_g' }, SYS);
  for (const u of units) await unit(u);
  for (const user of ['u_sub', 'u_hand', 'u_named']) await person(user);
  await person('u_boss', 'owner');
  await insert('sys_user_permission_set', { user_id: 'u_boss', permission_set: 'organization_admin' });
  const post = async (position: string, user: string, at: string | null, dates: Record<string, string> = {}) => {
    await person(user);
    await insert('sys_user_position', { user_id: user, position, business_unit_id: at, ...dates });
  };
  const leave = (position: string, user: string) => engine.delete('sys_user_position', { where: { user_id: user, position }, multi: true, ...SYS } as any);
  for (const [position, held] of Object.entries(posts)) for (const [user, at] of held) await post(position, user, at);

  const tenancy = { posture: 'group' };
  const errors: any[] = [];
  const warns: any[] = [];
  const emits: any[] = [];
  const svc = new ApprovalService({
    engine: engine as any, tenancyPosture: () => tenancy.posture,
    logger: { info() {}, debug() {}, warn: (...args: any[]) => { warns.push(args); }, error: (...args: any[]) => { errors.push(args); } } as any,
  });
  svc.attachMessaging({ emit: async (event: any) => { emits.push(event); } } as any);
  const deal = async (id: string, company: string | null) => {
    if (await engine.findOne('crm_deal', { where: { id }, ...SYS })) return;
    await insert('crm_deal', { id, title: id });
    // Through the driver: the write door refuses the marks no writer may set.
    await (engine as any).getDriverForObject('crm_deal').update('crm_deal', id, { owning_company_id: company });
    const [row] = await engine.find('crm_deal', { where: { id }, ...SYS });
    expect((row as any).owning_company_id ?? null).toBe(company);
  };
  const open = async (id: string, company: string | null, approvers: any[], extra: Record<string, unknown> = {}): Promise<any> => {
    await deal(id, company);
    return svc.openNodeRequest({
      object: 'crm_deal', recordId: id, runId: `run_${id}`, nodeId: 'review', flowName: 'deal_review',
      config: { approvers, behavior: 'first_response', ...extra } as any,
      submitterId: 'u_sub', record: { id, title: id }, organizationId: ORG,
    }, as('u_sub'));
  };
  /**
   * A request as it was opened while an entry could still name another organization
   * (ADR-0105 D9), which the group's own directory then answered. The resolver refuses
   * such an entry now, so the older look-up is played for the one opening only: what
   * the doors and the second look-up do with the request afterwards is the real code.
   */
  const openBefore: typeof open = async (...args) => {
    const { resolver, holders } = svc as any;
    const played = [vi.spyOn(resolver, 'refuseRetiredOrganization').mockImplementation(() => {})];
    for (const method of ['resolveApproverSpec', 'resolveExpressionApprovers']) {
      const real = resolver[method].bind(resolver);
      // (entry, record, organization, now, substitutions, …, subject)
      played.push(vi.spyOn(resolver, method).mockImplementation(((spec: any, ...rest: any[]) => {
        if (spec.organization && spec.organization !== 'plant') { rest[1] = 'org_g'; rest[7] = undefined; }
        return real(spec, ...rest);
      }) as never));
    }
    const members = holders.currentMembersAmong.bind(holders);
    played.push(vi.spyOn(holders, 'currentMembersAmong').mockImplementation(((users: string[], org: string, group: string) => (
      org === 'org_g' ? users : members(users, org, group))) as never));
    try { return await open(...args); } finally { for (const spy of played) spy.mockRestore(); }
  };
  const stored = async (id: string): Promise<any> => {
    const [row]: any[] = await engine.find('sys_approval_request', { where: { id }, ...SYS });
    return { ...row, slate: String(row.pending_approvers ?? '').split(',').filter(Boolean).sort(), cfg: JSON.parse(row.node_config_json) };
  };
  /** The request as an older one is stored: no origins before 19.0.0, and no groups before the slate was kept. */
  const without = async (id: string, ...keys: string[]) => {
    const { cfg } = await stored(id);
    for (const key of keys) delete cfg[key];
    await (engine as any).getDriverForObject('sys_approval_request').update('sys_approval_request', id, { node_config_json: JSON.stringify(cfg) });
  };
  const actions = (id: string, action: string): Promise<any[]> =>
    engine.find('sys_approval_action', { where: { request_id: id, action }, ...SYS });
  const seen = async (ctx: any) => (await svc.listRequests({ status: 'pending' }, ctx)).map((r) => r.id).sort();
  return { engine, svc, insert, unit, post, leave, deal, open, openBefore, stored, without, actions, seen, errors, warns, emits, tenancy, lookUp: positionStepSourceOf(svc) };
}
type Rig = Awaited<ReturnType<typeof boot>>;

const as = (userId: string, positions: string[] = []) => ({ userId, tenantId: ORG, positions, permissions: [] }) as any;
const POSITION = (value: string, group?: string) => [{ type: 'position', value, ...(group ? { group } : {}) }];
const failReadsOf = (rig: Rig, object: string) => {
  const driver = (rig.engine as any).getDriverForObject(object);
  const real = driver.find.bind(driver);
  return vi.spyOn(driver, 'find').mockImplementation(((name: string, ...rest: unknown[]) => (name === object
    ? Promise.reject(Object.assign(new Error('disk I/O error'), { code: 'SQLITE_IOERR' })) : real(name, ...rest))) as never);
};

describe('whom a position leads to, by the company of the record', () => {
  /** Who one step on a record of each company opens on. */
  const slates = async (rig: Rig, position: string, companies: Array<string | null>) => {
    const out: Record<string, string[]> = {};
    for (const company of companies) {
      const request = await rig.open(`${position}_${company}`, company, POSITION(position));
      out[String(company)] = [...request.pending_approvers].sort();
    }
    return out;
  };

  it('⭐ the posts inside the company, then the nearest company above, then the top of the group', async () => {
    const rig = await boot(GROUP, {
      mgr: [['m_a', 'deptA'], ['m_b', 'coB'], ['m_head', 'head'], ['m_top', 'grp']],
      only_a: [['a_only', 'deptA']],
      a_and_top: [['a_low', 'deptA'], ['a_top', 'grp']],
    });
    expect(await slates(rig, 'mgr', ['coA', 'coB', 'coB1', null, 'grp', 'gone'])).toEqual({
      coA: ['m_a'], coB: ['m_b'], coB1: ['m_b'],
      null: ['m_head', 'm_top'], grp: ['m_head', 'm_top'], gone: ['m_head', 'm_top'],
    });
    // The top covers every company and is still the last one asked.
    expect(await slates(rig, 'a_and_top', ['coA', 'coB'])).toEqual({ coA: ['a_low'], coB: ['a_top'] });
    // Nobody at any level: the step's rule for a position nobody holds.
    expect(await slates(rig, 'only_a', ['coB', null])).toEqual({ coB: ['u_boss'], null: ['u_boss'] });
  });

  it('a post without a unit, and a membership tier, stand at each unit the person is a member of now', async () => {
    const rig = await boot(GROUP, { free: [['f_two', null], ['f_none', null], ['f_left', null]] });
    const past = '2020-01-01T00:00:00.000Z';
    await rig.insert('sys_business_unit_member', { user_id: 'f_two', business_unit_id: 'deptA' });
    await rig.insert('sys_business_unit_member', { user_id: 'f_two', business_unit_id: 'deptB1' });
    await rig.insert('sys_business_unit_member', { user_id: 'f_left', business_unit_id: 'coB', effective_to: past });
    await rig.engine.insert('sys_user', { id: 't_a', name: 't_a', email: 't_a@example.com', organization_id: ORG }, SYS);
    await rig.insert('sys_member', { user_id: 't_a', role: 'free' });
    await rig.insert('sys_business_unit_member', { user_id: 't_a', business_unit_id: 'coA' });
    expect(await slates(rig, 'free', ['coA', 'coB1', 'coB', null])).toEqual({
      coA: ['f_two', 't_a'], coB1: ['f_two'], coB: ['u_boss'], null: ['u_boss'],
    });
  });

  it('⭐ an assignment that has ended, or not begun, ends the climb only where no level has a current one', async () => {
    const rig = await boot(GROUP, { mgr: [['m_top', 'grp']], beside: [['s_now', 'coB'], ['s_top', 'grp']] });
    const ended = { valid_until: '2020-01-01T00:00:00.000Z' };
    const later = { valid_from: '2999-01-01T00:00:00.000Z' };
    await rig.post('mgr', 'm_was', 'deptB1', ended);
    await rig.post('mgr', 'm_will', 'coB', later);
    // Beside a current holder of the same level they are asked, as everywhere.
    await rig.post('beside', 's_was', 'coB', ended);
    // Everywhere lapsed: the first level with one, so a step that asks somebody today still does.
    await rig.post('past', 'p_b', 'coB', ended);
    await rig.post('past', 'p_top', 'grp', ended);
    // A post without a unit, by its own dates; a membership tier has none.
    await rig.post('free', 'f_was', null, ended);
    await rig.insert('sys_business_unit_member', { user_id: 'f_was', business_unit_id: 'coB1' });
    await rig.engine.insert('sys_user', { id: 't_b', name: 't_b', email: 't_b@example.com', organization_id: ORG }, SYS);
    await rig.insert('sys_member', { user_id: 't_b', role: 'free' });
    await rig.insert('sys_business_unit_member', { user_id: 't_b', business_unit_id: 'coB' });
    expect(await slates(rig, 'mgr', ['coB1', 'coB', null])).toEqual({ coB1: ['m_top'], coB: ['m_top'], null: ['m_top'] });
    expect(await slates(rig, 'beside', ['coB1'])).toEqual({ coB1: ['s_now', 's_was'] });
    expect(await slates(rig, 'past', ['coB1', 'coA'])).toEqual({ coB1: ['p_b'], coA: ['p_top'] });
    expect(await slates(rig, 'free', ['coB1'])).toEqual({ coB1: ['t_b'] });

    // The door at a slot that names the position answers the same.
    const request = await rig.open('door', 'coB1', POSITION('beside'));
    await rig.svc.reassign(request.id, { to: 'position:mgr' } as any, as('s_now', ['beside']));
    expect(await rig.seen(as('m_was', ['mgr']))).toEqual([]);
    expect(await rig.seen(as('m_top', ['mgr']))).toContain(request.id);
  });

  it('with one counted company, and with none, every holder is asked, for one more read', async () => {
    for (const units of [GROUP.filter(([id]) => !id.startsWith('coB') && id !== 'deptB1'), ONE.map(([id, , up]): Unit => [id, 'division', up])]) {
      const rig = await boot(units, { mgr: [['m_a', 'deptA'], ['m_far', null]] });
      const driver = (rig.engine as any).getDriverForObject('sys_business_unit');
      await rig.deal('d1', null);
      const find = vi.spyOn(driver, 'find');
      const plain = await (rig.svc as any).holders.expandPositionUsers('mgr', ORG);
      const before = find.mock.calls.map(([name]) => name);
      find.mockClear();
      const asked = await (rig.svc as any).holders.expandPositionUsers('mgr', ORG, { object: 'crm_deal', recordId: 'd1' });
      expect(asked).toEqual(plain);
      expect(asked.sort()).toEqual(['m_a', 'm_far']);
      expect(find.mock.calls.map(([name]) => name)).toEqual(['sys_business_unit', ...before]);
      await rig.deal('d2', null);
      find.mockClear();
      const request = await rig.open('d2', null, [...POSITION('mgr'), ...POSITION('mgr', 'again')]);
      expect(find.mock.calls.filter(([name]) => name === 'sys_business_unit')).toHaveLength(1);
      expect((await rig.stored(request.id)).cfg.__approversByCompany).toBeUndefined();
    }
  });

  it('a level that cannot be read refuses the step; it is never "nobody holds it"', async () => {
    for (const object of ['sys_business_unit', 'sys_business_unit_member']) {
      const rig = await boot(GROUP, { free: [['f', null]] });
      await rig.deal('d1', 'coA');
      const failing = failReadsOf(rig, object);
      await expect(rig.open('d1', 'coA', POSITION('free'))).rejects.toMatchObject({
        name: ApproverDirectoryUnreadableError.name, message: expect.stringContaining('disk I/O error'),
      });
      failing.mockRestore();
      expect(await rig.engine.find('sys_approval_request', { where: {}, ...SYS })).toEqual([]);
    }
  });
});

describe('a slot that names the position itself', () => {
  it('⭐ is listed for, readable by and decided by the holders the record\'s company leads to, and no other', async () => {
    const rig = await boot(GROUP, { mgr: [['m_a', 'deptA'], ['u_sub', 'deptA'], ['m_b', 'coB']], other: [['o_b', 'coB']] });
    const request = await rig.open('d1', 'coB', POSITION('other'));
    await rig.svc.reassign(request.id, { to: 'position:mgr' } as any, as('o_b', ['other']));
    const inA = as('m_a', ['mgr']);
    const inB = as('m_b', ['mgr']);

    expect(await rig.seen(inA)).toEqual([]);
    expect(await rig.svc.listRequests({ approverId: ['m_a', 'position:mgr'] }, inA)).toEqual([]);
    expect(await rig.svc.countRequests({ approverId: ['m_a', 'position:mgr'] }, inA)).toBe(0);
    expect(await rig.svc.getRequest(request.id, inA)).toBeNull();
    await expect(rig.svc.decide(request.id, { decision: 'approve' } as any, inA)).rejects.toThrow(/^(FORBIDDEN|REQUEST_NOT_FOUND)/);
    expect((await rig.stored(request.id)).status).toBe('pending');

    // One who reads the request for another reason, its submitter, takes no slot of it either.
    const submitter = as('u_sub', ['mgr']);
    expect((await rig.svc.getRequest(request.id, submitter) as any).viewer.can_act).toBe(false);
    for (const act of [
      rig.svc.decide(request.id, { decision: 'approve' } as any, submitter),
      rig.svc.reassign(request.id, { to: 'u_hand', from: 'position:mgr' } as any, submitter),
    ]) await expect(act).rejects.toThrow(/^FORBIDDEN/);

    expect(await rig.seen(inB)).toEqual([request.id]);
    expect((await rig.svc.getRequest(request.id, inB) as any).viewer.can_act).toBe(true);
    const out = await rig.svc.decide(request.id, { decision: 'approve' } as any, inB);
    expect(out.request.status).toBe('approved');
    expect(await rig.actions(request.id, 'approve')).toMatchObject([{ actor_id: 'm_b', acted_as: 'position:mgr' }]);
    // …and the act it took under the slot shows the request to no other holder.
    expect(await rig.svc.getRequest(request.id, inA)).toBeNull();
  });

  it('a hand-off to a position nobody holds for the record is refused, and moves nothing', async () => {
    const rig = await boot(GROUP, { mgr: [['m_a', 'deptA']], other: [['o_b', 'coB']] });
    const request = await rig.open('d1', 'coB', POSITION('other'));
    await expect(rig.svc.reassign(request.id, { to: 'position:mgr' } as any, as('o_b', ['other']))).rejects.toThrow(/^VALIDATION_FAILED/);
    expect((await rig.stored(request.id)).slate).toEqual(['o_b']);
  });
});

describe('the steps pending when the second company starts to count', () => {
  const both = { mgr: [['m_a', 'deptA'], ['m_b', 'coB']] } as Record<string, Array<[string, string]>>;
  const withHook = async (units: Unit[], posts: Parameters<typeof boot>[1]) => {
    const rig = await boot(units, posts);
    bindCompanyStructureHook(rig.engine as any, rig.lookUp);
    return rig;
  };
  const makeSecond = (rig: Rig) => rig.engine.update('sys_business_unit', { id: 'coA', kind: 'company' }, SYS);

  it('⭐ a change of kind takes the other company\'s holder off, tells the timeline, and keeps the rest', async () => {
    const rig = await withHook(ONE, both);
    const request = await rig.open('d1', 'coB', POSITION('mgr'), { behavior: 'unanimous' });
    expect((await rig.stored(request.id)).slate).toEqual(['m_a', 'm_b']);
    expect(await rig.seen(as('m_a'))).toEqual([request.id]);

    await makeSecond(rig);
    const now = await rig.stored(request.id);
    expect(now.slate).toEqual(['m_b']);
    expect(now.cfg.__approverGroups).toEqual({ m_b: ['#0'] });
    expect(now.cfg.__approverOrigins).toEqual({ m_b: ['position:mgr'] });
    expect(await rig.actions(request.id, 'comment')).toMatchObject([{ actor_id: null }]);
    expect(rig.errors).toEqual([]);
    expect(await rig.seen(as('m_a'))).toEqual([]);
    await expect(rig.svc.decide(request.id, { decision: 'approve' } as any, as('m_a'))).rejects.toThrow(/^(FORBIDDEN|REQUEST_NOT_FOUND)/);
    expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('m_b'))).request.status).toBe('approved');
  });

  it('a new company, and a company that moves, do the same', async () => {
    const created = await withHook(ONE.filter(([id]) => id !== 'coA' && id !== 'deptA'), { mgr: [['m_a', 'grp'], ['m_b', 'coB']] });
    const first = await created.open('d1', 'coB', POSITION('mgr'));
    await created.unit(['coC', 'company', 'grp']);
    expect((await created.stored(first.id)).slate).toEqual(['m_b']);

    // Below B, company A makes B the top of a group: one company counts.
    const moved = await withHook([['coB', 'company', null], ['coA', 'company', 'coB'], ['deptA', 'department', 'coA']], both);
    const second = await moved.open('d1', 'coB', POSITION('mgr'));
    expect((await moved.stored(second.id)).slate).toEqual(['m_a', 'm_b']);
    await moved.engine.update('sys_business_unit', { id: 'coA', parent_business_unit_id: null }, SYS);
    expect((await moved.stored(second.id)).slate).toEqual(['m_b']);
  });

  it('a unit that changes its organization has both looked up, the one it left and the one it entered', async () => {
    const rig = await boot(ONE.filter(([id]) => id !== 'coA' && id !== 'deptA'), { mgr: [['m_a', 'grp'], ['m_b', 'coB']] });
    await rig.insert('sys_business_unit', { id: 'coX', name: 'coX', kind: 'company', active: true, organization_id: 'org_g' });
    const asked: unknown[] = [];
    bindCompanyStructureHook(rig.engine as any, (organization) => { asked.push(organization); return rig.lookUp(organization); });
    const request = await rig.open('d1', 'coB', POSITION('mgr'));
    await rig.engine.update('sys_business_unit', { id: 'coX', organization_id: ORG }, SYS);
    expect(asked.sort()).toEqual([ORG, 'org_g']);
    expect((await rig.stored(request.id)).slate).toEqual(['m_b']);
  });

  it('a write that changes no company looks nothing up: a rename, ten new departments, a department that becomes a division', async () => {
    const rig = await boot(GROUP, both);
    const asked: unknown[] = [];
    bindCompanyStructureHook(rig.engine as any, async (organization) => { asked.push(organization); return rig.lookUp(organization); });
    await rig.engine.update('sys_business_unit', { id: 'coB', name: 'B' }, SYS);
    for (let n = 0; n < 10; n++) await rig.unit([`dept${n}`, 'department', 'coB']);
    await rig.engine.update('sys_business_unit', { id: 'dept0', kind: 'division' }, SYS);
    expect(asked).toEqual([]);
    // A department that moves can have companies below it; so can one that becomes a company or was one.
    await rig.engine.update('sys_business_unit', { id: 'dept0', parent_business_unit_id: 'coA' }, SYS);
    await rig.engine.update('sys_business_unit', { id: 'dept1', kind: 'company' }, SYS);
    await rig.engine.update('sys_business_unit', { id: 'dept1', kind: 'department' }, SYS);
    await rig.unit(['coC', 'company', 'grp']);
    expect(asked).toEqual([ORG, ORG, ORG, ORG]);
  });

  it('a slot handed on by hand, an approval given and a slot another approver names stay', async () => {
    const rig = await withHook(ONE, { mgr: [['m_a', 'deptA'], ['m_a2', 'deptA'], ['m_a3', 'deptA'], ['m_b', 'coB']] });
    const request = await rig.open('d1', 'coB', [...POSITION('mgr'), { type: 'user', value: 'm_a3' }], { behavior: 'unanimous' });
    await rig.svc.reassign(request.id, { to: 'u_hand' } as any, as('m_a'));
    await rig.svc.decide(request.id, { decision: 'approve' } as any, as('m_a2'));
    expect((await rig.stored(request.id)).slate).toEqual(['m_a3', 'm_b', 'u_hand']);
    await makeSecond(rig);
    const now = await rig.stored(request.id);
    expect(now.slate).toEqual(['m_a3', 'm_b', 'u_hand']);
    expect(now.cfg.__approversByCompany).toBe(true);
    for (const [user, status] of [['m_a3', 'pending'], ['m_b', 'pending'], ['u_hand', 'approved']]) {
      expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as(user!))).request.status, user).toBe(status);
    }
  });

  it('⭐ whoever handed their slot on is not asked again: the slot counts for them with the person who got it', async () => {
    const rig = await withHook(ONE, { ...both, cfo: [['m_b', 'coB'], ['c_a', 'deptA']] });
    const open = (id: string, approvers: any[], behavior = 'unanimous') => rig.open(id, 'coB', approvers, { behavior });
    const handed = await open('d1', POSITION('mgr'));
    const first = await open('d2', POSITION('mgr'), 'first_response');
    // Their slot in one group handed on; the other group leads to them as well.
    const groups = await open('d3', [...POSITION('mgr', 'line'), ...POSITION('cfo', 'money')], 'per_group');
    // The person who got it has approved: nobody else is left, so they are asked once more.
    const done = await open('d4', POSITION('mgr'));
    for (const { id } of [handed, first, done]) await rig.svc.reassign(id, { to: 'u_hand' } as any, as('m_b'));
    await rig.svc.decide(done.id, { decision: 'approve' } as any, as('u_hand'));
    await rig.svc.reassign(groups.id, { to: 'u_named' } as any, as('m_a'));
    // Handed to a position that leads to somebody for the record: the step waits on them.
    const position = await open('d5', POSITION('mgr'));
    await rig.svc.reassign(position.id, { to: 'position:cfo' } as any, as('m_b'));
    await makeSecond(rig);
    expect((await rig.stored(position.id)).slate).toEqual(['position:cfo']);
    for (const { id } of [handed, first]) expect((await rig.stored(id)).slate).toEqual(['u_hand']);
    expect((await rig.stored(handed.id)).cfg.__approverGroups).toEqual({ u_hand: ['#0'] });
    expect((await rig.stored(groups.id)).slate).toEqual(['m_b', 'u_named']);
    expect((await rig.stored(done.id)).slate).toEqual(['u_hand']);
    for (const { id } of [handed, first, done]) {
      expect((await rig.svc.decide(id, { decision: 'approve' } as any, as('u_hand'))).request.status).toBe('approved');
    }
  });

  it('someone the look-up adds is asked and told; who approved for another group decides the new slot too', async () => {
    const rig = await withHook([...ONE, ['deptB', 'department', 'coB']], both);
    const request = await rig.open('d1', 'coB', [...POSITION('mgr', 'line'), { type: 'user', value: 'u_named', group: 'legal' }], { behavior: 'per_group' });
    await rig.svc.decide(request.id, { decision: 'approve' } as any, as('u_named'));
    await rig.engine.delete('sys_user_position', { where: { user_id: 'm_b' }, multi: true, ...SYS });
    await rig.post('mgr', 'u_named', 'deptB');
    await rig.post('mgr', 'm_new', 'deptB');
    rig.emits.length = 0;
    await makeSecond(rig);
    expect((await rig.stored(request.id)).slate).toEqual(['m_new', 'u_named']);
    expect(rig.emits.filter((e) => e.topic === 'approval.requested').flatMap((e) => e.audience).sort()).toEqual(['m_new', 'u_named']);
    expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('u_named'))).request.status).toBe('approved');
  });

  it('a slate left with nobody goes to the fallback the step declares, else to the administrators', async () => {
    const posts = { mgr: [['m_a', 'deptA']], backup: [['k_a', 'deptA'], ['k_b', 'coB']] } as Parameters<typeof boot>[1];
    const rig = await withHook(ONE, posts);
    const answered = (value: string) => ({ onEmptyApprovers: 'fallback', fallbackApprovers: [{ type: 'expression', value, resolveAs: 'position' }] });
    const cases: Array<[string, Record<string, unknown>, string[]]> = [
      ['none', {}, ['u_boss']],
      ['fallback', { onEmptyApprovers: 'fallback', fallbackApprovers: POSITION('backup') }, ['k_b']],
      // An expression answers from the record and the submitted copy; a request does not store the flow's variables.
      ['expression', answered("trigger.id == 'expression' ? ['backup'] : ['mgr']"), ['k_b']],
      ['variables', answered("has(vars.who) ? ['mgr'] : ['backup']"), ['u_boss']],
      ['broken', answered('current.nothing.here'), ['u_boss']],
      ['refused', answered('record.owner'), ['u_boss']],
      ['auto', { onEmptyApprovers: 'auto_approve' }, ['u_boss']],
      ['fail', { onEmptyApprovers: 'fail' }, ['u_boss']],
    ];
    const ids: Record<string, string> = {};
    for (const [key, extra] of cases) ids[key] = (await rig.open(key, 'coB', POSITION('mgr'), { behavior: 'unanimous', ...extra })).id;
    await makeSecond(rig);
    for (const [key, , slate] of cases) {
      const now = await rig.stored(ids[key]!);
      expect([now.status, now.slate], key).toEqual(['pending', slate]);
      expect((await rig.svc.decide(now.id, { decision: 'approve' } as any, as(slate[0]!))).request.status, key).toBe('approved');
    }
  });

  it('⭐ a fallback entry that cannot be answered names nobody: the others are asked in both orders, and the log says so', async () => {
    const rig = await withHook(ONE, { mgr: [['m_a', 'deptA']], backup: [['k_a', 'deptA'], ['k_b', 'coB']] });
    const HAND = { type: 'user', value: 'u_hand' };
    const expression = (value: string, extra: Record<string, unknown> = {}) => ({ type: 'expression', value, ...extra });
    const BROKEN = expression('current.nothing.here');
    const both = (entry: any, broken: any) => [[entry, broken], [broken, entry]];
    const cases: Array<[fallbackApprovers: any[], slate: string[], said: string | null]> = [
      ...both(HAND, BROKEN).map((list): [any[], string[], string] => [list, ['u_hand'], BROKEN.value]),
      ...both(POSITION('backup')[0], BROKEN).map((list): [any[], string[], string] => [list, ['k_b'], BROKEN.value]),
      // One that does not parse, one that answers no id, and one that says what the resolver refuses.
      [[HAND, expression('current.')], ['u_hand'], 'current.'],
      [[expression('[true]'), HAND], ['u_hand'], '[true]'],
      [[{ ...HAND, value: 'u_named', organization: 'plant' }, HAND], ['u_hand'], 'u_named'],
      // One that reads the flow's variables, which no request stores, is no mistake.
      [[HAND, expression('vars.who')], ['u_hand'], null],
      // Two broken ones are two lines, and the administrators.
      [[BROKEN, expression('trigger.nothing.here')], ['u_boss'], 'trigger.nothing.here'],
    ];
    const ids: string[] = [];
    for (const [at, [fallbackApprovers]] of cases.entries()) {
      ids.push((await rig.open(`d${at}`, 'coB', POSITION('mgr'), { behavior: 'unanimous', onEmptyApprovers: 'fallback', fallbackApprovers })).id);
    }
    rig.warns.length = 0;
    await makeSecond(rig);
    expect(rig.errors).toEqual([]);
    for (const [at, [, slate, said]] of cases.entries()) {
      const now = await rig.stored(ids[at]!);
      expect([now.slate, now.cfg.__approversByCompany], `d${at}`).toEqual([slate, true]);
      const lines = rig.warns.filter(([, meta]) => meta?.request === ids[at]).map(([, meta]) => meta.approver.value);
      expect(lines.at(-1) ?? null, `d${at}`).toBe(said);
      expect(lines, `d${at}`).toHaveLength(said === null ? 0 : slate[0] === 'u_boss' ? 2 : 1);
      expect((await rig.svc.decide(now.id, { decision: 'approve' } as any, as(slate[0]!))).request.status, `d${at}`).toBe('approved');
    }
    // A step that opens is still refused by such an entry, in both orders, and nothing is written.
    for (const [at, fallbackApprovers] of both(HAND, BROKEN).entries()) {
      await expect(rig.open(`o${at}`, 'coB', POSITION('mgr'), { onEmptyApprovers: 'fallback', fallbackApprovers })).rejects.toThrow(/^EXPRESSION_FAILED/);
      expect(await rig.engine.find('sys_approval_request', { where: { record_id: `o${at}` }, ...SYS })).toEqual([]);
    }
  });

  it('⭐ a fallback entry whose people cannot be read is no broken one: the request keeps its slate, unmarked, whatever the read says', async () => {
    const BROKEN = { type: 'expression', value: 'current.nothing.here' };
    const AS_POSITION = { type: 'expression', value: "['backup']", resolveAs: 'position' };
    for (const entry of [...POSITION('backup'), AS_POSITION]) {
      const rig = await withHook(ONE, { mgr: [['m_a', 'deptA']], backup: [['k_b', 'coB']] });
      const ids: string[] = [];
      for (const [at, fallbackApprovers] of [[entry, BROKEN], [BROKEN, entry], [entry]].entries()) {
        ids.push((await rig.open(`d${at}`, 'coB', POSITION('mgr'), { onEmptyApprovers: 'fallback', fallbackApprovers })).id);
      }
      // The read fails in the words of a refused entry: only where it comes from tells the two apart.
      const { holders } = rig.svc as any;
      const real = holders.expandPositionUsers.bind(holders);
      const failing = vi.spyOn(holders, 'expandPositionUsers').mockImplementation(((position: string, ...rest: unknown[]) => (
        position === 'backup' ? Promise.reject(new Error('VALIDATION_FAILED: disk I/O error')) : real(position, ...rest))) as never);
      await makeSecond(rig);
      for (const id of ids) {
        const now = await rig.stored(id);
        expect([now.status, now.slate, now.cfg.__approversByCompany]).toEqual(['pending', ['m_a'], undefined]);
      }
      expect(rig.errors.map(([, , meta]) => meta.request).sort()).toEqual([...ids].sort());
      failing.mockRestore();
      expect(await rig.lookUp()).toEqual({ resolved: 3, changed: 3, failed: 0 });
      for (const id of ids) expect((await rig.stored(id)).slate).toEqual(['k_b']);
    }
  });

  it('⭐ a fallback expression for another organization is not answered, and one the step answered keeps its answer', async () => {
    const rig = await withHook(ONE, { mgr: [['m_a', 'deptA'], ['m_b', 'coB']], fin: [['f_a', 'deptA']] });
    // The group's own holder of a position, who is a member here as well.
    await rig.insert('sys_user_position', { user_id: 'u_named', position: 'dir', organization_id: 'org_g' });
    const fallback = (value: string, extra: Record<string, unknown> = {}) => ({
      onEmptyApprovers: 'fallback', fallbackApprovers: [{ type: 'expression', value, resolveAs: 'position', ...extra }],
    });
    const other = await rig.openBefore('d1', 'coB', POSITION('fin'), fallback("['dir']", { organization: '$root' }));
    // It opened on the fallback, which answered `fin`; asked again now it would answer `mgr`.
    const answered = await rig.open('d2', 'coB', POSITION('nobody'), fallback("current.owner == 'u_named' ? ['mgr'] : ['fin']"));
    for (const { id } of [other, answered]) expect((await rig.stored(id)).slate).toEqual(['f_a']);
    await rig.engine.update('crm_deal', { id: 'd2', owner: 'u_named' }, SYS);
    rig.warns.length = 0;
    await makeSecond(rig);
    for (const { id } of [other, answered]) expect(await rig.stored(id)).toMatchObject({ slate: ['u_boss'], cfg: { __approversByCompany: true } });
    expect(rig.warns.filter(([, meta]) => meta?.request)).toEqual([]);
  });

  it('⭐ a slot handed by hand to a position somebody holds for the record is open: the step waits on them, not on the administrators', async () => {
    // Nobody else is left to ask: both holders of the step's own position are company A's.
    const rig = await withHook(ONE, { sole: [['s_a', 'deptA'], ['s_a2', 'deptA']], cfo: [['m_b', 'coB']] });
    const request = await rig.open('d1', 'coB', POSITION('sole'));
    await rig.svc.reassign(request.id, { to: 'position:cfo' } as any, as('s_a'));
    await makeSecond(rig);
    expect((await rig.stored(request.id)).slate).toEqual(['position:cfo', 'position:sole']);
    expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('m_b', ['cfo']))).request.status).toBe('approved');
  });

  it('an expression that answered positions, a declared fallback and an escalated step are looked up again', async () => {
    const rig = await withHook(ONE, { ...both, vp: [['v_a', 'deptA'], ['v_b', 'coB']] });
    const expression = await rig.open('d1', 'coB', [{ type: 'expression', value: "['mgr']", resolveAs: 'position' }], { behavior: 'per_group' });
    const fallback = await rig.open('d2', 'coB', POSITION('nobody'), { onEmptyApprovers: 'fallback', fallbackApprovers: POSITION('mgr') });
    const escalated = await rig.open('d3', 'coB', POSITION('mgr'), {
      behavior: 'unanimous', escalation: { action: 'reassign', escalateTo: 'vp', timeoutHours: 1 },
    });
    await (rig.svc as any).escalateRequest(await rig.stored(escalated.id), { action: 'reassign', escalateTo: 'vp' });
    expect((await rig.stored(escalated.id)).slate).toEqual(['v_a', 'v_b']);
    await makeSecond(rig);
    expect((await rig.stored(expression.id)).slate).toEqual(['m_b']);
    expect((await rig.stored(expression.id)).cfg.__approverGroups).toEqual({ m_b: ['#0:mgr'] });
    expect((await rig.stored(fallback.id)).slate).toEqual(['m_b']);
    expect((await rig.stored(escalated.id)).slate).toEqual(['v_b']);
    expect((await rig.svc.decide(escalated.id, { decision: 'approve' } as any, as('v_b'))).request.status).toBe('approved');
  });

  it('⭐ a slot of an escalation, or of positions alone, is looked up though its person has left the position', async () => {
    const rig = await withHook(ONE, { ...both, vp: [['v_a', 'deptA'], ['v_b', 'coB'], ['v_c', 'coB']] });
    const VPS = [{ type: 'expression', value: "['vp']", resolveAs: 'position' }];
    const escalation = { action: 'reassign', escalateTo: 'vp', timeoutHours: 1 };
    const escalated = await rig.open('d1', 'coB', POSITION('mgr'), { behavior: 'unanimous', escalation });
    await (rig.svc as any).escalateRequest(await rig.stored(escalated.id), escalation);
    const steps = [
      escalated,
      await rig.open('d2', 'coB', VPS, { behavior: 'unanimous' }),
      await rig.open('d3', 'coB', VPS),
      // Counted by group: the group says which entry asked, beside another one.
      await rig.open('d4', 'coB', [...VPS, { type: 'field', value: 'owner' }], { behavior: 'unanimous' }),
    ];
    for (const { id } of steps) expect((await rig.stored(id)).slate).toEqual(['v_a', 'v_b', 'v_c']);
    // An escalation that found nobody to hand to moved nothing: its step's own approvers are looked up.
    const kept = await rig.open('d5', 'coB', POSITION('mgr'), { escalation: { ...escalation, escalateTo: 'nobody' } });
    await (rig.svc as any).escalateRequest(await rig.stored(kept.id), { ...escalation, escalateTo: 'nobody' });
    // One that names a person asks that person.
    const named = await rig.open('d6', 'coB', POSITION('mgr'), { escalation: { ...escalation, escalateTo: 'm_a' } });
    await (rig.svc as any).escalateRequest(await rig.stored(named.id), { ...escalation, escalateTo: 'm_a' });

    await rig.leave('vp', 'v_c');
    rig.warns.length = 0;
    await makeSecond(rig);
    for (const { id } of steps) {
      expect(await rig.stored(id)).toMatchObject({ slate: ['v_b'], cfg: { __approversByCompany: true } });
      expect(await rig.seen(as('v_a'))).toEqual([]);
      expect((await rig.svc.decide(id, { decision: 'approve' } as any, as('v_b'))).request.status).toBe('approved');
    }
    expect((await rig.stored(kept.id)).slate).toEqual(['m_b']);
    expect((await rig.stored(named.id)).slate).toEqual(['m_a']);
    expect(rig.warns).toEqual([]);
  });

  it('⭐ a slot it cannot place is kept, said at warn, and looked up again until it can be', async () => {
    const rig = await withHook(ONE, { mgr: [['m_a', 'deptA'], ['m_b', 'coB'], ['m_c', 'deptA']] });
    // The first to answer decides, so no groups are stored: an expression's slot does not say which entry asked.
    const request = await rig.open('d1', 'coB', [{ type: 'expression', value: "['mgr']", resolveAs: 'position' }, { type: 'user', value: 'u_named' }]);
    // The step's own entry asked this one; the fallback it never went to names a position they hold.
    await rig.post('mgr', 'u_named', 'deptA');
    const own = await rig.open('d2', 'coB', [{ type: 'user', value: 'u_named' }], { onEmptyApprovers: 'fallback', fallbackApprovers: POSITION('mgr') });
    await rig.leave('mgr', 'm_c');
    await makeSecond(rig);
    expect(await rig.stored(own.id)).toMatchObject({ slate: ['u_named'], cfg: { __approversByCompany: true } });
    const first = await rig.stored(request.id);
    expect(first.slate).toEqual(['m_b', 'm_c', 'u_named']);
    expect(first.cfg.__approversByCompany).toBeUndefined();
    const said = () => rig.warns.filter(([, meta]) => meta?.request === request.id).map(([, meta]) => meta.approvers);
    expect(said()).toEqual([['m_c']]);
    expect(await rig.lookUp()).toEqual({ resolved: 0, changed: 0, failed: 1 });
    expect(said()).toHaveLength(2);
    await rig.post('mgr', 'm_c', 'deptA');
    expect(await rig.lookUp()).toEqual({ resolved: 1, changed: 1, failed: 0 });
    expect(await rig.stored(request.id)).toMatchObject({ slate: ['m_b', 'u_named'], cfg: { __approversByCompany: true } });
  });

  it('⭐ a pass that cannot place somebody leaves nothing the next one takes for an answer', async () => {
    const rig = await withHook(ONE, {
      mgr: [['m_a', 'deptA'], ['m_b', 'coB'], ['m_c', 'deptA']], only: [['o_a', 'deptA'], ['o_c', 'deptA']],
    });
    const named = (group?: string) => ({ type: 'user', value: 'u_named', ...(group ? { group } : {}) });
    const steps: Array<[id: string, person: string, before: string[], after: string[]]> = [];
    const old = async (id: string, approvers: any[], extra: Record<string, unknown>, ...rest: [string, string[], string[]]) => {
      const request = await rig.open(id, 'coB', approvers, extra);
      await rig.without(request.id, '__approverOrigins');
      steps.push([request.id, ...rest]);
    };
    const [before, after] = [['m_b', 'm_c', 'u_named'], ['m_b', 'u_named']];
    await old('first', [...POSITION('mgr'), named()], {}, 'm_c', before, after);
    await old('group', [...POSITION('mgr', 'g'), named('g')], { behavior: 'per_group' }, 'm_c', before, after);
    // Nobody for the record: the pass writes the address of the position on the slate.
    await old('nobody', [...POSITION('only'), named()], {}, 'o_c', ['o_c', 'position:only', 'u_named'], ['position:only', 'u_named']);
    await rig.leave('mgr', 'm_c');
    await rig.leave('only', 'o_c');
    await makeSecond(rig);
    for (let pass = 1; pass <= 3; pass++) {
      for (const [id, person, slate] of steps) {
        const now = await rig.stored(id);
        expect([now.slate, now.cfg.__approversByCompany, now.cfg.__approverOrigins], `${id} ${pass}`).toEqual([slate, undefined, undefined]);
        expect(rig.warns.filter(([, meta]) => meta?.request === id).map(([, meta]) => meta.approvers)).toEqual(Array(pass).fill([person]));
      }
      if (pass < 3) expect(await rig.lookUp()).toEqual({ resolved: 0, changed: 0, failed: 3 });
    }
    await rig.post('mgr', 'm_c', 'deptA');
    await rig.post('only', 'o_c', 'deptA');
    // The address on the slate is the slot of whoever holds the position in B now: they get no second one.
    await rig.post('only', 'o_b', 'coB');
    expect(await rig.lookUp()).toEqual({ resolved: 3, changed: 3, failed: 0 });
    for (const [id, , , slate] of steps) expect(await rig.stored(id), id).toMatchObject({ slate, cfg: { __approversByCompany: true } });
  });

  // Each row builds an engine of its own, so each has a time limit of its own.
  const ofGroup = (group: string) => POSITION('mgr', group);
  it.each<[behavior: string, group: string, beside: string, first: any[], minApprovals?: number]>([
    ['unanimous', 'finance', 'a position of another group', ofGroup('line')],
    ['per_group', 'finance', 'a position of another group', ofGroup('line')],
    ['quorum', 'finance', 'a position of another group, three approvals', ofGroup('line'), 3],
    // In one group both have to sign, and so does the position beside an entry that names a person.
    ['unanimous', 'line', 'a position of the same group', ofGroup('line')],
    ['per_group', 'line', 'a position of the same group, two approvals', ofGroup('line'), 2],
    ['unanimous', 'finance', 'an entry that names a person', [{ type: 'user', value: 'm_b', group: 'legal' }]],
  ])('⭐ a position nobody holds for the record keeps its slot, whoever approved before the second company (%s, group %s, beside %s)', async (behavior, group, _beside, first, minApprovals) => {
    const rig = await withHook(ONE, { ...both, fin: [['f_a', 'deptA']] });
    const open = async (id: string) => (await rig.open(id, 'coB', [...first, ...POSITION('fin', group)], {
      behavior, ...(minApprovals ? { minApprovals } : {}),
    })).id as string;
    const approve = async (id: string, by: any) => (await rig.svc.decide(id, { decision: 'approve' } as any, by)).request.status;
    const before = await open('before');
    const after = await open('after');
    expect(await approve(before, as('m_b'))).toBe('pending');
    rig.emits.length = 0;
    await makeSecond(rig);
    // Nobody is asked again, and the step says so to nobody.
    expect(rig.emits.filter((e) => e.topic === 'approval.requested')).toEqual([]);
    const reference = await open('reference');
    for (const id of [after, reference]) expect(await approve(id, as('m_b'))).toBe('pending');
    await rig.post('fin', 'f_b', 'coB');
    for (const id of [before, after, reference]) {
      const now = await rig.stored(id);
      expect([now.status, now.slate, now.cfg.__approverGroups['position:fin']], `${behavior} ${group} ${id}`)
        .toEqual(['pending', ['position:fin'], [group]]);
      expect(await approve(id, as('f_b', ['fin']))).toBe('approved');
    }
  });

  it('⭐ a slot that counts for fewer groups now is written, though the same people stay on the slate', async () => {
    const rig = await withHook(ONE, both);
    const user = (value: string, group: string) => ({ type: 'user', value, group });
    const open = async (id: string) => {
      const request = await rig.open(id, 'coB', [...POSITION('mgr', 'line'), user('m_a', 'finance'), user('u_named', 'legal')], { behavior: 'per_group' });
      await rig.svc.decide(request.id, { decision: 'approve' } as any, as('u_named'));
      return request.id as string;
    };
    const before = await open('before');
    await makeSecond(rig);
    for (const id of [before, await open('reference')]) {
      expect((await rig.stored(id)).cfg.__approverGroups).toEqual({ m_a: ['finance'], m_b: ['line'], u_named: ['legal'] });
      expect((await rig.svc.decide(id, { decision: 'approve' } as any, as('m_a'))).request.status).toBe('pending');
      expect((await rig.stored(id)).slate).toEqual(['m_b']);
      expect((await rig.svc.decide(id, { decision: 'approve' } as any, as('m_b'))).request.status).toBe('approved');
    }
  });

  it('a step the approvals given satisfy already waits on no position: they are asked once more', async () => {
    // The third position is held in B by the submitter alone, who may not approve: its group is gone.
    const rig = await withHook(ONE, { ...both, fin: [['f_a', 'deptA']], third: [['t_a', 'deptA'], ['u_sub', 'coB']] });
    const { id } = await rig.open('d1', 'coB', [...POSITION('mgr', 'g1'), ...POSITION('fin', 'g1'), ...POSITION('third', 'g2')], { behavior: 'per_group', excludeSubmitter: true });
    const approve = async () => (await rig.svc.decide(id, { decision: 'approve' } as any, as('m_b'))).request.status;
    expect(await approve()).toBe('pending');
    await makeSecond(rig);
    expect((await rig.stored(id)).slate).toEqual(['m_b']);
    expect(await approve()).toBe('approved');
  });

  it('⭐ a slot handed by hand to a position stays when nobody holds it for the record, and the log says so', async () => {
    const rig = await withHook(ONE, { ...both, fin: [['f_a', 'deptA']], sole: [['s_a', 'deptA'], ['s_a2', 'deptA']], own: [['o_b', 'coB']] });
    const slates: Record<string, string[]> = {};
    for (const [position, by, behavior] of [['mgr', 'm_b', 'unanimous'], ['mgr', 'm_b', 'first_response'], ['sole', 's_a', 'unanimous'], ['own', 'o_b', 'unanimous']]) {
      const request = await rig.open(`${position}_${behavior}`, 'coB', POSITION(position!, 'line'), { behavior });
      await rig.svc.reassign(request.id, { to: 'position:fin' } as any, as(by!));
      slates[request.id] = position === 'sole' ? ['position:fin', 'u_boss'] : ['position:fin'];
    }
    await makeSecond(rig);
    expect(rig.warns.filter(([, meta]) => meta?.request).map(([, meta]) => [meta.request, meta.approvers]).sort())
      .toEqual(Object.keys(slates).sort().map((id) => [id, ['position:fin']]));
    for (const [id, slate] of Object.entries(slates)) {
      const now = await rig.stored(id);
      expect([now.slate, now.cfg.__approverGroups?.['position:fin']]).toEqual([slate, now.cfg.behavior === 'unanimous' ? ['line'] : undefined]);
    }
  });

  it('a group is lost to no address of the same position in another group, over two passes', async () => {
    const rig = await withHook(ONE, { only: [['o_c', 'deptA']] });
    const request = await rig.open('d1', 'coB', [...POSITION('only', 'g1'), ...POSITION('only', 'g2'), { type: 'field', value: 'owner', group: 'g2' }, { type: 'user', value: 'u_named', group: 'g3' }], { behavior: 'per_group' });
    await rig.without(request.id, '__approverOrigins');
    await rig.leave('only', 'o_c');
    await makeSecond(rig);
    expect((await rig.stored(request.id)).cfg.__approverGroups).toEqual({ 'position:only': ['g1'], o_c: ['g2'], u_named: ['g3'] });
    await rig.post('only', 'o_c', 'deptA');
    expect(await rig.lookUp()).toEqual({ resolved: 1, changed: 1, failed: 0 });
    expect((await rig.stored(request.id)).cfg.__approverGroups).toEqual({ 'position:only': ['g1', 'g2'], u_named: ['g3'] });
  });

  it.each<[behavior: string, group: string, again: string, minApprovals?: number]>([
    ['unanimous', 'legal', 'another group than the one approved for'],
    ['unanimous', 'line', 'the group approved for'],
    ['unanimous', 'none', 'a request that stores no groups'],
    ['quorum', 'legal', 'another group than the one approved for'],
    ['quorum', 'line', 'the group approved for'],
    ['per_group', 'legal', 'another group than the one approved for, three approvals', 3],
    ['per_group', 'line', 'the group approved for, three approvals', 3],
  ])('⭐ a slot still open is not taken for approved: who approved before an escalation decides it as well (%s, group %s, asked again: %s)', async (behavior, group, _again, minApprovals) => {
    const escalation = { action: 'reassign', escalateTo: 'vp', timeoutHours: 1 };
    const rig = await withHook(ONE, { ...both, vp: [['v_a', 'deptA'], ['v_b', 'coB'], ['v_c', 'coB']] });
    const { id } = await rig.open('d1', 'coB', [...POSITION('mgr', 'line'), { type: 'user', value: 'v_b', group }], {
      behavior, escalation, ...(minApprovals ? { minApprovals } : {}),
    });
    const approve = async (user: string) => (await rig.svc.decide(id, { decision: 'approve' } as any, as(user))).request.status;
    const about = `${behavior}, ${group}`;
    expect(await approve('v_b'), about).toBe('pending');
    await (rig.svc as any).escalateRequest(await rig.stored(id), escalation);
    expect((await rig.stored(id)).slate, about).toEqual(['v_a', 'v_b', 'v_c']);
    if (group === 'none') await rig.without(id, '__approverGroups');
    await makeSecond(rig);
    expect((await rig.stored(id)).slate, about).toEqual(['v_b', 'v_c']);
    if (group === 'none') return;
    expect(await approve('v_c'), about).toBe('pending');
    expect(await approve('v_b'), about).toBe('approved');
  });

  it('⭐ the group a slot counts for says which list the step opened on, and which other entry asked its person', async () => {
    const rig = await withHook(ONE, { ...both, was: [['w_a', 'deptA'], ['m_b', 'coB']] });
    const step = [{ type: 'expression', value: "['was']", resolveAs: 'position' }];
    const left = await rig.open('d1', 'coB', step, { behavior: 'unanimous', onEmptyApprovers: 'fallback', fallbackApprovers: POSITION('mgr') });
    // The owner of the record then was company A's holder: they were asked as the owner too.
    await rig.deal('d2', 'coB');
    await rig.engine.update('crm_deal', { id: 'd2', owner: 'm_a' }, SYS);
    const owner = await rig.open('d2', 'coB', [...POSITION('mgr'), { type: 'field', value: 'owner' }], { behavior: 'unanimous' });
    await rig.engine.update('crm_deal', { id: 'd2', owner: 'u_named' }, SYS);
    // Asked for two positions, one lost since: both are looked up, not only the one they hold.
    const two = await rig.open('d3', 'coB', [...POSITION('mgr'), ...step], { behavior: 'unanimous' });
    for (const user of ['w_a', 'm_b']) await rig.leave('was', user);
    await rig.post('was', 'w_b', 'coB');
    await makeSecond(rig);
    expect(await rig.stored(left.id)).toMatchObject({ slate: ['w_b'], cfg: { __approversByCompany: true } });
    const now = await rig.stored(owner.id);
    expect([now.slate, now.cfg.__approverGroups]).toEqual([['m_a', 'm_b'], { m_a: ['#1'], m_b: ['#0'] }]);
    expect((await rig.stored(two.id)).cfg.__approverGroups).toEqual({ m_b: ['#0'], w_b: ['#1:was'] });
    expect(rig.warns.filter(([, meta]) => meta?.request)).toEqual([]);
  });

  it('two slots one person handed to two people both count for them', async () => {
    const rig = await withHook(ONE, both);
    const request = await rig.open('d1', 'coB', [...POSITION('mgr', 'line'), { type: 'user', value: 'u_named', group: 'legal' }], { behavior: 'unanimous' });
    for (const [from, to] of [['m_b', 'u_hand'], ['u_named', 'm_b'], ['m_b', 'u_boss']]) {
      await rig.svc.reassign(request.id, { to } as any, as(from!));
    }
    expect((await rig.stored(request.id)).slate).toEqual(['m_a', 'u_boss', 'u_hand']);
    await makeSecond(rig);
    expect((await rig.stored(request.id)).slate).toEqual(['u_boss', 'u_hand']);
  });

  it('a read of the top units that failed is asked again by the next request', async () => {
    const rig = await boot([...ONE, ['head', 'department', 'grp']], { mgr: [['m_a', 'deptA'], ['m_head', 'head']] });
    const requests = [await rig.open('d1', 'coB', POSITION('mgr')), await rig.open('d2', 'coB', POSITION('mgr'))];
    await makeSecond(rig);
    const driver = (rig.engine as any).getDriverForObject('sys_business_unit');
    const real = driver.find.bind(driver);
    let failed = 0;
    vi.spyOn(driver, 'find').mockImplementation(((name: string, query: any, ...rest: unknown[]) => (
      name === 'sys_business_unit' && JSON.stringify(query?.where ?? {}).includes('"parent_business_unit_id":null') && !failed++
        ? Promise.reject(Object.assign(new Error('disk I/O error'), { code: 'SQLITE_IOERR' })) : real(name, query, ...rest))) as never);
    expect(await rig.lookUp()).toEqual({ resolved: 1, changed: 1, failed: 1 });
    expect(await rig.lookUp()).toEqual({ resolved: 1, changed: 1, failed: 0 });
    expect(failed).toBeGreaterThan(1);
    for (const { id } of requests) expect((await rig.stored(id)).slate).toEqual(['m_head']);
  });

  it('⭐ at start: the plugin looks them up when the kernel is ready, not before', async () => {
    const rig = await boot(ONE, both);
    const request = await rig.open('d1', 'coB', POSITION('mgr'));
    await makeSecond(rig);
    const ready: Array<() => Promise<void> | void> = [];
    await new ApprovalsServicePlugin({ disableAutoHooks: true }).start({
      hook: (name: string, run: () => Promise<void>) => { if (name === 'kernel:ready') ready.push(run); },
      getService: (name: string) => {
        if (name === 'objectql') return rig.engine;
        throw new Error(`no service '${name}'`);
      },
      registerService() {}, logger: { info() {}, warn() {}, error() {}, debug() {} },
    } as any);
    expect((await rig.stored(request.id)).slate).toEqual(['m_a', 'm_b']);
    for (const run of ready) await run();
    expect((await rig.stored(request.id)).slate).toEqual(['m_b']);
  });

  it('at start: once for an organization that has several companies already', async () => {
    const rig = await boot(ONE, both);
    const request = await rig.open('d1', 'coB', POSITION('mgr'));
    await rig.open('d2', 'coB', [{ type: 'user', value: 'u_named' }]);
    // An organization whose companies cannot be read stops no other one.
    const unread = await rig.open('d3', 'coB', POSITION('mgr'));
    const driver = (rig.engine as any).getDriverForObject('sys_business_unit');
    await driver.update('sys_approval_request', unread.id, { organization_id: 'org_g' });
    expect(await rig.lookUp()).toEqual({ resolved: 0, changed: 0, failed: 0 });
    await makeSecond(rig);
    expect((await rig.stored(request.id)).slate).toEqual(['m_a', 'm_b']);
    const real = driver.find.bind(driver);
    const failing = vi.spyOn(driver, 'find').mockImplementation(((name: string, query: any, ...rest: unknown[]) => (
      name === 'sys_business_unit' && JSON.stringify(query?.where ?? {}).includes('org_g')
        ? Promise.reject(Object.assign(new Error('disk I/O error'), { code: 'SQLITE_IOERR' })) : real(name, query, ...rest))) as never);
    expect(await rig.lookUp()).toEqual({ resolved: 1, changed: 1, failed: 1 });
    failing.mockRestore();
    expect((await rig.stored(request.id)).slate).toEqual(['m_b']);
    expect(await rig.lookUp()).toEqual({ resolved: 0, changed: 0, failed: 0 });
  });

  describe('[#47665] of a step left to the approvers it names', () => {
    const NAMED = { namedApproversOnly: true };
    const boss = { ...as('u_boss'), permissions: ['organization_admin'] };
    const canHandOn = async (rig: Rig, id: string) => (await rig.svc.getRequest(id, boss) as any).viewer.can_override_reassign;

    it.each(['first_response', 'per_group'])('⭐ a %s step the administrators were asked to hand on goes to whoever it finds now', async (behavior) => {
      const rig = await withHook(ONE, {});
      const request = await rig.open('d1', 'coB', POSITION('mgr', 'line'), { ...NAMED, behavior });
      const off = await rig.open('d2', 'coB', POSITION('mgr', 'line'), { behavior });
      expect(request.pending_approvers).toEqual(['u_boss']);
      await rig.post('mgr', 'm_b', 'coB');
      await makeSecond(rig);
      expect(rig.errors).toEqual([]);
      expect((await rig.stored(request.id)).slate).toEqual(['m_b']);
      expect(await canHandOn(rig, request.id)).toBe(false);
      expect(rig.emits.filter((e) => e.audience.includes('m_b')).map((e) => e.payload.title)).toEqual(['Approval requested']);
      expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('m_b'))).request.status).toBe('approved');
      // With the option off the administrators keep the request they were given.
      expect((await rig.stored(off.id)).slate).toEqual(['u_boss']);
      expect((await rig.svc.decide(off.id, { decision: 'approve' } as any, boss)).request.status).toBe('approved');
    });

    it('one that still finds nobody stays with them, to hand on', async () => {
      const rig = await withHook(ONE, {});
      const request = await rig.open('d1', 'coB', POSITION('mgr'), NAMED);
      await makeSecond(rig);
      expect((await rig.stored(request.id)).slate).toEqual(['u_boss']);
      expect(await canHandOn(rig, request.id)).toBe(true);
    });

    it.each(['per_group', 'quorum'])('⭐ on a %s step, an administrator who stood in for a part and is named by the step now decides what it names them for, and nothing else', async (behavior) => {
      const rig = await withHook(ONE, { mgr: [['m_a', 'deptA']] });
      await rig.deal('d1', 'coB');
      await rig.engine.update('crm_deal', { id: 'd1', owner: 'u_named' }, SYS);
      const request = await rig.open('d1', 'coB', [...POSITION('mgr', 'line'), { type: 'user', value: 'u_named', group: 'legal' }], {
        ...NAMED, behavior, excludeUsersInFields: ['owner'], ...(behavior === 'quorum' ? { minApprovals: 2 } : {}),
      });
      expect([...request.pending_approvers].sort()).toEqual(['m_a', 'u_boss']);
      const approve = () => rig.svc.decide(request.id, { decision: 'approve' } as any, boss);
      await expect(approve()).rejects.toThrow(/^FORBIDDEN/);
      await rig.post('mgr', 'u_boss', 'coB');
      await makeSecond(rig);
      expect(rig.errors).toEqual([]);
      expect((await rig.stored(request.id)).slate).toEqual(['u_boss']);
      expect((await rig.svc.getRequest(request.id, boss) as any).viewer).toMatchObject({ can_act: true, can_override_reassign: false });
      expect(rig.emits.filter((e) => e.audience.includes('u_boss')).map((e) => e.payload.title)).toEqual(['Choose an approver', 'Approval requested']);
      // Messaging drops a notice whose key it has sent: the second is its own.
      expect(new Set(rig.emits.filter((e) => e.audience.includes('u_boss')).map((e) => e.dedupKey)).size).toBe(2);
      expect(await rig.actions(request.id, 'approve')).toEqual([]);
      expect((await approve()).request.status).toBe('pending');
      expect(await rig.actions(request.id, 'approve')).toHaveLength(1);
      if (behavior === 'per_group') expect((await rig.stored(request.id)).cfg.__approverGroups).toEqual({ u_boss: ['line'] });
      // What is left is nobody's: an administrator hands it to somebody, who decides it.
      expect((await rig.stored(request.id)).slate).toEqual([]);
      expect(await canHandOn(rig, request.id)).toBe(true);
      await rig.svc.reassign(request.id, { actorId: 'u_boss', to: 'u_hand' } as any, boss);
      await expect(approve()).rejects.toThrow(/^FORBIDDEN/);
      expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('u_hand'))).request.status).toBe('approved');
    });

    it('⭐ …and a second administrator goes on standing in for the other part', async () => {
      const rig = await withHook(ONE, { mgr: [['m_a', 'deptA']] });
      await rig.post('unrelated', 'm_c', 'coB');
      await rig.insert('sys_user_permission_set', { user_id: 'm_c', permission_set: 'organization_admin' });
      await rig.deal('d1', 'coB');
      await rig.engine.update('crm_deal', { id: 'd1', owner: 'u_named' }, SYS);
      const request = await rig.open('d1', 'coB', [...POSITION('mgr', 'line'), { type: 'user', value: 'u_named', group: 'legal' }], {
        ...NAMED, behavior: 'per_group', excludeUsersInFields: ['owner'],
      });
      expect([...request.pending_approvers].sort()).toEqual(['m_a', 'm_c', 'u_boss']);
      await rig.post('mgr', 'u_boss', 'coB');
      await makeSecond(rig);
      const now = await rig.stored(request.id);
      expect(now.slate).toEqual(['m_c', 'u_boss']);
      expect(now.cfg).toMatchObject({ __approverGroups: { u_boss: ['line'], m_c: ['legal'] }, __handingOn: ['m_c'], __standIns: ['m_c'] });
      expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, boss)).finalized).toBe(false);
      const second = { ...as('m_c'), permissions: ['organization_admin'] };
      await expect(rig.svc.decide(request.id, { decision: 'approve' } as any, second)).rejects.toThrow(/^FORBIDDEN/);
      await rig.svc.reassign(request.id, { actorId: 'm_c', to: 'u_hand' } as any, second);
      expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('u_hand'))).request.status).toBe('approved');
    });

    it('⭐ a part the look-up empties is not filled by an administrator who decides another', async () => {
      const rig = await withHook(ONE, { mgr: [['m_a', 'deptA'], ['m_b', 'coB']] });
      await rig.deal('d1', 'coB');
      await rig.engine.update('crm_deal', { id: 'd1', owner: 'm_b' }, SYS);
      const request = await rig.open('d1', 'coB', [...POSITION('mgr', 'line'), { type: 'user', value: 'u_boss', group: 'legal' }], {
        ...NAMED, behavior: 'per_group', excludeUsersInFields: ['owner'],
      });
      expect([...request.pending_approvers].sort()).toEqual(['m_a', 'u_boss']);
      await makeSecond(rig);
      const now = await rig.stored(request.id);
      expect(now.slate).toEqual(['u_boss']);
      expect(now.cfg.__approverGroups).toEqual({ u_boss: ['legal'] });
      expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, boss)).finalized).toBe(false);
      await rig.svc.reassign(request.id, { actorId: 'u_boss', to: 'u_hand' } as any, boss);
      expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('u_hand'))).request.status).toBe('approved');
    });

    it('⭐ one the look-up leaves with nobody goes to the administrators to hand on, and not to decide', async () => {
      const rig = await withHook(ONE, { mgr: [['m_a', 'deptA']] });
      const request = await rig.open('d1', 'coB', POSITION('mgr'), NAMED);
      expect(request.pending_approvers).toEqual(['m_a']);
      await makeSecond(rig);
      expect((await rig.stored(request.id)).slate).toContain('u_boss');
      expect(rig.emits.filter((e) => e.audience.includes('u_boss')).map((e) => e.payload.title)).toEqual(['Choose an approver']);
      await expect(rig.svc.decide(request.id, { decision: 'approve' } as any, boss)).rejects.toThrow(/^FORBIDDEN/);
      await rig.svc.reassign(request.id, { actorId: 'u_boss', to: 'u_named' } as any, boss);
      expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('u_named'))).request.status).toBe('approved');
    });
  });

  it('a request that cannot be looked up keeps its slate, is reported at error and is tried again; the unit is saved', async () => {
    const rig = await withHook(ONE, both);
    const request = await rig.open('d1', 'coB', POSITION('mgr'));
    const failing = failReadsOf(rig, 'sys_user_position');
    await makeSecond(rig);
    failing.mockRestore();
    expect((await rig.engine.findOne('sys_business_unit', { where: { id: 'coA' }, ...SYS }) as any).kind).toBe('company');
    expect((await rig.stored(request.id)).slate).toEqual(['m_a', 'm_b']);
    expect(rig.errors).toHaveLength(1);
    expect(await rig.lookUp()).toEqual({ resolved: 1, changed: 1, failed: 0 });
    expect((await rig.stored(request.id)).slate).toEqual(['m_b']);
  });
});

// Only the `group` posture opens a step on such an entry, and a deployment can no
// longer ask for it: what is left are requests opened before.
// [#46497] `u_named` and `m_a` are colleagues; the deal's `owner` may not approve it.
describe('a second look-up of a step that keeps people named by the record from approving', () => {
  const KEEPS_OUT = { excludeUsersInFields: ['owner'] };
  const LINE_AND_LEGAL = [...POSITION('mgr', 'line'), { type: 'user', value: 'u_named', group: 'legal' }];
  const openedFor = async (
    owner: string, posts: Parameters<typeof boot>[1], approvers: any[], extra: Record<string, unknown>,
  ) => {
    const rig = await boot(ONE, posts);
    bindCompanyStructureHook(rig.engine as any, rig.lookUp);
    await rig.deal('d1', 'coB');
    await rig.engine.update('crm_deal', { id: 'd1', owner }, SYS);
    const request = await rig.open('d1', 'coB', approvers, { ...KEEPS_OUT, ...extra });
    const makeSecond = () => rig.engine.update('sys_business_unit', { id: 'coA', kind: 'company' }, SYS);
    return { rig, request, makeSecond };
  };

  it('⭐ does not ask them, though the position leads to them alone now: the administrators decide for their group', async () => {
    const { rig, request, makeSecond } = await openedFor(
      'm_b', { mgr: [['m_a', 'deptA'], ['m_b', 'coB']] }, LINE_AND_LEGAL, { behavior: 'per_group' },
    );
    expect((await rig.stored(request.id)).slate).toEqual(['m_a', 'u_named']);
    await makeSecond();
    const now = await rig.stored(request.id);
    expect(rig.errors).toEqual([]);
    expect(now.slate).toEqual(['u_boss', 'u_named']);
    expect(now.cfg.__approverGroups).toEqual({ u_boss: ['line'], u_named: ['legal'] });
    expect(now.cfg.__approvalsAsked).toEqual({ groups: { line: 1 } });
    expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('u_named'))).finalized).toBe(false);
    expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('u_boss'))).request.status).toBe('approved');
  });

  it('⭐ leaves whoever stands in for them where they are', async () => {
    const { rig, request, makeSecond } = await openedFor('m_b', { mgr: [['m_b', 'coB']] }, LINE_AND_LEGAL, { behavior: 'per_group' });
    const before = await rig.stored(request.id);
    expect(before.slate).toEqual(['u_boss', 'u_named']);
    await makeSecond();
    const now = await rig.stored(request.id);
    expect(rig.errors).toEqual([]);
    expect(now.slate).toEqual(before.slate);
    expect(now.cfg.__approverGroups).toEqual(before.cfg.__approverGroups);
    expect(now.cfg.__standIns).toEqual(['u_boss']);
  });

  it('⭐ goes on asking for two approvals when it takes one of the two people left off', async () => {
    const { rig, request, makeSecond } = await openedFor(
      'm_b', { mgr: [['m_a', 'deptA'], ['m_b', 'coB']] }, LINE_AND_LEGAL, { behavior: 'quorum', minApprovals: 2 },
    );
    expect((await rig.stored(request.id)).slate).toEqual(['m_a', 'u_named']);
    await makeSecond();
    expect(rig.errors).toEqual([]);
    expect((await rig.stored(request.id)).slate).toEqual(['u_boss', 'u_named']);
    expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('u_named'))).finalized).toBe(false);
    expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('u_boss'))).request.status).toBe('approved');
  });

  // The position leads nobody to the record once the second company counts, so the step goes one route on.
  const LEFT_BEHIND = { mgr: [['m_a', 'deptA']], clerk: [['m_b', 'coB']] } as Parameters<typeof boot>[1];

  it('⭐ two approvals of a fallback of two stay two: the administrators are asked for the one left off', async () => {
    const { rig, request, makeSecond } = await openedFor('m_b', LEFT_BEHIND, POSITION('mgr'), {
      behavior: 'quorum', minApprovals: 2, onEmptyApprovers: 'fallback',
      fallbackApprovers: [{ type: 'user', value: 'm_b' }, { type: 'user', value: 'u_named' }],
    });
    expect((await rig.stored(request.id)).slate).toEqual(['m_a']);
    await makeSecond();
    const now = await rig.stored(request.id);
    expect(rig.errors).toEqual([]);
    expect(now.slate).toEqual(['u_boss', 'u_named']);
    expect(now.cfg.__approvalsAsked).toEqual({ total: 2 });
    expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('u_named'))).finalized).toBe(false);
    expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('u_boss'))).request.status).toBe('approved');
  });

  it('⭐ a fallback group with nobody else in it is filled by the administrators', async () => {
    const { rig, request, makeSecond } = await openedFor('m_b', LEFT_BEHIND, POSITION('mgr'), {
      behavior: 'per_group', onEmptyApprovers: 'fallback',
      fallbackApprovers: [{ type: 'user', value: 'm_b', group: 'line' }, { type: 'user', value: 'u_named', group: 'legal' }],
    });
    await makeSecond();
    const now = await rig.stored(request.id);
    expect(rig.errors).toEqual([]);
    expect(now.cfg.__approverGroups).toEqual({ u_named: ['legal'], u_boss: ['line'] });
    expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('u_named'))).finalized).toBe(false);
    expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('u_boss'))).request.status).toBe('approved');
  });

  it('⭐ …also where the step opened on its fallback and the position there leads to nobody else now', async () => {
    const { rig, request, makeSecond } = await openedFor('m_b', { mgr: [['m_a', 'deptA'], ['m_b', 'coB']] }, POSITION('unstaffed'), {
      behavior: 'per_group', onEmptyApprovers: 'fallback', fallbackApprovers: LINE_AND_LEGAL,
    });
    expect((await rig.stored(request.id)).slate).toEqual(['m_a', 'u_named']);
    await makeSecond();
    const now = await rig.stored(request.id);
    expect(rig.errors).toEqual([]);
    expect(now.cfg.__approverGroups).toEqual({ u_named: ['legal'], u_boss: ['line'] });
    expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('u_named'))).finalized).toBe(false);
  });

  it('⭐ two approvals of two administrators: the place stays open, and the timeline says so', async () => {
    const { rig, request, makeSecond } = await openedFor('m_b', LEFT_BEHIND, POSITION('mgr'), { behavior: 'quorum', minApprovals: 2 });
    await rig.insert('sys_user_permission_set', { user_id: 'm_b', permission_set: 'organization_admin' });
    await makeSecond();
    const now = await rig.stored(request.id);
    expect(rig.errors).toEqual([]);
    expect(now.slate).toEqual(['u_boss']);
    expect((await rig.actions(request.id, 'comment')).at(-1)?.comment).toMatch(/The step asks for more approvals than the people left on it can give\.$/);
    expect((await rig.svc.decide(request.id, { decision: 'approve' } as any, as('u_boss'))).finalized).toBe(false);
  });

  it('keeps the slate of a request that does not say who they are, and reports it', async () => {
    const { rig, request, makeSecond } = await openedFor(
      'm_b', { mgr: [['m_a', 'deptA'], ['m_b', 'coB']] }, POSITION('mgr'), { behavior: 'unanimous' },
    );
    await (rig.engine as any).getDriverForObject('sys_approval_request')
      .update('sys_approval_request', request.id, { prior_values_json: null });
    await makeSecond();
    expect((await rig.stored(request.id)).slate).toEqual(['m_a']);
    expect(rig.errors.length).toBeGreaterThan(0);
  });
});

describe('a request opened while an entry could name another organization', () => {
  const approve = { decision: 'approve' } as any;
  const NAMED = { type: 'user', value: 'u_named' };
  const GROUPS = (organization = '$root', value = 'mgr') => ({ type: 'position', value, organization });
  const inA = as('m_a', ['mgr']);
  const inB = as('m_b', ['mgr']);

  it('⭐ the slot it leaves is every holder\'s: listed, counted and decided as with one company', async () => {
    const rig = await boot(GROUP, { mgr: [['m_a', 'deptA'], ['m_b', 'coB'], ['m_top', 'grp']], only_a: [['m_a', 'deptA']] });
    const finds = vi.spyOn((rig.engine as any).getDriverForObject('crm_deal'), 'find');
    const counted = async () => {
      finds.mockClear();
      const count = await rig.svc.countRequests({ status: 'pending', approverId: ['m_a', 'position:mgr'] }, inA);
      return { count, reads: finds.mock.calls.length };
    };
    const cases: Array<[string, any[], Record<string, unknown>?]> = [
      ['slug', [NAMED, GROUPS('group')]],
      ['symbol', [NAMED, GROUPS()]],
      ['expression', [NAMED, { type: 'expression', value: "['mgr']", resolveAs: 'position', organization: '$parent' }]],
      ['fallback', POSITION('nobody'), { onEmptyApprovers: 'fallback', fallbackApprovers: [NAMED, GROUPS()] }],
      // Its own organization's entry asks B's manager; the slot is the other entry's.
      ['beside its own', [...POSITION('mgr'), GROUPS()]],
    ];
    const ids: string[] = [];
    let one: Awaited<ReturnType<typeof counted>> | undefined;
    for (const [key, approvers, extra] of cases) {
      const request = await rig.openBefore(key, 'coB', approvers, extra);
      ids.push(request.id);
      expect((await rig.stored(request.id)).slate, key).toEqual(['position:mgr', key === 'beside its own' ? 'm_b' : 'u_named'].sort());
      one ??= (await counted(), await counted());
    }
    rig.tenancy.posture = 'isolated';
    expect(await rig.seen(inA)).toEqual([...ids].sort());
    // …for the reads one request takes: the pages, not the requests.
    expect(await counted()).toEqual({ count: ids.length, reads: one!.reads });

    await rig.svc.comment(ids[0]!, { comment: 'seen' } as any, inA);
    await rig.svc.reassign(ids[1]!, { to: 'u_hand' } as any, inA);
    expect((await rig.stored(ids[1]!)).slate).toEqual(['u_hand', 'u_named']);
    for (const id of [ids[0]!, ...ids.slice(2)]) {
      expect((await rig.svc.getRequest(id, inA) as any).viewer.can_act).toBe(true);
      expect((await rig.svc.decide(id, approve, inA)).request.status).toBe('approved');
      expect(await rig.actions(id, 'approve')).toMatchObject([{ actor_id: 'm_a', acted_as: 'position:mgr' }]);
      expect(await rig.svc.getRequest(id, as('m_top', ['mgr']))).not.toBeNull();
    }

    // The organization named by its own slug is no other one: the record's company decides.
    rig.tenancy.posture = 'group';
    const own = await rig.openBefore('own', 'coB', [NAMED, GROUPS('plant', 'only_a')]);
    expect((await rig.stored(own.id)).slate).toEqual(['position:only_a', 'u_named']);
    expect(await rig.svc.getRequest(own.id, as('m_a', ['only_a']))).toBeNull();
  });

  it('a slot handed to the position by hand goes by the record\'s company, on such a step too', async () => {
    const rig = await boot(GROUP, { mgr: [['m_a', 'deptA'], ['m_b', 'coB']] });
    await rig.insert('sys_user_position', { user_id: 'u_named', position: 'mgr', organization_id: 'org_g' });
    const request = await rig.openBefore('d1', 'coB', [GROUPS()]);
    expect((await rig.stored(request.id)).slate).toEqual(['u_named']);
    await rig.svc.reassign(request.id, { to: 'position:mgr' } as any, as('u_named'));
    expect(await rig.seen(inA)).toEqual([]);
    await expect(rig.svc.decide(request.id, approve, inA)).rejects.toThrow(/^(FORBIDDEN|REQUEST_NOT_FOUND)/);
    expect(await rig.seen(inB)).toEqual([request.id]);
    expect((await rig.svc.decide(request.id, approve, inB)).request.status).toBe('approved');
  });

  it('⭐ the second company takes off nobody it asked, and leaves the slot it left', async () => {
    const rig = await boot(ONE, { mgr: [['m_a', 'deptA'], ['m_b', 'coB']], only_a: [['a_only', 'deptA']] });
    const post: any = await rig.insert('sys_user_position', { user_id: 'u_named', position: 'mgr', organization_id: 'org_g' });
    const only = await rig.openBefore('d1', 'coB', [GROUPS()]);
    // Both entries name the position: the group a slot counts for says which asked, where one is stored.
    const both = await rig.openBefore('d2', 'coB', [...POSITION('mgr'), GROUPS()], { behavior: 'unanimous' });
    const untold = await rig.openBefore('d5', 'coB', [...POSITION('mgr'), GROUPS()]);
    const slot = await rig.openBefore('d3', 'coB', [...POSITION('only_a'), GROUPS('$root', 'dir')]);
    await rig.post('dir', 'm_a', 'deptA');
    // A person asked for both positions stays, by the one of the group.
    await rig.insert('sys_user_position', { user_id: 'a_only', position: 'cfo', organization_id: 'org_g' });
    const two = await rig.openBefore('d4', 'coB', [...POSITION('only_a'), GROUPS('$root', 'cfo')]);
    // They stay with the request they were asked on, their post in the group lost since.
    await rig.engine.delete('sys_user_position', { where: { id: post.id }, ...SYS } as any);
    rig.tenancy.posture = 'isolated';
    await rig.engine.update('sys_business_unit', { id: 'coA', kind: 'company' }, SYS);
    expect(await rig.lookUp()).toEqual({ resolved: 4, changed: 3, failed: 1 });
    expect(rig.warns.map(([, meta]) => meta).filter((meta) => meta?.request)).toMatchObject([{ request: untold.id, approvers: ['u_named'] }]);
    expect((await rig.stored(only.id)).slate).toEqual(['u_named']);
    for (const { id } of [both, untold]) expect((await rig.stored(id)).slate).toEqual(['m_b', 'u_named']);
    expect(new Set((await rig.stored(two.id)).slate)).toEqual(new Set(['a_only']));
    // Nobody is left of its own organization's entry: the administrators, beside the slot.
    expect((await rig.stored(slot.id)).slate).toEqual(['position:dir', 'u_boss']);
    expect((await rig.svc.decide(slot.id, approve, as('m_a', ['dir']))).request.status).toBe('approved');
  });
});
