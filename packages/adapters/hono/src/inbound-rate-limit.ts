// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { Context, Hono } from 'hono';
import {
  type ObjectKernel,
  type InboundRateLimitBudget,
  type ClientAddressTrust,
  type RateLimitLogger,
  createKernelInboundRateLimitMiddleware,
  readTrustProxy,
} from '@objectstack/runtime';

/**
 * The inbound rate limit a `createHonoApp` door applies — the same lane the
 * main server installs from `server.security.rateLimit`, in the same shape as
 * `createDispatcherPlugin({ rateLimit })`.
 *
 * The rule: a budget handed to `createHonoApp` is applied on that door. The
 * dispatcher plugin's budget meters its kernel's own `http.server`; it does
 * not reach an app this package builds, so a host that serves its kernel
 * through `createHonoApp` hands the budget here.
 */
export interface ObjectStackHonoRateLimitOptions {
  /**
   * The budget, as `server.security.rateLimit` declares it:
   * `{ enabled, windowMs, maxRequests }`. `enabled: true` arms it; anything
   * else installs nothing. An armed budget the limiter cannot honour
   * (`maxRequests` or `windowMs` not greater than 0) makes `createHonoApp`
   * throw.
   */
  budget: InboundRateLimitBudget;
  /**
   * Whose forwarded headers to believe, as `server.trustProxy` declares it:
   * `{ networks: [...] }` naming the proxies. Unset, an anonymous caller is
   * keyed by the transport peer (`transportPeerAddress`), which a client
   * cannot choose. `true`, or a malformed trusted-network form, makes
   * `createHonoApp` throw, whether or not the budget is armed.
   */
  trustProxy?: ClientAddressTrust;
}

/** The remedy the one no-peer warning names on this door. */
const UNIDENTIFIED_CALLER_REMEDY =
  'by passing `transportPeerAddress` to `createHonoApp` with your runtime\'s peer reader '
  + '(the @objectstack/hono README maps each runtime to one)';

/**
 * The kernel's logger when it exposes one, else the console: the limiter says
 * at most two things, once each (no shared cache yet; no peer to key by).
 */
function limiterLogger(kernel: ObjectKernel): RateLimitLogger {
  const candidate = (kernel as unknown as { logger?: RateLimitLogger } | undefined)?.logger;
  if (candidate && typeof candidate.warn === 'function') return candidate;
  return {
    info: (message: string) => console.info(message),
    warn: (message: string) => console.warn(message),
  };
}

/**
 * Validate the option and build the limiter, or `null` when the option is
 * absent or its budget is not armed. It runs inside `createHonoApp`, so a bad
 * value refuses the app when it is created: `trustProxy` is read before the
 * budget is, so `true` or a malformed trusted-network form is refused even
 * when the budget is not armed, as `createDispatcherPlugin` refuses it.
 */
function buildLimiter(kernel: ObjectKernel, option: unknown) {
  if (option === undefined) return null;
  if (option === null || typeof option !== 'object') {
    throw new TypeError(
      '@objectstack/hono: createHonoApp option `rateLimit` must be an object ' +
        '`{ budget: { enabled, windowMs, maxRequests }, trustProxy? }`; ' +
        `received ${option === null ? 'null' : typeof option}. Omit it to install no rate limit.`,
    );
  }
  const { budget, trustProxy } = option as Partial<ObjectStackHonoRateLimitOptions>;
  if (budget === null || typeof budget !== 'object') {
    throw new TypeError(
      '@objectstack/hono: createHonoApp option `rateLimit.budget` is required: ' +
        '`{ enabled: true, windowMs, maxRequests }`, as `server.security.rateLimit` declares it. ' +
        'Omit `rateLimit` to install no rate limit.',
    );
  }
  // Before the budget's armed check, which returns null without reading it.
  readTrustProxy(trustProxy);
  return createKernelInboundRateLimitMiddleware(
    {
      getKernel: () => kernel,
      getService: <T>(name: string) => (kernel as unknown as { getService: (n: string) => T }).getService(name),
    } as Parameters<typeof createKernelInboundRateLimitMiddleware>[0],
    {
      budget,
      trustProxy,
      logger: limiterLogger(kernel),
      logPrefix: '[@objectstack/hono]',
      unidentifiedCallerRemedy: UNIDENTIFIED_CALLER_REMEDY,
    },
  );
}

/**
 * Install the inbound rate limit on `app`, for every request after the
 * middleware installed before it (body limit, noindex, credentialed-answer
 * cache, CORS) and before every route `createHonoApp` registers, `/auth/*`
 * included. So a `429` carries the CORS headers a browser needs to read it,
 * and a CORS preflight is answered before it could be counted. The limiter
 * itself never meters `OPTIONS`.
 *
 * Nothing is installed when `option` is absent or its budget is not armed.
 */
export function installInboundRateLimit(
  app: Hono,
  args: { kernel: ObjectKernel; option: unknown; readPeer: (c: Context) => string | undefined },
): void {
  const limiter = buildLimiter(args.kernel, args.option);
  if (!limiter) return;

  app.use('*', async (c, next) => {
    const headers: Record<string, string> = {};
    c.req.raw.headers.forEach((value, name) => { headers[name] = value; });
    const remoteAddress = args.readPeer(c);
    const req = {
      params: {},
      query: {},
      body: undefined,
      headers,
      method: c.req.method,
      path: c.req.path,
      ...(remoteAddress ? { remoteAddress } : {}),
    };

    let answered = false;
    let continued = false;
    let status = 200;
    let body: unknown;
    const outHeaders = new Headers();
    const res = {
      status(code: number) { status = code; return res; },
      header(name: string, value: string | string[]) {
        for (const v of Array.isArray(value) ? value : [value]) outHeaders.append(name, v);
        return res;
      },
      json(data: unknown) { answered = true; body = data; },
      send(data: unknown) { answered = true; body = data; },
    };

    await limiter(req as never, res as never, async () => { continued = true; });

    if (answered && !continued) {
      if (typeof body === 'string') return new Response(body, { status, headers: outHeaders });
      outHeaders.set('Content-Type', 'application/json');
      return new Response(JSON.stringify(body), { status, headers: outHeaders });
    }
    return next();
  });
}
