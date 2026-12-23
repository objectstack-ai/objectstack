// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #40107 — on the stock `single` showcase, over HTTP: the last platform
// administrator, who is also the Default Organization's owner, tries to
// revoke their own `admin_full_access` grant.
//
// Before the fix the revoke landed (200): the last-admin guard counted the
// remaining organization owner as an administrator who can sign in, and the
// PLATFORM-admin verdict (`refuseIfPlatformStandingEnds`, #33082) applied to
// the activation-ledger halves only. Afterwards nobody held `studio.access`,
// the owner could not grant it back (403 PERMISSION_DENIED, the assignment
// door refuses that set by name), and the state lasted until the next sign-up
// or restart replayed the `single` bootstrap and silently re-promoted the
// oldest authenticable human.
//
// The ruling on the card (A): refuse the revoke. The grant halves now ask the
// same platform-admin verdict, so what this pins is:
//
//   1. the revoke answers 403 PERMISSION_DENIED and the grant stays, with
//      Studio entry intact;
//   2. an edit that stops the grant counting (its validity window closed)
//      answers the same 403;
//   3. the ban door cannot reach the last platform admin either: an
//      administrator cannot ban themselves, and the ban door is a
//      platform-admin door;
//   4. controls: beside a second `admin_full_access` holder with no end date
//      the revoke lands, and beside one whose grant ends it is refused; on a
//      deployment with a configured platform owner (`OS_PLATFORM_OWNER_EMAIL`)
//      it lands too.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type VerifyStack } from '@objectstack/verify';
import { resetPlatformAdminEmailMemo } from '@objectstack/core';
import { bootShowcase } from './showcase-boot.js';

const ENV = 'OS_PLATFORM_OWNER_EMAIL';
const SYS = { isSystem: true } as const;
const ADMIN_SET = 'admin_full_access';
const SECOND = 'last-grant-second@verify.test';

interface Answer { status: number; body: any }

const codeOf = (a: Answer): unknown => a.body?.error?.code ?? a.body?.code ?? null;
const itemsOf = (a: Answer): any[] => {
  const b = a.body?.data ?? a.body;
  return (Array.isArray(b) ? b : b?.items) ?? [];
};

