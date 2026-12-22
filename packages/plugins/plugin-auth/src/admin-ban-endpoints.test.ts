// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #9652 — ban / unban as ObjectStack raw mounts with the ADR-0068 gate.
 *
 * ⛔ NOTE FOR THE NEXT AUTHOR: nothing in this file patches `role = 'admin'`
 * onto a user row. The pre-existing hand-patch in `remove-user-atomicity.test.ts`
 * exists precisely because the better-auth admin plugin authorizes on that
 * legacy scalar; these handlers do not, so the workaround is not needed and
 * must not be reintroduced (re-synthesizing the scalar is permanently vetoed,
 * maintainer ruling 2026-08-18).
 *
 * Rejection cases assert `code` AND `status` per ADR-0112 — a bare "it threw"
 * would pass against a handler that refuses everyone.
 */

import { describe, it, expect } from 'vitest';
import { runAdminBanUser, runAdminUnbanUser, type AuthBanContextLike } from './admin-ban-endpoints.js';
import { judgePlatformAdmin, isPlatformAdminUser } from './platform-admin-gate.js';
import { isLastLocalCredentialHolder } from './last-local-credential.js';

const ADMIN = { id: 'usr_admin', email: 'admin@example.com' };

interface Recorded {
  updates: Array<{ id: string; data: Record<string, unknown> }>;
  sessionsDeletedFor: string[];
}

/**
 * A fake `$context` slice. `credentialHolders` drives the break-glass guard:
 * the ids that hold a local password account.
 */
function fakeContext(opts: {
  users?: string[];
  credentialHolders?: string[];
}): { ctx: AuthBanContextLike; rec: Recorded } {
  const users = new Set(opts.users ?? ['usr_target']);
  const holders = opts.credentialHolders ?? [];
  const rec: Recorded = { updates: [], sessionsDeletedFor: [] };

  const ctx: AuthBanContextLike = {
    internalAdapter: {
      findUserById: async (id) => (users.has(id) ? { id } : null),
      updateUser: async (id, data) => {
        rec.updates.push({ id, data });
        return { id, ...data };
      },
      deleteUserSessions: async (userId) => {
        rec.sessionsDeletedFor.push(userId);
        return true;
      },
    },
    adapter: {
      findOne: async ({ where }) => {
        const userId = where.find((w) => w.field === 'userId')?.value;
        return userId && holders.includes(userId) ? { userId } : null;
      },
      findMany: async () => holders.map((userId) => ({ userId })),
    },
  };
  return { ctx, rec };
}

