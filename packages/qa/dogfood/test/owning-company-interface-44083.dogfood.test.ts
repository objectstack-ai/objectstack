// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44083, ADR-0117] What the Console reads to show the company of a record, on
// a real boot and as a plain member: the one answer that turns it on, the
// company's name in the record header, the list's filter, and a report by
// company with the records that have none in a row of their own.
//
// The Console's own half (which screen shows it, and where) is pinned in the ui
// packages' `*-44083.test.tsx`.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const SYS = { context: { isSystem: true } } as const;
const DEAL = 'oci_deal';

const app = defineStack({
  manifest: {
    id: 'com.dogfood.owning-company-interface',
    namespace: 'oci',
    version: '0.0.0',
    type: 'app',
    name: 'Owning Company Interface Fixture',
    description: 'Deals of a group whose second company is added later.',
  },
  objects: [ObjectSchema.create({
    name: DEAL,
    label: 'Deal',
    pluralLabel: 'Deals',
    sharingModel: 'public_read_write',
    fields: { name: Field.text({ label: 'Name', required: true }), amount: Field.number({ label: 'Amount' }) },
  })],
});

const baseline = PermissionSetSchema.parse({
  name: 'oci_baseline',
  label: 'OCI baseline',
  objects: { [DEAL]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
});

describe('[#44083] the company of a record, as the Console reads it', () => {
  let stack: VerifyStack;
  let ql: any;
  let organization: string;
  const token = { east: '', nomad: '', partner: '' };

  const unit = (id: string, name: string, kind: string, extra: Record<string, unknown> = {}) =>
    ql.insert('sys_business_unit', { id, name, kind, active: true, organization_id: organization, ...extra }, SYS);
  const json = async (who: keyof typeof token, method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token[who], method, path, body);
    const answer = (await res.json()) as any;
    expect(res.status, JSON.stringify(answer)).toBeLessThan(300);
    return answer;
  };
  const answerOf = async (who: keyof typeof token) => {
    const body = await json(who, 'GET', '/auth/me/permissions');
    return (body.data ?? body).hasSeveralCompanies;
  };
  const create = async (who: keyof typeof token, name: string, amount: number) => {
    const answer = await json(who, 'POST', `/data/${DEAL}`, { name, amount });
    return String(answer.id ?? answer.record?.id);
  };

  beforeAll(async () => {
    stack = await bootStack(app as unknown as Parameters<typeof bootStack>[0], {
      companies: 'any-number',
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, baseline],
        fallbackPermissionSet: baseline.name,
      }),
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    // The first account to sign up is the deployment's administrator, so it is nobody of the scene.
    await stack.signUp('oci-first@verify.test');
    token.east = await stack.signUp('oci-east@verify.test');
    token.nomad = await stack.signUp('oci-nomad@verify.test');

    token.partner = await stack.signUp('oci-partner@verify.test');
    const partner = await ql.findOne('sys_user', { where: { email: 'oci-partner@verify.test' }, ...SYS });
    const membership = await ql.findOne('sys_member', { where: { user_id: partner.id }, ...SYS });
    await ql.update('sys_member', { id: membership.id, role: 'external' }, SYS);

    const me = await json('east', 'GET', '/auth/me/permissions');
    organization = (me.data ?? me).tenantId;
    expect(organization, 'the member works in an organization').toBeTruthy();
    const east = await ql.findOne('sys_user', { where: { email: 'oci-east@verify.test' }, ...SYS });

    await unit('oci_east', 'East Ltd', 'company');
    await unit('oci_sales', 'East sales', 'department', { parent_business_unit_id: 'oci_east' });
    await ql.insert('sys_business_unit_member', { user_id: east.id, business_unit_id: 'oci_sales', is_primary: true }, SYS);
  }, 180_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('a member is answered false with one company, and true from the second on', async () => {
    expect(await answerOf('east')).toBe(false);

    // A company of another organization says nothing about this one.
    await ql.insert('sys_organization', { id: 'oci_other', name: 'Other', slug: 'oci-other' }, SYS);
    await unit('oci_foreign', 'Foreign Ltd', 'company', { organization_id: 'oci_other' });
    expect(await answerOf('east')).toBe(false);

    await unit('oci_south', 'South Ltd', 'company');
    expect(await answerOf('east')).toBe(true);
    // The organization's answer, not the person's: a member of no unit gets it too.
    expect(await answerOf('nomad')).toBe(true);
    // An external member reads no unit, and is not told that there are two.
    const units = await stack.apiAs(token.partner, 'GET', '/data/sys_business_unit');
    expect(units.status).toBe(403);
    expect(await answerOf('partner')).toBe(false);
  });

  it('a member reads the company by name, filters by it, and reports by it', async () => {
    const ours = await create('east', 'ours', 10);
    await create('nomad', 'nobody\'s', 5);

    const one = await json('east', 'GET', `/data/${DEAL}/${ours}?expand=owning_company_id`);
    expect((one.record ?? one).owning_company_id).toMatchObject({ id: 'oci_east', name: 'East Ltd' });

    const filter = encodeURIComponent(JSON.stringify({ owning_company_id: 'oci_east' }));
    const list = await json('east', 'GET', `/data/${DEAL}?$filter=${filter}`);
    expect(list.records.map((r: any) => r.name)).toEqual(['ours']);

    const report = await json('east', 'POST', '/analytics/dataset/query', {
      dataset: {
        name: 'deals_by_company', label: 'Deals by company', object: DEAL,
        dimensions: [{ name: 'company', label: 'Company', field: 'owning_company_id', type: 'lookup' }],
        measures: [{ name: 'cnt', label: 'Count', aggregate: 'count' }, { name: 'total', label: 'Amount', aggregate: 'sum', field: 'amount' }],
      },
      selection: { dimensions: ['company'], measures: ['cnt', 'total'], totals: { groupings: [[]] } },
    });
    const { rows, totals } = report.data ?? report;
    const byCompany = new Map(rows.map((r: any) => [r.company ?? null, [Number(r.cnt), Number(r.total)]]));
    expect(byCompany.get('East Ltd')).toEqual([1, 10]);
    expect(rows).toHaveLength(2);
    expect([...byCompany.values()]).toContainEqual([1, 5]);
    expect(JSON.stringify(totals)).toMatch(/15/);
  });
});
