// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0166 D1 — the pure half of `identity-link.ts`: the start-time
 * refusals at both entry sites of the auth manager, the gate's verdicts on a
 * stubbed OAuth state and store, the id-token refusal, and the pin that the
 * vendor reads `allowDifferentEmails` in exactly two places. The same rules
 * over a real store and the vendor's real routes are pinned in
 * `__tests__/identity-link.real-store.test.ts`.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import 'better-auth/api';
import '@objectstack/core/egress';
import { AuthManager } from './auth-manager.js';
import {
  assertIdentityLinkConfig,
  isLinkByIdentitySource,
  LINK_ADDRESS_MISMATCH,
  LINK_BY_IDENTITY_IMPLICIT_REFUSED,
  LINK_SOCIAL_ID_TOKEN_REFUSED,
  linkByIdentityProviderIds,
  refuseIdTokenLinkSocial,
  refuseLinkAcrossAddresses,
} from './identity-link.js';
import { PLATFORM_IDP_PROVIDER_ID } from './implicit-account-linking.js';

const entry = (over: Record<string, unknown> = {}) => ({
  providerId: 'corp-im',
  clientId: 'id',
  clientSecret: 'secret',
  ...over,
});
const DECLARING = entry({ linkByIdentity: true, disableSignUp: true });

