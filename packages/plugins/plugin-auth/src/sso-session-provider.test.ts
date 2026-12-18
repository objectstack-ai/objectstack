// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The halves of `sso-session-provider.ts` on their own: which sign-in source
 * names a provider, and what the settle step writes on the session. The
 * end-to-end pin, through a real SAML sign-in and the vendor's real delete,
 * lives in `sso-saml-refusal-landing.test.ts`; the delete and the boot sweep
 * in `sso-provider-lifecycle.test.ts`.
 */

import { describe, expect, it, vi } from 'vitest';
// The egress guard the SSO discovery reaches is loaded at module top, never inside a clocked case.
import '@objectstack/core/egress';
import 'better-auth/plugins/device-authorization';
import { createMemoryEngine } from './impersonation-bearer-rotation.test';
import { AuthManager } from './auth-manager';
import { inviteForAudienceGate } from './audience-gate-test-support';
import {
  markSessionSignInRecording,
  SESSION_PROVIDER_RECORDED_FIELD,
  SESSION_PROVIDER_RECORDED_KEY,
  SESSION_SSO_PROVIDER_FIELD,
  settleSsoSignInProvider,
  ssoSignInProviderOf,
  stageSsoSignInProvider,
} from './sso-session-provider.js';

describe('which sign-in source names the provider a session is signed in through', () => {
  it('an @better-auth/sso OIDC or SAML sign-in, on every action', () => {
    for (const method of ['sso-oidc', 'sso-saml']) {
      for (const action of ['create-user', 'link-account', 'sign-in']) {
        expect(ssoSignInProviderOf({ method, action, sso: { providerId: 'acme-entra', profile: {} } })).toBe('acme-entra');
      }
    }
  });

  it('none for another sign-in method, or a source that names no provider', () => {
    expect(ssoSignInProviderOf({ method: 'oauth', oauth: { providerId: 'google' } })).toBeUndefined();
    expect(ssoSignInProviderOf({ method: 'email' })).toBeUndefined();
    expect(ssoSignInProviderOf({ method: 'sso-oidc', sso: {} })).toBeUndefined();
    expect(ssoSignInProviderOf({ method: 'sso-saml', sso: { providerId: '' } })).toBeUndefined();
    expect(ssoSignInProviderOf(undefined)).toBeUndefined();
  });
});

describe('the session an SSO sign-in mints records its provider', () => {
  const session = async (engine: ReturnType<typeof createMemoryEngine>, id: string) => {
    await engine.insert('sys_session', { id, user_id: 'usr_1', token: `tok_${id}` });
  };
  const row = (engine: ReturnType<typeof createMemoryEngine>, id: string) =>
    engine.tables.get('sys_session')!.find((r: any) => r.id === id);

  it('the provider staged by the request is written on the session that request mints, once', async () => {
    const engine = createMemoryEngine();
    await engine.insert('sys_sso_provider', { id: 'sso_1', provider_id: 'acme-entra' });
    await session(engine, 'ses_1');
    const ctx = {};
    stageSsoSignInProvider({ source: { method: 'sso-saml', sso: { providerId: 'acme-entra' } } }, ctx);
    const error = vi.fn();
    await settleSsoSignInProvider({ id: 'ses_1' }, ctx, engine as never, error);
    expect(row(engine, 'ses_1')[SESSION_SSO_PROVIDER_FIELD]).toBe('acme-entra');
    // The provider and the marker land in one write.
    expect(row(engine, 'ses_1')[SESSION_PROVIDER_RECORDED_FIELD]).toBe(true);
    expect(error).not.toHaveBeenCalled();

    // The staged entry is spent: a second session of the same request names nothing.
    await session(engine, 'ses_2');
    await settleSsoSignInProvider({ id: 'ses_2' }, ctx, engine as never, error);
    expect(row(engine, 'ses_2')[SESSION_SSO_PROVIDER_FIELD]).toBeUndefined();
  });

  it('CONTROL: a session another request mints, or one no SSO sign-in staged for, names no provider', async () => {
    const engine = createMemoryEngine();
    await session(engine, 'ses_1');
    await session(engine, 'ses_2');
    stageSsoSignInProvider({ source: { method: 'sso-oidc', sso: { providerId: 'acme-okta' } } }, {});
    const passwordCtx = {};
    stageSsoSignInProvider({ source: { method: 'email' } }, passwordCtx);
    const error = vi.fn();
    await settleSsoSignInProvider({ id: 'ses_1' }, {}, engine as never, error);
    await settleSsoSignInProvider({ id: 'ses_2' }, passwordCtx, engine as never, error);
    expect(row(engine, 'ses_1')[SESSION_SSO_PROVIDER_FIELD]).toBeUndefined();
    expect(row(engine, 'ses_2')[SESSION_SSO_PROVIDER_FIELD]).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
  });

  it('a record that cannot be written is said once at error, naming the provider and the session; the sign-in is not failed', async () => {
    const ctx = {};
    stageSsoSignInProvider({ source: { method: 'sso-oidc', sso: { providerId: 'acme-okta' } } }, ctx);
    const error = vi.fn();
    await expect(settleSsoSignInProvider({ id: 'ses_1' }, ctx, undefined, error)).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]![0]).toContain("'acme-okta'");
    expect(error.mock.calls[0]![0]).toContain('ses_1');
  });
});