describe('single posture: the last platform administrator who also owns the Default Organization cannot revoke their own admin_full_access grant', () => {
  const previous = process.env[ENV];
  let dir: string;
  let stack: VerifyStack | undefined;
  let ql: any;
  let admin = '';
  let adminId = '';
  let adminEmail = '';
  let orgId = '';

  const boot = async (db: string, owner?: string): Promise<VerifyStack> => {
    await stack?.stop();
    stack = undefined;
    if (owner === undefined) delete process.env[ENV];
    else process.env[ENV] = owner;
    resetPlatformAdminEmailMemo();
    stack = await bootShowcase({ databaseFile: join(dir, db) });
    ql = await stack.kernel.getServiceAsync('objectql');
    return stack;
  };
  const call = async (token: string, method: string, path: string, body?: unknown): Promise<Answer> => {
    const res = await stack!.apiAs(token, method, path, body);
    const text = await res.text();
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { parsed = text; }
    return { status: res.status, body: parsed };
  };
  const systemPermissionsOf = async (token: string): Promise<string[]> => {
    const res = await call(token, 'GET', '/auth/me/permissions');
    expect(res.status, 'me/permissions answers').toBe(200);
    return ((res.body?.data ?? res.body)?.systemPermissions ?? []) as string[];
  };
  const adminSetHolders = async (): Promise<Array<{ id: string; user_id: string; valid_until: unknown }>> =>
    ((await ql.find('sys_user_permission_set', { where: { permission_set: ADMIN_SET }, context: SYS })) as any[])
      .map((r) => ({ id: String(r.id), user_id: String(r.user_id), valid_until: r.valid_until ?? null }));
  const nameAdmin = async (s: VerifyStack): Promise<void> => {
    admin = await s.signIn();
    const session = (await call(admin, 'GET', '/auth/get-session')).body;
    adminId = String(session?.user?.id ?? '');
    adminEmail = String(session?.user?.email ?? '');
    const orgs = (await ql.find('sys_organization', { where: { slug: 'default' }, context: SYS })) as any[];
    orgId = String(orgs[0]?.id ?? '');
    expect(adminId && adminEmail && orgId, 'the admin and the Default Organization are named').toBeTruthy();
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dogfood-last-grant-revoke-'));
    await nameAdmin(await boot('last-grant-revoke.db'));
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
    if (previous === undefined) delete process.env[ENV];
    else process.env[ENV] = previous;
    resetPlatformAdminEmailMemo();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('guard the guard: single posture, no configured owner; the admin is the one grant holder and owns the Default Organization; only admin_full_access carries studio.access', async () => {
    const tenancy = await stack!.kernel.getServiceAsync<{ posture: string }>('tenancy');
    expect(tenancy.posture).toBe('single');
    expect(process.env[ENV]).toBeUndefined();
    expect((await adminSetHolders()).map((g) => g.user_id)).toEqual([adminId]);
    const memberships = (await ql.find('sys_member', { where: { user_id: adminId }, context: SYS })) as any[];
    expect(memberships.map((m) => [m.organization_id, m.role])).toEqual([[orgId, 'owner']]);

    const perms = await systemPermissionsOf(admin);
    expect(perms).toContain('studio.access');
    expect(perms).toContain('manage_metadata');

    const sets = await call(admin, 'GET', '/meta/permission');
    expect(sets.status).toBe(200);
    expect(itemsOf(sets).filter((s) => (s?.systemPermissions ?? []).includes('studio.access')).map((s) => s.name))
      .toEqual([ADMIN_SET]);
    const positions = await call(admin, 'GET', '/meta/position');
    expect(positions.status).toBe(200);
    expect(itemsOf(positions).filter((p) => JSON.stringify(p).includes(ADMIN_SET)).map((p) => p.name)).toEqual([]);
  });

  it('the revoke is refused (403 PERMISSION_DENIED) and the grant stays: Studio entry and the authoring trail are intact', async () => {
    const [grant] = await adminSetHolders();
    const revoke = await call(admin, 'DELETE', `/data/sys_user_permission_set/${grant.id}`);
    expect({ status: revoke.status, code: codeOf(revoke) }, JSON.stringify(revoke.body))
      .toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    expect((await adminSetHolders()).map((g) => g.user_id), 'the grant is still there').toEqual([adminId]);

    const perms = await systemPermissionsOf(admin);
    expect(perms, 'the Studio entry gate input').toContain('studio.access');
    expect(perms).toContain('manage_metadata');
    expect((await call(admin, 'GET', `/meta/permission/${ADMIN_SET}/history`)).status).toBe(200);
  });

  it('an edit that stops the grant counting (its validity window closed) is refused the same way', async () => {
    const [grant] = await adminSetHolders();
    const past = new Date(Date.now() - 86_400_000).toISOString();
    const expire = await call(admin, 'PATCH', `/data/sys_user_permission_set/${grant.id}`, { valid_until: past });
    expect({ status: expire.status, code: codeOf(expire) }, JSON.stringify(expire.body))
      .toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    const [after] = await adminSetHolders();
    expect(after.valid_until, 'the window is unchanged').toBe(grant.valid_until);
    expect(await systemPermissionsOf(admin)).toContain('studio.access');
  });

  it('the ban door does not reach the last platform admin: an administrator cannot ban themselves', async () => {
    const ban = await call(admin, 'POST', '/auth/admin/ban-user', { userId: adminId });
    expect(ban.status, JSON.stringify(ban.body)).toBe(400);
    const row = (await ql.find('sys_user', { where: { id: adminId }, context: SYS })) as any[];
    expect(row[0]?.banned ? true : false, 'the admin is not banned').toBe(false);
  });

  it('CONTROL: beside a second admin_full_access holder with no end date the revoke lands; beside one whose grant ends it is refused', async () => {
    const invite = await call(admin, 'POST', '/auth/organization/invite-member', {
      email: SECOND, role: 'member', organizationId: orgId,
    });
    expect(invite.status, JSON.stringify(invite.body)).toBe(200);
    const signUp = await stack!.api('/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: SECOND, password: 'Second-Pass-123', name: 'second', invitationId: String(invite.body?.id) }),
    });
    expect(signUp.status, await signUp.clone().text()).toBe(200);
    // Setup, not the subject: the invitation door asks for a verified address,
    // and this harness sends no mail to verify it through.
    const [secondRow] = (await ql.find('sys_user', { where: { email: SECOND }, context: SYS })) as any[];
    await ql.update('sys_user', { id: secondRow.id, email_verified: true }, { context: SYS });
    const second = await stack!.signIn(SECOND, 'Second-Pass-123');
    const accept = await call(second, 'POST', '/auth/organization/accept-invitation', { invitationId: String(invite.body?.id) });
    expect(accept.status, JSON.stringify(accept.body)).toBe(200);
    const secondId = String(((await ql.find('sys_user', { where: { email: SECOND }, context: SYS })) as any[])[0]?.id ?? '');
    expect(secondId).toBeTruthy();

    const grantSecond = await call(admin, 'POST', '/data/sys_user_permission_set', {
      user_id: secondId, permission_set: ADMIN_SET, organization_id: orgId,
      valid_until: '2099-01-01T00:00:00.000Z', reason: 'QA fixture grant',
    });
    expect(grantSecond.status, JSON.stringify(grantSecond.body)).toBe(201);
    expect((await adminSetHolders()).map((g) => g.user_id).sort()).toEqual([adminId, secondId].sort());

    // A set given to a person directly must state its end date, and from that
    // date on nobody would be left: the revoke is refused, naming the way out.
    const own = (await adminSetHolders()).find((g) => g.user_id === adminId)!;
    const early = await call(admin, 'DELETE', `/data/sys_user_permission_set/${own.id}`);
    expect({ status: early.status, code: codeOf(early) }, JSON.stringify(early.body)).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    expect(JSON.stringify(early.body)).toContain('Create another user with the');

    // Setup, not the subject: the second holder stands with no end date, as one
    // given the set in Create User does (that door is off on this host).
    const [granted] = (await adminSetHolders()).filter((g) => g.user_id === secondId);
    await ql.update('sys_user_permission_set', { id: granted.id, valid_until: null }, { context: SYS });
    const revoke = await call(admin, 'DELETE', `/data/sys_user_permission_set/${own.id}`);
    expect(revoke.status, JSON.stringify(revoke.body)).toBe(200);
    expect((await adminSetHolders()).map((g) => g.user_id)).toEqual([secondId]);
  });

  it('CONTROL: with a configured platform owner (OS_PLATFORM_OWNER_EMAIL) the revoke lands', async () => {
    await nameAdmin(await boot('last-grant-revoke-owner.db', adminEmail));
    expect(process.env[ENV]).toBe(adminEmail);
    const [grant] = await adminSetHolders();
    expect(grant?.user_id).toBe(adminId);

    const revoke = await call(admin, 'DELETE', `/data/sys_user_permission_set/${grant.id}`);
    expect(revoke.status, JSON.stringify(revoke.body)).toBe(200);
    expect(await adminSetHolders()).toEqual([]);
    expect(await systemPermissionsOf(admin), 'the configured owner keeps Studio entry').toContain('studio.access');
  }, 240_000);
});
