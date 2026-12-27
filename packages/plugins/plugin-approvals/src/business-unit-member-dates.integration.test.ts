// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `department` approver asks the people whose unit membership is within its
 * dates when the step opens: one that ended or has not begun is not asked, as
 * if its row were deleted. A department left with nobody answers what an
 * unstaffed one does, and a request already opened stays with its approver.
 *
 * Driven through the real `ApprovalService` on a real `ObjectQL` over
 * `SqlDriver`, carrying the shipped `SysBusinessUnit` and
 * `SysBusinessUnitMember`.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysBusinessUnit, SysBusinessUnitMember } from '@objectstack/platform-objects/identity';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization, installMemberships } from './default-organization.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const START = Date.parse('2026-03-02T08:00:00.000Z');
const DAY = 86_400_000;
const at = (delta: number) => new Date(START + delta).toISOString();
const as = (userId: string) => ({ userId, tenantId: DEFAULT_ORGANIZATION_ID, positions: [], permissions: [] }) as any;

const text = (name: string) => ({ name, label: name, type: 'text' as const });
const OBJECTS = [
  { name: 'sys_user', label: 'User', fields: { id: { ...text('id'), primaryKey: true }, name: text('name'), email: text('email') } },
  { name: 'bmd_order', label: 'Order', nameField: 'name', fields: { id: { ...text('id'), primaryKey: true }, name: text('name') } },
];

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

describe('a department approver counts memberships within their dates', () => {
  let engine: ObjectQL;
  let svc: ApprovalService;
  let now = START;
  let opened = 0;

  const member = (userId: string, unit: string, dates: Record<string, unknown> = {}) =>
    engine.getDriverForObject('sys_business_unit_member')!.create('sys_business_unit_member', {
      id: `m_${userId}`, user_id: userId, business_unit_id: unit, organization_id: DEFAULT_ORGANIZATION_ID, ...dates,
    });
  const open = async (unit = 'bu_top', extra: Record<string, unknown> = {}): Promise<any> => {
    const id = `ord_${++opened}`;
    await engine.insert('bmd_order', { id, name: id }, { context: SYSTEM } as any);
    return svc.openNodeRequest({
      object: 'bmd_order', recordId: id, runId: `run_${id}`, nodeId: 'gate', flowName: 'order_approval',
      config: { approvers: [{ type: 'department', value: unit }], behavior: 'first_response', lockRecord: false, ...extra } as any,
      submitterId: 'u_filer', record: { id, name: id },
    }, as('u_filer'));
  };
  const slateOf = (request: any): string[] => [...(request.pending_approvers ?? [])].sort();

  beforeEach(async () => {
    now = START;
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await engine.init();
    for (const def of [...OBJECTS, SysBusinessUnit, SysBusinessUnitMember, ...(await packageObjects())]) {
      engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    }
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    const people = ['u_filer', 'u_open', 'u_current', 'u_ended', 'u_future', 'u_below', 'u_below_ended'];
    for (const id of people) await engine.insert('sys_user', { id, name: id, email: `${id}@example.com` }, { context: SYSTEM } as any);
    await installMemberships(engine, people);
    for (const [id, parent] of [['bu_top', null], ['bu_sub', 'bu_top'], ['bu_old', null]] as const) {
      await engine.getDriverForObject('sys_business_unit')!.create('sys_business_unit', {
        id, name: id, kind: 'department', active: true, parent_business_unit_id: parent, organization_id: DEFAULT_ORGANIZATION_ID,
      });
    }
    svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(now) },
      logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} } as any,
    });
  });
  afterEach(async () => { await engine?.destroy(); });

  it('asks an open-ended and a current member, at both depths, and not one that ended or has not begun', async () => {
    await member('u_open', 'bu_top');
    await member('u_current', 'bu_top', { effective_from: at(-DAY), effective_to: at(DAY) });
    await member('u_ended', 'bu_top', { effective_from: at(-9 * DAY), effective_to: at(-DAY) });
    await member('u_future', 'bu_top', { effective_from: at(DAY) });
    await member('u_below', 'bu_sub');
    await member('u_below_ended', 'bu_sub', { effective_to: at(0) }); // the last instant does not count
    expect(slateOf(await open())).toEqual(['u_below', 'u_current', 'u_open']);
  });

  it('a department whose every member ended answers as one with no member', async () => {
    const unstaffed = slateOf(await open('bu_old'));
    await member('u_ended', 'bu_old', { effective_to: at(-DAY) });
    expect(slateOf(await open('bu_old'))).toEqual(unstaffed);
    expect(unstaffed).toEqual(['department:bu_old']);
  });

  it('a request opened before the end stays with its approver, who can still decide it', async () => {
    await member('u_current', 'bu_top', { effective_to: at(DAY) });
    const before = await open();
    expect(slateOf(before)).toEqual(['u_current']);

    now = START + 2 * DAY;
    expect(slateOf(await open())).toEqual(['department:bu_top']);
    const stored: any = await svc.getRequest(before.id, as('u_current'));
    expect(slateOf(stored)).toEqual(['u_current']);
    const decided = await svc.decide(before.id, { decision: 'approve', actorId: 'u_current' } as any, as('u_current'));
    expect(decided.request.status).toBe('approved');
  });
});
