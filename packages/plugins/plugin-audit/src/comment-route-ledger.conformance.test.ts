// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Comment-door route-ledger conformance — the package-local guard every
 * `*-route-ledger.ts` pairs with. `registerCommentDoorsRoutes` is a
 * standalone, synchronous function that calls `http.put`, `http.delete` and `http.post` and touches neither
 * argument before a request arrives, so a capturing mock `IHttpServer`
 * enumerates its real surface (the seam the print, storage and settings ledgers
 * use), and the two directions fail here by name on every `pnpm test` of this
 * package.
 */

import { describe, it, expect, vi } from 'vitest';
import { registerCommentDoorsRoutes } from './comment-routes.js';
import { COMMENT_ROUTE_LEDGER } from './comment-route-ledger.js';

function createMockServer() {
  return {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    patch: vi.fn(),
    use: vi.fn(),
    listen: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  };
}

function enumerateRoutes(): Set<string> {
  const server = createMockServer();
  registerCommentDoorsRoutes(server as any, {} as any);
  const keys = new Set<string>();
  for (const verb of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    for (const call of server[verb].mock.calls) keys.add(`${verb.toUpperCase()} ${call[0]}`);
  }
  return keys;
}

const ledgerKeys = (): Set<string> => new Set(COMMENT_ROUTE_LEDGER.map((e) => e.route));

describe('comment-door route ledger ↔ registerCommentDoorsRoutes enumeration', () => {
  it('every mounted route has a ledger entry', () => {
    const ledger = ledgerKeys();
    const missing = [...enumerateRoutes()].filter((k) => !ledger.has(k));
    expect(missing, `comment-door routes with no ledger entry: ${missing.join(', ')}`).toEqual([]);
  });

  it('every ledger entry is really mounted by the registrar', () => {
    const live = enumerateRoutes();
    const stale = [...ledgerKeys()].filter((k) => !live.has(k));
    expect(stale, `comment-door ledger entries the registrar no longer mounts: ${stale.join(', ')}`).toEqual([]);
  });

  it('the ledger is compared against a real enumeration, not an empty one', () => {
    const live = enumerateRoutes();
    expect(live.size).toBeGreaterThan(0);
    expect(live.size).toBe(ledgerKeys().size);
    expect(COMMENT_ROUTE_LEDGER.every((e) => e.disposition === 'sdk' || (e.note ?? '').length > 0)).toBe(true);
  });

  it('an sdk row names the client method, and the threads read is one', () => {
    const sdk = COMMENT_ROUTE_LEDGER.filter((e) => e.disposition === 'sdk');
    expect(sdk.filter((e) => !e.client).map((e) => e.route)).toEqual([]);
    expect(sdk.map((e) => `${e.route} → ${e.client}`)).toContain('POST /api/v1/comments/threads/query → comments.queryThreads');
  });
});
