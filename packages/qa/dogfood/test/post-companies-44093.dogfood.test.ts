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
// Zhang manages at East sales, clerks at South, was given a set directly and
// belongs to South.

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
      userId: zhang, organizationId: organization, posts: held.flatMap(({ posts }) => posts ?? []),
    });
    return Object.fromEntries(held.map(({ name, posts }) => [name, (posts ?? []).map((post) => [...answer.of(post).companies].sort())]));
  };

  beforeAll(async () => {
    stack = await bootStack(app, { companies: 'any-number' });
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
    await ql.insert('sys_business_unit_member', { id: 'pco_m1', business_unit_id: 'pco_south', ...mine }, SYS);
  }, 180_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('View All finds the companies of the post that brings it, not those of the person\'s other posts', async () => {
    expect(await covered()).toEqual({
      pco_all: [['pco_east']],
      pco_own: [['pco_south']],
      pco_direct: [['pco_south']],
    });
  });

  it('a person in no unit covers nothing by a right without one, an administrator of the organization included', async () => {
    const role = (await ql.findOne('sys_member', { where: { organization_id: organization, role: { $in: ['owner', 'admin'] } }, ...SYS })) as any;
    expect(role?.user_id).toBeTruthy();
    const { companies } = (await resolvePostCompanies(ql, { userId: role.user_id, organizationId: organization, posts: [{ unit: null }] })).of({ unit: null });
    expect([...companies]).toEqual([]);
  });

  it('POST /security/company-coverage tells an administrator about units and people, and a member about units and themselves', async () => {
    const ask = async (token: string, body: unknown) => {
      const res = await stack.apiAs(token, 'POST', '/security/company-coverage', body);
      return { status: res.status, body: (await res.json()) as any };
    };
    const covers = (companyIds: string[]) => ({ companyIds: expect.toSatisfy((ids: string[]) => [...ids].sort().join() === companyIds.join()) });
    const asked = { unitIds: ['pco_group', 'pco_finance', 'pco_east', 'pco_gone'], userIds: [zhang] };

    const told = await ask(admin, asked);
    expect(told.status).toBe(200);
    expect(told.body).toEqual({
      organizationId: organization,
      units: [
        { unitId: 'pco_group', coverage: covers(['pco_east', 'pco_south', 'pco_suzhou']) },
        { unitId: 'pco_finance', coverage: covers([]) },
        { unitId: 'pco_east', coverage: covers(['pco_east', 'pco_suzhou']) },
        { unitId: 'pco_gone', coverage: null },
      ],
      users: [{ userId: zhang, coverage: covers(['pco_south']) }],
      companies: ['pco_east', 'pco_south', 'pco_suzhou'].map((id) => ({ id, name: id })),
    });

    // A plain member reads units, and no other person's access.
    const wang = await stack.signUp('pco-wang@verify.test');
    const wangId = ((await ql.findOne('sys_user', { where: { email: 'pco-wang@verify.test' }, ...SYS })) as any).id;
    const seen = await ask(wang, { unitIds: ['pco_east'], userIds: [zhang, wangId, 'no_such_user'] });
    expect(seen.body.units).toEqual([{ unitId: 'pco_east', coverage: covers(['pco_east', 'pco_suzhou']) }]);
    expect(seen.body.users.map(({ coverage }: any) => coverage)).toEqual([null, covers([]), null]);

    expect((await ask(admin, { units: ['pco_east'] })).status).toBe(400);
    expect((await ask('', { unitIds: ['pco_east'] })).status).toBe(401);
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
    expect((await covered()).pco_all).toEqual([[]]);

    // Another post: the assignment is held at the top unit, and covers every company.
    await write('PATCH', 'sys_user_position/pco_p1', { business_unit_id: 'pco_group' });
    expect((await covered()).pco_all).toEqual([['pco_east', 'pco_south', 'pco_suzhou']]);
    // Without a unit it counts where the person belongs, like the set given directly.
    await write('PATCH', 'sys_user_position/pco_p1', { business_unit_id: null });
    await write('POST', 'sys_business_unit_member', { user_id: zhang, business_unit_id: 'pco_east' });
    const both = [['pco_east', 'pco_south', 'pco_suzhou']];
    expect(await covered()).toMatchObject({ pco_all: both, pco_direct: both });

    // A membership that ended counts no more, and a unit that is switched off gives its people nothing.
    await write('PATCH', 'sys_business_unit_member/pco_m1', { effective_to: '2020-01-01T00:00:00Z' });
    expect((await covered()).pco_direct).toEqual([['pco_east', 'pco_suzhou']]);
    await write('PATCH', 'sys_business_unit/pco_east', { active: false });
    expect((await covered()).pco_direct).toEqual([[]]);
  });
});
