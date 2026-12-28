// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44096, ADR-0117 D6, the note of 2026-12-27] An approval addressed to a
// position goes to the holders the record's company leads to, over HTTP on a
// real boot of one organization.
//
//   Group (division, top)          the head manages here
//   ├─ East                        East's manager
//   └─ South                       South's manager
//      └─ Suzhou (added last)      nobody manages here
//
// The organization starts with no company, then South is one, then East: with
// none and with one every manager is asked, as before. A step pending when East
// becomes the second company loses East's manager at once.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineFlow, defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';

const SYS = { context: { isSystem: true } } as const;
const QUOTE = 'abc_quote';

const app = defineStack({
  manifest: { id: 'com.dogfood.approvers-by-company', namespace: 'abc', version: '0.0.0', type: 'app', name: 'Approvers by company' },
  requires: ['automation', 'triggers'],
  objects: [ObjectSchema.create({
    name: QUOTE, label: 'Quote', sharingModel: 'private', fields: { name: Field.text({ label: 'Name', required: true }) },
  })],
  positions: [{ name: 'abc_manager', label: 'Sales manager' }],
  flows: [defineFlow({
    name: 'abc_quote_flow', label: 'Quote approval', type: 'autolaunched', status: 'active',
    nodes: [
      { id: 'start', type: 'start', label: 'On Create', config: { objectName: QUOTE, triggerType: 'record-after-create' } },
      {
        id: 'manager', type: 'approval', label: 'Sales manager',
        config: { approvers: [{ type: 'position', value: 'abc_manager' }], behavior: 'first_response', lockRecord: false, recallBy: 'record_editors' },
      },
      { id: 'approved', type: 'end', label: 'Approved' },
      { id: 'rejected', type: 'end', label: 'Rejected' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'manager' },
      { id: 'e2', source: 'manager', target: 'approved', label: 'approve' },
      { id: 'e3', source: 'manager', target: 'rejected', label: 'reject' },
    ],
  })],
});

const baseline = PermissionSetSchema.parse({
  name: 'abc_baseline', label: 'Own quotes',
  objects: { [QUOTE]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false } },
});

/** The licence service a build that counts companies asks; one that does not count them asks nothing. */
const anyNumberOfCompanies = {
  name: 'com.dogfood.any-number-of-companies', version: '0.0.0', type: 'standard' as const, providesServices: ['multi-company-gate'],
  init: async (ctx: any) => { ctx.registerService('multi-company-gate', { companiesAllowed: () => ({ allowed: 'unlimited' }) }); },
};

const PEOPLE = ['east', 'south', 'head', 'south-rep', 'suzhou-rep', 'free-rep'] as const;
type Person = (typeof PEOPLE)[number];

