// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Department membership and unit deletion, through the doors an administrator
 * uses: the data API the Setup pages call.
 *
 *  - A person has one primary department. A second one added with only the
 *    person and the unit (what "Add to business unit" on the user page sends)
 *    leaves the first primary; turning the flag on for the second moves it. The
 *    first one is sent as the create form sends it: the untouched checkbox as
 *    `false`.
 *  - Nobody is added to a unit that is switched off.
 *  - A unit with members, or that owns records, is not deleted; switching it
 *    off works and leaves both in place.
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
    stack = await bootShowcase({});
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

  it('a unit with members, and a unit that owns records, answer 409 on delete; both can be switched off', async () => {
    const withMembers = await call('DELETE', `${UNIT}/${units.East}`);
    expect(withMembers.status, JSON.stringify(withMembers.body)).toBe(409);
    expect(JSON.stringify(withMembers.body)).toContain('DELETE_RESTRICTED');

    const owner = await call('POST', UNIT, { name: 'Rules Owner', kind: 'department' });
    const ownerId = created(owner);
    const account = await ql.insert('showcase_account', { name: 'Owned by a unit', owning_business_unit_id: ownerId }, { context: SYS });
    const owning = async () =>
      (await ql.findOne('showcase_account', { where: { id: account.id }, context: SYS }))?.owning_business_unit_id;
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
