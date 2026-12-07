// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40028 — the boot frame while the console's FIRST connection to
 * the server is out. Driven through the real `AdapterProvider` and the real
 * `ObjectStackAdapter` over a fake server whose discovery read is refused.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const server = { down: true, discoveryReads: 0 };
let serverNo = 0;

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/v1/discovery')) {
      server.discoveryReads++;
      if (server.down) throw new TypeError('Failed to fetch');
      return json({ success: true, data: { name: 'fake', routes: {} } });
    }
    return json({ success: true, data: { records: [], total: 0 } });
  },
}));

beforeEach(() => {
  server.down = true;
  server.discoveryReads = 0;
  // Discovery is cached per base URL once answered: a fresh origin per test.
  vi.stubEnv('VITE_SERVER_URL', `http://fake-40028-${serverNo++}.test`);
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** Advance fake time in small steps so the adapter's backoff timers and promises settle. */
async function advance(ms: number) {
  for (let left = ms; left > 0; left -= 500) {
    await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(500, left)); });
  }
}

/**
 * The real provider and boot skeleton, imported fresh after `vi.mock` so a
 * module cached by a sibling file in the same worker (`isolate: false`) can't
 * bring the unmocked auth fetch with it.
 */
let AdapterProvider: ComponentType<{ children: ReactNode }>;
let Gate: ComponentType;

beforeEach(async () => {
  vi.resetModules();
  const provider = await import('./AdapterProvider');
  const { RouteMetadataSkeleton } = await import('../console/ConsoleBootShell.js');
  AdapterProvider = provider.AdapterProvider;
  // What the console's readiness gate reads: the boot frame until an adapter is provided.
  Gate = function GateView() {
    const adapter = provider.useAdapter();
    return adapter ? <p data-testid="console-ready">ready</p> : <RouteMetadataSkeleton kind="grid" boot />;
  };
});

function renderConsole() {
  return render(
    <AdapterProvider>
      <Gate />
    </AdapterProvider>,
  );
}

describe('the boot frame when the first connection fails (objectstack#40028)', () => {
  it('says the retry wording during the real discovery retries', async () => {
    renderConsole();
    // Past the slow-load threshold the adapter is in its backoff (1+2+4 s, then 8 s).
    await advance(12_000);
    expect(server.discoveryReads).toBeGreaterThan(1);
    const line = screen.getByTestId('route-slow-load-line');
    expect(line.hasAttribute('data-retrying')).toBe(true);
    expect(screen.queryByTestId('route-load-failed')).toBeNull();
  });

  it('shows the error state with Retry once connect() has spent its retries', async () => {
    renderConsole();
    // 1 + 5 discovery attempts, backoff 1+2+4+8+16 s.
    await advance(40_000);
    expect(server.discoveryReads).toBe(6);
    expect(screen.getByTestId('route-load-failed')).toBeTruthy();
    expect(screen.queryByTestId('console-ready')).toBeNull();
  });

  it('Retry starts the first connection again without a page reload, and the console comes up', async () => {
    const reload = vi.fn();
    const realLocation = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...realLocation, reload } });
    try {
      renderConsole();
      await advance(40_000);
      expect(screen.getByTestId('route-load-failed')).toBeTruthy();

      server.down = false;
      await act(async () => { screen.getByTestId('route-load-failed-retry').click(); });
      await advance(1_000);
      expect(reload).not.toHaveBeenCalled();
      expect(server.discoveryReads).toBe(7);
      expect(screen.getByTestId('console-ready')).toBeTruthy();
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
    }
  });

  it('a Retry that fails again goes back through the retry window to the error state', async () => {
    renderConsole();
    await advance(40_000);
    await act(async () => { screen.getByTestId('route-load-failed-retry').click(); });
    await advance(12_000);
    expect(screen.getByTestId('route-slow-load-line').hasAttribute('data-retrying')).toBe(true);
    await advance(30_000);
    expect(server.discoveryReads).toBe(12);
    expect(screen.getByTestId('route-load-failed')).toBeTruthy();
  });
});