describe('[#44096] a position\'s approvers, by the company of the record', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  let organization: string;
  const token = {} as Record<Person, string>;
  const id = {} as Record<Person, string>;

  const write = async (method: 'POST' | 'PATCH', path: string, body: unknown) => {
    const res = await stack.apiAs(admin, method, `/data/${path}`, body);
    expect(res.status, await res.clone().text()).toBeLessThan(300);
  };
  /** A quote `person` creates, with the pending request it opened. */
  const quote = async (person: Person, name: string) => {
    const res = await stack.apiAs(token[person], 'POST', `/data/${QUOTE}`, { name });
    expect(res.status, await res.clone().text()).toBe(201);
    const body = (await res.json()) as any;
    const record = String(body.id ?? body.record?.id);
    const [request] = await ql.find('sys_approval_request', { where: { record_id: record, status: 'pending' }, ...SYS });
    const stored = await ql.findOne(QUOTE, { where: { id: record }, ...SYS });
    return { record, request: String(request?.id), company: (stored?.owning_company_id ?? null) as string | null };
  };
  type Quote = Awaited<ReturnType<typeof quote>>;
  /** What `person` meets at every door: their inbox, the request, the record by id and in the list. */
  const meets = async (person: Person, { record, request }: Quote) => {
    const json = async (path: string) => (await stack.apiAs(token[person], 'GET', path)).json() as Promise<any>;
    const rows = (body: any): any[] => body.records ?? body.data ?? body.requests ?? body;
    return {
      inbox: rows(await json('/approvals/requests?status=pending')).some((row) => row.id === request),
      request: (await stack.apiAs(token[person], 'GET', `/approvals/requests/${request}`)).status,
      record: (await stack.apiAs(token[person], 'GET', `/data/${QUOTE}/${record}`)).status,
      listed: rows(await json(`/data/${QUOTE}`)).some((row) => row.id === record),
    };
  };
  const ASKED = { inbox: true, request: 200, record: 200, listed: true };
  const NOT_ASKED = { inbox: false, request: 404, record: 404, listed: false };
  const decide = (person: Person, { request }: Quote) => stack.apiAs(token[person], 'POST', `/approvals/requests/${request}/approve`, {});
  const refused = async (person: Person, asked: Quote) => {
    const res = await decide(person, asked);
    expect([403, 404], await res.clone().text()).toContain(res.status);
    expect((await ql.findOne('sys_approval_request', { where: { id: asked.request }, ...SYS })).status).toBe('pending');
  };
  const approved = async (person: Person, asked: Quote) => {
    const res = await decide(person, asked);
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await ql.findOne('sys_approval_request', { where: { id: asked.request }, ...SYS })).status).toBe('approved');
  };

  beforeAll(async () => {
    stack = await bootStack(app as unknown as Parameters<typeof bootStack>[0], {
      automation: true,
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, baseline], fallbackPermissionSet: baseline.name,
      }),
      extraPlugins: [new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin(), anyNumberOfCompanies],
    });
    admin = await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
    organization = (await (await stack.kernel.getServiceAsync<{ defaultOrgId(): Promise<string | null> }>('tenancy')).defaultOrgId())!;
    for (const person of PEOPLE) {
      token[person] = await stack.signUp(`abc-${person}@verify.test`);
      id[person] = (await ql.findOne('sys_user', { where: { email: `abc-${person}@verify.test` }, ...SYS })).id;
    }
    const own = { organization_id: organization };
    for (const [unit, parent] of [['abc_group', null], ['abc_east', 'abc_group'], ['abc_south', 'abc_group']] as const) {
      await ql.insert('sys_business_unit', { id: unit, name: unit, kind: 'division', parent_business_unit_id: parent, active: true, ...own }, SYS);
    }
    for (const [person, unit] of [['east', 'abc_east'], ['south', 'abc_south'], ['head', 'abc_group']] as const) {
      await ql.insert('sys_user_position', { user_id: id[person], position: 'abc_manager', business_unit_id: unit, ...own }, SYS);
    }
    await ql.insert('sys_business_unit_member', { user_id: id['south-rep'], business_unit_id: 'abc_south', is_primary: true, ...own }, SYS);
  }, 240_000);

  afterAll(async () => { await stack?.stop?.(); });

  let pending: Quote;

  it('with no company, and with one, every manager in the organization is asked', async () => {
    const none = await quote('south-rep', 'no company yet');
    expect(none.company).toBeNull();
    for (const person of ['east', 'south', 'head'] as const) expect(await meets(person, none), person).toEqual(ASKED);

    await write('PATCH', 'sys_business_unit/abc_south', { kind: 'company' });
    pending = await quote('south-rep', 'pending before the second company');
    expect(pending.company).toBe('abc_south');
    for (const person of ['east', 'south', 'head'] as const) expect(await meets(person, pending), person).toEqual(ASKED);
    // East's manager decides one, as today.
    await approved('east', none);
  });

  it('⭐ a step pending when the second company starts to count: East\'s manager can neither read nor decide it, South\'s can', async () => {
    await write('PATCH', 'sys_business_unit/abc_east', { kind: 'company' });
    expect(await meets('east', pending)).toEqual(NOT_ASKED);
    expect(await meets('head', pending)).toEqual(NOT_ASKED);
    await refused('east', pending);
    expect(await meets('south', pending)).toEqual(ASKED);
    await approved('south', pending);
  });

  it('⭐ South\'s quote goes to South\'s manager; East\'s is not asked, cannot open the record and is refused', async () => {
    const asked = await quote('south-rep', 'a quote of South');
    expect(asked.company).toBe('abc_south');
    expect(await meets('east', asked)).toEqual(NOT_ASKED);
    expect(await meets('head', asked)).toEqual(NOT_ASKED);
    await refused('east', asked);
    expect(await meets('south', asked)).toEqual(ASKED);
    await approved('south', asked);
  });

  it('being asked through the position is no right to recall the request; an edit right on the record is, in either company', async () => {
    const asked = await quote('south-rep', 'a quote nobody edits but its owner');
    const recall = async (person: Person) => (await stack.apiAs(token[person], 'POST', `/approvals/requests/${asked.request}/recall`, {})).status;
    const status = async () => (await ql.findOne('sys_approval_request', { where: { id: asked.request }, ...SYS })).status;
    expect(await meets('south', asked)).toEqual(ASKED);
    expect([await recall('south'), await recall('east'), await status()]).toEqual([403, 404, 'pending']);

    await ql.insert('sys_record_share', {
      object_name: QUOTE, record_id: asked.record, recipient_type: 'user', recipient_id: id.east, access_level: 'edit',
      source: 'manual', organization_id: organization,
    }, SYS);
    const served = (await (await stack.apiAs(token.east, 'GET', `/approvals/requests/${asked.request}`)).json()) as any;
    expect((served.data ?? served).viewer).toMatchObject({ can_act: false, can_recall_as_editor: true });
    await refused('east', asked);
    expect([await recall('south'), await recall('east'), await status()]).toEqual([403, 200, 'recalled']);
  });

  it('⭐ with no manager in the company the one above is asked, and with no company the top of the group', async () => {
    await write('POST', 'sys_business_unit', { name: 'abc_suzhou', kind: 'company', parent_business_unit_id: 'abc_south' });
    const suzhou = (await ql.findOne('sys_business_unit', { where: { name: 'abc_suzhou' }, ...SYS })).id;
    await write('POST', 'sys_business_unit_member', { user_id: id['suzhou-rep'], business_unit_id: suzhou, is_primary: true });
    const below = await quote('suzhou-rep', 'a quote of Suzhou');
    expect(below.company).toBe(suzhou);
    expect(await meets('east', below)).toEqual(NOT_ASKED);
    await refused('east', below);
    expect(await meets('south', below)).toEqual(ASKED);

    const unmarked = await quote('free-rep', 'a quote of no company');
    expect(unmarked.company).toBeNull();
    for (const person of ['east', 'south'] as const) {
      expect(await meets(person, unmarked), person).toEqual(NOT_ASKED);
      await refused(person, unmarked);
    }
    expect(await meets('head', unmarked)).toEqual(ASKED);
    await approved('head', unmarked);
  });
});