describe('every session this version opens records how it was signed in', () => {
  it('a sign-in that is not SSO is marked at create; an SSO sign-in is marked only once its provider is written', () => {
    const password = markSessionSignInRecording({ userId: 'usr_1' }, {});
    expect(password).toEqual({ userId: 'usr_1', [SESSION_PROVIDER_RECORDED_KEY]: true });
    expect(markSessionSignInRecording({ userId: 'usr_1' }, undefined)[SESSION_PROVIDER_RECORDED_KEY]).toBe(true);

    const ctx = {};
    stageSsoSignInProvider({ source: { method: 'sso-oidc', sso: { providerId: 'acme-okta' } } }, ctx);
    expect(markSessionSignInRecording({ userId: 'usr_1' }, ctx)[SESSION_PROVIDER_RECORDED_KEY]).toBe(false);
  });

  it('an SSO sign-in whose provider cannot be written keeps no marker', async () => {
    const engine = createMemoryEngine();
    await engine.insert('sys_session', { id: 'ses_1', user_id: 'usr_1', token: 'tok_ses_1', [SESSION_PROVIDER_RECORDED_FIELD]: false });
    const ctx = {};
    stageSsoSignInProvider({ source: { method: 'sso-oidc', sso: { providerId: 'acme-okta' } } }, ctx);
    const failing = { ...engine, update: async () => { throw new Error('driver unavailable'); } };
    const error = vi.fn();
    await settleSsoSignInProvider({ id: 'ses_1' }, ctx, failing as never, error);
    const stored = engine.tables.get('sys_session')!.find((r: any) => r.id === 'ses_1');
    expect(stored[SESSION_PROVIDER_RECORDED_FIELD]).toBe(false);
    expect(stored[SESSION_SSO_PROVIDER_FIELD]).toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe('an SSO sign-in whose provider cannot be read is never marked as a sign-in that is not SSO', () => {
  it('its session keeps neither the marker nor a provider, and the gap is said once at error', async () => {
    const engine = createMemoryEngine();
    const ctx = {};
    stageSsoSignInProvider({ source: { method: 'sso-oidc', action: 'sign-in', sso: {} } }, ctx);
    expect(markSessionSignInRecording({ userId: 'usr_1' }, ctx)[SESSION_PROVIDER_RECORDED_KEY]).toBe(false);

    await engine.insert('sys_session', { id: 'ses_1', user_id: 'usr_1', token: 'tok_ses_1', [SESSION_PROVIDER_RECORDED_FIELD]: false });
    const error = vi.fn();
    await settleSsoSignInProvider({ id: 'ses_1' }, ctx, engine as never, error);
    const stored = engine.tables.get('sys_session')!.find((r: any) => r.id === 'ses_1');
    expect(stored[SESSION_PROVIDER_RECORDED_FIELD]).toBe(false);
    expect(stored[SESSION_SSO_PROVIDER_FIELD]).toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]![0])).toContain('ses_1');
  });

  it('CONTROL: a sign-in that is not SSO is still marked at create', () => {
    const ctx = {};
    stageSsoSignInProvider({ source: { method: 'email' } }, ctx);
    expect(markSessionSignInRecording({ userId: 'usr_1' }, ctx)[SESSION_PROVIDER_RECORDED_KEY]).toBe(true);
  });
});

describe('a sign-in settled while its provider is deleted re-checks the provider after the stamp', () => {
  const arrange = async (providerRow: boolean) => {
    const engine = createMemoryEngine();
    if (providerRow) await engine.insert('sys_sso_provider', { id: 'sso_1', provider_id: 'acme-okta' });
    await engine.insert('sys_session', { id: 'ses_1', user_id: 'usr_1', token: 'tok_ses_1', expires_at: new Date(Date.now() + 3_600_000) });
    const ctx = {};
    stageSsoSignInProvider({ source: { method: 'sso-oidc', sso: { providerId: 'acme-okta' } } }, ctx);
    const error = vi.fn();
    await settleSsoSignInProvider({ id: 'ses_1' }, ctx, engine as never, error);
    return { row: engine.tables.get('sys_session')!.find((r: any) => r.id === 'ses_1'), error };
  };

  it('a provider gone by the time the session is stamped ends the session as the delete ends one', async () => {
    const { row, error } = await arrange(false);
    expect(row[SESSION_SSO_PROVIDER_FIELD]).toBe('acme-okta');
    expect(row.revoke_reason).toBe('sso_provider_deleted');
    expect(row.revoked_at).toBeTruthy();
    expect(error).not.toHaveBeenCalled();
  });

  it('CONTROL: a provider that still exists leaves the session live', async () => {
    const { row, error } = await arrange(true);
    expect(row[SESSION_SSO_PROVIDER_FIELD]).toBe('acme-okta');
    expect(row.revoked_at ?? null).toBeNull();
    expect(error).not.toHaveBeenCalled();
  });

  it("CONTROL: a provider the plugin's own options serve (no row) leaves the session live", async () => {
    const engine = createMemoryEngine();
    await engine.insert('sys_session', { id: 'ses_1', user_id: 'usr_1', token: 'tok_ses_1' });
    const ctx = { context: { options: { plugins: [{ id: 'sso', options: { defaultSSO: [{ providerId: 'acme-okta' }] } }] } } };
    stageSsoSignInProvider({ source: { method: 'sso-oidc', sso: { providerId: 'acme-okta' } } }, ctx);
    await settleSsoSignInProvider({ id: 'ses_1' }, ctx, engine as never, vi.fn());
    expect(engine.tables.get('sys_session')!.find((r: any) => r.id === 'ses_1').revoked_at ?? null).toBeNull();
  });
});

describe("a device's session records how the session that approved its code was signed in", () => {
  const SECRET = 'test-secret-at-least-32-chars-long!!';
  const ORIGIN = 'http://localhost:3000';
  const BASE = `${ORIGIN}/api/v1/auth`;
  const cookieHeader = (res: Response): string =>
    (res.headers.getSetCookie?.() ?? [])
      .filter((c) => !/max-age=0/i.test(c))
      .map((c) => c.split(';')[0])
      .join('; ');

  /** Sign up, mark the sign-in session as `recording` says, and sign a device in through it. */
  const deviceSessionAfter = async (recording: Record<string, unknown>, providerRow = true) => {
    const engine: any = createMemoryEngine();
    if (providerRow) await engine.insert('sys_sso_provider', { id: 'sso_1', provider_id: 'acme-okta' });
    const manager = new AuthManager({
      secret: SECRET,
      baseUrl: ORIGIN,
      dataEngine: engine,
      plugins: { deviceAuthorization: true },
    } as any);
    const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
      manager.handleRequest(new Request(`${BASE}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
        body: JSON.stringify(body ?? {}),
      }));
    const email = 'device-owner@example.com';
    const invitationId = await inviteForAudienceGate(manager, email);
    const signedUp = await post('/sign-up/email', { email, password: 'S3cure!Passw0rd-device', name: 'owner', invitationId });
    expect(signedUp.status, await signedUp.clone().text()).toBe(200);
    const cookie = cookieHeader(signedUp);
    const userId = String((engine.tables.get('sys_user') as any[]).find((r) => r.email === email).id);
    const approver = (engine.tables.get('sys_session') as any[]).find((r) => r.user_id === userId);
    Object.assign(approver, recording);
    for (const [key, value] of Object.entries(recording)) if (value === undefined) delete approver[key];

    const started = await post('/device/code', { client_id: 'sso-device-cli' });
    expect(started.status, await started.clone().text()).toBe(200);
    const { device_code, user_code } = (await started.json()) as { device_code: string; user_code: string };
    const claimed = await manager.handleRequest(new Request(`${BASE}/device?user_code=${encodeURIComponent(user_code)}`, {
      method: 'GET', headers: { origin: ORIGIN, cookie },
    }));
    expect(claimed.status, await claimed.clone().text()).toBe(200);
    const approved = await post('/device/approve', { userCode: user_code }, { cookie });
    expect(approved.status, await approved.clone().text()).toBe(200);
    const token = await post('/device/token', {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code, client_id: 'sso-device-cli',
    });
    expect(token.status, await token.clone().text()).toBe(200);
    const sessions = (engine.tables.get('sys_session') as any[]).filter((r) => r.user_id === userId && r.id !== approver.id);
    expect(sessions).toHaveLength(1);
    return sessions[0];
  };
  const marker = (row: any): boolean | undefined =>
    row?.[SESSION_PROVIDER_RECORDED_FIELD] == null ? undefined : Boolean(row[SESSION_PROVIDER_RECORDED_FIELD]);

  it('approved by a session signed in through a provider: the device session names that provider', async () => {
    const device = await deviceSessionAfter({ [SESSION_SSO_PROVIDER_FIELD]: 'acme-okta', [SESSION_PROVIDER_RECORDED_FIELD]: true });
    expect(device[SESSION_SSO_PROVIDER_FIELD]).toBe('acme-okta');
    expect(marker(device)).toBe(true);
    expect(device.revoked_at ?? null).toBeNull();
  }, 60_000);

  it('approved through a provider deleted before the code is collected: the device session is ended as the delete ends one', async () => {
    const device = await deviceSessionAfter({ [SESSION_SSO_PROVIDER_FIELD]: 'acme-okta', [SESSION_PROVIDER_RECORDED_FIELD]: true }, false);
    expect(device[SESSION_SSO_PROVIDER_FIELD]).toBe('acme-okta');
    expect(device.revoke_reason).toBe('sso_provider_deleted');
    expect(device.revoked_at).toBeTruthy();
  }, 60_000);

  it('CONTROL: approved by a password session: the device session names no provider and stays marked', async () => {
    const device = await deviceSessionAfter({});
    expect(device[SESSION_SSO_PROVIDER_FIELD] ?? null).toBeNull();
    expect(marker(device)).toBe(true);
  }, 60_000);

  it('approved by a session that records nothing: the device session vouches for nothing', async () => {
    const device = await deviceSessionAfter({ [SESSION_PROVIDER_RECORDED_FIELD]: undefined });
    expect(device[SESSION_SSO_PROVIDER_FIELD] ?? null).toBeNull();
    expect(marker(device)).toBe(false);
  }, 60_000);
});