const post = (body: unknown): Request =>
  new Request('http://local/api/v1/auth/admin/ban-user', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

/**
 * A fake data engine: `sys_user` rows by id (absent reads as no row, a person),
 * and every insert recorded (the admin audit row lands through `insert`).
 */
function fakeEngine(rows: Record<string, Record<string, unknown>> = {}, opts: { readFails?: boolean } = {}) {
  const inserts: Array<{ object: string; data: Record<string, unknown> }> = [];
  // #42235: the ban cause lands through the engine (the vendor's adapter drops it).
  const updates: Array<{ object: string; data: Record<string, unknown> }> = [];
  return {
    inserts,
    updates,
    update: async (object: string, data: Record<string, unknown>) => {
      updates.push({ object, data });
      return data;
    },
    find: async (object: string, query?: { where?: { id?: string } }) => {
      if (opts.readFails) throw new Error('store down');
      const row = object === 'sys_user' ? rows[query?.where?.id ?? ''] : undefined;
      return row ? [row] : [];
    },
    insert: async (object: string, data: Record<string, unknown>) => {
      inserts.push({ object, data });
      return data;
    },
  };
}

const depsFor = (ctx: AuthBanContextLike, engine: unknown = fakeEngine()) => ({
  getAuthContext: async () => ctx,
  getDataEngine: () => engine,
});

describe('#9652 runAdminBanUser', () => {
  it('bans the target and revokes its sessions, mirroring the vendor write', async () => {
    const { ctx, rec } = fakeContext({ credentialHolders: ['usr_target', 'usr_admin'] });

    const res = await runAdminBanUser(depsFor(ctx), ADMIN, post({ userId: 'usr_target', banReason: 'abuse' }));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(rec.updates).toHaveLength(1);
    expect(rec.updates[0].id).toBe('usr_target');
    expect(rec.updates[0].data.banned).toBe(true);
    expect(rec.updates[0].data.banReason).toBe('abuse');
    // Without this the banned user keeps a live session until it expires.
    expect(rec.sessionsDeletedFor).toEqual(['usr_target']);
  });

  it('#42235 an administrator\'s ban carries no cause: it clears one a ban before it recorded, through the engine, after the vendor\'s columns', async () => {
    const { ctx, rec } = fakeContext({ credentialHolders: ['usr_target', 'usr_admin'] });
    const engine = fakeEngine();
    const order: string[] = [];
    const vendorUpdate = ctx.internalAdapter.updateUser;
    ctx.internalAdapter.updateUser = async (id, data) => {
      order.push('vendor');
      return vendorUpdate(id, data);
    };
    const engineUpdate = engine.update;
    engine.update = async (object, data) => {
      order.push('engine');
      return engineUpdate(object, data);
    };
    await runAdminBanUser(depsFor(ctx, engine), ADMIN, post({ userId: 'usr_target', banReason: 'abuse' }));
    expect(rec.updates[0].data).not.toHaveProperty('banCause');
    expect(engine.updates).toEqual([{ object: 'sys_user', data: { id: 'usr_target', ban_cause: null } }]);
    expect(order).toEqual(['vendor', 'engine']);
  });

  it("#42235 stores no reason when none is given, never the vendor's English 'No reason'", async () => {
    const { ctx, rec } = fakeContext({ credentialHolders: ['usr_target', 'usr_admin'] });
    const res = await runAdminBanUser(depsFor(ctx), ADMIN, post({ userId: 'usr_target' }));
    expect(rec.updates[0].data).toHaveProperty('banReason', null);
    expect(res.body.data).toMatchObject({ banned: true, banReason: null });
    // A ban with no expiry writes the expiry as null: in force until it is lifted.
    expect(rec.updates[0].data).toHaveProperty('banExpires', null);
  });

  it('converts banExpiresIn seconds into an expiry date', async () => {
    const { ctx, rec } = fakeContext({ credentialHolders: ['usr_target', 'usr_admin'] });
    const before = Date.now();
    await runAdminBanUser(depsFor(ctx), ADMIN, post({ userId: 'usr_target', banExpiresIn: 3600 }));
    const expires = rec.updates[0].data.banExpires as Date;
    expect(expires).toBeInstanceOf(Date);
    expect(expires.getTime()).toBeGreaterThanOrEqual(before + 3600_000);
  });

  it('refuses a missing userId with INVALID_REQUEST 400', async () => {
    const { ctx, rec } = fakeContext({});
    const res = await runAdminBanUser(depsFor(ctx), ADMIN, post({}));
    expect(res.status).toBe(400);
    expect(res.body.error?.code).toBe('INVALID_REQUEST');
    expect(rec.updates).toHaveLength(0);
  });

  it('refuses an unknown user with RESOURCE_NOT_FOUND 404', async () => {
    const { ctx, rec } = fakeContext({ users: ['usr_target'] });
    const res = await runAdminBanUser(depsFor(ctx), ADMIN, post({ userId: 'usr_ghost' }));
    expect(res.status).toBe(404);
    expect(res.body.error?.code).toBe('RESOURCE_NOT_FOUND');
    expect(rec.updates).toHaveLength(0);
  });

  it('refuses self-ban with INVALID_REQUEST 400', async () => {
    const { ctx, rec } = fakeContext({ users: ['usr_admin'] });
    const res = await runAdminBanUser(depsFor(ctx), ADMIN, post({ userId: 'usr_admin' }));
    expect(res.status).toBe(400);
    expect(res.body.error?.code).toBe('INVALID_REQUEST');
    expect(rec.updates).toHaveLength(0);
  });

  it('keeps the break-glass guard the shadowed vendor route used to inherit', async () => {
    // The target is the ONLY holder of a local password: banning it would sign
    // the last break-glass account out of a deployment under enforced SSO.
    const { ctx, rec } = fakeContext({ credentialHolders: ['usr_target'] });
    const res = await runAdminBanUser(depsFor(ctx), ADMIN, post({ userId: 'usr_target' }));
    expect(res.status).toBe(409);
    expect(res.body.error?.code).toBe('LAST_LOCAL_CREDENTIAL');
    expect(rec.updates).toHaveLength(0);
    expect(rec.sessionsDeletedFor).toEqual([]);
  });

  it('permits banning a credential-less (managed) user even when it is alone', async () => {
    const { ctx, rec } = fakeContext({ credentialHolders: [] });
    const res = await runAdminBanUser(depsFor(ctx), ADMIN, post({ userId: 'usr_target' }));
    expect(res.status).toBe(200);
    expect(rec.updates).toHaveLength(1);
  });
});

describe('#9652 runAdminUnbanUser', () => {
  it('clears every ban field the vendor handler clears', async () => {
    const { ctx, rec } = fakeContext({});
    const res = await runAdminUnbanUser(depsFor(ctx), ADMIN, post({ userId: 'usr_target' }));
    expect(res.status).toBe(200);
    expect(rec.updates[0].data).toMatchObject({ banned: false, banReason: null, banExpires: null });
  });

  it('#42235 clears the ban cause too, through the engine', async () => {
    const { ctx } = fakeContext({});
    const engine = fakeEngine();
    await runAdminUnbanUser(depsFor(ctx, engine), ADMIN, post({ userId: 'usr_target' }));
    expect(engine.updates).toEqual([{ object: 'sys_user', data: { id: 'usr_target', ban_cause: null } }]);
  });

  it('refuses an unknown user with RESOURCE_NOT_FOUND 404', async () => {
    const { ctx } = fakeContext({ users: ['usr_target'] });
    const res = await runAdminUnbanUser(depsFor(ctx), ADMIN, post({ userId: 'usr_ghost' }));
    expect(res.status).toBe(404);
    expect(res.body.error?.code).toBe('RESOURCE_NOT_FOUND');
  });

  it('does NOT apply the break-glass guard — lifting a ban cannot cause lockout', async () => {
    const { ctx, rec } = fakeContext({ credentialHolders: ['usr_target'] });
    const res = await runAdminUnbanUser(depsFor(ctx), ADMIN, post({ userId: 'usr_target' }));
    expect(res.status).toBe(200);
    expect(rec.updates).toHaveLength(1);
  });
});

describe('#9652 the shared ADR-0068 platform-admin gate', () => {
  // [#15136] MIGRATED FIXTURE. This case used to admit on
  // `positions: ['user','platform_admin']` with no `isPlatformAdmin` — it pinned
  // the array leg `isPlatformAdminUser` no longer has. Under ruling A
  // `positions[]` is the security axis, so that name can arrive from a
  // tenant-writable ADR-0057 D4 `sys_user_position` row, and admitting on it
  // would hand platform-operator routes to a tenant admin. The identity a real
  // deployment produces still carries the derived alias, which is the posture
  // RUNG; that is what the gate reads and what this now pins.
  it('admits a platform admin carrying the derived alias and NO role scalar', () => {
    const verdict = judgePlatformAdmin({
      user: {
        id: 'usr_admin',
        email: 'a@b.c',
        positions: ['org_member', 'platform_admin', 'everyone'],
        isPlatformAdmin: true,
        role: 'user',
      },
    });
    expect(verdict.ok).toBe(true);
    expect(verdict.ok && verdict.actor.id).toBe('usr_admin');
  });

  it('⛔ REFUSES a `platform_admin` NAME in positions[] with no rung behind it', () => {
    // The escalation shape: a `sys_user_position` row spelling the built-in
    // name. `isPlatformAdmin` is absent because the rung said no. Admitting
    // here would be the privilege-escalation path — this is the unit-level
    // half of the three-way-agreement pin in
    // `session-platform-admin-rung-agreement.test.ts`, which drives the same
    // shape through a real session.
    const verdict = judgePlatformAdmin({
      user: { id: 'usr_member', positions: ['org_member', 'platform_admin', 'everyone'], role: 'user' },
    });
    expect(verdict.ok).toBe(false);
    expect(!verdict.ok && verdict.refusal.status).toBe(403);
    expect(!verdict.ok && verdict.refusal.body.error.code).toBe('PERMISSION_DENIED');
    expect(isPlatformAdminUser({ id: 'usr_member', positions: ['platform_admin'] })).toBe(false);
  });

  it('admits on the derived isPlatformAdmin alias alone', () => {
    expect(judgePlatformAdmin({ user: { id: 'u', isPlatformAdmin: true } }).ok).toBe(true);
  });

  it('refuses an anonymous caller 401 UNAUTHENTICATED', () => {
    const verdict = judgePlatformAdmin(null);
    expect(verdict.ok).toBe(false);
    expect(!verdict.ok && verdict.refusal.status).toBe(401);
    expect(!verdict.ok && verdict.refusal.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('refuses a signed-in plain member 403 PERMISSION_DENIED', () => {
    const verdict = judgePlatformAdmin({ user: { id: 'usr_member', positions: ['user'], role: 'user' } });
    expect(verdict.ok).toBe(false);
    expect(!verdict.ok && verdict.refusal.status).toBe(403);
    expect(!verdict.ok && verdict.refusal.body.error.code).toBe('PERMISSION_DENIED');
  });

  it('an org admin is NOT a platform admin', () => {
    expect(isPlatformAdminUser({ id: 'u', positions: ['user', 'org_admin', 'org_owner'] })).toBe(false);
  });

  it('still reads a pre-ADR-0068 role scalar as the legacy fallback', () => {
    expect(isPlatformAdminUser({ id: 'u', role: 'admin' })).toBe(true);
  });
});

describe('#9652 isLastLocalCredentialHolder', () => {
  const adapterFor = (holders: string[]) => ({
    findOne: async ({ where }: { where: Array<{ field: string; value: string }> }) => {
      const userId = where.find((w) => w.field === 'userId')?.value;
      return userId && holders.includes(userId) ? { userId } : null;
    },
    findMany: async () => holders.map((userId) => ({ userId })),
  });

  it('is true only for the sole credential holder', async () => {
    expect(await isLastLocalCredentialHolder(adapterFor(['a']), 'a')).toBe(true);
    expect(await isLastLocalCredentialHolder(adapterFor(['a', 'b']), 'a')).toBe(false);
  });

  it('is false for a user holding no credential account', async () => {
    expect(await isLastLocalCredentialHolder(adapterFor(['a']), 'b')).toBe(false);
  });

  it('fails OPEN on a lookup error — a transient failure must not block an admin', async () => {
    const broken = {
      findOne: async () => {
        throw new Error('db down');
      },
      findMany: async () => [],
    };
    expect(await isLastLocalCredentialHolder(broken, 'a')).toBe(false);
  });
});

describe('ADR-0151 D6 an AI service account\'s own row at the ban doors', () => {
  const AGENT = 'usr_target';
  const agentRow = (ban: Record<string, unknown> = {}) => ({
    [AGENT]: { id: AGENT, principal_kind: 'agent', accountable_user_id: 'usr_owner', banned: false, ...ban },
  });
  const SUSPENDED = { banned: true, ban_reason: 'Accountable owner banned by an administrator', ban_expires: null };

  it('a ban with an expiry is refused (400 INVALID_REQUEST), and nothing is written or audited', async () => {
    const { ctx, rec } = fakeContext({});
    const engine = fakeEngine(agentRow(SUSPENDED));
    const res = await runAdminBanUser(depsFor(ctx, engine), ADMIN, post({ userId: AGENT, banExpiresIn: 2 }));
    expect(res.status).toBe(400);
    expect(res.body.error?.code).toBe('INVALID_REQUEST');
    expect(rec.updates).toEqual([]);
    expect(rec.sessionsDeletedFor).toEqual([]);
    expect(engine.inserts).toEqual([]);
  });

  it('a ban of a stop its own family wrote takes the administrator\'s reason, with no expiry, and is audited', async () => {
    const { ctx, rec } = fakeContext({});
    const engine = fakeEngine(agentRow(SUSPENDED));
    const res = await runAdminBanUser(depsFor(ctx, engine), ADMIN, post({ userId: AGENT, banReason: 'Rewritten' }));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ banned: true, banReason: 'Rewritten' });
    expect(res.body.data).not.toHaveProperty('alreadySuspended');
    expect(rec.updates).toHaveLength(1);
    expect(rec.updates[0].data).toMatchObject({ banned: true, banReason: 'Rewritten', banExpires: null });
    expect(engine.inserts.map((i) => i.object)).toEqual(['sys_audit_log']);
  });

  it('#42235 a ban of a stop its family wrote since the cause existed (its cause, its own words or none) takes the administrator\'s reason and clears the cause', async () => {
    for (const stop of [
      { banned: true, ban_reason: null, ban_cause: 'owner_banned', ban_expires: null },
      { banned: true, ban_reason: 'Rotating keys', ban_cause: 'service_account_suspended', ban_expires: null },
    ]) {
      const { ctx, rec } = fakeContext({});
      const engine = fakeEngine(agentRow(stop));
      const res = await runAdminBanUser(depsFor(ctx, engine), ADMIN, post({ userId: AGENT, banReason: 'Rewritten' }));
      expect(res.status).toBe(200);
      expect(res.body.data).not.toHaveProperty('alreadySuspended');
      expect(rec.updates[0].data).toMatchObject({ banned: true, banReason: 'Rewritten', banExpires: null });
      expect(engine.updates).toEqual([{ object: 'sys_user', data: { id: AGENT, ban_cause: null } }]);
    }
  });

  it('#42235 a stop with no cause and words that are not the family\'s is a platform administrator\'s: kept as it is', async () => {
    const { ctx, rec } = fakeContext({});
    const engine = fakeEngine(agentRow({ banned: true, ban_reason: 'Rotating keys', ban_cause: null, ban_expires: null }));
    const res = await runAdminBanUser(depsFor(ctx, engine), ADMIN, post({ userId: AGENT, banReason: 'Rewritten' }));
    expect(res.body.data).toMatchObject({ banReason: 'Rotating keys', alreadySuspended: true });
    expect(rec.updates).toEqual([]);
    expect(engine.updates).toEqual([]);
  });

  it('a ban of a stop that is already a platform administrator\'s keeps its reason, writes nothing and audits nothing', async () => {
    const { ctx, rec } = fakeContext({});
    const engine = fakeEngine(agentRow({ ...SUSPENDED, ban_reason: 'Abuse' }));
    const res = await runAdminBanUser(depsFor(ctx, engine), ADMIN, post({ userId: AGENT, banReason: 'Rewritten' }));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ banned: true, banReason: 'Abuse', alreadySuspended: true });
    expect(rec.updates).toEqual([]);
    expect(engine.inserts).toEqual([]);
  });

  it('a platform administrator\'s stop in force carrying an expiry from before loses only the expiry, and that write is audited', async () => {
    const { ctx, rec } = fakeContext({});
    const engine = fakeEngine(agentRow({ ...SUSPENDED, ban_reason: 'Cooling off', ban_expires: new Date(Date.now() + 60_000).toISOString() }));
    const res = await runAdminBanUser(depsFor(ctx, engine), ADMIN, post({ userId: AGENT }));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ banReason: 'Cooling off', alreadySuspended: true });
    expect(rec.updates.map((u) => Object.keys(u.data).sort())).toEqual([['banExpires', 'updatedAt']]);
    expect(rec.updates[0].data.banExpires).toBeNull();
    expect(engine.inserts.map((i) => i.object)).toEqual(['sys_audit_log']);
  });

  it('a ban of an account whose own timed ban has lapsed clears the expiry it left behind', async () => {
    const { ctx, rec } = fakeContext({});
    const lapsed = agentRow({ banned: true, ban_reason: 'Cooling off', ban_expires: new Date(Date.now() - 60_000).toISOString() });
    const res = await runAdminBanUser(depsFor(ctx, fakeEngine(lapsed)), ADMIN, post({ userId: AGENT, banReason: 'Abuse' }));
    expect(res.status).toBe(200);
    expect(rec.updates).toHaveLength(1);
    expect(rec.updates[0].data).toMatchObject({ banned: true, banReason: 'Abuse', banExpires: null });
  });

  it('CONTROL: a running account is banned with no expiry, as suspend stops it', async () => {
    const { ctx, rec } = fakeContext({});
    const res = await runAdminBanUser(depsFor(ctx, fakeEngine(agentRow())), ADMIN, post({ userId: AGENT, banReason: 'Abuse' }));
    expect(res.status).toBe(200);
    expect(rec.updates[0].data).toMatchObject({ banned: true, banReason: 'Abuse', banExpires: null });
  });

  it('an unban of the row is refused (409 RESOURCE_CONFLICT), and nothing is written or audited', async () => {
    const { ctx, rec } = fakeContext({});
    const engine = fakeEngine(agentRow(SUSPENDED));
    const res = await runAdminUnbanUser(depsFor(ctx, engine), ADMIN, post({ userId: AGENT }));
    expect(res.status).toBe(409);
    expect(res.body.error?.code).toBe('RESOURCE_CONFLICT');
    expect(rec.updates).toEqual([]);
    expect(engine.inserts).toEqual([]);
  });

  for (const [what, deps] of [
    ['the engine read throws', (ctx: AuthBanContextLike) => depsFor(ctx, fakeEngine({}, { readFails: true }))],
    ['no data engine is wired', (ctx: AuthBanContextLike) => ({ getAuthContext: async () => ctx, getDataEngine: () => undefined })],
  ] as const) {
    it(`when ${what}, both doors answer 503 SERVICE_UNAVAILABLE and change nothing`, async () => {
      const { ctx, rec } = fakeContext({});
      const ban = await runAdminBanUser(deps(ctx), ADMIN, post({ userId: AGENT }));
      const unban = await runAdminUnbanUser(deps(ctx), ADMIN, post({ userId: AGENT }));
      expect([ban.status, ban.body.error?.code]).toEqual([503, 'SERVICE_UNAVAILABLE']);
      expect([unban.status, unban.body.error?.code]).toEqual([503, 'SERVICE_UNAVAILABLE']);
      expect(rec.updates).toEqual([]);
      expect(rec.sessionsDeletedFor).toEqual([]);
    });
  }

  it('CONTROL: the unban door still lifts a person\'s ban, and audits it', async () => {
    const { ctx, rec } = fakeContext({});
    const engine = fakeEngine({ [AGENT]: { id: AGENT, principal_kind: 'human', banned: true } });
    const res = await runAdminUnbanUser(depsFor(ctx, engine), ADMIN, post({ userId: AGENT }));
    expect(res.status).toBe(200);
    expect(rec.updates[0].data).toMatchObject({ banned: false });
    expect(engine.inserts.map((i) => i.object)).toEqual(['sys_audit_log']);
  });
});
