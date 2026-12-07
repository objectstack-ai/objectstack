// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39981] The serial store ROUNDS a warm `GET /get-session` pays, pinned beside
 * the answer it gives.
 *
 * A warm get-session on the real `AuthManager` reads the session by token, then
 * its user (better-auth's `findSession`), then the grants
 * (`resolveUserAuthzGrants`, from `customSession`). The activation ledger read
 * (`sys_metadata_activation`) used to be a round of its own after the grant
 * reads, because it was keyed by the names they return; it now goes out WITH
 * them, keyed by no name, and is judged in process for the same names.
 *
 * Each case asserts the get-session BODY written out in full (volatile ids,
 * tokens and instants replaced by placeholders), captured from the version
 * before this change (`origin/main` 5219f448, the ledger read in its own round)
 * on these exact fixtures — so the body must not move — and the ROUND the
 * ledger read starts in. The double opens a round for a read that starts while
 * no read is in flight. `sys_jwks` (the signing keyring, a round of its own when
 * its cache misses) is left out of the count: this double's keyring cache never
 * holds, so it is read on every get-session.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ADMIN_FULL_ACCESS } from '@objectstack/spec';
import { resetPlatformAdminEmailMemo } from '@objectstack/core';
import { createMemoryEngine } from './impersonation-bearer-rotation.test';
import { bootMintFixture, MINT_BASE, type MintFixture } from './principal-session-mint-test-support';

const EMAIL = 'mint.23772@example.com';
const PASSWORD = 'S3cure!Passw0rd-23772';
const ENVS = ['OS_TENANCY_POSTURE', 'OS_MULTI_ORG_ENABLED', 'OS_PLATFORM_OWNER_EMAIL'] as const;

let ambient: Record<string, string | undefined> = {};
beforeEach(() => {
  ambient = Object.fromEntries(ENVS.map((k) => [k, process.env[k]]));
  for (const k of ENVS) delete process.env[k];
  resetPlatformAdminEmailMemo();
});
afterEach(() => {
  for (const k of ENVS) {
    if (ambient[k] === undefined) delete process.env[k];
    else process.env[k] = ambient[k];
  }
  resetPlatformAdminEmailMemo();
});

interface Recorded { object: string; round: number }

/** Count rounds on the fixture's engine: a read starting while none is in flight opens one. */
function recordRounds(engine: any): { calls: Recorded[]; arm(): void; disarm(): void } {
  const calls: Recorded[] = [];
  let armed = false;
  let inFlight = 0;
  let rounds = 0;
  for (const verb of ['find', 'findOne', 'count', 'insert', 'update', 'delete']) {
    const original = engine[verb];
    engine[verb] = async (...args: any[]) => {
      if (!armed) return original.apply(engine, args);
      if (args[0] === 'sys_jwks') return original.apply(engine, args);
      if (inFlight === 0) rounds += 1;
      inFlight += 1;
      calls.push({ object: args[0], round: rounds });
      try {
        await new Promise((r) => setTimeout(r, 1));
        return await original.apply(engine, args);
      } finally {
        inFlight -= 1;
      }
    };
  }
  return {
    calls,
    arm() { calls.length = 0; rounds = 0; armed = true; },
    disarm() { armed = false; },
  };
}

interface Booted { fx: MintFixture; tables: Map<string, any[]>; bearer: string; session: Record<string, unknown> }

