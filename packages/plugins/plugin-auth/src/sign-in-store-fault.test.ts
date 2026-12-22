// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A sign-in the store does not answer is a server fault, never a wrong
 * password. One database operation of a password sign-in is made to fail at a
 * time, each in turn, on a real server outside development mode: with the
 * right password no such sign-in answers 401, a refusal answers 5xx and opens
 * no session, and no server fault counts toward the sign-in lock. That a
 * wrong password stays counted whatever its request then answers is held by the
 * second suite.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
// The SSO discovery egress guard the source loads with a dynamic import, paid
// during collection rather than inside a clocked case (check-test-source-alias, "The source reach").
import '@objectstack/core/egress';
import { runWithRequestState } from '@better-auth/core/context';
import { AuthPlugin } from './auth-plugin.js';
import type { AuthManager } from './auth-manager.js';
import {
  markSignInAttemptDecided,
  recordSignInAttempt,
  releaseUndecidedSignInAttempt,
  withLockoutRefusal,
} from './sign-in-lockout-refusal.js';

const ORIGIN = 'http://localhost:3000';
const EMAIL = 'owner@store-fault.example';
const PASSWORD = 'Good!Passw0rd-7';
const SYSTEM = { isSystem: true };

/** The driver methods a sign-in can reach the database through. */
const OPERATIONS = [
  'find', 'findOne', 'count', 'aggregate', 'execute', 'insert', 'create', 'upsert',
  'update', 'updateMany', 'bulkUpdate', 'delete', 'deleteMany', 'beginTransaction',
] as const;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function boot(lockoutThreshold: number) {
  vi.stubEnv('NODE_ENV', 'production');
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
  const kernel = new ObjectKernel({ logger: { level: 'silent' } });
  await kernel.use({
    name: 'store-fault-driver',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService('driver.default', driver);
    },
  } as Plugin);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new AuthPlugin({
    secret: 'test-secret-at-least-32-chars-long-fault',
    baseUrl: ORIGIN,
    lockoutThreshold,
  } as never));
  await kernel.use(new SecurityPlugin());
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.bootstrap();

  const ql = kernel.getService<ObjectQL>('objectql');
  const manager = kernel.getService<AuthManager>('auth');
  const post = (path: string, body: unknown) =>
    manager.handleRequest(new Request(`${ORIGIN}/api/v1/auth${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify(body),
    }));
  expect((await post('/sign-up/email', { email: EMAIL, name: 'Owner', password: PASSWORD })).status).toBe(200);

  // Counts the operations, and fails the one at `failing`.
  let seen = 0;
  let failing = -1;
  let failed: string | undefined;
  const methods = driver as unknown as Record<string, ((...args: unknown[]) => unknown) | undefined>;
  for (const name of OPERATIONS) {
    const original = methods[name];
    if (typeof original !== 'function') continue;
    methods[name] = async function (this: unknown, ...args: unknown[]) {
      const index = seen++;
      if (index === failing) {
        failed = `${name} ${String(args[0])}`;
        throw Object.assign(
          new Error('Knex: Timeout acquiring a connection. The pool is probably full.'),
          { name: 'KnexTimeoutError' },
        );
      }
      return original.apply(this, args);
    };
  }

  const user = async () =>
    (await ql.findOne('sys_user', { where: { email: EMAIL }, context: SYSTEM } as never)) as {
      id: string;
      failed_login_count?: number | null;
    };
  return {
    user,
    sessions: async () =>
      ((await ql.find('sys_session', { where: {}, context: SYSTEM } as never)) as unknown[]).length,
    clearFailures: async () => {
      await ql.update(
        'sys_user',
        { id: (await user()).id, failed_login_count: 0, locked_until: null },
        { context: SYSTEM } as never,
      );
    },
    /** One sign-in with the operation at `at` failing (none when negative). */
    signIn: async (password: string, at = -1) => {
      seen = 0;
      failing = at;
      failed = undefined;
      const response = await post('/sign-in/email', { email: EMAIL, password });
      const operations = seen;
      failing = -1;
      const body = (await response.json().catch(() => ({}))) as { code?: string };
      return { status: response.status, code: body.code, operations, failed };
    },
    shutdown: () => kernel.shutdown(),
  };
}

describe('a password sign-in the store does not answer', () => {
  it.each([['without a sign-in lock', 0], ['with a sign-in lock', 5]] as const)(
    'is never answered as a wrong password, whichever operation fails (%s)',
    async (_label, lockoutThreshold) => {
      const s = await boot(lockoutThreshold);
      try {
        // The first sign-in after a boot does one-time work: take the count from the second.
        await s.signIn(PASSWORD);
        const healthy = await s.signIn(PASSWORD);
        expect(healthy.status).toBe(200);
        expect(healthy.operations).toBeGreaterThan(10);

        const answers = new Set<number>();
        for (let at = 0; at < healthy.operations; at += 1) {
          await s.clearFailures();
          const before = await s.sessions();
          const answer = await s.signIn(PASSWORD, at);
          const where = `operation ${at}: ${answer.failed}`;
          expect(answer.failed, `operation ${at} was reached`).toBeDefined();
          answers.add(answer.status);
          if (answer.status === 200) continue;
          expect(answer.status, where).toBeGreaterThanOrEqual(500);
          expect(await s.sessions(), `${where} opened a session`).toBe(before);
          expect((await s.user()).failed_login_count ?? 0, `${where} counted as a failed sign-in`).toBe(0);
        }
        // The sweep reached the readings this suite is about, not only the vendor's own.
        expect(answers).toContain(503);
        expect(answers).toContain(500);

        // The controls: a wrong password is still a wrong password, and the right one still signs in.
        await s.clearFailures();
        expect(await s.signIn('Not!The-Password-1')).toMatchObject({ status: 401, code: 'INVALID_EMAIL_OR_PASSWORD' });
        if (lockoutThreshold > 0) expect((await s.user()).failed_login_count).toBe(1);
        // Nor does a fault before the password was checked count against a wrong one.
        const wrong = await s.signIn('Not!The-Password-1');
        for (let at = 0; at < wrong.operations; at += 1) {
          await s.clearFailures();
          const answer = await s.signIn('Not!The-Password-1', at);
          const where = `wrong password, operation ${at}: ${answer.failed}`;
          expect(answer.status, where).toBeGreaterThanOrEqual(401);
          if (answer.status >= 500) expect((await s.user()).failed_login_count ?? 0, where).toBe(0);
        }
        await s.clearFailures();
        expect((await s.signIn(PASSWORD)).status).toBe(200);
      } finally {
        await s.shutdown();
      }
    },
    120_000,
  );
});

describe('the attempt a server fault hands back', () => {
  /** One admitted attempt, what happens to it in its request, then two faults: how often it was handed back. */
  const handedBack = async (during: () => Promise<unknown>): Promise<number> => {
    const release = vi.fn(async () => {});
    await runWithRequestState(new WeakMap(), async () => {
      await recordSignInAttempt(
        {
          identifier: EMAIL,
          userId: 'usr_1',
          verdict: 'admitted',
          priorCount: 0,
          reservedCount: 1,
          priorLockedUntil: null,
        },
        release,
      );
      await during();
      await releaseUndecidedSignInAttempt();
      await releaseUndecidedSignInAttempt();
    });
    return release.mock.calls.length;
  };
  const check = async (matches: boolean) =>
    (await withLockoutRefusal({ hash: async (p) => p, verify: async () => matches })).verify({ hash: 'h', password: 'p' });

  it('is one whose password was not checked, or passed, and only once', async () => {
    expect(await handedBack(async () => {})).toBe(1);
    expect(await handedBack(() => check(true))).toBe(1);
  });

  it('is never one whose password was wrong, or that is already settled', async () => {
    expect(await handedBack(() => check(false))).toBe(0);
    expect(await handedBack(() => markSignInAttemptDecided())).toBe(0);
    expect(await handedBack(() => recordSignInAttempt(undefined))).toBe(0);
  });

  it('is none outside a request', async () => {
    await expect(releaseUndecidedSignInAttempt()).resolves.toBeUndefined();
  });
});
