// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #32645 — a reset request whose link row the store refuses as a duplicate
 * answers the uniform reset answer, never an empty 500.
 *
 * The store here is the one production carried: `sys_verification` with a
 * leftover UNIQUE index on `value` (#11701 retired it from metadata; a
 * database created before that kept it). better-auth writes the user's id
 * into `value` for every reset link, so the second live link of one user is
 * refused by the store.
 */

import { describe, it, expect, afterEach, afterAll, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SystemObjectName } from '@objectstack/spec/system';
import { AuthManager } from './auth-manager.js';
import { authIdentityObjects } from './manifest.js';
import { insertOrVetoResetLink, isDuplicateRefusal, isResetLinkRow } from './reset-request-duplicate-refusal.js';
import { memoizeScrypt } from './__tests__/scrypt-memo.testkit';
import { createLazyCacheRateLimitStorage } from './rate-limit-storage.js';
import { MemoryCacheAdapter } from '@objectstack/service-cache';
import 'better-auth';
import 'better-auth/api';
import 'better-auth/plugins';
// Paid at collection, not inside a clocked case (`check:test-source-alias`).
import '@objectstack/core/egress';

const BASE = 'http://localhost:3000';
const AUTH = `${BASE}/api/v1/auth`;
const SECRET = 'test-secret-at-least-32-chars-long-reset-duplicate';
const EMAIL = 'reset-duplicate@example.com';
const NOBODY = 'no-account-reset-duplicate@example.com';
const PASSWORD = 'Reset!Duplicate-Refusal-2026';

const scrypt = memoizeScrypt();
afterAll(scrypt.restore);

const drivers: SqlDriver[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(drivers.splice(0).map((d) => d.disconnect?.()));
});

/** The identity objects, with `sys_verification.value` carrying the retired UNIQUE index. */
function objectsWithLeftoverUniqueValue() {
  return authIdentityObjects.map((object) =>
    object?.name === SystemObjectName.VERIFICATION
      ? { ...object, indexes: [...(object.indexes ?? []), { fields: ['value'], unique: true }] }
      : object,
  );
}

