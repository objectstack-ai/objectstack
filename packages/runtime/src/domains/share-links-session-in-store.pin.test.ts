// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The dispatcher's `POST /share-links` answers a link only while the session
 * that admitted the caller holds in the store. The plugin-sharing mount of the
 * same door is driven in
 * `packages/qa/dogfood/test/lasting-credential-doors.dogfood.test.ts`.
 */

import { describe, expect, it, vi } from 'vitest';
// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { SHARE_LINK_SERVICE } from '@objectstack/spec/contracts';
import { storedSessionReadInput } from '@objectstack/core';

import type { DomainHandlerDeps } from '../domain-handler-registry.js';
import { HttpDispatcher, type HttpProtocolContext } from '../http-dispatcher.js';
import { handleShareLinksRequest } from './share-links.js';

const LATER = new Date(Date.now() + 60_000);
const live = { user: { id: 'u1' }, session: { userId: 'u1', expiresAt: LATER } };

async function create(read: () => Promise<unknown>, options: { credential?: 'session' | 'api_key'; auth?: () => Promise<unknown>; revokeLink?: () => Promise<unknown> } = {}) {
  const getSession = vi.fn(read);
  const service = {
    createLink: vi.fn(async () => ({ id: 'lnk_1', token: 'made' })),
    revokeLink: vi.fn(options.revokeLink ?? (async () => undefined)),
  };
  const dispatcher = new HttpDispatcher({ getService: () => undefined, getServiceAsync: async () => undefined } as never) as unknown as { domainDeps: DomainHandlerDeps };
  const deps = {
    ...dispatcher.domainDeps,
    resolveService: async (_context: unknown, name: string) => (name === SHARE_LINK_SERVICE ? service : undefined),
    resolveIdentityAuth: options.auth ?? (async () => ({ api: { getSession } })),
  } as unknown as DomainHandlerDeps;
  const context = {
    request: { headers: { cookie: 'session=1' } },
    executionContext: { userId: 'u1', isSystem: false, positions: [], permissions: [] },
    admission: { credential: options.credential ?? 'session', authGate: undefined },
  } as unknown as HttpProtocolContext;
  const answered = await handleShareLinksRequest(deps, '', 'POST', { object: 'doc', recordId: 'd1' }, {}, context)
    .then((r) => r.response as { status: number; body: any }, (error: any) => ({ status: error.status ?? 500, body: { error: { code: error.code } } }));
  return { answered, service, getSession };
}

describe('POST /share-links on the dispatcher', () => {
  it('a session that holds in the store gets its link', async () => {
    const { answered, service, getSession } = await create(async () => live);
    expect(answered.status).toBe(201);
    expect(service.revokeLink).not.toHaveBeenCalled();
    expect(getSession).toHaveBeenCalledWith(expect.objectContaining({ query: storedSessionReadInput(new Headers({ cookie: 'session=1' })).query }));
  });

  it.each<[string, () => Promise<unknown>, number]>([
    ['has ended', async () => null, 401],
    ['is another user\'s', async () => ({ user: { id: 'u2' }, session: { userId: 'u2', expiresAt: LATER } }), 401],
    ['cannot be read', async () => { throw new Error('store down'); }, 503],
  ])('a session that %s gets none, and the link is revoked', async (_label, read, status) => {
    const { answered, service } = await create(read);
    expect(answered.status).toBe(status);
    expect(JSON.stringify(answered.body)).not.toContain('made');
    expect(service.revokeLink).toHaveBeenCalledWith('lnk_1', { isSystem: true });
  });

  it('a link that cannot be revoked is a server fault, and is not answered', async () => {
    const { answered } = await create(async () => null, { revokeLink: async () => { throw new Error('not revoked'); } });
    expect(answered.status).toBe(500);
    expect(JSON.stringify(answered.body)).not.toContain('made');
  });

  it('an auth service that cannot be resolved leaves no link', async () => {
    const { answered, service } = await create(async () => live, { auth: async () => { throw new Error('auth failed to start'); } });
    expect(answered.status).toBeGreaterThanOrEqual(500);
    expect(service.createLink).not.toHaveBeenCalled();
  });

  it('a caller an API key admitted has no session to ask about', async () => {
    const { answered, getSession } = await create(async () => null, { credential: 'api_key' });
    expect(answered.status).toBe(201);
    expect(getSession).not.toHaveBeenCalled();
  });
});
