// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41797, ADR-0168 D3.3] scope 5 — the permission-set list read
 * (`GET /meta/permission?include=usage`) answers, per set, the set in force
 * and, per cell, its source (app / adjusted / added) and the app's value,
 * beside the item — which stays the app's original, as Studio reads it.
 *
 * The chain only places what the security service describes
 * (`describePermissionSetUsage`, which reads the catalog's own composed
 * entry); a service that describes no adjustment leaves `_adjustment` absent,
 * never an invented "not adjusted".
 */

import { describe, expect, it } from 'vitest';
import '@objectstack/spec/ui';
import { createMetaListAnswer, type MetaListAnswerSources } from './meta-item-read-gate.js';

const CRM = 'com.example.crm';
const PAIR = 'com.example.crm.custom';

const S15 = {
  permissionSet: 'crm_sales_user', positions: ['crm_sales_rep'], holderCount: 3, directHolderCount: 1,
  adjustment: {
    status: 'adjusted', adjusted: true, packageId: PAIR,
    composed: { objects: { crm_account: { allowRead: true, allowEdit: true, allowExport: false } } },
    cells: [
      { kind: 'object', target: 'crm_account', cell: 'allowRead', value: true, source: 'app' },
      { kind: 'object', target: 'crm_account', cell: 'allowEdit', value: true, source: 'app' },
      { kind: 'object', target: 'crm_account', cell: 'allowExport', value: false, source: 'adjusted', appValue: true },
    ],
  },
};
const UNREADABLE = {
  permissionSet: 'crm_quote_user', positions: [], holderCount: 0, directHolderCount: 0,
  adjustment: { status: 'unreadable', adjusted: true, packageId: PAIR, reason: 'objects.crm_quote: unknown key', composed: { objects: {} }, cells: [] },
};
const UNADJUSTED = {
  permissionSet: 'crm_viewer', positions: [], holderCount: 0, directHolderCount: 0,
  adjustment: { status: 'none', adjusted: false, cells: [] },
};

function sourcesFor(summaries: unknown[]): MetaListAnswerSources {
  const service = { describePermissionSetUsage: async () => summaries };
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

const SETS = [
  { name: 'crm_sales_user', label: 'Sales user', objects: { crm_account: { allowRead: true, allowEdit: true, allowExport: true } }, _packageId: CRM },
  { name: 'crm_quote_user', label: 'Quotes', objects: { crm_quote: { allowRead: true } }, _packageId: CRM },
  { name: 'crm_viewer', label: 'Viewer', objects: {}, _packageId: CRM },
];

async function listed(summaries: unknown[], include: string | null = 'usage'): Promise<any[]> {
  const answer = await createMetaListAnswer(sourcesFor(summaries), {
    metaType: 'permission', query: include === null ? {} : { include }, previewDrafts: false,
  } as never)({ type: 'permission', items: SETS.map((p) => ({ ...p })) });
  expect(answer.ok).toBe(true);
  const data = (answer as { data: { items?: any[] } }).data;
  return Array.isArray(data) ? data : data.items ?? [];
}

describe('GET /meta/permission?include=usage — the set in force beside the app\'s original', () => {
  it('S15: the composed set and each cell\'s source, the app value beside the adjusted one; the item stays the app\'s', async () => {
    const set = (await listed([S15, UNREADABLE, UNADJUSTED])).find((p) => p.name === 'crm_sales_user');
    expect(set._adjustment).toEqual(S15.adjustment);
    expect(set.objects.crm_account.allowExport).toBe(true);
    expect(set._usedByPositions).toEqual(['crm_sales_rep']);
  });

  it('unreadable: named with its reason, nothing composed', async () => {
    const set = (await listed([S15, UNREADABLE, UNADJUSTED])).find((p) => p.name === 'crm_quote_user');
    expect(set._adjustment).toMatchObject({ status: 'unreadable', composed: { objects: {} } });
  });

  it('an unadjusted set answers `adjusted: false`', async () => {
    const set = (await listed([S15, UNREADABLE, UNADJUSTED])).find((p) => p.name === 'crm_viewer');
    expect(set._adjustment).toMatchObject({ status: 'none', adjusted: false });
  });

  it('a service that describes no adjustment leaves `_adjustment` absent; without the include nothing is decorated', async () => {
    const { adjustment: _a, ...older } = S15;
    expect((await listed([older])).find((p) => p.name === 'crm_sales_user')).not.toHaveProperty('_adjustment');
    expect((await listed([S15], null))[0]).not.toHaveProperty('_adjustment');
  });
});
