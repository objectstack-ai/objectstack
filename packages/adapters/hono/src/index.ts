// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { Hono } from 'hono';
import type { Context } from 'hono';
import { cors } from 'hono/cors';
import { parseBody } from 'hono/utils/body';
import {
  type ObjectKernel,
  HttpDispatcher,
  HttpDispatcherResult,
} from '@objectstack/runtime';
import {
  readEnvWithDeprecation,
  looksLikeInternalErrorLeak,
  INTERNAL_ERROR_MESSAGE,
  resolveThrownHttpError,
  answerVariesByLanguage,
  applyRetryAfter,
  LOCALIZED_ANSWER_VARY,
} from '@objectstack/types';

/**
 * Re-export the `Hono` type from the copy of `hono` this adapter owns.
 *
 * Downstream apps (e.g. the cloud control plane) only need the `Hono` TYPE to
 * annotate the app returned by {@link createHonoApp}. Importing it from here —
 * rather than adding their own `hono` dependency — guarantees there is exactly
 * ONE `hono` across the framework boundary, so the app's type matches without
 * any version-pinning / pnpm.overrides alignment dance. `hono` stays a normal
 * runtime dependency of THIS package, so standalone `os start` is unaffected.
 */
export type { Hono } from 'hono';

/**
 * Minimal structural interface matching KernelManager from @objectstack/service-cloud.
 * Declared locally to avoid a circular build dependency.
 */
export type KernelManager = any;

/**
 * Opaque reference to an EnvironmentDriverRegistry from @objectstack/service-cloud.
 * Declared locally to avoid a circular build dependency. Pass an instance
 * of DefaultEnvironmentDriverRegistry from @objectstack/service-cloud at runtime.
 */
export type EnvironmentDriverRegistry = any;
import {
  resolveCorsAdmission,
  DEFAULT_CORS_ALLOW_HEADERS,
  DEFAULT_CORS_EXPOSE_HEADERS,
  declaredEnvelopeForThrow,
  installApiNoindex,
  installCredentialedAnswerCache,
  installRequestBodyLimit,
  installRequestId,
  requestBodyGuardOf,
  requestBodyTooLargeAnswer,
  resolveMaxRequestBodyBytes,
  RequestBodyTooLarge,
} from '@objectstack/plugin-hono-server';
import { carryTransportPeer, hostTransportPeerReader, type TransportPeerAddressReader } from './transport-peer.js';
import { installInboundRateLimit, type ObjectStackHonoRateLimitOptions } from './inbound-rate-limit.js';

export type { TransportPeerAddressReader } from './transport-peer.js';
export type { ObjectStackHonoRateLimitOptions } from './inbound-rate-limit.js';

export interface ObjectStackHonoCorsOptions {
  /** Enable or disable CORS. Defaults to true. */
  enabled?: boolean;
  /**
   * The origins admitted to cross-origin requests: exact origins and wildcard
   * patterns (`https://*.example.com`), as an array or one comma-separated
   * string. Wins over `OS_CORS_ORIGIN` (or legacy `CORS_ORIGIN`).
   *
   * No default list. With neither set, no cross-origin caller is admitted. A
   * loopback origin (`localhost`, `127.0.0.1`, `[::1]`, any port) is admitted
   * beside the list, or without one, on a development boot only
   * (`NODE_ENV=development`).
   *
   * `'*'`, or a pattern whose host part is the bare `*` (`https://*`), is
   * refused by {@link createHonoApp} while credentials are on; it is served
   * with credentials off. The rule is `@objectstack/plugin-hono-server`'s
   * `resolveCorsAdmission`, the one `HonoServerPlugin` reads.
   */
  origin?: string | string[];
  /** Allowed methods. */
  methods?: string[];
  /** Allow credentials (cookies, authorization headers). Defaults to `OS_CORS_CREDENTIALS !== 'false'`, i.e. on. */
  credentials?: boolean;
  /** Preflight cache max-age in seconds. */
  maxAge?: number;
  /** Allowed headers. */
  allowHeaders?: string[];
  /** Exposed headers. */
  exposeHeaders?: string[];
}

export interface ObjectStackHonoOptions {
  kernel: ObjectKernel;
  prefix?: string;
  /** CORS configuration. Set to `false` to disable entirely. */
  cors?: ObjectStackHonoCorsOptions | false;
  /**
   * The request-body limit, in bytes: `@objectstack/plugin-hono-server`'s
   * rule (`src/body-limit.ts`), on this door too. A body over it is not read
   * past the limit and is answered `413 PAYLOAD_TOO_LARGE`; a declared length
   * over it is not read at all, by this adapter or by a domain or auth service
   * the request is forwarded to.
   *
   * Unset, the limit is `OS_HTTP_MAX_BODY_BYTES`, else 10 MiB. A value that is
   * not a positive whole number of bytes makes `createHonoApp` throw.
   * @default 10485760
   */
  maxRequestBodyBytes?: number;
  /**
   * How this runtime reports the connecting peer's address for a request.
   *
   * Unset, the peer is the Node socket `@hono/node-server` exposes on
   * `c.env.incoming`, read as before. A host on a runtime without a Node
   * socket (Bun, Deno, Cloudflare Workers, Vercel and other edge runtimes)
   * supplies the transport peer here, in code: typically
   * `(c) => getConnInfo(c).remote.address` with its runtime's Hono helper (the
   * README maps each runtime to one). Stack metadata never names it.
   *
   * Supplied, it is the only source of the peer on every request this app
   * hands on with one, the default socket read included. An answer that is
   * not a non-empty string, or a throw, is "no peer". A value that is not a
   * function makes `createHonoApp` throw.
   */
  transportPeerAddress?: TransportPeerAddressReader;
  /**
   * The inbound rate limit on this door: the same limiter, in the same shape,
   * as the main server's `server.security.rateLimit`
   * (`createDispatcherPlugin({ rateLimit })`). A budget given only to the
   * dispatcher plugin does not reach this app; a host serving its kernel
   * through `createHonoApp` hands the budget here.
   *
   * Unset, or `budget.enabled` not `true`, nothing is installed. Armed, a
   * caller over budget is answered `429 RATE_LIMIT_EXCEEDED` with
   * `Retry-After`, before every route this app registers (`/auth/*`
   * included) and after CORS, so the answer carries the CORS headers;
   * `OPTIONS` is never metered. A signed-in caller is keyed by principal,
   * an anonymous one by the peer `transportPeerAddress` reports (forwarded
   * headers only under `trustProxy`); with no peer, anonymous callers share
   * one bucket and the app warns once. Counts live in the kernel `cache`
   * service when one is registered, else per process (per isolate on a
   * serverless runtime). An armed budget it cannot honour, or a `trustProxy`
   * that is `true` or a malformed trusted-network form whether or not the
   * budget is armed, makes `createHonoApp` throw.
   */
  rateLimit?: ObjectStackHonoRateLimitOptions;
  /**
   * @deprecated RETIRED (ADR-0006 Phase 5) — ignored. Multi-tenant routing is
   * owned by the host's `KernelResolver` (registered as the
   * `kernel-resolver` kernel service); the dispatcher picks it up there.
   */
  kernelManager?: KernelManager;
  /**
   * @deprecated RETIRED (ADR-0006 Phase 5) — ignored. Environment resolution
   * is owned by the host's `KernelResolver` (`kernel-resolver` service).
   */
  envRegistry?: EnvironmentDriverRegistry;
}

/**
 * The transport's peer address for a Hono context, when the runtime exposes
 * one — read as `@objectstack/plugin-hono-server`'s adapter reads it
 * (`@hono/node-server` puts the Node `IncomingMessage` on `c.env.incoming`).
 * A runtime that exposes nothing yields `undefined`, never a fabricated value.
 */
