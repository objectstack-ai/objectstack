// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Sessions opened as another user before this release end at upgrade
// (`opened-as-sessions-end-at-upgrade.ts`). End to end on the real
// better-auth pipeline: administrator A opens a session as T through
// `AuthManager.handleRequest`; the row is then given the stored state a
// session from before this release can hold; the boot step runs; the bearer
// stops resolving, and the row stays as a tombstone that says why.

import '@objectstack/core/egress';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { AuthManager } from './auth-manager';
import { AuthPlugin } from './auth-plugin';
import { createMemoryEngine } from './impersonation-bearer-rotation.test';
import { inviteForAudienceGate } from './audience-gate-test-support';
import { IMPERSONATION_SESSION_SECONDS } from './principal-session-mint.js';
import {
  OPENED_AS_PAST_LIFETIME_REVOKE_REASON,
  endOpenedAsSessionsAtUpgrade,
  endOpenedAsSessionsPastTheirLifetime,
  isOpenedAsSessionPastItsLifetime,
} from './opened-as-sessions-end-at-upgrade.js';

const SECRET = 'test-secret-at-least-32-chars-long!!';
const PASSWORD = 'S3cure!Passw0rd-8243';
const BASE = 'http://localhost:3000/api/v1/auth';
const HOUR = IMPERSONATION_SESSION_SECONDS * 1000;
const DAY = 24 * 3600 * 1000;

const post = (m: AuthManager, path: string, body: unknown, bearer?: string) =>
  m.handleRequest(
    new Request(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
      body: JSON.stringify(body),
    }),
  );

const sessions = (e: any) => (e.tables.get('sys_session') ?? []) as any[];
const users = (e: any) => (e.tables.get('sys_user') ?? []) as any[];

const resolves = async (m: AuthManager, bearer: string) => {
  const auth: any = await m.getAuthInstance();
  const s = await auth.api
    .getSession({ headers: new Headers({ authorization: `Bearer ${bearer}` }) })
    .catch(() => null);
  return s?.user?.id ?? null;
};

/** A and T; A, an administrator, signs in and opens a session as T. */
async function arrange() {
  const engine: any = createMemoryEngine();
  const m = new AuthManager({ secret: SECRET, baseUrl: 'http://localhost:3000', dataEngine: engine, plugins: { admin: true } } as any);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const email of ['a@x.com', 't@x.com']) {
    const invitationId = await inviteForAudienceGate(m, email);
    expect((await post(m, '/sign-up/email', { email, password: PASSWORD, name: email, invitationId })).status).toBe(200);
  }
  users(engine).find((r) => r.email === 'a@x.com').role = 'admin';
  const aId = String(users(engine).find((r) => r.email === 'a@x.com').id);
  const tId = String(users(engine).find((r) => r.email === 't@x.com').id);
  const signIn = async () => (await post(m, '/sign-in/email', { email: 'a@x.com', password: PASSWORD })).headers.get('set-auth-token')!;
  const opener = await signIn();
  const opened = await post(m, '/admin/impersonate-user', { userId: tId }, opener);
  expect(opened.status).toBe(200);
  const openedBearer = opened.headers.get('set-auth-token')!;
  const aBearer = await signIn();
  const row = () => sessions(engine).find((r) => r.user_id === tId && r.impersonated_by === aId);
  expect(await resolves(m, openedBearer)).toBe(tId);
  return { engine, m, aId, tId, aBearer, openedBearer, row };
}

afterEach(() => vi.restoreAllMocks());

