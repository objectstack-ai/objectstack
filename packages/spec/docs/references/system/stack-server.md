# Stack Server — System Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

`defineStack({ server })` — the authorable server-facing configuration.

## Why this is NOT `HttpServerConfigSchema`

`system/http-server.zod.ts` used to declare nine keys (`port`, `host`,
`cors`, `requestTimeout`, `bodyLimit`, `compression`, `security`, `static`,
`trustProxy`). #4938 measured them: **none had a runtime reader and none was
reachable from any authoring surface** — `stack.zod.ts` had no `server:` key,
so the whole shape was unwritable as well as unread. Mounting it wholesale
here would have made eight dead keys authorable in one move, which is the
declared-≠-enforced defect (Prime Directive #10) manufactured on purpose.

So this schema is deliberately NARROW: it carries only keys an executor
actually consumes, and it grows one key at a time, each arriving with its
consumer. Today that is exactly two:

| key | consumed by |
|---|---|
| `security.rateLimit` | `createDispatcherPlugin` → the inbound token bucket (`@objectstack/runtime` `security/inbound-rate-limit.ts`) — an over-budget caller gets `429` + `Retry-After` |
| `trustProxy` | the same limiter's IP resolution — see below; the trusted-network form `TrustedProxyNetworksSchema` |

The other seven `HttpServerConfigSchema` keys were RETIRED with the shape
that carried them (#4938, ADR-0049 enforce-or-remove): unreachable *and*
unread, they were the cleanest remove candidate in the ledger, and their
prescriptions now live in the `guidance` maps below — the only place an
author can write a server key is also the only place that has to answer for
one. Adding one here without an executor re-opens the hole this narrowness
exists to close.

`cors` is the registered exception-in-waiting: the 2026-08-04 ruling named it
the FIRST per-key admission candidate for this shape, because embedding
(`example-embed-objectql`) is a real scenario with real pull. When that work
is scheduled it arrives the #4910 way — key and executor in one change — not
by un-retiring a declaration.

## What `server:` is NOT for

**Deployment knobs stay on the CLI.** There is no `server.port` / `server.host`
on purpose: the listening socket is a property of *where* a stack runs, not of
the stack itself, and it is already owned by `objectstack serve -p <port>` /
`PORT`. Two authorities for one number is how a config becomes advisory. If a
future need does add `server.port`, the precedence is settled in advance and
recorded here so it cannot be re-litigated per-caller: **the CLI flag wins over
`server:`, and `server:` wins over the built-in default** — an operator
overriding a port at the command line must not be silently overruled by a file
baked into the artifact.

Related: #4910 (this seam), #4937 (the limiter that documented an execution
chain it never had), #4936 (the declarative `apis:` surface as it stood while
nothing executed it: vocabulary kept, a non-empty array rejected outright) and
#5040 — the executor that ended that state. From protocol 17 a declared
endpoint is LIVE behind five per-endpoint publish gates, and its own
`rateLimit` is enforced by the endpoint policy chain against a bucket keyed in
a separate namespace, so an endpoint budget and the server-level budget
declared here meter INDEPENDENTLY rather than sharing a counter. The upgrade
checklist for that flip is the `declarative-apis-endpoints-live` entry of the
protocol upgrade guide. ADR-0069 D2 (shared counters), ADR-0049 (enforce or
remove).

> **Source:** `packages/spec/src/system/stack-server.zod.ts`

## TypeScript Usage

```typescript
import { ServerRateLimitConfigSchema, StackServerConfigSchema, StackServerSecuritySchema, TrustedProxyNetworksSchema } from '@objectstack/spec/system';
import type { ServerRateLimitConfig, StackServerConfig, StackServerSecurity, TrustedProxyNetworks } from '@objectstack/spec/system';

// Validate data
const result = ServerRateLimitConfigSchema.parse(data);
```

---

## ServerRateLimitConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `false`) | Enable rate limiting |
| **windowMs** | `integer` | optional (default: `60000`) | Time window in milliseconds |
| **maxRequests** | `integer` | optional (default: `100`) | Max requests per window |


---

## StackServerConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **security** | `{ rateLimit?: object }` | optional | Server-level security configuration. Today: the global inbound rate limit. |
| **trustProxy** | `false \| { networks: string[]; header?: Enum<'x-forwarded-for' \| 'x-real-ip'> }` | optional (default: `false`) | Believe `X-Forwarded-For` / `X-Real-IP` when identifying a caller, in the trusted-network form `{ networks: ['10.20.0.0/28'], header: 'x-forwarded-for' }`: the header is believed only from a connection inside `networks`, which lists the address of each reverse proxy you control and never a range clients connect from, since every address inside it is taken for a proxy; `X-Forwarded-For` is read from the right, past them, so it stays sound behind a proxy that appends to the header. `true` is refused: name the proxies. Left `false` (the default) the caller IP is the transport's own peer address, which a client cannot forge. One client-address rule, three consumers: the inbound rate limiter when `server.security.rateLimit.enabled` is set; the per-endpoint rate limiter of every declared endpoint (`apis:`) whose own `rateLimit` is enabled, whether or not the server-level one is; and the authentication plugin, whose IP allow-list (`allowed_ip_ranges`) judges and whose login audit stamps (`last_login_ip`) the same address. |

### Nested Shape: `StackServerConfig.security`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **rateLimit** | `{ enabled?: boolean; windowMs?: integer; maxRequests?: integer }` | optional | Global inbound rate limit. When `enabled`, every inbound request consumes from a token bucket derived from this budget (capacity = `maxRequests`, refill = `maxRequests / (windowMs / 1000)` tokens per second); an empty bucket answers 429 with a `Retry-After` header. The bucket is keyed by the RESOLVED PRINCIPAL, falling back to the caller IP for anonymous traffic — so one abusive session cannot exhaust another user's budget, and credential-stuffing traffic (which has no principal yet) is still metered per source. See `server.trustProxy` for how that IP is determined. `objectstack serve` applies it to the server it mounts; a server built with `@objectstack/hono`'s `createHonoApp` takes the same budget as that app's `rateLimit` option. |

### Nested Shape: `StackServerConfig.trustProxy`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **networks** | `string[]` | ✅ | The addresses or CIDR ranges (IPv4 or IPv6) of the reverse proxies this deployment runs, and nothing else. A forwarded header is believed only when the connection comes from inside these networks, and the walk of `X-Forwarded-For` skips every hop inside them: EVERY address inside them is taken for a proxy, so a range clients connect from does not belong here. A range wider than /8 (IPv4) or /7 (IPv6) is refused; an IPv4-mapped IPv6 range takes the IPv4 rule. |
| **header** | `Enum<'x-forwarded-for' \| 'x-real-ip'>` | optional (default: `"x-forwarded-for"`) | The one header those proxies set. `x-forwarded-for` (the default) is read right to left past the trusted hops; `x-real-ip` is read only when named here. The other header is never believed under this form. |


---

## StackServerSecurity

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **rateLimit** | `{ enabled?: boolean; windowMs?: integer; maxRequests?: integer }` | optional | Global inbound rate limit. When `enabled`, every inbound request consumes from a token bucket derived from this budget (capacity = `maxRequests`, refill = `maxRequests / (windowMs / 1000)` tokens per second); an empty bucket answers 429 with a `Retry-After` header. The bucket is keyed by the RESOLVED PRINCIPAL, falling back to the caller IP for anonymous traffic — so one abusive session cannot exhaust another user's budget, and credential-stuffing traffic (which has no principal yet) is still metered per source. See `server.trustProxy` for how that IP is determined. `objectstack serve` applies it to the server it mounts; a server built with `@objectstack/hono`'s `createHonoApp` takes the same budget as that app's `rateLimit` option. |

### Nested Shape: `StackServerSecurity.rateLimit`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `false`) | Enable rate limiting |
| **windowMs** | `integer` | optional (default: `60000`) | Time window in milliseconds |
| **maxRequests** | `integer` | optional (default: `100`) | Max requests per window |


---

## TrustedProxyNetworks

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **networks** | `string[]` | ✅ | The addresses or CIDR ranges (IPv4 or IPv6) of the reverse proxies this deployment runs, and nothing else. A forwarded header is believed only when the connection comes from inside these networks, and the walk of `X-Forwarded-For` skips every hop inside them: EVERY address inside them is taken for a proxy, so a range clients connect from does not belong here. A range wider than /8 (IPv4) or /7 (IPv6) is refused; an IPv4-mapped IPv6 range takes the IPv4 rule. |
| **header** | `Enum<'x-forwarded-for' \| 'x-real-ip'>` | optional (default: `"x-forwarded-for"`) | The one header those proxies set. `x-forwarded-for` (the default) is read right to left past the trusted hops; `x-real-ip` is read only when named here. The other header is never believed under this form. |


---

