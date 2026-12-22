// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A sign-in the store does not answer is a server fault, never a wrong
 * password. One database operation of a password sign-in is made to fail at a
 * time, each in turn, on a real server outside development mode: with the
 * right password no such sign-in answers 401, a refusal answers 5xx and opens
 * no session, and a 503 does not count toward the sign-in lock.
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
import { AuthPlugin } from './auth-plugin.js';
import type { AuthManager } from './auth-manager.js';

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
          if (answer.status === 503) {
            expect((await s.user()).failed_login_count ?? 0, `${where} counted as a failed sign-in`).toBe(0);
          }
        }
        // The sweep reached the readings this suite is about, not only the vendor's own.
        expect(answers).toContain(503);

        // The controls: a wrong password is still a wrong password, and the right one still signs in.
        await s.clearFailures();
        expect(await s.signIn('Not!The-Password-1')).toMatchObject({ status: 401, code: 'INVALID_EMAIL_OR_PASSWORD' });
        if (lockoutThreshold > 0) expect((await s.user()).failed_login_count).toBe(1);
        expect((await s.signIn(PASSWORD)).status).toBe(200);
      } finally {
        await s.shutdown();
      }
    },
    120_000,
  );
});
