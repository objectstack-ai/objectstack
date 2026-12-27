// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describeEndpoint, type PrintPlacement, type ResolvedPrintPlacement } from './config.js';
import type { RegisteredErrorCode, StandardErrorCode } from '@objectstack/spec/api';
import type { PrintLocale } from './caller-locale.js';
import type { PrintSessionCookie } from './principal-session.js';

/**
 * The print service's one engine: headless Chromium, driven through
 * `playwright-core` (pinned exact on this package only), in either placement
 * {@link ResolvedPrintPlacement} names.
 *
 *  - **local** — `chromium.launchServer({ executablePath, host: '127.0.0.1' })`
 *    and a connection to it, one browser process per render. Disposed by
 *    closing the connection and the server; a process whose close does not
 *    settle within {@link CLOSE_GRACE_MS} is killed. The server's control
 *    socket is bound to the IPv4 loopback address by THIS package
 *    ({@link LOCAL_CONTROL_HOST}), never left to playwright-core's default
 *    host: whoever reaches that socket and knows its path drives a browser
 *    signed in as the requesting user, so how far it reaches is decided here,
 *    where a version bump cannot change it without a diff. A host with no IPv4
 *    loopback address cannot open it, and the open fails; it is never bound
 *    anywhere else instead.
 *  - **remote** — `chromium.connectOverCDP(endpoint)`, one connection per
 *    render (and one for the probe). With a token configured, every such
 *    connection carries `Authorization: Bearer <token>`; without one, the
 *    call is exactly `connectOverCDP(endpoint, { timeout })`. The context this render opened is closed first, so its cookies
 *    leave the remote browser with it; then the connection is closed, which
 *    leaves the remote browser running. Each close waits at most
 *    {@link CLOSE_GRACE_MS}: playwright opens a CDP context with
 *    `disposeOnDetach`, so dropping the connection disposes the context even
 *    when the browser no longer answers its close.
 *
 * ## The budget, and what it bounds
 *
 * Every step of a render — open, the context, the cookie, the page, the load,
 * the ready wait, the fonts and the PDF — runs inside ONE deadline (the
 * caller's `timeoutMs`): a browser that stalls on any of them answers
 * `TIMEOUT` / `504` when the deadline passes. The cleanup that follows is
 * bounded too, by {@link CLOSE_GRACE_MS} per close, so the call returns within
 * the budget plus the grace periods even when the browser answers nothing
 * more. A browser that arrives after the deadline (an open that settled
 * late) is disposed by the abandoned render itself, never kept.
 *
 * ## A browser that cannot be opened is an unavailable engine, not a failed print
 *
 * When the open itself fails during a render — the remote endpoint refuses or
 * drops the connection, the local executable cannot be launched, or the open's
 * own handshake runs out of time — the render answers
 * {@link PrintEngineUnreachableError}: `SERVICE_UNAVAILABLE` / `503`, the
 * same answer as an engine that never answered its probe. The print service
 * reads that error by its type, never by its text, records the engine as
 * unavailable, and its re-probe brings it back once the browser answers
 * again. A failure after the browser is open (the page, the load, the PDF)
 * stays `INTERNAL_ERROR` / `500`; the render deadline stays `TIMEOUT` / `504`,
 * the open included: a deadline that passes while the open is still pending
 * is a timeout.
 *
 * ## A browser the sign-in address rules refuse stops at once
 *
 * The browser signs in with the caller's session but from its OWN address. A
 * deployment that limits sign-in by address (`auth.allowed_ip_ranges`) and
 * does not list that address answers the console's auth calls with
 * `403 IP_NOT_ALLOWED`, and the page can then never be ready. The render
 * watches for that answer from the console's origin and stops on it with
 * {@link PrintBrowserAddressRefusedError}, `SERVICE_UNAVAILABLE` / `503`: this
 * deployment cannot print to a file, and the console opens the browser's own
 * print. The browser itself answered, so the engine is not recorded as
 * unavailable.
 *
 * Both placements run the SAME render code after the browser is open — the
 * remote placement is not a second driver, only a second way to reach the one
 * engine.
 *
 * ## What a render waits for
 *
 * The console renders a record on the page bound to it. A page that declares
 * `print` stamps `data-print-page` on its root, and its stylesheet puts only
 * that page on paper (every rule sits inside `@media print`, which `page.pdf`
 * renders under). The console also mirrors its in-flight request count onto
 * `window.__objectui.idle` (ADR-0054 C5). A render prints once BOTH hold, and
 * have held for {@link STABLE_POLLS} polls in a row: `idle` is also true before
 * the first request leaves, so the marker alone or a single idle reading
 * could print a page whose blocks have not loaded yet. Then it waits for the
 * document's fonts, so a glyph is never printed from a fallback that a web
 * font was about to replace.
 *
 * ## The language and time zone
 *
 * The context is opened in the caller's language and time zone when the render
 * names them ({@link ChromiumRenderInput}), so `navigator.language`,
 * `Accept-Language` and `Intl` answer as the caller's own browser would. A
 * browser that refuses one still prints: the page is opened without it, and
 * the driver logs what it dropped.
 *
 * The PDF takes its sheet size and margins from the page's own `@page` rule
 * (`preferCSSPageSize`): the print declaration is mapped to CSS once, by the
 * console, and never a second time here.
 */