async function bootSignedIn(): Promise<Booted> {
  const fx = await bootMintFixture(createMemoryEngine as any);
  const res = await fx.manager.handleRequest(new Request(`${fx.origin}${MINT_BASE}/sign-in/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: fx.origin },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  }));
  if (res.status !== 200) throw new Error(`sign-in answered ${res.status}`);
  const bearer = res.headers.get('set-auth-token');
  if (!bearer) throw new Error('sign-in handed out no bearer token');
  const session = fx.row(decodeURIComponent(bearer).split('.')[0]);
  if (!session) throw new Error('no sys_session row for the bearer token');
  return { fx, tables: fx.engine.tables as Map<string, any[]>, bearer, session };
}

const rows = (b: Booted, table: string): any[] => {
  if (!b.tables.has(table)) b.tables.set(table, []);
  return b.tables.get(table)!;
};

/** The body with the values a run mints (ids, token, instants) replaced by placeholders. */
function normalised(body: unknown, b: Booted): unknown {
  const swap: Record<string, string> = { [b.fx.userId]: 'USER_ID', [String(b.session.id)]: 'SESSION_ID', [String(b.session.token)]: 'SESSION_TOKEN' };
  return JSON.parse(JSON.stringify(body ?? null), (_key, value) => {
    if (typeof value !== 'string') return value;
    if (value in swap) return swap[value];
    return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(value) ? 'INSTANT' : value;
  });
}

/** Org `org_default` (the Default Organization), active on the session, the user a member of it. */
function inDefaultOrganization(b: Booted): void {
  rows(b, 'sys_organization').push({ id: 'org_default', slug: 'default', name: 'Default' });
  rows(b, 'sys_member').push({ id: 'mem_1', user_id: b.fx.userId, organization_id: 'org_default', role: 'member' });
  b.session.active_organization_id = 'org_default';
}

/** A position `sales_rep` bound to a set `sales_access`, held in the active org, and a direct admin grant. */
function withPositionsAndSets(b: Booted): void {
  inDefaultOrganization(b);
  rows(b, 'sys_permission_set').push(
    { id: 'pst_sales', name: 'sales_access' },
    { id: 'pst_admin', name: ADMIN_FULL_ACCESS },
  );
  rows(b, 'sys_position').push({ id: 'pos_sales', name: 'sales_rep' });
  rows(b, 'sys_position_permission_set').push({ id: 'pps_1', position_id: 'pos_sales', permission_set_id: 'pst_sales' });
  rows(b, 'sys_user_position').push({ id: 'up_1', user_id: b.fx.userId, position: 'sales_rep', organization_id: 'org_default' });
  rows(b, 'sys_user_permission_set').push({
    id: 'ups_1', user_id: b.fx.userId, permission_set: ADMIN_FULL_ACCESS, organization_id: 'org_default',
  });
}

/**
 * The answers recorded before this change, one per case. Only `positions`,
 * `isPlatformAdmin` and the active organization differ between the signed-in
 * cases; the rest of the body is spelled once.
 */
const signedIn = (positions: string[], isPlatformAdmin: boolean, activeOrganizationId?: string) => ({
  status: 200,
  body: {
    user: {
      name: 'Mint Human',
      email: EMAIL,
      emailVerified: false,
      createdAt: 'INSTANT',
      updatedAt: 'INSTANT',
      role: 'user',
      banned: false,
      id: 'USER_ID',
      positions,
      isPlatformAdmin,
    },
    session: {
      expiresAt: 'INSTANT',
      token: 'SESSION_TOKEN',
      createdAt: 'INSTANT',
      updatedAt: 'INSTANT',
      ipAddress: '127.0.0.1',
      userAgent: '',
      userId: 'USER_ID',
      ...(activeOrganizationId ? { activeOrganizationId } : {}),
      id: 'SESSION_ID',
    },
  },
});
const SIGNED_OUT = { status: 401, body: { success: false, error: { code: 'UNAUTHENTICATED', message: 'Sign in first' } } };

const CASES: Array<{ name: string; arrange(b: Booted): void; answer: unknown; rounds: number; readsTheLedger?: boolean }> = [
  {
    name: 'a plain member',
    arrange: () => {},
    answer: signedIn(['everyone'], false),
    // session · user · grants and ledger (was 4: the ledger after the grants)
    rounds: 3,
    readsTheLedger: true,
  },
  {
    name: 'a member holding positions and permission sets',
    arrange: withPositionsAndSets,
    answer: signedIn(['platform_admin', 'org_member', 'sales_rep', 'everyone'], true, 'org_default'),
    // session · user · grants and ledger · the Default Organization (the grant is
    // owned by it). A real engine memoises that read; this double has no registry.
    rounds: 4,
    readsTheLedger: true,
  },
  {
    name: 'a switched-off position',
    arrange: (b) => {
      withPositionsAndSets(b);
      rows(b, 'sys_metadata_activation').push({ id: 'act_1', metadata_type: 'position', name: 'sales_rep', active: false });
    },
    answer: signedIn(['platform_admin', 'org_member', 'everyone'], true, 'org_default'),
    // session · user · grants and ledger · the Default Organization (the grant is
    // owned by it). A real engine memoises that read; this double has no registry.
    rounds: 4,
    readsTheLedger: true,
  },
  {
    name: 'a switched-off permission set',
    arrange: (b) => {
      withPositionsAndSets(b);
      rows(b, 'sys_metadata_activation').push({ id: 'act_1', metadata_type: 'permission', name: ADMIN_FULL_ACCESS, active: false });
    },
    answer: signedIn(['org_member', 'sales_rep', 'everyone'], false, 'org_default'),
    // session · user · grants and ledger · the Default Organization (the grant is
    // owned by it). A real engine memoises that read; this double has no registry.
    rounds: 4,
    readsTheLedger: true,
  },
  {
    name: 'an expired session',
    arrange: (b) => { b.session.expires_at = new Date(Date.now() - 60_000).toISOString(); },
    answer: SIGNED_OUT,
    rounds: 1,
  },
  {
    name: 'a session whose user is gone',
    arrange: (b) => { b.tables.set('sys_user', rows(b, 'sys_user').filter((r) => r.id !== b.fx.userId)); },
    answer: SIGNED_OUT,
    rounds: 2,
  },
];

describe('[#39981] a warm get-session: the activation ledger read joins the grant reads, the answer does not move', () => {
  for (const c of CASES) {
    it(c.name, async () => {
      const b = await bootSignedIn();
      const headers = { authorization: `Bearer ${b.bearer}` };
      c.arrange(b);
      // Warm: the first get-session after a sign-in also writes (activity, keyring).
      await b.fx.getSession(headers);
      const recorder = recordRounds(b.fx.engine);
      recorder.arm();
      const res = await b.fx.getSession(headers);
      recorder.disarm();
      const answer = { status: res.status, body: normalised(res.body, b) };
      expect(answer).toEqual(c.answer);
      // Byte for byte, key order included.
      expect(JSON.stringify(answer)).toBe(JSON.stringify(c.answer));
      expect(Math.max(0, ...recorder.calls.map((r) => r.round)), 'serial store rounds').toBe(c.rounds);
      if (c.readsTheLedger) {
        const ledger = recorder.calls.filter((r) => r.object === 'sys_metadata_activation');
        const grants = recorder.calls.find((r) => r.object === 'sys_user_permission_set');
        expect(ledger.map((r) => r.round), 'the ledger is read once, in the grant reads\' round').toEqual([grants?.round]);
      }
    });
  }
});
