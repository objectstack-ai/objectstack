// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44093, ADR-0117 D6] Which companies each post of a person covers, on a real
// boot: from the rows an administrator writes over REST to the answer, by way of
// the posts a request's own permission sets are addressed with. No permission
// reads the answer yet, so it is asked for here as a gate would ask it.
//
//   Group (division, top)
//   ├─ Finance (department)
//   ├─ East (company)
//   │  ├─ East sales (department)
//   │  └─ Suzhou (company)
//   └─ South (company)
//
// Zhang manages at East sales, clerks at South and was given a set directly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { resolvePostCompanies, resolveUserAuthzGrants } from '@objectstack/core';

const SYS = { context: { isSystem: true } } as const;
const DEAL = 'pco_deal';

const app = defineStack({
  manifest: { id: 'com.dogfood.post-companies', namespace: 'pco', version: '0.0.0', type: 'app', name: 'Post companies' },
  objects: [ObjectSchema.create({
    name: DEAL, label: 'Deal', sharingModel: 'private', fields: { name: Field.text({ label: 'Name', required: true }) },
  })],
  permissions: [
    { name: 'pco_all', label: 'All deals', objects: { [DEAL]: { allowRead: true, viewAllRecords: true } } },
    { name: 'pco_own', label: 'Own deals', objects: { [DEAL]: { allowRead: true } } },
    { name: 'pco_direct', label: 'Given directly', objects: { [DEAL]: { allowRead: true } } },
  ],
  positions: [
    { name: 'pco_manager', label: 'Manager', permissionSets: ['pco_all'] },
    { name: 'pco_clerk', label: 'Clerk', permissionSets: ['pco_own'] },
  ],
});

