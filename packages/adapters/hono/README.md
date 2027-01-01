# @objectstack/hono

> Hono adapter for ObjectStack — a ready-to-serve REST API app for a host you compose yourself, supported on Node. See [Runtime support](#runtime-support).

[![npm](https://img.shields.io/npm/v/@objectstack/hono.svg)](https://www.npmjs.com/package/@objectstack/hono)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)

## Overview

Creates a ready-to-serve Hono app that routes all ObjectStack traffic through `HttpDispatcher`. Built-in CORS with wildcard origin pattern support (`https://*.example.com`, `http://localhost:*`), compatible with better-auth bearer token rotation (automatically exposes `set-auth-token`).

## Installation

```bash
pnpm add @objectstack/hono hono
```

## Quick Start

```typescript
import { createHonoApp } from '@objectstack/hono';
import { kernel } from './my-kernel';

const app = createHonoApp({
  kernel,
  prefix: '/api',
  cors: {
    origin: ['https://app.example.com', 'https://*.example.com'],
    credentials: true,
  },
});

export default app; // serve it with @hono/node-server on Node; see Runtime support
```

### CORS

`createHonoApp` admits by the same rule as `@objectstack/plugin-hono-server`'s
`HonoServerPlugin` (`resolveCorsAdmission`), so one configuration gets one answer at
both: a list admits what it names; no list admits no cross-origin caller; a loopback
origin is admitted, beside a list or without one, on a development boot only
(`NODE_ENV=development`). `'*'`, or a pattern whose host part is the bare `*`
(`https://*`), while credentials are on is refused when the app is created; turn
credentials off to serve it to callers that send no cookies.

### Embed into an existing Hono app

Mount the app `createHonoApp` builds into yours with `app.route`. Middleware you
register on the outer app before that line runs before the dispatcher:

```typescript
import { Hono } from 'hono';
import { createHonoApp } from '@objectstack/hono';

const app = new Hono();
app.use('/api/*', myMiddleware);                // runs first
app.route('/', createHonoApp({ kernel, prefix: '/api' }));
```

`objectStackMiddleware(kernel)` is not a way to serve the API: it only puts the
kernel on the request context, for your own handlers to read with
`c.get('objectStack')`, and answers no request itself.

## Key Exports

| Export | Kind | Description |
|:---|:---|:---|
| `createHonoApp(options)` | function | New `Hono` instance with dispatcher + CORS installed. |
| `objectStackMiddleware(kernel)` | function | Sets the kernel on the request context (`c.get('objectStack')`) for your own handlers; serves no request. |
| `ObjectStackHonoOptions` | interface | Root options with `kernel`, `prefix`, `cors`. |
| `ObjectStackHonoCorsOptions` | interface | CORS configuration. |
| `TransportPeerAddressReader` | type | The host-supplied reader of the connecting peer's address. |
| `ObjectStackHonoRateLimitOptions` | interface | The `rateLimit` option: `{ budget, trustProxy? }`. |

## Configuration

| Option | Type | Default | Notes |
|:---|:---|:---|:---|
| `kernel` | `ObjectKernel` | — | Bootstrapped kernel. |
| `prefix` | `string` | `'/api'` | Base path. |
| `cors` | `ObjectStackHonoCorsOptions \| false` | Enabled | Set to `false` to disable. |
| `cors.origin` | `string \| string[]` | env `OS_CORS_ORIGIN`, else no list | Supports wildcard patterns. With no list, no cross-origin caller is admitted. |
| `cors.credentials` | `boolean` | env `OS_CORS_CREDENTIALS !== 'false'` (on) | Required for cookie sessions. |
| `cors.exposeHeaders` | `string[]` | `['set-auth-token']` merged | Always includes `set-auth-token` for better-auth. |
| `transportPeerAddress` | `(c) => string \| undefined` | the Node socket | How the runtime reports the connecting peer's address. See [Transport peer](#transport-peer). |
| `rateLimit` | `{ budget, trustProxy? }` | none installed | The inbound rate limit on this app, as `server.security.rateLimit` declares it. See [Inbound rate limit](#inbound-rate-limit). |

## Runtime support

What this package supports is what it is tested on:

| Runtime | Status |
|:---|:---|
| Node (`@hono/node-server`), Node 22 or later | **Supported.** The tested runtime. |
| Bun, Deno | **Untested.** Not run by this repository. |
| Cloudflare Workers, Vercel Edge | **Not supported** by this package. |

Any runtime not named here is untested. The adapter loads `@objectstack/plugin-hono-server`,
which loads the Node server, so a runtime without Node's built-ins is not one this package
serves on.

- Drivers differ by runtime: use [`@objectstack/driver-sql`](../../drivers/driver-sql) on Node.
- Persist no long-lived state in module scope beyond the `kernel` instance.

## Transport peer

The auth service judges a request's client address from the transport peer: the address
of whatever opened the connection, which the client cannot choose. `createHonoApp` reads
it from the Node socket that `@hono/node-server` exposes. A host on a runtime without a
Node socket supplies the transport peer itself, in code, with `transportPeerAddress`:

```typescript
import { getConnInfo } from 'hono/deno';

const app = createHonoApp({
  kernel,
  transportPeerAddress: (c) => getConnInfo(c).remote.address,
});
```

Pick the reader for the runtime the app is served on. The table is guidance for a host
that serves on one of these runtimes; it is not a support statement (see
[Runtime support](#runtime-support)):

| Runtime | Import `getConnInfo` from | What it reports |
|:---|:---|:---|
| Node (`@hono/node-server`) | nothing to pass; or `@hono/node-server/conninfo` | The socket's peer address. This is the default. |
| Bun | `hono/bun` (or `@hono/bun`) | `server.requestIP()`. Serve with `export default { fetch: app.fetch }` or `Bun.serve({ fetch: app.fetch })` so the server reaches the context. |
| Deno | `hono/deno` (or `@hono/deno`) | `remoteAddr` from `Deno.serve`'s handler info. |
| Cloudflare Workers | `hono/cloudflare-workers` (or `@hono/cloudflare-workers`) | The `cf-connecting-ip` header, which Cloudflare sets on every request. |
| Vercel (Edge and Node functions) | `hono/vercel` (or `@hono/vercel`) | The `x-real-ip` header, which Vercel sets on every request. |
| Netlify | `hono/netlify` | The platform's `context.ip`. |
| AWS Lambda@Edge | `hono/lambda-edge` | CloudFront's `clientIp`. |

The rules that keep it right:

- **Declare it in code, where the app is created.** It is a property of the runtime the
  host runs on, so stack metadata never names it.
- **Use the helper for the runtime you actually serve on.** A header-based reader
  (Workers, Vercel) is right only on that platform, which sets the header itself; on any
  other runtime the same header is whatever the client sent.
- **Report nothing rather than something.** Return `undefined` when the runtime reports no
  peer. An answer that is not a non-empty string, or a reader that throws, is read as
  "no peer", never as an address. A value that is not a function makes `createHonoApp`
  throw.
- **Once supplied, it is the only source.** The Node socket is not read beside it.
- **Every door into the auth service carries it.** The `/auth/*` mount and the dispatcher
  catch-all hand the auth service the same peer.

A host behind its own reverse proxy still declares that proxy with `server.trustProxy`;
`transportPeerAddress` reports the hop that connected to the app, which is the proxy.

## Request id

Every request has one id, by the main server's rule: the caller's `X-Request-Id` when it
is valid (200 characters at most, `A-Za-z0-9._:-`), otherwise a minted `req_<hex>`. Every
answer carries it in `X-Request-Id`, and an app mounted inside another keeps the id the
outer one gave (on a runtime whose request headers cannot be written, the outer one's is
answered). The header name is fixed on this app: the dispatcher plugin's
`observability` options do not reach it. A host with an id of its own sets it as
`x-request-id` on the request before this app handles it.

## Inbound rate limit

`createHonoApp` takes the same inbound rate limit the main server installs from
`server.security.rateLimit` (`docs/HARDENING.md` § Rate limiting), in the same shape as
`createDispatcherPlugin({ rateLimit })`:

```typescript
const app = createHonoApp({
  kernel,
  rateLimit: {
    budget: { enabled: true, windowMs: 60_000, maxRequests: 300 },
    trustProxy: false, // or { networks: [...] } naming your proxies
  },
  transportPeerAddress: (c) => getConnInfo(c).remote.address, // off Node
});
```

- **Opt-in.** No `rateLimit`, or `budget.enabled` not `true`: nothing is installed. A
  budget given only to the dispatcher plugin meters the kernel's own `http.server`, never
  this app.
- **Where it runs.** After the body limit, the API noindex and credentialed-answer
  headers and CORS, so a `429` carries the CORS headers; before every route the app
  registers, `/auth/*` included. `OPTIONS` is never metered.
- **What a caller over budget gets.** `429` with `Retry-After` (seconds) and
  `error.code: "RATE_LIMIT_EXCEEDED"`.
- **Who a caller is.** A signed-in caller by principal; an anonymous one by the peer
  [`transportPeerAddress`](#transport-peer) reports (forwarded headers only under
  `trustProxy`). With no peer, every anonymous caller shares one bucket and the app warns
  once naming `transportPeerAddress`. On a runtime without a Node socket, pass
  `transportPeerAddress`.
- **Where the count lives.** The kernel `cache` service when one is registered, else per
  process — per isolate on a serverless runtime.
- **Refused at creation.** An armed budget with `maxRequests` or `windowMs` not greater
  than 0, a missing `budget`, or a `trustProxy` that is `true` or a malformed
  trusted-network form (armed budget or not, as `createDispatcherPlugin` refuses it) makes
  `createHonoApp` throw. `trustProxy` names the trusted proxy networks.
- **One limiter per request.** Mounted as a sub-app on a kernel whose own `http.server`
  is metered too, each request passes both limiters, and with a shared `cache` it is
  charged twice. Give the budget to one of them.

## Response compression

`createHonoApp` does not compress responses. It sends no `Content-Encoding` and adds no
`Vary: Accept-Encoding`. On this door, compression is the job of the platform or CDN in
front of the app, and the application does not compress there.

- Check that your host compresses JSON, JavaScript and CSS responses. If it does not,
  turn it on there, not in the app. A runtime you serve yourself may not compress at
  all; put a proxy or CDN in front of it.
- Keep the `ETag` unchanged when the host compresses. Saves send it back as `If-Match`
  and the server compares it strongly, so a host that rewrites it to a weak `W/` tag
  makes those saves fail their precondition.

The self-hosted server, [`@objectstack/plugin-hono-server`](../../plugins/plugin-hono-server)
(what `os dev` and `os start` run), does compress responses itself; its README says
which ones.

## When to use

- ✅ A Node host that composes its own server around a kernel.
- ✅ Projects wanting built-in CORS with wildcard patterns.

## Related Packages

- [`@objectstack/plugin-hono-server`](../../plugins/plugin-hono-server) — optional plugin that hosts a Hono server inside the kernel.
- [`@objectstack/runtime`](../../runtime), [`@objectstack/rest`](../../rest).

## Links

- 📖 Docs: <https://objectstack.ai/docs>
- 📚 API Reference: <https://objectstack.ai/docs/references>

## License

Apache-2.0 © ObjectStack
