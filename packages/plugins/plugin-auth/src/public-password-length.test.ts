// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `GET /auth/config` serves the password length range better-auth enforces
 * (`emailPassword.minPasswordLength` / `maxPasswordLength`), so the console
 * password forms state and check the real rule before submit.
 *
 * Pinned against a real `AuthManager`: the served range equals better-auth's
 * own resolved `$context.password.config`, the range every password door
 * checks, for a configured range and for the library defaults.
 */

import { describe, it, expect } from 'vitest';
// Pays the first load of the egress module at collection, not inside a clocked test.
import '@objectstack/core/egress';
import { AuthManager } from './auth-manager.js';
import {
  LIBRARY_MAX_PASSWORD_LENGTH,
  LIBRARY_MIN_PASSWORD_LENGTH,
  publicPasswordLength,
} from './public-password-length.js';

const SECRET = 'test-secret-at-least-32-chars-long-pwlen';

function manager(emailAndPassword?: { minPasswordLength?: number; maxPasswordLength?: number }): AuthManager {
  return new AuthManager({
    secret: SECRET,
    baseUrl: 'http://localhost:3000',
    ...(emailAndPassword ? { emailAndPassword } : {}),
  } as never);
}

async function enforcedRange(m: AuthManager): Promise<{ minPasswordLength: number; maxPasswordLength: number }> {
  const auth = (await m.getAuthInstance()) as unknown as {
    $context: Promise<{ password: { config: { minPasswordLength: number; maxPasswordLength: number } } }>;
  };
  const { minPasswordLength, maxPasswordLength } = (await auth.$context).password.config;
  return { minPasswordLength, maxPasswordLength };
}

describe('the public password length range', () => {
  it('serves a configured minimum of 12, the minimum better-auth enforces', async () => {
    const m = manager({ minPasswordLength: 12 });
    const served = m.getPublicConfig().emailPassword;

    expect(served.minPasswordLength).toBe(12);
    expect(served.maxPasswordLength).toBe(LIBRARY_MAX_PASSWORD_LENGTH);
    expect({
      minPasswordLength: served.minPasswordLength,
      maxPasswordLength: served.maxPasswordLength,
    }).toEqual(await enforcedRange(m));
  });

  it('serves a configured maximum, the maximum better-auth enforces', async () => {
    const m = manager({ minPasswordLength: 10, maxPasswordLength: 40 });
    const served = m.getPublicConfig().emailPassword;

    expect(served).toMatchObject({ minPasswordLength: 10, maxPasswordLength: 40 });
    expect({
      minPasswordLength: served.minPasswordLength,
      maxPasswordLength: served.maxPasswordLength,
    }).toEqual(await enforcedRange(m));
  });

  it('serves the library defaults when nothing is configured, as better-auth resolves them', async () => {
    const m = manager();
    const served = m.getPublicConfig().emailPassword;

    expect(served).toMatchObject({
      minPasswordLength: LIBRARY_MIN_PASSWORD_LENGTH,
      maxPasswordLength: LIBRARY_MAX_PASSWORD_LENGTH,
    });
    expect({
      minPasswordLength: served.minPasswordLength,
      maxPasswordLength: served.maxPasswordLength,
    }).toEqual(await enforcedRange(m));
  });

  it('reads an unset and a zero the way better-auth does (its default)', () => {
    expect(publicPasswordLength(undefined)).toEqual({ minPasswordLength: 8, maxPasswordLength: 128 });
    expect(publicPasswordLength({ minPasswordLength: 0, maxPasswordLength: 0 })).toEqual({
      minPasswordLength: 8,
      maxPasswordLength: 128,
    });
  });
});
