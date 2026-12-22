// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42717 — `ConditionalAuthWrapper` over an environment that is
 * still waking: its discovery read is retried quietly for about a minute, and
 * the error block appears only once that is spent, or at once on a 4xx.
 *
 * Driven through the real shared discovery and a fake `fetch`, under fake time.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  AuthProvider: (props: { children?: ReactNode }) => <>{props.children}</>,
}));

import { ConditionalAuthWrapper } from './ConditionalAuthWrapper.js';

const DISCOVERY = { services: { auth: { enabled: true, status: 'available', handlerReady: true } } };

/** What the fake server does with a read: a status, or `held` until the reader gives up or the server wakes. */
let answer: 'held' | number = 'held';
let reads = 0;
let wake: (() => void) | undefined;
let serverNo = 0;

function respond(status: number): Response {
  return new Response(JSON.stringify(status === 200 ? { success: true, data: DISCOVERY } : {}), { status });
}

beforeEach(() => {
  answer = 'held';
  reads = 0;
  wake = undefined;
  // Discovery is cached per base URL once answered: a fresh origin per test.
  vi.stubEnv('VITE_SERVER_URL', `http://fake-42717-${serverNo++}.test`);
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    reads++;
    if (answer !== 'held') return respond(answer);
    return new Promise<Response>((resolve, reject) => {
      wake = () => resolve(respond(200));
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    });
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function advance(ms: number) {
  for (let left = ms; left > 0; left -= 500) {
    await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(500, left)); });
  }
}

function boot() {
  return render(<ConditionalAuthWrapper authUrl="/api/v1/auth"><p>app</p></ConditionalAuthWrapper>);
}
const errorBlock = () => screen.queryByText('Cannot connect to server');

describe('ConditionalAuthWrapper while the environment wakes (objectstack#42717)', () => {
  it('discovery held for 40 s: no error is shown, and the app draws without a click once it answers', async () => {
    boot();
    for (let at = 0; at < 40_000; at += 5_000) {
      await advance(5_000);
      expect(errorBlock(), `an error at ${at + 5_000} ms`).toBeNull();
    }
    act(() => wake?.());
    await advance(500);
    expect(screen.getByText('app')).toBeTruthy();
  });

  it('held past a minute: the error block states the real wait, and Retry starts a fresh minute', async () => {
    boot();
    await advance(64_500);
    expect(errorBlock()).toBeNull();
    await advance(500);
    expect(screen.getByText('Waited 65 seconds, and the environment is still not answering.')).toBeTruthy();
    expect(reads).toBe(5);

    await act(async () => { screen.getByRole('button', { name: 'Retry' }).click(); });
    await advance(64_500);
    expect(errorBlock()).toBeNull();
    await advance(500);
    expect(errorBlock()).toBeTruthy();
    expect(reads).toBe(10);
  });

  it('a 403 shows the error at once, after one request', async () => {
    answer = 403;
    boot();
    await advance(500);
    expect(screen.getByText('The server refused the request (HTTP 403).')).toBeTruthy();
    await advance(70_000);
    expect(reads).toBe(1);
  });

  it('a 502, then a 200: the app draws and no error was shown', async () => {
    answer = 502;
    boot();
    await advance(500);
    expect(errorBlock()).toBeNull();
    answer = 200;
    await advance(1_000);
    expect(screen.getByText('app')).toBeTruthy();
    expect(reads).toBe(2);
  });

  it('an unmount stops the retries', async () => {
    answer = 502;
    const { unmount } = boot();
    await advance(2_000);
    expect(reads).toBe(2);
    unmount();
    await advance(120_000);
    expect(reads).toBe(2);
  });
});
