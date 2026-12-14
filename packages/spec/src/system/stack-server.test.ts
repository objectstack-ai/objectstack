// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `server:` — the authorable half of the inbound rate-limit seam (#4910).
 *
 * These assertions are about the AUTHORING contract only: what a stack may
 * write, what it may not, and what the parse hands the runtime. That the
 * declaration then produces a 429 is proven where it happens —
 * `packages/runtime/src/dispatcher-plugin.rate-limit.integration.test.ts`
 * boots a real server and drives it over a socket. Two halves, deliberately:
 * this issue exists because a schema and an executor were each tested alone
 * and nobody tested that they were connected.
 */

import { describe, it, expect } from 'vitest';

import { defineStack } from '../stack.zod';
import {
  StackServerConfigSchema,
  ServerRateLimitConfigSchema,
  TrustedProxyNetworksSchema,
} from './stack-server.zod';
import { ObjectStackDefinitionSchema } from '../stack.zod';
import { composeMigrationChain } from '../migrations/chain';

const manifest = {
  id: 'com.example.rate-limit',
  name: 'Rate limit fixture',
  version: '1.0.0',
  type: 'app' as const,
};

describe('server: reaches the runtime through defineStack', () => {
  it('survives the strict stack parse instead of being stripped', () => {
    const stack = defineStack({
      manifest,
      server: {
        security: { rateLimit: { enabled: true, windowMs: 60_000, maxRequests: 5 } },
        trustProxy: { networks: ['10.20.0.0/28'] },
      },
    } as never);

    // The whole point of declaring the key: before #4910 `server:` was an
    // undeclared key, so `defineStack` dropped it silently and the CLI had
    // nothing to read.
    expect((stack as Record<string, unknown>).server).toEqual({
      security: { rateLimit: { enabled: true, windowMs: 60_000, maxRequests: 5 } },
      trustProxy: { networks: ['10.20.0.0/28'], header: 'x-forwarded-for' },
    });
  });

  it('is optional — a stack that declares nothing gets nothing', () => {
    const stack = defineStack({ manifest } as never);
    expect((stack as Record<string, unknown>).server).toBeUndefined();
  });

  it('is declared on the stack schema itself (so the unknown-key lint stays quiet)', () => {
    expect(Object.keys((ObjectStackDefinitionSchema as never as { shape: object }).shape))
      .toContain('server');
  });
});

describe('server: carries only keys with a consumer — the retired HttpServerConfig keys stay out', () => {
  it('declares exactly `security` and `trustProxy`', () => {
    // The hard constraint from the 2026-08-03 adjudication. If this list grows,
    // the new key must have arrived with an executor — the whole reason the
    // nine-key HttpServerConfigSchema was NOT mounted here.
    expect(Object.keys((StackServerConfigSchema as never as { shape: object }).shape).sort())
      .toEqual(['security', 'trustProxy']);
  });

  it.each([
    ['port', /objectstack serve -p/],
    ['host', /belongs to the deployment/],
    ['compression', /retired in v17/],
    ['requestTimeout', /retired in v17/],
    ['bodyLimit', /retired in v17/],
    ['static', /transport plugin/],
    ['cors', /OS_CORS_ORIGIN/],
  ])('rejects the unconsumed HttpServerConfig key `%s` with a prescription', (key, expected) => {
    const result = StackServerConfigSchema.safeParse({ [key]: 1 });
    expect(result.success).toBe(false);
    const message = result.error!.issues.map((i) => i.message).join('\n');
    expect(message).toMatch(/Unrecognized key/);
    expect(message).toMatch(expected);
    // Since #4938 these seven are not merely "not mounted here" — the shape
    // that declared them is GONE, and this strict guidance map is the only
    // surface left that answers for them. That is why the retirement needed no
    // `retiredKey()` tombstone; if this assertion ever stops holding, the
    // prescription has drifted away from the removal it stands in for.
    expect(message).toMatch(/retired in v17/);
  });
});

