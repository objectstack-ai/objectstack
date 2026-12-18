// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41796, ADR-0168 D3.2] acceptance 9 — the position list read
 * (`GET /meta/position?include=grants`) answers, per position, whether a
 * customer adjusted it, which sets were added, which app sets were removed,
 * and the app's own list — for S10 (an added set) and S12 (a removed one).
 *
 * The chain only places what the security service describes
 * (`describePositionGrants`, which reads it through the catalog's one
 * function); a service that describes no adjustment leaves `_adjustment`
 * absent, never an invented "not adjusted".
 */

import { describe, expect, it } from 'vitest';
import '@objectstack/spec/ui';
import { createMetaListAnswer, type MetaListAnswerSources } from './meta-item-read-gate.js';

const CRM = 'com.example.crm';
const SHOWCASE = 'com.example.showcase';

const S10 = {
  position: 'crm_sales_rep',
  holderCount: 3,
  permissionSets: [
    { name: 'crm_sales_user', packageId: CRM, via: 'definition' },
    { name: 'showcase_contributor', packageId: SHOWCASE, via: 'definition' },
  ],
  adjustment: {
    status: 'adjusted', adjusted: true,
    addedSets: [{ name: 'showcase_contributor', package: SHOWCASE }], removedSets: [],
    appPermissionSets: ['crm_sales_user'],
  },
};
const S12 = {
  position: 'crm_finance_approver',
  holderCount: 1,
  permissionSets: [],
  adjustment: {
    status: 'adjusted', adjusted: true, addedSets: [], removedSets: ['crm_sales_user'],
    appPermissionSets: ['crm_sales_user'],
  },
};
const UNADJUSTED = {
  position: 'crm_sales_manager',
  holderCount: 2,
  permissionSets: [{ name: 'crm_sales_user', packageId: CRM, via: 'definition' }],
  adjustment: { status: 'none', adjusted: false, addedSets: [], removedSets: [], appPermissionSets: ['crm_sales_user'] },
};

/** The list chain's sources: a signed-in caller and a security service that describes `summaries`. */
function sourcesFor(summaries: unknown[]): MetaListAnswerSources {
  const service = { describePositionGrants: async () => summaries };
  const known: Record<string, unknown> = {
    resolveCaller: async () => ({ userId: 'u_admin', organizationId: 'org_1', systemPermissions: ['setup.access'] }),
    resolveSecurityService: async () => service,
    translateList: async (_t: string, items: unknown) => items,
    requestLocale: () => undefined,
  };
  return new Proxy(known, {
    get: (target, key: string) => (key in target ? target[key] : async () => undefined),
  }) as unknown as MetaListAnswerSources;
}

const POSITIONS = [
  { name: 'crm_sales_rep', label: 'Sales rep', permissionSets: ['crm_sales_user'], _packageId: CRM },
  { name: 'crm_finance_approver', label: 'Finance approver', permissionSets: ['crm_sales_user'], _packageId: CRM },
  { name: 'crm_sales_manager', label: 'Sales manager', permissionSets: ['crm_sales_user'], _packageId: CRM },
];

async function listed(summaries: unknown[], include: string | null = 'grants'): Promise<any[]> {
  const answer = await createMetaListAnswer(sourcesFor(summaries), {
    metaType: 'position', query: include === null ? {} : { include }, previewDrafts: false,
  } as never)({ type: 'position', items: POSITIONS.map((p) => ({ ...p })) });
  expect(answer.ok).toBe(true);
  const data = (answer as { data: { items?: any[] } }).data;
  return Array.isArray(data) ? data : data.items ?? [];
}

describe('GET /meta/position?include=grants — the adjustment beside the app\'s declaration', () => {
  it('S10: adjusted, the added set named with its package, nothing removed, the app\'s own list', async () => {
    const rep = (await listed([S10, S12, UNADJUSTED])).find((p) => p.name === 'crm_sales_rep');
    expect(rep._adjustment).toEqual(S10.adjustment);
    expect(rep._grantedPermissionSets.map((s: { name: string }) => s.name)).toEqual(['crm_sales_user', 'showcase_contributor']);
    // The served item stays the app's declaration: the adjustment rides beside it.
    expect(rep.permissionSets).toEqual(['crm_sales_user']);
  });

  it('S12: adjusted, the removed app set named, nothing granted', async () => {
    const approver = (await listed([S10, S12, UNADJUSTED])).find((p) => p.name === 'crm_finance_approver');
    expect(approver._adjustment).toEqual(S12.adjustment);
    expect(approver._grantedPermissionSets).toEqual([]);
  });

  it('an unadjusted position answers `adjusted: false`', async () => {
    const manager = (await listed([S10, S12, UNADJUSTED])).find((p) => p.name === 'crm_sales_manager');
    expect(manager._adjustment).toMatchObject({ status: 'none', adjusted: false });
  });

  it('a service that describes no adjustment leaves `_adjustment` absent; without the include nothing is decorated', async () => {
    const { adjustment: _a, ...older } = S10;
    expect((await listed([older])).find((p) => p.name === 'crm_sales_rep')).not.toHaveProperty('_adjustment');
    expect((await listed([S10], null))[0]).not.toHaveProperty('_adjustment');
  });
});
