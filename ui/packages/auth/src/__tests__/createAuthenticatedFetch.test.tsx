/**
 * Tests for createAuthenticatedFetch — header injection (auth, tenant, locale).
 *
 * Lives as a `.test.tsx` so it runs under happy-dom (the repo routes `.test.ts`
 * to the node environment), giving us a real `document` for the
 * `Accept-Language` ← `<html lang>` behaviour added for issue #1319.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createAuthenticatedFetch, ActiveOrganizationStorage } from '../createAuthenticatedFetch';
import { TokenStorage } from '../createAuthClient';
import { sessionEndEvents } from '../session-end-events';

const API_URL = 'http://localhost/api/v1/meta/object/account';

/** Stub the global fetch and capture the Headers it was called with. */
function stubFetch() {
  const calls: Array<{ url: string; headers: Headers }> = [];
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    calls.push({ url, headers: new Headers(init?.headers) });
    return new Response('{}', { status: 200 });
  });
  vi.stubGlobal('fetch', mock);
  return calls;
}

describe('createAuthenticatedFetch', () => {
  beforeEach(() => {
    ActiveOrganizationStorage.clear();
    vi.spyOn(TokenStorage, 'get').mockReturnValue(null);
    document.documentElement.removeAttribute('lang');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('injects the Bearer token on API calls', async () => {
    vi.spyOn(TokenStorage, 'get').mockReturnValue('tok123');
    const calls = stubFetch();
    await createAuthenticatedFetch()(API_URL);
    expect(calls[0].headers.get('Authorization')).toBe('Bearer tok123');
  });

  it('does not inject the token on non-API URLs', async () => {
    vi.spyOn(TokenStorage, 'get').mockReturnValue('tok123');
    const calls = stubFetch();
    await createAuthenticatedFetch()('http://localhost/static/logo.png');
    expect(calls[0].headers.get('Authorization')).toBeNull();
  });

  it('injects the tenant header when an active organization is set', async () => {
    ActiveOrganizationStorage.set('org-42');
    const calls = stubFetch();
    await createAuthenticatedFetch()(API_URL);
    expect(calls[0].headers.get('X-Tenant-ID')).toBe('org-42');
  });

  it('folds the active <html lang> into Accept-Language on API calls (#1319)', async () => {
    document.documentElement.lang = 'zh-CN';
    const calls = stubFetch();
    await createAuthenticatedFetch()(API_URL);
    expect(calls[0].headers.get('Accept-Language')).toBe('zh-CN');
  });

  it('does not set Accept-Language when <html lang> is empty', async () => {
    const calls = stubFetch();
    await createAuthenticatedFetch()(API_URL);
    expect(calls[0].headers.get('Accept-Language')).toBeNull();
  });

  it('does not set Accept-Language on non-API URLs', async () => {
    document.documentElement.lang = 'zh-CN';
    const calls = stubFetch();
    await createAuthenticatedFetch()('http://localhost/static/logo.png');
    expect(calls[0].headers.get('Accept-Language')).toBeNull();
  });

  it('never clobbers an Accept-Language the caller set explicitly', async () => {
    document.documentElement.lang = 'zh-CN';
    const calls = stubFetch();
    await createAuthenticatedFetch()(API_URL, { headers: { 'Accept-Language': 'ja' } });
    expect(calls[0].headers.get('Accept-Language')).toBe('ja');
  });

  // ── sameOriginOnly (#2725) — fetches must not leak the bearer token to
  //    third-party hosts a metadata URL (an action's target) may name ──

  it('sameOriginOnly: still injects the token on same-origin API calls', async () => {
    vi.spyOn(TokenStorage, 'get').mockReturnValue('tok123');
    const calls = stubFetch();
    await createAuthenticatedFetch({ sameOriginOnly: true })('/api/gantt/tree');
    expect(calls[0].headers.get('Authorization')).toBe('Bearer tok123');
  });

  it('sameOriginOnly: passes cross-origin URLs through with no auth/tenant headers', async () => {
    vi.spyOn(TokenStorage, 'get').mockReturnValue('tok123');
    ActiveOrganizationStorage.set('org-42');
    document.documentElement.lang = 'zh-CN';
    const calls = stubFetch();
    await createAuthenticatedFetch({ sameOriginOnly: true })('https://third-party.example.com/api/x');
    expect(calls[0].headers.get('Authorization')).toBeNull();
    expect(calls[0].headers.get('X-Tenant-ID')).toBeNull();
    expect(calls[0].headers.get('Accept-Language')).toBeNull();
  });

  it('without sameOriginOnly, cross-origin /api/ URLs keep the legacy attach behaviour', async () => {
    vi.spyOn(TokenStorage, 'get').mockReturnValue('tok123');
    const calls = stubFetch();
    await createAuthenticatedFetch()('https://third-party.example.com/api/x');
    expect(calls[0].headers.get('Authorization')).toBe('Bearer tok123');
  });

  // ── trustedOrigin — one further origin, compared exactly ─────────────
  //
  // Under `sameOriginOnly`, a cross-origin URL gets the headers only when its
  // parsed origin equals `trustedOrigin` (scheme, host and port). Each row
  // below names a near miss that must stay untrusted.

  describe('sameOriginOnly with a trustedOrigin', () => {
    const SERVER = 'https://api.example.com';
    const trusted = () => createAuthenticatedFetch({ sameOriginOnly: true, trustedOrigin: SERVER });

    async function headersSentTo(url: string, fetcher = trusted()) {
      vi.spyOn(TokenStorage, 'get').mockReturnValue('tok123');
      ActiveOrganizationStorage.set('org-42');
      document.documentElement.lang = 'zh-CN';
      const calls = stubFetch();
      await fetcher(url);
      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe(url);
      return calls[0].headers;
    }

    function expectNone(headers: Headers) {
      expect(headers.get('Authorization')).toBeNull();
      expect(headers.get('X-Tenant-ID')).toBeNull();
      expect(headers.get('Accept-Language')).toBeNull();
    }

    it('attaches the headers to an API URL on exactly the trusted origin', async () => {
      const headers = await headersSentTo(`${SERVER}/api/v1/share-links`);
      expect(headers.get('Authorization')).toBe('Bearer tok123');
      expect(headers.get('X-Tenant-ID')).toBe('org-42');
      expect(headers.get('Accept-Language')).toBe('zh-CN');
    });

    it('attaches them to a URL object and a Request on the trusted origin too', async () => {
      vi.spyOn(TokenStorage, 'get').mockReturnValue('tok123');
      const calls = stubFetch();
      await trusted()(new URL(`${SERVER}/api/v1/ai/agents`));
      await trusted()(new Request(`${SERVER}/api/v1/ai/models`));
      expect(calls.map((c) => c.headers.get('Authorization'))).toEqual(['Bearer tok123', 'Bearer tok123']);
    });

    it('still attaches them on the page origin', async () => {
      const headers = await headersSentTo('/api/v1/meta/object/account');
      expect(headers.get('Authorization')).toBe('Bearer tok123');
    });

    it.each([
      ['another domain', 'https://other.test/api/v1/share-links'],
      ['the same host on another port', 'https://api.example.com:8443/api/v1/share-links'],
      ['the same host on another scheme', 'http://api.example.com/api/v1/share-links'],
      ['a host that has the server host as a prefix', 'https://api.example.com.other.test/api/v1/share-links'],
      ['a host that has the server host as a suffix', 'https://otherapi.example.com/api/v1/share-links'],
      ['a subdomain of the server host', 'https://x.api.example.com/api/v1/share-links'],
      ['userinfo naming the server host', 'https://api.example.com@other.test/api/v1/share-links'],
      ['a blob: URL whose inner origin is the server', 'blob:https://api.example.com/api/v1/share-links'],
    ])('sends none of them to %s', async (_label, url) => {
      expectNone(await headersSentTo(url));
    });

    it('treats a URL that does not parse as untrusted, and still sends it', async () => {
      vi.spyOn(TokenStorage, 'get').mockReturnValue('tok123');
      const calls = stubFetch();
      await trusted()('https://api.example.com:99999/api/v1/x');
      expect(calls).toHaveLength(1);
      expect(calls[0].headers.get('Authorization')).toBeNull();
    });

    it('trusts nothing extra when the trustedOrigin is not an exact origin string', async () => {
      // A value with a path or a trailing slash equals no `URL.origin`.
      for (const spelled of [`${SERVER}/`, `${SERVER}/api`, 'api.example.com']) {
        const headers = await headersSentTo(
          `${SERVER}/api/v1/x`,
          createAuthenticatedFetch({ sameOriginOnly: true, trustedOrigin: spelled }),
        );
        expect(headers.get('Authorization')).toBeNull();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
      }
    });

    it('a 401 from the trusted origin reaches the session-ended check', async () => {
      const heard = vi.fn();
      const unsubscribe = sessionEndEvents.subscribe(heard);
      vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
      await trusted()(`${SERVER}/api/v1/x`);
      await trusted()('https://other.test/api/v1/x');
      unsubscribe();
      expect(heard).toHaveBeenCalledTimes(1);
    });

    it('CONTROL: without a trustedOrigin the configured server origin gets none (sameOriginOnly alone)', async () => {
      expectNone(await headersSentTo(`${SERVER}/api/v1/share-links`, createAuthenticatedFetch({ sameOriginOnly: true })));
    });
  });

  // ── X-Tenant-ID: the edge contract, pinned (#5279) ────────────────────
  //
  // The header IS consumed — by the cloud edge, in a repository this one
  // cannot see. These cases pin the three statements the README's "The
  // `X-Tenant-ID` edge contract" section makes about what leaves the browser,
  // so the prose cannot drift away from the wire without a red test.

  it('sends NO tenant header at all when no organization is active (the unstamped-first-request gap)', async () => {
    // The gap itself, on the wire. `AuthProvider` fills
    // `ActiveOrganizationStorage` only after its async organization chain
    // resolves, so every request before that looks like this one. The
    // distinction a cloud-side resolver depends on is ABSENT vs
    // present-and-empty: an empty-string header would make the resolver see a
    // tenant id of "" instead of falling through to its next identification
    // source.
    expect(ActiveOrganizationStorage.get()).toBeNull();
    const calls = stubFetch();
    await createAuthenticatedFetch()(API_URL);
    expect(calls[0].headers.get('X-Tenant-ID')).toBeNull();
    expect(calls[0].headers.has('X-Tenant-ID')).toBe(false);
  });

  it('stamps the tenant header on non-API URLs too — recorded, not endorsed (#5279)', async () => {
    // Unlike `Authorization` and `Accept-Language`, the tenant stamp is not
    // gated on `isApiCall`. This case exists so that asymmetry is VISIBLE:
    // it records what ships today, it does not bless it, and the question of
    // whether the stamp should be gated is reported on #5279 for triage. If
    // that is answered by gating the stamp, this expectation changes with the
    // fix — deliberately, rather than silently.
    ActiveOrganizationStorage.set('org-42');
    const calls = stubFetch();
    await createAuthenticatedFetch()('http://localhost/static/logo.png');
    expect(calls[0].headers.get('X-Tenant-ID')).toBe('org-42');
    // The contrast that makes the asymmetry the point of this case:
    expect(calls[0].headers.get('Authorization')).toBeNull();
  });

  it('the active organization wins over an X-Tenant-ID the caller supplied', async () => {
    // `headers.set` overwrites. Stated in the README as the header's
    // precedence rule, because a caller reading its own value back off the
    // request would otherwise be surprised.
    ActiveOrganizationStorage.set('org-42');
    const calls = stubFetch();
    await createAuthenticatedFetch()(API_URL, { headers: { 'X-Tenant-ID': 'org-caller' } });
    expect(calls[0].headers.get('X-Tenant-ID')).toBe('org-42');
  });
});

describe('a 401 on an API call is reported as a possible session end (objectstack#32138)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function answer(status: number) {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status })));
  }

  it('reports a 401 answered to an API call, and still hands the caller the response', async () => {
    const heard = vi.fn();
    const unsubscribe = sessionEndEvents.subscribe(heard);
    answer(401);
    const res = await createAuthenticatedFetch()(API_URL);
    unsubscribe();
    expect(heard).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(401);
  });

  it.each([200, 403, 404, 500])('reports nothing for a %i', async (status) => {
    const heard = vi.fn();
    const unsubscribe = sessionEndEvents.subscribe(heard);
    answer(status);
    await createAuthenticatedFetch()(API_URL);
    unsubscribe();
    expect(heard).not.toHaveBeenCalled();
  });

  it('reports nothing for a 401 from a non-API URL, nor from a cross-origin URL under sameOriginOnly', async () => {
    const heard = vi.fn();
    const unsubscribe = sessionEndEvents.subscribe(heard);
    answer(401);
    await createAuthenticatedFetch()('http://localhost/static/logo.png');
    await createAuthenticatedFetch({ sameOriginOnly: true })('https://partner.example.com/api/v1/x');
    unsubscribe();
    expect(heard).not.toHaveBeenCalled();
  });
});
