// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it, vi } from 'vitest';
import {
  createChromiumDriver,
  isPrintEngineUnreachable,
  PrintEngineUnreachableError,
  PrintBrowserAddressRefusedError,
  STABLE_POLLS,
  type ChromiumLauncher,
  type ResponseHandle,
} from './chromium-driver.js';
import type { PrintSessionCookie } from './principal-session.js';

/**
 * The driver with an injected launcher — no browser, so this file runs on every
 * host. What a real Chromium cannot be made to do on demand is staged here: an
 * engine error that echoes the session cookie, and a browser that stalls.
 */

const COOKIE: PrintSessionCookie = {
  name: 'os.session_token',
  value: 'minted-cookie-value-9f2c.signature',
  path: '/',
  httpOnly: true,
  secure: false,
  sameSite: 'lax',
};
const URL_ = 'http://127.0.0.1:3000/_console/apps/showcase/invoice/record/inv_1';
const ENDPOINT_TOKEN = 'endpoint-token-7d1a';

/** A step that never settles: a stalled browser. */
const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

interface Stage {
  /** The answers the page's own requests get while it loads. */
  responses?: ResponseHandle[];
  ready?: () => Promise<undefined>;
  goto?: () => Promise<unknown>;
  newContext?: () => Promise<unknown>;
  pdf?: () => Promise<Buffer>;
  connect?: () => Promise<unknown>;
  contextClose?: () => Promise<void>;
  browserClose?: () => Promise<void>;
  serverClose?: () => Promise<void>;
}

function stagedLauncher(stage: Stage) {
  const closed = { context: 0, browser: 0, server: 0, killed: 0 };
  const listeners: Array<(response: ResponseHandle) => void> = [];
  const answer = (response: ResponseHandle) => listeners.forEach((listener) => listener(response));
  const page = {
    on: vi.fn((_event: 'response', listener: (response: ResponseHandle) => void) => void listeners.push(listener)),
    goto: vi.fn(async () => {
      stage.responses?.forEach(answer);
      return stage.goto?.();
    }),
    waitForFunction: vi.fn(stage.ready ?? (async () => undefined)),
    evaluate: vi.fn(async () => true),
    pdf: vi.fn(stage.pdf ?? (async () => Buffer.from('%PDF-1.4'))),
  };
  const context = {
    addCookies: vi.fn(async () => undefined),
    newPage: vi.fn(async () => page),
    close: vi.fn(async () => {
      closed.context++;
      if (stage.contextClose) await stage.contextClose();
    }),
  };
  const browser = {
    version: () => '141.0.0.0',
    newContext: vi.fn(stage.newContext ?? (async () => context)),
    close: vi.fn(async () => {
      closed.browser++;
      if (stage.browserClose) await stage.browserClose();
    }),
  };
  const server = {
    wsEndpoint: () => 'ws://127.0.0.1:40001/local-server',
    close: vi.fn(async () => {
      closed.server++;
      if (stage.serverClose) await stage.serverClose();
    }),
    kill: vi.fn(async () => {
      closed.killed++;
    }),
  };
  const launchServer = vi.fn(async (_options: Record<string, unknown>) => server);
  const launcher = {
    launchServer,
    connect: vi.fn(stage.connect ?? (async () => browser)),
    connectOverCDP: vi.fn(stage.connect ?? (async () => browser)),
  } as unknown as ChromiumLauncher;
  return { launcher: async () => launcher, closed, page, browser, launchServer };
}

async function refusalOf(p: Promise<unknown>): Promise<{ code?: unknown; status?: unknown; message: string }> {
  try {
    await p;
  } catch (err) {
    const e = err as { code?: unknown; status?: unknown; message: string };
    return { code: e.code, status: e.status, message: e.message };
  }
  throw new Error('expected a refusal, the call resolved');
}

describe('the local placement binds its control socket to loopback itself', () => {
  it('launchServer receives host 127.0.0.1 on the boot probe and on every render, never the library default', async () => {
    const { launcher, launchServer } = stagedLauncher({});
    const driver = createChromiumDriver({ placement: 'local', target: '/usr/bin/chromium', consoleUrl: 'x' }, launcher);
    await driver.probe(5_000);
    await driver.renderPdf({ url: URL_, cookie: COOKIE, timeoutMs: 5_000 });
    expect(launchServer.mock.calls.map(([options]) => options.host)).toEqual(['127.0.0.1', '127.0.0.1']);
  });
});

