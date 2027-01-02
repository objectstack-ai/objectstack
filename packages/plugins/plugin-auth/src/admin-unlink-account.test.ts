// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0166 D5 (O5) — `POST /admin/unlink-account` over a fake `$context`:
 * every refusal (code, status and `details.reason`, ADR-0112) writes nothing,
 * the unlink record is written before the delete and a record that cannot be
 * written keeps the binding, a host hook that keeps the row is said so, no
 * session is touched, the audit row names the administrator at the keyboard,
 * and a notice that is not sent answers `notified: false`. The same route
 * over a real store, the vendor's hooks and the vendor path's own record:
 * `__tests__/admin-unlink-account.real-store.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { runAdminUnlinkAccount, type AdminUnlinkContextLike, type AdminUnlinkEndpointDeps } from './admin-unlink-account.js';
import { unlinkTombstoneIdentifier } from './implicit-account-linking.js';

const ADMIN = { id: 'usr_admin', email: 'admin@example.test' };

type Row = { id: string; userId: string; providerId: string };

interface World {
  ctx: AdminUnlinkContextLike;
  rows: Row[];
  /** Every write and delete, in order. */
  log: string[];
  verification: Array<Record<string, unknown>>;
}

function world(opts: { rows?: Row[]; users?: string[]; verificationFails?: boolean; hostKeeps?: boolean } = {}): World {
  const users = new Set(opts.users ?? ['usr_target', 'usr_other', ADMIN.id]);
  const rows: Row[] = opts.rows ?? [
    { id: 'acc_pw', userId: 'usr_target', providerId: 'credential' },
    { id: 'acc_wecom', userId: 'usr_target', providerId: 'wecom' },
    { id: 'acc_other', userId: 'usr_other', providerId: 'wecom' },
  ];
  const log: string[] = [];
  const verification: Array<Record<string, unknown>> = [];
  const ctx: AdminUnlinkContextLike = {
    internalAdapter: {
      findUserById: async (id) => (users.has(id) ? { id } : null),
      findAccounts: async (userId) => rows.filter((r) => r.userId === userId).map((r) => ({ ...r })),
      deleteAccount: async (id) => {
        log.push(`delete:${id}`);
        if (opts.hostKeeps) return;
        const i = rows.findIndex((r) => r.id === id);
        if (i >= 0) rows.splice(i, 1);
      },
    },
    adapter: {
      findOne: async ({ where }) => verification.find((v) => v.identifier === (where[0] as { value: string }).value) ?? null,
      create: async ({ data }) => {
        if (opts.verificationFails) throw new Error('verification store down');
        log.push(`record:${String(data.identifier)}`);
        verification.push(data);
        return data;
      },
      deleteMany: async () => 0,
    },
  };
  return { ctx, rows, log, verification };
}

function deps(w: World, over: Partial<AdminUnlinkEndpointDeps> = {}) {
  const events: Array<Record<string, unknown>> = [];
  const emit = vi.fn(async (_input: Record<string, unknown>) => ({ delivered: 1 }));
  const logger = { warn: vi.fn() };
  const d: AdminUnlinkEndpointDeps = {
    getAuthContext: async () => w.ctx,
    getDataEngine: () => ({
      // The person's sign-in methods, none of them held.
      find: async () => (await w.ctx.internalAdapter.findAccounts('usr_target')).map((a) => ({ id: a.id, held_at: null })),
      findOne: async (_o: string, q: { where: Record<string, unknown> }) =>
        q.where.user_id === 'usr_target' && q.where.role === undefined ? { organization_id: 'org_1' } : null,
    }),
    getAuditSink: () => ({ recordAuthEvent: async (e: Record<string, unknown>) => void events.push(e) }) as never,
    getMessaging: () => ({ emit }),
    providerDisplayName: (id) => (id === 'wecom' ? 'WeCom' : id),
    logger,
    ...over,
  };
  return { d, events, emit, logger };
}

const post = (body: unknown): Request =>
  new Request('http://local/api/v1/auth/admin/unlink-account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('admin unlink — refusals write nothing', () => {
  const refusals: Array<[string, unknown, number, string, string | undefined]> = [
    ['userId missing', { accountId: 'acc_wecom' }, 400, 'INVALID_REQUEST', undefined],
    ['accountId missing', { userId: 'usr_target' }, 400, 'INVALID_REQUEST', undefined],
    ['a body that does not parse', '{"userId": "usr_target"', 400, 'INVALID_REQUEST', undefined],
    ['the administrator themselves', { userId: ADMIN.id, accountId: 'acc_x' }, 400, 'INVALID_REQUEST', 'self'],
    ['a person who does not exist', { userId: 'usr_nobody', accountId: 'acc_wecom' }, 404, 'RESOURCE_NOT_FOUND', undefined],
    ['a binding that does not exist', { userId: 'usr_target', accountId: 'acc_nope' }, 404, 'RESOURCE_NOT_FOUND', undefined],
    ['the password row', { userId: 'usr_target', accountId: 'acc_pw' }, 409, 'RESOURCE_CONFLICT', 'password'],
  ];
  for (const [name, body, status, code, reason] of refusals) {
    it(`${name}: ${status} ${code}${reason ? ` (${reason})` : ''}`, async () => {
      const w = world();
      const { d, events, emit } = deps(w);
      const res = await runAdminUnlinkAccount(d, ADMIN, post(body));
      expect(res.status).toBe(status);
      expect(res.body.success).toBe(false);
      expect(res.body.error?.code).toBe(code);
      expect(res.body.error?.details?.reason).toBe(reason);
      expect(w.log).toEqual([]);
      expect(events).toEqual([]);
      expect(emit).not.toHaveBeenCalled();
    });
  }

  it("another person's binding reads exactly as a binding that does not exist", async () => {
    const w = world();
    const other = await runAdminUnlinkAccount(deps(w).d, ADMIN, post({ userId: 'usr_target', accountId: 'acc_other' }));
    const none = await runAdminUnlinkAccount(deps(w).d, ADMIN, post({ userId: 'usr_target', accountId: 'acc_nope' }));
    expect(other).toEqual(none);
    expect(w.rows.map((r) => r.id)).toContain('acc_other');
  });

  it('the platform identity row is refused 409 (platform_identity)', async () => {
    const w = world({
      rows: [
        { id: 'acc_pw', userId: 'usr_target', providerId: 'credential' },
        { id: 'acc_cloud', userId: 'usr_target', providerId: 'objectstack-cloud' },
      ],
    });
    const res = await runAdminUnlinkAccount(deps(w).d, ADMIN, post({ userId: 'usr_target', accountId: 'acc_cloud' }));
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'RESOURCE_CONFLICT', details: { reason: 'platform_identity' } });
    expect(w.log).toEqual([]);
  });

  it("the person's last sign-in way is refused 409 (last_sign_in_method), counted over every row", async () => {
    const w = world({ rows: [{ id: 'acc_wecom', userId: 'usr_target', providerId: 'wecom' }] });
    const res = await runAdminUnlinkAccount(deps(w).d, ADMIN, post({ userId: 'usr_target', accountId: 'acc_wecom' }));
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'RESOURCE_CONFLICT', details: { reason: 'last_sign_in_method' } });
    expect(w.log).toEqual([]);
  });

  it('CONTROL: a second linked provider (no password) is not the last way, and is removed', async () => {
    const w = world({
      rows: [
        { id: 'acc_wecom', userId: 'usr_target', providerId: 'wecom' },
        { id: 'acc_google', userId: 'usr_target', providerId: 'google' },
      ],
    });
    const res = await runAdminUnlinkAccount(deps(w).d, ADMIN, post({ userId: 'usr_target', accountId: 'acc_wecom' }));
    expect(res.status).toBe(200);
    expect(w.rows.map((r) => r.id)).toEqual(['acc_google']);
  });
});

describe('admin unlink — a success', () => {
  it('writes the unlink record BEFORE the delete, removes only that row, audits and tells the person', async () => {
    const w = world();
    const { d, events, emit } = deps(w);
    const res = await runAdminUnlinkAccount(d, ADMIN, post({ userId: 'usr_target', accountId: 'acc_wecom' }));
    expect(res).toEqual({
      status: 200,
      body: { success: true, data: { userId: 'usr_target', accountId: 'acc_wecom', providerId: 'wecom', notified: true } },
    });
    expect(w.log).toEqual([`record:${unlinkTombstoneIdentifier('usr_target', 'wecom')}`, 'delete:acc_wecom']);
    expect(w.rows.map((r) => r.id)).toEqual(['acc_pw', 'acc_other']);
    expect(events).toEqual([
      {
        action: 'identity_unlinked',
        userId: 'usr_target',
        actor: ADMIN.id,
        context: { provider_id: 'wecom', endpoint: '/admin/unlink-account' },
      },
    ]);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0]![0]).toMatchObject({ audience: ['usr_target'], organizationId: 'org_1', payload: { providerName: 'WeCom' } });
    // ⛔ No address, token or provider answer reaches the audit row.
    expect(JSON.stringify(events)).not.toMatch(/@/);
  });

  it("the audit row carries the administrator's client (ip_address, user_agent) as a person's own unlink row does", async () => {
    const w = world();
    const { d, events } = deps(w, { clientFingerprint: { ipAddress: '203.0.113.7', userAgent: 'Setup/1.0' } });
    const res = await runAdminUnlinkAccount(d, ADMIN, post({ userId: 'usr_target', accountId: 'acc_wecom' }));
    expect(res.status).toBe(200);
    expect(events).toEqual([
      {
        action: 'identity_unlinked',
        userId: 'usr_target',
        actor: ADMIN.id,
        ipAddress: '203.0.113.7',
        userAgent: 'Setup/1.0',
        context: { provider_id: 'wecom', endpoint: '/admin/unlink-account' },
      },
    ]);
  });

  it('an existing unlink record for the pair is kept, not written twice', async () => {
    const w = world();
    w.verification.push({ identifier: unlinkTombstoneIdentifier('usr_target', 'wecom') });
    const res = await runAdminUnlinkAccount(deps(w).d, ADMIN, post({ userId: 'usr_target', accountId: 'acc_wecom' }));
    expect(res.status).toBe(200);
    expect(w.log).toEqual(['delete:acc_wecom']);
  });

  it('on an impersonation session the audit actor is the administrator at the keyboard', async () => {
    const w = world();
    const { d, events, emit } = deps(w);
    await runAdminUnlinkAccount(d, { ...ADMIN, impersonatedBy: 'usr_keyboard' }, post({ userId: 'usr_target', accountId: 'acc_wecom' }));
    expect(events[0]).toMatchObject({ actor: 'usr_keyboard' });
    expect(emit.mock.calls[0]![0]).toMatchObject({ actorId: 'usr_keyboard' });
  });

  it('a notice that is not sent answers notified: false; the binding is still removed', async () => {
    const w = world();
    const { d, events, logger } = deps(w, { getMessaging: () => undefined });
    const res = await runAdminUnlinkAccount(d, ADMIN, post({ userId: 'usr_target', accountId: 'acc_wecom' }));
    expect(res.status).toBe(200);
    expect(res.body.data?.notified).toBe(false);
    expect(w.rows.map((r) => r.id)).not.toContain('acc_wecom');
    expect(events).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('an audit sink that throws, or none, never fails the unlink', async () => {
    for (const sink of [undefined, { recordAuthEvent: async () => { throw new Error('ledger down'); } }]) {
      const w = world();
      const res = await runAdminUnlinkAccount(deps(w, { getAuditSink: () => sink as never }).d, ADMIN, post({ userId: 'usr_target', accountId: 'acc_wecom' }));
      expect(res.status).toBe(200);
    }
  });
});

describe('admin unlink — fail closed', () => {
  it('an unlink record that cannot be written refuses 503 and the binding stays; nothing audited or told', async () => {
    const w = world({ verificationFails: true });
    const { d, events, emit, logger } = deps(w);
    const res = await runAdminUnlinkAccount(d, ADMIN, post({ userId: 'usr_target', accountId: 'acc_wecom' }));
    expect(res.status).toBe(503);
    expect(res.body.error?.code).toBe('SERVICE_UNAVAILABLE');
    expect(w.log).toEqual([]);
    expect(w.rows.map((r) => r.id)).toContain('acc_wecom');
    expect(events).toEqual([]);
    expect(emit).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('a host hook that keeps the row is answered 409 (kept_by_host), never as a removal', async () => {
    const w = world({ hostKeeps: true });
    const { d, events, emit } = deps(w);
    const res = await runAdminUnlinkAccount(d, ADMIN, post({ userId: 'usr_target', accountId: 'acc_wecom' }));
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'RESOURCE_CONFLICT', details: { reason: 'kept_by_host' } });
    // The unlink record was written before the delete and stays; the answer says so.
    expect(w.log).toEqual([`record:${unlinkTombstoneIdentifier('usr_target', 'wecom')}`, 'delete:acc_wecom']);
    expect(w.verification.map((v) => v.identifier)).toContain(unlinkTombstoneIdentifier('usr_target', 'wecom'));
    expect(res.body.error?.message).toMatch(/unlink record written before the delete stays/);
    expect(res.body.error?.message).not.toMatch(/Nothing was changed/);
    expect(events).toEqual([]);
    expect(emit).not.toHaveBeenCalled();
  });
});
