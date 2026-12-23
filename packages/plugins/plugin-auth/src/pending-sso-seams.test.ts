// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#33181] The seams under the pending-person doors, one module at a time:
// the host notifier (fail-open, never throws), the session admission refusal
// (pending, banned without the admin plugin, a read that fails), the
// engine-backed ban writer, and the ban doors choosing their writer and
// telling the host. The doors end to end are pinned in
// `pending-sso-users.test.ts`.

import { describe, it, expect, vi } from 'vitest';
import {
  EnvironmentUserHostRefusal,
  notifyEnvironmentUserHost,
  readEnvironmentUserRosterStates,
  ROSTER_STATE_READ_MAX_IDS,
  type EnvironmentUserEvent,
  type EnvironmentUserHost,
} from './environment-user-host';
import { runReadRosterStates } from './roster-states-endpoint';
import {
  BANNED_USER_SESSION_REFUSAL,
  PENDING_SSO_SESSION_REFUSAL,
  refuseInactiveUserSession,
} from './user-session-admission';
import { USER_ROW_READ_FAULT_REFUSAL } from './service-account-identity';
import { engineUserBanWriter } from './user-ban-write';
import { BAN_OUTCOME_HOST_DEFERRED, runAdminBanUser, runAdminUnbanUser, type AuthBanContextLike } from './admin-ban-endpoints';
import { isPendingSsoSource, pendingSsoPasswordRefusal, PENDING_SSO_MESSAGES, PENDING_SSO_SOURCE } from './pending-sso-marker';

const EVENT: EnvironmentUserEvent = {
  userId: 'usr_1',
  email: 'one@example.com',
  name: 'One',
  source: PENDING_SSO_SOURCE,
  actorId: 'usr_admin',
  occurredAt: '2026-11-14T00:00:00.000Z',
};

describe('[#33181] the environment-user host notifier', () => {
  it('calls the member for the kind, once, and answers notified', async () => {
    const host = { userAdded: vi.fn(), userDeactivated: vi.fn(), userReactivated: vi.fn() };
    expect(await notifyEnvironmentUserHost(() => host, 'deactivated', EVENT)).toEqual({ notified: true });
    expect(host.userDeactivated).toHaveBeenCalledExactlyOnceWith(EVENT);
    expect(host.userAdded).not.toHaveBeenCalled();
    expect(host.userReactivated).not.toHaveBeenCalled();
  });

  it('a host that throws is answered host_failed and logged, never rethrown', async () => {
    const warn = vi.fn();
    const host = { userAdded: () => Promise.reject(new Error('cloud down')), userDeactivated: vi.fn(), userReactivated: vi.fn() };
    expect(await notifyEnvironmentUserHost(() => host, 'added', EVENT, { warn })).toEqual({ notified: false, reason: 'host_failed' });
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0]![0])).toContain('cloud down');
  });

  it('an accessor that throws is answered host_failed too', async () => {
    const outcome = await notifyEnvironmentUserHost(() => {
      throw new Error('not wired yet');
    }, 'reactivated', EVENT);
    expect(outcome).toEqual({ notified: false, reason: 'host_failed' });
  });

  it('no accessor, or one that answers nothing, is answered no_host', async () => {
    expect(await notifyEnvironmentUserHost(undefined, 'added', EVENT)).toEqual({ notified: false, reason: 'no_host' });
    expect(await notifyEnvironmentUserHost(() => undefined, 'added', EVENT)).toEqual({ notified: false, reason: 'no_host' });
  });
});

/** An engine with one `sys_user` row; records updates. */
function rowEngine(
  row: Record<string, unknown> | undefined,
  opts: { readFails?: boolean; accounts?: Array<Record<string, unknown>> } = {},
) {
  const updates: Array<Record<string, unknown>> = [];
  return {
    updates,
    find: vi.fn(async (object: string, query?: { where?: Record<string, unknown> }) => {
      if (opts.readFails) throw new Error('store down');
      if (object === 'sys_account') {
        return (opts.accounts ?? []).filter((a) =>
          Object.entries(query?.where ?? {}).every(([k, v]) => {
            // Scalar equality only: a combinator is refused, never read as a field name.
            if (k.startsWith('$')) throw new Error(`rowEngine double: unsupported where operator ${k}`);
            return a[k] === v;
          }),
        );
      }
      return row ? [row] : [];
    }),
    update: vi.fn(async (_object: string, data: Record<string, unknown>) => {
      updates.push(data);
      return data;
    }),
  };
}