/**
 * What a render needs: the page to load, the session to load it as, the
 * language and time zone to load it in, and its time budget.
 */
export interface ChromiumRenderInput extends PrintLocale {
  /** The console URL of the record's print page. */
  url: string;
  /** The requesting user's short-lived session cookie. A secret: never logged. */
  cookie: PrintSessionCookie;
  /** The whole render's time budget, in milliseconds. */
  timeoutMs: number;
}

/** The engine, in one placement. */
export interface ChromiumDriver {
  readonly placement: PrintPlacement;
  /** Open the browser, read its version, close it. Throws {@link PrintEngineUnreachableError} when the engine cannot be reached. */
  probe(timeoutMs: number): Promise<{ version: string }>;
  /**
   * Render one page to PDF bytes. Throws an ADR-0112-shaped refusal: {@link PrintEngineUnreachableError}
   * (`503`) when the browser cannot be opened, {@link PrintBrowserAddressRefusedError} (`503`) when the
   * deployment's sign-in address rules refuse the browser, `TIMEOUT` (`504`) at the deadline, `INTERNAL_ERROR`
   * (`500`) for a failure after the browser is open.
   */
  renderPdf(input: ChromiumRenderInput): Promise<Buffer>;
}

/** How many consecutive ready polls a render waits for before it prints. */
export const STABLE_POLLS = 3;
/** The interval between ready polls, in milliseconds. */
const POLL_INTERVAL_MS = 100;

/** The subset of playwright-core's browser this driver uses. */
interface BrowserHandle {
  version(): string;
  newContext(options?: PrintLocale): Promise<ContextHandle>;
  close(): Promise<void>;
}
interface ContextHandle {
  addCookies(cookies: Array<Record<string, unknown>>): Promise<void>;
  newPage(): Promise<PageHandle>;
  close(): Promise<void>;
}
interface PageHandle {
  on(event: 'response', listener: (response: ResponseHandle) => void): unknown;
  goto(url: string, options: { waitUntil: 'load'; timeout: number }): Promise<unknown>;
  waitForFunction(fn: (stablePolls: number) => boolean, arg: number, options: { timeout: number; polling: number }): Promise<unknown>;
  evaluate(fn: string): Promise<unknown>;
  pdf(options: { preferCSSPageSize: boolean; printBackground: boolean }): Promise<Buffer>;
}
interface ResponseHandle {
  url(): string;
  status(): number;
  json(): Promise<unknown>;
}
/** The subset of playwright-core's browser server this driver uses (local placement). */
interface ServerHandle {
  wsEndpoint(): string;
  close(): Promise<void>;
  kill(): Promise<void>;
}
interface ChromiumLauncher {
  /** `host` is required here so the local placement can never open its control socket on the library's default host. */
  launchServer(options: { executablePath: string; headless: boolean; timeout: number; host: string }): Promise<ServerHandle>;
  connect(wsEndpoint: string, options: { timeout: number }): Promise<BrowserHandle>;
  /** `headers` rides the WebSocket upgrade request; it is passed only when a token is configured. */
  connectOverCDP(endpoint: string, options: { timeout: number; headers?: Record<string, string> }): Promise<BrowserHandle>;
}

