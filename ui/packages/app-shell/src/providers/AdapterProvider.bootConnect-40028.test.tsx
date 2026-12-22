// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40028 — the boot frame while the console's FIRST connection to
 * the server is out. Driven through the real `AdapterProvider` and the real
 * `ObjectStackAdapter` over a fake server whose discovery read is refused.
 *
 * objectstack#42717 — and while the environment is still waking: that first
 * connection is retried quietly for about a minute, by one loop, in both boot
 * frames (the route skeleton and `LoadingScreen`), before either says anything.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { I18nProvider } from '@object-ui/i18n';
// Loaded here so that no test's clock pays for it; the case that needs it imports it again, fresh.
import '@object-ui/i18n/locales';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** How the fake server treats a discovery read: refused, held until the reader gives up, a status, or answered. */
type Discovery = 'refused' | 'held' | 'up' | number;
const server = { discovery: 'refused' as Discovery, discoveryReads: 0, readsAt: [] as number[] };
let serverNo = 0;
let bootedAt = 0;

/** A request nothing answers: it ends only when the reader aborts it, or when the environment wakes. */
const held = new Set<() => void>();
function heldRequest(signal: AbortSignal | null | undefined): Promise<Response> {
  return new Promise((resolve, reject) => {
    const wake = () => resolve(json({ success: true, data: { name: 'fake', routes: {} } }));
    held.add(wake);
    signal?.addEventListener('abort', () => {
      held.delete(wake);
      reject(new DOMException('aborted', 'AbortError'));
    });
  });
}
/** The environment is awake: what it holds is answered, and so is everything after. */
function wakeServer() {
  server.discovery = 'up';
  held.forEach((wake) => wake());
  held.clear();
}

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/v1/discovery')) {
      server.discoveryReads++;
      server.readsAt.push(Date.now() - bootedAt);
      if (server.discovery === 'refused') throw new TypeError('Failed to fetch');
      if (server.discovery === 'held') return heldRequest(init?.signal);
      if (typeof server.discovery === 'number') return json({ success: false }, server.discovery);
      return json({ success: true, data: { name: 'fake', routes: {} } });
    }
    return json({ success: true, data: { records: [], total: 0 } });
  },
}));

beforeEach(() => {
  server.discovery = 'refused';
  server.discoveryReads = 0;
  server.readsAt = [];
  held.clear();
  // Discovery is cached per base URL once answered: a fresh origin per test.
  vi.stubEnv('VITE_SERVER_URL', `http://fake-40028-${serverNo++}.test`);
  vi.useFakeTimers();
  bootedAt = Date.now();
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
let ColdGate: ComponentType;

beforeEach(async () => {
  vi.resetModules();
  const provider = await import('./AdapterProvider');
  const { RouteMetadataSkeleton } = await import('../console/ConsoleBootShell.js');
  const { LoadingScreen } = await import('../chrome/LoadingScreen.js');
  AdapterProvider = provider.AdapterProvider;
  // What the console's readiness gate reads: the boot frame until an adapter is provided.
  Gate = function GateView() {
    const adapter = provider.useAdapter();
    return adapter ? <p data-testid="console-ready">ready</p> : <RouteMetadataSkeleton kind="grid" boot />;
  };
  // The same gate where the boot frame is the splash: a phone, a first `/home`.
  ColdGate = function ColdGateView() {
    const adapter = provider.useAdapter();
    return adapter ? <p data-testid="console-ready">ready</p> : <LoadingScreen />;
  };
});

function renderConsole(View: ComponentType = Gate) {
  return render(
    <AdapterProvider>
      <View />
    </AdapterProvider>,
  );
}

/** The error block of either boot frame. */
function errorBlock() {
  return screen.queryByText('Cannot connect to server');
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
    // Refused at once every time: tries at 0, 1, 3, 7, 15 s and every 8 s after, the last at 55 s.
    await advance(54_500);
    expect(screen.queryByTestId('route-load-failed')).toBeNull();
    await advance(500);
    expect(server.discoveryReads).toBe(10);
    expect(screen.getByTestId('route-load-failed')).toBeTruthy();
    expect(screen.queryByTestId('console-ready')).toBeNull();
  });

  it('Retry starts the first connection again without a page reload, and the console comes up', async () => {
    const reload = vi.fn();
    const realLocation = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...realLocation, reload } });
    try {
      renderConsole();
      await advance(60_000);
      expect(screen.getByTestId('route-load-failed')).toBeTruthy();

      wakeServer();
      await act(async () => { screen.getByTestId('route-load-failed-retry').click(); });
      await advance(1_000);
      expect(reload).not.toHaveBeenCalled();
      expect(server.discoveryReads).toBe(11);
      expect(screen.getByTestId('console-ready')).toBeTruthy();
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
    }
  });

  it('a Retry that fails again goes back through the retry window to the error state', async () => {
    renderConsole();
    await advance(60_000);
    await act(async () => { screen.getByTestId('route-load-failed-retry').click(); });
    await advance(12_000);
    expect(screen.getByTestId('route-slow-load-line').hasAttribute('data-retrying')).toBe(true);
    await advance(45_000);
    expect(server.discoveryReads).toBe(20);
    expect(screen.getByTestId('route-load-failed')).toBeTruthy();
  });
});

