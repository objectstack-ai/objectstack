// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `POST /api/v1/auth/organization/admit-invitation` — the platform
 * administrator's admit door (ADR-0093 D1 amendment, "or a platform
 * administrator adds it").
 *
 * The first suite fires the MOUNTED route (the real `AuthPlugin` registration
 * on a Hono app) against a REAL `AuthManager`: the ADR-0068 gate, the vendor's
 * server-only `addMember`, the ObjectQL adapter and the organization plugin's
 * registered `afterAcceptInvitation` hook all run as shipped. The invitee
 * registered from the invitation and never verified the address, the card's
 * stuck state.
 *
 * Every refusal asserts `code` AND `status` (ADR-0112); where several answer
 * the same pair, the message's first sentence is asserted too, because it is
 * what tells those refusals apart. The sentence the console shows instead of it
 * (`userMessage`) is pinned per refusal in
 * `organization-admit-invitation.refusals-42255.test.ts`.
 */

// Pays the first load of the egress module at collection, not inside a clocked test.
import '@objectstack/core/egress';
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { Hono } from 'hono';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate } from '@objectstack/objectql';
import { resetCloudManagedForTesting } from '@objectstack/core';
import type { PluginContext } from '@objectstack/core';
import { AuthManager } from './auth-manager';
import { AuthPlugin } from './auth-plugin';
import { applyInvitationAcceptedEffects } from './auth-manager-organization-plugin.js';
import {
  ADMIT_INVITATION_MESSAGES,
  resolveAcceptHook,
  runOrganizationAdmitInvitation,
} from './organization-admit-invitation.js';
import { bindTestSecurityCatalog, catalogFromTables } from './__tests__/security-catalog.testkit';

const SECRET = 'test-secret-at-least-32-chars-long!!';
const BASE = 'http://localhost:3000';
const BASE_PATH = '/api/v1/auth';
const ORG_ACME = 'org_acme';
const ORG_DEFAULT = 'org_default';
const TEAM = 'team_sales';
const PASSWORD = 'S3cure!Passw0rd-admit';
const HOUR = 3_600_000;

/** One write the engine saw, with the context it carried (the attribution half). */
interface SeenWrite {
  op: 'insert' | 'update';
  object: string;
  data: any;
  context: any;
}

/**
 * The in-memory engine double of `organization-add-member.test.ts`, with the
 * predicate update path (`multi: true`, a `$and` where) the adapter's guarded
 * `incrementOne` takes, and every write recorded with its context.
 */