/** How long each close in a cleanup may take before the driver stops waiting for it. */
export const CLOSE_GRACE_MS = 2_000;

/** The address the local placement binds its browser server's control socket to: IPv4 loopback, and only that. */
const LOCAL_CONTROL_HOST = '127.0.0.1';

/** Whether `promise` settles within `ms`; it is never awaited past that. */
async function settlesWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([promise.then(() => true, () => true), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** An open browser, and the bounded way to let go of it. */
interface OpenBrowser {
  browser: BrowserHandle;
  dispose(): Promise<void>;
}

/**
 * The ready predicate, run in the page on every poll. A function, never a
 * string, because of how playwright-core polls: it evaluates the predicate's
 * text with `eval` in the page. A string is evaluated again on every poll, from
 * a page timer, where the page's own CSP applies, so under the console's
 * default `script-src` (no `'unsafe-eval'`) the second poll throws EvalError
 * and every print fails. A function's text is evaluated once, inside the
 * DevTools call that starts the wait, which a page's CSP does not govern; each
 * poll then calls the function that evaluation produced.
 *
 * The page receives the function's text only, so it reads nothing from this
 * module's scope: the poll count arrives as its argument.
 */
function printReady(stablePolls: number): boolean {
  const page = globalThis as unknown as {
    document: { querySelector(selector: string): unknown };
    __objectui?: { idle?: unknown };
    __objectstackPrintStable?: number;
  };
  const ready = page.document.querySelector('[data-print-page]') !== null
    && page.__objectui !== undefined && page.__objectui.idle === true;
  page.__objectstackPrintStable = ready ? (page.__objectstackPrintStable || 0) + 1 : 0;
  return page.__objectstackPrintStable >= stablePolls;
}

/**
 * The context options to try, in order: everything asked for, then with one
 * value less, then none. A render that names neither has one attempt.
 */
function localeAttempts({ locale, timezoneId }: PrintLocale): PrintLocale[] {
  const attempts: PrintLocale[] = [];
  if (locale !== undefined && timezoneId !== undefined) attempts.push({ locale, timezoneId });
  if (locale !== undefined) attempts.push({ locale });
  if (timezoneId !== undefined) attempts.push({ timezoneId });
  return [...attempts, {}];
}

const FONTS_READY = `document.fonts.ready.then(() => true)`;

/**
 * An ADR-0112-shaped refusal: an `Error` carrying `code` and `status`. Its codes are from the standard catalog.
 */
function refusalError(code: StandardErrorCode | RegisteredErrorCode, status: number, message: string): Error {
  const err = new Error(message) as Error & { code: string; status: number };
  err.code = code;
  err.status = status;
  return err;
}

/** `SameSite` as playwright spells it. */
function sameSiteOf(value: PrintSessionCookie['sameSite']): 'Strict' | 'Lax' | 'None' | undefined {
  if (value === 'strict') return 'Strict';
  if (value === 'lax') return 'Lax';
  if (value === 'none') return 'None';
  return undefined;
}

/** The session cookie, scoped to the console's host unless the auth service gave it a domain of its own. */
function cookieFor(url: string, cookie: PrintSessionCookie): Record<string, unknown> {
  const sameSite = sameSiteOf(cookie.sameSite);
  return {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain ?? new URL(url).hostname,
    path: cookie.path,
    httpOnly: cookie.httpOnly,
    secure: cookie.secure,
    ...(sameSite ? { sameSite } : {}),
  };
}

/**
 * The browser could not be opened: the remote endpoint could not be connected
 * to, or the local executable could not be launched or connected to. An
 * ADR-0112-shaped `SERVICE_UNAVAILABLE` / `503`, whose message is redacted of
 * every secret the placement holds and names the engine only as
 * {@link PlaywrightChromiumDriver.where} does. Thrown by the probe and by a
 * render whose open fails; {@link isPrintEngineUnreachable} reads it.
 */
export class PrintEngineUnreachableError extends Error {
  readonly code = 'SERVICE_UNAVAILABLE' satisfies StandardErrorCode;
  readonly status = 503;

  constructor(message: string) {
    super(message);
    this.name = 'PrintEngineUnreachableError';
  }
}

/** Whether `err` is the driver's {@link PrintEngineUnreachableError}: the browser could not be opened. */
export function isPrintEngineUnreachable(err: unknown): err is PrintEngineUnreachableError {
  return err instanceof PrintEngineUnreachableError;
}

/**
 * The browser opened, and the deployment refused its address: the console's
 * auth calls answered `403 IP_NOT_ALLOWED`. An ADR-0112-shaped
 * `SERVICE_UNAVAILABLE` / `503`, distinct from {@link PrintEngineUnreachableError}
 * because the engine did answer.
 */
export class PrintBrowserAddressRefusedError extends Error {
  readonly code = 'SERVICE_UNAVAILABLE' satisfies StandardErrorCode;
  readonly status = 503;

  constructor(message: string) {
    super(message);
    this.name = 'PrintBrowserAddressRefusedError';
  }
}

/** The code the auth service refuses an address with (ADR-0069 D5). */
const ADDRESS_REFUSED_CODE = 'IP_NOT_ALLOWED' satisfies RegisteredErrorCode;

/** Whether `response` is the deployment at `origin` refusing the browser's address. A body that cannot be read is not. */
async function refusesAddress(response: ResponseHandle, origin: string): Promise<boolean> {
  if (response.status() !== 403 || new URL(response.url()).origin !== origin) return false;
  const body = (await response.json().catch(() => undefined)) as { error?: { code?: unknown } } | null | undefined;
  return body?.error?.code === ADDRESS_REFUSED_CODE;
}

function isTimeout(err: unknown): boolean {
  return (err as { name?: unknown } | null)?.name === 'TimeoutError';
}

/** A message with every secret this render held replaced, so an engine error can be passed on. */
function redact(message: string, secrets: readonly string[]): string {
  let out = message;
  for (const secret of secrets) {
    if (secret.length > 0) out = out.split(secret).join('[redacted]');
  }
  return out;
}

async function loadLauncher(): Promise<ChromiumLauncher> {
  const mod = (await import('playwright-core')) as unknown as { chromium: ChromiumLauncher };
  return mod.chromium;
}

class PlaywrightChromiumDriver implements ChromiumDriver {
  readonly placement: PrintPlacement;

  constructor(
    private readonly resolved: ResolvedPrintPlacement,
    private readonly launcher: () => Promise<ChromiumLauncher>,
    private readonly closeGraceMs: number,
    private readonly logger?: DriverLogger,
  ) {
    this.placement = resolved.placement;
  }

  /**
   * Every secret the placement holds: the target (a remote endpoint may carry
   * a token in its query) and the header token. An engine error is redacted
   * of each before it is passed on.
   */
  private placementSecrets(): string[] {
    return this.resolved.token !== undefined ? [this.resolved.target, this.resolved.token] : [this.resolved.target];
  }

  /** Where the engine is, as a log line may name it. */
  private where(): string {
    return this.placement === 'local'
      ? `the local executable ${this.resolved.target}`
      : `the remote endpoint ${describeEndpoint(this.resolved.target)}`;
  }

  private async open(timeoutMs: number): Promise<OpenBrowser> {
    const chromium = await this.launcher();
    const grace = this.closeGraceMs;
    if (this.placement === 'remote') {
      const { token } = this.resolved;
      const browser = await chromium.connectOverCDP(
        this.resolved.target,
        token !== undefined ? { timeout: timeoutMs, headers: { Authorization: `Bearer ${token}` } } : { timeout: timeoutMs },
      );
      return { browser, dispose: async () => void (await settlesWithin(browser.close(), grace)) };
    }
    const server = await chromium.launchServer({
      executablePath: this.resolved.target,
      headless: true,
      timeout: timeoutMs,
      host: LOCAL_CONTROL_HOST,
    });
    let browser: BrowserHandle;
    try {
      browser = await chromium.connect(server.wsEndpoint(), { timeout: timeoutMs });
    } catch (err) {
      if (!(await settlesWithin(server.close(), grace))) await settlesWithin(server.kill(), grace);
      throw err;
    }
    return {
      browser,
      dispose: async () => {
        await settlesWithin(browser.close(), grace);
        // The process this render launched: closed, or killed when the close
        // does not settle.
        if (!(await settlesWithin(server.close(), grace))) await settlesWithin(server.kill(), grace);
      },
    };
  }

  /** The open's own failure, as the engine being unreachable, redacted of the placement's secrets. */
  private unreachable(err: unknown): PrintEngineUnreachableError {
    return new PrintEngineUnreachableError(
      `Chromium could not be reached at ${this.where()}: ${redact(String((err as Error)?.message ?? err), this.placementSecrets())}`,
    );
  }

  async probe(timeoutMs: number): Promise<{ version: string }> {
    let opened: OpenBrowser;
    try {
      opened = await this.open(timeoutMs);
    } catch (err) {
      throw this.unreachable(err);
    }
    try {
      return { version: opened.browser.version() };
    } finally {
      await opened.dispose();
    }
  }

  async renderPdf(input: ChromiumRenderInput): Promise<Buffer> {
    const secrets = [...this.placementSecrets(), input.cookie.value];
    const started = Date.now();
    const remaining = (): number => Math.max(1, input.timeoutMs - (Date.now() - started));
    const grace = this.closeGraceMs;
    const held: { opened?: OpenBrowser; context?: ContextHandle } = {};
    let abandoned = false;
    /** Let go of everything this render holds, each close bounded. */
    const release = async (): Promise<void> => {
      const { opened, context } = held;
      held.opened = undefined;
      held.context = undefined;
      // The context first: on the remote placement it holds the session cookie
      // inside a browser this process does not own.
      if (context) await settlesWithin(context.close(), grace);
      if (opened) await opened.dispose();
    };
    /** After a step settles: an abandoned render releases what it just got, and stops. */
    const stillWanted = async (): Promise<void> => {
      if (abandoned) {
        await release();
        throw Object.assign(new Error('the render was abandoned at its deadline'), { name: 'TimeoutError' });
      }
    };
    let refuseAddress: (err: Error) => void = () => undefined;
    const addressRefused = new Promise<never>((_, reject) => {
      refuseAddress = reject;
    });
    // Settled only by a refusal; one that lands after the render ended is nobody's.
    addressRefused.catch(() => undefined);
    const origin = new URL(input.url).origin;
    const watchAddress = async (response: ResponseHandle): Promise<void> => {
      if (!(await refusesAddress(response, origin))) return;
      refuseAddress(
        new PrintBrowserAddressRefusedError(
          `The print browser at ${this.where()} was refused by this deployment's sign-in address rules ` +
            '(403 IP_NOT_ALLOWED): it signs in from its own address, which the allowed IP ranges (the ' +
            '`allowed_ip_ranges` setting) do not include.',
        ),
      );
    };
    const render = (async (): Promise<Buffer> => {
      try {
        held.opened = await this.open(remaining());
      } catch (err) {
        // The open itself failed: the engine cannot be reached, whatever the
        // render would have done next. Its own handshake timeout included —
        // only the render deadline below answers TIMEOUT.
        throw this.unreachable(err);
      }
      await stillWanted();
      const { browser } = held.opened;
      /** One context, signed in, with its page open. The browser refuses a language or zone it does not know in here. */
      const openPage = async (options: PrintLocale): Promise<PageHandle> => {
        const context = await browser.newContext(options);
        held.context = context;
        await stillWanted();
        await context.addCookies([cookieFor(input.url, input.cookie)]);
        return context.newPage();
      };
      const attempts = localeAttempts(input);
      let page: PageHandle | undefined;
      let refused: unknown;
      for (const options of attempts) {
        try {
          page = await openPage(options);
        } catch (err) {
          await stillWanted();
          if (isTimeout(err)) throw err;
          refused ??= err;
          const context = held.context;
          held.context = undefined;
          if (context) await settlesWithin(context.close(), grace);
          await stillWanted();
          continue;
        }
        if (refused !== undefined) {
          const dropped = (['locale', 'timezoneId'] as const).filter((k) => input[k] !== undefined && options[k] === undefined);
          this.logger?.warn(
            `[print] the browser refused ${dropped.map((k) => `${k} ${JSON.stringify(input[k])}`).join(' and ')}, so the ` +
              `page is printed in the browser's own: ${redact(String((refused as Error)?.message ?? refused), secrets)}`,
          );
        }
        break;
      }
      if (!page) throw refused;
      page.on('response', (response) => void watchAddress(response));
      await page.goto(input.url, { waitUntil: 'load', timeout: remaining() });
      await page.waitForFunction(printReady, STABLE_POLLS, { timeout: remaining(), polling: POLL_INTERVAL_MS });
      await page.evaluate(FONTS_READY);
      return page.pdf({ preferCSSPageSize: true, printBackground: true });
    })();
    // Once the deadline answers, a late rejection of the abandoned render is
    // expected: it is the abandoned render releasing what it opened late.
    render.catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(Object.assign(new Error('the render budget ran out'), { name: 'TimeoutError' })),
        input.timeoutMs,
      );
    });
    try {
      return await Promise.race([render, deadline, addressRefused]);
    } catch (err) {
      if (isPrintEngineUnreachable(err) || err instanceof PrintBrowserAddressRefusedError) throw err;
      if (isTimeout(err)) {
        throw refusalError(
          'TIMEOUT',
          504,
          `The print page did not finish rendering within ${Math.round(input.timeoutMs / 1000)} s at ${input.url}: ` +
            'the console never showed a print page for the record (a root carrying data-print-page, with no request ' +
            'in flight), or the browser stalled. Check that the console is served at that URL and reachable from the ' +
            'browser.',
        );
      }
      throw refusalError(
        'INTERNAL_ERROR',
        500,
        `The print engine failed at ${this.where()}: ${redact(String((err as Error)?.message ?? err), secrets)}`,
      );
    } finally {
      clearTimeout(timer);
      abandoned = true;
      await release();
    }
  }
}

/** Where the driver says it dropped a language or time zone the browser refused. */
interface DriverLogger {
  warn(message: string): void;
}

/**
 * The driver for a resolved placement. `launcher` and `options.closeGraceMs`
 * exist for tests that stage a browser; a deployment passes only the logger.
 */
export function createChromiumDriver(
  resolved: ResolvedPrintPlacement,
  launcher: () => Promise<ChromiumLauncher> = loadLauncher,
  options: { closeGraceMs?: number; logger?: DriverLogger } = {},
): ChromiumDriver {
  return new PlaywrightChromiumDriver(resolved, launcher, options.closeGraceMs ?? CLOSE_GRACE_MS, options.logger);
}

export type { ChromiumLauncher, BrowserHandle, ContextHandle, PageHandle, ResponseHandle, ServerHandle };
