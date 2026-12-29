// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44086, ADR-0117] What another kind or another parent of a business unit does
// to the company of people and of records, on a real boot: asked before the save,
// saved as it was asked, and then compared with what the platform does.
//
// ## The scene
//
//   Group (company, top)
//   ├─ East (company) └─ East sales (department): Zhang
//   └─ South (company)
//
// An account with a contact under it.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const COLUMN = 'owning_company_id';
const SYS = { context: { isSystem: true } } as const;
const UNIT = 'sys_business_unit';
const ACCOUNT = 'ucc_account';
const CONTACT = 'ucc_contact';

const object = (name: string, label: string, fields: Record<string, unknown>) => ObjectSchema.create({
  name,
  label,
  pluralLabel: `${label}s`,
  sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name', required: true }), ...fields } as never,
});
const objects = [
  object(ACCOUNT, 'Account', {}),
  object(CONTACT, 'Contact', { account: Field.masterDetail(ACCOUNT, { label: 'Account', required: true }) }),
];
const app = defineStack({
  manifest: {
    id: 'com.dogfood.unit-company-change',
    namespace: 'ucc',
    version: '0.0.0',
    type: 'app',
    name: 'Unit Company Change Fixture',
    description: 'Accounts in a group of two companies.',
  },
  objects,
});
const baseline = PermissionSetSchema.parse({
  name: 'ucc_baseline',
  label: 'ucc_baseline',
  objects: Object.fromEntries(objects.map(({ name }) => [
    name, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, allowTransfer: true },
  ])),
});

