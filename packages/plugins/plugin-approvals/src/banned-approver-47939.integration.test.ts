// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47939] A person whose ban is in force is not resolved as an approver.
 *
 * They cannot sign in, so a slot of theirs waits for good. Every way an
 * approver entry reaches a person is driven here through the real
 * `ApprovalService` on a real `ObjectQL` over `SqlDriver`, with the same entry
 * naming a person who is not banned as the control.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { bindSecurityCatalogReader, type SecurityCatalogEntry } from '@objectstack/core';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { relaxTenantColumns } from './pre-18-tenant-column.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const ORG = 'org_a';
const NOW = Date.parse('2026-10-11T09:00:00.000Z');
const as = (userId: string, permissions: string[] = []) => ({ userId, tenantId: ORG, positions: [], permissions }) as any;
const OWNER = as('u_owner', ['organization_admin']);

/** `id`, then the manager, then the ban: `true` for good, or the instant it ends. */
const PEOPLE: Array<[string, string | null, (true | string)?]> = [
  ['u_owner', null],
  ['u_admin_gone', null, true],
  ['u_gone', null, true],
  ['u_away', null, true],
  ['u_back', null, '2020-01-01T00:00:00.000Z'],
  ['u_boss', null],
  ['u_cover', null],
  ['u_later', null],
  ['u_elsewhere', null, true],
  ['u_abroad', null],
  ['u_out', null],
  ['u_out_elsewhere', null],
  ['u_out_abroad', null],
  ['u_sub', 'u_gone'],
  ['u_sub_elsewhere', 'u_elsewhere'],
  ['u_sub_abroad', 'u_abroad'],
  ['u_sub_away', 'u_away'],
  ['u_sub_back', 'u_back'],
  ['u_sub_boss', 'u_boss'],
  ['u_sub_none', null],
];

const field = (name: string, type = 'text') => ({ name, label: name, type });
const objectDef = (name: string, fields: Array<string | [string, string]>) => ({
  name,
  label: name,
  fields: Object.fromEntries([
    ['id', { ...field('id'), primaryKey: true }],
    ...fields.map((f) => (typeof f === 'string' ? [f, field(f)] : [f[0], field(f[0], f[1])])),
  ]),
});

async function packageObjects(): Promise<any[]> {
  let manifest: any;
  await new ApprovalsServicePlugin().init({
    getService: (name: string) => {
      if (name === 'manifest') return { register: (m: any) => { manifest = m; } };
      throw new Error(`no service '${name}'`);
    },
    logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
  } as any);
  return manifest.objects;
}

