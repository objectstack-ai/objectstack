// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Ending a user's sessions also ends the sessions they opened as others
// (`user-session-sweep-ends-opened-as.ts`). Three layers:
//
//  - the doors, end to end through `AuthManager.handleRequest` on the real
//    better-auth pipeline: administrator A opens a session as T, a door then
//    ends A's sessions, and the session A opened as T stops resolving;
//  - the seam's ledger, every listed path inside a real endpoint scope;
//  - the pin: every user-keyed session sweep in the installed vendor code,
//    traced to the endpoint paths that reach it, is a door or a declared
//    exclusion.

import '@objectstack/core/egress';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runWithEndpointContext } from '@better-auth/core/context';
import { AuthManager } from './auth-manager';
import { createMemoryEngine } from './impersonation-bearer-rotation.test';
import { inviteForAudienceGate } from './audience-gate-test-support';
import { runAdminBanUser, type AuthBanContextLike } from './admin-ban-endpoints.js';
import { ACCEPT_INVITATION_ONE_STEP_PATH } from './invitation-mailbox-proof.js';
import { INTERACTIVE_REVOKE_REASON } from './session-tombstone.js';
import {
  OPENED_AS_DOOR_REASON,
  OPENED_AS_SWEEP_EXCLUSIONS,
  endOpenedAsAtDirectoryDeactivation,
  endOpenedAsOnUserSessionSweep,
  endSessionsOpenedAsBy,
  userIdOfSessionSweep,
} from './user-session-sweep-ends-opened-as.js';

const SECRET = 'test-secret-at-least-32-chars-long!!';
const PASSWORD = 'S3cure!Passw0rd-8243';
const NEW_PASSWORD = 'An0ther!Passw0rd-5521';
const BASE = 'http://localhost:3000/api/v1/auth';

const manager = (engine: any) =>
  new AuthManager({
    secret: SECRET,
    baseUrl: 'http://localhost:3000',
    dataEngine: engine,
    plugins: { admin: true },
  } as any);

const post = (m: AuthManager, path: string, body: unknown, bearer?: string) =>
  m.handleRequest(
    new Request(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
      body: JSON.stringify(body),
    }),
  );

const users = (e: any) => (e.tables.get('sys_user') ?? []) as any[];
const sessions = (e: any) => (e.tables.get('sys_session') ?? []) as any[];
const idOf = (e: any, email: string) => String(users(e).find((r) => r.email === email).id);

/** The account a bearer resolves to now, or `null`. */
const resolves = async (m: AuthManager, bearer: string) => {
  const auth: any = await m.getAuthInstance();
  const s = await auth.api
    .getSession({ headers: new Headers({ authorization: `Bearer ${bearer}` }) })
    .catch(() => null);
  return s?.user?.id ?? null;
};

/**
 * Three accounts, A and B administrators. A signs in and opens a session as
 * T; B signs in. Returns both bearers and the session A opened as T.
 */
async function arrange() {
  const engine: any = createMemoryEngine();
  const m = manager(engine);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const email of ['a@x.com', 'b@x.com', 't@x.com']) {
    const invitationId = await inviteForAudienceGate(m, email);
    expect((await post(m, '/sign-up/email', { email, password: PASSWORD, name: email, invitationId })).status).toBe(200);
  }
  users(engine).find((r) => r.email === 'a@x.com').role = 'admin';
  users(engine).find((r) => r.email === 'b@x.com').role = 'admin';
  const signIn = async (email: string) =>
    (await post(m, '/sign-in/email', { email, password: PASSWORD })).headers.get('set-auth-token')!;
  const aOpener = await signIn('a@x.com');
  const bBearer = await signIn('b@x.com');
  const aId = idOf(engine, 'a@x.com');
  const tId = idOf(engine, 't@x.com');
  const opened = await post(m, '/admin/impersonate-user', { userId: tId }, aOpener);
  expect(opened.status).toBe(200);
  const openedBearer = opened.headers.get('set-auth-token')!;
  expect(await resolves(m, openedBearer)).toBe(tId);
  // Opening a session as another account rotates the caller's own bearer;
  // A signs in again for the doors A runs on itself.
  const aBearer = await signIn('a@x.com');
  return { engine, m, aId, tId, aBearer, bBearer, openedBearer };
}

/** The `sys_session` row A opened as T. */
const openedRow = (engine: any, aId: string, tId: string) =>
  sessions(engine).find((r) => r.user_id === tId && r.impersonated_by === aId);

afterEach(() => vi.restoreAllMocks());