describe('the driver redacts the session cookie from an engine error', () => {
  it('an engine error carrying the cookie value answers INTERNAL_ERROR / 500 with it replaced by [redacted]', async () => {
    const { launcher, closed } = stagedLauncher({
      goto: async () => {
        throw new Error(`net::ERR_ABORTED loading ${URL_} with cookie ${COOKIE.name}=${COOKIE.value}`);
      },
    });
    const driver = createChromiumDriver({ placement: 'local', target: '/usr/bin/chromium', consoleUrl: 'x' }, launcher);
    const r = await refusalOf(driver.renderPdf({ url: URL_, cookie: COOKIE, timeoutMs: 5_000 }));
    expect([r.code, r.status]).toEqual(['INTERNAL_ERROR', 500]);
    expect(r.message).toContain('[redacted]');
    expect(r.message).not.toContain(COOKIE.value);
    expect(closed).toMatchObject({ context: 1, browser: 1, server: 1, killed: 0 });
  });

  it('a remote endpoint carrying a token is redacted from an engine error, and never named beyond scheme and host', async () => {
    const endpoint = `wss://browser.example.com/devtools?token=${ENDPOINT_TOKEN}`;
    const { launcher } = stagedLauncher({
      connect: async () => {
        throw new Error(`WebSocket error: ${endpoint} 403 Forbidden`);
      },
    });
    const driver = createChromiumDriver({ placement: 'remote', target: endpoint, consoleUrl: 'x' }, launcher);
    const r = await refusalOf(driver.renderPdf({ url: URL_, cookie: COOKIE, timeoutMs: 5_000 }));
    // The connection itself failed: the engine is unreachable, not the print broken.
    expect([r.code, r.status]).toEqual(['SERVICE_UNAVAILABLE', 503]);
    expect(r.message).toContain('wss://browser.example.com');
    expect(r.message).not.toContain(ENDPOINT_TOKEN);
  });
});

describe('a browser that cannot be opened is an unreachable engine; a failure after the open is the print\'s own', () => {
  const REMOTE = { placement: 'remote' as const, target: 'ws://chrome:9222/devtools/browser', consoleUrl: 'x' };
  const LOCAL = { placement: 'local' as const, target: '/usr/bin/chromium', consoleUrl: 'x' };
  const refused = (message: string) => async () => {
    throw new Error(message);
  };

  for (const [label, resolved, stage, launchFails] of [
    ['remote: the endpoint refuses the connection', REMOTE, { connect: refused('connect ECONNREFUSED 10.0.0.7:9222') }, false],
    ['remote: the handshake runs out of time', REMOTE, {
      connect: async () => {
        throw Object.assign(new Error('browserType.connectOverCDP: Timeout 5000ms exceeded.'), { name: 'TimeoutError' });
      },
    }, false],
    ['local: the executable cannot be launched', LOCAL, {}, true],
    ['local: the launched server cannot be connected to', LOCAL, { connect: refused('WebSocket error: socket hang up') }, false],
  ] as const) {
    it(`${label}: SERVICE_UNAVAILABLE / 503, typed as PrintEngineUnreachableError, nothing rendered`, async () => {
      const staged = stagedLauncher(stage);
      if (launchFails) staged.launchServer.mockRejectedValueOnce(new Error('spawn /usr/bin/chromium ENOENT'));
      const driver = createChromiumDriver(resolved, staged.launcher);
      let thrown: unknown;
      try {
        await driver.renderPdf({ url: URL_, cookie: COOKIE, timeoutMs: 5_000 });
      } catch (err) {
        thrown = err;
      }
      expect(isPrintEngineUnreachable(thrown)).toBe(true);
      const r = thrown as { code: unknown; status: unknown; message: string };
      expect([r.code, r.status]).toEqual(['SERVICE_UNAVAILABLE', 503]);
      expect(r.message).not.toContain(COOKIE.value);
      expect(staged.page.pdf).not.toHaveBeenCalled();
    });
  }

  it('the probe answers the same type when the browser cannot be opened', async () => {
    const { launcher } = stagedLauncher({ connect: refused('connect ECONNREFUSED 10.0.0.7:9222') });
    const driver = createChromiumDriver(REMOTE, launcher);
    await expect(driver.probe(5_000)).rejects.toBeInstanceOf(PrintEngineUnreachableError);
  });

  for (const [label, stage] of [
    ['the page does not load', { goto: refused('net::ERR_CONNECTION_REFUSED at the console') }],
    ['the PDF cannot be generated', { pdf: refused('Protocol error (Page.printToPDF): Printing failed') }],
  ] as const) {
    it(`${label} after the browser opened: INTERNAL_ERROR / 500, never the unreachable type`, async () => {
      const { launcher } = stagedLauncher(stage);
      const driver = createChromiumDriver(REMOTE, launcher);
      let thrown: unknown;
      try {
        await driver.renderPdf({ url: URL_, cookie: COOKIE, timeoutMs: 5_000 });
      } catch (err) {
        thrown = err;
      }
      expect(isPrintEngineUnreachable(thrown)).toBe(false);
      const r = thrown as { code: unknown; status: unknown };
      expect([r.code, r.status]).toEqual(['INTERNAL_ERROR', 500]);
    });
  }

  it('an open still pending when the render deadline passes answers TIMEOUT / 504, not unreachable', async () => {
    const { launcher } = stagedLauncher({ connect: () => never() });
    const driver = createChromiumDriver(REMOTE, launcher);
    const r = await refusalOf(driver.renderPdf({ url: URL_, cookie: COOKIE, timeoutMs: 200 }));
    expect([r.code, r.status]).toEqual(['TIMEOUT', 504]);
  });
});