const post = (manager: AuthManager, path: string, body: unknown) =>
  manager.handleRequest(
    new Request(`${AUTH}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', origin: BASE },
      body: JSON.stringify(body),
    }),
  );

type Mail = { template: string; to: { address: string } };

/** The per-endpoint rule the auth settings bind writes (`rate_limit_max` / `rate_limit_window_seconds`). */
const RULE = { window: 60, max: 3 } as const;

/**
 * With `rateLimited`, the deployment counts through the storage `AuthPlugin`
 * hands better-auth (`createLazyCacheRateLimitStorage` over the kernel cache
 * adapter) under the reset endpoint's rule as the settings bind writes it.
 */
async function deployment({ rateLimited = false }: { rateLimited?: boolean } = {}) {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const consoleErrors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const engine = new ObjectQL();
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
  drivers.push(driver);
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of objectsWithLeftoverUniqueValue()) {
    engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  }
  await engine.syncSchemas();
  const logged: string[] = [];
  const cache = new MemoryCacheAdapter();
  const manager = new AuthManager({
    secret: SECRET,
    baseUrl: BASE,
    dataEngine: engine as never,
    ...(rateLimited
      ? {
          rateLimit: {
            enabled: true,
            window: RULE.window,
            max: RULE.max,
            customRules: { '/request-password-reset': { ...RULE } },
          },
          rateLimitStorage: createLazyCacheRateLimitStorage({ resolveCache: async () => cache }),
        }
      : {}),
    logger: { warn: () => {}, error: (message: string) => logged.push(message) },
  } as never);
  const sends: Mail[] = [];
  manager.setEmailService({
    sendTemplate: async (input: Mail) => {
      sends.push(input);
      return { status: 'sent' };
    },
  } as never);
  const signedUp = await post(manager, '/sign-up/email', { email: EMAIL, password: PASSWORD, name: 'Reset' });
  expect(signedUp.status, await signedUp.clone().text()).toBe(200);
  sends.length = 0;
  consoleErrors.mockClear();
  return { engine, driver, manager, sends, logged, consoleErrors };
}

/** What a caller of the door can observe: status, media type and body. */
async function requestReset(manager: AuthManager, email: string) {
  const res = await post(manager, '/request-password-reset', { email, redirectTo: `${BASE}/reset` });
  return { status: res.status, contentType: res.headers.get('content-type'), body: await res.text() };
}

describe('a reset link the store refuses as a duplicate answers the uniform reset answer (#32645)', () => {
  it('a second reset request for one account answers 200 with the uniform body, sends no second mail, logs no error', async () => {
    const d = await deployment();

    const first = await requestReset(d.manager, EMAIL);
    const second = await requestReset(d.manager, EMAIL);

    expect(first.status, first.body).toBe(200);
    expect(second.status, second.body).toBe(200);
    expect(second.body).toBe(first.body);
    expect(JSON.parse(second.body)).toEqual({ status: true, message: expect.any(String) });
    await vi.waitFor(() => expect(d.sends.map((m) => [m.template, m.to.address])).toEqual([
      ['auth.password_reset', EMAIL],
    ]));
    expect(d.logged).toEqual([]);
    expect(d.consoleErrors).not.toHaveBeenCalled();
  }, 60_000);

  it('answers a refused account exactly as a first request and an address with no account (no existence oracle)', async () => {
    const d = await deployment();

    const first = await requestReset(d.manager, EMAIL);
    const refused = await requestReset(d.manager, EMAIL);
    const nobody = await requestReset(d.manager, NOBODY);

    // The refusal really happened: the store holds one link row, not two
    // (read off the table itself; the engine strips `identifier` on read).
    const linkRows = await d.driver.getKnex()(SystemObjectName.VERIFICATION).where('identifier', 'like', 'reset-password:%');
    expect(linkRows).toHaveLength(1);

    expect(first.status).toBe(200);
    expect(refused).toEqual(first);
    expect(refused).toEqual(nobody);
    await vi.waitFor(() => expect(d.sends).toHaveLength(1));
  }, 60_000);

  it('a burst of five concurrent requests for one account answers the uniform 200 every time and logs no error', async () => {
    const d = await deployment();
    const nobody = await requestReset(d.manager, NOBODY);

    const burst = await Promise.all(Array.from({ length: 5 }, () => requestReset(d.manager, EMAIL)));

    for (const answer of burst) expect(answer).toEqual(nobody);
    expect(nobody.status).toBe(200);
    // The index admits one live link per user: one row, one mail.
    await vi.waitFor(() => expect(d.sends).toHaveLength(1));
    expect(d.logged).toEqual([]);
    expect(d.consoleErrors).not.toHaveBeenCalled();
  }, 60_000);

  // The same burst WITHOUT the leftover index is pinned in
  // `reset-request-mail-after-response.test.ts` ("a burst of reset requests
  // for one address answers 200 or 429, never 5xx"); this is its twin on the
  // store that carries the index.
  it('under the cache-backed rate-limit rule, a burst of eight answers 200 or 429 only: max admitted with the uniform body, the rest refused, one mail, no error', async () => {
    const d = await deployment({ rateLimited: true });
    const BURST = 8;

    const answers = await Promise.all(Array.from({ length: BURST }, () => requestReset(d.manager, EMAIL)));

    expect(answers.map((a) => a.status).sort()).toEqual([
      ...Array.from({ length: RULE.max }, () => 200),
      ...Array.from({ length: BURST - RULE.max }, () => 429),
    ]);
    const admitted = answers.filter((a) => a.status === 200);
    expect(new Set(admitted.map((a) => a.body)).size).toBe(1);
    expect(JSON.parse(admitted[0].body)).toEqual({ status: true, message: expect.any(String) });
    for (const refused of answers.filter((a) => a.status === 429)) {
      expect(JSON.parse(refused.body)).toEqual({ message: expect.any(String) });
    }
    // Of the admitted, the index lets one link row land: one mail.
    await vi.waitFor(() => expect(d.sends).toHaveLength(1));
    expect(d.logged).toEqual([]);
    expect(d.consoleErrors).not.toHaveBeenCalled();
  }, 60_000);
});

describe('insertOrVetoResetLink', () => {
  const duplicate = Object.assign(new Error('already holds this value'), { code: 'DUPLICATE_RECORD', status: 409 });
  const resetRow = { identifier: 'reset-password:abc', value: 'user-1' };

  it('answers null for a reset link row refused as a duplicate', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(insertOrVetoResetLink(SystemObjectName.VERIFICATION, resetRow, async () => { throw duplicate; })).resolves.toBeNull();
  });

  it('rethrows a duplicate refusal of any other verification row', async () => {
    const other = { identifier: 'email-verification:abc', value: 'user-1' };
    await expect(insertOrVetoResetLink(SystemObjectName.VERIFICATION, other, async () => { throw duplicate; })).rejects.toBe(duplicate);
  });

  it('rethrows a duplicate refusal of another object', async () => {
    await expect(insertOrVetoResetLink(SystemObjectName.USER, resetRow, async () => { throw duplicate; })).rejects.toBe(duplicate);
  });

  it('rethrows any other refusal of a reset link row', async () => {
    const other = Object.assign(new Error('boom'), { code: 'SERVICE_UNAVAILABLE' });
    await expect(insertOrVetoResetLink(SystemObjectName.VERIFICATION, resetRow, async () => { throw other; })).rejects.toBe(other);
  });

  it('reads a raw driver unique violation as a duplicate refusal', () => {
    expect(isDuplicateRefusal({ code: 'SQLITE_CONSTRAINT_UNIQUE' })).toBe(true);
    expect(isDuplicateRefusal({ code: '23505' })).toBe(true);
    expect(isDuplicateRefusal(new Error('boom'))).toBe(false);
    expect(isResetLinkRow(SystemObjectName.VERIFICATION, { identifier: 'reset-password:x' })).toBe(true);
  });
});