describe('the boot while the environment wakes (objectstack#42717)', () => {
  const frames: [string, () => ComponentType][] = [
    ['the route skeleton', () => Gate],
    ['the splash', () => ColdGate],
  ];

  describe.each(frames)('%s', (_name, view) => {
    it('discovery held for 40 s: no error is shown, and the console draws without a click once it answers', async () => {
      server.discovery = 'held';
      renderConsole(view());
      for (let at = 0; at < 40_000; at += 5_000) {
        await advance(5_000);
        expect(errorBlock(), `an error at ${at + 5_000} ms`).toBeNull();
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
      }
      wakeServer();
      await advance(500);
      expect(screen.getByTestId('console-ready')).toBeTruthy();
    });

    it('held past a minute: the error block states the real wait, and Retry starts a fresh minute', async () => {
      server.discovery = 'held';
      renderConsole(view());
      await advance(64_500);
      expect(errorBlock()).toBeNull();
      await advance(500);
      expect(errorBlock()).toBeTruthy();
      expect(screen.getByText('Waited 65 seconds, and the environment is still not answering.')).toBeTruthy();
      expect(server.readsAt).toEqual([0, 11_000, 23_000, 37_000, 55_000]);

      await act(async () => { screen.getByRole('button', { name: 'Retry' }).click(); });
      expect(errorBlock()).toBeNull();
      await advance(64_500);
      expect(errorBlock()).toBeNull();
      expect(server.discoveryReads).toBe(10);
      await advance(500);
      expect(errorBlock()).toBeTruthy();
    });

    it("writes the failure in the reader's language", async () => {
      vi.spyOn(navigator, 'language', 'get').mockReturnValue('zh-CN');
      // The frames were imported fresh: their pack registry holds `en` alone until this.
      const { registerBuiltInLocales, zh } = await import('@object-ui/i18n/locales');
      registerBuiltInLocales();
      server.discovery = 403;
      const View = view();
      render(
        <I18nProvider persistLanguage={false}>
          <AdapterProvider>
            <View />
          </AdapterProvider>
        </I18nProvider>,
      );
      await advance(500);
      expect(screen.getByText(zh.console.error.connectionFailed)).toBeTruthy();
      expect(screen.getByText('服务器拒绝了请求（HTTP 403）。')).toBeTruthy();
    });

    it('a 403 shows the error at once, after one request', async () => {
      server.discovery = 403;
      renderConsole(view());
      await advance(500);
      expect(errorBlock()).toBeTruthy();
      expect(screen.getByText('The server refused the request (HTTP 403).')).toBeTruthy();
      await advance(70_000);
      expect(server.discoveryReads).toBe(1);
    });
  });

  it('a 502, then a 200: the console draws and no error was shown', async () => {
    server.discovery = 502;
    renderConsole(ColdGate);
    await advance(500);
    expect(errorBlock()).toBeNull();
    wakeServer();
    await advance(1_000);
    expect(screen.getByTestId('console-ready')).toBeTruthy();
    expect(server.discoveryReads).toBe(2);
  });

  it.each([500, 503, 504])('a %d answer is retried like no answer, and the error says which it was', async (status) => {
    server.discovery = status;
    renderConsole(ColdGate);
    await advance(54_500);
    expect(errorBlock()).toBeNull();
    await advance(500);
    expect(
      screen.getByText(`Waited 55 seconds, and the environment is still not answering (HTTP ${status}).`),
    ).toBeTruthy();
  });

  it('runs one retry loop: 1, 2, 4, then every 8 s, and nothing after the minute', async () => {
    renderConsole(ColdGate);
    await advance(180_000);
    const seconds = (n: number) => n * 1_000;
    expect(server.readsAt).toEqual([0, 1, 3, 7, 15, 23, 31, 39, 47, 55].map(seconds));
  });

  it('an unmount stops the retries', async () => {
    const { unmount } = renderConsole(ColdGate);
    await advance(2_000);
    expect(server.discoveryReads).toBe(2);
    unmount();
    await advance(120_000);
    expect(server.discoveryReads).toBe(2);
  });
});