describe('a browser the deployment refuses by address stops the render (#46351)', () => {
  const REMOTE = { placement: 'remote' as const, target: `wss://browser.example.com/x?token=${ENDPOINT_TOKEN}`, consoleUrl: 'x' };
  const REFUSAL = { success: false, error: { code: 'IP_NOT_ALLOWED', message: 'Sign-in is not allowed from your network.' } };
  const response = (over: Partial<{ url: string; status: number; json: () => Promise<unknown> }> = {}): ResponseHandle => ({
    url: () => over.url ?? 'http://127.0.0.1:3000/api/v1/auth/get-session',
    status: () => over.status ?? 403,
    json: over.json ?? (async () => REFUSAL),
  });

  it('403 IP_NOT_ALLOWED from the console answers SERVICE_UNAVAILABLE / 503 before the budget, and closes everything', async () => {
    const { launcher, closed, page } = stagedLauncher({ responses: [response()], ready: () => never() });
    const started = Date.now();
    let thrown: unknown;
    await createChromiumDriver(REMOTE, launcher)
      .renderPdf({ url: URL_, cookie: COOKIE, timeoutMs: 5_000 })
      .catch((err: unknown) => void (thrown = err));
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(thrown).toBeInstanceOf(PrintBrowserAddressRefusedError);
    // The browser answered: the service must not record the engine as down.
    expect(isPrintEngineUnreachable(thrown)).toBe(false);
    const r = thrown as { code: unknown; status: unknown; message: string };
    expect([r.code, r.status]).toEqual(['SERVICE_UNAVAILABLE', 503]);
    expect(r.message).toContain('allowed_ip_ranges');
    expect(r.message).not.toContain(ENDPOINT_TOKEN);
    expect(r.message).not.toContain(COOKIE.value);
    expect(page.pdf).not.toHaveBeenCalled();
    expect(closed).toMatchObject({ context: 1, browser: 1 });
  });

  for (const [label, other] of [
    ['another refusal code', response({ json: async () => ({ error: { code: 'PERMISSION_DENIED' } }) })],
    ['a body that is not JSON', response({ json: async () => Promise.reject(new Error('not JSON')) })],
    ['a JSON null body', response({ json: async () => null })],
    ['another origin', response({ url: 'https://elsewhere.example.com/api' })],
    ['a data URL', response({ url: 'data:text/plain,x' })],
    ['another status', response({ status: 200 })],
  ] as const) {
    it(`${label} does not stop the print`, async () => {
      const { launcher } = stagedLauncher({ responses: [other] });
      const pdf = await createChromiumDriver(REMOTE, launcher).renderPdf({ url: URL_, cookie: COOKIE, timeoutMs: 5_000 });
      expect(pdf.toString()).toContain('%PDF');
    });
  }
});

describe('one budget bounds the whole render', () => {
  for (const [step, stage] of [
    ['opening a context', { newContext: () => never() }],
    ['printing the PDF', { pdf: () => never<Buffer>() }],
  ] as const) {
    it(`a browser that stalls ${step} answers TIMEOUT / 504 within the budget, and what was opened is closed`, async () => {
      const { launcher, closed } = stagedLauncher(stage);
      const driver = createChromiumDriver({ placement: 'remote', target: 'ws://127.0.0.1:9222/x', consoleUrl: 'x' }, launcher);
      const started = Date.now();
      const r = await refusalOf(driver.renderPdf({ url: URL_, cookie: COOKIE, timeoutMs: 300 }));
      const elapsed = Date.now() - started;
      expect([r.code, r.status]).toEqual(['TIMEOUT', 504]);
      expect(elapsed).toBeGreaterThanOrEqual(290);
      expect(elapsed).toBeLessThan(2_000);
      expect(closed.browser).toBe(1);
      expect(r.message).not.toContain(COOKIE.value);
    });
  }
});

