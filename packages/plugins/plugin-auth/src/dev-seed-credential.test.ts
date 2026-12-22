// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The development seed credential rules, unit by unit: which passwords are
 * seed passwords, which doors the pre-lookup refusal reads, and what the
 * verifier answers. The door-level pins are in
 * `dev-seed-credential-production.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEV_SEED_CREDENTIAL_FIELD,
  devSeedCredentialDigest,
  isDevSeedPassword,
  PASSWORD_SETTING_PATHS,
  refuseDevSeedPasswordChoice,
  refuseDevSeedPasswordSignIn,
  withDevSeedPasswordRefusal,
} from './dev-seed-credential.js';
import { BREACH_CHECK_VENDOR_DEFAULT_PATHS } from './auth-manager-plugin-list.js';
import { ACCEPT_INVITATION_ONE_STEP_PATH } from './invitation-mailbox-proof.js';
// The SSO discovery egress guard the source loads with a dynamic import, paid
// during collection rather than inside a clocked case (check-test-source-alias, "The source reach").
import '@objectstack/core/egress';

const ENV_KEYS = ['NODE_ENV', 'OS_SEED_ADMIN_PASSWORD'] as const;
const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  process.env.NODE_ENV = 'production';
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

/** A pair that verifies `password === hash`, counting its calls. */
const plainHasher = () => {
  const verify = vi.fn(async ({ hash, password }: { hash: string; password: string }) => hash === password);
  return { hash: async (password: string) => password, verify };
};

/** An engine whose `sys_user` holds the given stamps. */
const engineWithStamps = (stamps: Record<string, string>) => ({
  find: vi.fn(async (_object: string, query: any) => {
    const wanted = query?.where?.[DEV_SEED_CREDENTIAL_FIELD];
    return Object.entries(stamps)
      .filter(([, stamp]) => stamp === wanted)
      .map(([id]) => ({ id }));
  }),
});

describe('the development seed password', () => {
  it('is admin123, and the value OS_SEED_ADMIN_PASSWORD names when it is set', () => {
    expect(isDevSeedPassword('admin123')).toBe(true);
    expect(isDevSeedPassword('Custom!Seed-1')).toBe(false);
    process.env.OS_SEED_ADMIN_PASSWORD = 'Custom!Seed-1';
    expect(isDevSeedPassword('Custom!Seed-1')).toBe(true);
    expect(isDevSeedPassword('admin123')).toBe(true);
    expect(isDevSeedPassword('')).toBe(false);
    expect(isDevSeedPassword(undefined)).toBe(false);
  });
});

describe('a password sign-in that submits the seed password is refused before any account is read', () => {
  const refusal = (path: string, password: unknown) =>
    refuseDevSeedPasswordSignIn({ path, body: { email: 'a@b.example', password } }).then(
      () => undefined,
      (e: any) => ({ status: e?.statusCode, code: e?.body?.code, details: e?.body?.details }),
    );

  it('on every password sign-in door, with 403 PERMISSION_DENIED', async () => {
    for (const path of ['/sign-in/email', '/sign-in/username', '/sign-in/phone-number']) {
      expect(await refusal(path, 'admin123')).toEqual({
        status: 403,
        code: 'PERMISSION_DENIED',
        details: { cause: 'dev_seed_password' },
      });
    }
  });

  it('not on another password, another door, or in development mode', async () => {
    expect(await refusal('/sign-in/email', 'S3cure!Passw0rd')).toBeUndefined();
    expect(await refusal('/sign-up/email', 'admin123')).toBeUndefined();
    process.env.NODE_ENV = 'development';
    expect(await refusal('/sign-in/email', 'admin123')).toBeUndefined();
  });
});

describe('a request that sets the seed password is refused before the endpoint runs', () => {
  const refusal = (path: string, body: Record<string, unknown>) =>
    refuseDevSeedPasswordChoice({ path, body }).then(
      () => undefined,
      (e: any) => ({ status: e?.statusCode, code: e?.body?.code, details: e?.body?.details }),
    );
  const REFUSED = { status: 400, code: 'PASSWORD_POLICY_VIOLATION', details: { cause: 'dev_seed_password' } };

  it('covers every door the breached-password check covers', () => {
    expect([...PASSWORD_SETTING_PATHS].sort()).toEqual(
      [...BREACH_CHECK_VENDOR_DEFAULT_PATHS, ACCEPT_INVITATION_ONE_STEP_PATH].sort(),
    );
  });

  it('on every door that sets a password, in either body field', async () => {
    for (const path of PASSWORD_SETTING_PATHS) {
      expect(await refusal(path, { password: 'admin123' }), path).toEqual(REFUSED);
      expect(await refusal(path, { newPassword: 'admin123' }), path).toEqual(REFUSED);
    }
    process.env.OS_SEED_ADMIN_PASSWORD = 'Custom!Seed-1';
    expect(await refusal('/sign-up/email', { password: 'Custom!Seed-1' })).toEqual(REFUSED);
  });

  it('not on another password, a current password, another door, or in development mode', async () => {
    expect(await refusal('/sign-up/email', { password: 'S3cure!Passw0rd' })).toBeUndefined();
    expect(await refusal('/change-password', { currentPassword: 'admin123', newPassword: 'S3cure!Passw0rd' })).toBeUndefined();
    expect(await refusal('/sign-in/email', { password: 'admin123' })).toBeUndefined();
    process.env.NODE_ENV = 'development';
    expect(await refusal('/sign-up/email', { password: 'admin123' })).toBeUndefined();
  });
});

describe('the verifier never accepts a seed credential outside development mode', () => {
  it('answers no match for the seed password after running the real verification', async () => {
    const base = plainHasher();
    const verifier = withDevSeedPasswordRefusal(base, { engine: () => engineWithStamps({}) });
    expect(await verifier.verify({ hash: 'admin123', password: 'admin123' })).toBe(false);
    expect(base.verify).toHaveBeenCalledTimes(1);
  });

  it('answers no match for the hash a stamped account still holds from the seed', async () => {
    const engine = engineWithStamps({ usr_seeded: await devSeedCredentialDigest('Custom!Seed-1') });
    const warn = vi.fn();
    const verifier = withDevSeedPasswordRefusal(plainHasher(), { engine: () => engine, logger: () => ({ warn }) });
    expect(await verifier.verify({ hash: 'Custom!Seed-1', password: 'Custom!Seed-1' })).toBe(false);
    expect(warn.mock.calls[0]?.[0]).toContain('os user set-password');
  });

  it('answers a match for any other password; when the stamp cannot be read, a match is a 503 and a wrong password is still no match', async () => {
    const verifier = withDevSeedPasswordRefusal(plainHasher(), { engine: () => engineWithStamps({}) });
    expect(await verifier.verify({ hash: 'S3cure!Passw0rd', password: 'S3cure!Passw0rd' })).toBe(true);
    expect(await verifier.verify({ hash: 'S3cure!Passw0rd', password: 'other' })).toBe(false);
    const failing = withDevSeedPasswordRefusal(plainHasher(), {
      engine: () => ({ find: async () => { throw new Error('store down'); } }),
    });
    await expect(failing.verify({ hash: 'S3cure!Passw0rd', password: 'S3cure!Passw0rd' })).rejects.toMatchObject({
      status: 'SERVICE_UNAVAILABLE',
      body: { code: 'SERVICE_UNAVAILABLE' },
      cause: { message: 'store down' },
    });
    expect(await failing.verify({ hash: 'S3cure!Passw0rd', password: 'other' })).toBe(false);
  });

  it('answers what the underlying verifier answers in development mode', async () => {
    process.env.NODE_ENV = 'development';
    const engine = engineWithStamps({ usr_seeded: await devSeedCredentialDigest('admin123') });
    const verifier = withDevSeedPasswordRefusal(plainHasher(), { engine: () => engine });
    expect(await verifier.verify({ hash: 'admin123', password: 'admin123' })).toBe(true);
    expect(engine.find).not.toHaveBeenCalled();
  });
});