describe('[#44093] the companies each post covers', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  let organization: string;
  let zhang: string;

  const write = async (method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown) => {
    const res = await stack.apiAs(admin, method, `/data/${path}`, body);
    expect(res.status, await res.clone().text()).toBeLessThan(300);
  };
  /** Per permission set, what the posts it is held through cover. */
  const covered = async (): Promise<Record<string, string[][]>> => {
    const grants = await resolveUserAuthzGrants(ql, zhang, { tenantId: organization });
    const held = (grants.permissionSetAddresses ?? []).filter(({ name }) => name.startsWith('pco_'));
    const answer = await resolvePostCompanies(ql, {
      userId: zhang, organizationId: organization, positions: grants.positions, posts: held.flatMap(({ posts }) => posts ?? []),
    });
    return Object.fromEntries(held.map(({ name, posts }) => [name, (posts ?? []).map((post) => {
      const { companies, groupLevel } = answer.of(post);
      return [...(groupLevel ? ['(group level)'] : []), ...[...companies].sort()];
    })]));
  };

  beforeAll(async () => {
    stack = await bootStack(app);
    admin = await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
    await stack.signUp('pco-zhang@verify.test');
    zhang = ((await ql.findOne('sys_user', { where: { email: 'pco-zhang@verify.test' }, ...SYS })) as any).id;
    organization = (await (await stack.kernel.getServiceAsync<{ defaultOrgId(): Promise<string | null> }>('tenancy')).defaultOrgId())!;
    for (const [id, kind, parent] of [
      ['pco_group', 'division', null], ['pco_finance', 'department', 'pco_group'],
      ['pco_east', 'company', 'pco_group'], ['pco_east_sales', 'department', 'pco_east'], ['pco_suzhou', 'company', 'pco_east'],
      ['pco_south', 'company', 'pco_group'],
    ] as const) {
      await ql.insert('sys_business_unit', { id, name: id, kind, parent_business_unit_id: parent, organization_id: organization, active: true }, SYS);
    }
    const mine = { user_id: zhang, organization_id: organization };
    await ql.insert('sys_user_position', { id: 'pco_p1', position: 'pco_manager', business_unit_id: 'pco_east_sales', ...mine }, SYS);
    await ql.insert('sys_user_position', { id: 'pco_p2', position: 'pco_clerk', business_unit_id: 'pco_south', ...mine }, SYS);
    await ql.insert('sys_user_permission_set', { permission_set: 'pco_direct', ...mine }, SYS);
    await ql.insert('sys_business_unit_member', { id: 'pco_m1', business_unit_id: 'pco_finance', ...mine }, SYS);
  }, 180_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('View All finds the companies of the post that brings it, not those of the person\'s other posts', async () => {
    expect(await covered()).toEqual({
      pco_all: [['pco_east']],
      pco_own: [['pco_south']],
      pco_direct: [['(group level)']],
    });
  });

  it('an administrator of the organization in no unit stands at the group\'s top, and a member in none covers nothing', async () => {
    const withoutUnit = async (userId: string) => {
      const { positions } = await resolveUserAuthzGrants(ql, userId, { tenantId: organization });
      const { companies, groupLevel } = (await resolvePostCompanies(ql, { userId, organizationId: organization, positions, posts: [{ unit: null }] })).of({ unit: null });
      return { companies: [...companies].sort(), groupLevel };
    };
    await stack.signUp('pco-li@verify.test');
    const li = ((await ql.findOne('sys_user', { where: { email: 'pco-li@verify.test' }, ...SYS })) as any).id;
    const membership = (await ql.findOne('sys_member', { where: { user_id: li, organization_id: organization }, ...SYS })) as any;
    expect(membership.role).toBe('member');
    expect(await withoutUnit(li)).toEqual({ companies: [], groupLevel: false });
    await ql.update('sys_member', { id: membership.id, role: 'admin' }, SYS);
    expect(await withoutUnit(li)).toEqual({ companies: ['pco_east', 'pco_south', 'pco_suzhou'], groupLevel: true });
  });

  it('the next request follows a change of a unit, a post and a membership', async () => {
    // Another kind: East sales becomes a company of its own, and Zhang's post covers that one.
    await write('PATCH', 'sys_business_unit/pco_east_sales', { kind: 'company' });
    expect((await covered()).pco_all).toEqual([['pco_east_sales']]);
    await write('PATCH', 'sys_business_unit/pco_east_sales', { kind: 'department' });

    // Another parent: the department moves to South, then to the head office, where it is in no company.
    await write('PATCH', 'sys_business_unit/pco_east_sales', { parent_business_unit_id: 'pco_south' });
    expect((await covered()).pco_all).toEqual([['pco_south']]);
    await write('PATCH', 'sys_business_unit/pco_east_sales', { parent_business_unit_id: 'pco_group' });
    expect((await covered()).pco_all).toEqual([['(group level)']]);

    // Another post: the assignment is held at the top unit, and covers every company.
    await write('PATCH', 'sys_user_position/pco_p1', { business_unit_id: 'pco_group' });
    expect((await covered()).pco_all).toEqual([['(group level)', 'pco_east', 'pco_south', 'pco_suzhou']]);
    // Without a unit it counts where the person belongs, like the set given directly.
    await write('PATCH', 'sys_user_position/pco_p1', { business_unit_id: null });
    await write('POST', 'sys_business_unit_member', { user_id: zhang, business_unit_id: 'pco_east' });
    const both = [['(group level)', 'pco_east', 'pco_suzhou']];
    expect(await covered()).toMatchObject({ pco_all: both, pco_direct: both });

    // A membership that ended counts no more, and a unit that is switched off gives its people nothing.
    await write('PATCH', 'sys_business_unit_member/pco_m1', { effective_to: '2020-01-01T00:00:00Z' });
    expect((await covered()).pco_direct).toEqual([['pco_east', 'pco_suzhou']]);
    await write('PATCH', 'sys_business_unit/pco_east', { active: false });
    expect((await covered()).pco_direct).toEqual([[]]);
  });
});