function readTransportPeerAddress(c: any): string | undefined {
  try {
    const incoming = c?.env?.incoming;
    const address = incoming?.socket?.remoteAddress ?? incoming?.connection?.remoteAddress;
    return typeof address === 'string' && address.length > 0 ? address : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Auth service interface with handleRequest method
 */
interface AuthService {
  /**
   * `transport` is what the transport knows about the request that a Fetch
   * `Request` does not carry — its peer address (`IHttpRequest.remoteAddress`).
   * `AuthPlugin`'s `AuthManager` reads it (its mount-layer checks and the
   * client-address trust rule judge by it); an implementation that declares
   * one parameter ignores it.
   */
  handleRequest(request: Request, transport?: { remoteAddress?: string }): Promise<Response>;
  /**
   * Does the auth service's OWN router serve this path? (#15928)
   *
   * Optional on purpose: this is a structural interface over whatever the
   * kernel registered as the `auth` service, and an implementation predating
   * the method must keep working. `AuthPlugin`'s `AuthManager` implements it
   * (#15417 / PR #15918) by asking better-auth's live `auth.api` — the same
   * seam the route ledger's conformance test and the `/admin/` dogfood sweep
   * read. It answers on better-auth's endpoint-path spelling derived from the
   * AUTH SERVICE's configured `basePath`, not from this adapter's `prefix`,
   * so a deployment whose two disagree gets `false` for everything — the
   * yielding, pre-#15928 answer, which is the safe direction.
   *
   * [#16025] That disagreement is what the mount itself now avoids: it is
   * derived from the same `basePath` (see `resolveAuthMount`), so on every
   * service that answers `getBasePath` the request this predicate is asked
   * about is already under the base it answers on.
   */
  ownsRoute?(request: Request): Promise<boolean>;
  /**
   * Where does this service's OWN router serve, i.e. what did it configure as
   * its `basePath`? (#16025)
   *
   * Optional for the same reason `ownsRoute` is: this is a structural
   * interface over whatever the kernel registered as `auth`, and an
   * implementation predating the accessor must keep working. `AuthPlugin`'s
   * `AuthManager` implements it, returning the very string it hands
   * better-auth. A service that does not answer leaves the mount where it was
   * before this card — see `resolveAuthMount`.
   */
  getBasePath?(): string;
}

/**
 * The auth service's configured `basePath`, read at app-construction time, or
 * `undefined` when there is nothing to read. (#16025)
 *
 * ## Why the SYNC accessor
 *
 * `createHonoApp` is synchronous and returns a mounted `Hono`, so the mount
 * path has to be decided before any request exists. `kernel.getService` is the
 * synchronous registry lookup; measured on a real boot it returns the very
 * same `AuthManager` instance `getServiceAsync` resolves. It throws for a
 * FACTORY-registered service that has not been instantiated ("is async - use
 * await") exactly as it throws for a service nobody registered — both are
 * "cannot read it here", and both land on the pre-#16025 mount rather than on
 * a guess.
 *
 * ⛔ Every non-string, every throw and every empty answer is `undefined`. This
 * function can only ever MOVE the mount onto an answer the auth service gave;
 * it can never invent one.
 */
function readAuthBasePath(kernel: ObjectKernel): string | undefined {
  let service: AuthService | null | undefined;
  try {
    const getService = (kernel as any)?.getService;
    if (typeof getService !== 'function') return undefined;
    service = getService.call(kernel, 'auth') as AuthService | null | undefined;
  } catch {
    return undefined;
  }
  if (!service || typeof service.getBasePath !== 'function') return undefined;
  let raw: unknown;
  try {
    raw = service.getBasePath();
  } catch {
    return undefined;
  }
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '/') return undefined;
  const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const normalised = withSlash.replace(/\/+$/, '');
  return normalised === '' ? undefined : normalised;
}

/** Is `path` the namespace `prefix` names, or something inside it? */
function isUnderPrefix(path: string, prefix: string): boolean {
  const base = prefix.replace(/\/+$/, '');
  if (base === '') return true;
  return path === base || path.startsWith(`${base}/`);
}

/**
 * The fixes the refusal offers, each one CHECKED against the same predicate the
 * refusal itself uses — because a `Fix:` line that does not fix is a false
 * sentence in shipped code, and the first spelling of this message carried two.
 *
 * Two directions, and the caller picks:
 *
 *   A — move the app UP to the namespace the base already sits in. Offered only
 *       when that parent is a USABLE prefix. The parent of a single-segment base
 *       such as `/auth` is `''`, which `createHonoApp` coerces straight back to
 *       `/api` (`options.prefix || '/api'`), and the `'/'` that reads as its
 *       equivalent mounts every OTHER route of the app under `//` — measured
 *       404 for everything. Suggesting either is advice that does not work, and
 *       `'/'` is exactly what the first spelling suggested.
 *   B — move better-auth DOWN under the prefix the caller asked for. Always
 *       available, but only with a prefix carrying a LEADING SLASH: a base path
 *       is normalised to start with one and `isUnderPrefix` compares the two as
 *       written, so NO base path can sit inside a prefix spelled `api/v1`. The
 *       first spelling suggested `new AuthPlugin({ basePath: 'api/v1/auth' })`
 *       for exactly that prefix, and it refuses again.
 *
 * ⛔ This changes what the refusal SAYS, never which compositions it refuses.
 */
function authMountFixes(basePath: string, prefix: string): string[] {
  const fixes: string[] = [];

  const parent = basePath.split('/').slice(0, -1).join('/');
  if (parent !== '' && isUnderPrefix(basePath, parent)) {
    fixes.push(`pass a prefix the base path sits under (createHonoApp({ kernel, prefix: '${parent}' }))`);
  }

  const rooted = (prefix.startsWith('/') ? prefix : `/${prefix}`).replace(/\/+$/, '');
  const candidate = `${rooted}/auth`;
  if (isUnderPrefix(candidate, rooted)) {
    fixes.push(
      prefix.startsWith('/')
        ? `configure the auth service to serve under this prefix (new AuthPlugin({ basePath: '${candidate}' }))`
        : `spell the prefix with a leading slash and configure the auth service under it ` +
          `(createHonoApp({ kernel, prefix: '${rooted}' }) with new AuthPlugin({ basePath: '${candidate}' })) — ` +
          `a base path always starts with '/', so it can never sit inside a prefix that does not`,
    );
  }

  return fixes;
}

/**
 * Where the `/auth/*` mount goes, and the boot refusal that guards it (#16025).
 *
 * ## B — the mount FOLLOWS THE AUTH SERVICE
 *
 * Maintainer ruling of 2026-09-06 (director batch #54), options A + B. The
 * mount is derived from the auth service's own `basePath`, not from this
 * adapter's `prefix`, because the two defaults do not compose and the failure
 * was invisible. Measured on a real boot through this adapter, before the fix,
 * with the documented embed `createHonoApp({ kernel })`:
 *
 *     POST /api/auth/sign-in/email  (valid shape, wrong password)  ->  200 {}
 *     GET  /api/auth/get-session                                   ->  200 {}
 *     POST /api/auth/sign-up/email                                 ->  200 {}
 *
 * — while the same boot answered the auth service directly at its own base:
 *
 *     POST /api/v1/auth/delete-user  ->  401 {"message":"Unauthorized","code":"UNAUTHORIZED"}
 *
 * A failed sign-in answering `200 {}` is the silent-success shape: a client
 * reading `res.ok` sends the user into an authenticated view with no session.
 * ⛔ Neither default moves — options C and D were rejected in the same ruling.
 *
 * ## A — and a MISALIGNED prefix refuses out loud
 *
 * Following the auth service makes the two line up by construction whenever
 * the base sits inside the namespace the host asked for, which is true of both
 * defaults (`/api/v1/auth` is under `/api`). It does NOT when a caller passes
 * a `prefix` the base is outside of: the auth surface would then be served
 * outside the namespace the host mounted, and `${prefix}/auth/*` would be
 * answered by the terminal dispatcher catch-all — the `200 {}` above. That is
 * the one combination this function refuses, naming both values, because the
 * ruling's floor is that no combination may fail silently.
 *
 * ⚠️ Residual, recorded rather than implied: an auth service that does not
 * answer `getBasePath` keeps the pre-#16025 mount and buys no refusal, because
 * nothing here can tell an aligned custom service from a misaligned one. That
 * is the behaviour before this change, not a new one.
 */
function resolveAuthMount(kernel: ObjectKernel, prefix: string): string {
  const basePath = readAuthBasePath(kernel);
  if (basePath === undefined) return `${prefix}/auth`;
  if (!isUnderPrefix(basePath, prefix)) {
    throw new Error(
      `[@objectstack/hono] createHonoApp cannot mount the auth surface: the auth service serves ` +
        `better-auth under basePath "${basePath}", which is not inside this app's prefix "${prefix}". ` +
        `Mounting it anyway would put auth outside the namespace this app was given, and every request to ` +
        `"${prefix}/auth/*" would be answered by the dispatcher catch-all instead — a 200 with an empty body, ` +
        `which reads as success on a failed sign-in. Fix — ` +
        `${authMountFixes(basePath, prefix).join('; or ')}.`,
    );
  }
  return basePath;
}

/**
 * Middleware mode for existing Hono apps
 */
export function objectStackMiddleware(kernel: ObjectKernel) {
  return async (c: any, next: any) => {
    c.set('objectStack', kernel);
    await next();
  };
}

/**
 * The body this adapter hands the dispatcher: read by its declared media type,
 * by `@objectstack/plugin-hono-server`'s rule, or REFUSED when read (#24042);
 * never invented, and never read off the request it forwards (#22576).
 *
 * ## Why the raw request must stay readable
 *
 * The dispatcher receives two things for a body-carrying request: the parsed
 * `body` argument, which the domains read, and `{ request: c.req.raw }`, which
 * a domain that forwards the request reads. Both used to come out of one
 * `c.req.json()` — and that call CONSUMES `c.req.raw`, whatever the
 * `Content-Type`. Measured through `createHonoApp`: at dispatch,
 * `context.request.bodyUsed` was `true` and `request.clone().text()` threw, so
 * a forwarding domain received a request with nothing in it. Two bridges need
 * exactly that body — the ADR-0043 action page, whose `token` rides in a FORM
 * body (the `/approvals/act` domain), and the inbound automation hooks, which
 * verify an HMAC over the sender's exact JSON bytes — and a spaced JSON body
 * re-serialised from the parsed value is not those bytes.
 *
 * So whatever is parsed is parsed from a CLONE: `clone()` tees the body,
 * `c.req.raw` keeps the other branch unread, and a domain that forwards the
 * request gets every byte the client sent, for every `Content-Type`. One case
 * cannot be read from a clone: a body something upstream already consumed
 * through `c.req` — Hono's body cache then holds the only copy, and it is read
 * from that cache (`c.req.text()`, `c.req.parseBody()`), as
 * `plugin-hono-server` reads it.
 *
 * ⚠️ The cost is the tee: until the request is released, the unread branch
 * holds the body's bytes, so a JSON or form body is buffered twice instead of
 * once for the life of the request. These are API bodies the old path already
 * buffered whole; nothing here streams. A body of any other media type is not
 * read here at all.
 *
 * ## What a reading answers: `plugin-hono-server`'s rule (#24042)
 *
 * One rule on both Hono transports. It is `readRequestBody` in
 * `@objectstack/plugin-hono-server` (`src/request-body.ts`), module-private
 * there and mirrored here, media type by media type:
 *
 * - **Declared JSON** (`Content-Type` includes `application/json`, matched
 *   case-insensitively): read as text and parsed. Empty or whitespace-only is
 *   `{}` (the REST data doors document an empty body as an empty query). A
 *   body that does not parse, or cannot be read, is refused (#23914).
 * - **A form** (`multipart/form-data`, `application/x-www-form-urlencoded`):
 *   parsed by Hono's own `parseBody`, the function `c.req.parseBody()` runs on
 *   the other door. A form that does not parse is refused.
 * - **Any other media type, or none**: nothing is read. When the request
 *   declares a body by its framing headers ({@link declaresBody}), it is
 *   refused; when it declares none, it is `{}`.
 *
 * The content-type-blind parse this replaces read a JSON body sent as
 * `text/plain` as JSON, and handed `{}` for every other body that did not
 * declare JSON, a form included. `{}` reached the data domain as an empty
 * query, so a garbled body that did not declare JSON read the whole table on
 * this door, while `plugin-hono-server` refused it. The wire contract names
 * `Content-Type: application/json` as required
 * (`content/docs/api/wire-format.mdx`); parsing `text/plain` as JSON is a
 * second dialect, so it is refused, not parsed.
 *
 * ## A body that cannot be read is refused BY ITS READER (#23914)
 *
 * …and is never `{}`. The code that READS the parsed body refuses it, nothing
 * earlier. `@objectstack/plugin-hono-server` does that with its `req.body`
 * accessor; here the body is a `dispatch()` argument, so the value handed on
 * for every refusal above is {@link refusedOnRead}'s: any read of it — a
 * property, `in`, its keys, a spread, `JSON.stringify` — throws
 * {@link RequestBodyRefusal} (a declared `400` with the registered code
 * `INVALID_REQUEST`) and records that it was read. Both arms that call this
 * then answer that refusal, through `thrownJson` as the ADR-0112 envelope,
 * whatever the domain made of the throw — the same override
 * `plugin-hono-server` applies — and only then.
 *
 * Why on read and not before `dispatch()`. A domain that forwards the request
 * reads its own bytes from it and never reads `body`: `/webhooks/redeliver`
 * and the inbound automation hooks answer a body that is not JSON with their
 * own refusal, after their own sign-in or signature check, and the
 * `/approvals/act` form `POST` reads its form from the request. Refusing
 * before `dispatch()` pre-empted them at this door only (measured:
 * `/webhooks/redeliver` then answered this adapter's message where the
 * self-hosted mount answers the member's, and an anonymous caller got `400`
 * where the mount says `401`). `dispatch()` itself never reads `body` (its
 * gates read headers and the path), so the gates still run first, as they do
 * ahead of a route handler on `plugin-hono-server`. No list of routes is kept
 * here: whether a domain reads the body is answered by the domain reading it.
 *
 * ## A body over the request-body limit
 *
 * `createHonoApp` installs `@objectstack/plugin-hono-server`'s limit
 * (`src/body-limit.ts`) ahead of every route, so this reading, the auth
 * service and every domain the request is forwarded to read through it. A
 * declared length over the limit is not read here: the body handed on refuses
 * with `413 PAYLOAD_TOO_LARGE` when read. A body with no declared length is
 * read up to the limit, and a read the guard stopped is refused as too large.
 *
 * `@objectstack/plugin-hono-server` answers the same body with the same
 * `status`, `code` and `message` (`hono-body-refusal.test.ts` drives both
 * doors over one table).
 */
async function readDispatchBody(c: Context): Promise<DispatchBody> {
  const lowered = (c.req.header('content-type') ?? '').toLowerCase();
  const raw = c.req.raw;

  // The request-body limit (`@objectstack/plugin-hono-server`'s
  // `src/body-limit.ts`): a declared length over it is never read, and a read
  // the guard stopped past it is refused as too large, not as unreadable.
  const guard = requestBodyGuardOf(c);
  if (guard?.declaredOverLimit) return refusedOnRead(new RequestBodyTooLarge(guard.limit));
  const tooLargeOr = (refusal: RequestBodyRefusal): DispatchBody =>
    refusedOnRead(guard?.tripped() ? new RequestBodyTooLarge(guard.limit) : refusal);

  if (lowered.includes('application/json')) {
    let text: string;
    try {
      text = raw.bodyUsed ? await c.req.text() : await raw.clone().text();
    } catch {
      return tooLargeOr(new RequestBodyRefusal(UNREADABLE_BODY_MESSAGE));
    }
    if (text.trim() === '') return readable({});
    try {
      return readable(JSON.parse(text));
    } catch {
      return refusedOnRead(new RequestBodyRefusal(MALFORMED_JSON_BODY_MESSAGE));
    }
  }

  const mediaType = lowered.split(';')[0]!.trim();
  if (mediaType === 'multipart/form-data' || mediaType === 'application/x-www-form-urlencoded') {
    try {
      return readable(raw.bodyUsed ? await c.req.parseBody() : await parseBody(raw.clone()));
    } catch {
      return tooLargeOr(new RequestBodyRefusal(malformedFormMessage(mediaType)));
    }
  }

  // Not read: a domain that wants these bytes reads them off the request.
  return declaresBody(c)
    ? refusedOnRead(new RequestBodyRefusal(unreadMediaTypeMessage(mediaType)))
    : readable({});
}

/** What {@link readDispatchBody} hands an arm: the `body` argument, and whether a refused body was read. */
interface DispatchBody {
  /** The `body` argument for `dispatch()` / `handleAuth()`. */
  readonly value: any;
  /** The refusal, once something READ a body this adapter could not parse; `undefined` otherwise. */
  readonly refusalRead: () => RequestBodyRefusal | RequestBodyTooLarge | undefined;
}

const readable = (value: any): DispatchBody => ({ value, refusalRead: () => undefined });

/**
 * [#23914] A `body` argument whose every READ throws `refusal` and is recorded:
 * property reads, `in`, key enumeration (and so a spread, `Object.keys`,
 * `JSON.stringify`), descriptor and prototype lookups, and writes. Holding it
 * is not a read: `typeof` is `'object'`, `Array.isArray` is `false`, and
 * passing it along, comparing it or testing it with `??` touch nothing.
 */
function refusedOnRead(refusal: RequestBodyRefusal | RequestBodyTooLarge): DispatchBody {
  let read = false;
  const refuse = (): never => {
    read = true;
    throw refusal;
  };
  const value = new Proxy(Object.create(null), {
    get: refuse,
    has: refuse,
    ownKeys: refuse,
    getOwnPropertyDescriptor: refuse,
    getPrototypeOf: refuse,
    set: refuse,
    defineProperty: refuse,
    deleteProperty: refuse,
  });
  return { value, refusalRead: () => (read ? refusal : undefined) };
}

/**
 * [#23914] The refusal a read of {@link refusedOnRead}'s body throws: a DECLARED ADR-0112
 * throw (`status` and the registered `INVALID_REQUEST`), so `thrownJson`
 * renders it through `declaredEnvelopeForThrow`. Module-private, like its twin
 * in `@objectstack/plugin-hono-server` (`src/request-body.ts`); the messages
 * below and {@link declaresBody} are the twin's, word for word, and a test
 * holds the two doors' answers equal (`hono-body-refusal.test.ts`).
 */
class RequestBodyRefusal extends Error {
  readonly status = 400;
  readonly code = 'INVALID_REQUEST';

  constructor(message: string) {
    super(message);
    this.name = 'RequestBodyRefusal';
  }
}

/** The refusal tail every message ends with: what the transport did NOT do. */
const NOT_EMPTY = 'It was refused rather than read as an empty body';

const MALFORMED_JSON_BODY_MESSAGE =
  `The request body could not be parsed as JSON (it was sent as application/json). ${NOT_EMPTY}: `
  + 'send a well-formed JSON document, or no body at all.';

const UNREADABLE_BODY_MESSAGE = `The request body could not be read. ${NOT_EMPTY}.`;

/** [#24042] A media type as the client spelled it, echoed only when it is a plain token pair. */
function namedMediaType(mediaType: string): string {
  if (mediaType === '') return 'with no Content-Type';
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/.test(mediaType)
    ? `as ${mediaType}`
    : 'with an unrecognised Content-Type';
}

function malformedFormMessage(mediaType: string): string {
  return `The request body could not be parsed as form data (it was sent ${namedMediaType(mediaType)}). ${NOT_EMPTY}.`;
}

function unreadMediaTypeMessage(mediaType: string): string {
  return `The request body was sent ${namedMediaType(mediaType)}, which this server does not read into a `
    + `request body. ${NOT_EMPTY}: send it as application/json.`;
}

/**
 * [#24042] Whether the request carries a body, by RFC 9112 §6.3: a `Content-Length`
 * that is not `0`, or a `Transfer-Encoding`. Reading the bytes to find out would
 * buffer a body this adapter never reads, and `Request.body` cannot answer:
 * `@hono/node-server` hands every non-GET/HEAD request a stream, an empty one
 * included. An in-process `Request` built without those headers is therefore
 * read as having no body — on both doors.
 */
function declaresBody(c: Context): boolean {
  const length = c.req.header('content-length');
  if (length !== undefined && length.trim() !== '') return Number(length) !== 0;
  return c.req.header('transfer-encoding') !== undefined;
}

/**
 * The query the catch-all hands `dispatch()`: a REPEATED name as an array, a
 * single-valued one as a plain string (#23214).
 *
 * The twin is `readQuery` in `@objectstack/plugin-hono-server`
 * (`src/adapter.ts`), which every `plugin-hono-server` route reads its query
 * through. It is mirrored here, not imported: it is module-private there, and
 * that package's `exports` has only `.`. Keep the two in step.
 *
 * The catch-all used to copy `URLSearchParams.forEach` into an object, so a
 * repeated name arrived as its LAST value: `?package=a&package=b` reached a
 * dispatcher domain as `'b'`. Every arity rule the dispatcher declares
 * (`repeatedQueryParamMessage`, answered `400` through `plugin-hono-server`
 * and the node reference adapter) was unreachable on a `createHonoApp` host,
 * and the request was answered with one of the two values the caller sent.
 * The cli-lane ruling on #6878 decided the direction for every adapter: the
 * handler must be able to SEE the ambiguity in order to refuse it.
 *
 * ⚠️ The normalisation is NOT optional. `c.req.queries()` returns an array
 * for EVERY key, single-valued ones included (measured on hono 4.13:
 * `?a=1&a=2&b=3` gives `{ a: ['1', '2'], b: ['3'] }`), so a bare swap would
 * turn every single-value read point in the dispatcher into an array.
 *
 * Built with `Object.fromEntries`, never dynamic property writes: the keys
 * come straight off the wire, and `fromEntries` creates own data properties
 * only, so `?__proto__=x` is an own key named `__proto__` and no prototype is
 * touched. The old `queryParams[key] = val` write silently dropped that name.
 */
function readDispatchQuery(c: Context): Record<string, string | string[]> {
  const all: Record<string, string[]> = c.req.queries() ?? {};
  return Object.fromEntries(
    Object.entries(all).map(([key, values]) => [
      key,
      values.length > 1 ? values : values[0],
    ]),
  ) as Record<string, string | string[]>;
}

/**
 * [#24245] The verb the catch-all hands `dispatch()`, and the one the auth
 * arm's `/auth/config` branch compares: the request's own, except that a
 * `HEAD` goes as `GET`.
 *
 * Hono answers a `HEAD` from the `GET` route: it routes the request as `GET`
 * and returns that answer's status and headers with no body. `c.req.method`
 * still reads `HEAD`, though, and the dispatcher decides a verb by comparing it
 * with `'GET'` (a domain's `methods`, its branches, the discovery root). So the
 * catch-all handed `dispatch()` a verb nothing serves, and a `HEAD` was not
 * answered as its `GET`. Measured through `app.request`, `GET` vs `HEAD`:
 * `/mcp/skill` `200` vs `405` with `Allow: GET`; `/health`, `/ready` and the
 * scoped root `/environments/:id` `200` vs `404 ROUTE_NOT_FOUND`; signed in,
 * `/analytics/meta` `200` vs `404`, `/ai/agents` `200` vs `501`; anonymous,
 * `/share-links/:token/resolve` (public) `501` vs `401`; with an auth service,
 * `/auth/config` `200` vs `404`.
 *
 * The standalone server hands `dispatch()` `GET` for the same request: both
 * `IHttpServer` transports route a `HEAD` to the `GET` handler (the
 * conformance suite pins "answers HEAD from GET routes without a body"), and
 * the dispatcher plugin's `GET` mounts pass a literal `'GET'`. This door now
 * does the same, so every domain answers `HEAD` exactly as it answers `GET`: a
 * path that serves no `GET` answers its `405` and `Allow`, an anonymous caller
 * gets the anonymous `GET` answer.
 *
 * Only the verb moves. `{ request: c.req.raw }` stays the client's `HEAD`
 * request, as the standalone mounts hand theirs, so a domain that forwards
 * the request (the `/mcp` transport, the `/approvals/act` member) sees the
 * method that was sent. The body is dropped by Hono's `HEAD` handling.
 */
function dispatchedMethod(method: string): string {
  return method === 'HEAD' ? 'GET' : method;
}

/**
 * Creates a full-featured Hono app with all ObjectStack route dispatchers.
 *
 * Only routes that need framework-specific handling (auth service,
 * discovery wrapper) are registered explicitly.
 * All other routes (meta, data, packages, analytics, automation, i18n, ui,
 * openapi, custom endpoints, and any future routes) are handled by a
 * catch-all that delegates to `HttpDispatcher.dispatch()`.
 *
 * This means new routes added to `HttpDispatcher` automatically work in
 * every adapter without any adapter-side code changes.
 *
 * @example
 * ```ts
 * import { createHonoApp } from '@objectstack/hono';
 * const app = createHonoApp({ kernel });
 * export default app;
 * ```
 */
export function createHonoApp(options: ObjectStackHonoOptions): Hono {
  const app = new Hono();
  // The request-body limit, first: every reader of a request body below (this
  // adapter's own `readDispatchBody`, the auth service and every domain the
  // request is forwarded to) reads through it. Resolved now, so a bad value
  // refuses the app instead of serving it with no bound.
  const maxRequestBodyBytes = resolveMaxRequestBodyBytes(options.maxRequestBodyBytes);
  // The one reader of the transport peer for every request below: the host's,
  // when it supplied one, else the Node socket. Resolved now, so a bad value
  // refuses the app instead of serving it.
  const readPeer = hostTransportPeerReader(options.transportPeerAddress) ?? readTransportPeerAddress;
  // Every request has one id and every answer carries it, the same lane
  // `HonoHttpServer` installs, so both doors send the same headers.
  installRequestId(app);
  installRequestBodyLimit(app, () => maxRequestBodyBytes);
  // Every `/api/` answer tells search engines not to index it, the same lane
  // `HonoHttpServer` installs, so both doors send the same headers.
  installApiNoindex(app);
  const prefix = options.prefix || '/api';
  // An answer under the API prefix to a credentialed request is private to the
  // caller (`Cache-Control: private, no-store`, `Vary` on the credential), the
  // same lane `HonoHttpServer` installs. Before CORS, so CORS's `Vary: Origin`
  // is merged rather than replaced.
  installCredentialedAnswerCache(app, { prefix });
  // [#16025] Where `/auth/*` is mounted, and the boot refusal that guards it.
  // Computed BEFORE any route is registered so a misaligned composition never
  // gets a half-built app: see `resolveAuthMount` for the ruling and the
  // measurement.
  const authMount = resolveAuthMount(options.kernel, prefix);
  // ADR-0006 Phase 5: env resolution + multi-kernel routing belong to the
  // host's KernelResolver (the dispatcher resolves the `kernel-resolver`
  // service itself). The legacy envRegistry/kernelManager options are
  // accepted-but-ignored for source compatibility.
  const dispatcher = new HttpDispatcher(options.kernel);

  // ─── CORS Middleware ──────────────────────────────────────────────────────
  // Enabled by default. Controlled via options.cors or environment variables:
  //   OS_CORS_ENABLED     – "false" to disable (default: true)
  //   OS_CORS_ORIGIN      – comma-separated origins (default: none)
  //   OS_CORS_CREDENTIALS – "false" to disallow credentials (default: true)
  //   OS_CORS_MAX_AGE     – preflight cache seconds (default: 86400)
  // (legacy CORS_* names still honoured with a deprecation warning)
  //
  // What it ADMITS is `resolveCorsAdmission` from `@objectstack/plugin-hono-server`
  // — the rule `HonoServerPlugin` reads — so one configuration gets one answer at
  // both doors (`docs/HARDENING.md` § CORS): a list admits exactly that list, no
  // list admits no cross-origin caller, a loopback origin is admitted on a
  // development boot only, and an entry that admits every host (`'*'`,
  // `https://*`) while credentials are on is refused HERE, when the app is
  // created. Its answer is always a matcher function, which is also what keeps
  // wildcard patterns working: Hono's `cors()` matches strings exactly.
  const corsDisabledByEnv = readEnvWithDeprecation('OS_CORS_ENABLED', 'CORS_ENABLED', { silent: true }) === 'false';
  if (options.cors !== false && !corsDisabledByEnv) {
    const corsOpts = typeof options.cors === 'object' ? options.cors : {};
    const enabled = corsOpts.enabled ?? true;

    if (enabled) {
      const admission = resolveCorsAdmission({
        door: { name: '@objectstack/hono', originsOption: 'cors.origin' },
        origins: corsOpts.origin,
        credentials: corsOpts.credentials,
      });
      const maxAgeEnv = readEnvWithDeprecation('OS_CORS_MAX_AGE', 'CORS_MAX_AGE', { silent: true });
      const maxAge = corsOpts.maxAge ?? (maxAgeEnv ? parseInt(maxAgeEnv, 10) : 86400);

      // Both CORS defaults are imported from `@objectstack/plugin-hono-server`,
      // which this package already depends on (#3786). The three Hono-based CORS
      // sites used to carry their own copies under "keep in sync" comments — this
      // one included, right down to a duplicate of the rationale below.
      //
      // `set-auth-token` is the load-bearing one to understand: without it in the
      // exposed set, browsers strip the header from every response, the client
      // never sees its rotated session token, and cross-origin sessions silently
      // break even though preflight and the request both succeed.
      const exposeHeaders = Array.from(new Set([
        ...DEFAULT_CORS_EXPOSE_HEADERS,
        ...(corsOpts.exposeHeaders ?? []),
      ]));

      app.use('*', cors({
        origin: admission.origin,
        allowMethods: corsOpts.methods || ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'],
        allowHeaders: corsOpts.allowHeaders || [...DEFAULT_CORS_ALLOW_HEADERS],
        exposeHeaders,
        credentials: admission.credentials,
        maxAge,
      }));
    }
  }

  // The inbound rate limit, after CORS (a 429 carries its headers) and before
  // every route below, `/auth/*` included. Absent or not armed: nothing.
  installInboundRateLimit(app, { kernel: options.kernel, option: options.rateLimit, readPeer });

  /**
   * This mount's shared refusal body, in the envelope `BaseResponseSchema`
   * declares.
   *
   * `error.code` is the SEMANTIC slot: `ApiErrorSchema.code` is a closed
   * STRING vocabulary (`StandardErrorCode` ∪ the ledger — ADR-0112 D3/D4).
   * This helper used to write the HTTP **status** into it — `{ message, code }`
   * with `code` the same number handed to `c.json` as the status — so every
   * refusal from this adapter shipped `error.code: 404` / `500` where callers
   * were promised a code they could branch on, and the body failed its own
   * contract while looking correctly nested. That is #3842's drift, one door
   * over.
   *
   * The status→member mapping is NOT re-spelled here. `resolveThrownHttpError`
   * (`@objectstack/types`) is the one rule both the REST and dispatcher doors
   * read for this question (ADR-0112, #9106), and it derives the standard
   * member from the status whenever the producer declared no registered code
   * of its own — so routing through it keeps this third door from becoming a
   * fourth dialect. The numeric status stays where it is authoritative: the
   * response line.
   *
   * The parameter is named `status`, not `code`, and that is load-bearing
   * rather than cosmetic: `scripts/check-route-envelope.mjs` flags an
   * `error.code` shorthand whose identifier is the SAME one passed as the
   * status argument — precisely the shape this file shipped — so the old name
   * would keep the counter alive even with the value fixed.
   */
  const errorJson = (c: any, message: string, status: number = 500) => {
    const { code } = resolveThrownHttpError({ status }, status);
    return c.json({ success: false, error: { code, message } }, status);
  };

  /**
   * [#23365] What BOTH catch arms below answer for a throw that escaped them.
   *
   * A throw that carries a declared ADR-0112 `status` and a registered `code`
   * is answered as that envelope. Both arms used to read `statusCode` alone, so
   * a declared `status` and `code` were lost: a missing record's
   * `404 RECORD_NOT_FOUND`, the `/data` version refusals' `409` and `400`, and
   * an authorization-store outage's `503` all left `dispatch()` and answered
   * `500 INTERNAL_ERROR` on this host only.
   *
   * The recognition is `declaredEnvelopeForThrow`, the ONE rule #16545 landed
   * for `@objectstack/plugin-hono-server`'s direct-mount routes, imported and
   * ⛔ never restated here, so the two Hono doors answer one throw alike: the
   * same two conditions, the same 5xx disclosure filter, and the same body
   * (`details` and `userMessage` only when the producer declared them).
   *
   * A throw the recogniser does not accept takes the arm's answer exactly as
   * before: a bare `Error` is still `500` carrying `code` and `message`, with
   * no `cause`, and a throw declaring `statusCode` with no registered code
   * keeps that status.
   *
   * [#23532] …with one exception, the disclosure filter. That answer ships the
   * thrown message, so this arm is a door emitting a thrown message, and it
   * runs `looksLikeInternalErrorLeak` (`@objectstack/types`) exactly as the
   * other such doors do: `HttpDispatcher.error`, `packages/rest`'s registrars,
   * the recogniser's own 5xx limb above and this file's `/auth/config` arm.
   * Without it a driver diagnostic reached the client verbatim. Measured
   * through this host (an object registered, its table never synced):
   *
   *     POST /api/v1/data/ghost
   *       500 {"success":false,"error":{"code":"INTERNAL_ERROR",
   *            "message":"insert into [statement and bound values redacted] - no such table: ghost"}}
   *
   * Same scope as the twins: only a 5xx, because a 4xx message is a
   * caller-facing answer by design, and only a message the predicate flags,
   * so an ordinary bare `Error` still names itself. The replacement is the
   * twins' `INTERNAL_ERROR_MESSAGE`, never a new literal. ⛔ This does not
   * withhold every undeclared 5xx: whether an undeclared 5xx stays legible is
   * a standing decision this arm does not reopen. The status and `code` are
   * unchanged; only the message is replaced.
   */
  const thrownJson = (c: any, err: any) => {
    // A body over the request-body limit: `413` is a status
    // `declaredEnvelopeForThrow` does not render, so it is answered here.
    const tooLarge = requestBodyTooLargeAnswer(err);
    if (tooLarge) return c.json(tooLarge.body, tooLarge.status);
    const declared = declaredEnvelopeForThrow(err);
    if (declared) {
      // [#37828] A declared `userMessage` is in the caller's language, so the
      // answer varies by `Accept-Language` (`answerVariesByLanguage`,
      // `@objectstack/types`). Appended, so CORS's `Vary: Origin` keeps its place.
      if (answerVariesByLanguage(declared.body)) c.header('Vary', LOCALIZED_ANSWER_VARY, { append: true });
      applyRetryAfter(c, declared.body);
      return c.json(declared.body, declared.status);
    }
    const status = err.statusCode || 500;
    const message = err.message || 'Internal Server Error';
    return errorJson(
      c,
      status >= 500 && looksLikeInternalErrorLeak(message) ? INTERNAL_ERROR_MESSAGE : message,
      status,
    );
  };

  /**
   * One dispatcher header onto the Hono context. A `string[]` value is one
   * header line per element (`HttpDispatcherResult.response.headers` declares
   * it, #27506): `Set-Cookie` is the header that needs it — a comma-joined
   * string is one unparseable cookie to a browser — and `c.header` with
   * `append` is Hono's spelling of a repeated line.
   */
  const setResponseHeader = (c: any, name: string, value: unknown) => {
    if (Array.isArray(value)) for (const line of value) c.header(name, String(line), { append: true });
    else c.header(name, value as string);
  };

  const toResponse = (c: any, result: HttpDispatcherResult) => {
    if (result.handled) {
      if (result.response) {
        if (result.response.headers) {
          Object.entries(result.response.headers).forEach(([k, v]) => setResponseHeader(c, k, v));
        }
        // [#38123] The RETURNED answer's half of #37828's rule: an answer a
        // dispatcher domain caught and composed itself (`errorFromThrown`, a
        // `deps.error` carrying a `userMessage`, the `/actions` door) never
        // reaches `thrownJson`. A `userMessage` in its body is in the caller's
        // language, so the answer varies by `Accept-Language`
        // (`answerVariesByLanguage`, `@objectstack/types`). Appended after the
        // dispatcher's own headers, so CORS's `Vary: Origin` and a route's own
        // `Vary` keep their tokens.
        if (answerVariesByLanguage(result.response.body)) c.header('Vary', LOCALIZED_ANSWER_VARY, { append: true });
        return c.json(result.response.body, result.response.status);
      }
      if (result.result) {
        const res = result.result;
        /**
         * [#16383] A `result` that IS a `Response` is the answer — hand it on.
         *
         * `HttpDispatcherResult.result` is DECLARED for exactly this ("For
         * flexible return types or direct response objects
         * (Response/NextResponse)"), and the runtime really puts one there:
         * `runtime/src/domains/auth.ts` returns `{ handled: true, result:
         * response }` with whatever the auth service answered.
         *
         * This function had no arm for it. The two below test `res.type`, a
         * `Response` never spells `'redirect'` or `'stream'` there, and the
         * fall-through was `c.json(res, 200)` — so the real status was replaced
         * by a literal `200` and the real body by `JSON.stringify` of a
         * `Response`, which is `{}` because it has no own enumerable
         * properties. Measured on a real boot through this adapter (a real
         * kernel, the real dispatcher, `prefix: '/api/v1'`), an auth service
         * answering an honest 404:
         *
         *     GET /api/v1/auth/me/permissions
         *       the door answered : 404 {"message":"Not found","code":"NOT_FOUND"}
         *       the caller read   : 200 {}                    <- manufactured here
         *
         * ⭐ That is not a missing answer, it is a WRONG one that reads as
         * success, and it defeats fail-closed guards rather than missing them:
         * objectui's `MePermissionsProvider.tsx` refuses on `if (!data) return
         * false`, and `{}` is truthy. `res.ok`, `status === 200` and "nothing
         * threw" all report a refusal as a completed operation.
         *
         * ⛔ Narrow on purpose — `instanceof Response`, not "looks like one".
         * The arms below and the plain-object rendering after them are other
         * producers' contracts and are unchanged; `hono.test.ts` and
         * `hono-result-response-passthrough.test.ts` pin both sides of that
         * line. Returning the object itself rather than rebuilding it is what
         * keeps the body byte-identical (a CSV, an empty 404) and the
         * producer's headers attached; the `stream` arms below already return a
         * `Response` this way.
         */
        if (res instanceof Response) {
          return res;
        }
        if (res.type === 'redirect' && res.url) {
          return c.redirect(res.url);
        }
        if (res.type === 'stream' && res.events) {
          /**
           * [#24287] SSE / Vercel Data Stream / raw single-chunk response.
           *
           * A string event is written as given, in every mode; an object
           * event is one SSE frame (or one JSON line in a Vercel data
           * stream). A producer's own header replaces the default it names,
           * matched case-insensitively. That is what the standalone server's
           * writer does (`runtime/src/dispatcher-plugin.ts`,
           * `sendResultBase`), and what `/mcp/skill`'s domain relies on: it
           * serves the markdown as one string event under its own lowercase
           * `content-type` and `cache-control`. This arm used to SSE-frame
           * every event outside a Vercel data stream and spread those headers
           * into a record beside its capitalised defaults, so the caller got
           * `data: "# skill"` under a doubled `Content-Type` and
           * `no-cache, no-store`. The `/ai` domain's two shapes reach this arm
           * too — pre-encoded string frames with `vercelDataStream`, object
           * parts without it — and both answer as before.
           */
          const headers = new Headers({
            'Content-Type': res.contentType || 'text/event-stream',
            'Cache-Control': 'no-cache',
            'Connection': 'keep-alive',
          });
          for (const [k, v] of Object.entries(res.headers || {})) {
            if (Array.isArray(v)) for (const line of v) headers.append(k, String(line));
            else headers.set(k, String(v));
          }
          const stream = new ReadableStream({
            async start(controller) {
              try {
                const encoder = new TextEncoder();
                for await (const event of res.events) {
                  const chunk = typeof event === 'string'
                    ? event
                    : res.vercelDataStream
                      ? JSON.stringify(event) + '\n'
                      : `data: ${JSON.stringify(event)}\n\n`;
                  controller.enqueue(encoder.encode(chunk));
                }
              } catch (err) {
                // Stream error — close gracefully
              } finally {
                controller.close();
              }
            },
          });
          return new Response(stream, { status: 200, headers });
        }
        if (res.type === 'stream' && res.stream) {
          if (res.headers) {
            Object.entries(res.headers).forEach(([k, v]) => setResponseHeader(c, k, v));
          }
          return new Response(res.stream, { status: 200 });
        }
        return c.json(res, 200);
      }
    }
    return errorJson(c, 'Not Found', 404);
  };

  // ─── Explicit routes (framework-specific handling required) ────────────────

  // --- Discovery ---
  //
  // Enveloped (`{ success: true, data }`) by maintainer ruling on #9436
  // (2026-08-18, option A) — deliberately NOT inheriting #9389's pre-auth
  // exemption: these bodies are read by SDKs, codegen and AI clients (the
  // envelope's core constituency, not our own shells), and the migration was
  // one key. The SDK's `connect()` unwraps `body.data || body` either way.
  app.get(prefix, async (c) => {
    return c.json({ success: true, data: await dispatcher.getDiscoveryInfo(prefix) });
  });

  app.get(`${prefix}/discovery`, async (c) => {
    return c.json({ success: true, data: await dispatcher.getDiscoveryInfo(prefix) });
  });

  // --- .well-known ---
  app.get('/.well-known/objectstack', (c) => {
    return c.redirect(prefix);
  });

  /**
   * Hand a path THIS mount does not own to whatever else matched (#4117).
   *
   * The `${authMount}/*` mount below claims a whole namespace and used to be
   * TERMINAL — it answered 404 for a path its auth service does not implement.
   * That is #4088's shape, which cost four fixes before #4116's scan started
   * enumerating it, and it is what #4087/#4112 had already concluded about the
   * `/storage` bridge it deleted: "the wildcard was wider than the two routes it
   * served".
   *
   * What yielding buys HERE is narrower than in #4092, and worth stating so
   * nobody over-reads it. It does NOT make a later-registered Hono route
   * reachable: the `${prefix}/*` dispatcher catch-all below is DELIBERATELY
   * terminal (ADR-0076 OQ#9, #3576/#3608 — the gate stages live inside
   * `dispatch()`), so it would swallow such a route either way, and mounting Hono
   * routes is not this adapter's extension path anyway. It means an unowned
   * `/auth/*` path now reaches that gated `dispatch()` instead of dead-ending in
   * a 404 built one mount earlier, so a domain handler registered for it becomes
   * reachable — which IS the adapter's mechanism.
   *
   * `c.res = …` rather than `return …`: `app.use('*', cors(…))` above puts a
   * middleware in this chain, and Hono's compose only assigns a handler's
   * RETURNED Response while `c.finalized` is false. Reaching the end of the chain
   * runs notFound, which sets a response and flips that flag, so a `return` here
   * is silently dropped (learned the hard way in #4092).
   */
  const yieldUnowned = async (c: any, next: any, fallback: () => Response) => {
    await next();
    if (!c.res) c.res = fallback();
  };

  /**
   * Does the auth service claim this path? (#15928)
   *
   * Every non-`true` answer — no such method, a throw, anything but `true` —
   * is `false`, i.e. "yield", i.e. exactly what this mount did before #15928.
   * A failure to decide can therefore never take the #4088 surface down with
   * it; the only thing this predicate can do is STOP a yield.
   */
  const authOwnsRoute = async (authService: AuthService, request: Request): Promise<boolean> => {
    if (typeof authService.ownsRoute !== 'function') return false;
    try {
      return (await authService.ownsRoute(request)) === true;
    } catch {
      return false;
    }
  };

  // --- Auth (needs auth service integration) ---
  app.all(`${authMount}/*`, async (c, next) => {
    // [#23914] Declared outside the `try` so the catch arm can ask it too.
    let read: DispatchBody | undefined;
    try {
      const path = c.req.path.substring(authMount.length + 1);
      const method = c.req.method;

      // Try AuthPlugin service first (prefer async to support factory-based services)
      let authService: AuthService | null = null;
      try {
        if (typeof options.kernel.getServiceAsync === 'function') {
          authService = await options.kernel.getServiceAsync<AuthService>('auth');
        } else if (typeof options.kernel.getService === 'function') {
          authService = options.kernel.getService<AuthService>('auth');
        }
      } catch {
        // Service not registered — fall through to dispatcher
        authService = null;
      }

      // Handle /auth/config endpoint specifically (not handled by better-auth)
      // [#24245] A `HEAD` is answered as this `GET` too (`dispatchedMethod`), as
      // `plugin-auth`'s `GET` mount answers it on the standalone server; it was
      // forwarded to better-auth instead and answered `404`.
      if (path === 'config' && dispatchedMethod(method) === 'GET' && authService) {
        try {
          // The request goes along, as on plugin-auth's own `/config` route,
          // so the host's organization-create choices come back in the
          // language this request asked for.
          const config = (authService as any).getPublicConfig?.(c.req.raw);
          if (config) {
            // Refine the coarse "SSO wired" flag to "SSO usable" (≥1 provider
            // configured), mirroring the plugin-auth /config route. Guarded so
            // it's a safe no-op against an auth service predating the method.
            if (config.features?.sso && typeof (authService as any).isSsoUsable === 'function') {
              config.features.sso = await (authService as any).isSsoUsable();
            }
            return c.json({
              success: true,
              data: config,
            });
          }
        } catch (error) {
          const err = error instanceof Error ? error : new Error(String(error));
          // [#3867 follow-up] Same guard the two dispatcher error exits apply.
          // This is a 500 built from a caught error, and the auth service reads
          // from the database, so its message can carry a driver dump. Only the
          // leak case is replaced — an ordinary config error still names itself.
          return c.json({
            success: false,
            error: {
              code: 'AUTH_CONFIG_ERROR',
              message: looksLikeInternalErrorLeak(err.message)
                ? INTERNAL_ERROR_MESSAGE
                : err.message,
            },
          }, 500);
        }
      }

      if (authService && typeof authService.handleRequest === 'function') {
        // The transport's peer goes along: the auth service establishes the
        // request's client address from it under its own trust rule.
        const remoteAddress = readPeer(c);
        const response = await authService.handleRequest(c.req.raw, remoteAddress ? { remoteAddress } : {});
        const forwarded = () => new Response(response.body, {
          status: response.status,
          headers: response.headers,
        });
        // 404 from better-auth means "not one of my endpoints" — the #4092
        // signal. `/auth/me/permissions` is the canonical example: nothing in
        // better-auth serves it, `plugin-hono-server` does.
        //
        // [#15928] …but ONLY when better-auth disclaims the path. A 404 from a
        // path its own router SERVES is its answer, not a disclaimer, and
        // yielding it hands a real answer to whatever matched next. Here that
        // "whatever" is not hypothetical and needs no composition to install
        // it: the `${prefix}/*` dispatcher catch-all below is registered by
        // THIS function, is terminal, and answers `200 {}` for paths under
        // `/auth/`. Measured on a real boot through this adapter (a real
        // kernel with AuthPlugin, `prefix: '/api/v1'`):
        //
        //     GET /api/v1/auth/delete-user/callback?token=…&callbackURL=…
        //       better-auth direct : 404 {"message":"Not found","code":"NOT_FOUND"}
        //       through this mount : 200 {}
        //
        // That route is published and answers 404 because `user.deleteUser` is
        // deliberately unconfigured — `auth-route-ledger.ts` carries the pair
        // under the `disabled` disposition for exactly that reason. So the
        // ledger's recorded answer was true of the auth service and false on
        // this adapter's wire. Same defect, same fix shape as PR #15918 took in
        // the plugin, adapted to the seam available here: the adapter cannot
        // import `buildBetterAuthRouteOwnership` (it does not depend on
        // `@objectstack/plugin-auth`, and should not), so it asks the auth
        // SERVICE, which is the very `AuthManager` instance that owns the walk.
        //
        // ⛔ #15928 left the mount untouched; what it narrowed is which 404
        // may be handed on. (#16025 later moved WHERE the mount sits — see
        // `resolveAuthMount` — without touching this decision.)
        // `/auth/me/permissions` and
        // `/auth/me/localization` are not better-auth endpoints, so they are
        // disclaimed and still yield — #4088's ordering-independent surface,
        // which objectui's permission layer reads, is unchanged.
        if (response.status === 404 && !(await authOwnsRoute(authService, c.req.raw))) {
          return yieldUnowned(c, next, forwarded);
        }
        return forwarded();
      }

      // Fallback to legacy dispatcher
      if (method !== 'GET' && method !== 'HEAD') read = await readDispatchBody(c);
      const body = read ? read.value : {};
      // The same peer the `handleRequest` call above passes: the dispatcher's
      // `/auth` domain hands it to the auth service (`carryTransportPeer`).
      const result = await dispatcher.handleAuth(path, method, body, { request: carryTransportPeer(c.req.raw, readPeer(c)) });
      // [#23914] A body this adapter could not parse, READ by the domain: the
      // refusal is the answer, whatever the domain answered (see `readDispatchBody`).
      const refusal = read?.refusalRead();
      if (refusal) return thrownJson(c, refusal);
      // `handled: false` is the dispatcher saying no auth domain claimed it —
      // an explicit ownership signal, better than inferring one from a status.
      if (!result.handled) return yieldUnowned(c, next, () => toResponse(c, result));
      return toResponse(c, result);
    } catch (err: any) {
      // [#23365] The same rendering as the catch-all below (`thrownJson`). No
      // in-repo producer was found that reaches this arm with a declared
      // envelope (better-auth answers its own failures as a `Response`), so it
      // takes the rule for uniformity: one rule for both arms, not two.
      // [#23914] …and a refused body that was read is answered as that refusal.
      return thrownJson(c, read?.refusalRead() ?? err);
    }
  });

  // --- Storage: deliberately NOT mounted (#4087) ---
  // This used to be `app.all(prefix + '/storage/*')` feeding
  // `dispatcher.handleStorage`. Two things were wrong with it. The handler it
  // called spoke a storage contract that does not exist (it passed the parsed
  // file as the `key` argument of `upload(key, data, options?)`, and read the
  // Buffer that `download(key)` resolves as a `{ url | stream }` descriptor) —
  // retired with this change. And the wildcard was wider than the two routes
  // it served: it claimed the WHOLE `/storage` subtree, so every other path
  // under it — the presigned / chunked / signed-URL protocol `service-storage`
  // registers, above all — was answered by the bridge's own 404 instead of
  // falling through to anything else this app might mount. Storage is ordinary
  // catch-all traffic now, like every other domain.

  // ─── Catch-all: delegate to dispatcher.dispatch() ─────────────────────────
  // Handles meta, data, packages, analytics, automation, i18n, ui, openapi,
  // custom API endpoints, and any future routes added to HttpDispatcher.
  //
  // DELIBERATE SHAPE — read before "improving" this into explicit per-prefix
  // mounts (ADR-0076 OQ#9 verdict, #3576 / #3608): dispatch() is a thin
  // gates+registry pipeline (env resolution → identity → auth gate →
  // membership → scope strip, then a first-match DomainHandlerRegistry
  // lookup — enumerable via registry.list()). A naive split into
  // `app.all(prefix + domain + '/*')` mounts bypasses those cross-cutting
  // gate stages (the #2852 RLS-leak class: handlers running without an
  // ExecutionContext). Revisit only if the gate stages are middleware-ized
  // for an independent reason — reopen conditions are archived on #3608.
  app.all(`${prefix}/*`, async (c) => {
    // [#23914] Declared outside the `try` so the catch arm can ask it too.
    let read: DispatchBody | undefined;
    try {
      const subPath = c.req.path.substring(prefix.length);
      const method = c.req.method;

      // [#22576] Parsed from a clone: `c.req.raw` reaches the dispatcher with
      // its body unread, so a domain that forwards the request (the
      // `/approvals/act` form POST) still has it. See `readDispatchBody`.
      if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
        read = await readDispatchBody(c);
      }

      // [#23214] A repeated name stays an array (`readDispatchQuery`).
      const queryParams = readDispatchQuery(c);

      // [#24245] A `HEAD` is dispatched as the `GET` it is answered from (`dispatchedMethod`).
      // The same peer the auth mount passes: the dispatcher's identity step and
      // its `/auth` domain hand it to the auth service (`carryTransportPeer`).
      const request = carryTransportPeer(c.req.raw, readPeer(c));
      const result = await dispatcher.dispatch(dispatchedMethod(method), subPath, read?.value, queryParams, { request }, prefix);
      // [#23914] A body this adapter could not parse, READ by the domain: the
      // refusal is the answer, whatever the domain answered (see `readDispatchBody`).
      const refusal = read?.refusalRead();
      if (refusal) return thrownJson(c, refusal);
      return toResponse(c, result);
    } catch (err: any) {
      // [#23365] A declared ADR-0112 envelope that left `dispatch()` (its foot
      // catch re-raises everything but a denial) is answered as declared.
      // [#23914] …and a refused body that was read is answered as that refusal.
      return thrownJson(c, read?.refusalRead() ?? err);
    }
  });

  return app;
}
