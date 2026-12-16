# Production HTTP Hardening

This guide covers the HTTP-layer defences ObjectStack ships out of the
box, what's opt-in vs on by default, and what you must wire at the
adapter layer for a production deployment.

> **See also:** [Observability](./OBSERVABILITY.md) — metrics, request
> ids, and error reporting for the same dispatcher plugin.

## TL;DR

| Concern                                | Default               | Where                          |
| -------------------------------------- | --------------------- | ------------------------------ |
| Security response headers (CSP/XCTO/…) | **On**                | `@objectstack/runtime`         |
| HSTS                                   | Off (opt-in)          | `securityHeaders.hsts: true`   |
| Authenticated answers private to caller | **On**               | `@objectstack/plugin-hono-server`, `@objectstack/hono` |
| Inbound rate limit (token bucket)      | Off (opt-in)          | `server.security.rateLimit`; `createHonoApp({ rateLimit })` |
| CSRF                                   | Adapter-layer concern | `hono/secure-headers` / `hono/csrf` |
| Auth (better-auth)                     | On                    | `@objectstack/plugin-auth`     |
| Auth hardening (ADR-0069)              | Off (opt-in)          | Setup → Authentication         |
| Project membership (RBAC)              | On when scoped        | dispatcher and REST API plugins |
| Field- and row-level perms             | On                    | SecurityPlugin                 |
| Request id / metrics / 5xx reporting   | Noop default          | see [Observability](./OBSERVABILITY.md) |

## Security response headers

Every response routed through the dispatcher plugin gets a conservative
header set merged in:

```
Content-Security-Policy: default-src 'none'; frame-ancestors 'none'
X-Content-Type-Options:  nosniff
X-Frame-Options:         DENY
Referrer-Policy:         no-referrer
Permissions-Policy:      geolocation=(), camera=(), microphone=(), payment=()
Cross-Origin-Resource-Policy: same-origin
```

These defaults assume the dispatcher is serving **APIs**, not HTML. If
the same host also serves a SPA, configure a less restrictive CSP for
the HTML route (or — better — serve the SPA from a different origin and
let the API stay locked down).

Customize via `createDispatcherPlugin({ securityHeaders: … })`:

```ts
kernel.use(createDispatcherPlugin({
    prefix: '/api/v1',
    securityHeaders: {
        hsts: true,                              // turn HSTS on once TLS is confirmed
        contentSecurityPolicy: false,            // disable, e.g. if your SPA host owns it
        extra: { 'X-DNS-Prefetch-Control': 'off' },
    },
}));
```

Pass `securityHeaders: false` to disable entirely (only sensible when
an upstream reverse proxy is already setting them — verify with
`curl -I`).

## Authenticated answers are private to the caller

An answer under the API namespace to a request that carries a credential
(`Cookie`, `Authorization`, `X-Api-Key` or `X-Admin-Session-Token`, any
non-empty value) is private to that caller. Both HTTP doors
(`HonoServerPlugin` and `createHonoApp`) send it with:

```
Cache-Control: private, no-store
Vary:          Cookie, Authorization   (plus any other credential header the
                                        request carried, merged with the
                                        answer's own Vary values)
```

Error answers to such a request (`401`, `403`, `404`, …) carry the same
policy. A route that sets its own private policy (`private, …` or
`no-store`) keeps it, with the credential `Vary` added; a replaced policy
keeps its `no-transform` (`private, no-store, no-transform`). A route that
declares its answer `public` is left as it is, and so is a `304` (it
refreshes a copy the caller already holds under its own policy). Anonymous
answers keep their headers.

**What the API namespace is, per door.** `/api` and `/api/…` always, plus:

- `createHonoApp`: its `prefix`. The auth base must sit inside it, so the
  door's whole surface is covered.