describe('[#33181] the session admission refusal', () => {
  const admitAll = { enforceBan: () => true };

  it('refuses a pending row 403 PERMISSION_DENIED', async () => {
    const engine = rowEngine({ id: 'u', source: PENDING_SSO_SOURCE });
    await expect(refuseInactiveUserSession(engine, { userId: 'u' }, admitAll)).rejects.toMatchObject({
      statusCode: 403,
      body: expect.objectContaining({ code: 'PERMISSION_DENIED', message: PENDING_SSO_SESSION_REFUSAL.message }),
    });
  });

  it('refuses a banned row 403 BANNED_USER when it enforces bans, asking only for a banned row', async () => {
    const enforceBan = vi.fn(() => true);
    await expect(
      refuseInactiveUserSession(rowEngine({ id: 'u', source: 'env_native', banned: true }), { userId: 'u' }, { enforceBan }),
    ).rejects.toMatchObject({
      statusCode: 403,
      body: expect.objectContaining({ code: 'BANNED_USER', message: BANNED_USER_SESSION_REFUSAL.message }),
    });
    expect(enforceBan).toHaveBeenCalledOnce();

    enforceBan.mockClear();
    await refuseInactiveUserSession(rowEngine({ id: 'u', source: 'env_native', banned: false }), { userId: 'u' }, { enforceBan });
    expect(enforceBan).not.toHaveBeenCalled();
  });

  it('admits a banned row when the admin plugin decides instead', async () => {
    const engine = rowEngine({ id: 'u', source: 'env_native', banned: true });
    await expect(refuseInactiveUserSession(engine, { userId: 'u' }, { enforceBan: () => false })).resolves.toBeUndefined();
    expect(engine.updates).toEqual([]);
  });

  it('lifts a ban whose expiry has passed, with its cause, and admits the session', async () => {
    const engine = rowEngine({ id: 'u', banned: 1, ban_expires: new Date(Date.now() - 1000).toISOString() });
    await expect(refuseInactiveUserSession(engine, { userId: 'u' }, admitAll)).resolves.toBeUndefined();
    expect(engine.updates).toEqual([{ id: 'u', banned: false, ban_reason: null, ban_cause: null, ban_expires: null, updated_at: expect.any(Date) }]);
  });

  it('a ban whose expiry has not passed still refuses', async () => {
    const engine = rowEngine({ id: 'u', banned: true, ban_expires: new Date(Date.now() + 60_000).toISOString() });
    await expect(refuseInactiveUserSession(engine, { userId: 'u' }, admitAll)).rejects.toMatchObject({ statusCode: 403 });
    expect(engine.updates).toEqual([]);
  });

  it('a read that fails refuses the session 503, never admits it', async () => {
    await expect(
      refuseInactiveUserSession(rowEngine(undefined, { readFails: true }), { userId: 'u' }, admitAll),
    ).rejects.toMatchObject({
      statusCode: 503,
      body: expect.objectContaining({ code: 'SERVICE_UNAVAILABLE', message: USER_ROW_READ_FAULT_REFUSAL.message }),
    });
  });

  it('CONTROL: env_native, idp_provisioned, a missing row and a missing engine are admitted', async () => {
    for (const source of ['env_native', 'idp_provisioned', null]) {
      await expect(refuseInactiveUserSession(rowEngine({ id: 'u', source }), { userId: 'u' }, admitAll)).resolves.toBeUndefined();
    }
    await expect(refuseInactiveUserSession(rowEngine(undefined), { userId: 'u' }, admitAll)).resolves.toBeUndefined();
    await expect(refuseInactiveUserSession(undefined, { userId: 'u' }, admitAll)).resolves.toBeUndefined();
  });
});

