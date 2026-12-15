// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The runtime provider fields of an `oidcProviders` entry (ADR-0166 D2, D4,
 * D6 T8) with no store: the entry validation at start and on a patch, what
 * reaches the vendor and what never does, the token stop's decision, and the
 * direct sign-in pin. The real-store halves (no person created under
 * `disableSignUp`, the tokens a function answers, the boot path, the
 * authorization URL) are `__tests__/oidc-provider-runtime-fields.test.ts`.
 */

import { describe, expect, it } from 'vitest';
// The manager reaches `@objectstack/core/egress` through a lazy import on the
// request path; its first load is paid here, at module load, never inside a
// clocked case (`check:test-source-alias`).
import '@objectstack/core/egress';
import { RESERVED_AUTHORIZATION_PARAMS } from '@better-auth/core/oauth2';
import { AuthManager } from './auth-manager.js';
import {
  OIDC_PROVIDER_FUNCTION_FIELDS,
  assertOidcProviderEntries,
  toGenericOAuthConfig,
  withheldTokenColumns,
  type OidcProviderEntry,
} from './oidc-provider-entries.js';

const SECRET = 'test-secret-at-least-32-chars-long-entries';
const ORIGIN = 'http://localhost:3000';

const base = (over: Record<string, unknown> = {}): OidcProviderEntry =>
  ({
    providerId: 'corp_im',
    clientId: 'corp-client',
    clientSecret: 'corp-secret',
    authorizationUrl: 'https://idp.example.test/authorize',
    ...over,
  }) as OidcProviderEntry;

const getToken = async () => ({ accessToken: 'a' });
const getUserInfo = async () => ({ id: 'm-1', email: 'm-1-x@placeholder.invalid', emailVerified: false });
const accountSubject = () => 'm-1';