- `HonoServerPlugin`: the base it is configured with
  (`restConfig.api.basePath` and `restConfig.api.apiPath`) and the auth
  service's base path. The REST plugin's own `api` options and the
  dispatcher's `prefix` are not visible to the transport. A deployment that
  moves either of them outside `/api` names that base to `HonoServerPlugin`
  too (`restConfig: { api: { basePath } }`), or, serving a bare
  `HonoHttpServer`, calls `addApiNamespace(base)`. A mount it is not told
  about is outside the rule.

Paths outside the namespace (static files, the Console's pages) are
unchanged.

## Rate limiting

The runtime ships an inbound rate limiter. It is built in and **off by
default**: with no budget declared nothing is registered, so an unmetered
deployment pays no per-request cost. Declare a budget on the stack's
`server:` block and `objectstack serve` arms it:

```ts
import { defineStack } from '@objectstack/spec';

export default defineStack({
    // …
    server: {
        security: {
            rateLimit: {
                enabled: true,
                windowMs: 60_000,      // the window, in MILLISECONDS
                maxRequests: 300,      // requests per caller per window
            },
        },
        trustProxy: { networks: ['10.20.0.0/28'] },  // your proxies' own addresses (see below)
    },
});
```

What the runtime does with it:

- The limiter is global middleware on the `http.server` service, so every
  request the server routes is metered — REST data, auth, metadata and every
  other mount. CORS preflights (`OPTIONS`) are never metered.
- It is a token bucket: capacity `maxRequests`, refilled at
  `maxRequests / (windowMs / 1000)` tokens per second. A caller can burst one
  full window's worth and sustains exactly the declared rate. `enabled: true`
  with no numbers meters 100 requests per 60 000 ms.
- A caller over budget gets `429` with a `Retry-After` header (seconds) and
  the standard error envelope, `error.code: "RATE_LIMIT_EXCEEDED"`. No
  `X-RateLimit-*` headers are sent.
- `maxRequests` or `windowMs` of `0` or less is refused at `defineStack`, with
  the fix in the message; to turn the limiter off, set `enabled: false`. An
  unknown key in the budget is refused too — the key and the counter store
  are not authorable (see below).
- It is **one bucket per caller** across all routes, not one per traffic
  class (see [Per-class budgets](#per-class-budgets)).
- Boot logs `Inbound rate limit armed` with the budget and the `trustProxy`
  value — the line to look for after a deploy.

Composing the kernel yourself instead of `objectstack serve`, pass the same
two values to the dispatcher plugin:
`createDispatcherPlugin({ rateLimit: { budget: { enabled: true, windowMs: 60_000, maxRequests: 300 }, trustProxy: false } })`.
It needs an `http.server` service; without one it warns at start that
nothing can be metered.

Serving the kernel through `@objectstack/hono`'s `createHonoApp`, hand the
same two values to that app: `createHonoApp({ kernel, rateLimit: { budget, trustProxy } })`.
It installs the same limiter on the app it builds — after CORS, so a `429`
carries the CORS headers, and before every route the app registers,
`/auth/*` included — with the same keys, the same `429` and the same
`OPTIONS` exemption. A budget given only to the dispatcher plugin meters the
kernel's `http.server`, never an app `createHonoApp` builds. An armed budget
it cannot honour, or a `trustProxy` that is `true` or a malformed trusted-network form (armed budget or not, as
`createDispatcherPlugin` refuses it), refuses the app when it is created. On a runtime without a Node socket, also pass
`transportPeerAddress` (the adapter README maps each runtime to its reader):
without a peer every anonymous caller shares the one `ip:unknown` bucket,
and the app warns once naming that option.
Mounting a `createHonoApp` app as a sub-app on a kernel's own metered
`http.server` passes each request through both limiters; when both count in
one shared `cache`, each request is charged twice, so give the budget to one
of the two.

### Who a caller is: the key, and `server.trustProxy`

The bucket is keyed by **who**, falling back to **where** only when there is
no who:

| Request | Bucket key |
| --- | --- |
| Carries a valid session | `principal:<user id>` — one abusive session cannot spend another user's budget, and users behind one NAT do not throttle each other |
| Anonymous, `server.trustProxy` unset or `false` (the default) | `ip:<transport peer address>` — the socket's own address, which a client cannot forge |
| Anonymous, `server.trustProxy: { networks, header }` | `ip:<address>` — on a connection from inside `networks`, the first `X-Forwarded-For` entry **from the right** that is outside `networks` (every entry inside them is a hop of yours); `X-Real-IP` instead when `header: 'x-real-ip'`; the peer address on a connection from outside `networks`, or when the header is absent |
| `server.trustProxy: true` | no key — `true` is refused at boot (and by `os validate`), so the server does not start until it is replaced with the trusted-network form or deleted |
| Anonymous, no address can be established | one shared `ip:unknown` bucket, with a warning logged once — it over-throttles rather than failing open |

Behind reverse proxies, declare the **trusted-network form**, naming them:
`server.trustProxy: { networks: ['10.20.0.0/28', '2001:db8::10'] }` (each
entry an address or a CIDR range, IPv4 or IPv6). **Every address inside
`networks` is taken for one of your proxies**, so list the proxies' own
addresses or the narrow range they sit in, never a range your clients
connect from (a whole `10.0.0.0/8` that also holds office clients makes
those clients proxy hops). A range wider than `/8` (IPv4) or `/7` (IPv6) is refused,
an IPv4-mapped IPv6 range taking the IPv4 rule. The header is believed only
on a connection from one of those proxies, and it is read from the right,
past them, so it holds behind a proxy that *appends* to `X-Forwarded-For`
(`$proxy_add_x_forwarded_for`, most load balancers) as well as one that
overwrites it. `header` (default `'x-forwarded-for'`) names the one header
your proxies set; `X-Real-IP` is read only when it is `'x-real-ip'`. Several
`X-Forwarded-For` lines are read as one list. A malformed form fails the
boot, naming the entry.

With no reverse proxy in front of the server, leave `server.trustProxy`
out or write `false`: no forwarded header is believed. `server.trustProxy:
true` is refused at boot and by `os validate`; replace it with the
trusted-network form naming your proxies, or delete it. Behind a proxy with
`server.trustProxy` left unset, every anonymous caller has the proxy's
address, so all anonymous traffic shares one bucket.

The same value drives every consumer of the client address: the
authentication plugin's IP allow-list (`allowed_ip_ranges`) and
`last_login_ip` audit, and the budget of every declared endpoint
(`apis[].rateLimit`). Composing the kernel yourself, hand it to `AuthPlugin`
too (`trustProxy` option); `objectstack serve` does that for you.

**Upgrading a deployment that declares `server.trustProxy: true`.** The
release that refuses `true` does not start until the key is rewritten, and
a rewritten form that leaves out one of your proxies makes the IP allow-list
judge that proxy's address. So, with `allowed_ip_ranges` set: clear it
before upgrading, write the trusted-network form naming every proxy, check
the address the server establishes for you (an admin reads it back from the
client-address read of the auth settings), then set the allow-list again.

### Multi-node: the counters need a shared store

The buckets live in the kernel `cache` service, resolved when the first
request is metered, so a cache plugin that registers late is still found.
Under `objectstack serve` the `cache` service is always on and is served by
`@objectstack/service-cache`. On one node it is **in-memory** — per process,
and exact. On N nodes a per-process cache would make each node count on its
own, so the effective limit would be the budget **multiplied by N** with
nothing about the deployment looking wrong.

So `@objectstack/service-cache` picks the store from the deployment's
declaration. Declare multi-node (`OS_EXPECT_MULTI_NODE=true` or
`OS_CLUSTER_REPLICAS` > 1) and run the `redis` cluster driver
(`OS_CLUSTER_DRIVER=redis` + `OS_REDIS_URL`), and the cache is Redis — one
store for every node, on a connection duplicated from the driver's. Boot logs
`registered redis cache adapter — one cache for every node on this Redis`.
Declared multi-node over the redis driver, a per-process cache is refused:
`adapter: 'memory'` stops the boot. Declared multi-node over any other driver,
the cache stays per-process and boot warns that limits multiply by the
replica count; to share it there, register a `cache` service backed by a
store every node reaches that implements the
[`ICacheService` contract](../content/docs/kernel/contracts/cache-service.mdx)
— see [Registering Services](../content/docs/kernel/services.mdx#registering-services).
The limiter logs which store it bound to: `inbound rate-limit buckets bound
to the kernel cache service — enforced against ONE store across nodes iff the
cache is shared`, or, with no `cache` service at all, a warning that it fell
back to a per-process store. Counting is read-modify-write, so two nodes can
both admit the last request at a window boundary — a slight over-admit, never
a per-node limit.

On a serverless runtime a kernel with no shared `cache` service counts per
isolate: every
isolate keeps its own buckets, so the effective limit is the budget times
the isolates serving at once. Register a `cache` service every isolate
reaches to count once.

### Per-class budgets

The built-in limiter is one budget for all traffic. Two tighter budgets
already exist without writing middleware:

- **Sign-in and other auth endpoints:** `rate_limit_max` /
  `rate_limit_window_seconds` in **Setup → Authentication** (see
  [Authentication hardening](#authentication-hardening-adr-0069)), counted in
  the same `cache` service.
- **One declared endpoint:** its own `rateLimit` in `apis[]`, metered in a
  separate namespace, independently of the server budget.

Composing the Hono adapter yourself and wanting per-class buckets on top
(say 10/min for `/auth/*`, 60/min for writes, 600/min for reads), key them
with the runtime's own resolver so the trust rule is the same one the
built-in limiter applies. `RateLimiter` counts in process, so this layer is
per node:

```ts
import { Hono } from 'hono';
import { createHonoApp } from '@objectstack/hono';
import { RateLimiter, DEFAULT_RATE_LIMITS, resolveRateLimitKey } from '@objectstack/runtime';

const TRUST_PROXY = false;   // the same value as `server.trustProxy`

const buckets = {
    auth:  new RateLimiter(DEFAULT_RATE_LIMITS.auth),    //  10 req / min
    write: new RateLimiter(DEFAULT_RATE_LIMITS.write),   //  60 req / min
    read:  new RateLimiter(DEFAULT_RATE_LIMITS.read),    // 600 req / min
};

const app = new Hono();
app.use('/api/v1/*', async (c, next) => {
    const { key } = resolveRateLimitKey({
        headers: c.req.header(),
        // @hono/node-server exposes the Node request as `c.env.incoming`.
        remoteAddress: c.env?.incoming?.socket?.remoteAddress,
        trustProxy: TRUST_PROXY,
    });
    const bucket = c.req.path.startsWith('/api/v1/auth/') ? 'auth'
                 : ['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method) ? 'write'
                 : 'read';
    const decision = buckets[bucket].consume(`${key}:${bucket}`);
    if (!decision.allowed) {
        c.header('Retry-After', String(Math.max(1, Math.ceil(decision.retryAfterMs / 1000))));
        return c.json({ error: 'Too many requests' }, 429);
    }
    await next();
});
// Dispatcher last: the app `createHonoApp` builds serves the API; the
// limiter above runs first because it was registered first.
app.route('/', createHonoApp({ kernel, prefix: '/api/v1' }));
```

The last line must be `createHonoApp`, not `objectStackMiddleware`: that
middleware only puts the kernel on the request context (`c.get('objectStack')`)
and answers nothing, so an app that ends on it answers 404 to every API request.

This recipe has no session in hand, so it keys anonymous-style (by address)
unless you pass `principalId` yourself. `DEFAULT_RATE_LIMITS` is reference
material: nothing in the runtime reads it.

## CSRF

ObjectStack APIs are JSON-only and authenticate via `Authorization:
Bearer …`. With bearer tokens stored in `localStorage` / memory there
is no CSRF surface — browsers don't auto-attach the header.

CSRF protection becomes required when you switch to **cookie-based
session auth**. In that case wire a CSRF middleware (e.g. `hono/csrf`)
and exempt only the auth callback routes.

## Authentication hardening (ADR-0069)

Beyond transport-layer defences, `@objectstack/plugin-auth` ships an enterprise
authentication-hardening layer. Each control is **opt-in** from **Setup →
Authentication** and backed by real runtime enforcement (ADR-0049). For a new
production deployment, enable at least:

| Group       | Recommended settings                                                                 |
| ----------- | ------------------------------------------------------------------------------------ |
| Password    | `password_reject_breached: true`, `password_require_complexity: true`, `password_history_count: 3–5`, `password_expiry_days: 90` |
| Anti-abuse  | `lockout_threshold: 5`, `lockout_duration_minutes: 15`, `rate_limit_max` / `rate_limit_window_seconds` |
| MFA         | `mfa_required: true` (or per-org `require_mfa`, which needs two-factor enrollment on), `mfa_grace_period_days: 7`; neither saves while `OS_AUTH_TWO_FACTOR=false` |
| Sessions    | `session_idle_timeout_minutes: 30–60`, `session_absolute_max_hours: 8–12`, `max_concurrent_sessions_per_user` |
| Network     | `allowed_ip_ranges` (IPv4 or IPv6 CIDR, or exact addresses) for tenant- or office-scoped access; locked out, restart with `OS_AUTH_ALLOWED_IP_RANGES=` (empty), sign in, clear the stored list (`PUT /api/settings/auth` with `allowed_ip_ranges: null`), then remove the variable |

Password expiry and enforced MFA share a *session-validation gate*: a
non-compliant session can authenticate but is blocked from data access (auth +
health + a remediation allowlist still pass) until the user rotates the password
or enrols MFA. See the
[Authentication guide](../content/docs/permissions/authentication.mdx#enterprise-authentication-hardening-adr-0069)
for the full per-setting reference.

## JWT / session lifecycle

ObjectStack uses [better-auth](https://www.better-auth.com/) via
`@objectstack/plugin-auth`. Sessions:

| Aspect            | Default                                   | Override                                  |
| ----------------- | ----------------------------------------- | ----------------------------------------- |
| Session TTL       | 7 days                                    | `session.expiresIn` (seconds)             |
| Access token TTL  | inherited from session                    | configure in better-auth                  |
| Refresh           | better-auth `/auth/get-session` rolls TTL | `session.updateAge` (seconds)             |
| Revocation        | Sign-out deletes the `session` row. A revoke, and a completed password reset (which ends every session of the account), keep the row stamped `revoked_at` / `revoke_reason` (`password_reset` for the reset) and refuse it | — unconditional; no setting (the retired `emailAndPassword.revokeSessionsOnPasswordReset` key is refused at any value) |
| Idle / absolute / concurrent caps | Off (opt-in)              | `session_idle_timeout_minutes` / `session_absolute_max_hours` / `max_concurrent_sessions_per_user` (Setup → Authentication) |
| Email verify TTL  | 1 hour                                    | `emailVerification.expiresIn`             |

### Verification checklist (run before going live)

```bash
# 1. Confirm token expiry is enforced server-side
curl -H "Authorization: Bearer <expired-token>" $API/data/account
# → 401 Unauthorized

# 2. Confirm logout revokes the session
curl -X POST -H "Authorization: Bearer $TOK" $API/auth/sign-out
curl -H "Authorization: Bearer $TOK" $API/data/account
# → 401 Unauthorized

# 3. Confirm a completed password reset ends the user's other sessions
#    (unconditional: a session signed in before the reset answers 401 after it)
```

## CORS

Which cross-origin callers are admitted is an app-level decision — it
depends on which origins host your front-end — so the server that
`os serve` / `os start` mount (`HonoServerPlugin`) admits only the
origins you name:

| Configuration | What is admitted |
| --- | --- |
| No origin list (neither `OS_CORS_ORIGIN` nor the plugin's `cors.origins`) | **No cross-origin caller.** On a development boot (`NODE_ENV=development`, which `os dev` and `os serve --dev` set), loopback origins (`localhost`, `127.0.0.1`, `[::1]`, any port) are admitted too. |
| A list (`OS_CORS_ORIGIN=https://app.example.com`, comma-separated; exact origins or patterns such as `https://*.example.com`) | Those origins, with credentials unless `OS_CORS_CREDENTIALS=false`. On a development boot, loopback origins are admitted beside the list too; on any other boot, only what the list names. |
| `*`, or a pattern whose host part is the bare `*` (`https://*`, `*://*`), while credentials are on | **Refused at boot** — the boot fails with a message naming the entry and the two remedies. |

Same-origin requests need no CORS answer, so the Console under
`/_console` and any page the server itself serves work with no list at
all. A front-end served from **another origin** needs one CORS
variable:

```bash
OS_CORS_ORIGIN=https://app.example.com
```

`OS_TRUSTED_ORIGINS` is auth's own list — the origins it accepts for
its callbacks and CSRF checks — and it admits nothing to CORS. Auth
also trusts every origin listed in `OS_CORS_ORIGIN`, so that one
variable covers a cross-origin front-end that signs in. A list given
through the plugin's `cors.origins` option instead is not seen by
auth, so such a front-end is then also named in `OS_TRUSTED_ORIGINS`.

Composing the Hono adapter yourself, `createHonoApp` answers by the
same rule — the table above holds for it too, with its own `cors.origin`
option in place of `cors.origins` — so with no list it admits no
cross-origin caller. Name the origins there:

```ts
import { createHonoApp } from '@objectstack/hono';

const app = createHonoApp({
    kernel,
    prefix: '/api/v1',
    cors: {
        origin: ['https://app.example.com'],
        credentials: true,
    },
});
```

Do **not** use `origin: '*'` with `credentials: true`: together they
admit every origin for credentialed requests. Both doors refuse the
combination, and a pattern whose host part is the bare `*` with it —
`HonoServerPlugin` at boot, `createHonoApp` when the app is created;
such an entry is accepted only with credentials off
(`OS_CORS_CREDENTIALS=false`), for an API that takes no cookies, and
auth never trusts it from `OS_CORS_ORIGIN`.

## Auditing

Run the production hardening checklist before each release:

- [ ] `securityHeaders` enabled (curl any endpoint, confirm CSP/XCTO/HSTS)
- [ ] HSTS turned on after TLS is verified
- [ ] `server.security.rateLimit` enabled with a sized budget; `server.trustProxy`
      matches the topology (unset or `false` with no reverse proxy; behind
      one, `{ networks: [...] }` naming only the proxies' own addresses —
      `true` is refused at boot); multi-node: the `cache` service is shared
- [ ] CORS origin list is explicit, not `*`
- [ ] `enforceProjectMembership: true` on scoped routes; a host that assembles
      its own plugins passes the same value to `createDispatcherPlugin` and
      `createRestApiPlugin`, so both doors judge environment membership alike
- [ ] `osv-scanner --lockfile=pnpm-lock.yaml` clean (npm retired the
      `pnpm audit` endpoint — see issue #2974; CI enforces this via OSV-Scanner)
- [ ] `pnpm outdated` reviewed
- [ ] Backups: restore tested in the last 30 days
- [ ] Audit log: `sys_audit_log` is append-only at the DB level