describe('the cleanup after the deadline is bounded, and nothing opened late is kept', () => {
  const GRACE = 100;

  it('remote: a context and a connection whose close never settles — the call still answers TIMEOUT within budget plus grace', async () => {
    const { launcher, closed } = stagedLauncher({
      pdf: () => never<Buffer>(),
      contextClose: () => never(),
      browserClose: () => never(),
    });
    const driver = createChromiumDriver({ placement: 'remote', target: 'ws://127.0.0.1:9222/x', consoleUrl: 'x' }, launcher, {
      closeGraceMs: GRACE,
    });
    const started = Date.now();
    const r = await refusalOf(driver.renderPdf({ url: URL_, cookie: COOKIE, timeoutMs: 300 }));
    const elapsed = Date.now() - started;
    expect([r.code, r.status]).toEqual(['TIMEOUT', 504]);
    expect(elapsed).toBeLessThan(300 + 2 * GRACE + 500);
    expect(closed).toMatchObject({ context: 1, browser: 1 });
  });

  it('local: a browser process whose close never settles is killed, and the call still answers within budget plus grace', async () => {
    const { launcher, closed } = stagedLauncher({
      pdf: () => never<Buffer>(),
      browserClose: () => never(),
      serverClose: () => never(),
    });
    const driver = createChromiumDriver({ placement: 'local', target: '/usr/bin/chromium', consoleUrl: 'x' }, launcher, {
      closeGraceMs: GRACE,
    });
    const started = Date.now();
    const r = await refusalOf(driver.renderPdf({ url: URL_, cookie: COOKIE, timeoutMs: 300 }));
    const elapsed = Date.now() - started;
    expect([r.code, r.status]).toEqual(['TIMEOUT', 504]);
    expect(elapsed).toBeLessThan(300 + 4 * GRACE + 500);
    expect(closed).toMatchObject({ server: 1, killed: 1 });
  });

  it('an open that settles after the deadline is closed by the abandoned render, and never given a context', async () => {
    let arrive!: () => void;
    const arrived = new Promise<void>((r) => (arrive = r));
    const ref: { browser?: unknown } = {};
    const { launcher, closed, browser } = stagedLauncher({ connect: () => arrived.then(() => ref.browser) });
    ref.browser = browser;
    const driver = createChromiumDriver({ placement: 'remote', target: 'ws://127.0.0.1:9222/x', consoleUrl: 'x' }, launcher, {
      closeGraceMs: GRACE,
    });
    const r = await refusalOf(driver.renderPdf({ url: URL_, cookie: COOKIE, timeoutMs: 200 }));
    expect([r.code, r.status]).toEqual(['TIMEOUT', 504]);
    expect(closed.browser).toBe(0);
    arrive();
    await new Promise((r2) => setTimeout(r2, 50));
    expect(closed.browser).toBe(1);
    expect(browser.newContext).not.toHaveBeenCalled();
  });
});