describe('[#33181] the engine-backed ban writer', () => {
  it('lands the vendor-shaped ban write on the sys_user columns, as the system', async () => {
    const engine = rowEngine(undefined);
    const expires = new Date('2026-12-01T00:00:00.000Z');
    const updatedAt = new Date('2026-11-14T00:00:00.000Z');
    await engineUserBanWriter(engine).updateUser('u', { banned: true, banReason: 'r', banExpires: expires, updatedAt });
    expect(engine.update).toHaveBeenCalledWith(
      'sys_user',
      { id: 'u', banned: true, ban_reason: 'r', ban_expires: expires, updated_at: updatedAt },
      { context: expect.objectContaining({ isSystem: true }) },
    );
  });

  it('refuses a field that is not part of the ban write instead of guessing its column', async () => {
    const engine = rowEngine(undefined);
    await expect(engineUserBanWriter(engine).updateUser('u', { role: 'admin' })).rejects.toThrow(/not a ban field/);
    expect(engine.update).not.toHaveBeenCalled();
  });
});

describe('[#33181] the ban doors choose their writer and tell the host', () => {
  const ADMIN = { id: 'usr_admin', email: 'admin@example.com' };
  const post = (body: unknown) =>
    new Request('http://local/api/v1/auth/admin/ban-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const context = () => {
    const vendorWrites: Array<Record<string, unknown>> = [];
    const ctx: AuthBanContextLike = {
      internalAdapter: {
        findUserById: async (id) => ({ id, email: 'target@example.com', name: 'Target' }),
        updateUser: async (_id, data) => void vendorWrites.push(data),
        deleteUserSessions: async () => true,
      },
      adapter: { findOne: async () => null, findMany: async () => [] },
    };
    return { ctx, vendorWrites };
  };

  it('with a writer handed in, the ban and the unban land through it and not through the vendor adapter', async () => {
    const { ctx, vendorWrites } = context();
    const writes: Array<Record<string, unknown>> = [];
    const deps = {
      getAuthContext: async () => ctx,
      getBanWriter: async () => ({ updateUser: async (_id: string, data: Record<string, unknown>) => void writes.push(data) }),
      getDataEngine: () => rowEngine({ id: 'usr_t' }),
    };
    expect((await runAdminBanUser(deps, ADMIN, post({ userId: 'usr_t' }))).status).toBe(200);
    expect((await runAdminUnbanUser(deps, ADMIN, post({ userId: 'usr_t' }))).status).toBe(200);
    expect(writes.map((w) => w.banned)).toEqual([true, false]);
    expect(vendorWrites).toEqual([]);
  });

  it('CONTROL: a writer answering undefined (the admin plugin mounted) leaves the vendor adapter writing, and no host keeps the answer as it was', async () => {
    const { ctx, vendorWrites } = context();
    const res = await runAdminBanUser({ getAuthContext: async () => ctx, getBanWriter: async () => undefined, getDataEngine: () => rowEngine({ id: 'usr_t' }) }, ADMIN, post({ userId: 'usr_t' }));
    expect(res.status).toBe(200);
    expect(vendorWrites.map((w) => w.banned)).toEqual([true]);
    expect(res.body.data).not.toHaveProperty('host');
  });

  it('with a host wired, a ban tells it deactivated and an unban reactivated, with the row\'s source', async () => {
    const { ctx } = context();
    const host = { userAdded: vi.fn(), userDeactivated: vi.fn(), userReactivated: vi.fn() };
    const deps = {
      getAuthContext: async () => ctx,
      host: () => host,
      getDataEngine: () => rowEngine({ id: 'usr_t', source: 'idp_provisioned' }),
    };
    const banned = await runAdminBanUser(deps, ADMIN, post({ userId: 'usr_t' }));
    const unbanned = await runAdminUnbanUser(deps, ADMIN, post({ userId: 'usr_t' }));
    expect(banned.body.data).toMatchObject({ host: { notified: true } });
    expect(unbanned.body.data).toMatchObject({ host: { notified: true } });
    expect(host.userDeactivated).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'usr_t', email: 'target@example.com', source: 'idp_provisioned', actorId: ADMIN.id }),
    );
    expect(host.userReactivated).toHaveBeenCalledOnce();
  });
});

