// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #40107 — a READING PIN, not a fix. On the stock `single` showcase, over
// HTTP: the last platform administrator, who is also the Default
// Organization's owner, revokes their own `admin_full_access` grant.
//
// What it measures, in order:
//
//   1. the revoke LANDS (200). The last-admin guard counts an organization
//      owner as an administrator who can still sign in, and the grant halves
//      judge only that population. The PLATFORM-admin verdict
//      (`refuseIfPlatformStandingEnds`, #33082) applies to the activation
//      ledger halves alone, not to a grant delete;
//   2. afterwards nobody holds `studio.access`. The one set in the catalog
//      that carries it is `admin_full_access`, no position distributes it, no
//      grant of it is left, and no platform owner is configured. The owner's
//      `/auth/me/permissions`, which is the Console's Studio entry gate
//      input (`holdsStudioAccess`), lacks `studio.access` and
//      `manage_metadata`. The authoring-trail door answers 403 FORBIDDEN;
//   3. the owner cannot grant it back: the assignment door refuses
//      `admin_full_access` by name, 403 PERMISSION_DENIED (ADR-0090 D12);
//   4. the state does not last, and nobody has to restart to leave it. Any
//      later `sys_user` insert replays the `single` bootstrap, which
//      re-promotes the OLDEST authenticable human. Here the owner invites
//      someone and the invitee signs up. Restarting the boot does the same.
//      So the revoke the guard let through is silently undone by the next
//      sign-up or restart.
//
// Which guard (if any) should change is the maintainer's decision on the card.
// When it is made, this pin flips with it.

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
const INVITEE = 'last-grant-invitee@verify.test';

interface Answer { status: number; body: any }

const codeOf = (a: Answer): unknown => a.body?.error?.code ?? a.body?.code ?? null;
const itemsOf = (a: Answer): any[] => {
  const b = a.body?.data ?? a.body;
  return (Array.isArray(b) ? b : b?.items) ?? [];
};

describe('single posture: the last platform administrator who also owns the Default Organization revokes their own admin_full_access grant', () => {
  const previous = process.env[ENV];
  let dir: string;
  let stack: VerifyStack | undefined;
  let ql: any;
  let admin = '';
  let adminId = '';
  let orgId = '';

  const boot = async (): Promise<VerifyStack> => {
    await stack?.stop();
    stack = undefined;
    delete process.env[ENV];
    resetPlatformAdminEmailMemo();
    stack = await bootShowcase({ databaseFile: join(dir, 'last-grant-revoke.db') });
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
  const adminSetHolders = async (): Promise<Array<{ id: string; user_id: string }>> =>
    ((await ql.find('sys_user_permission_set', { where: { permission_set: ADMIN_SET }, context: SYS })) as any[])
      .map((r) => ({ id: String(r.id), user_id: String(r.user_id) }));

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dogfood-last-grant-revoke-'));
    const s = await boot();
    admin = await s.signIn();
    const session = (await call(admin, 'GET', '/auth/get-session')).body;
    adminId = String(session?.user?.id ?? '');
    const orgs = (await ql.find('sys_organization', { where: { slug: 'default' }, context: SYS })) as any[];
    orgId = String(orgs[0]?.id ?? '');
    expect(adminId && orgId, 'the admin and the Default Organization are named').toBeTruthy();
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
    expect((await call(admin, 'GET', `/meta/permission/${ADMIN_SET}/history`)).status, 'control: the trail admits the admin').toBe(200);
  });

  it('the revoke lands (200), and afterwards nobody holds studio.access: no Studio entry, no authoring trail', async () => {
    const [grant] = await adminSetHolders();
    const revoke = await call(admin, 'DELETE', `/data/sys_user_permission_set/${grant.id}`);
    expect(revoke.status, JSON.stringify(revoke.body)).toBe(200);
    expect(await adminSetHolders(), 'no admin_full_access grant is left').toEqual([]);

    const perms = await systemPermissionsOf(admin);
    expect(perms, 'the Studio entry gate input').not.toContain('studio.access');
    expect(perms).not.toContain('manage_metadata');
    expect(perms, 'the owner keeps Setup').toContain('setup.access');

    const trail = await call(admin, 'GET', `/meta/permission/${ADMIN_SET}/history`);
    expect({ status: trail.status, code: codeOf(trail) }).toEqual({ status: 403, code: 'FORBIDDEN' });
  });

  it('the owner cannot grant admin_full_access back: 403 PERMISSION_DENIED, no row', async () => {
    const regrant = await call(admin, 'POST', '/data/sys_user_permission_set', {
      user_id: adminId, permission_set: ADMIN_SET, organization_id: orgId,
    });
    expect({ status: regrant.status, code: codeOf(regrant) }, JSON.stringify(regrant.body))
      .toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    expect(await adminSetHolders()).toEqual([]);
  });

  it('no restart is needed to leave the state: the owner invites someone, the sign-up replays the bootstrap, and the oldest authenticable human (the admin) is re-promoted', async () => {
    const invite = await call(admin, 'POST', '/auth/organization/invite-member', {
      email: INVITEE, role: 'member', organizationId: orgId,
    });
    expect(invite.status, JSON.stringify(invite.body)).toBe(200);
    const signUp = await stack!.api('/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: INVITEE, password: 'Invitee-Pass-123', name: 'invitee', invitationId: String(invite.body?.id) }),
    });
    expect(signUp.status, await signUp.clone().text()).toBe(200);

    expect((await adminSetHolders()).map((g) => g.user_id), 'the grant is back, on the oldest human').toEqual([adminId]);
    expect(await systemPermissionsOf(admin)).toContain('studio.access');
  });

  it('a restart does the same: revoked again, then booted again on the same database, the admin holds the grant', async () => {
    const [grant] = await adminSetHolders();
    expect((await call(admin, 'DELETE', `/data/sys_user_permission_set/${grant.id}`)).status).toBe(200);
    expect(await adminSetHolders()).toEqual([]);

    const s = await boot();
    expect((await adminSetHolders()).map((g) => g.user_id)).toEqual([adminId]);
    expect(await systemPermissionsOf(await s.signIn())).toContain('studio.access');
  }, 240_000);
});
