/**
 * objectstack#41397 — the console auth client's three Linked Accounts calls
 * (framework ADR-0166 D5), driven over the REAL client with a mocked `fetch`
 * (`linkSocialAccount`'s navigation through the module's own transport), and
 * the refused-sign-in return address (`refusalReturnURL`, ADR-0166 D3).
 */

import { describe, it, expect, vi } from 'vitest';
import { createAuthClient } from '../createAuthClient';
import { linkedAccountsMethods, refusalReturnURL, LINK_PROVIDER_PARAM } from '../linkedAccounts';

type Call = { url: string; method: string; body: unknown };

function server(routes: Record<string, { status: number; body: unknown }>) {
  const calls: Call[] = [];
  const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const route = Object.keys(routes).find((path) => url.includes(path));
    const answer = route ? routes[route] : { status: 200, body: {} };
    return new Response(JSON.stringify(answer.body), {
      status: answer.status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, calls };
}

async function rejectionOf(promise: Promise<unknown>): Promise<Error & { code?: string; status?: number }> {
  try {
    await promise;
  } catch (err) {
    return err as Error & { code?: string; status?: number };
  }
  throw new Error('expected the call to reject, but it resolved');
}

const BASE = 'http://localhost/api/v1/auth';

describe('listLinkedAccounts', () => {
  it("reads better-auth's /list-accounts and keeps the row id, provider and link time", async () => {
    const { fetchFn, calls } = server({
      '/list-accounts': {
        status: 200,
        body: [
          { id: 'a1', providerId: 'credential', accountId: 'u1', userId: 'u1', scopes: [], createdAt: '2026-11-01T00:00:00.000Z' },
          { id: 'a2', providerId: 'github', accountId: 'gh-9', userId: 'u1', scopes: [], createdAt: '2026-11-03T00:00:00.000Z' },
        ],
      },
    });
    const client = createAuthClient({ baseURL: BASE, fetchFn });
    const rows = await client.listLinkedAccounts!();
    expect(calls.find((c) => c.url.includes('/list-accounts'))?.method).toBe('GET');
    expect(rows).toEqual([
      { id: 'a1', providerId: 'credential', accountId: 'u1', createdAt: '2026-11-01T00:00:00.000Z' },
      { id: 'a2', providerId: 'github', accountId: 'gh-9', createdAt: '2026-11-03T00:00:00.000Z' },
    ]);
  });

  it('rejects with the status when the read is refused', async () => {
    const { fetchFn } = server({ '/list-accounts': { status: 401, body: { message: 'Unauthorized' } } });
    const client = createAuthClient({ baseURL: BASE, fetchFn });
    const err = await rejectionOf(client.listLinkedAccounts!());
    expect(err.status).toBe(401);
  });
});

describe('unlinkAccount', () => {
  it('posts the account ROW id to /unlink-account', async () => {
    const { fetchFn, calls } = server({ '/unlink-account': { status: 200, body: { status: true } } });
    const client = createAuthClient({ baseURL: BASE, fetchFn });
    await client.unlinkAccount!('a2');
    const call = calls.find((c) => c.url.includes('/unlink-account'))!;
    expect(call.method).toBe('POST');
    expect(call.body).toEqual({ accountId: 'a2' });
  });

  it("carries better-auth's SESSION_NOT_FRESH code, so the page can ask for a fresh sign-in", async () => {
    const { fetchFn } = server({
      '/unlink-account': { status: 403, body: { code: 'SESSION_NOT_FRESH', message: 'Session is not fresh' } },
    });
    const client = createAuthClient({ baseURL: BASE, fetchFn });
    const err = await rejectionOf(client.unlinkAccount!('a2'));
    expect(err.code).toBe('SESSION_NOT_FRESH');
    expect(err.status).toBe(403);
  });
});

describe('linkSocialAccount', () => {
  const toError = (body: { message?: string; code?: string; status?: number }, fallback?: string) =>
    Object.assign(new Error(body.message ?? fallback ?? 'failed'), { code: body.code, status: body.status });

  it("posts the provider and both return addresses to /link-social, then goes to the provider's address", async () => {
    const { fetchFn, calls } = server({
      '/link-social': { status: 200, body: { url: 'https://idp.example/authorize?state=s', redirect: true } },
    });
    const navigate = vi.fn();
    const methods = linkedAccountsMethods({ authUrl: BASE, fetch: fetchFn, toError, navigate });
    await methods.linkSocialAccount('wecom', {
      callbackURL: 'http://localhost/apps/account/component/account/linked_accounts',
      errorCallbackURL: 'http://localhost/apps/account/component/account/linked_accounts?link=wecom',
    });
    expect(calls[0].body).toEqual({
      provider: 'wecom',
      callbackURL: 'http://localhost/apps/account/component/account/linked_accounts',
      errorCallbackURL: 'http://localhost/apps/account/component/account/linked_accounts?link=wecom',
    });
    expect(navigate).toHaveBeenCalledWith('https://idp.example/authorize?state=s');
  });

  it('rejects, and goes nowhere, when the answer carries no address', async () => {
    const { fetchFn } = server({ '/link-social': { status: 200, body: { redirect: false } } });
    const navigate = vi.fn();
    const methods = linkedAccountsMethods({ authUrl: BASE, fetch: fetchFn, toError, navigate });
    await expect(methods.linkSocialAccount('wecom')).rejects.toThrow(/did not return a redirect URL/);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("rejects with the server's code when the start is refused", async () => {
    const { fetchFn } = server({ '/link-social': { status: 404, body: { code: 'PROVIDER_NOT_FOUND', message: 'Provider not found' } } });
    const methods = linkedAccountsMethods({ authUrl: BASE, fetch: fetchFn, toError, navigate: vi.fn() });
    const err = await rejectionOf(methods.linkSocialAccount('nope'));
    expect(err.code).toBe('PROVIDER_NOT_FOUND');
    expect(err.status).toBe(404);
  });
});

describe('refusalReturnURL', () => {
  it('names the pressed provider as ?link=', () => {
    expect(LINK_PROVIDER_PARAM).toBe('link');
    expect(refusalReturnURL('https://host/_console/login?redirect=%2Fapps%2Fcrm', 'wecom')).toBe(
      'https://host/_console/login?redirect=%2Fapps%2Fcrm&link=wecom',
    );
  });

  it("drops a previous attempt's refusal, which the provider would otherwise append a second time", () => {
    const url = new URL(
      refusalReturnURL('https://host/_console/login?error=signup_disabled&error_description=x&link=github', 'wecom'),
    );
    expect(url.searchParams.has('error')).toBe(false);
    expect(url.searchParams.has('error_description')).toBe(false);
    expect(url.searchParams.getAll('link')).toEqual(['wecom']);
  });

  it('keeps a relative address relative, and returns an unparsable one as it came', () => {
    expect(refusalReturnURL('/_console/login?error=x', 'github')).toBe('/_console/login?link=github');
    expect(refusalReturnURL('not a url', 'github')).toBe('not a url');
  });
});