describe('assertIdentityLinkConfig — start-time refusals (D1 rules 3 and 6)', () => {
  it('refuses a host accountLinking.allowDifferentEmails at any value, naming the decision', () => {
    for (const allowDifferentEmails of [true, false]) {
      expect(() => assertIdentityLinkConfig({ account: { accountLinking: { allowDifferentEmails } } })).toThrow(
        /allowDifferentEmails is set by plugin-auth.*ADR-0166 D1, rule 3/,
      );
    }
  });

  it('leaves an accountLinking without the option alone (an undefined value reads as absent)', () => {
    expect(() => assertIdentityLinkConfig({ account: { accountLinking: { trustedProviders: ['x'] } } })).not.toThrow();
    expect(() =>
      assertIdentityLinkConfig({ account: { accountLinking: { allowDifferentEmails: undefined } } }),
    ).not.toThrow();
  });

  it('refuses a linkByIdentity entry without disableSignUp: true, naming the entry', () => {
    for (const disableSignUp of [undefined, false]) {
      expect(() =>
        assertIdentityLinkConfig({ oidcProviders: [entry({ linkByIdentity: true, disableSignUp })] }),
      ).toThrow(/oidcProviders entry "corp-im" declares linkByIdentity without disableSignUp: true/);
    }
    expect(() => assertIdentityLinkConfig({ oidcProviders: [DECLARING] })).not.toThrow();
  });

  it('refuses linkByIdentity on the platform identity provider, and a value that is not a boolean', () => {
    expect(() =>
      assertIdentityLinkConfig({
        oidcProviders: [entry({ providerId: PLATFORM_IDP_PROVIDER_ID, linkByIdentity: true, disableSignUp: true })],
      }),
    ).toThrow(/platform identity provider cannot declare linkByIdentity/);
    expect(() => assertIdentityLinkConfig({ oidcProviders: [entry({ linkByIdentity: 'true' })] })).toThrow(
      /linkByIdentity must be true or false/,
    );
    // `false` declares nothing and needs nothing.
    expect(() => assertIdentityLinkConfig({ oidcProviders: [entry({ linkByIdentity: false })] })).not.toThrow();
  });

  it('the auth manager refuses both at construction', () => {
    const base = { secret: 'test-secret-at-least-32-chars-long-identity', baseUrl: 'http://localhost:3000' };
    expect(
      () => new AuthManager({ ...base, account: { accountLinking: { allowDifferentEmails: true } } } as never),
    ).toThrow(/allowDifferentEmails/);
    expect(
      () => new AuthManager({ ...base, oidcProviders: [entry({ linkByIdentity: true })] } as never),
    ).toThrow(/without disableSignUp: true/);
    expect(() => new AuthManager({ ...base, oidcProviders: [DECLARING] } as never)).not.toThrow();
  });

  it('the auth manager refuses both on a runtime patch, and the standing config keeps ruling', () => {
    const manager = new AuthManager({
      secret: 'test-secret-at-least-32-chars-long-identity',
      baseUrl: 'http://localhost:3000',
      oidcProviders: [DECLARING],
    } as never);
    expect(() =>
      manager.applyConfigPatch({ account: { accountLinking: { allowDifferentEmails: true } } } as never),
    ).toThrow(/allowDifferentEmails/);
    expect(() => manager.applyConfigPatch({ oidcProviders: [entry({ linkByIdentity: true })] } as never)).toThrow(
      /without disableSignUp: true/,
    );
    expect([...linkByIdentityProviderIds((manager as unknown as { config: never }).config)]).toEqual(['corp-im']);
  });

  describe('a declaring provider id carried by more than one entry (the vendor serves the first)', () => {
    const base = { secret: 'test-secret-at-least-32-chars-long-identity', baseUrl: 'http://localhost:3000' };
    const DUPLICATE = /2 entries carry the id "corp-im", and at least one of them declares linkByIdentity.*rule 6/;

    it('is refused whichever entry declares, and two ids that differ are not', () => {
      expect(() => assertIdentityLinkConfig({ oidcProviders: [entry(), DECLARING] })).toThrow(DUPLICATE);
      expect(() => assertIdentityLinkConfig({ oidcProviders: [DECLARING, entry()] })).toThrow(DUPLICATE);
      expect(() => assertIdentityLinkConfig({ oidcProviders: [DECLARING, DECLARING] })).toThrow(DUPLICATE);
      expect(() =>
        assertIdentityLinkConfig({ oidcProviders: [entry({ providerId: 'other-idp' }), DECLARING] }),
      ).not.toThrow();
      // Two plain entries of one id are not this rule's: nothing is exempt or trusted by their id.
      expect(() => assertIdentityLinkConfig({ oidcProviders: [entry(), entry()] })).not.toThrow();
    });

    it('the auth manager refuses it at construction', () => {
      expect(() => new AuthManager({ ...base, oidcProviders: [entry(), DECLARING] } as never)).toThrow(DUPLICATE);
    });

    it('the auth manager refuses it on a runtime patch, and the standing config keeps ruling', () => {
      const manager = new AuthManager({ ...base, oidcProviders: [DECLARING] } as never);
      expect(() => manager.applyConfigPatch({ oidcProviders: [entry(), DECLARING] } as never)).toThrow(DUPLICATE);
      expect((manager as unknown as { config: { oidcProviders: unknown[] } }).config.oidcProviders).toEqual([
        DECLARING,
      ]);
    });
  });

  describe('a declaring provider id that is also a socialProviders key (the built-in serves when the entry is not built)', () => {
    const base = { secret: 'test-secret-at-least-32-chars-long-identity', baseUrl: 'http://localhost:3000' };
    const SHADOW = /declares linkByIdentity, and socialProviders also carries the id "corp-im".*rules 4 and 6/;
    const social = (id: string) => ({ [id]: { clientId: 'social-id', clientSecret: 'social-secret' } });

    it('is refused, and a socialProviders key of another id, or a plain entry of the same id, is not', () => {
      expect(() => assertIdentityLinkConfig({ oidcProviders: [DECLARING], socialProviders: social('corp-im') })).toThrow(
        SHADOW,
      );
      expect(() =>
        assertIdentityLinkConfig({ oidcProviders: [DECLARING], socialProviders: social('github') }),
      ).not.toThrow();
      expect(() =>
        assertIdentityLinkConfig({ oidcProviders: [entry()], socialProviders: social('corp-im') }),
      ).not.toThrow();
    });

    it('the auth manager refuses it at construction', () => {
      expect(
        () => new AuthManager({ ...base, oidcProviders: [DECLARING], socialProviders: social('corp-im') } as never),
      ).toThrow(SHADOW);
    });

    it('the auth manager refuses it on a patch that carries either list, and the standing config keeps ruling', () => {
      const manager = new AuthManager({ ...base, oidcProviders: [DECLARING] } as never);
      expect(() => manager.applyConfigPatch({ socialProviders: social('corp-im') } as never)).toThrow(SHADOW);
      const standing = (manager as unknown as { config: { socialProviders?: unknown } }).config;
      expect(standing.socialProviders).toBeUndefined();

      const withSocial = new AuthManager({ ...base, socialProviders: social('corp-im') } as never);
      expect(() => withSocial.applyConfigPatch({ oidcProviders: [DECLARING] } as never)).toThrow(SHADOW);
      expect((withSocial as unknown as { config: { oidcProviders?: unknown } }).config.oidcProviders).toBeUndefined();
    });
  });
});