describe('[#47939] a banned person is not resolved as an approver', () => {
  let engine: ObjectQL;
  let svc: ApprovalService;
  let count = 0;

  const open = async (approvers: any[], extra: Record<string, unknown> = {}, owner = 'u_sub'): Promise<any> => {
    const id = `D_${count += 1}`;
    const record = { id, title: id, owner_id: owner, picked: 'u_gone,u_boss' };
    await engine.insert('crm_deal', record, { context: SYSTEM } as any);
    return svc.openNodeRequest({
      object: 'crm_deal', recordId: id, runId: `run_${id}`, nodeId: 'review', flowName: 'deal_review',
      config: { approvers, behavior: 'first_response', ...extra } as any,
      submitterId: owner, record, organizationId: ORG,
    }, as(owner));
  };
  const slate = async (...args: Parameters<typeof open>) => [...(await open(...args)).pending_approvers].sort();
  const MANAGER = [{ type: 'manager' }];
  const TO_COVER = { onEmptyApprovers: 'fallback', fallbackApprovers: [{ type: 'user', value: 'u_cover' }] };

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    for (const def of [
      objectDef('sys_user', ['name', 'email', 'manager_id', ['banned', 'boolean'], ['ban_expires', 'datetime']]),
      objectDef('sys_member', ['user_id', 'organization_id', 'role']),
      objectDef('sys_team', ['name', 'organization_id']),
      objectDef('sys_team_member', ['team_id', 'user_id']),
      objectDef('sys_business_unit', ['name', 'kind', 'parent_business_unit_id', 'organization_id', ['active', 'boolean']]),
      objectDef('sys_business_unit_member', ['business_unit_id', 'user_id', 'organization_id']),
      objectDef('sys_user_position', ['user_id', 'position', 'organization_id']),
      objectDef('sys_user_permission_set', ['user_id', 'permission_set', 'organization_id']),
      objectDef('crm_deal', ['title', 'owner_id', 'picked']),
      ...(await packageObjects()),
    ]) engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    await engine.syncSchemas();
    await relaxTenantColumns(engine, ['sys_user', 'sys_team_member', 'crm_deal']);
    const entry = (name: string): SecurityCatalogEntry => ({ type: 'permission', name, definition: { name }, source: 'registry' });
    bindSecurityCatalogReader(engine, {
      resolve: async (type, name) => (type === 'permission' && name === 'organization_admin' ? entry(name) : undefined),
      list: async (type) => (type === 'permission' ? [entry('organization_admin')] : []),
    });
    const put = (object: string, row: Record<string, unknown>) => engine.insert(object, row, { context: SYSTEM } as any);
    for (const [id, manager_id, ban] of PEOPLE) {
      await put('sys_user', {
        id, name: id, email: `${id}@example.com`, manager_id,
        banned: ban !== undefined, ban_expires: typeof ban === 'string' ? ban : null,
      });
      await put('sys_member', { id: `m_${id}`, user_id: id, organization_id: id === 'u_elsewhere' || id === 'u_abroad' ? 'org_b' : ORG, role: id === 'u_owner' || id === 'u_admin_gone' ? 'owner' : id === 'u_gone' || id === 'u_boss' ? 'admin' : 'member' });
    }
    for (const id of ['u_owner', 'u_admin_gone']) {
      await put('sys_user_permission_set', { id: `g_${id}`, user_id: id, permission_set: 'organization_admin', organization_id: ORG });
    }
    await put('sys_business_unit', { id: 'bu_mixed', name: 'mixed', organization_id: ORG, active: true });
    for (const user of ['u_gone', 'u_boss']) {
      await put('sys_business_unit_member', { id: `bu_mixed_${user}`, business_unit_id: 'bu_mixed', user_id: user, organization_id: ORG });
    }
    await put('sys_team', { id: 't_mixed', name: 'mixed', organization_id: ORG });
    await put('sys_team', { id: 't_gone', name: 'gone', organization_id: ORG });
    await put('sys_team', { id: 't_abroad', name: 'abroad', organization_id: ORG });
    for (const [team, user] of [['t_abroad', 'u_elsewhere'], ['t_abroad', 'u_abroad'], ['t_mixed', 'u_gone'], ['t_mixed', 'u_boss'], ['t_gone', 'u_gone']]) {
      await put('sys_team_member', { id: `${team}_${user}`, team_id: team, user_id: user });
    }
    for (const [position, user] of [['mixed', 'u_gone'], ['mixed', 'u_boss'], ['gone', 'u_gone']]) {
      await put('sys_user_position', { id: `${position}_${user}`, position, user_id: user, organization_id: ORG });
    }
    for (const [from, to] of [['u_away', 'u_cover'], ['u_out', 'u_gone'], ['u_out_elsewhere', 'u_elsewhere'], ['u_out_abroad', 'u_abroad']]) {
      await put('sys_approval_delegation', {
        id: `del_${from}`, delegator_id: from, delegate_id: to, organization_id: ORG,
        valid_from: '2026-10-01T00:00:00.000Z', valid_until: '2026-11-01T00:00:00.000Z',
      });
    }
    svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(NOW + count) },
      logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} } as any,
      ownershipQueues: () => ({ expandMembers: async (name: string) => (name === 'mixed' ? ['u_gone', 'u_boss'] : []) }) as any,
    });
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('a banned manager: the request goes where it goes when there is no manager', async () => {
    expect(await slate(MANAGER, TO_COVER, 'u_sub_none')).toEqual(['u_cover']);
    expect(await slate(MANAGER, TO_COVER)).toEqual(['u_cover']);
    expect(await slate(MANAGER, TO_COVER, 'u_sub_boss')).toEqual(['u_boss']);
  });

  it('a ban that has run out is no ban', async () => {
    expect(await slate(MANAGER, TO_COVER, 'u_sub_back')).toEqual(['u_back']);
  });

  it('a delegate set for an absence still gets the request of a banned manager', async () => {
    expect(await slate(MANAGER, {}, 'u_sub_away')).toEqual(['u_cover']);
  });

  it('a delegation to a banned person leaves the slot with whoever made it', async () => {
    expect(await slate([{ type: 'user', value: 'u_out' }])).toEqual(['u_out']);
  });

  it.each([
    ['user', [{ type: 'user', value: 'u_gone' }, { type: 'user', value: 'u_boss' }]],
    ['user, by email', [{ type: 'user', value: 'u_gone@example.com' }, { type: 'user', value: 'u_boss' }]],
    ['field', [{ type: 'field', value: 'picked' }]],
    ['expression', [{ type: 'expression', value: 'current.picked' }]],
    ['team', [{ type: 'team', value: 't_mixed' }]],
    ['position', [{ type: 'position', value: 'mixed' }]],
    ['department', [{ type: 'department', value: 'bu_mixed' }]],
    ['queue', [{ type: 'queue', value: 'mixed' }]],
    ['org_membership_level', [{ type: 'org_membership_level', value: 'admin' }]],
  ])('%s: the others named are asked, the banned person is not', async (_type, approvers) => {
    expect(await slate(approvers)).toEqual(['u_boss']);
  });

  it.each([['team', 't_gone'], ['position', 'gone']])('a %s only a banned person is in takes the onEmptyApprovers route', async (type, value) => {
    expect(await slate([{ type, value }], TO_COVER)).toEqual(['u_cover']);
  });

  it('a banned administrator is not on the slate a rescue opens on', async () => {
    expect(await slate([{ type: 'position', value: 'nobody' }])).toEqual(['u_owner']);
  });

  it('a request is not handed to a banned person', async () => {
    const row = await open([{ type: 'user', value: 'u_boss' }]);
    await expect(svc.reassign(row.id, { actorId: 'u_owner', to: 'u_gone' }, OWNER)).rejects.toThrow(/^VALIDATION_FAILED/);
    const { request } = await svc.reassign(row.id, { actorId: 'u_owner', to: 'u_cover' }, OWNER);
    expect(request.pending_approvers).toEqual(['u_cover']);
  });

  const TWO = [{ type: 'user', value: 'u_gone' }, { type: 'user', value: 'u_boss' }];
  const decide = (id: string, actorId: string) => svc.decideNode(id, { decision: 'approve', actorId }, as(actorId));

  it.each([
    ['unanimous', { behavior: 'unanimous' }],
    ['a quorum larger than who is left', { behavior: 'quorum', minApprovals: 2 }],
    ['a group asked for more than who is left', { behavior: 'per_group', minApprovals: 2 }],
  ])('%s: the people who are left can complete the step', async (_name, step) => {
    const row = await open([{ type: 'team', value: 't_mixed' }], step);
    expect(row.pending_approvers).toEqual(['u_boss']);
    expect((await decide(row.id, 'u_boss')).finalized).toBe(true);
    const named = await open(TWO, step);
    expect((await decide(named.id, 'u_boss')).finalized).toBe(true);
  });

  it('a group of only banned people beside others is the slot of an unstaffed group: an administrator can hand it on', async () => {
    const row = await open([{ type: 'team', value: 't_gone' }, { type: 'user', value: 'u_boss' }], { behavior: 'unanimous' });
    expect([...row.pending_approvers].sort()).toEqual(['team:t_gone', 'u_boss']);
    expect((await decide(row.id, 'u_boss')).finalized).toBe(false);
    await svc.reassign(row.id, { actorId: 'u_owner', from: 'team:t_gone', to: 'u_cover' }, OWNER);
    expect((await decide(row.id, 'u_cover')).finalized).toBe(true);
  });

  it('a refused hand-over says why, and tells nothing of a ban in another organization', async () => {
    const row = await open([{ type: 'user', value: 'u_boss' }]);
    const refused = (to: string) => svc.reassign(row.id, { actorId: 'u_owner', to }, OWNER);
    await expect(refused('u_gone')).rejects.toThrow(/account is banned.*Choose someone else, or end the ban first/);
    await expect(refused('U_Gone@example.com')).rejects.toThrow(/account is banned/);
    await expect(refused('position:gone')).rejects.toThrow(/not counting anyone whose account is banned/);
    await expect(refused('u_elsewhere')).rejects.toThrow(/names no user in this request's organization/);
  });

  it('a decision output may not name a banned person', async () => {
    const row = await open([{ type: 'user', value: 'u_boss' }], { decisionOutputs: [{ key: 'next', type: 'user' }] });
    const answer = (next: string) => svc.decideNode(row.id, { decision: 'approve', actorId: 'u_boss', outputs: { next } }, as('u_boss'));
    await expect(answer('u_gone')).rejects.toThrow(/'u_gone' names a user whose account is banned/);
    expect((await answer('u_cover')).finalized).toBe(true);
  });

  const OUTSIDERS = ['u_elsewhere', 'u_abroad'];
  /** Run `act` while every read `fails` picks is down. */
  const whileDown = async (fails: (object: string, query: any) => boolean, act: () => Promise<void>) => {
    const real = engine.find.bind(engine);
    engine.find = (async (object: string, query: any) => {
      if (fails(object, query)) throw new Error('store is down');
      return real(object, query);
    }) as any;
    try { await act(); } finally { engine.find = real as any; }
  };
  const answerNext = async (next: string) => {
    const row = await open([{ type: 'user', value: 'u_boss' }], { decisionOutputs: [{ key: 'next', type: 'user' }] });
    return () => svc.decideNode(row.id, { decision: 'approve', actorId: 'u_boss', outputs: { next } }, as('u_boss'));
  };

  it.each(OUTSIDERS)('a decision output is judged on the members of the request\'s organization (%s)', async (next) => {
    expect((await (await answerNext(next))()).finalized).toBe(true);
  });

  it.each(['u_gone', 'u_cover', ...OUTSIDERS])('a decision output is refused as unchecked when a read behind the check fails (%s)', async (next) => {
    const answer = await answerNext(next);
    const unchecked = /^INVALID_STATE: .*could not be checked as a/;
    await whileDown((object, query) => object === 'sys_member' && query?.where?.user_id === next, () => expect(answer()).rejects.toThrow(unchecked));
    await whileDown((object, query) => object === 'sys_user' && query?.where?.id === next, () => expect(answer()).rejects.toThrow(unchecked));
  });

  it.each([...OUTSIDERS, 'u_gone'])('a hand-over whose memberships cannot be read is not judged by them (%s)', async (to) => {
    const row = await open([{ type: 'user', value: 'u_boss' }]);
    await whileDown((object, query) => object === 'sys_member' && query?.where?.user_id === to, async () => {
      const { request } = await svc.reassign(row.id, { actorId: 'u_owner', to }, OWNER);
      expect(request.pending_approvers).toEqual([to]);
    });
  });

  it.each(['u_gone', 'gone'])('an escalation to %s keeps the approvers', async (escalateTo) => {
    const row = await open([{ type: 'user', value: 'u_boss' }], { escalation: { timeoutHours: 1, action: 'reassign', escalateTo } });
    await engine.update('sys_approval_request', { id: row.id, created_at: '2026-10-01T00:00:00.000Z' }, { context: SYSTEM } as any);
    await svc.runEscalations();
    expect((await svc.getRequest(row.id, OWNER))?.pending_approvers).toEqual(['u_boss']);
    const acts: any[] = await engine.find('sys_approval_action', { where: { request_id: row.id, action: 'escalate' }, context: SYSTEM });
    expect(acts).toHaveLength(1);
  });

  const membershipsDown = (object: string) => object === 'sys_member';

  it.each(['elsewhere', 'abroad'])('a step that opens while the memberships cannot be read keeps the people its entries name (%s)', async (who) => {
    const person = `u_${who}`;
    await whileDown(membershipsDown, async () => {
      expect(await slate([{ type: 'user', value: person }], TO_COVER)).toEqual([person]);
      expect(await slate([{ type: 'user', value: `${person}@example.com` }], TO_COVER)).toEqual([`${person}@example.com`]);
      expect(await slate([{ type: 'expression', value: `'${person}'` }], TO_COVER)).toEqual([person]);
      expect(await slate([{ type: 'user', value: `u_out_${who}` }], TO_COVER)).toEqual([person]);
      expect(await slate([{ type: 'team', value: 't_abroad' }], TO_COVER)).toEqual(['u_abroad', 'u_elsewhere']);
      expect(await slate([{ type: 'field', value: 'owner_id' }], TO_COVER, person)).toEqual([person]);
    });
  });

  it('a manager keeps the slot while the memberships cannot be read', async () => {
    await whileDown(membershipsDown, async () => {
      expect(await slate(MANAGER, TO_COVER, 'u_sub_elsewhere')).toEqual(['u_elsewhere']);
      expect(await slate(MANAGER, TO_COVER, 'u_sub_abroad')).toEqual(['u_abroad']);
    });
  });

  it('an escalation whose memberships cannot be read hands the request on', async () => {
    const row = await open([{ type: 'user', value: 'u_boss' }], { escalation: { timeoutHours: 1, action: 'reassign', escalateTo: 'u_gone' } });
    await engine.update('sys_approval_request', { id: row.id, created_at: '2026-10-01T00:00:00.000Z' }, { context: SYSTEM } as any);
    await whileDown((object, query) => object === 'sys_member' && query?.where?.user_id === 'u_gone', async () => { await svc.runEscalations(); });
    expect((await svc.getRequest(row.id, OWNER))?.pending_approvers).toEqual(['u_gone']);
  });

  it('a request that is already open keeps its approver when they are banned', async () => {
    const row = await open([{ type: 'user', value: 'u_later' }, { type: 'user', value: 'u_boss' }], { behavior: 'unanimous' });
    await engine.update('sys_user', { id: 'u_later', banned: true }, { context: SYSTEM } as any);
    await decide(row.id, 'u_boss');
    expect((await svc.getRequest(row.id, OWNER))?.pending_approvers).toEqual(['u_later']);
  });

  it('a ban that cannot be read keeps the slate', async () => {
    const real = engine.find.bind(engine);
    engine.find = (async (object: string, query: any) => {
      if (object === 'sys_user' && query?.fields?.includes('banned')) throw new Error('store is down');
      return real(object, query);
    }) as any;
    try {
      expect(await slate([{ type: 'team', value: 't_mixed' }])).toEqual(['u_boss', 'u_gone']);
      expect(await slate([{ type: 'user', value: 'u_gone' }])).toEqual(['u_gone']);
    } finally { engine.find = real as any; }
  });
});
