// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Department membership and unit deletion, through the doors an administrator
 * uses: the data API the Setup pages call.
 *
 *  - A person has at most one primary department in an organization. A second one added with only the
 *    person and the unit (what "Add to business unit" on the user page sends)
 *    leaves the first primary; turning the flag on for the second moves it. The
 *    first one is sent as the create form sends it: the untouched checkbox as
 *    `false`.
 *  - Nobody is added to a unit that is switched off. The unit is judged on what
 *    the writer reads, so with two organizations a unit outside the writer's
 *    reach answers as an unknown one (the second block below).
 *  - A unit with members, or a company that owns records, is not deleted; switching it
 *    off works and leaves both in place. A unit that is still somebody's primary one
 *    says so, in the reader's language, and names the people.
 *
 * The rules themselves, on every write shape, are pinned on a real engine in
 * `packages/plugins/plugin-sharing/src/business-unit-member-write-rules.test.ts`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

const SYS = { isSystem: true };
const EMAIL = 'bu-member-rules@verify.test';
const MEMBER = '/data/sys_business_unit_member';
const UNIT = '/data/sys_business_unit';

describe('department membership rules and unit deletion over HTTP', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  let userId: string;
  const units: Record<string, string> = {};

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(admin, method, path, body);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
  };
  const created = (r: { body: any }): string => r.body?.id ?? r.body?.record?.id ?? r.body?.data?.id ?? r.body?.data?.record?.id;
  const primaries = async (): Promise<string[]> =>
    (await ql.find('sys_business_unit_member', { where: { user_id: userId, is_primary: true }, context: SYS }))
      .map((r: any) => r.business_unit_id);
  const projected = async (): Promise<unknown> =>
    (await ql.findOne('sys_user', { where: { id: userId }, context: SYS }))?.primary_business_unit_id ?? null;

  beforeAll(async () => {
    stack = await bootShowcase({ companies: 'any-number' });
    admin = await stack.signIn();
    await stack.signUp(EMAIL);
    ql = await stack.kernel.getServiceAsync('objectql');
    userId = (await ql.findOne('sys_user', { where: { email: EMAIL }, context: SYS }))?.id;
    expect(userId, 'the signed-up user resolves').toBeTruthy();
    for (const name of ['East', 'South', 'Closed']) {
      const res = await call('POST', UNIT, { name: `Rules ${name}`, kind: 'department' });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      units[name] = created(res);
    }
    expect((await call('PATCH', `${UNIT}/${units.Closed}`, { active: false })).status).toBe(200);
  }, 120_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('the first department is the primary one, a second leaves it so, and turning the second on moves the flag', async () => {
    const first = await call('POST', MEMBER, { user_id: userId, business_unit_id: units.East, is_primary: false });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const second = await call('POST', MEMBER, { user_id: userId, business_unit_id: units.South });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(await primaries()).toEqual([units.East]);
    expect(await projected()).toBe(units.East);

    const moved = await call('PATCH', `${MEMBER}/${created(second)}`, { is_primary: true });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(await primaries()).toEqual([units.South]);
    expect(await projected()).toBe(units.South);
  });

  it('adding someone to a switched-off unit answers 400 naming the field and the unit', async () => {
    const res = await call('POST', MEMBER, { user_id: userId, business_unit_id: units.Closed });
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    const text = JSON.stringify(res.body);
    expect(text).toContain('VALIDATION_FAILED');
    expect(text).toContain('business_unit_id');
    expect(text).toContain('Rules Closed');
  });

  it("a unit that is still somebody's primary one answers 409 on delete, naming the people in the reader's language", async () => {
    // The case above left South the person's primary unit.
    expect(await projected()).toBe(units.South);
    const name = (await ql.findOne('sys_user', { where: { id: userId }, context: SYS }))?.name as string;
    const res = await stack.api(`${UNIT}/${units.South}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${admin}`, 'Accept-Language': 'zh-CN' },
    });
    const body = (await res.json()) as any;
    expect(res.status, JSON.stringify(body)).toBe(409);
    expect(body).toMatchObject({ code: 'DELETE_RESTRICTED', dependentObject: 'sys_user', dependentCount: 1 });
    expect(body.error).toContain(name);
    expect(body.error).toContain('主属业务单元');
    expect(await projected()).toBe(units.South);
    expect((await ql.find('sys_business_unit', { where: { id: units.South }, context: SYS })).length).toBe(1);
  });

  it('a unit with members, and a company that owns records, answer 409 on delete; both can be switched off', async () => {
    const withMembers = await call('DELETE', `${UNIT}/${units.East}`);
    expect(withMembers.status, JSON.stringify(withMembers.body)).toBe(409);
    expect(JSON.stringify(withMembers.body)).toContain('DELETE_RESTRICTED');

    const owner = await call('POST', UNIT, { name: 'Rules Owner', kind: 'company' });
    const ownerId = created(owner);
    const account = await ql.insert('showcase_account', { name: 'Owned by a company', owning_company_id: ownerId }, { context: SYS });
    const owning = async () =>
      (await ql.findOne('showcase_account', { where: { id: account.id }, context: SYS }))?.owning_company_id;
    expect(await owning()).toBe(ownerId);
    const withRecords = await call('DELETE', `${UNIT}/${ownerId}`);
    expect(withRecords.status, JSON.stringify(withRecords.body)).toBe(409);
    expect(JSON.stringify(withRecords.body)).toContain('DELETE_RESTRICTED');
    expect(await owning()).toBe(ownerId);

    for (const id of [units.East, ownerId]) {
      expect((await call('PATCH', `${UNIT}/${id}`, { active: false })).status).toBe(200);
    }
    expect(await owning()).toBe(ownerId);
  });
});