describe('the ready wait hands the page a function, never a string', () => {
  /**
   * playwright-core evaluates a string predicate with `eval` in the page on
   * EVERY poll, from a timer the page's CSP governs: under the console's
   * default `script-src` (no `'unsafe-eval'`) the second poll throws EvalError
   * and every print fails. CI has no Chromium for the render tests, so this is
   * the guard it runs.
   */
  async function readyWait() {
    const { launcher, page } = stagedLauncher({});
    const driver = createChromiumDriver({ placement: 'remote', target: 'ws://127.0.0.1:9222/x', consoleUrl: 'x' }, launcher);
    await driver.renderPdf({ url: URL_, cookie: COOKIE, timeoutMs: 5_000 });
    expect(page.waitForFunction).toHaveBeenCalledTimes(1);
    const [predicate, arg, options] = page.waitForFunction.mock.calls[0] as unknown as [unknown, unknown, { timeout: number; polling: number }];
    return { predicate, arg, options };
  }

  it('waitForFunction receives a function and the stable-poll count as its argument, polling every 100 ms within the budget', async () => {
    const { predicate, arg, options } = await readyWait();
    expect(typeof predicate).toBe('function');
    expect(arg).toBe(STABLE_POLLS);
    expect(options.polling).toBe(100);
    expect(options.timeout).toBeGreaterThan(0);
    expect(options.timeout).toBeLessThanOrEqual(5_000);
  });

  it('the function means what the wait meant: a data-print-page root AND an idle console, held for STABLE_POLLS polls in a row', async () => {
    const { predicate, arg } = await readyWait();
    const poll = predicate as (stablePolls: unknown) => boolean;
    const g = globalThis as unknown as Record<string, unknown>;
    const saved = { document: g.document, __objectui: g.__objectui, stable: g.__objectstackPrintStable };
    let root: unknown = null;
    g.document = { querySelector: (selector: string) => (selector === '[data-print-page]' ? root : null) };
    try {
      // No console yet, then a console that is idle before any print root exists.
      expect(poll(arg)).toBe(false);
      g.__objectui = { idle: true };
      expect(poll(arg)).toBe(false);
      // The root appears, but a request is in flight.
      root = {};
      g.__objectui = { idle: false };
      expect(poll(arg)).toBe(false);
      g.__objectui = { idle: true };
      const run = Array.from({ length: STABLE_POLLS }, () => poll(arg));
      expect(run).toEqual([...Array(STABLE_POLLS - 1).fill(false), true]);
      // A not-ready poll resets the run.
      g.__objectui = { idle: false };
      expect(poll(arg)).toBe(false);
      g.__objectui = { idle: true };
      expect(Array.from({ length: STABLE_POLLS }, () => poll(arg))[STABLE_POLLS - 1]).toBe(true);
      expect(poll(arg)).toBe(true);
    } finally {
      for (const [key, value] of [['document', saved.document], ['__objectui', saved.__objectui], ['__objectstackPrintStable', saved.stable]] as const) {
        if (value === undefined) delete g[key];
        else g[key] = value;
      }
    }
  });
});

describe('the remote browser token rides every connection as a bearer header', () => {
  const TOKEN = 'bearer-token-4e8b-do-not-echo';
  const REMOTE = 'wss://api.example.com/client/v4/accounts/acct/browser-run/devtools/browser';

  it('the probe and a render each send Authorization: Bearer on connectOverCDP', async () => {
    const { launcher } = stagedLauncher({});
    const staged = await launcher();
    const driver = createChromiumDriver({ placement: 'remote', target: REMOTE, consoleUrl: 'x', token: TOKEN }, launcher);
    await driver.probe(5_000);
    await driver.renderPdf({ url: URL_, cookie: COOKIE, timeoutMs: 5_000 });
    const calls = vi.mocked(staged.connectOverCDP).mock.calls;
    expect(calls).toHaveLength(2);
    for (const [endpoint, options] of calls) {
      expect(endpoint).toBe(REMOTE);
      expect(options.headers).toEqual({ Authorization: `Bearer ${TOKEN}` });
    }
  });

  it('without a token, the call is exactly connectOverCDP(endpoint, { timeout }) — no headers key', async () => {
    const { launcher } = stagedLauncher({});
    const staged = await launcher();
    const driver = createChromiumDriver({ placement: 'remote', target: REMOTE, consoleUrl: 'x' }, launcher);
    await driver.probe(5_000);
    await driver.renderPdf({ url: URL_, cookie: COOKIE, timeoutMs: 5_000 });
    const calls = vi.mocked(staged.connectOverCDP).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0]).toStrictEqual([REMOTE, { timeout: 5_000 }]);
    expect(Object.keys(calls[1][1])).toStrictEqual(['timeout']);
  });

  it('an engine error that quotes the token is redacted, on the probe and on a render', async () => {
    const { launcher } = stagedLauncher({
      connect: async () => {
        throw new Error(`WebSocket error: 401 Unauthorized for Authorization: Bearer ${TOKEN}`);
      },
    });
    const driver = createChromiumDriver({ placement: 'remote', target: REMOTE, consoleUrl: 'x', token: TOKEN }, launcher);

    const probed = await refusalOf(driver.probe(5_000));
    expect(probed.message).toContain('[redacted]');
    expect(probed.message).not.toContain(TOKEN);

    const rendered = await refusalOf(driver.renderPdf({ url: URL_, cookie: COOKIE, timeoutMs: 5_000 }));
    expect([rendered.code, rendered.status]).toEqual(['SERVICE_UNAVAILABLE', 503]);
    expect(rendered.message).toContain('[redacted]');
    expect(rendered.message).not.toContain(TOKEN);
  });
});