/** The refusal text, or `null` when the call passed. */
const refusal = (fn: () => void): string | null => {
  try {
    fn();
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};

describe('entry validation: what an entry is refused for at start (ADR-0166 D2, D6 T8)', () => {
  it('passes a well-formed entry with every runtime field, and an absent or empty list', () => {
    expect(refusal(() => assertOidcProviderEntries(undefined))).toBeNull();
    expect(refusal(() => assertOidcProviderEntries([]))).toBeNull();
    expect(
      refusal(() =>
        assertOidcProviderEntries([
          base({
            getToken,
            getUserInfo,
            accountSubject,
            storeTokens: true,
            disableSignUp: true,
            authorizationUrlParams: { appid: 'corp-app', agentid: '1000002' },
          }),
        ]),
      ),
    ).toBeNull();
  });

  for (const field of OIDC_PROVIDER_FUNCTION_FIELDS) {
    for (const [label, value] of [
      ['a string (code arriving as data)', 'async () => ({})'],
      ['an object', { url: 'https://idp.example.test/token' }],
      ['null', null],
    ] as const) {
      it(`refuses ${field} holding ${label}, naming the entry and the field`, () => {
        const why = refusal(() => assertOidcProviderEntries([base({ [field]: value })]));
        expect(why).toMatch(/^\[auth\] invalid oidcProviders: /);
        expect(why).toContain('"corp_im"');
        expect(why).toContain(`${field} is `);
        expect(why).toContain('not a function');
      });
    }
  }

  it('the reserved list is the vendor\'s own, and still holds the eight names ADR-0166 records', () => {
    expect([...RESERVED_AUTHORIZATION_PARAMS].sort()).toEqual(
      ['state', 'client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'nonce', 'scope'].sort(),
    );
  });

  for (const name of RESERVED_AUTHORIZATION_PARAMS) {
    it(`refuses authorizationUrlParams naming the reserved "${name}" instead of letting the vendor drop it`, () => {
      const why = refusal(() => assertOidcProviderEntries([base({ authorizationUrlParams: { appid: 'x', [name]: 'v' } })]));
      expect(why).toContain('"corp_im"');
      expect(why).toContain(`authorizationUrlParams names "${name}"`);
    });
  }

  it('refuses a parameter map that is not a map of strings, and a disableSignUp that is not a boolean', () => {
    expect(refusal(() => assertOidcProviderEntries([base({ authorizationUrlParams: ['appid'] })]))).toContain(
      'authorizationUrlParams must be a map',
    );
    expect(refusal(() => assertOidcProviderEntries([base({ authorizationUrlParams: { agentid: 1000002 } })]))).toContain(
      'authorizationUrlParams.agentid must be a string',
    );
    expect(refusal(() => assertOidcProviderEntries([base({ disableSignUp: 'true' })]))).toContain(
      'disableSignUp must be true or false',
    );
  });

  it('refuses storeTokens on an entry with no function getToken, at either value (ADR-0049: nothing would read it)', () => {
    for (const storeTokens of [true, false]) {
      const why = refusal(() => assertOidcProviderEntries([base({ storeTokens })]));
      expect(why).toContain('"corp_im"');
      expect(why).toContain('storeTokens is set but the entry has no getToken function');
    }
    expect(refusal(() => assertOidcProviderEntries([base({ getToken, storeTokens: 'yes' })]))).toContain(
      'storeTokens must be true or false',
    );
  });

  it('names every refused entry in one error, by its position when it has no providerId', () => {
    const why = refusal(() =>
      assertOidcProviderEntries([base({ getToken: 'x' }), base({ providerId: 'ok' }), { clientId: 'c', getUserInfo: 1 }]),
    );
    expect(why).toContain('entry "corp_im": getToken');
    expect(why).toContain('entry #2: getUserInfo');
    expect(why).not.toContain('"ok"');
  });

  it('the AuthManager constructor refuses such an entry at boot', () => {
    const why = refusal(
      () => new AuthManager({ secret: SECRET, baseUrl: ORIGIN, oidcProviders: [base({ getToken: 'not code' })] } as never),
    );
    expect(why).toContain('[auth] invalid oidcProviders');
    expect(why).toContain('getToken is string, not a function');
  });

  it('applyConfigPatch refuses it on the merged result, and the standing entries keep ruling', () => {
    const good = base({ getToken });
    const manager = new AuthManager({ secret: SECRET, baseUrl: ORIGIN, oidcProviders: [good] } as never);
    const why = refusal(() =>
      manager.applyConfigPatch({ oidcProviders: [good, base({ providerId: 'other', authorizationUrlParams: { state: 's' } })] }),
    );
    expect(why).toContain('entry "other": authorizationUrlParams names "state"');
    expect((manager as any).config.oidcProviders).toEqual([good]);
    // A patch that leaves the list alone is not judged on it.
    expect(refusal(() => manager.applyConfigPatch({ trustedOrigins: [ORIGIN] }))).toBeNull();
  });
});

describe('what reaches the vendor: the five forwarded fields, and nothing an entry should not pass (ADR-0166 D2)', () => {
  it('forwards getToken, getUserInfo, accountSubject (by identity), authorizationUrlParams and disableSignUp', () => {
    const out = toGenericOAuthConfig(
      base({ getToken, getUserInfo, accountSubject, disableSignUp: true, authorizationUrlParams: { appid: 'corp-app' } }),
    );
    expect(out.getToken).toBe(getToken);
    expect(out.getUserInfo).toBe(getUserInfo);
    expect(out.accountSubject).toBe(accountSubject);
    expect(out.authorizationUrlParams).toEqual({ appid: 'corp-app' });
    expect(out.disableSignUp).toBe(true);
    // `false` is forwarded as written, not dropped.
    expect(toGenericOAuthConfig(base({ disableSignUp: false })).disableSignUp).toBe(false);
  });

  it('never forwards overrideUserInfo, mapProfileToUser, disableImplicitSignUp, nor plugin-auth\'s own storeTokens, name, iconUrl', () => {
    const out = toGenericOAuthConfig(
      base({
        getToken,
        storeTokens: true,
        name: 'Corp IM',
        iconUrl: 'https://idp.example.test/mark.svg',
        overrideUserInfo: true,
        mapProfileToUser: () => ({ email: 'victim@acme.example.test' }),
        disableImplicitSignUp: true,
      }),
    );
    expect(Object.keys(out).sort()).toEqual(
      ['providerId', 'clientId', 'clientSecret', 'authorizationUrl', 'getToken'].sort(),
    );
  });

  it('an entry with only static fields maps exactly as before the runtime fields existed', () => {
    const out = toGenericOAuthConfig(
      base({ discoveryUrl: 'https://idp.example.test/.well-known/openid-configuration', scopes: ['openid'], pkce: false }),
    );
    expect(out).toEqual({
      providerId: 'corp_im',
      discoveryUrl: 'https://idp.example.test/.well-known/openid-configuration',
      authorizationUrl: 'https://idp.example.test/authorize',
      clientId: 'corp-client',
      clientSecret: 'corp-secret',
      scopes: ['openid'],
      pkce: false,
    });
  });
});

describe('the token stop\'s decision: which sys_account writes lose their token columns (ADR-0166 D2, D6 T4)', () => {
  const NULLS = {
    accessToken: null,
    refreshToken: null,
    idToken: null,
    accessTokenExpiresAt: null,
    refreshTokenExpiresAt: null,
  };

  it('clears every token column of a write for an entry with a function getToken and no opt-in', () => {
    expect(withheldTokenColumns([base({ getToken })], { providerId: 'corp_im', accessToken: 'a' } as never)).toEqual(NULLS);
    expect(withheldTokenColumns([base({ getToken, storeTokens: false })], { providerId: 'corp_im' })).toEqual(NULLS);
  });

  it('leaves the write alone with storeTokens: true, without a getToken function, for another provider, or with no providerId', () => {
    expect(withheldTokenColumns([base({ getToken, storeTokens: true })], { providerId: 'corp_im' })).toBeUndefined();
    expect(withheldTokenColumns([base()], { providerId: 'corp_im' })).toBeUndefined();
    expect(withheldTokenColumns([base({ getToken })], { providerId: 'credential' })).toBeUndefined();
    expect(withheldTokenColumns([base({ getToken })], {})).toBeUndefined();
    expect(withheldTokenColumns(undefined, { providerId: 'corp_im' })).toBeUndefined();
  });
});

describe('direct sign-in: a provider that declares disableSignUp stays a candidate (ADR-0166 D4)', () => {
  const managerWith = (directSignIn: Record<string, unknown>) =>
    new AuthManager({
      secret: SECRET,
      baseUrl: ORIGIN,
      oidcProviders: [base({ disableSignUp: true, getToken, getUserInfo })],
      directSignIn,
    } as never);

  it('as the only candidate', async () => {
    expect(await managerWith({}).chooseDirectSignInProvider()).toEqual({ kind: 'oauth', providerId: 'corp_im' });
  });

  it('when named', async () => {
    expect(await managerWith({ provider: 'corp_im' }).chooseDirectSignInProvider()).toEqual({
      kind: 'oauth',
      providerId: 'corp_im',
    });
  });
});
