// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `features.signUpOffer` from the host option `AuthManagerOptions.signUpOffer`:
 * served only when the host sets it, its words exactly as given (the host
 * resolves them in the request language; this package carries none), and a
 * malformed answer dropped and reported once, never failing `/auth/config`.
 *
 * Driven through the REAL `AuthManager.getPublicConfig()`, and once through the
 * REAL `GET /auth/config` route on a Hono app, so the request travels the route,
 * the header reader and the served `features` literal as it does in production.
 */

import { describe, it, expect, vi } from 'vitest';
// The manager reaches `@objectstack/core/egress` through a dynamic import
// (sso-discovery-egress.ts); loaded here, at collection, so no case's clocked
// window pays for it.
import '@objectstack/core/egress';
import { Hono } from 'hono';
import type { PluginContext } from '@objectstack/core';
import { AuthManager } from './auth-manager.js';
import { AuthPlugin } from './auth-plugin.js';
import { MAX_REPORTED_SIGN_UP_OFFER_FAILURES, type SignUpOfferOption } from './sign-up-offer.js';

const ORIGIN = 'http://localhost:3000';
const base = { secret: 'test-secret-at-least-32-chars-long', baseUrl: ORIGIN };

const offer = {
  title: 'Title as the host wrote it',
  lines: ['Line one as the host wrote it — «quoted»', 'Line two, up to 3 members'],
};

function features(options: Partial<ConstructorParameters<typeof AuthManager>[0]>, request?: unknown) {
  return (new AuthManager({ ...base, ...options }).getPublicConfig(request) as any).features;
}

function withLogger(signUpOffer: SignUpOfferOption) {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const manager = new AuthManager({ ...base, logger, signUpOffer } as any);
  return { manager, logger };
}