describe('[#44086] a business unit gets another kind or another parent', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  let zhang: string;
  let zhangId: string;
  let account: string;
  let contact: string;
  let beforeUnits: unknown;

  const call = async (token: string, method: string, path: string, body: Record<string, unknown>, status = 200): Promise<any> => {
    const res = await stack.apiAs(token, method, `/data/${path}`, body);
    const answer = (await res.json()) as any;
    expect(res.status, JSON.stringify(answer)).toBe(status);
    return status < 300 && answer.data ? answer.data : answer;
  };
  const preview = (changes: unknown[], status = 200) => call(admin, 'POST', `${UNIT}/company-change/preview`, { changes }, status);
  const create = async (of: string, body: Record<string, unknown>) => {
    const answer = await call(zhang, 'POST', of, { name: of, ...body }, 201);
    return String(answer.id ?? answer.record?.id);
  };
  const companyOf = async (of: string, id: string) => (await ql.findOne(of, { where: { id }, ...SYS }))[COLUMN] ?? null;
  const mine = (groups: any[]) => groups.map((group) => ({
    ...group, objects: group.objects.filter(({ object: name }: { object: string }) => name.startsWith('ucc_')),
  }));

  beforeAll(async () => {
    stack = await bootStack(app as unknown as Parameters<typeof bootStack>[0], {
      companies: 'any-number',
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, baseline],
        fallbackPermissionSet: baseline.name,
      }),
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    admin = await stack.signIn();
    zhang = await stack.signUp('ucc-zhang@verify.test');
    zhangId = String((await ql.findOne('sys_user', { where: { email: 'ucc-zhang@verify.test' }, ...SYS }))?.id ?? '');
    expect(zhangId).not.toBe('');

    let organization = (await ql.find('sys_organization', { limit: 1, ...SYS }))[0]?.id;
    if (!organization) {
      organization = 'ucc_org';
      await ql.insert('sys_organization', { id: organization, name: 'Group', slug: 'ucc-group' }, SYS);
    }
    const unit = (id: string, name: string, kind: string, parent?: string) => ql.insert(UNIT, {
      id, name, kind, active: true, organization_id: organization, ...(parent ? { parent_business_unit_id: parent } : {}),
    }, SYS);
    await unit('ucc_group', 'Group', 'company');
    await unit('ucc_east', 'East', 'department', 'ucc_group');
    beforeUnits = await Promise.all(['office', 'company'].map((kind) => preview([{ unitId: 'ucc_east', kind }])));
    await ql.update(UNIT, { id: 'ucc_east', kind: 'company' }, SYS);
    await unit('ucc_east_sales', 'East sales', 'department', 'ucc_east');
    await unit('ucc_south', 'South', 'company', 'ucc_group');
    await ql.insert('sys_business_unit_member', { user_id: zhangId, business_unit_id: 'ucc_east_sales', is_primary: true }, SYS);
    account = await create(ACCOUNT, {});
    contact = await create(CONTACT, { account });
    expect(await companyOf(ACCOUNT, account)).toBe('ucc_east');
  }, 180_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('says nothing in an organization with one company, also when it gets its second', () => {
    expect(beforeUnits).toEqual([{ companies: [], groups: [] }, { companies: [], groups: [] }]);
  });

  it('a department under another company: its people change, their records only by a move', async () => {
    const { companies, groups } = await preview([{ unitId: 'ucc_east_sales', parentId: 'ucc_south' }]);
    expect(companies).toEqual([{ id: 'ucc_east', name: 'East' }, { id: 'ucc_south', name: 'South' }]);
    expect(mine(groups)).toEqual([{
      reason: 'people',
      from: { id: 'ucc_east', name: 'East' },
      to: { id: 'ucc_south', name: 'South' },
      people: 1,
      unitIds: ['ucc_east_sales'],
      objects: [{ object: ACCOUNT, label: 'Account', count: 1, along: [{ object: CONTACT, label: 'Contact' }] }],
    }]);

    await call(admin, 'PATCH', `${UNIT}/ucc_east_sales`, { parent_business_unit_id: 'ucc_south' });
    // How the Console reads the records the group counted, after the save.
    const idsOf = async (of: string, where: Record<string, unknown>): Promise<string[]> =>
      (await call(admin, 'POST', `${of}/query`, { where, fields: ['id'], limit: 500 })).records.map((record: { id: string }) => record.id);
    const owners = await idsOf('sys_user', { primary_business_unit_id: { $in: groups[0].unitIds } });
    expect(owners).toEqual([zhangId]);
    expect(await idsOf(ACCOUNT, { owner_id: { $in: owners }, [COLUMN]: groups[0].from.id })).toEqual([account]);
    // The save moved nothing; what the person creates from then on is of the company it said.
    expect(await companyOf(ACCOUNT, account)).toBe('ucc_east');
    expect(await companyOf(ACCOUNT, await create(ACCOUNT, {}))).toBe('ucc_south');

    // As the Console does it: by the administrator who saved the unit, whatever company they belong to.
    const report = await call(admin, 'POST', `${ACCOUNT}/move-company`, { ids: [account], companyId: 'ucc_south', details: [CONTACT] });
    expect(report).toMatchObject({ updated: 1, failed: 0 });
    expect(await companyOf(CONTACT, contact)).toBe('ucc_south');
  });

  it('a company that becomes a department of another: every record of it is meant, for the company above', async () => {
    // South goes under East, and stops being a company.
    const change = { kind: 'department', parent_business_unit_id: 'ucc_east' };
    const { companies, groups } = await preview([{ unitId: 'ucc_south', kind: change.kind, parentId: change.parent_business_unit_id }]);
    expect(companies).toEqual([{ id: 'ucc_east', name: 'East' }]);
    expect(mine(groups)).toEqual([{
      reason: 'unit',
      from: { id: 'ucc_south', name: 'South' },
      to: { id: 'ucc_east', name: 'East' },
      people: 1,
      objects: [
        { object: ACCOUNT, label: 'Account', count: 2, along: [] },
        { object: CONTACT, label: 'Contact', count: 1, along: [] },
      ],
    }]);

    await call(admin, 'PATCH', `${UNIT}/ucc_south`, change);
    // Left behind, the record keeps the unit it was given, and a new record does not get it.
    expect(await companyOf(ACCOUNT, account)).toBe('ucc_south');
    expect(await companyOf(CONTACT, await create(CONTACT, { account }))).toBe('ucc_east');
    // It can be moved at any time.
    expect(await call(zhang, 'POST', `${ACCOUNT}/move-company`, { ids: [account], companyId: 'ucc_east' })).toMatchObject({ updated: 1 });
    expect(await companyOf(ACCOUNT, account)).toBe('ucc_east');
  });

  it('refuses a unit nobody can see, and writes nothing', async () => {
    await preview([{ unitId: 'ucc_nowhere', kind: 'department' }], 400);
    await preview([], 400);
    const before = await ql.findOne(UNIT, { where: { id: 'ucc_east' }, ...SYS });
    await preview([{ unitId: 'ucc_east', kind: 'department' }]);
    expect(await ql.findOne(UNIT, { where: { id: 'ucc_east' }, ...SYS })).toEqual(before);
  });
});