describe('membership writes in one of two organizations over HTTP', () => {
  const ORG_ADMIN = 'bu-member-org-admin@verify.test';
  const OTHER_ADMIN = 'bu-member-other-admin@verify.test';
  let stack: VerifyStack;
  let ql: any;
  let token: string;
  let personId: string;
  let orgId: string;
  const units: Record<'own' | 'ownClosed' | 'far' | 'farClosed', string> = { own: '', ownClosed: '', far: '', farClosed: '' };

  const call = async (method: string, path: string, body: unknown) => {
    const res = await stack.apiAs(token, method, path, body);
    return { status: res.status, text: await res.text() };
  };
  const organization = async (tok: string, slug: string): Promise<string> => {
    const made = await stack.apiAs(tok, 'POST', '/auth/organization/create', { name: slug, slug });
    expect(made.status, await made.clone().text()).toBe(200);
    const id = String(((await made.json()) as { id: string }).id);
    const active = await stack.apiAs(tok, 'POST', '/auth/organization/set-active', { organizationId: id });
    expect(active.status, await active.clone().text()).toBe(200);
    return id;
  };
  const unit = async (organizationId: string, name: string, active: boolean): Promise<string> =>
    String((await ql.insert('sys_business_unit', { name, kind: 'department', active, organization_id: organizationId }, { context: { ...SYS, tenantId: organizationId } })).id);

  beforeAll(async () => {
    stack = await bootShowcase({ multiTenant: 'posture-only' });
    ql = await stack.kernel.getServiceAsync('objectql');
    token = await stack.signUp(ORG_ADMIN);
    orgId = await organization(token, 'bu-rules-one');
    const other = await organization(await stack.signUp(OTHER_ADMIN), 'bu-rules-two');
    personId = String((await ql.findOne('sys_user', { where: { email: ORG_ADMIN }, context: SYS })).id);
    units.own = await unit(orgId, 'Own Open', true);
    units.ownClosed = await unit(orgId, 'Own Closed', false);
    units.far = await unit(other, 'Far Open', true);
    units.farClosed = await unit(other, 'Far Closed', false);
  }, 180_000);

  afterAll(async () => { await stack?.stop?.(); });

  it("a unit outside the writer's reach answers as an unknown one, on create and on edit", async () => {
    const mine = await call('POST', MEMBER, { user_id: personId, business_unit_id: units.own });
    expect(mine.status, mine.text).toBe(201);
    const [member] = await ql.find('sys_business_unit_member', { where: { user_id: personId }, context: SYS });
    const doors: Record<string, (unitId: string) => Promise<{ status: number; text: string }>> = {
      create: (unitId) => call('POST', MEMBER, { user_id: personId, business_unit_id: unitId }),
      edit: (unitId) => call('PATCH', `${MEMBER}/${member.id}`, { business_unit_id: unitId }),
    };
    for (const [door, write] of Object.entries(doors)) {
      const answers = [];
      for (const unitId of ['no_such_unit', units.far, units.farClosed]) {
        const a = await write(unitId);
        answers.push({ status: a.status, text: a.text.replaceAll(unitId, 'SENT') });
      }
      expect(answers[0].status, `${door}: ${answers[0].text}`).toBe(400);
      expect(answers[0].text).toContain('reference_not_found');
      expect(answers[1], door).toEqual(answers[0]);
      expect(answers[2], door).toEqual(answers[0]);
    }
    const stored = await ql.find('sys_business_unit_member', { where: { user_id: personId }, context: SYS });
    expect(stored.map((r: any) => r.business_unit_id)).toEqual([units.own]);
  });

  it('a switched-off unit in reach keeps its clear refusal, and so does one a system writer names', async () => {
    const res = await call('POST', MEMBER, { user_id: personId, business_unit_id: units.ownClosed });
    expect(res.status, res.text).toBe(400);
    expect(res.text).toContain('Own Closed');
    await expect(ql.insert('sys_business_unit_member', { user_id: personId, business_unit_id: units.farClosed }, { context: SYS }))
      .rejects.toThrow("'Far Closed' is switched off");
  });
});
