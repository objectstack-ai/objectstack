/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48244 — where a page load goes when its session read is not
 * answered. Real `AuthProvider`, `AuthGuard` and client over one scripted wire.
 * Four outcomes stay apart: offline and a silent server stay in place; a refused
 * session and a visitor without one go to the sign-in page.
 */

import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AuthProvider } from '../AuthProvider';
import { AuthGuard } from '../AuthGuard';
import { useAuth } from '../useAuth';
import { createAuthClient, TokenStorage } from '../createAuthClient';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const noNetwork = async (): Promise<Response> => { throw new TypeError('Failed to fetch'); };
const live = async () =>
  json({ user: { id: 'u_1', name: 'Ada', email: 'ada@example.com' }, session: { id: 's', token: 'tok' } });

let answer: () => Promise<Response>;
let reads = 0;
const published = vi.fn();

function SignInPage() {
  const { isLoading } = useAuth();
  return <p>{isLoading ? 'Sign-in page, disabled' : 'Sign-in page'}</p>;
}

function Page() {
  const { signOut } = useAuth();
  return <button onClick={() => void signOut()}>The page</button>;
}

/** Shows the failure, with Retry, and asks again on `online`, as the console's `LoadingScreen` does. */
function Frame() {
  const { sessionReadFailure, retrySessionRead } = useAuth();
  useEffect(() => {
    if (!sessionReadFailure) return;
    window.addEventListener('online', retrySessionRead);
    return () => window.removeEventListener('online', retrySessionRead);
  }, [sessionReadFailure, retrySessionRead]);
  return <button onClick={retrySessionRead}>frame:{sessionReadFailure?.kind ?? 'loading'}</button>;
}

async function pass(ms = 0) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

async function open(withFrame = true) {
  const client = createAuthClient({
    baseURL: 'http://localhost/api/v1/auth',
    fetchFn: (async (input: RequestInfo | URL) => {
      if (!String(input instanceof Request ? input.url : input).includes('/get-session')) return json([]);
      reads += 1;
      return answer();
    }) as typeof fetch,
  });
  render(
    <AuthProvider authUrl="http://localhost/api/v1/auth" client={client} onAuthStateChange={published}>
      <AuthGuard fallback={<SignInPage />} loadingFallback={withFrame ? <Frame /> : undefined}><Page /></AuthGuard>
    </AuthProvider>,
  );
  await pass();
}

const network = (online: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
const shows = (text: string) => expect(document.body.textContent).toBe(text);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  TokenStorage.set('tok');
  reads = 0;
  published.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  TokenStorage.clear();
});

describe('a page load whose session read is not answered (objectstack#48244)', () => {
  it('offline: says so at once, stays past the minute, and opens by itself when the network is back', async () => {
    network(false);
    answer = noNetwork;
    await open();
    shows('frame:offline');
    await pass(120_000);
    shows('frame:offline');
    expect(TokenStorage.get()).toBe('tok');
    network(true);
    answer = live;
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await pass();
    shows('The page');
  });

  it('offline inside the minute: Retry asks at once, by the one read that is running', async () => {
    network(false);
    answer = noNetwork;
    await open();
    await pass(20_000);
    const before = reads;
    fireEvent.click(screen.getByRole('button'));
    await pass();
    expect(reads).toBe(before + 1);
    shows('frame:offline');
    answer = live;
    fireEvent.click(screen.getByRole('button'));
    await pass();
    shows('The page');
  });

  it('online and silent: waits the minute, then says so in place, and Retry waits again', async () => {
    network(true);
    answer = async () => json({}, 503);
    await open();
    await pass(50_000);
    shows('frame:loading');
    await pass(10_000);
    shows('frame:notAnswering');
    fireEvent.click(screen.getByRole('button'));
    await pass();
    shows('frame:loading');
    answer = live;
    await pass(1_000);
    shows('The page');
  });

  it('a refused session goes to the sign-in page, also after an offline wait', async () => {
    network(false);
    answer = noNetwork;
    await open();
    shows('frame:offline');
    network(true);
    answer = async () => json(null);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await pass();
    shows('Sign-in page');
    expect(TokenStorage.get()).toBeNull();
  });

  it('a visitor with no session goes to the sign-in page, offline too', async () => {
    TokenStorage.clear();
    network(false);
    answer = noNetwork;
    await open();
    shows('Sign-in page');
  });

  it('a guard with no loading frame keeps its fallback once the minute is over', async () => {
    network(true);
    answer = async () => json({}, 503);
    await open(false);
    await pass(60_000);
    shows('Sign-in page');
  });

  it('back online on the sign-in page: the form stays usable, and nothing is asked', async () => {
    network(false);
    answer = noNetwork;
    await open(false);
    await pass(60_000);
    shows('Sign-in page');
    const before = reads;
    network(true);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await pass(30_000);
    shows('Sign-in page');
    expect(reads).toBe(before);
  });

  it('tells a listener that the session had no answer, and that a refused one is a sign-out', async () => {
    network(false);
    answer = noNetwork;
    await open();
    await pass(120_000);
    expect(published).toHaveBeenLastCalledWith(
      expect.objectContaining({ isLoading: false, isAuthenticated: false, sessionReadFailure: { kind: 'offline' } }),
    );
    answer = async () => json(null);
    fireEvent.click(screen.getByRole('button'));
    await pass();
    expect(published).toHaveBeenLastCalledWith(
      expect.objectContaining({ isLoading: false, isAuthenticated: false, sessionReadFailure: null }),
    );
  });

  it('a sign-out after the page opened goes to the sign-in page, not back to the notice', async () => {
    network(false);
    answer = noNetwork;
    await open();
    await pass(120_000);
    answer = live;
    fireEvent.click(screen.getByRole('button'));
    await pass();
    shows('The page');
    answer = async () => json(null);
    fireEvent.click(screen.getByRole('button'));
    await pass(1_000);
    shows('Sign-in page');
  });
});
