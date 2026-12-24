// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42796] The example the showcase SHIPS of adding a field to Users and to
 * Organizations works, over HTTP.
 *
 * What the write guard and the permission layer do with such fields in general is
 * `package-added-identity-fields.dogfood.test.ts`, on a package made for that
 * test. This file holds what a developer copies from the showcase: its two
 * fields, its lock, and the position that keeps the edit. One ordered suite.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';
import { showcaseAppDefaultSecurity } from './showcase-security.js';

const SYS = { isSystem: true } as const;
const NUMBER = 'showcase_employee_number';
const COST_CENTER = 'showcase_cost_center';
const LOCK = 'showcase_employee_number_lock';
const PEOPLE_ADMIN = 'showcase_people_admin';

let stack: VerifyStack;
let ql: any;
let admin: string;
let member: string;
let adminId: string;
let memberId: string;
let orgId: string;

async function call(token: string, method: string, path: string, body?: unknown) {
  const res = await stack.apiAs(token, method, path, body);
  const json: any = await res.json().catch(() => ({}));
  const error = typeof json?.error === 'object' && json.error ? json.error : { code: json?.code, message: json?.error };
  return { status: res.status, code: error.code, message: String(error.message ?? ''), body: json };
}
const saveNumber = (token: string, id: string, value: string) =>
  call(token, 'PATCH', `/data/sys_user/${id}`, { [NUMBER]: value });
const stored = async (object: string, id: string, field: string) =>
  (await ql.findOne(object, { where: { id }, context: SYS }))?.[field] ?? null;
const suggestion = async () => {
  const { body } = await call(admin, 'GET', '/security/suggested-bindings');
  return body.data.suggestions.find((row: any) => row.permission_set_name === LOCK);
};
const LOCKED = {
  status: 403,
  code: 'PERMISSION_DENIED',
  message: expect.stringMatching(new RegExp(`Field write denied.*${NUMBER}`)),
};

beforeAll(async () => {
  // The security wiring `os dev` gives this app: its own first default set is in force.
  stack = await bootShowcase({ security: showcaseAppDefaultSecurity() });
  ql = await stack.kernel.getServiceAsync('objectql');
  admin = await stack.signIn();
  adminId = String((await call(admin, 'GET', '/auth/get-session')).body.user.id);
  const email = 'member@showcase-fields.test';
  member = await stack.signUp(email, 'Member!Pass123', 'Member');
  memberId = String((await ql.findOne('sys_user', { where: { email }, context: SYS })).id);
  orgId = String((await ql.findOne('sys_member', { where: { user_id: memberId }, context: SYS })).organization_id);
}, 300_000);

afterAll(async () => {
  await stack?.stop?.();
});

describe('#42796: the fields the showcase adds to Users and Organizations', () => {
  it('serves the organization field in the group the showcase brings, and the user field in none', async () => {
    const served = async (object: string) => {
      const { body } = await call(admin, 'GET', `/meta/object/${object}`);
      return body.item ?? body.data?.item ?? body.data ?? body;
    };
    const org = await served('sys_organization');
    expect(org.fields[COST_CENTER]).toMatchObject({ type: 'text', label: 'Cost Center' });
    const keys = org.fieldGroups.map((group: any) => group.key);
    expect(keys[keys.indexOf('configuration') + 1]).toBe('showcase_finance');
    expect(org.fieldGroups.find((group: any) => group.key === 'showcase_finance').fields).toEqual([COST_CENTER]);

    const user = await served('sys_user');
    expect(user.fields[NUMBER]).toMatchObject({ type: 'text', label: 'Employee Number' });
    expect(user.fieldGroups ?? []).toEqual([]);
  });

  it('before the lock is accepted an administrator and the person save, each within their rows', async () => {
    expect((await suggestion()).status).toBe('pending');
    expect((await saveNumber(admin, memberId, 'E-1')).status).toBe(200);
    expect((await saveNumber(member, memberId, 'E-2')).status).toBe(200);
    expect(await stored('sys_user', memberId, NUMBER)).toBe('E-2');
    expect((await saveNumber(member, adminId, 'E-3')).status).toBe(403);
    expect(await stored('sys_user', adminId, NUMBER)).toBeNull();

    expect((await call(admin, 'PATCH', `/data/sys_organization/${orgId}`, { [COST_CENTER]: 'CC-1' })).status).toBe(200);
    expect(await stored('sys_organization', orgId, COST_CENTER)).toBe('CC-1');
    expect(await call(member, 'PATCH', `/data/sys_organization/${orgId}`, { [COST_CENTER]: 'CC-2' }))
      .toMatchObject({ status: 403, code: 'PERMISSION_DENIED' });
    expect(await stored('sys_organization', orgId, COST_CENTER)).toBe('CC-1');
  });

  it('refuses one employee number on two people', async () => {
    expect(await saveNumber(admin, adminId, 'E-2')).toMatchObject({ status: 409, code: 'UNIQUE_VIOLATION' });
  });

  it('once accepted the lock holds for the person and the administrator, until the position is given', async () => {
    expect((await call(admin, 'POST', `/security/suggested-bindings/${(await suggestion()).id}/confirm`)).status).toBe(200);
    expect(await saveNumber(member, memberId, 'E-4')).toMatchObject(LOCKED);
    expect(await saveNumber(admin, memberId, 'E-4')).toMatchObject(LOCKED);
    expect(await stored('sys_user', memberId, NUMBER)).toBe('E-2');

    expect((await call(admin, 'POST', '/data/sys_user_position', { user_id: adminId, position: PEOPLE_ADMIN })).status).toBe(201);
    expect((await saveNumber(admin, memberId, 'E-4')).status).toBe(200);
    expect(await stored('sys_user', memberId, NUMBER)).toBe('E-4');
    expect(await saveNumber(member, memberId, 'E-5')).toMatchObject(LOCKED);
  });

  it('the position opens the field, not another person\'s record', async () => {
    expect((await call(admin, 'POST', '/data/sys_user_position', { user_id: memberId, position: PEOPLE_ADMIN })).status).toBe(201);
    expect((await saveNumber(member, memberId, 'E-6')).status).toBe(200);
    expect(await saveNumber(member, adminId, 'E-7')).toMatchObject({ status: 403, code: 'PERMISSION_DENIED' });
    expect(await stored('sys_user', adminId, NUMBER)).toBeNull();
  });
});