describe('server.security.rateLimit is strict from birth', () => {
  it('accepts every declared key', () => {
    expect(ServerRateLimitConfigSchema.parse({ enabled: true, windowMs: 1000, maxRequests: 3 }))
      .toEqual({ enabled: true, windowMs: 1000, maxRequests: 3 });
  });

  it('applies the shared defaults when only `enabled` is written', () => {
    expect(ServerRateLimitConfigSchema.parse({ enabled: true }))
      .toEqual({ enabled: true, windowMs: 60_000, maxRequests: 100 });
  });

  it('rejects a near-miss and names the key it meant', () => {
    const result = ServerRateLimitConfigSchema.safeParse({ enabled: true, max: 5 });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0]!.message).toMatch(/`max` → `maxRequests`/);
  });

  it('rejects a budget that can never admit a request', () => {
    // `.int()` alone accepts 0 — and a zero-capacity bucket denies everything,
    // including health checks. Caught at AUTHORING, where the fix is one edit
    // away, rather than at boot or (worse) in production traffic.
    const result = ServerRateLimitConfigSchema.safeParse({ enabled: true, maxRequests: 0 });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0]!.path).toEqual(['maxRequests']);
    expect(result.error!.issues[0]!.message).toMatch(/set `enabled: false`/);
  });

  it('rejects a zero window', () => {
    const result = ServerRateLimitConfigSchema.safeParse({ enabled: true, windowMs: 0 });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0]!.path).toEqual(['windowMs']);
    expect(result.error!.issues[0]!.message).toMatch(/MILLISECONDS/);
  });
});

describe('server.trustProxy defaults to not believing the caller', () => {
  it('is false when unwritten', () => {
    expect(StackServerConfigSchema.parse({})).toEqual({ trustProxy: false });
  });

  it('describes what declaring it means, so the security choice is reviewable', () => {
    const description = (StackServerConfigSchema as never as {
      shape: Record<string, { description?: string }>;
    }).shape.trustProxy.description ?? '';
    expect(description).toMatch(/X-Forwarded-For/);
    expect(description).toMatch(/reverse proxy you control/);
  });

  it('documents the key shape on the rateLimit describe (Q3, reviewable in the schema)', () => {
    const description = (StackServerConfigSchema as never as {
      shape: Record<string, { unwrap(): { shape: Record<string, { description?: string }> } }>;
    }).shape.security.unwrap().shape.rateLimit.description ?? '';
    expect(description).toMatch(/RESOLVED PRINCIPAL/);
    expect(description).toMatch(/falling back to the caller IP/);
    expect(description).toMatch(/Retry-After/);
  });
});