describe('sessions opened as another user before this release end at upgrade', () => {
  it('a session opened as another user holding an expiry past its lifetime stops resolving, and its row says why', async () => {
    const x = await arrange();
    // The stored state a session renewed under an earlier release holds.
    x.row().expires_at = new Date(Date.now() + 7 * DAY);
    const outcome = await endOpenedAsSessionsAtUpgrade({ engine: x.engine });
    expect(outcome).toEqual({ ended: 1, failed: 0, read: true });
    expect(await resolves(x.m, x.openedBearer)).toBeNull();
    expect(x.row().revoked_at).toBeInstanceOf(Date);
    expect(x.row().revoke_reason).toBe(OPENED_AS_PAST_LIFETIME_REVOKE_REASON);
    // The administrator's own session is not one of them.
    expect(await resolves(x.m, x.aBearer)).toBe(x.aId);
  });

  it('a session opened as another user more than its lifetime ago, still live, stops resolving', async () => {
    const x = await arrange();
    x.row().created_at = new Date(Date.now() - 2 * HOUR);
    x.row().expires_at = new Date(Date.now() + DAY);
    expect((await endOpenedAsSessionsAtUpgrade({ engine: x.engine })).ended).toBe(1);
    expect(await resolves(x.m, x.openedBearer)).toBeNull();
  });

  it('a session opened as another user under this release keeps resolving, and the step is idempotent', async () => {
    const x = await arrange();
    const before = { ...x.row() };
    expect(await endOpenedAsSessionsAtUpgrade({ engine: x.engine })).toEqual({ ended: 0, failed: 0, read: true });
    expect(await resolves(x.m, x.openedBearer)).toBe(x.tId);
    expect(x.row().revoked_at ?? null).toBeNull();
    expect(x.row().expires_at).toEqual(before.expires_at);
    // A second run over an ended row ends nothing more.
    x.row().expires_at = new Date(Date.now() + 7 * DAY);
    expect((await endOpenedAsSessionsAtUpgrade({ engine: x.engine })).ended).toBe(1);
    const ended = { ...x.row() };
    expect(await endOpenedAsSessionsAtUpgrade({ engine: x.engine })).toEqual({ ended: 0, failed: 0, read: true });
    expect(x.row()).toEqual(ended);
  });

  it('every such row is reached, past one page', async () => {
    const x = await arrange();
    const now = Date.now();
    for (let i = 0; i < 7; i += 1) {
      await x.engine.insert('sys_session', {
        id: `old_${i}`, user_id: x.tId, impersonated_by: x.aId, token: `t_${i}`,
        created_at: new Date(now - 3 * DAY), expires_at: new Date(now + 4 * DAY),
      });
    }
    const outcome = await endOpenedAsSessionsPastTheirLifetime(x.engine, { now, pageSize: 2 });
    expect(outcome).toEqual({ ended: 7, failed: 0, read: true });
    expect(sessions(x.engine).filter((r) => r.id.startsWith('old_') && r.revoke_reason === OPENED_AS_PAST_LIFETIME_REVOKE_REASON)).toHaveLength(7);
  });

  it('a refused write never fails the boot: it is logged at error with the remedy', async () => {
    const x = await arrange();
    x.row().expires_at = new Date(Date.now() + 7 * DAY);
    const update = x.engine.update.bind(x.engine);
    x.engine.update = async (name: string, data: any, opts?: any) => {
      if (name === 'sys_session') throw new Error('refused');
      return update(name, data, opts);
    };
    const logger = { warn: vi.fn(), error: vi.fn(), info: vi.fn() };
    const outcome = await endOpenedAsSessionsAtUpgrade({ engine: x.engine, logger });
    expect(outcome).toEqual({ ended: 0, failed: 1, read: true });
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0][0]).toMatch(/restart the server/);
  });

  it('no engine reads as nothing to end', async () => {
    expect(await endOpenedAsSessionsAtUpgrade({ engine: undefined })).toEqual({ ended: 0, failed: 0, read: true });
  });

  it('a row whose opening time or expiry cannot be read is judged past its lifetime', () => {
    const now = Date.now();
    expect(isOpenedAsSessionPastItsLifetime({ created_at: null, expires_at: new Date(now + HOUR / 2) }, now)).toBe(true);
    expect(isOpenedAsSessionPastItsLifetime({ created_at: new Date(now), expires_at: undefined }, now)).toBe(true);
    expect(isOpenedAsSessionPastItsLifetime({ created_at: new Date(now), expires_at: new Date(now + HOUR) }, now)).toBe(false);
  });

  it('the auth plugin runs it at boot, before the server serves', async () => {
    const engine: any = createMemoryEngine();
    const now = Date.now();
    await engine.insert('sys_session', {
      id: 'renewed', user_id: 'u_t', impersonated_by: 'u_a', token: 'tok',
      created_at: new Date(now - 3 * DAY), expires_at: new Date(now + 4 * DAY),
    });
    const handlers: Array<() => Promise<void>> = [];
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const ctx: any = {
      registerService: vi.fn(),
      getService: vi.fn((name: string) => {
        if (name === 'objectql') return engine;
        if (name === 'manifest') return { register: vi.fn() };
        return undefined;
      }),
      getServices: vi.fn(() => new Map()),
      hook: vi.fn((name: string, h: () => Promise<void>) => { if (name === 'kernel:ready') handlers.push(h); }),
      trigger: vi.fn(),
      logger,
      getKernel: vi.fn(),
    };
    const plugin = new AuthPlugin({ secret: SECRET, baseUrl: 'http://localhost:3000' });
    await plugin.init(ctx);
    await plugin.start(ctx);
    // Other boot steps read services this bare context does not hold.
    for (const h of handlers) await h().catch(() => {});
    const row = sessions(engine).find((r) => r.id === 'renewed');
    expect(row.revoke_reason).toBe(OPENED_AS_PAST_LIFETIME_REVOKE_REASON);
    expect(row.revoked_at).toBeInstanceOf(Date);
  });
});
