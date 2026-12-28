// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it, vi } from 'vitest';

import { admittingSessionAsk, isAdmittingSessionEndedError, keepWhileSessionHolds, storedSessionReadInput } from './admitting-session.js';
import { isAuthzStoreUnavailableError } from './authz-store-unavailable.js';

const LATER = new Date(Date.now() + 60_000);
const EARLIER = new Date(Date.now() - 1);
const headers = new Headers({ cookie: 'session=1' });

const ask = (answer: unknown) => {
  const getSession = vi.fn(async () => answer);
  return { getSession, holds: admittingSessionAsk({ authService: { api: { getSession } } as any, headers, userId: 'u1' }) };
};

describe('admittingSessionAsk', () => {
  it('asks for the session row itself', async () => {
    const { getSession, holds } = ask({ user: { id: 'u1' }, session: { userId: 'u1', expiresAt: LATER } });
    await expect(holds()).resolves.toBeUndefined();
    expect(getSession).toHaveBeenCalledWith(storedSessionReadInput(headers));
    expect(storedSessionReadInput(headers).query.disableCookieCache).toBe(true);
  });

  it.each([
    ['no session', null],
    ['another user', { user: { id: 'u2' }, session: { userId: 'u2', expiresAt: LATER } }],
    ['a session of another user than it names', { user: { id: 'u1' }, session: { userId: 'u2', expiresAt: LATER } }],
    ['an expired session', { user: { id: 'u1' }, session: { userId: 'u1', expiresAt: EARLIER } }],
  ])('%s: ended', async (_name, answer) => {
    await expect(ask(answer).holds()).rejects.toSatisfy(isAdmittingSessionEndedError);
  });

  it('no session, asked for a caller without an id: ended', async () => {
    const holds = admittingSessionAsk({ authService: { api: { getSession: async () => null } } as any, headers, userId: undefined as any });
    await expect(holds()).rejects.toSatisfy(isAdmittingSessionEndedError);
  });

  it('an auth service that offers no session read: ended', async () => {
    const holds = admittingSessionAsk({ authService: { api: {} }, headers, userId: 'u1' });
    await expect(holds()).rejects.toSatisfy(isAdmittingSessionEndedError);
  });

  it('a read that throws is an outage, not an answer', async () => {
    const cause = new Error('store down');
    const holds = admittingSessionAsk({ authService: { getApi: async () => { throw cause; } }, headers, userId: 'u1' });
    await expect(holds()).rejects.toSatisfy(isAuthzStoreUnavailableError);
  });

  it('no auth service: there is no session store to ask', async () => {
    await expect(admittingSessionAsk({ authService: undefined, headers, userId: 'u1' })()).resolves.toBeUndefined();
  });
});

describe('keepWhileSessionHolds', () => {
  it('keeps the row while the session holds, and when there is nothing to ask', async () => {
    const takeBack = vi.fn(async () => {});
    await keepWhileSessionHolds(async () => {}, takeBack);
    await keepWhileSessionHolds(undefined, takeBack);
    expect(takeBack).not.toHaveBeenCalled();
  });

  it('takes the row back before it refuses', async () => {
    const takeBack = vi.fn(async () => {});
    await expect(keepWhileSessionHolds(ask(null).holds, takeBack)).rejects.toSatisfy(isAdmittingSessionEndedError);
    expect(takeBack).toHaveBeenCalledTimes(1);
  });

  it('a row that cannot be taken back is that error, so nothing is handed out', async () => {
    await expect(keepWhileSessionHolds(ask(null).holds, async () => { throw new Error('not revoked'); })).rejects.toThrow('not revoked');
  });
});
