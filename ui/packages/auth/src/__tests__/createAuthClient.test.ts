/**
 * Tests for createAuthClient (backed by official better-auth client)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { organization } from 'better-auth/plugins';
import { createAuthClient, TokenStorage } from '../createAuthClient';
import { stateConsoleLanguage } from '../consoleLanguageHeader';

/**
 * Helper: creates a mock fetch that routes requests based on URL
 * and records every call for inspection.
 */
function createMockFetch(handlers: Record<string, { status?: number; body: unknown }>) {
  const calls: Array<{ url: string; method: string; body: string | null }> = [];
  const mockFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    let url: string;
    if (typeof input === 'string') {
      url = input;
    } else if (input instanceof URL) {
      url = input.toString();
    } else {
      url = input.url;
    }
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body as string | null });
    for (const [pattern, handler] of Object.entries(handlers)) {
      if (url.includes(pattern)) {
        return new Response(JSON.stringify(handler.body), {
          status: handler.status ?? 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    return new Response(JSON.stringify({ message: 'Not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  return { mockFn, calls };
}

describe('createAuthClient', () => {
  it('creates a client with all expected methods', () => {
    const { mockFn } = createMockFetch({});
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    expect(client).toHaveProperty('signIn');
    expect(client).toHaveProperty('signUp');
    expect(client).toHaveProperty('signOut');
    expect(client).toHaveProperty('getSession');
    expect(client).toHaveProperty('forgotPassword');
    expect(client).toHaveProperty('resetPassword');
    expect(client).toHaveProperty('updateUser');
  });

  it('signIn sends POST to /sign-in/email', async () => {
    const { mockFn, calls } = createMockFetch({
      '/sign-in/email': {
        body: {
          user: { id: '1', name: 'Test', email: 'test@test.com' },
          session: { token: 'tok123', id: 's1', userId: '1', expiresAt: '2025-01-01' },
        },
      },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    const result = await client.signIn({ email: 'test@test.com', password: 'pass123' });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/api/auth/sign-in/email');
    expect(calls[0].method).toBe('POST');
    expect(JSON.parse(calls[0].body!)).toMatchObject({ email: 'test@test.com', password: 'pass123' });
    expect(result.user?.email).toBe('test@test.com');
    expect(result.session?.token).toBe('tok123');
  });

  it('signUp sends POST to /sign-up/email and returns the session when verification is off', async () => {
    const { mockFn, calls } = createMockFetch({
      '/sign-up/email': {
        body: {
          user: { id: '2', name: 'New User', email: 'new@test.com' },
          token: 'tok456',
        },
      },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    const result = await client.signUp({ name: 'New User', email: 'new@test.com', password: 'pass123' });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/api/auth/sign-up/email');
    expect(calls[0].method).toBe('POST');
    expect(JSON.parse(calls[0].body!)).toMatchObject({ email: 'new@test.com', name: 'New User' });
    expect(result.user.name).toBe('New User');
    expect(result.session?.token).toBe('tok456');
    expect(result.requiresVerification).toBe(false);
  });

  it('signUp surfaces requiresVerification when the server returns a null token', async () => {
    const { mockFn } = createMockFetch({
      '/sign-up/email': {
        body: {
          user: { id: '3', name: 'Pending', email: 'pending@test.com' },
          token: null,
        },
      },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    const result = await client.signUp({ name: 'Pending', email: 'pending@test.com', password: 'pass123' });

    expect(result.user.email).toBe('pending@test.com');
    expect(result.session).toBeNull();
    expect(result.requiresVerification).toBe(true);
  });

  // objectui#10893 — the verification mail's link is built server-side from
  // the sign-up body's `callbackURL`; a body without one mails `callbackURL=/`
  // and the invitee lands on the workspace picker instead of the invitation.
  it('signUp sends the verification callbackURL in the /sign-up/email body (objectui#10893)', async () => {
    const { mockFn, calls } = createMockFetch({
      '/sign-up/email': { body: { user: { id: '4', name: 'Invitee', email: 'invitee@test.com' }, token: null } },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    await client.signUp({
      name: 'Invitee',
      email: 'invitee@test.com',
      password: 'pass12345',
      callbackURL: '/_console/accept-invitation/inv_1',
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/api/auth/sign-up/email');
    expect(JSON.parse(calls[0].body!).callbackURL).toBe('/_console/accept-invitation/inv_1');
  });

  it('signUp without a callbackURL leaves the key off the wire, so the server default applies (objectui#10893)', async () => {
    const { mockFn, calls } = createMockFetch({
      '/sign-up/email': { body: { user: { id: '5', name: 'Plain', email: 'plain@test.com' }, token: null } },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    await client.signUp({ name: 'Plain', email: 'plain@test.com', password: 'pass12345' });

    expect(Object.keys(JSON.parse(calls[0].body!))).not.toContain('callbackURL');
  });

  it('signOut sends POST to /sign-out', async () => {
    const { mockFn, calls } = createMockFetch({
      '/sign-out': { body: { success: true } },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    await client.signOut();

    // With no config held, sign-out first reads `/config` once for the
    // deployment's `afterSignOut`; the sign-out itself is the one POST.
    const signOuts = calls.filter((call) => call.url.includes('/sign-out'));
    expect(signOuts).toHaveLength(1);
    expect(signOuts[0].url).toContain('/api/auth/sign-out');
    expect(signOuts[0].method).toBe('POST');
    expect(calls.filter((call) => call.url.endsWith('/config'))).toHaveLength(1);
  });

  it('getSession sends GET to /get-session', async () => {
    const { mockFn, calls } = createMockFetch({
      '/get-session': {
        body: {
          user: { id: '1', name: 'Test', email: 'test@test.com' },
          session: { token: 'tok789', id: 's1', userId: '1', expiresAt: '2025-01-01' },
        },
      },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    const result = await client.getSession();

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/api/auth/get-session');
    expect(calls[0].method).toBe('GET');
    expect(result?.user.id).toBe('1');
  });

  it('getSession self-heals a stale bearer: cookie session wins and replaces the token', async () => {
    const { TokenStorage } = await import('../createAuthClient');
    TokenStorage.set('stale-token');
    const session = { token: 'fresh-cookie-token', id: 's9', userId: '1', expiresAt: '2027-01-01' };
    const user = { id: '1', name: 'Jack', email: 'jack@test.com' };
    // Bearer-carrying call sees no session (stale token); the cookie-only
    // retry (no Authorization header) sees the live SSO session.
    const mockFn = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const hasBearer = Boolean(headers.get('Authorization'));
      const body = hasBearer ? null : { user, session };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    const result = await client.getSession();

    expect(result?.user.id).toBe('1');
    expect(result?.session.token).toBe('fresh-cookie-token');
    // The stale token was replaced by the live session's token.
    expect(TokenStorage.get()).toBe('fresh-cookie-token');
    TokenStorage.clear();
  });

  it('getSession drops a dead bearer when the cookie has no session either', async () => {
    const { TokenStorage } = await import('../createAuthClient');
    TokenStorage.set('dead-token');
    // Both the bearer call and the cookie-only retry affirmatively report
    // "no session" (200 + null) — the stored token is dead weight.
    const mockFn = vi.fn(async () =>
      new Response(JSON.stringify(null), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    const result = await client.getSession();

    expect(result).toBeNull();
    expect(TokenStorage.get()).toBeNull();
  });

  it('getSession keeps the bearer on transport errors (proves nothing about validity)', async () => {
    const { TokenStorage } = await import('../createAuthClient');
    TokenStorage.set('maybe-good-token');
    const mockFn = vi.fn(async () => { throw new Error('network down'); });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    const result = await client.getSession();

    expect(result).toBeNull();
    expect(TokenStorage.get()).toBe('maybe-good-token');
    TokenStorage.clear();
  });

  it('getSession returns null on failure', async () => {
    const { mockFn } = createMockFetch({
      '/get-session': { status: 401, body: { message: 'Unauthorized' } },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    const result = await client.getSession();
    expect(result).toBeNull();
  });

  it('forgotPassword sends POST to /request-password-reset', async () => {
    const { mockFn, calls } = createMockFetch({
      '/request-password-reset': { body: { status: true } },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    await client.forgotPassword('test@test.com');

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/api/auth/request-password-reset');
    expect(calls[0].method).toBe('POST');
    expect(JSON.parse(calls[0].body!)).toMatchObject({ email: 'test@test.com' });
  });

  it('resetPassword sends POST to /reset-password', async () => {
    const { mockFn, calls } = createMockFetch({
      '/reset-password': { body: { status: true } },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    await client.resetPassword('token123', 'newpass');

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/api/auth/reset-password');
    expect(calls[0].method).toBe('POST');
    expect(JSON.parse(calls[0].body!)).toMatchObject({ token: 'token123', newPassword: 'newpass' });
  });

  it('throws error with server message on non-OK response', async () => {
    const { mockFn } = createMockFetch({
      '/sign-in/email': {
        status: 401,
        body: { message: 'Invalid credentials', code: 'INVALID_CREDENTIALS' },
      },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    await expect(client.signIn({ email: 'x', password: 'y' })).rejects.toThrow('Invalid credentials');
  });

  it('throws error on non-OK response without message', async () => {
    const { mockFn } = createMockFetch({
      '/sign-in/email': { status: 500, body: {} },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    await expect(client.signIn({ email: 'x', password: 'y' })).rejects.toThrow();
  });

  it('updateUser sends POST to /update-user and resolves with nothing (objectstack#36987)', async () => {
    const { mockFn, calls } = createMockFetch({
      // better-auth's real answer on this route: a receipt, not the user.
      '/update-user': { body: { status: true } },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    await expect(client.updateUser({ name: 'Updated' })).resolves.toBeUndefined();

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/api/auth/update-user');
    expect(calls[0].method).toBe('POST');
  });
});

// framework#2780 — phone-number OTP endpoints.
describe('createAuthClient — phone-number OTP (framework#2780)', () => {
  beforeEach(() => {
    TokenStorage.clear();
  });

  it('sendPhoneOtp POSTs /phone-number/send-otp with the number', async () => {
    const { mockFn, calls } = createMockFetch({
      '/phone-number/send-otp': { body: { message: 'code sent' } },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    await client.sendPhoneOtp('+8613800000000');
    const call = calls.find((c) => c.url.includes('/phone-number/send-otp'));
    expect(call?.method).toBe('POST');
    expect(JSON.parse(call!.body as string)).toEqual({ phoneNumber: '+8613800000000' });
  });

  it('sendPhoneOtp surfaces the 429 cooldown with code + status', async () => {
    const { mockFn } = createMockFetch({
      '/phone-number/send-otp': {
        status: 429,
        body: { message: 'Too many verification codes requested for this phone number. Retry in 42s.' },
      },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    await expect(client.sendPhoneOtp('+8613800000000')).rejects.toMatchObject({
      message: expect.stringContaining('Retry in 42s'),
      status: 429,
    });
  });

  it('signInWithPhoneOtp verifies, stores the session token, and returns user+session', async () => {
    const { mockFn, calls } = createMockFetch({
      '/phone-number/verify': {
        body: {
          status: true,
          token: 'otp-session-token',
          user: { id: 'u1', phoneNumber: '+8613800000000', name: 'Phone User' },
        },
      },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    const result = await client.signInWithPhoneOtp('+8613800000000', '123456');
    expect(result.session?.token).toBe('otp-session-token');
    expect(result.user?.id).toBe('u1');
    expect(TokenStorage.get()).toBe('otp-session-token');
    const call = calls.find((c) => c.url.includes('/phone-number/verify'));
    expect(JSON.parse(call!.body as string)).toEqual({ phoneNumber: '+8613800000000', code: '123456' });
  });

  it('signInWithPhoneOtp rejects when the number belongs to no account (token null)', async () => {
    const { mockFn } = createMockFetch({
      '/phone-number/verify': { body: { status: true, token: null, user: null } },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    await expect(client.signInWithPhoneOtp('+8613800000000', '123456')).rejects.toMatchObject({
      message: expect.stringMatching(/No account is registered/),
      code: 'PHONE_NUMBER_NOT_EXIST',
    });
    expect(TokenStorage.get()).toBeNull();
  });

  it('signInWithPhonePassword POSTs /sign-in/phone-number, stores the token, returns user+session', async () => {
    const { mockFn, calls } = createMockFetch({
      '/sign-in/phone-number': {
        body: { token: 'pw-session-token', user: { id: 'u2', phoneNumber: '+8613800000000' } },
      },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    const result = await client.signInWithPhonePassword('+8613800000000', 'S3cret-pass!');
    expect(result.session?.token).toBe('pw-session-token');
    expect(result.user?.id).toBe('u2');
    expect(TokenStorage.get()).toBe('pw-session-token');
    const call = calls.find((c) => c.url.includes('/sign-in/phone-number'));
    expect(call?.method).toBe('POST');
    expect(JSON.parse(call!.body as string)).toEqual({ phoneNumber: '+8613800000000', password: 'S3cret-pass!' });
  });

  it('signInWithPhonePassword rejects invalid credentials and stores no token', async () => {
    const { mockFn } = createMockFetch({
      '/sign-in/phone-number': { status: 401, body: { message: 'Invalid phone number or password', code: 'INVALID_PHONE_NUMBER_OR_PASSWORD' } },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    await expect(client.signInWithPhonePassword('+8613800000000', 'wrong')).rejects.toMatchObject({
      status: 401,
    });
    expect(TokenStorage.get()).toBeNull();
  });

  it('signInWithPhonePassword gives an answer that signs nobody in the wrong-password code (objectstack#47402)', async () => {
    const { mockFn } = createMockFetch({ '/sign-in/phone-number': { body: { token: null, user: null } } });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    await expect(client.signInWithPhonePassword('+8613800000000', 'wrong')).rejects.toMatchObject({
      code: 'INVALID_PHONE_NUMBER_OR_PASSWORD',
    });
    expect(TokenStorage.get()).toBeNull();
  });

  it('requestPhonePasswordReset + resetPasswordWithPhoneOtp POST the reset endpoints', async () => {
    const { mockFn, calls } = createMockFetch({
      '/phone-number/request-password-reset': { body: { status: true } },
      '/phone-number/reset-password': { body: { status: true } },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    await client.requestPhonePasswordReset('+8613800000000');
    await client.resetPasswordWithPhoneOtp('+8613800000000', '654321', 'N3w-Passw0rd!');
    const req = calls.find((c) => c.url.includes('/phone-number/request-password-reset'));
    expect(JSON.parse(req!.body as string)).toEqual({ phoneNumber: '+8613800000000' });
    const reset = calls.find((c) => c.url.includes('/phone-number/reset-password'));
    expect(JSON.parse(reset!.body as string)).toEqual({
      phoneNumber: '+8613800000000',
      otp: '654321',
      newPassword: 'N3w-Passw0rd!',
    });
  });

  it('resetPasswordWithPhoneOtp surfaces INVALID_OTP errors', async () => {
    const { mockFn } = createMockFetch({
      '/phone-number/reset-password': {
        status: 400,
        body: { message: 'Invalid OTP', code: 'INVALID_OTP' },
      },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    await expect(
      client.resetPasswordWithPhoneOtp('+8613800000000', '000000', 'x'),
    ).rejects.toMatchObject({ message: 'Invalid OTP', code: 'INVALID_OTP' });
  });
});

describe('createAuthClient — signInWithProvider redirect contract (objectui#2458 item 1)', () => {
  // A provider sign-in that resolves WITHOUT a redirect URL used to resolve
  // silently — the user clicked "Continue with …" and nothing happened. The
  // client must throw so the buttons can surface an inline error.

  it('oidc: signs in through /sign-in/social (better-auth ≥ 1.7 servers)', async () => {
    const { mockFn, calls } = createMockFetch({
      '/sign-in/social': { body: { url: 'https://cloud.example.com/oauth2/authorize?x=1', redirect: true } },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    await expect(
      client.signInWithProvider('objectstack-cloud', { type: 'oidc', callbackURL: '/x' }),
    ).resolves.toBeUndefined();
    expect(calls.some((c) => c.url.includes('/sign-in/social') && c.method === 'POST')).toBe(true);
    // The legacy route is only a fallback — it must NOT be hit when the
    // social route succeeds.
    expect(calls.some((c) => c.url.includes('/sign-in/oauth2'))).toBe(false);
  });

  it('oidc: falls back to /sign-in/oauth2 when /sign-in/social rejects (< 1.7 servers)', async () => {
    const { mockFn, calls } = createMockFetch({
      '/sign-in/social': { status: 404, body: { message: 'Not found' } },
      '/sign-in/oauth2': { body: { url: 'https://cloud.example.com/oauth2/authorize?x=1', redirect: true } },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    await expect(
      client.signInWithProvider('objectstack-cloud', { type: 'oidc', callbackURL: '/x' }),
    ).resolves.toBeUndefined();
    expect(calls.some((c) => c.url.includes('/sign-in/social') && c.method === 'POST')).toBe(true);
    expect(calls.some((c) => c.url.includes('/sign-in/oauth2') && c.method === 'POST')).toBe(true);
  });

  it('oidc: rejects when neither route returns a url', async () => {
    const { mockFn, calls } = createMockFetch({
      '/sign-in/social': { body: { redirect: false } },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    await expect(
      client.signInWithProvider('objectstack-cloud', { type: 'oidc', callbackURL: '/x' }),
    ).rejects.toThrow(/did not return a redirect URL/);
    expect(calls.some((c) => c.url.includes('/sign-in/social') && c.method === 'POST')).toBe(true);
  });

  it('social: rejects when /sign-in/social returns no url', async () => {
    const { mockFn } = createMockFetch({
      '/sign-in/social': { body: {} },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    await expect(
      client.signInWithProvider('google', { type: 'social' }),
    ).rejects.toThrow(/did not return a redirect URL/);
  });

  it('oidc: surfaces the social-route error when the fallback also fails', async () => {
    const { mockFn } = createMockFetch({
      '/sign-in/social': { status: 400, body: { message: 'Provider not found' } },
      '/sign-in/oauth2': { status: 404, body: { message: 'Not found' } },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    await expect(
      client.signInWithProvider('objectstack-cloud', { type: 'oidc' }),
    ).rejects.toThrow('Provider not found');
  });
});

describe('createAuthClient — getConfig single-flight / cache / retry (#2625)', () => {
  it('single-flights concurrent callers and caches the success', async () => {
    const { mockFn, calls } = createMockFetch({
      '/config': { body: { data: { features: { sso: true } } } },
    });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    const [a, b] = await Promise.all([client.getConfig(), client.getConfig()]);
    const c = await client.getConfig();
    expect(a.features?.sso).toBe(true);
    expect(b).toBe(a);
    expect(c).toBe(a);
    // Three consumers, ONE request — the login page used to fire three.
    expect(calls.filter((x) => x.url.includes('/config'))).toHaveLength(1);
  });

  it('retries a failing config fetch with backoff before resolving', async () => {
    vi.useFakeTimers();
    try {
      let attempts = 0;
      const mockFn = vi.fn(async () => {
        attempts += 1;
        if (attempts < 3) {
          return new Response(JSON.stringify({ message: 'cold start' }), { status: 503 });
        }
        return new Response(JSON.stringify({ data: { features: { ssoEnforced: true } } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });
      const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
      const pending = client.getConfig();
      // Backoff schedule is 500ms → 1500ms; advance past both.
      await vi.advanceTimersByTimeAsync(500 + 1500 + 50);
      const config = await pending;
      expect(config.features?.ssoEnforced).toBe(true);
      expect(attempts).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a final failure rejects but does not poison the cache', async () => {
    vi.useFakeTimers();
    try {
      let attempts = 0;
      const mockFn = vi.fn(async () => {
        attempts += 1;
        if (attempts <= 4) {
          return new Response('down', { status: 503 });
        }
        return new Response(JSON.stringify({ data: { features: {} } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });
      const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
      const first = client.getConfig();
      const firstAssertion = expect(first).rejects.toThrow(/Failed to load auth config/);
      await vi.advanceTimersByTimeAsync(500 + 1500 + 3500 + 50);
      await firstAssertion;
      // Next caller starts a FRESH cycle (attempt 5 succeeds immediately).
      const second = await client.getConfig();
      expect(second.features).toBeDefined();
      expect(attempts).toBe(5);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('createAuthClient — getConfig is read fresh once the tab has no session (objectstack#30299)', () => {
  // The settings page turns sign-in doors on and off while the server runs,
  // so the copy cached during a signed-in stretch is not the sign-in page's.
  function configServer(emailPasswordEnabled: { value: boolean }) {
    return createMockFetch({
      '/sign-out': { body: { success: true } },
      '/get-session': { body: null },
      get '/config'() {
        return { body: { data: { emailPassword: { enabled: emailPasswordEnabled.value } } } };
      },
    });
  }
  const configReads = (calls: Array<{ url: string }>) => calls.filter((c) => c.url.includes('/config'));

  it('keeps the cached config while the session lasts, and reads it again after sign-out', async () => {
    const enabled = { value: true };
    const { mockFn, calls } = configServer(enabled);
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    expect((await client.getConfig()).emailPassword?.enabled).toBe(true);
    // An administrator turns email and password off from the settings page.
    enabled.value = false;
    expect((await client.getConfig()).emailPassword?.enabled).toBe(true);
    expect(configReads(calls)).toHaveLength(1);

    await client.signOut();

    expect((await client.getConfig()).emailPassword?.enabled).toBe(false);
    expect(configReads(calls)).toHaveLength(2);
  });

  it('reads it again after a session read finds no session (an expired session never signs out)', async () => {
    const enabled = { value: true };
    const { mockFn, calls } = configServer(enabled);
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });

    expect((await client.getConfig()).emailPassword?.enabled).toBe(true);
    enabled.value = false;

    expect(await client.getSession()).toBeNull();

    expect((await client.getConfig()).emailPassword?.enabled).toBe(false);
    expect(configReads(calls)).toHaveLength(2);
  });
});

describe('createAuthClient — signInWithProvider watchdog (#2626)', () => {
  it('rejects with a timeout error when the sign-in request never returns', async () => {
    vi.useFakeTimers();
    try {
      // A fetch that hangs forever — the cold-start failure mode where the
      // provider button used to spin until a page refresh.
      const mockFn = vi.fn(() => new Promise<Response>(() => { /* never settles */ }));
      const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
      const pending = client.signInWithProvider('objectstack-cloud', { type: 'oidc' });
      const assertion = expect(pending).rejects.toThrow(/timed out/);
      await vi.advanceTimersByTimeAsync(20_000 + 50);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});

// objectstack#30295 — an enrollment refusal keeps its HTTP `status` and the
// server's `code`, so the enrollment screen can say in the user's language that
// two-factor is off (the `/two-factor/*` endpoints answer 404 then) instead of
// echoing `Two-factor enable failed (404)`. The message is unchanged.
describe('createAuthClient — enrollment rejections carry the status and the code', () => {
  type Rejection = Error & { code?: string; status?: number };
  const rejectionOf = (run: () => Promise<unknown>): Promise<Rejection> =>
    run().then(
      () => {
        throw new Error('expected the call to reject, but it resolved');
      },
      (err: unknown) => err as Rejection,
    );
  const clientWith = (handlers: Record<string, { status?: number; body: unknown }>) =>
    createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: createMockFetch(handlers).mockFn });

  it('enrollTotp against a deployment with two-factor off rejects with status 404', async () => {
    const client = clientWith({ '/two-factor/enable': { status: 404, body: {} } });
    const rejection = await rejectionOf(() => client.enrollTotp('admin123'));
    expect(rejection.status).toBe(404);
    expect(rejection.message).toBe('Two-factor enable failed (404)');
  });

  it('enrollTotp keeps a wrong password’s code beside its status', async () => {
    const client = clientWith({
      '/two-factor/enable': { status: 400, body: { message: 'Invalid password', code: 'INVALID_PASSWORD' } },
    });
    const rejection = await rejectionOf(() => client.enrollTotp('wrong'));
    expect(rejection.code).toBe('INVALID_PASSWORD');
    expect(rejection.status).toBe(400);
    expect(rejection.message).toBe('Invalid password');
  });

  it('verifyTotp against a deployment with two-factor off rejects with status 404', async () => {
    const client = clientWith({ '/two-factor/verify-totp': { status: 404, body: {} } });
    const rejection = await rejectionOf(() => client.verifyTotp('123456'));
    expect(rejection.status).toBe(404);
    expect(rejection.message).toBe('Two-factor verification failed (404)');
  });
});

// objectstack#32432 — a sign-in refusal keeps the body's `details`. plugin-auth
// answers the password sign-in of an account its identity provider deactivated
// through SCIM with better-auth's `403 BANNED_USER` plus `details: { cause:
// 'scim_deactivated' }`; an administrator's ban answers the same code with no
// `details`. The real better-auth client runs here; only `fetch` is a stub.
describe('createAuthClient — a sign-in refusal carries the body details (objectstack#32432)', () => {
  type Rejection = Error & { code?: string; details?: Record<string, unknown> };
  const BAN_MESSAGE =
    'You have been banned from this application. Please contact support if you believe this is an error.';
  const refusalOf = async (body: Record<string, unknown>): Promise<Rejection> => {
    const { mockFn } = createMockFetch({ '/sign-in/email': { status: 403, body } });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    return client.signIn({ email: 'dana@example.com', password: 'pass123' }).then(
      () => {
        throw new Error('expected the sign-in to be refused, but it resolved');
      },
      (err: unknown) => err as Rejection,
    );
  };

  it('a SCIM deactivation: details.cause reaches the thrown error beside the unchanged code and message', async () => {
    const rejection = await refusalOf({
      code: 'BANNED_USER',
      message: BAN_MESSAGE,
      details: { cause: 'scim_deactivated' },
    });
    expect(rejection.code).toBe('BANNED_USER');
    expect(rejection.details).toEqual({ cause: 'scim_deactivated' });
    expect(rejection.message).toBe(BAN_MESSAGE);
  });

  it('CONTROL: an administrator\'s ban carries no details', async () => {
    const rejection = await refusalOf({ code: 'BANNED_USER', message: BAN_MESSAGE });
    expect(rejection.code).toBe('BANNED_USER');
    expect(rejection).not.toHaveProperty('details');
    expect(rejection.message).toBe(BAN_MESSAGE);
  });

  it('a details value that is not a plain object is not carried', async () => {
    for (const details of ['scim_deactivated', ['scim_deactivated'], null]) {
      const rejection = await refusalOf({ code: 'BANNED_USER', message: BAN_MESSAGE, details });
      expect(rejection, JSON.stringify(details)).not.toHaveProperty('details');
    }
  });
});

// objectstack#43177 — the phone doors read the body themselves; their refusals
// carry `details` too, beside the code, message and status they always kept.
describe('createAuthClient — a phone door refusal carries the body details (objectstack#43177)', () => {
  const REFUSAL = { code: 'PASSWORD_POLICY_VIOLATION', message: 'no', details: { cause: 'dev_seed_password' } };

  it('the phone reset', async () => {
    const { mockFn } = createMockFetch({ '/phone-number/reset-password': { status: 400, body: REFUSAL } });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    await expect(client.resetPasswordWithPhoneOtp('+15550000000', '123456', 'admin123')).rejects.toMatchObject({
      ...REFUSAL,
      status: 400,
    });
  });

  it('CONTROL: a refusal with no body keeps the status sentence', async () => {
    const { mockFn } = createMockFetch({ '/phone-number/reset-password': { status: 429, body: {} } });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    await expect(client.resetPasswordWithPhoneOtp('+15550000000', '123456', 'x')).rejects.toMatchObject({
      message: 'Auth request failed with status 429',
      status: 429,
    });
  });
});

// objectstack#39117 — the console's Remove member sends the key better-auth's
// remove-member endpoint reads. The body is judged by the endpoint's OWN body
// schema, read off the real `organization()` server plugin rather than copied
// here, so a rename on either side reds this file.
describe('createAuthClient — removeMember sends the body remove-member reads (objectstack#39117)', () => {
  const removeMemberBody = organization().endpoints.removeMember.options.body;

  const sentBody = async (): Promise<Record<string, unknown>> => {
    const { mockFn, calls } = createMockFetch({ '/organization/remove-member': { body: { member: {} } } });
    const client = createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: mockFn });
    await client.removeMember({ organizationId: 'org_1', memberIdOrEmail: 'mem_1' });
    const call = calls.find((c) => c.url.includes('/organization/remove-member'));
    expect(call?.method).toBe('POST');
    return JSON.parse(call?.body ?? '{}') as Record<string, unknown>;
  };

  it('posts memberIdOrEmail and organizationId, and nothing else', async () => {
    expect(await sentBody()).toEqual({ organizationId: 'org_1', memberIdOrEmail: 'mem_1' });
  });

  it('the body it sends passes the remove-member endpoint\'s own body schema', async () => {
    expect(removeMemberBody.safeParse(await sentBody()).success).toBe(true);
  });

  it('CONTROL: that schema refuses a body keyed memberIdOrUserId', () => {
    expect(removeMemberBody.safeParse({ organizationId: 'org_1', memberIdOrUserId: 'mem_1' }).success).toBe(false);
  });
});

// objectstack#45074 — the server words a refusal in the request's language, so
// the auth client states the console's (`<html lang>`), not the browser's.
describe('createAuthClient — requests carry the console language (objectstack#45074)', () => {
  const BASE = 'http://localhost/api/v1/auth';
  /** The part of the page the rule reads; this file runs without a DOM. */
  const page = { documentElement: { lang: '' } };

  beforeEach(() => {
    TokenStorage.clear();
    vi.stubGlobal('document', page);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    TokenStorage.clear();
  });

  /** A client whose wire is recorded: the `Accept-Language` of every request, in order. */
  function recordingClient(baseURL: string = BASE, answer: unknown = {}) {
    const sent: Array<{ path: string; language: string | null; bearer: string | null }> = [];
    const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      const headers = new Headers(init?.headers);
      sent.push({
        path: new URL(url, 'http://localhost').pathname,
        language: headers.get('Accept-Language'),
        bearer: headers.get('Authorization'),
      });
      return new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as unknown as typeof fetch;
    return { client: createAuthClient({ baseURL, fetchFn }), sent };
  }

  it('a password change states it, signed in or not', async () => {
    page.documentElement.lang = 'ja';
    const { client, sent } = recordingClient();
    await client.changePassword('wrong', 'new-password');
    expect(sent).toEqual([{ path: '/api/v1/auth/change-password', language: 'ja', bearer: null }]);

    TokenStorage.set('tok');
    await client.changePassword('wrong', 'new-password');
    expect(sent[1]).toEqual({ path: '/api/v1/auth/change-password', language: 'ja', bearer: 'Bearer tok' });
  });

  it('a language switch between two requests: the second carries the new one', async () => {
    const { client, sent } = recordingClient();
    page.documentElement.lang = 'ja';
    await client.forgotPassword('a@example.test');
    page.documentElement.lang = 'zh-Hans';
    await client.forgotPassword('a@example.test');
    expect(sent.map((call) => call.language)).toEqual(['ja', 'zh-Hans']);
  });

  it('a document that names no language: no header, the browser states its own', async () => {
    page.documentElement.lang = '';
    const { client, sent } = recordingClient();
    await client.forgotPassword('a@example.test');
    expect(sent.map((call) => call.language)).toEqual([null]);
  });

  it('a base URL outside the API gets no header', async () => {
    page.documentElement.lang = 'ja';
    TokenStorage.set('tok');
    const { client, sent } = recordingClient('http://localhost/auth');
    await client.forgotPassword('a@example.test');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ language: null, bearer: null });
  });

  it('the cookie retry of a stale bearer states it too', async () => {
    page.documentElement.lang = 'ja';
    TokenStorage.set('stale');
    const { client, sent } = recordingClient(BASE, null);
    await client.getSession();
    expect(sent.map(({ language, bearer }) => [language, bearer])).toEqual([['ja', 'Bearer stale'], ['ja', null]]);
  });

  it('the rule both wrappers share leaves the caller\'s own Accept-Language', () => {
    page.documentElement.lang = 'ja';
    const headers = new Headers({ 'accept-language': 'fr' });
    stateConsoleLanguage(headers, `${BASE}/get-session`);
    expect(headers.get('Accept-Language')).toBe('fr');
  });
});
