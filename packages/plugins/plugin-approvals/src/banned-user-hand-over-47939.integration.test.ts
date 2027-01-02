// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47939] The ban dialog's count and hand-over, over the real approvals
 * service: what an administrator sees waiting on a leaver moves under the
 * rules of Reassign, and somebody who may not reassign moves nothing.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { countUserAssignedWork, transferUserAssignedWork } from '@objectstack/core';
import type { ApprovalRequestRow } from '@objectstack/spec/contracts';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { relaxTenantColumns } from './pre-18-tenant-column.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const ORG = 'org_a';
const as = (userId: string, permissions: string[] = []) => ({ userId, tenantId: ORG, positions: [], permissions }) as any;
const ADMIN = as('u_admin', ['organization_admin']);

const objectDef = (name: string, fields: string[]) => ({
  name,
  label: name,
  fields: Object.fromEntries(['id', ...fields].map((f) => [f, { name: f, label: f, type: 'text', ...(f === 'id' ? { primaryKey: true } : {}) }])),
});

describe('[#47939] the approvals waiting on a banned user, handed over in the ban dialog', () => {
  let engine: ObjectQL;
  let svc: ApprovalService;
  const approvals = async () => svc;

  const open = async (id: string, submitterId: string, approver: string, extra: Record<string, unknown> = {}) => (await svc.openNodeRequest({
    object: 'crm_deal', recordId: id, runId: `run_${id}`, nodeId: 'review', flowName: 'deal_review',
    config: { approvers: [{ type: 'user', value: approver }], behavior: 'first_response', ...extra } as any,
    submitterId, record: { id, title: id }, organizationId: ORG,
  }, as(submitterId)) as ApprovalRequestRow).id;
  const slateOf = async (id: string) => (await svc.getRequest(id, ADMIN))?.pending_approvers;

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    let manifest: any;
    await new ApprovalsServicePlugin().init({
      getService: (name: string) => {
        if (name === 'manifest') return { register: (m: any) => { manifest = m; } };
        throw new Error(`no service '${name}'`);
      },
      logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    } as any);
    for (const def of [
      objectDef('sys_user', ['name', 'email', 'banned', 'ban_expires']), objectDef('sys_member', ['user_id', 'organization_id', 'role']),
      objectDef('crm_deal', ['title']), ...manifest.objects,
    ]) engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    await engine.syncSchemas();
    await relaxTenantColumns(engine, ['sys_user', 'crm_deal']);
    for (const id of ['u_admin', 'u_chief', 'u_gone', 'u_next', 'u_sub']) {
      await engine.insert('sys_user', { id, name: id, email: `${id}@example.com` }, { context: SYSTEM } as any);
      await engine.insert('sys_member', { id: `m_${id}`, user_id: id, organization_id: ORG, role: 'member' }, { context: SYSTEM } as any);
    }
    svc = new ApprovalService({ engine: engine as any });
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('counts them for the administrator, moves each as Reassign does, and reports the one Reassign refuses', async () => {
    const byId = await open('D1', 'u_sub', 'u_gone');
    const byEmail = await open('D2', 'u_sub', 'u_gone@example.com');
    // The person who takes over submitted this one, and the step keeps the submitter from approving.
    const own = await open('D3', 'u_next', 'u_gone', { excludeSubmitter: true });
    await open('D4', 'u_sub', 'u_admin');

    const row = { object: 'sys_approval_request', field: 'pending_approvers' };
    expect((await countUserAssignedWork(engine as any, 'u_gone', ADMIN, { approvals })).objects).toEqual([{ ...row, count: 3, transferable: true }]);

    // A member who holds no slot sees none of them, and moves none.
    const member = await transferUserAssignedWork(engine as any, 'u_gone', 'u_next', as('u_x'), { approvals });
    expect([member.updated, await slateOf(byId)]).toEqual([0, ['u_gone']]);

    const report = await transferUserAssignedWork(engine as any, 'u_gone', 'u_next', ADMIN, { approvals });
    expect(report).toMatchObject({ updated: 2, failed: 1, remaining: 1, objects: [{ ...row, failures: [{ id: own }] }] });
    expect([await slateOf(byId), await slateOf(byEmail), await slateOf(own)]).toEqual([['u_next'], ['u_next'], ['u_gone']]);

    const [moved]: any[] = await engine.find('sys_approval_action', { where: { request_id: byId, action: 'reassign' }, context: SYSTEM });
    expect(moved).toMatchObject({ actor_id: 'u_admin', reassign_from: 'u_gone', reassign_to: 'u_next' });
  });

  it('of the caller themselves, takes only what names them: a request on a position they hold is neither counted nor moved', async () => {
    const LEAD = { ...as('u_chief', ['organization_admin']), positions: ['lead'] };
    const named = await open('D5', 'u_sub', 'u_chief');
    const shared = await open('D6', 'u_sub', 'u_gone');
    await engine.update('sys_approval_request', { id: shared, pending_approvers: 'position:lead,u_gone' }, { context: SYSTEM });
    await svc.rebuildApproverIndex();
    // The service's own "waiting on me" holds both.
    expect(await svc.countRequests({ status: 'pending', approverId: 'u_chief' }, LEAD)).toBe(2);

    const summary = await countUserAssignedWork(engine as any, 'u_chief', LEAD, { approvals });
    expect(summary.objects).toMatchObject([{ object: 'sys_approval_request', count: 1 }]);
    const report = await transferUserAssignedWork(engine as any, 'u_chief', 'u_next', LEAD, { approvals });
    expect(report).toMatchObject({ updated: 1, failed: 0, remaining: 0 });
    expect([await slateOf(named), await slateOf(shared)]).toEqual([['u_next'], ['position:lead', 'u_gone']]);
  });
});
