// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the external row rule report costs, and whom it judges. The whole
 * reading over real memberships, assignments and grants is
 * `external-row-rule-report.dogfood.test.ts` in `packages/qa/dogfood`.
 */

import { describe, expect, it, vi } from 'vitest';
import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import {
  PROFILE_LIMIT,
  reportExternalGrantsWithoutRowRule,
  type ExternalRowRuleReportHost,
} from './external-row-rule-report.js';
import { PermissionEvaluator } from './permission-evaluator.js';

const CATALOGUE = { name: 'crm_catalogue', sharingModel: 'public_read', ownership: 'none', fields: { name: { type: 'text' } } };
const DEAL = { name: 'crm_deal', sharingModel: 'private', fields: { owner_id: { type: 'lookup' } } };
const reader = PermissionSetSchema.parse({
  name: 'crm_portal', label: 'Portal', objects: { crm_catalogue: { allowRead: true }, crm_deal: { allowRead: true } },
});

type Row = Record<string, unknown>;
const member = (n: number, extra: Row = {}): Row => ({
  id: `m${n}`, user_id: `u${n}`, organization_id: 'org1', role: 'external', ...extra,
});
const grant = (n: number, set = 'crm_portal', extra: Row = {}): Row => ({
  id: `g${n}`, user_id: `u${n}`, organization_id: 'org1', permission_set: set, ...extra,
});

function engineOf(objects: unknown[], tables: Record<string, Row[]>) {
  const find = vi.fn(async (object: string, query: any) => {
    let rows = tables[object] ?? [];
    const ids = query?.where?.user_id;
    if (ids !== undefined) rows = rows.filter((r) => (ids?.$in ? ids.$in.includes(r.user_id) : r.user_id === ids));
    return rows.slice(query?.offset ?? 0, (query?.offset ?? 0) + (query?.limit ?? rows.length));
  });
  return { find, registry: { getAllObjects: () => objects } };
}

/** The plugin's members, over fixed sets; `filter` is what record sharing answers. */
function hostOf(sets: PermissionSet[], filter: Record<string, unknown> | null = { id: '__deny_all__' }) {
  const host = {
    permissionEvaluator: new PermissionEvaluator(),
    collectRLSPolicies: () => [],
    getObjectSecurityMeta: async () => ({ isPrivate: false, unownedBusinessObject: true }),
    resolvePermissionSetsForContext: vi.fn(async () => sets),
    resolveSharingReadFilter: vi.fn(async () => filter),
  };
  return host as typeof host & ExternalRowRuleReportHost;
}

const run = async (engine: ReturnType<typeof engineOf>, host: ExternalRowRuleReportHost) => {
  const logger = { warn: vi.fn() };
  const report = await reportExternalGrantsWithoutRowRule(engine, host, logger);
  return { report, warn: logger.warn };
};

describe('the external row rule report', () => {
  it('names the object without an owner, and the sets that grant it, in one warning', async () => {
    const engine = engineOf([CATALOGUE, DEAL], { sys_member: [member(1)], sys_user_permission_set: [grant(1)] });
    const { report, warn } = await run(engine, hostOf([reader]));
    expect(report).toEqual({ closed: [{ object: 'crm_catalogue', permissionSets: ['crm_portal'] }], stoppedShort: false });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][1]).toEqual({ objects: ['crm_catalogue'] });
  });

  it('asks the database nothing without a business object that has no owner', async () => {
    const engine = engineOf([DEAL, { name: 'sys_account', fields: {} }], { sys_member: [member(1)] });
    expect((await run(engine, hostOf([reader]))).report.closed).toEqual([]);
    expect(engine.find).not.toHaveBeenCalled();
  });

  it('asks once and stops without an external membership', async () => {
    const engine = engineOf([CATALOGUE], { sys_member: [member(1, { role: 'member' }), member(2, { role: 'external_auditor' })] });
    expect((await run(engine, hostOf([reader]))).warn).not.toHaveBeenCalled();
    expect(engine.find).toHaveBeenCalledTimes(1);
  });

  it('judges people who hold the same once, and a grant out of force as none', async () => {
    const people = Array.from({ length: 40 }, (_, i) => i + 1);
    const engine = engineOf([CATALOGUE], {
      sys_member: people.map((n) => member(n)),
      sys_user_permission_set: people.map((n) => grant(n)),
    });
    const host = hostOf([reader]);
    await run(engine, host);
    expect(host.resolvePermissionSetsForContext).toHaveBeenCalledTimes(1);
    expect(host.resolveSharingReadFilter).toHaveBeenCalledTimes(1);

    const lapsed = engineOf([CATALOGUE], {
      sys_member: [member(1), member(2)],
      sys_user_permission_set: [grant(1, 'crm_portal', { valid_until: '2001-01-01T00:00:00.000Z' })],
    });
    const other = hostOf([]);
    await run(lapsed, other);
    expect(other.resolvePermissionSetsForContext).toHaveBeenCalledTimes(1);
  });

  it('says nothing of an object record sharing does not scope', async () => {
    const engine = engineOf([CATALOGUE], { sys_member: [member(1)], sys_user_permission_set: [grant(1)] });
    expect((await run(engine, hostOf([reader], null))).warn).not.toHaveBeenCalled();
  });

  it('says nothing where a set declares all-records access to the object, whatever its row rules', async () => {
    const engine = engineOf([CATALOGUE], { sys_member: [member(1)], sys_user_permission_set: [grant(1)] });
    const viewer = PermissionSetSchema.parse({
      name: 'crm_portal', label: 'Portal', objects: { crm_catalogue: { allowRead: true, viewAllRecords: true } },
    });
    expect((await run(engine, hostOf([viewer]))).report.closed).toEqual([]);
  });

  it('stops at its limit of different holders and says so', async () => {
    const people = Array.from({ length: PROFILE_LIMIT + 5 }, (_, i) => i + 1);
    const engine = engineOf([CATALOGUE], {
      sys_member: people.map((n) => member(n)),
      sys_user_permission_set: people.map((n) => grant(n, `set_${n}`)),
    });
    const host = hostOf([reader]);
    const { report, warn } = await run(engine, host);
    expect(host.resolvePermissionSetsForContext).toHaveBeenCalledTimes(PROFILE_LIMIT);
    expect(report.stoppedShort).toBe(true);
    expect(String(warn.mock.calls[0][0])).toContain('Not every external member was judged');
  });
});