describe('a door that ends a user\'s sessions also ends the sessions they opened as others', () => {
  const doors: Array<{ name: string; reason: string; run: (x: Awaited<ReturnType<typeof arrange>>) => Promise<Response> }> = [
    { name: '/admin/remove-user', reason: 'admin', run: ({ m, aId, bBearer }) => post(m, '/admin/remove-user', { userId: aId }, bBearer) },
    { name: '/admin/ban-user', reason: 'admin', run: ({ m, aId, bBearer }) => post(m, '/admin/ban-user', { userId: aId }, bBearer) },
    {
      name: '/admin/update-user with banned true',
      reason: 'admin',
      run: ({ m, aId, bBearer }) => post(m, '/admin/update-user', { userId: aId, data: { banned: true } }, bBearer),
    },
    {
      name: '/admin/revoke-user-sessions',
      reason: 'admin',
      run: ({ m, aId, bBearer }) => post(m, '/admin/revoke-user-sessions', { userId: aId }, bBearer),
    },
    { name: '/revoke-sessions', reason: 'user_revoked', run: ({ m, aBearer }) => post(m, '/revoke-sessions', {}, aBearer) },
    { name: '/revoke-other-sessions', reason: 'user_revoked', run: ({ m, aBearer }) => post(m, '/revoke-other-sessions', {}, aBearer) },
    {
      name: '/change-password with revokeOtherSessions',
      reason: 'user_revoked',
      run: ({ m, aBearer }) =>
        post(m, '/change-password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD, revokeOtherSessions: true }, aBearer),
    },
  ];

  for (const door of doors) {
    it(`${door.name}: the session the account opened as another stops resolving, its row records ${door.reason}`, async () => {
      const arranged = await arrange();
      const res = await door.run(arranged);
      expect(res.status).toBe(200);
      expect(await resolves(arranged.m, arranged.openedBearer)).toBeNull();
      const row = openedRow(arranged.engine, arranged.aId, arranged.tId);
      expect(row?.revoke_reason).toBe(door.reason);
      expect(row?.revoked_at).toBeInstanceOf(Date);
    });
  }

  it('control: ending one other session of the account by token leaves the session it opened as another', async () => {
    const arranged = await arrange();
    const { engine, m, aId, aBearer } = arranged;
    const second = (await post(m, '/sign-in/email', { email: 'a@x.com', password: PASSWORD })).headers.get('set-auth-token')!;
    const token = sessions(engine).find((r) => r.user_id === aId && !r.impersonated_by && r.token && second.startsWith(r.token))?.token
      ?? second.split('.')[0];
    expect((await post(m, '/revoke-session', { token }, aBearer)).status).toBe(200);
    expect(await resolves(m, arranged.openedBearer)).toBe(arranged.tId);
  });

  it('the platform ban mount ends them itself, recording admin, and counts a refusal as a step not finished', async () => {
    const engine: any = createMemoryEngine();
    const opener = 'usr_opener';
    await engine.insert('sys_session', { id: 's_opened', user_id: 'usr_other', impersonated_by: opener, token: 't1', expires_at: new Date(Date.now() + 3_600_000) });
    const ctx: AuthBanContextLike = {
      internalAdapter: {
        findUserById: async (id) => ({ id }),
        updateUser: async (id, data) => ({ id, ...data }),
        deleteUserSessions: async () => true,
      },
      adapter: { findOne: async () => null, findMany: async () => [{ userId: 'usr_admin' }, { userId: opener }] },
    };
    const request = new Request('http://local/api/v1/auth/admin/ban-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: opener }),
    });
    const res = await runAdminBanUser(
      { getAuthContext: async () => ctx, getDataEngine: () => engine },
      { id: 'usr_admin', email: 'admin@example.com' } as any,
      request,
    );
    expect(res.status).toBe(200);
    const row = sessions(engine).find((r) => r.id === 's_opened');
    expect(row.revoke_reason).toBe('admin');
    expect((res.body as any).data.revoked.complete).toBe(true);
  });

  it('the directory deactivation ends them itself, recording admin, and logs what it could not end', async () => {
    const engine: any = createMemoryEngine();
    await engine.insert('sys_session', { id: 's_opened', user_id: 'usr_other', impersonated_by: 'usr_gone', token: 't1', expires_at: new Date(Date.now() + 3_600_000) });
    await endOpenedAsAtDirectoryDeactivation(engine, 'usr_gone');
    expect(sessions(engine)[0].revoke_reason).toBe('admin');

    const error = vi.fn();
    const refusing = { ...engine, update: async () => { throw new Error('store down'); } };
    await engine.insert('sys_session', { id: 's_second', user_id: 'usr_other', impersonated_by: 'usr_gone2', token: 't2', expires_at: new Date(Date.now() + 3_600_000) });
    await endOpenedAsAtDirectoryDeactivation(refusing, 'usr_gone2', { error, warn: vi.fn() });
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toContain('usr_gone2');
  });
});

