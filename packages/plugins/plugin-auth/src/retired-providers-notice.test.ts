// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A deployment whose auth configuration still carries the retired `providers`
 * array starts, is told once, and keeps every other sign-in setting.
 */

import { describe, expect, it, vi } from 'vitest';

// Loaded here so that no case pays for it inside its own time limit.
import '@objectstack/core/egress';
import { AUTH_PROVIDERS_RETIRED } from '@objectstack/spec/system';

import { AuthManager, type AuthManagerOptions } from './auth-manager.js';

const SECRET = 'test-secret-at-least-32-chars-long';
const CLIENT_SECRET = 'retired-client-secret-value';
const ARRAY = [{ id: 'github', clientId: 'gh', clientSecret: CLIENT_SECRET }];

const LIVE = {
  secret: SECRET,
  baseUrl: 'http://localhost:3000',
  socialProviders: { google: { clientId: 'g', clientSecret: 'gs' } },
  emailAndPassword: { enabled: true, minPasswordLength: 12 },
  plugins: { organization: true, magicLink: true },
} satisfies AuthManagerOptions;

/** `providers` arrives the way an untyped host config or a bundled one hands it over. */
function build(extra: Record<string, unknown>) {
  const warn = vi.fn();
  const manager = new AuthManager({ ...LIVE, ...extra, logger: { warn } } as AuthManagerOptions);
  const notices = warn.mock.calls.filter(([line]) => String(line).includes('AuthConfig.providers'));
  return { manager, warn, notices };
}

describe('a configuration that still carries the retired `providers` array', () => {
  it('starts, and names the key and its replacement once', () => {
    const { notices } = build({ providers: ARRAY });
    expect(notices).toHaveLength(1);
    expect(notices[0]![0]).toContain(AUTH_PROVIDERS_RETIRED);
    expect(notices[0]![0]).toContain('`socialProviders`');
  });

  it('never writes the array to the log: an entry holds a client secret', () => {
    const { warn } = build({ providers: ARRAY });
    expect(JSON.stringify(warn.mock.calls)).not.toContain(CLIENT_SECRET);
  });

  it('advertises exactly what the same configuration without the key advertises', () => {
    const withKey = build({ providers: ARRAY }).manager.getPublicConfig();
    const without = build({}).manager.getPublicConfig();
    expect(withKey).toEqual(without);
    expect(withKey.socialProviders.map((p) => p.id)).toEqual(['google']); // CONTROL: the live record is read
  });

  it('says nothing when the key is absent or undefined', () => {
    expect(build({}).notices).toEqual([]);
    expect(build({ providers: undefined }).notices).toEqual([]);
  });

  it('writes the same line through `console.warn` when the manager is given no logger', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { notices } = build({ providers: ARRAY });
      expect(spy.mock.calls).not.toContainEqual(notices[0]); // CONTROL: a given logger is the only channel

      new AuthManager({ ...LIVE, providers: ARRAY } as unknown as AuthManagerOptions);
      expect(spy.mock.calls.filter(([line]) => String(line).includes('AuthConfig.providers'))).toEqual(notices);
      expect(JSON.stringify(spy.mock.calls)).not.toContain(CLIENT_SECRET);
    } finally {
      spy.mockRestore();
    }
  });

  it('is refused by the type, so a typed host hears it before it runs', () => {
    const typed: AuthManagerOptions = {
      ...LIVE,
      // @ts-expect-error — `providers` is a retiredKey() tombstone: no value is assignable.
      providers: ARRAY,
    };
    expect(typed.secret).toBe(SECRET);
  });
});