describe('features.signUpOffer from the host option', () => {
  it('serves the host answer with its title and lines unchanged', () => {
    expect(features({ signUpOffer: () => offer }).signUpOffer).toEqual(offer);
  });

  it('serves the application the host names, unchanged', () => {
    const withApplication = {
      ...offer,
      application: { heading: 'Heading as written', tagline: 'Tagline.', iconUrl: 'https://cdn.example.com/i.svg' },
    };
    expect(features({ signUpOffer: () => withApplication }).signUpOffer).toEqual(withApplication);
  });

  it('CONTROL: no host option serves no signUpOffer key', () => {
    expect(features({})).not.toHaveProperty('signUpOffer');
  });

  it('a host answering undefined serves no key and reports nothing', () => {
    const { manager, logger } = withLogger(() => undefined);
    expect((manager.getPublicConfig() as any).features).not.toHaveProperty('signUpOffer');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('hands the host the request\'s accept-language, and nothing without a request', () => {
    const host = vi.fn(() => offer);
    features({ signUpOffer: host }, new Request('http://localhost/x', { headers: { 'accept-language': 'ja-JP' } }));
    features({ signUpOffer: host });
    expect(host.mock.calls).toEqual([[{ acceptLanguage: 'ja-JP' }], [{ acceptLanguage: undefined }]]);
  });

  describe('a host answer the public contract rejects', () => {
    it.each([
      ['a blank translated title', () => ({ ...offer, title: '  ' }), 'title'],
      ['a blank translated line', () => ({ ...offer, lines: ['ok', ''] }), 'lines.1'],
      ['no lines', () => ({ ...offer, lines: [] }), 'lines'],
      ['four lines', () => ({ ...offer, lines: ['1', '2', '3', '4'] }), 'lines'],
      ['an http application icon', () => ({ ...offer, application: { heading: 'H', iconUrl: 'http://x.example/i.svg' } }), 'application.iconUrl'],
      ['a 41-character line', () => ({ ...offer, lines: ['ok', 'x'.repeat(41)] }), 'lines.1'],
    ])('%s: the config is served without the key, one error logged once', (_name, answer, where) => {
      const { manager, logger } = withLogger(answer as SignUpOfferOption);
      const served = (manager.getPublicConfig() as any).features;
      expect(served).not.toHaveProperty('signUpOffer');
      // The rest of the payload is still served.
      expect(served.twoFactor).toBe(false);
      expect(logger.error).toHaveBeenCalledTimes(1);
      const [message, meta] = logger.error.mock.calls[0]!;
      expect(message).toMatch(/AuthManagerOptions\.signUpOffer/);
      expect(meta).toEqual({
        option: 'AuthManagerOptions.signUpOffer',
        firstIssue: expect.stringMatching(new RegExp(`^${where.replace(/[.()]/g, '\\$&')}: `)),
      });

      // The same failure again is not reported again.
      manager.getPublicConfig();
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('an option that throws: same fail-soft answer, one error naming its class, the message in the meta', () => {
      const { manager, logger } = withLogger(() => { throw new Error('copy bundle missing'); });
      expect((manager.getPublicConfig() as any).features).not.toHaveProperty('signUpOffer');
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error.mock.calls[0]![1]).toEqual({
        option: 'AuthManagerOptions.signUpOffer',
        firstIssue: 'the option threw (Error)',
        error: 'copy bundle missing',
      });
    });

    it('a throw quoting the caller\'s header: two different messages, one memo entry, one error line', () => {
      const { manager, logger } = withLogger(({ acceptLanguage }) => {
        throw new Error(`no copy for ${acceptLanguage}`);
      });
      const ask = (language: string) =>
        manager.getPublicConfig(new Request('http://localhost/x', { headers: { 'accept-language': language } }));
      ask('xx-AAAA');
      ask('yy-BBBB');
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error.mock.calls[0]![1]).toMatchObject({ error: 'no copy for xx-AAAA' });
      expect((manager as any).signUpOfferResolver.reportedCount).toBe(1);
    });

    it(`the memo and the error log stop at ${MAX_REPORTED_SIGN_UP_OFFER_FAILURES} distinct failures`, () => {
      let n = 0;
      const { manager, logger } = withLogger(() => {
        const error = new Error('varies');
        error.name = `HostError${n++}`;
        throw error;
      });
      for (let i = 0; i < MAX_REPORTED_SIGN_UP_OFFER_FAILURES + 8; i++) manager.getPublicConfig();
      expect(logger.error).toHaveBeenCalledTimes(MAX_REPORTED_SIGN_UP_OFFER_FAILURES);
      expect((manager as any).signUpOfferResolver.reportedCount).toBe(MAX_REPORTED_SIGN_UP_OFFER_FAILURES);
    });

    it('a host logger that throws cannot escape getPublicConfig()', () => {
      const logger = {
        info: vi.fn(),
        warn: vi.fn(() => { throw new Error('logger down'); }),
        error: vi.fn(() => { throw new Error('logger down'); }),
      };
      const manager = new AuthManager({ ...base, logger, signUpOffer: () => ({ ...offer, title: '' }) } as any);
      let served: any;
      expect(() => { served = (manager.getPublicConfig() as any).features; }).not.toThrow();
      expect(served).not.toHaveProperty('signUpOffer');
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('with no host logger the one report goes to console.error', () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const manager = new AuthManager({ ...base, signUpOffer: () => ({ ...offer, title: '' }) });
        manager.getPublicConfig();
        manager.getPublicConfig();
        const ours = consoleError.mock.calls.filter(([m]) => /AuthManagerOptions\.signUpOffer/.test(String(m)));
        expect(ours).toHaveLength(1);
      } finally {
        consoleError.mockRestore();
      }
    });

    it('an option that answers a rejecting promise: refused by name, the rejection handled', async () => {
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
      process.on('unhandledRejection', onUnhandled);
      try {
        const { manager, logger } = withLogger((() => Promise.reject(new Error('bundle load failed'))) as any);
        expect((manager.getPublicConfig() as any).features).not.toHaveProperty('signUpOffer');
        expect(logger.error.mock.calls[0]![1]).toEqual({
          option: 'AuthManagerOptions.signUpOffer',
          firstIssue: 'the option answered a promise; it must answer the offer synchronously',
        });
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(unhandled).toEqual([]);
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    });
  });
});

describe('GET /auth/config answers the sign-up offer in the request language', () => {
  const COPY: Record<string, { title: string; lines: string[] }> = {
    en: { title: 'Host offer title', lines: ['Host line one', 'Host line two'] },
    zh: { title: '宿主标题', lines: ['宿主第一行', '宿主第二行'] },
  };

  function mount() {
    const app = new Hono();
    const ctx = {
      registerService: vi.fn(),
      getService: vi.fn(),
      getServices: vi.fn(() => new Map()),
      hook: vi.fn(),
      trigger: vi.fn(),
      logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
      getKernel: vi.fn(),
    } as unknown as PluginContext;
    const seen: Array<string | undefined> = [];
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const plugin = new AuthPlugin({ secret: 'test-secret-at-least-32-chars-long!!', baseUrl: ORIGIN } as any);
    (plugin as any).authManager = new AuthManager({
      secret: 'test-secret-at-least-32-chars-long!!',
      baseUrl: ORIGIN,
      signUpOffer: ({ acceptLanguage }) => {
        seen.push(acceptLanguage);
        return acceptLanguage?.startsWith('zh') ? COPY.zh : COPY.en;
      },
    });
    warnSpy.mockRestore();
    (plugin as any).registerAuthRoutes({ getRawApp: () => app, getPort: () => 0 }, ctx);
    return { app, seen };
  }

  it('hands the request\'s accept-language to the host and serves its words unchanged', async () => {
    const { app, seen } = mount();
    const res = await app.request(`${ORIGIN}/api/v1/auth/config`, {
      headers: { 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.5' },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(seen).toEqual(['zh-CN,zh;q=0.9,en;q=0.5']);
    expect(body.data.features.signUpOffer).toEqual(COPY.zh);
  });
});
