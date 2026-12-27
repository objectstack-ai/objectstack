// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D6] `describeCompanyCoverage`: who is told what. The rule itself is
 * `resolveCompanyCoverages`, pinned in `@objectstack/core`; the real reads of a
 * caller are pinned in the dogfood file `post-companies-44093`.
 */

import { describe, expect, it } from 'vitest';
import { PermissionSetSchema } from '@objectstack/spec/security';
import type { CompanyCoverageRequest } from '@objectstack/spec/security';
import { PermissionEvaluator } from './permission-evaluator';
import { DelegatedAdminGate } from './delegated-admin-gate';
import { describeCompanyCoverage, type CompanyCoverageHost } from './security-plugin-company-coverage';
import { PermissionDeniedError } from './errors';

const ORG = 'org_a';
const USER_ADMIN = PermissionSetSchema.parse({ name: 'user_admin', systemPermissions: ['manage_users'], objects: {} });
const unit = (id: string, kind: string, parent: string | null) =>
  ({ id, name: `The ${id}`, kind, parent_business_unit_id: parent, organization_id: ORG, active: true });
const TABLES: Record<string, Array<Record<string, unknown>>> = {
  sys_business_unit: [
    unit('group', 'division', null), unit('finance', 'department', 'group'), unit('east', 'company', 'group'), unit('south', 'company', 'group'),
  ],
  sys_business_unit_member: [
    { user_id: 'u_east', business_unit_id: 'east', organization_id: ORG }, { user_id: 'u_finance', business_unit_id: 'finance', organization_id: ORG },
  ],
  sys_member: [{ user_id: 'u_none', organization_id: ORG, role: 'member' }],
  sys_user: [{ id: 'u_east' }, { id: 'u_finance' }, { id: 'u_none' }],
};

/** The fixed rows, read as the engine reads them. */
const store = {
  async find(object: string, { where, limit }: any) {
    const rows = TABLES[object]!.filter((row) => Object.entries(where).every(([key, want]: [string, any]) => {
      if (want === null || typeof want !== 'object') return row[key] === want;
      if (Object.keys(want).join() !== '$in') throw new Error(`unsupported operator in ${JSON.stringify(where)}`);
      return want.$in.includes(row[key]);
    }));
    return typeof limit === 'number' ? rows.slice(0, limit) : rows;
  },
};

/** The host over those rows. A caller's own read returns the units `reads` admits; `fails` is what it throws instead. */
function host(opts: { reads?: readonly string[]; covers?: string; fails?: Error } = {}): CompanyCoverageHost {
  const readable = (ids: string[]) => ids.filter((id) => opts.reads?.includes(id) ?? true);
  return {
    delegatedAdminGate: {
      organizationAdminCoversUsers: async () => new Set<string>(),
      scopesCoverUsers: async (_sets: unknown, userIds: readonly string[]) => new Set(userIds.filter((id) => id === opts.covers)),
    } as any,
    permissionEvaluator: new PermissionEvaluator(),
    ql: {
      find: async (object: string, query: any) => {
        if (query.context?.isSystem === true) return store.find(object, query);
        if (opts.fails) throw opts.fails;
        return store.find(object, { ...query, where: { ...query.where, id: { $in: readable(query.where.id.$in) } } });
      },
    } as any,
    resolvePermissionSetsForContext: async (context: any) => (context?.permissions ?? []).includes('user_admin') ? [USER_ADMIN] : [],
  };
}
const ADMIN = { userId: 'u_admin', tenantId: ORG, permissions: ['user_admin'] };
const MEMBER = { userId: 'u_east', tenantId: ORG, permissions: [] };
const ask = (h: CompanyCoverageHost, request: CompanyCoverageRequest, caller: unknown) => describeCompanyCoverage.call(h, request, caller);

describe('[ADR-0117 D6] describeCompanyCoverage', () => {
  it('answers in the order asked, and names each company once', async () => {
    expect(await ask(host(), { unitIds: ['group', 'finance', 'east'], userIds: ['u_finance', 'u_east', 'u_none', 'u_unknown'] }, ADMIN)).toEqual({
      organizationId: ORG,
      units: [
        { unitId: 'group', coverage: { companyIds: ['east', 'south'] } },
        { unitId: 'finance', coverage: { companyIds: [] } },
        { unitId: 'east', coverage: { companyIds: ['east'] } },
      ],
      users: [
        { userId: 'u_finance', coverage: { companyIds: [] } },
        { userId: 'u_east', coverage: { companyIds: ['east'] } },
        { userId: 'u_none', coverage: { companyIds: [] } },
        { userId: 'u_unknown', coverage: null },
      ],
      companies: [{ id: 'east', name: 'The east' }, { id: 'south', name: 'The south' }],
    });
  });

  it('a person is told to who may read their access, and to the person', async () => {
    const people = { userIds: ['u_east', 'u_finance', 'u_none', 'u_unknown'] };
    const toldTo = async (h: CompanyCoverageHost, caller: unknown) =>
      (await ask(h, people, caller)).users.filter(({ coverage }) => coverage !== null).map(({ userId }) => userId);
    expect(await toldTo(host(), MEMBER)).toEqual(['u_east']);
    expect(await toldTo(host({ covers: 'u_finance' }), MEMBER)).toEqual(['u_east', 'u_finance']);
  });

  it('a delegated administrator is told about the people in their units, in as many reads for many people as for one', async () => {
    const reads: string[] = [];
    const ql = { find: async (object: string, query: any) => { reads.push(object); return store.find(object, query); } };
    const gate = new DelegatedAdminGate({ ql, resolveSets: async () => [] } as any);
    const sets = [PermissionSetSchema.parse({
      name: 'east_admin', objects: {}, adminScope: { businessUnit: 'The east', includeSubtree: true, manageAssignments: true, assignablePermissionSets: [] },
    })];
    const covered = async (userIds: string[]) => {
      reads.length = 0;
      return { users: [...await gate.scopesCoverUsers(sets, userIds, { userId: 'u_delegate', organizationId: ORG })], reads: [...reads] };
    };
    const one = await covered(['u_none']);
    expect(one.users).toEqual([]);
    expect(await covered(['u_none', 'u_finance', 'u_east', 'u_unknown'])).toEqual({ users: ['u_east'], reads: one.reads });
  });

  it('a unit is told to who may read it; a covered company they may not read has no name, and is not left out', async () => {
    const answer = await ask(host({ reads: ['group', 'east'] }), { unitIds: ['group', 'south', 'gone'] }, MEMBER);
    expect(answer.units.map(({ coverage }) => coverage?.companyIds ?? null)).toEqual([['east', 'south'], null, null]);
    expect(answer.companies).toEqual([{ id: 'east', name: 'The east' }, { id: 'south', name: null }]);

    const refused = await ask(host({ fails: new PermissionDeniedError('[Security] Access denied') }), { unitIds: ['east'], userIds: ['u_east'] }, MEMBER);
    expect(refused.units).toEqual([{ unitId: 'east', coverage: null }]);
    expect(refused.companies).toEqual([{ id: 'east', name: null }]);
  });

  it('tells nothing without an active organization, and says a read that failed', async () => {
    expect(await ask(host(), { unitIds: ['east'], userIds: ['u_admin'] }, { ...ADMIN, tenantId: undefined })).toEqual({
      organizationId: null, units: [{ unitId: 'east', coverage: null }], users: [{ userId: 'u_admin', coverage: null }], companies: [],
    });
    await expect(ask(host({ fails: new Error('connection refused') }), { unitIds: ['east'] }, ADMIN)).rejects.toThrow('connection refused');
  });
});