describe('who declares', () => {
  it('reads only the literal true, by provider id', () => {
    const ids = linkByIdentityProviderIds({
      oidcProviders: [DECLARING, entry({ providerId: 'other', linkByIdentity: false }), entry({ providerId: 'plain' })],
    });
    expect([...ids]).toEqual(['corp-im']);
  });

  it('binds the exemption to the provider id AND the oauth method: an SSO row of the same id is not exempt', () => {
    const declaring = new Set(['corp-im']);
    expect(isLinkByIdentitySource({ method: 'oauth', oauth: { providerId: 'corp-im' } }, declaring)).toBe(true);
    for (const method of ['sso-oidc', 'sso-saml']) {
      expect(isLinkByIdentitySource({ method, sso: { providerId: 'corp-im' } }, declaring)).toBe(false);
    }
    expect(isLinkByIdentitySource({ method: 'oauth', oauth: { providerId: 'plain' } }, declaring)).toBe(false);
  });
});

describe('refuseLinkAcrossAddresses — the gate (D1 rules 2 and 4)', () => {
  const PERSON = 'user-1';
  const store = (email: unknown) => ({
    context: {
      adapter: { findOne: async () => null, create: async () => ({}), deleteMany: async () => 0 },
      internalAdapter: { findUserById: async (id: string) => (id === PERSON && email !== null ? { email } : null) },
    },
  });
  const linkData = (providerId: string, email: unknown, method = 'oauth') => ({
    user: { id: PERSON, email },
    source: {
      action: 'link-account',
      method,
      ...(method === 'oauth' ? { oauth: { providerId } } : { sso: { providerId } }),
    },
  });
  const opts = (state: unknown, declaring: string[] = []) => ({
    declaring: new Set(declaring),
    readState: async () => {
      if (state instanceof Error) throw state;
      return state as never;
    },
  });
  const explicitState = (email = 'person@acme.test') => ({ link: { userId: PERSON, email } });

  it('judges only link-account', async () => {
    for (const action of ['create-user', 'sign-in']) {
      const data = { ...linkData('plain', 'x@y.test'), source: { action, method: 'oauth', oauth: { providerId: 'plain' } } };
      expect(await refuseLinkAcrossAddresses(data, store('a@b.test'), opts(new Error('never read')))).toBeUndefined();
    }
  });

  describe('a provider that does not declare linkByIdentity', () => {
    it('refuses a different address on an explicit link, comparing the address the link recorded', async () => {
      const verdict = await refuseLinkAcrossAddresses(linkData('plain', 'other@else.test'), store('person@acme.test'), opts(explicitState()));
      expect(verdict?.error).toBe(LINK_ADDRESS_MISMATCH);
      // Equal ignoring case passes.
      expect(
        await refuseLinkAcrossAddresses(linkData('plain', 'Person@ACME.test'), store('changed@acme.test'), opts(explicitState())),
      ).toBeUndefined();
    });

    it('still refuses when the explicit link is not recognised (no link in the state): the stored address is compared', async () => {
      const verdict = await refuseLinkAcrossAddresses(linkData('plain', 'other@else.test'), store('person@acme.test'), opts(null));
      expect(verdict?.error).toBe(LINK_ADDRESS_MISMATCH);
      // A state naming someone else's link is not this person's link either.
      const foreign = { link: { userId: 'someone-else', email: 'other@else.test' } };
      expect((await refuseLinkAcrossAddresses(linkData('plain', 'other@else.test'), store('person@acme.test'), opts(foreign)))?.error)
        .toBe(LINK_ADDRESS_MISMATCH);
    });

    it('changes nothing for an implicit link (the vendor found the person by the same address)', async () => {
      expect(await refuseLinkAcrossAddresses(linkData('plain', 'person@acme.test'), store('person@acme.test'), opts(null))).toBeUndefined();
    });

    it('fails closed: an unreadable state, an identity without an address, an account without one', async () => {
      await expect(
        refuseLinkAcrossAddresses(linkData('plain', 'person@acme.test'), store('person@acme.test'), opts(new Error('no request state'))),
      ).rejects.toThrow(/OAuth state cannot be read/);
      for (const email of [undefined, '']) {
        expect((await refuseLinkAcrossAddresses(linkData('plain', email), store('person@acme.test'), opts(explicitState())))?.error)
          .toBe(LINK_ADDRESS_MISMATCH);
      }
      await expect(refuseLinkAcrossAddresses(linkData('plain', 'person@acme.test'), store(null), opts(null))).rejects.toThrow(
        /address cannot be read/,
      );
      await expect(refuseLinkAcrossAddresses(linkData('plain', 'person@acme.test'), store(''), opts(null))).rejects.toThrow(
        /address cannot be read/,
      );
    });

    it('compares an SSO source too, even under a declaring provider id', async () => {
      const verdict = await refuseLinkAcrossAddresses(
        linkData('corp-im', 'other@else.test', 'sso-oidc'),
        store('person@acme.test'),
        opts(null, ['corp-im']),
      );
      expect(verdict?.error).toBe(LINK_ADDRESS_MISMATCH);
    });
  });

  describe('a provider that declares linkByIdentity', () => {
    it("passes this person's explicit link whatever the address, a placeholder included", async () => {
      for (const email of ['m-1@placeholder.invalid', undefined]) {
        expect(
          await refuseLinkAcrossAddresses(linkData('corp-im', email), store('person@acme.test'), opts(explicitState(), ['corp-im'])),
        ).toBeUndefined();
      }
    });

    it('refuses every other link as implicit, the same address included', async () => {
      for (const state of [null, { link: { userId: 'someone-else', email: 'x@y.test' } }]) {
        const verdict = await refuseLinkAcrossAddresses(
          linkData('corp-im', 'person@acme.test'),
          store('person@acme.test'),
          opts(state, ['corp-im']),
        );
        expect(verdict?.error).toBe(LINK_BY_IDENTITY_IMPLICIT_REFUSED);
      }
      await expect(
        refuseLinkAcrossAddresses(linkData('corp-im', 'person@acme.test'), store('person@acme.test'), opts(new Error('x'), ['corp-im'])),
      ).rejects.toThrow(/OAuth state cannot be read/);
    });
  });
});

