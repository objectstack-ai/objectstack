// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46524] One inbound request that reads several objects as a person on an
 * approval's slate asks for the pending requests ONCE, not once per object.
 *
 * The rule the shared answer stands under is unchanged and is pinned here for
 * the object that was not asked about when the answer was read: a request
 * opened or decided later in the same inbound request is met at the next read,
 * and nothing outlives the inbound request.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { withRequestGrantRows } from '@objectstack/core';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { PENDING_APPROVER_READ_TOGETHER, PendingApproverReadGrantSource } from './pending-approver-read-grant.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const PKG = 'approvals-pending-approver-rounds-test';
const SYSTEM: ExecutionContext = { isSystem: true, positions: [], permissions: [] };
const APPROVER = 'u_approver';
const STRANGER = 'u_stranger';
const LEAD = 'round_lead';
const DEAL = 'round_deal';
const NOTE = 'round_note';

const member = (userId: string) =>
  ({ userId, tenantId: DEFAULT_ORGANIZATION_ID, organizationId: DEFAULT_ORGANIZATION_ID, positions: [], permissions: [], posture: 'MEMBER' }) as any;

let current: ObjectQL | undefined;
afterEach(async () => {
  try { await current?.destroy(); } catch { /* noop */ }
  current = undefined;
});

async function boot(options: { override?: boolean } = {}) {
  const engine = new ObjectQL();
  current = engine;
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  await engine.init();
  for (const def of [SysApprovalRequest, SysApprovalApprover]) engine.registry.registerObject(def as any, PKG, PKG);
  await engine.syncSchemas();
  await installDefaultOrganization(engine);

  const requestReads: Array<Record<string, unknown>> = [];
  const find = engine.find.bind(engine);
  (engine as any).find = (object: string, query?: EngineQueryOptions) => {
    if (object === 'sys_approval_request') requestReads.push({ ...(query?.where as Record<string, unknown>) });
    return find(object, query);
  };
  const source = new PendingApproverReadGrantSource({
    engine: engine as any,
    isOverrideActor: () => options.override === true,
    accountEmail: async () => null,
  });
  /** A pending request on one record, with the approver on its slate. Written as the store holds it. */
  const open = async (id: string, object: string, recordId: string) => {
    await engine.insert('sys_approval_request', {
      id, object_name: object, record_id: recordId, status: 'pending', process_name: 'flow:round',
      submitter_id: 'u_submitter', pending_approvers: APPROVER, organization_id: DEFAULT_ORGANIZATION_ID,
    }, { context: SYSTEM });
    await engine.insert('sys_approval_approver', {
      id: `a_${id}`, request_id: id, approver: APPROVER, organization_id: DEFAULT_ORGANIZATION_ID,
    }, { context: SYSTEM });
  };
  /** A fresh context object each time, as every hook that runs as the user is given one. */
  const grants = async (object: string, userId = APPROVER) =>
    Object.fromEntries([...(await source.forObject(object, member(userId)))].map(([record, ids]) => [record, [...ids]]));
  return { engine, requestReads, open, grants };
}

describe('[#46524] the pending requests are read once for every object of an inbound request', () => {
  it('three objects, one read, and each object is answered its own records', async () => {
    const { requestReads, open, grants } = await boot();
    await open('r_lead', LEAD, 'lead_1');
    await open('r_deal', DEAL, 'deal_1');
    await withRequestGrantRows(async () => {
      expect(await grants(LEAD)).toEqual({ lead_1: ['r_lead'] });
      expect(await grants(DEAL)).toEqual({ deal_1: ['r_deal'] });
      expect(await grants(NOTE)).toEqual({});
      expect(requestReads).toHaveLength(1);
      expect(requestReads[0]).not.toHaveProperty('object_name');
    });
  });

  it('the override holder as well', async () => {
    const { requestReads, open, grants } = await boot({ override: true });
    await open('r_lead', LEAD, 'lead_1');
    await open('r_deal', DEAL, 'deal_1');
    await withRequestGrantRows(async () => {
      expect(await grants(LEAD, 'u_admin')).toEqual({ lead_1: ['r_lead'] });
      expect(await grants(DEAL, 'u_admin')).toEqual({ deal_1: ['r_deal'] });
    });
    expect(requestReads).toHaveLength(1);
  });

  it('outside an inbound request each object is still asked about alone', async () => {
    const { requestReads, open, grants } = await boot();
    await open('r_lead', LEAD, 'lead_1');
    expect(await grants(LEAD)).toEqual({ lead_1: ['r_lead'] });
    expect(requestReads.map((where) => where.object_name)).toEqual([LEAD]);
  });

  it('a step opened, then decided, later in the same inbound request is met for an object not asked about before', async () => {
    const { engine, open, grants } = await boot();
    await open('r_lead', LEAD, 'lead_1');
    await withRequestGrantRows(async () => {
      expect(await grants(LEAD)).toEqual({ lead_1: ['r_lead'] });
      await open('r_deal', DEAL, 'deal_1');
      expect(await grants(DEAL)).toEqual({ deal_1: ['r_deal'] });
      await engine.update('sys_approval_request', { id: 'r_deal', status: 'approved' }, { context: SYSTEM });
      expect(await grants(DEAL)).toEqual({});
      expect(await grants(LEAD)).toEqual({ lead_1: ['r_lead'] });
    });
  });

  it('a decision between two inbound requests is met: the answer does not outlive its own', async () => {
    const { engine, open, grants } = await boot();
    await open('r_lead', LEAD, 'lead_1');
    await withRequestGrantRows(() => grants(LEAD));
    await engine.getDriverForObject('sys_approval_request')!.update('sys_approval_request', 'r_lead', { status: 'approved' });
    await withRequestGrantRows(async () => expect(await grants(LEAD)).toEqual({}));
  });

  it('another person in the same inbound request is another answer', async () => {
    const { open, grants } = await boot();
    await open('r_lead', LEAD, 'lead_1');
    await withRequestGrantRows(async () => {
      expect(await grants(LEAD)).toEqual({ lead_1: ['r_lead'] });
      expect(await grants(LEAD, STRANGER)).toEqual({});
    });
  });

  it('where the rows of all objects fill the window, each object is asked about alone and none is short', async () => {
    const { engine, requestReads, open, grants } = await boot({ override: true });
    await open('r_deal', DEAL, 'deal_1');
    const driver = engine.getDriverForObject('sys_approval_request')!;
    for (let i = 0; i < PENDING_APPROVER_READ_TOGETHER; i++) {
      await driver.create('sys_approval_request', {
        id: `bulk_${i}`, object_name: NOTE, record_id: `note_${i}`, status: 'pending', process_name: 'flow:round',
        organization_id: DEFAULT_ORGANIZATION_ID,
      });
    }
    await withRequestGrantRows(async () => {
      expect(await grants(DEAL, 'u_admin')).toEqual({ deal_1: ['r_deal'] });
      expect(Object.keys(await grants(NOTE, 'u_admin'))).toHaveLength(PENDING_APPROVER_READ_TOGETHER);
    });
    expect(requestReads.map((where) => where.object_name)).toEqual([undefined, DEAL, NOTE]);
  });
});