describe('server.trustProxy accepts a trusted-network form', () => {
  it('accepts the form, defaulting the header to x-forwarded-for', () => {
    expect(StackServerConfigSchema.parse({ trustProxy: { networks: ['10.0.0.0/8', '2001:db8::/32', '192.0.2.7'] } }))
      .toEqual({
        trustProxy: { networks: ['10.0.0.0/8', '2001:db8::/32', '192.0.2.7'], header: 'x-forwarded-for' },
      });
    expect(StackServerConfigSchema.parse({ trustProxy: { networks: ['::1'], header: 'x-real-ip' } }).trustProxy)
      .toEqual({ networks: ['::1'], header: 'x-real-ip' });
  });

  it('accepts `false`, which believes no forwarded header', () => {
    expect(StackServerConfigSchema.parse({ trustProxy: false }).trustProxy).toBe(false);
  });

  it('is reachable from defineStack', () => {
    const stack = defineStack({ manifest, server: { trustProxy: { networks: ['10.0.0.0/8'] } } });
    expect(stack.server?.trustProxy).toEqual({ networks: ['10.0.0.0/8'], header: 'x-forwarded-for' });
  });

  it('refuses an empty or missing network list', () => {
    for (const trustProxy of [{ networks: [] }, {}]) {
      const result = StackServerConfigSchema.safeParse({ trustProxy });
      expect(result.success, JSON.stringify(trustProxy)).toBe(false);
    }
    const direct = TrustedProxyNetworksSchema.safeParse({ networks: [] });
    expect(direct.success).toBe(false);
    expect(direct.error!.issues[0]!.path).toEqual(['networks']);
  });

  it('refuses an entry that is not an address or a CIDR range', () => {
    for (const entry of ['proxy.internal', '10.0.0.0/33', '256.0.0.1', '2001:db8::/129', '10.0.0.0/8 ', '', '0.0.0.0/0', '::/0']) {
      const result = TrustedProxyNetworksSchema.safeParse({ networks: [entry] });
      expect(result.success, JSON.stringify(entry)).toBe(false);
      expect(result.error!.issues[0]!.path, JSON.stringify(entry)).toEqual(['networks', 0]);
    }
  });

  it('refuses a range wider than /8 (IPv4) or /7 (IPv6), the IPv4 rule holding for an IPv4-mapped range', () => {
    const refused: string[][] = [
      ['0.0.0.0/1'], ['0.0.0.0/1', '128.0.0.0/1'], ['0.0.0.0/0'], ['10.0.0.0/7'],
      ['::/0'], ['::/1'], ['::/1', '8000::/1'], ['fc00::/6'],
      ['::ffff:0.0.0.0/97'], ['::ffff:0.0.0.0/7'], ['::ffff:0.0.0.0/4'],
    ];
    for (const networks of refused) {
      const result = TrustedProxyNetworksSchema.safeParse({ networks });
      expect(result.success, JSON.stringify(networks)).toBe(false);
      expect(result.error!.issues.map((issue) => issue.path), JSON.stringify(networks))
        .toEqual(networks.map((_, i) => ['networks', i]));
      expect(StackServerConfigSchema.safeParse({ trustProxy: { networks } }).success, JSON.stringify(networks)).toBe(false);
    }
    const tooWide = TrustedProxyNetworksSchema.safeParse({ networks: ['0.0.0.0/1'] });
    expect(tooWide.error!.issues[0]!.message).toMatch(/\/8/);
  });

  it('a well-formed range wider than the floor meets the floor sentence, once; a malformed entry the shape one', () => {
    for (const entry of ['0.0.0.0/0', '10.0.0.0/7', '::/0', 'fc00::/6', '::ffff:0.0.0.0/4', '::ffff:0.0.0.0/7']) {
      const issues = TrustedProxyNetworksSchema.safeParse({ networks: [entry] }).error!.issues;
      expect(issues, entry).toHaveLength(1);
      expect(issues[0]!.message, entry).toMatch(/^is wider than a trusted range may be: .*\/8.*\/7/);
    }
    for (const entry of ['proxy.internal', '10.0.0.0/33', '256.0.0.1', '2001:db8::/129', '']) {
      const issues = TrustedProxyNetworksSchema.safeParse({ networks: [entry] }).error!.issues;
      expect(issues, entry).toHaveLength(1);
      expect(issues[0]!.message, entry).toMatch(/^is not an IP address or a CIDR range/);
    }
  });

  it('accepts the internal ranges and a bare address at the floor or narrower', () => {
    const networks = [
      '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '192.0.2.7',
      'fc00::/7', 'fe80::/10', '::1', '::1/128', '2001:db8::10', '::ffff:10.0.0.0/8',
    ];
    const result = TrustedProxyNetworksSchema.safeParse({ networks });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    expect(result.data!.networks).toEqual(networks);
  });

  it('refuses a header it does not read, and an unknown key', () => {
    const header = TrustedProxyNetworksSchema.safeParse({ networks: ['10.0.0.0/8'], header: 'forwarded' });
    expect(header.success).toBe(false);
    expect(header.error!.issues[0]!.path).toEqual(['header']);
    const unknown = TrustedProxyNetworksSchema.safeParse({ networks: ['10.0.0.0/8'], hops: 1 });
    expect(unknown.success).toBe(false);
    expect(unknown.error!.issues[0]!.code).toBe('unrecognized_keys');
  });
});

describe('server.trustProxy names the trusted proxy networks; the bare `true` form is refused', () => {
  it('refuses `true` at the schema parse, at the key, naming the trusted-network form', () => {
    const result = StackServerConfigSchema.safeParse({ trustProxy: true });
    expect(result.success).toBe(false);
    expect(result.error!.issues).toHaveLength(1);
    expect(result.error!.issues[0]!.path).toEqual(['trustProxy']);
    expect(result.error!.issues[0]!.message).toMatch(/networks/);
  });

  it('refuses a stack declaring `true` at defineStack', () => {
    expect(() => defineStack({ manifest, server: { trustProxy: true } } as never)).toThrow(/server\.trustProxy/);
  });
});

describe('both narrowings of the 19.0.0 trusted-network form are listed for an app on 19.0', () => {
  it('`os migrate meta --from 19.0` lists the `true` refusal and the range floor', () => {
    const ids = composeMigrationChain({ major: 19, minor: 0 }, 19)[0]?.semantic.map((s) => s.id) ?? [];
    expect(ids).toEqual(expect.arrayContaining(['trust-proxy-true-refused', 'trust-proxy-range-floor']));
  });
});