const createMemoryEngine = () => {
  const tables = new Map<string, any[]>();
  const writes: SeenWrite[] = [];
  const rows = (name: string) => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name)!;
  };
  const assertMemberUnique = (name: string, row: any, ignoreId?: string) => {
    if (name !== 'sys_member') return;
    if (rows(name).some((r) => r.id !== ignoreId && r.organization_id === row.organization_id && r.user_id === row.user_id)) {
      throw new Error('insert into sys_member … UNIQUE constraint failed: sys_member.organization_id, sys_member.user_id');
    }
  };
  const eq = (a: any, b: any) =>
    a instanceof Date || b instanceof Date ? new Date(a as any).getTime() === new Date(b as any).getTime() : a === b;
  const matches = (row: any, where: Record<string, any> = {}): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === '$and' && Array.isArray(v)) return v.every((w) => matches(row, w));
      if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
      const actual = row[k];
      if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
        if ('$ne' in v) return !eq(actual, v.$ne);
        if ('$in' in v) return (v.$in as any[]).some((x) => eq(actual, x));
      }
      if (v === null) return actual === null || actual === undefined;
      return eq(actual, v);
    });
  const project = (row: any, fields?: string[]) => {
    if (!Array.isArray(fields) || fields.length === 0) return { ...row };
    const out: any = {};
    for (const f of ['id', ...fields]) if (f in row) out[f] = row[f];
    return out;
  };
  let seq = 0;
  return bindTestSecurityCatalog({
    tables,
    writes,
    async insert(name: string, data: any, options?: any) {
      const row = { id: data.id ?? `row_${++seq}`, ...data };
      assertMemberUnique(name, row);
      rows(name).push(row);
      writes.push({ op: 'insert', object: name, data: { ...data }, context: options?.context });
      return { ...row };
    },
    async findOne(name: string, q: any = {}) {
      assertEngineFindOnePredicate(name, q);
      const row = rows(name).find((r) => matches(r, q.where));
      return row ? project(row, q.fields) : null;
    },
    async find(name: string, q: any = {}) {
      let out = rows(name).filter((r) => matches(r, q.where));
      if (typeof q.offset === 'number') out = out.slice(q.offset);
      if (typeof q.limit === 'number') out = out.slice(0, q.limit);
      return out.map((r) => project(r, q.fields));
    },
    async count(name: string, q: any = {}) {
      return rows(name).filter((r) => matches(r, q.where)).length;
    },
    async update(name: string, patch: any, options?: any) {
      const dispatch = assertEngineUpdateDispatch(patch, options);
      writes.push({ op: 'update', object: name, data: { ...patch }, context: options?.context });
      if (dispatch.kind === 'multi') {
        const targets = rows(name).filter((r) => matches(r, options?.where));
        for (const target of targets) Object.assign(target, patch);
        return targets.length;
      }
      const row = rows(name).find((r) => r.id === patch.id);
      if (!row) return null;
      assertMemberUnique(name, { ...row, ...patch }, row.id);
      Object.assign(row, patch);
      return { ...row };
    },
    async delete(name: string, q: any = {}) {
      assertEngineDeleteDispatch(q);
      const table = rows(name);
      const keep = table.filter((r) => !matches(r, q.where));
      tables.set(name, keep);
      return table.length - keep.length;
    },
  }, () => catalogFromTables(Object.fromEntries(tables)));
};

type MemoryEngine = ReturnType<typeof createMemoryEngine>;

const mockCtx = (): PluginContext =>
  ({
    registerService: vi.fn(),
    getService: vi.fn((name: string) => (name === 'manifest' ? { register: vi.fn() } : undefined)),
    getServices: vi.fn(() => new Map()),
    hook: vi.fn(),
    trigger: vi.fn(),
    logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    getKernel: vi.fn(),
  }) as any;

const cookieFrom = (response: Response): string =>
  (response.headers.getSetCookie?.() ?? [response.headers.get('set-cookie') ?? ''])
    .map((c) => c.split(';')[0])
    .filter(Boolean)
    .join('; ');