describe('the sweep seam', () => {
  const inEndpoint = <T>(path: string | undefined, fn: () => Promise<T>): Promise<T> =>
    path === undefined ? fn() : (runWithEndpointContext({ path, context: {} } as any, fn) as Promise<T>);

  const seeded = async () => {
    const engine: any = createMemoryEngine();
    const later = new Date(Date.now() + 3_600_000);
    await engine.insert('sys_session', { id: 's_own', user_id: 'usr_a', token: 'own', expires_at: later });
    await engine.insert('sys_session', { id: 's_opened', user_id: 'usr_t', impersonated_by: 'usr_a', token: 'opened', expires_at: later });
    await engine.insert('sys_session', { id: 's_other', user_id: 'usr_t', impersonated_by: 'usr_b', token: 'other', expires_at: later });
    return engine;
  };
  const sweep = [{ field: 'userId', value: 'usr_a' }];
  const row = (engine: any, id: string) => sessions(engine).find((r) => r.id === id);

  it('every listed door ends only the sessions the swept account opened as others, with its listed reason', async () => {
    for (const [path, reason] of Object.entries(OPENED_AS_DOOR_REASON)) {
      const engine = await seeded();
      await inEndpoint(path, () => endOpenedAsOnUserSessionSweep(engine, 'sys_session', sweep));
      expect(row(engine, 's_opened').revoke_reason, path).toBe(reason);
      expect(row(engine, 's_own').revoked_at, path).toBeUndefined();
      expect(row(engine, 's_other').revoked_at, path).toBeUndefined();
    }
  });

  it('a door the tombstone ledger also lists records the same value there and here', () => {
    for (const [path, reason] of Object.entries(OPENED_AS_DOOR_REASON)) {
      if (path in INTERACTIVE_REVOKE_REASON) expect(INTERACTIVE_REVOKE_REASON[path], path).toBe(reason);
    }
  });

  it('an excluded path, an unlisted path, no endpoint, and a delete that is not one account\'s sweep end nothing', async () => {
    const cases: Array<[string | undefined, string, unknown]> = [
      ['/delete-anonymous-user', 'sys_session', sweep],
      ['/sign-out', 'sys_session', sweep],
      [undefined, 'sys_session', sweep],
      ['/admin/ban-user', 'sys_session', [{ field: 'token', value: 'own' }]],
      ['/admin/ban-user', 'sys_session', [...sweep, { field: 'expiresAt', value: new Date(), operator: 'gt' }]],
      ['/admin/ban-user', 'sys_account', sweep],
    ];
    for (const [path, object, where] of cases) {
      const engine = await seeded();
      await inEndpoint(path, () => endOpenedAsOnUserSessionSweep(engine, object, where as never));
      expect(row(engine, 's_opened').revoked_at, `${path} ${object}`).toBeUndefined();
    }
  });

  it('reads one account only from a single equality on the user column', () => {
    expect(userIdOfSessionSweep('sys_session', [{ field: 'userId', value: 'u' }])).toBe('u');
    expect(userIdOfSessionSweep('sys_session', [{ field: 'userId', value: 'u', operator: 'eq' }])).toBe('u');
    expect(userIdOfSessionSweep('sys_session', [{ field: 'userId', value: ['u'], operator: 'in' }])).toBeUndefined();
    expect(userIdOfSessionSweep('sys_session', [])).toBeUndefined();
  });

  it('fails closed: a refused write makes the sweep throw, naming the account', async () => {
    const engine = await seeded();
    const refusing = { ...engine, update: async () => { throw new Error('store down'); } };
    await expect(endSessionsOpenedAsBy(refusing, 'usr_a', 'admin')).rejects.toThrow(/usr_a/);
    await expect(
      inEndpoint('/admin/ban-user', () => endOpenedAsOnUserSessionSweep(refusing, 'sys_session', sweep)),
    ).rejects.toThrow(/usr_a/);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// The pin. Every call in the installed vendor code that sweeps an account's
// sessions by user id (`internalAdapter.deleteUserSessions`, and
// `internalAdapter.deleteUser`, whose sweep of the account's sessions is keyed
// the same way) is traced to the endpoint paths that reach it: the declared
// path of the endpoint it sits in, or, inside a helper, the paths of every
// endpoint that calls the helper. Each path must be a door or a declared
// exclusion; a helper no endpoint reaches must be a declared exclusion.

const HERE = dirname(fileURLToPath(import.meta.url));
const vendorRequire = createRequire(join(HERE, 'probe.js'));
const VENDOR_PACKAGES = ['better-auth', '@better-auth/scim', '@better-auth/sso', '@better-auth/oauth-provider'];

interface VendorFile { key: string; text: string }

function vendorFiles(): VendorFile[] {
  const files: VendorFile[] = [];
  for (const pkg of VENDOR_PACKAGES) {
    const dist = dirname(vendorRequire.resolve(pkg));
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const file = join(dir, name);
        if (statSync(file).isDirectory()) walk(file);
        else if (name.endsWith('.mjs')) files.push({ key: `${pkg}/${relative(dist, file)}`, text: readFileSync(file, 'utf8') });
      }
    };
    walk(dist);
  }
  return files;
}

type Enclosing = { path: string } | { helper: string } | undefined;

/** The endpoint declaration or top-level function a position sits in: the nearest one before it. */
function enclosingOf(text: string, at: number): Enclosing {
  let best: { at: number; found: Enclosing } | undefined;
  for (const m of text.matchAll(/createAuthEndpoint\("([^"]+)"/g)) {
    if (m.index! < at && (!best || m.index! > best.at)) best = { at: m.index!, found: { path: m[1]! } };
  }
  for (const m of text.matchAll(/^(?:async )?function (\w+)\(/gm)) {
    if (m.index! < at && (!best || m.index! > best.at)) best = { at: m.index!, found: { helper: m[1]! } };
  }
  return best?.found;
}

/** Every classification key a user-keyed session sweep in the vendor code reaches. */
function sweepKeys(files: VendorFile[]): { keys: Map<string, string[]>; sites: number } {
  const keys = new Map<string, string[]>();
  const note = (key: string, via: string): void => {
    keys.set(key, [...(keys.get(key) ?? []), via]);
  };
  let sites = 0;
  const trace = (found: Enclosing, via: string, depth: number): void => {
    if (!found) {
      note('unattributed', via);
      return;
    }
    if ('path' in found) {
      note(found.path, via);
      return;
    }
    const helperKey = `helper:${found.helper}`;
    if (helperKey in OPENED_AS_SWEEP_EXCLUSIONS) {
      note(helperKey, via);
      return;
    }
    let callers = 0;
    for (const file of files) {
      for (const m of file.text.matchAll(new RegExp(`(?<![\\w.])${found.helper}\\(`, 'g'))) {
        const outer = enclosingOf(file.text, m.index!);
        if (outer && 'helper' in outer && outer.helper === found.helper) continue;
        callers += 1;
        if (depth < 4) trace(outer, `${via} <- ${file.key}`, depth + 1);
      }
    }
    if (callers === 0) note(helperKey, via);
  };
  for (const file of files) {
    for (const m of file.text.matchAll(/\.(deleteUserSessions|deleteUser)\(/g)) {
      sites += 1;
      trace(enclosingOf(file.text, m.index!), `${file.key} ${m[1]}`, 0);
    }
  }
  return { keys, sites };
}

describe('pin: every user-keyed session sweep in the vendor code is classified', () => {
  const files = vendorFiles();
  const { keys, sites } = sweepKeys(files);

  it('reads the vendor code it pins (the scan finds sweep call sites and the two sweeps it keys on)', () => {
    expect(sites).toBeGreaterThan(5);
    const internal = files.find((f) => f.key === 'better-auth/db/internal-adapter.mjs')!;
    const userKeyed = internal.text.match(/deleteManyWithHooks\(\[\{\s*field: "userId",\s*value: userId\s*\}\], "session"/g) ?? [];
    expect(userKeyed).toHaveLength(2);
  });

  it('each path and helper a sweep reaches is a door or a declared exclusion', () => {
    const unclassified = [...keys.entries()]
      .filter(([key]) => !(key in OPENED_AS_DOOR_REASON) && !(key in OPENED_AS_SWEEP_EXCLUSIONS))
      .map(([key, via]) => `${key} (${via.join('; ')})`);
    expect(unclassified).toEqual([]);
  });

  it('no door or exclusion is stale: each is reached by a vendor sweep, or is a platform door', () => {
    const platformDoors = new Set([ACCEPT_INVITATION_ONE_STEP_PATH]);
    const stale = [...Object.keys(OPENED_AS_DOOR_REASON), ...Object.keys(OPENED_AS_SWEEP_EXCLUSIONS)]
      .filter((key) => !keys.has(key) && !platformDoors.has(key));
    expect(stale).toEqual([]);
  });
});