describe('[#33181] the pending marker', () => {
  it('reads only its own value as pending', () => {
    expect(isPendingSsoSource('idp_pending')).toBe(true);
    for (const other of ['idp_provisioned', 'env_native', null, undefined, '']) expect(isPendingSsoSource(other)).toBe(false);
  });

  it('each password door answers 409 RESOURCE_CONFLICT with its own sentence', () => {
    for (const door of ['setUserPassword', 'setInitialPassword', 'resetPassword'] as const) {
      expect(pendingSsoPasswordRefusal(door)).toEqual({
        status: 409,
        body: { success: false, error: { code: 'RESOURCE_CONFLICT', message: PENDING_SSO_MESSAGES[door] } },
      });
    }
  });

  it('the package entry exports the doors, the marker and the host seam', async () => {
    const entry = await import('./index');
    expect(entry.PENDING_SSO_SOURCE).toBe('idp_pending');
    expect(typeof entry.runAddSsoUser).toBe('function');
    expect(typeof entry.runImportSsoUsers).toBe('function');
    expect(typeof entry.notifyEnvironmentUserHost).toBe('function');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// [#41302] The roster-state read: what the host reports for Setup → Users
// ─────────────────────────────────────────────────────────────────────────────

describe('[#41302] the roster-state reader fails open to no state', () => {
  const hostWith = (readRosterStates?: EnvironmentUserHost['readRosterStates']): EnvironmentUserHost => ({
    userAdded: () => {},
    userDeactivated: () => {},
    userReactivated: () => {},
    ...(readRosterStates ? { readRosterStates } : {}),
  });
  const LAPSED = { state: 'invitation_lapsed', since: '2026-12-14T10:00:00.000Z' } as const;
  const REMOVED = { state: 'removed_from_organization', since: '2026-12-14T11:00:00.000Z' } as const;

  it('answers each state the host reports, asked once with the de-duplicated ids', async () => {
    const asked: string[][] = [];
    const host = hostWith(async (ids) => {
      asked.push([...ids]);
      return { usr_a: LAPSED, usr_b: REMOVED };
    });
    const states = await readEnvironmentUserRosterStates(() => host, ['usr_a', 'usr_b', 'usr_c', 'usr_a']);
    expect(states).toEqual({ usr_a: LAPSED, usr_b: REMOVED });
    expect(asked).toEqual([['usr_a', 'usr_b', 'usr_c']]);
  });

  it('no host, a host without the member, or no ids: no state and no call', async () => {
    expect(await readEnvironmentUserRosterStates(undefined, ['usr_a'])).toEqual({});
    expect(await readEnvironmentUserRosterStates(() => undefined, ['usr_a'])).toEqual({});
    expect(await readEnvironmentUserRosterStates(() => hostWith(), ['usr_a'])).toEqual({});
    const read = vi.fn(async () => ({}));
    expect(await readEnvironmentUserRosterStates(() => hostWith(read), [])).toEqual({});
    expect(read).not.toHaveBeenCalled();
  });

  it('a host that throws, cannot be resolved, or answers late gives no state and is logged', async () => {
    const warn = vi.fn();
    const throwing = hostWith(async () => {
      throw new Error('control plane down');
    });
    expect(await readEnvironmentUserRosterStates(() => throwing, ['usr_a'], { warn })).toEqual({});
    expect(warn.mock.calls[0]![0]).toContain('control plane down');
    expect(
      await readEnvironmentUserRosterStates(() => {
        throw new Error('not wired yet');
      }, ['usr_a'], { warn }),
    ).toEqual({});
    const late = hostWith(() => new Promise(() => {}));
    expect(await readEnvironmentUserRosterStates(() => late, ['usr_a'], { warn }, 20)).toEqual({});
    expect(warn.mock.calls.at(-1)![0]).toContain('no answer within 20 ms');
  });

  it('⛔ a state the framework cannot read is no state, never removed_from_organization', async () => {
    for (const answer of [null, 'removed_from_organization', ['usr_a'], 42]) {
      const host = hostWith(async () => answer as never);
      expect(await readEnvironmentUserRosterStates(() => host, ['usr_a'], { warn: () => {} })).toEqual({});
    }
    const host = hostWith(async () => ({
      usr_a: { state: 'removed', since: REMOVED.since },
      usr_b: { state: 'REMOVED_FROM_ORGANIZATION', since: REMOVED.since },
      usr_c: { state: 'removed_from_organization' },
      usr_d: 'removed_from_organization',
      usr_e: { state: 'deactivation_deferred', since: REMOVED.since },
      usr_not_asked: REMOVED,
      usr_f: REMOVED,
    }) as never);
    expect(
      await readEnvironmentUserRosterStates(() => host, ['usr_a', 'usr_b', 'usr_c', 'usr_d', 'usr_e', 'usr_f']),
    ).toEqual({ usr_f: REMOVED });
  });

  it('an answer that throws when read (L2 N2) gives no state for the page, never throws', async () => {
    const warn = vi.fn();
    const keysThrow = new Proxy({}, {
      ownKeys() {
        throw new Error('keys exploded');
      },
    });
    const getterThrows = {
      usr_a: REMOVED,
      get usr_b(): never {
        throw new Error('getter exploded');
      },
    };
    for (const answer of [keysThrow, getterThrows]) {
      const host = hostWith(async () => answer as never);
      await expect(readEnvironmentUserRosterStates(() => host, ['usr_a', 'usr_b'], { warn })).resolves.toEqual({});
    }
    expect(warn.mock.calls.map((c) => c[0]).join('\n')).toMatch(/keys exploded[\s\S]*getter exploded/);
  });

  it(`more than ${ROSTER_STATE_READ_MAX_IDS} ids is the caller's error, before the host is asked`, async () => {
    const read = vi.fn(async () => ({}));
    const ids = Array.from({ length: ROSTER_STATE_READ_MAX_IDS + 1 }, (_, i) => `usr_${i}`);
    await expect(readEnvironmentUserRosterStates(() => hostWith(read), ids)).rejects.toThrow(RangeError);
    expect(read).not.toHaveBeenCalled();
  });

  describe('the admin/roster-states door', () => {
    const post = (body: unknown) =>
      new Request('http://localhost/api/v1/auth/admin/roster-states', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });
    const reporting = () => hostWith(async () => ({ usr_a: LAPSED }));

    it('managed: answers the reported states', async () => {
      const host = reporting();
      const res = await runReadRosterStates({ isCloudManaged: () => true, host: () => host }, post({ userIds: ['usr_a', 'usr_b'] }));
      expect(res).toEqual({ status: 200, body: { success: true, data: { states: { usr_a: LAPSED } } } });
    });

    it('CONTROL: off a managed environment it answers no state and asks no host', async () => {
      const read = vi.fn(async () => ({ usr_a: LAPSED }));
      const host = hostWith(read);
      const res = await runReadRosterStates({ isCloudManaged: () => false, host: () => host }, post({ userIds: ['usr_a'] }));
      expect(res.body).toEqual({ success: true, data: { states: {} } });
      expect(read).not.toHaveBeenCalled();
    });

    it('a malformed body is 400 INVALID_REQUEST and asks no host', async () => {
      const read = vi.fn(async () => ({}));
      const deps = { isCloudManaged: () => true, host: () => hostWith(read) };
      const tooMany = Array.from({ length: ROSTER_STATE_READ_MAX_IDS + 1 }, (_, i) => `usr_${i}`);
      for (const body of ['not json', [], {}, { userIds: 'usr_a' }, { userIds: [''] }, { userIds: [1] }, { userIds: [], extra: 1 }, { userIds: tooMany }]) {
        const res = await runReadRosterStates(deps, post(body));
        expect(res.status, JSON.stringify(body).slice(0, 40)).toBe(400);
        expect((res.body.error as { code: string }).code).toBe('INVALID_REQUEST');
      }
      expect(read).not.toHaveBeenCalled();
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// [#41342] A host that accepts a deactivation as deferred
// ─────────────────────────────────────────────────────────────────────────────

describe('[#41342] a deactivation the host accepts as deferred', () => {
  const ADMIN = { id: 'usr_admin', email: 'admin@example.com' };
  const post = (body: unknown) =>
    new Request('http://local/api/v1/auth/admin/ban-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  /** An engine that records the admin audit rows it is asked to write. */
  const auditingEngine = () => {
    const engine = rowEngine({ id: 'usr_t', source: 'idp_provisioned' });
    const audits: Array<Record<string, unknown>> = [];
    return Object.assign(engine, {
      audits,
      insert: vi.fn(async (object: string, data: Record<string, unknown>) => {
        if (object === 'sys_audit_log') audits.push(data);
        return data;
      }),
    });
  };
  const banDeps = (userDeactivated: EnvironmentUserHost['userDeactivated']) => {
    const writes: Array<Record<string, unknown>> = [];
    const engine = auditingEngine();
    const ctx: AuthBanContextLike = {
      internalAdapter: {
        findUserById: async (id) => ({ id, email: 'target@example.com', name: 'Target' }),
        updateUser: async (_id, data) => void writes.push(data),
        deleteUserSessions: async () => true,
      },
      adapter: { findOne: async () => null, findMany: async () => [] },
    };
    const host: EnvironmentUserHost = { userAdded: vi.fn(), userDeactivated, userReactivated: vi.fn() };
    return { writes, engine, deps: { getAuthContext: async () => ctx, host: () => host, getDataEngine: () => engine } };
  };
  const auditMetadata = (audits: Array<Record<string, unknown>>): Record<string, unknown> => {
    const raw = audits.at(-1)?.metadata;
    return typeof raw === 'string' ? JSON.parse(raw) : (raw as Record<string, unknown>);
  };

  it('the notifier answers notified and deferred for { deferred: true }', async () => {
    const host = { userAdded: vi.fn(), userDeactivated: vi.fn(async () => ({ deferred: true as const })), userReactivated: vi.fn() };
    expect(await notifyEnvironmentUserHost(() => host, 'deactivated', EVENT)).toEqual({ notified: true, deferred: true });
  });

  it('CONTROL: any other value the member resolves is the plain answer, never deferred', async () => {
    for (const answer of [undefined, null, {}, { deferred: false }, { deferred: 'true' }, { deferred: 1 }, true, 'deferred']) {
      const host = { userAdded: vi.fn(), userDeactivated: vi.fn(async () => answer as never), userReactivated: vi.fn() };
      expect(await notifyEnvironmentUserHost(() => host, 'deactivated', EVENT), String(JSON.stringify(answer))).toEqual({ notified: true });
    }
  });

  it('only the deactivation reads it: a removal answered by userDeactivated, and every other member, is not deferred', async () => {
    const deferred = async () => ({ deferred: true as const });
    const host = { userAdded: deferred, userDeactivated: deferred, userReactivated: deferred } as unknown as EnvironmentUserHost;
    for (const kind of ['added', 'reactivated', 'removed'] as const) {
      expect(await notifyEnvironmentUserHost(() => host, kind, EVENT), kind).toEqual({ notified: true });
    }
  });

  it('the ban lands, and the door answers the host as deferred with outcome host_deferred inside data', async () => {
    const { deps, writes, engine } = banDeps(async () => ({ deferred: true }));
    const res = await runAdminBanUser(deps, ADMIN, post({ userId: 'usr_t' }));
    expect(res.status).toBe(200);
    expect(writes.map((w) => w.banned)).toEqual([true]);
    expect(res.body).toMatchObject({
      success: true,
      data: { userId: 'usr_t', banned: true, host: { notified: true, deferred: true }, outcome: BAN_OUTCOME_HOST_DEFERRED },
    });
    // Inside `data`, never beside it: every road to the result unwraps `data`.
    expect(res.body).not.toHaveProperty('outcome');
    expect(BAN_OUTCOME_HOST_DEFERRED).toBe('host_deferred');
    expect(auditMetadata(engine.audits)).toMatchObject({ event: 'user.admin_banned', hostNotified: true, hostDeferred: true });
  });

  it('CONTROL: a host that answers nothing gives the plain answer, with no outcome and no hostDeferred', async () => {
    const { deps, engine } = banDeps(async () => {});
    const res = await runAdminBanUser(deps, ADMIN, post({ userId: 'usr_t' }));
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('outcome');
    expect(res.body.data).not.toHaveProperty('outcome');
    expect(res.body.data).toMatchObject({ host: { notified: true } });
    expect(res.body.data?.host).not.toHaveProperty('deferred');
    const metadata = auditMetadata(engine.audits);
    expect(metadata).toMatchObject({ hostNotified: true });
    expect(metadata).not.toHaveProperty('hostDeferred');
  });

  it('CONTROL: a refusal still wins over a deferral — nothing is written and no outcome is answered', async () => {
    const { deps, writes } = banDeps(async () => {
      throw new EnvironmentUserHostRefusal(409, 'RESOURCE_CONFLICT', 'An organization owner cannot be deactivated here.');
    });
    const res = await runAdminBanUser(deps, ADMIN, post({ userId: 'usr_t' }));
    expect(res.status).toBe(409);
    expect(res.body).not.toHaveProperty('outcome');
    expect(res.body).not.toHaveProperty('data');
    expect(writes).toEqual([]);
  });
});