describe('refuseIdTokenLinkSocial — D1 rule 5', () => {
  it('refuses /link-social carrying idToken with a located 400 of the ledger code', async () => {
    const err = await refuseIdTokenLinkSocial({ path: '/link-social', body: { provider: 'google', idToken: { token: 't' } } })
      .then(() => undefined, (e) => e);
    expect(err?.statusCode).toBe(400);
    expect(err?.body?.code).toBe(LINK_SOCIAL_ID_TOKEN_REFUSED);
    expect(err?.body?.details).toEqual({ location: 'body.idToken' });
  });

  it('leaves the redirect form and every other path alone', async () => {
    await expect(refuseIdTokenLinkSocial({ path: '/link-social', body: { provider: 'google' } })).resolves.toBeUndefined();
    await expect(refuseIdTokenLinkSocial({ path: '/link-social', body: { provider: 'google', idToken: null } })).resolves.toBeUndefined();
    await expect(
      refuseIdTokenLinkSocial({ path: '/sign-in/social', body: { provider: 'google', idToken: { token: 't' } } }),
    ).resolves.toBeUndefined();
  });
});

describe('the vendor reads accountLinking.allowDifferentEmails in exactly two places', () => {
  it('oauth2/link-account.mjs (asks the gate first) and api/routes/account.mjs (the id-token link, refused)', () => {
    // A third reader would be a link that the pinned option opens and the gate may never see (ADR-0166 D6 T3).
    const require = createRequire(import.meta.url);
    const dist = dirname(require.resolve('better-auth'));
    const readers: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(mjs|cjs|js)$/.test(name) && readFileSync(path, 'utf8').includes('allowDifferentEmails')) {
          readers.push(relative(dist, path));
        }
      }
    };
    walk(dist);
    // Positive control: the walk reads the vendor's files at all.
    expect(readers.length).toBeGreaterThan(0);
    expect(readers.filter((r) => r.endsWith('.mjs')).sort()).toEqual(['api/routes/account.mjs', 'oauth2/link-account.mjs']);
  });
});