const viaManager = (manager: AuthManager, path: string, init: RequestInit, cookie?: string) =>
  manager.handleRequest(
    new Request(`${BASE}${BASE_PATH}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}), ...(init.headers ?? {}) },
    }),
  );

let invitationSeq = 0;

/** A `sys_invitation` row as invite-member stores it (address normalized). */
const seedInvitation = (engine: MemoryEngine, email: string, extra: Record<string, unknown> = {}): string => {
  const id = `inv_admit_${++invitationSeq}`;
  const rows = engine.tables.get('sys_invitation') ?? [];
  engine.tables.set('sys_invitation', [
    ...rows,
    {
      id,
      email: email.toLowerCase(),
      status: 'pending',
      organization_id: ORG_ACME,
      role: 'member',
      inviter_id: 'usr_inviter',
      expires_at: new Date(Date.now() + HOUR),
      created_at: new Date(),
      ...extra,
    },
  ]);
  return id;
};

/** Sign up from an invitation, as the invitee does from the link: the address stays unverified. */
const signUpFrom = async (manager: AuthManager, engine: MemoryEngine, email: string, invitationId: string) => {
  const res = await viaManager(manager, '/sign-up/email', {
    method: 'POST',
    body: JSON.stringify({ email, password: PASSWORD, name: email, invitationId }),
  });
  expect(res.status, await res.clone().text()).toBe(200);
  const user = (engine.tables.get('sys_user') ?? []).find((u) => u.email === email);
  expect(user, `sign-up did not create ${email}`).toBeDefined();
  return { cookie: cookieFrom(res), userId: String(user!.id), email };
};

const invitationRow = (engine: MemoryEngine, id: string) =>
  (engine.tables.get('sys_invitation') ?? []).find((r) => r.id === id);

const membersOf = (engine: MemoryEngine, userId: string) =>
  (engine.tables.get('sys_member') ?? []).filter((m) => m.user_id === userId);

const fireAdmit = (app: Hono, body: unknown, cookie?: string, headers: Record<string, string> = {}) =>
  app.request(`${BASE}${BASE_PATH}/organization/admit-invitation`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE, ...(cookie ? { cookie } : {}), ...headers },
    body: JSON.stringify(body),
  });

const answer = async (res: Response) => {
  const body: any = await res.clone().json().catch(() => null);
  return {
    status: res.status,
    code: body?.error?.code ?? null,
    message: body?.error?.message ?? null,
    userMessage: body?.error?.userMessage ?? null,
    body,
  };
};

describe('POST /organization/admit-invitation — mounted, gated, and it admits the unverified invitee as acceptance does', () => {
  let engine: MemoryEngine;
  let manager: AuthManager;
  let app: Hono;
  let admin: { cookie: string; userId: string };
  let orgOwner: { cookie: string; userId: string };
  const onInvitationAccepted = vi.fn();
  const placementApply = vi.fn(async () => undefined);

  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  afterAll(() => {
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });
  afterEach(() => {
    onInvitationAccepted.mockClear();
    placementApply.mockClear();
  });

  beforeAll(async () => {
    engine = createMemoryEngine();
    manager = new AuthManager({
      secret: SECRET,
      baseUrl: BASE,
      dataEngine: engine as any,
      plugins: { organization: true },
      onInvitationAccepted,
      invitationPlacement: async () => ({ apply: placementApply }) as any,
    } as any);

    await engine.insert('sys_organization', { id: ORG_ACME, name: 'Acme', slug: 'acme' });
    await engine.insert('sys_team', { id: TEAM, name: 'Sales', organization_id: ORG_ACME });

    admin = await signUpFrom(manager, engine, 'platform.admin@example.com', seedInvitation(engine, 'platform.admin@example.com', { organization_id: 'org_seed' }));
    orgOwner = await signUpFrom(manager, engine, 'org.owner@example.com', seedInvitation(engine, 'org.owner@example.com', { organization_id: 'org_seed' }));

    // The real ADR-0068 platform-admin signal (the add-member suite's rows).
    await engine.insert('sys_organization', { id: ORG_DEFAULT, name: 'Default Organization', slug: 'default' });
    await engine.insert('sys_permission_set', { id: 'ps_admin', name: 'admin_full_access' });
    await engine.insert('sys_user_permission_set', {
      id: 'ups_admin',
      user_id: admin.userId,
      permission_set_id: 'ps_admin',
      permission_set: 'admin_full_access',
      organization_id: ORG_DEFAULT,
    });
    await engine.insert('sys_member', {
      id: 'mem_owner', organization_id: ORG_ACME, user_id: orgOwner.userId, role: 'owner', created_at: new Date(),
    });

    app = new Hono();
    const plugin = new AuthPlugin({ secret: SECRET });
    await plugin.init(mockCtx());
    (plugin as any).authManager = manager;
    (plugin as any).registerAuthRoutes({ getRawApp: () => app, getPort: () => 0 }, mockCtx());
  }, 120_000);

  it('anonymous → 401 UNAUTHENTICATED, and the invitation stays pending', async () => {
    const id = seedInvitation(engine, 'anon.case@example.com');
    const res = await answer(await fireAdmit(app, { invitationId: id }));
    expect({ status: res.status, code: res.code }).toEqual({ status: 401, code: 'UNAUTHENTICATED' });
    expect(invitationRow(engine, id)!.status).toBe('pending');
  });

  it('an organization OWNER is not a platform admin → 403 PERMISSION_DENIED, and nothing is written', async () => {
    const invitee = await signUpFrom(manager, engine, 'owner.case@example.com', seedInvitation(engine, 'owner.case@example.com'));
    const id = seedInvitation(engine, 'owner.case@example.com');
    const res = await answer(await fireAdmit(app, { invitationId: id }, orgOwner.cookie));
    expect({ status: res.status, code: res.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    expect(invitationRow(engine, id)!.status).toBe('pending');
    expect(membersOf(engine, invitee.userId)).toHaveLength(0);
  });

  it('the happy path: the invitation ends accepted, one member row carries its role, organization and team, the follow-up runs once, and both writes are the administrator’s', async () => {
    const email = 'li.lei@example.com';
    const id = seedInvitation(engine, email, {
      role: 'admin',
      team_id: TEAM,
      inviter_id: orgOwner.userId,
      business_unit_id: 'bu_east',
      positions: JSON.stringify(['sales_rep']),
    });
    const invitee = await signUpFrom(manager, engine, email, id);
    // The card's stuck state: registered from the link, address unverified, in no organization.
    const user = (engine.tables.get('sys_user') ?? []).find((u) => u.id === invitee.userId);
    expect(user!.email_verified).toBeFalsy();
    expect(membersOf(engine, invitee.userId)).toHaveLength(0);
    const inviteeSessions = () =>
      JSON.stringify((engine.tables.get('sys_session') ?? []).filter((r) => r.user_id === invitee.userId));
    const sessionsBefore = inviteeSessions();
    expect(sessionsBefore).not.toBe('[]');
    const writesBefore = engine.writes.length;

    const res = await answer(await fireAdmit(app, { invitationId: id }, admin.cookie));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.email).toBe(email);
    expect(res.body.data.invitation.status).toBe('accepted');

    expect(invitationRow(engine, id)!.status).toBe('accepted');
    const members = membersOf(engine, invitee.userId);
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ organization_id: ORG_ACME, role: 'admin' });
    const teamRows = (engine.tables.get('sys_team_member') ?? []).filter((t) => t.user_id === invitee.userId);
    expect(teamRows.map((t) => t.team_id)).toEqual([TEAM]);

    // The accept-time effects, exactly once, as acceptance runs them.
    expect(placementApply).toHaveBeenCalledTimes(1);
    expect(placementApply).toHaveBeenCalledWith({
      intent: { businessUnitId: 'bu_east', positions: ['sales_rep'] },
      userId: invitee.userId,
      organizationId: ORG_ACME,
      grantedBy: orgOwner.userId,
    });
    expect(onInvitationAccepted).toHaveBeenCalledTimes(1);
    expect(onInvitationAccepted.mock.calls[0]![0]).toMatchObject({
      invitationId: id,
      organizationId: ORG_ACME,
      userId: invitee.userId,
      memberId: members[0]!.id,
      role: 'admin',
      email,
    });

    // ⛔ No write to the verified flag, ⛔ no session edit.
    expect((engine.tables.get('sys_user') ?? []).find((u) => u.id === invitee.userId)!.email_verified).toBeFalsy();
    expect(inviteeSessions()).toBe(sessionsBefore);

    // Both writes credited to the acting administrator (attribution only).
    const seen = engine.writes.slice(writesBefore);
    const invitationWrite = seen.find((w) => w.object === 'sys_invitation' && w.data.status === 'accepted');
    const memberWrite = seen.find((w) => w.object === 'sys_member' && w.op === 'insert');
    expect(invitationWrite?.context).toMatchObject({ isSystem: true, attributedUserId: admin.userId });
    expect(memberWrite?.context).toMatchObject({ isSystem: true, attributedUserId: admin.userId });
    expect(seen.some((w) => w.object === 'sys_user')).toBe(false);
  });

  it('a second admit of the same invitation → 409 RESOURCE_CONFLICT (not pending), and the follow-up does not run again', async () => {
    const email = 'twice@example.com';
    const id = seedInvitation(engine, email);
    await signUpFrom(manager, engine, email, id);
    expect((await fireAdmit(app, { invitationId: id }, admin.cookie)).status).toBe(200);
    onInvitationAccepted.mockClear();

    const res = await answer(await fireAdmit(app, { invitationId: id }, admin.cookie));
    expect({ status: res.status, code: res.code }).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
    expect(res.message).toMatch(/^This invitation is no longer pending \(it is accepted\)\./);
    expect(onInvitationAccepted).not.toHaveBeenCalled();
  });

  it('an account that is already a member → the vendor’s 400 USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION, naming Cancel Invitation; the invitation is set back to pending', async () => {
    const email = 'already@example.com';
    const invitee = await signUpFrom(manager, engine, email, seedInvitation(engine, email, { organization_id: 'org_seed' }));
    await engine.insert('sys_member', { id: 'mem_already', organization_id: ORG_ACME, user_id: invitee.userId, role: 'member', created_at: new Date() });
    const id = seedInvitation(engine, email);

    const res = await answer(await fireAdmit(app, { invitationId: id }, admin.cookie));
    expect({ status: res.status, code: res.code }).toEqual({ status: 400, code: 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION' });
    expect(res.message).toContain('Use Cancel Invitation to clear this invitation.');
    expect(invitationRow(engine, id)!.status).toBe('pending');
    expect(membersOf(engine, invitee.userId)).toHaveLength(1);
    expect(onInvitationAccepted).not.toHaveBeenCalled();
  });

  it('no account uses the address, admin plugin off → 404 RESOURCE_NOT_FOUND naming the invitation link, not Create User; nothing is written', async () => {
    // This stack mounts no admin plugin, so Setup offers no Create User.
    expect(typeof ((await manager.getApi()) as any).createUser).toBe('undefined');
    const id = seedInvitation(engine, 'nobody.yet@example.com');
    const writesBefore = engine.writes.length;
    const res = await answer(await fireAdmit(app, { invitationId: id }, admin.cookie));
    expect({ status: res.status, code: res.code }).toEqual({ status: 404, code: 'RESOURCE_NOT_FOUND' });
    expect(res.message).toMatch(/^No account is registered with this email address yet, so the person cannot be added directly\./);
    expect(res.message).not.toContain('Create User');
    expect(res.message).toContain('accept the invitation from its link');
    // No language named: the person's sentence is the English one.
    expect(res.userMessage).toBe(res.message);
    expect(invitationRow(engine, id)!.status).toBe('pending');
    expect(engine.writes.slice(writesBefore).filter((w) => w.object === 'sys_invitation' || w.object === 'sys_member')).toEqual([]);
  });

  it('no account uses the address, asked in zh-CN → the same code and status, the Chinese sentence as userMessage, the English kept as message', async () => {
    const id = seedInvitation(engine, 'nobody.zh@example.com');
    const res = await answer(await fireAdmit(app, { invitationId: id }, admin.cookie, { 'accept-language': 'zh-CN' }));
    expect({ status: res.status, code: res.code }).toEqual({ status: 404, code: 'RESOURCE_NOT_FOUND' });
    expect(res.userMessage).toMatch(/^这个邮箱还没有注册账号，因此无法直接加入组织。/);
    expect(res.userMessage).toContain('邀请链接');
    expect(res.userMessage).not.toContain('创建用户');
    expect(res.message).toMatch(/^No account is registered with this email address yet/);
    expect(invitationRow(engine, id)!.status).toBe('pending');
  });

  it('an expired invitation → 409 RESOURCE_CONFLICT; nothing is written', async () => {
    const email = 'expired.case@example.com';
    await signUpFrom(manager, engine, email, seedInvitation(engine, email, { organization_id: 'org_seed' }));
    const id = seedInvitation(engine, email, { expires_at: new Date(Date.now() - HOUR) });
    const res = await answer(await fireAdmit(app, { invitationId: id }, admin.cookie));
    expect({ status: res.status, code: res.code }).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
    expect(res.message).toMatch(/^This invitation has expired, so it cannot be admitted\./);
    expect(invitationRow(engine, id)!.status).toBe('pending');
  });

  it('a canceled invitation → 409 RESOURCE_CONFLICT naming its status', async () => {
    const id = seedInvitation(engine, 'canceled.case@example.com', { status: 'canceled' });
    const res = await answer(await fireAdmit(app, { invitationId: id }, admin.cookie));
    expect({ status: res.status, code: res.code }).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
    expect(res.message).toMatch(/^This invitation is no longer pending \(it is canceled\)\./);
  });

  it('an unknown id → 404 RECORD_NOT_FOUND; no id → 400 MISSING_REQUIRED_FIELD', async () => {
    const unknown = await answer(await fireAdmit(app, { invitationId: 'inv_missing' }, admin.cookie));
    expect({ status: unknown.status, code: unknown.code }).toEqual({ status: 404, code: 'RECORD_NOT_FOUND' });
    const none = await answer(await fireAdmit(app, {}, admin.cookie));
    expect({ status: none.status, code: none.code }).toEqual({ status: 400, code: 'MISSING_REQUIRED_FIELD' });
  });

  it('cloud-managed → 409 RESOURCE_CONFLICT, as accept-invitation; nothing is written', async () => {
    const email = 'managed.case@example.com';
    const id = seedInvitation(engine, email);
    await signUpFrom(manager, engine, email, id);
    vi.stubEnv('OS_CLOUD_MANAGED', '1');
    resetCloudManagedForTesting();
    try {
      const res = await answer(await fireAdmit(app, { invitationId: id }, admin.cookie));
      expect({ status: res.status, code: res.code }).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
      expect(res.message).toBe(ADMIT_INVITATION_MESSAGES.cloudManaged);
    } finally {
      vi.unstubAllEnvs();
      resetCloudManagedForTesting();
    }
    expect(invitationRow(engine, id)!.status).toBe('pending');
    expect(onInvitationAccepted).not.toHaveBeenCalled();
  });

  it('the door reaches the follow-up through the accept hook acceptance registers, and that hook is applyInvitationAcceptedEffects', async () => {
    const hook = resolveAcceptHook(await manager.getAuthContext());
    expect(typeof hook).toBe('function');
    const input = {
      invitation: { id: 'inv_x', organizationId: ORG_ACME, email: 'x@example.com', role: 'member', inviterId: 'usr_i', businessUnitId: 'bu_x', positions: ['p1'] },
      member: { id: 'mem_x', userId: 'usr_x', organizationId: ORG_ACME, role: 'member' },
      user: { id: 'usr_x' },
      organization: { id: ORG_ACME },
    };
    await hook!(input);
    const viaHook = { placement: placementApply.mock.calls.slice(), host: onInvitationAccepted.mock.calls.slice() };
    placementApply.mockClear();
    onInvitationAccepted.mockClear();
    await applyInvitationAcceptedEffects(
      { onInvitationAccepted, invitationPlacement: async () => ({ apply: placementApply }) as any },
      input,
    );
    expect(viaHook.placement).toHaveLength(1);
    expect(viaHook.host).toHaveLength(1);
    expect({ placement: placementApply.mock.calls, host: onInvitationAccepted.mock.calls }).toEqual(viaHook);
    // And the hook's body is that call, not a copy of it.
    const source = readFileSync(new URL('./auth-manager-organization-plugin.ts', import.meta.url), 'utf8');
    expect(source).toMatch(/afterAcceptInvitation: async \(accepted: InvitationAcceptedEffectsInput\) => \{\s*await applyInvitationAcceptedEffects\(this\.config, accepted\);\s*\}/);
  });
});

describe('runOrganizationAdmitInvitation — ordering, compensation and a missing hook (fakes)', () => {
  const pending = {
    id: 'inv_1', email: 'a@example.com', status: 'pending', organizationId: 'org_1', role: 'member',
    expiresAt: new Date(Date.now() + HOUR),
  };
  const fakeContext = (overrides: { hook?: any; invitation?: any } = {}) => {
    const calls: string[] = [];
    const incrementOne = vi.fn(async (args: any): Promise<Record<string, unknown> | null> => {
      calls.push(`status:${args.set.status}`);
      return { ...pending, status: args.set.status };
    });
    const hook = overrides.hook ?? vi.fn(async () => { calls.push('hook'); });
    return {
      calls,
      incrementOne,
      hook,
      context: {
        adapter: { findOne: vi.fn(async () => overrides.invitation ?? pending), incrementOne },
        internalAdapter: { findUserByEmail: vi.fn(async () => ({ user: { id: 'usr_1', email: 'a@example.com' } })) },
        options: { plugins: [{ id: 'organization', options: { organizationHooks: { afterAcceptInvitation: hook } } }] },
      },
    };
  };
  const request = (body: unknown) =>
    new Request(`${BASE}${BASE_PATH}/organization/admit-invitation`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });

  it('claims the invitation BEFORE addMember, and runs the accept hook once, after it', async () => {
    const fake = fakeContext();
    const addMember = vi.fn(async () => { fake.calls.push('addMember'); return { id: 'mem_1' }; });
    const out = await runOrganizationAdmitInvitation(
      { getAuthApi: async () => ({ addMember }), getAuthContext: async () => fake.context },
      request({ invitationId: 'inv_1' }),
    );
    expect(out.status).toBe(200);
    expect(fake.calls).toEqual(['status:accepted', 'addMember', 'hook']);
    expect(addMember).toHaveBeenCalledWith(expect.objectContaining({
      body: { userId: 'usr_1', role: 'member', organizationId: 'org_1' },
    }));
    expect(fake.hook).toHaveBeenCalledTimes(1);
  });

  it('a failing addMember sets the invitation back to pending and the hook never runs', async () => {
    const fake = fakeContext();
    const addMember = vi.fn(async () => {
      fake.calls.push('addMember');
      throw Object.assign(new Error('limit'), { statusCode: 403, body: { code: 'ORGANIZATION_MEMBERSHIP_LIMIT_REACHED', message: 'limit' } });
    });
    const out = await runOrganizationAdmitInvitation(
      { getAuthApi: async () => ({ addMember }), getAuthContext: async () => fake.context },
      request({ invitationId: 'inv_1' }),
    );
    expect({ status: out.status, code: (out.body as any).error.code }).toEqual({ status: 403, code: 'ORGANIZATION_MEMBERSHIP_LIMIT_REACHED' });
    expect(fake.calls).toEqual(['status:accepted', 'addMember', 'status:pending']);
    expect(fake.incrementOne.mock.calls[1]![0].where).toEqual([
      { field: 'id', value: 'inv_1' }, { field: 'status', value: 'accepted' },
    ]);
  });

  it('a compensation that fails is logged at error level, once, and the vendor verdict is still answered', async () => {
    const fake = fakeContext();
    fake.incrementOne.mockImplementationOnce(async (args: any) => ({ ...pending, status: args.set.status }));
    fake.incrementOne.mockImplementationOnce(async () => { throw new Error('db down'); });
    const logger = { warn: vi.fn(), error: vi.fn() };
    const addMember = vi.fn(async () => {
      throw Object.assign(new Error('x'), { statusCode: 400, body: { code: 'USER_NOT_FOUND', message: 'User not found' } });
    });
    const out = await runOrganizationAdmitInvitation(
      { getAuthApi: async () => ({ addMember }), getAuthContext: async () => fake.context, logger },
      request({ invitationId: 'inv_1' }),
    );
    expect({ status: out.status, code: (out.body as any).error.code }).toEqual({ status: 400, code: 'USER_NOT_FOUND' });
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0]![0]).toContain('reads accepted with no membership');
  });

  it('a composition with no accept hook → 501 NOT_IMPLEMENTED before anything is read or written', async () => {
    const fake = fakeContext();
    fake.context.options.plugins = [{ id: 'organization', options: { organizationHooks: {} } }] as any;
    const addMember = vi.fn();
    const out = await runOrganizationAdmitInvitation(
      { getAuthApi: async () => ({ addMember }), getAuthContext: async () => fake.context },
      request({ invitationId: 'inv_1' }),
    );
    expect({ status: out.status, code: (out.body as any).error.code }).toEqual({ status: 501, code: 'NOT_IMPLEMENTED' });
    expect(fake.context.adapter.findOne).not.toHaveBeenCalled();
    expect(fake.incrementOne).not.toHaveBeenCalled();
    expect(addMember).not.toHaveBeenCalled();
  });

  it('an invitation naming several teams → 409 RESOURCE_CONFLICT before anything is written', async () => {
    const fake = fakeContext({ invitation: { ...pending, teamId: 'team_a,team_b' } });
    const addMember = vi.fn();
    const out = await runOrganizationAdmitInvitation(
      { getAuthApi: async () => ({ addMember }), getAuthContext: async () => fake.context },
      request({ invitationId: 'inv_1' }),
    );
    expect({ status: out.status, code: (out.body as any).error.code }).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
    expect(fake.incrementOne).not.toHaveBeenCalled();
    expect(addMember).not.toHaveBeenCalled();
  });

  describe('no account uses the address: the way out the stack offers, in the request language', () => {
    const noAccountContext = () => {
      const fake = fakeContext();
      fake.context.internalAdapter.findUserByEmail = vi.fn(async () => null) as any;
      return fake;
    };
    const ask = (authApi: Record<string, unknown>, headers: Record<string, string> = {}) => {
      const fake = noAccountContext();
      return runOrganizationAdmitInvitation(
        { getAuthApi: async () => authApi, getAuthContext: async () => fake.context },
        new Request(`${BASE}${BASE_PATH}/organization/admit-invitation`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body: JSON.stringify({ invitationId: 'inv_1' }),
        }),
      );
    };
    const errorOf = (out: { body: unknown }) => (out.body as any).error as { code: string; message: string; userMessage?: string };

    it('admin plugin mounted (auth.api.createUser) → still names Create User, beside the link', async () => {
      const out = await ask({ addMember: vi.fn(), createUser: vi.fn() });
      expect({ status: out.status, code: errorOf(out).code }).toEqual({ status: 404, code: 'RESOURCE_NOT_FOUND' });
      expect(errorOf(out).message).toContain('Use Create User to create an account for them');
      expect(errorOf(out).message).toBe(ADMIT_INVITATION_MESSAGES.noAccount(true));
    });

    it('admin plugin mounted, asked in zh-CN → the Chinese sentence names 创建用户', async () => {
      const out = await ask({ addMember: vi.fn(), createUser: vi.fn() }, { 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' });
      expect(errorOf(out).userMessage).toMatch(/^这个邮箱还没有注册账号，因此无法直接加入组织。请用“创建用户”/);
    });

    it('admin plugin absent → the link alone, never Create User, in every language the door writes', async () => {
      const out = await ask({ addMember: vi.fn() });
      expect(errorOf(out).message).toBe(ADMIT_INVITATION_MESSAGES.noAccount(false));
      expect(errorOf(out).message).not.toContain('Create User');
      const labels = ['创建用户', '建立使用者', 'Crear usuario', 'إنشاء مستخدم', 'Créer un utilisateur', 'Criar usuário', 'Создать пользователя', 'Benutzer anlegen', 'ユーザーを作成', '사용자 만들기'];
      for (const language of ['zh-CN', 'zh-TW', 'es-ES', 'ar', 'fr', 'pt-BR', 'ru', 'de', 'ja-JP', 'ko']) {
        const said = errorOf(await ask({ addMember: vi.fn() }, { 'accept-language': language })).userMessage!;
        expect(said, language).not.toBe(errorOf(out).message);
        for (const label of labels) expect(said, `${language} names ${label}`).not.toContain(label);
      }
    });

    it('a language the door does not write → the English sentence', async () => {
      const out = await ask({ addMember: vi.fn() }, { 'accept-language': 'nl-NL' });
      expect(errorOf(out).userMessage).toBe(ADMIT_INVITATION_MESSAGES.noAccount(false));
    });
  });

  it('a claim that loses the race (the row left pending) → 409 RESOURCE_CONFLICT and addMember is never called', async () => {
    const fake = fakeContext();
    fake.incrementOne.mockImplementationOnce(async () => null);
    const addMember = vi.fn();
    const out = await runOrganizationAdmitInvitation(
      { getAuthApi: async () => ({ addMember }), getAuthContext: async () => fake.context },
      request({ invitationId: 'inv_1' }),
    );
    expect({ status: out.status, code: (out.body as any).error.code }).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
    expect(addMember).not.toHaveBeenCalled();
  });
});
