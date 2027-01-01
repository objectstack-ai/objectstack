# Observability

> `@objectstack/runtime` ships pluggable observability primitives so production deployments can wire Prometheus / OpenTelemetry / Sentry without the framework taking a hard dependency on any of them.
>
> **See also:** [Production HTTP Hardening](./HARDENING.md) — security headers, rate limiting, CSRF, JWT/session lifecycle.

## TL;DR

`createDispatcherPlugin` automatically instruments every route it mounts with:

- **Error reporting** for 5xx (handler-thrown or via `errorResponseBase` side channel), with the request id attached.

**The request id** is made once per request at the **transport**, for every
route it serves: an incoming `X-Request-Id` is honored when valid, otherwise
`req_<uuid>` is minted, and the answer carries it. On a transport that makes
none (one without `IHttpServer.configureRequestId`), the dispatcher makes one
for its own routes only.

**`http_requests_total{method,route,status}`** (1 per request) and
**`http_request_duration_ms{method,route}`** are emitted at the **transport**,
through the `IHttpServer.afterResponse` observation seam — so they cover
*every* inbound request on the server (auth, REST data API, raw-app mounts,
requests a middleware refused with 429), not only the routes the dispatcher
registers. That is what keeps the two derived signals below consistent with
each other: a 5xx-rate panel and a p95-latency panel drawn over the same
traffic.

> **⚠️ `http_request_duration_ms` measures the REQUEST, not the handler.** It
> used to be emitted by the dispatcher's per-route wrapper and timed
> `await handler(req, res)`; it is now the transport's `elapsedMs` — from the
> transport first seeing the request to the response existing, so the
> middleware chain and body parse are included. Samples can only move UP.
> Compare p95 across that boundary deliberately. The `route` label is always the registered **pattern**
(`/api/v1/data/:id`), never the concrete path; requests no route matched are
labelled `unmatched`. Exactly one counter is armed per server (first wiring
wins), so handing one registry to both the transport plugin and the dispatcher
never double-counts.

> **A transport that does not implement the `afterResponse` seam reports no
> HTTP metrics.** On such a transport `http_requests_total` stays flat while
> traffic flows: zero there means "not instrumented", never "no traffic". Ask
> with `typeof server.afterResponse === 'function'` before reading absence as
> coverage. (The dispatcher degrades on those transports by counting its own
> routes, which is all it can see.) The shipped Hono adapter and the
> `@objectstack/http-conformance` node adapter both implement the seam.

Defaults are no-op (zero overhead). Inject real adapters via the `observability` config:

```ts
import { createDispatcherPlugin } from '@objectstack/runtime';

createDispatcherPlugin({
  observability: {
    metrics: myPromMetrics,             // implements MetricsRegistry
    errorReporter: mySentryReporter,    // implements ErrorReporter
    generateRequestId: () => crypto.randomUUID(),  // optional
    requestIdHeader: 'X-Request-Id',    // optional
  },
});
```

## MetricsRegistry contract

```ts
interface MetricsRegistry {
  counter(name: string, labels?: Record<string, string>, value?: number): void;
  histogram(name: string, value: number, labels?: Record<string, string>): void;
  gauge(name: string, value: number, labels?: Record<string, string>): void;
}
```

Naming follows Prometheus conventions (snake_case, unit suffix). All methods are
fire-and-forget; implementations **must not throw** on the hot path.

### Canonical metric names

```ts
import { RUNTIME_METRICS } from '@objectstack/runtime';

RUNTIME_METRICS.httpRequestsTotal       // 'http_requests_total'
RUNTIME_METRICS.httpRequestDurationMs   // 'http_request_duration_ms'
```

> **⛔ `http_request_errors_total` was RETIRED in 17.2.0 (#9834).** It is no
> longer declared in `SEMCONV`/`RUNTIME_METRICS` and nothing emits it — a panel
> or alert keyed on that name reads flat zero, which is the removal, not an
> outage.
>
> **Read the 5xx rate from `http_requests_total{status=~"5.."}` instead**, which
> the transport emits for *every* inbound surface. The retired counter was
> declared as a server-wide error signal but incremented only from the
> dispatcher's per-route wrapper, and only when a handler **threw** — so it
> missed auth, the REST data API and every error a handler answered politely
> through `errorResponseBase`, while counting thrown 4xx as errors. The
> replacement query is both wider and better defined. If what you actually want
> is the *unhandled-exception* rate rather than the 5xx rate, that signal is the
> `errorReporter` (below), which still fires on every 5xx throw.

### `cache_*` — a flat zero means "no configured consumer"

The `@objectstack/service-cache` adapters emit `cache_lookups_total`,
`cache_writes_total` and `cache_errors_total` (declared in `SEMCONV`, from
`@objectstack/observability`) on every call the `cache` service receives. The
adapters pick the host's metrics registry up automatically, so the emission
path is live as soon as `ObservabilityServicePlugin` is registered.

> **⚠️ A flat `cache_*` in a default install is CORRECT, not a blind spot —
> but it does not mean what a cache panel implies.** Nothing consults the
> `cache` service unconditionally: every production consumer is a rate-limit
> or budget counter store, each gated on a declaration somebody has to write
> — better-auth's per-IP counters (`rate_limit_max` /
> `rate_limit_window_seconds` in auth settings), the dispatcher's inbound
> rate limiter and its declarative per-endpoint buckets (an armed `rateLimit`
> budget; with none declared the dispatcher registers no limiter at all), and
> the per-number OTP send budget (reached only on an SMS send). Declare none
> of them and `cache_lookups_total` stays at 0 while the server handles
> traffic normally.
>
> So read a zero here as a question about **configuration**, never as a 0%
> hit rate or a broken adapter. This is the mirror image of the HTTP note
> above: there, zero means "not instrumented"; here, zero is a true count of
> a service nothing asked anything of. Before trusting a cache hit-rate
> panel, confirm at least one consumer above is actually armed.

### Prometheus adapter (prom-client)

```ts
import { register, Counter, Histogram } from 'prom-client';
import type { MetricsRegistry } from '@objectstack/runtime';

const counters = new Map<string, Counter>();
const histograms = new Map<string, Histogram>();

export const promMetrics: MetricsRegistry = {
  counter(name, labels = {}, value = 1) {
    let c = counters.get(name);
    if (!c) {
      c = new Counter({ name, help: name, labelNames: Object.keys(labels) });
      counters.set(name, c);
    }
    c.inc(labels, value);
  },
  histogram(name, value, labels = {}) {
    let h = histograms.get(name);
    if (!h) {
      h = new Histogram({
        name,
        help: name,
        labelNames: Object.keys(labels),
        buckets: [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000],
      });
      histograms.set(name, h);
    }
    h.observe(labels, value);
  },
  gauge(name, value, labels = {}) { /* analogous */ },
};

// Expose /metrics
fastify.get('/metrics', async (_req, reply) => {
  reply.type(register.contentType);
  return register.metrics();
});
```

> ⚠️ **Cardinality.** Never label by raw URL path (use the matched route
> template) or by user/org id. Both will blow up your TSDB.

### OpenTelemetry adapter

```ts
import { metrics } from '@opentelemetry/api';
import type { MetricsRegistry } from '@objectstack/runtime';

const meter = metrics.getMeter('objectstack-runtime');
const counters = new Map();
const histograms = new Map();

export const otelMetrics: MetricsRegistry = {
  counter(name, labels = {}, value = 1) {
    let c = counters.get(name);
    if (!c) {
      c = meter.createCounter(name);
      counters.set(name, c);
    }
    c.add(value, labels);
  },
  histogram(name, value, labels = {}) {
    let h = histograms.get(name);
    if (!h) {
      h = meter.createHistogram(name);
      histograms.set(name, h);
    }
    h.record(value, labels);
  },
  gauge(name, value, labels = {}) {
    // OTel gauges are async — typically you'd register an observable.
    // For point-in-time values, push to a metric you own outside this adapter.
  },
};
```

## ErrorReporter contract

```ts
interface ErrorReporter {
  captureException(error: unknown, context?: Record<string, unknown>): void;
}
```

The runtime calls this **only for 5xx responses**. 4xx are intentionally
excluded — client errors flood APM with noise and obscure real bugs. Track
them via the metrics counter (`http_requests_total{status="4xx"}`) instead.

Context passed by the dispatcher: `{ requestId, method, route }`. Reporters
are responsible for redacting sensitive fields from any additional context the
host wires in.

### Sentry adapter

```ts
import * as Sentry from '@sentry/node';
import type { ErrorReporter } from '@objectstack/runtime';

Sentry.init({ dsn: process.env.SENTRY_DSN });

export const sentryReporter: ErrorReporter = {
  captureException(err, ctx = {}) {
    Sentry.withScope(scope => {
      if (ctx.requestId) scope.setTag('request_id', String(ctx.requestId));
      if (ctx.method)    scope.setTag('method', String(ctx.method));
      if (ctx.route)     scope.setTag('route', String(ctx.route));
      Sentry.captureException(err);
    });
  },
};
```

### Datadog APM adapter

```ts
import tracer from 'dd-trace';
import type { ErrorReporter } from '@objectstack/runtime';

export const ddReporter: ErrorReporter = {
  captureException(err, ctx = {}) {
    const span = tracer.scope().active();
    if (span) {
      span.setTag('error', err);
      for (const [k, v] of Object.entries(ctx)) span.setTag(k, v);
    }
  },
};
```

## Request id correlation

Every response gets `X-Request-Id` (configurable header name). Handlers can
read it via `req.requestId`, and a settings change or reset stores it in its
audit rows. Plug it into your structured logger:

```ts
const handler = async (req, res) => {
  const log = logger.child({ requestId: req.requestId });
  log.info('processing', { userId: req.user?.id });
  // ...
};
```

The incoming header is validated against `^[A-Za-z0-9._:-]+$` and length
≤ 200; a malformed or longer id is replaced whole with a freshly-minted one,
never cut. This prevents log/header injection (`X-Request-Id: \r\nSet-Cookie: ...`).

In `sys_setting_audit` and `sys_platform_setting_audit` the audit row keeps a
valid request id of up to 128 characters, or none. The request id can come from
the caller. It helps to find a request; it does not prove who sent it.

## W3C Trace Context

The `parseTraceparent` helper is exported for hosts that want to wire the
incoming `traceparent` header into their OTel SDK:

```ts
import { parseTraceparent } from '@objectstack/runtime';

const tc = parseTraceparent(req.headers.traceparent);
if (tc) {
  // tc = { traceId, spanId, sampled }
  // Use with your OTel context — out of scope for the runtime itself.
}
```

We deliberately stop short of bundling OTel context propagation in the
runtime: the OTel API surface is large and host-specific (Node vs. edge vs.
browser), so we publish the parsing primitive and leave SDK wiring to the
host.

## Server-Timing (perf-tuning mode)

Per-request server-side timing can be surfaced to clients via the W3C
[`Server-Timing`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Server-Timing)
response header. The browser DevTools **Network → Timing** panel renders these
phases inline, which makes it trivial to see where wall-clock time went on a
slow request without attaching a profiler.

```
Server-Timing: parse;dur=0.4;desc="Body parse", auth;dur=42;desc="Identity/session", db;dur=210;desc="6 queries", hooks;dur=18;desc="3 hooks", serialize;dur=7;desc="Response serialize", handler;dur=280;desc="Route handler", total;dur=355;desc="Total server time"
```

Reading it: the request spent 42ms resolving identity, 210ms across **6** SQL
queries (the count is the number to watch — six sequential round-trips is the
usual culprit behind an inexplicably slow list), 18ms in **3** business hooks,
and 7ms serializing the response. `db` and `hooks` are aggregates — one member
carrying the summed duration and the event count, not one member per query.

The header discloses internal phase durations, which is helpful for profiling
but also lets a caller fingerprint the backend, so disclosure is **gated**.
There are two ways to turn it on:

**Global** — every response carries the header. Flip this in staging, or
briefly on a production environment under active investigation:

```ts
new HonoServerPlugin({ serverTiming: true });
```

…or, for the default `os serve` server (which constructs the plugin for you),
via the environment (`OS_PERF_TIMING=1` and the older `OS_SERVER_TIMING=true`
are equivalent):

```bash
OS_PERF_TIMING=1 os serve
```

**Per-request** — available by default (unless hard-disabled below), with **no
redeploy**: the caller sends the request header

```
X-OS-Debug-Timing: 1
```

and the `Server-Timing` header comes back **only** when the request resolves an
**admin/service identity** (a platform/tenant admin, a service token, or an
internal system call). An ordinary user who sends the header gets nothing back —
they can never pull timings, so this is safe to leave available on a live
environment. This is the path to reach for when diagnosing "why is *this* request
slow?" against a running environment.

For a per-query breakdown, an admin sends `json` instead:

```
X-OS-Debug-Timing: json
```

which adds an **admin-only** `X-OS-Debug-Timing-Detail` response header — compact
JSON listing the slowest SQL statements (by shape), the single slowest, and the
query count:

```json
{"db":{"count":6,"totalMs":210.3,"slowest":{"sql":"select * from widgets where id = ?","dur":88.1},"queries":[{"sql":"select * from widgets where id = ?","dur":88.1}, …]}}
```

The statements are **parametrized** — knex's `?` placeholders, never the
bindings — so the query *shape* (the useful part for spotting N round-trips) is
exposed while literal row values never leave the server. The detail is
**admin-only even under global mode**: an ordinary caller who sends `json` still
gets the basic `Server-Timing` header (if global mode is on) but never the
`X-OS-Debug-Timing-Detail` payload. The list is capped and the labels sanitized
to header-safe ASCII.

To hard-disable both paths (no middleware registered at all), set
`serverTiming: false` explicitly.

When timing is emitted, every response carries `total` (the whole request,
measured by an outer middleware) plus the sub-phases the request path records
out of the box:

| Member | Recorded by | Meaning |
|:---|:---|:---|
| `total` | Hono server middleware | Whole request, wall-clock. |
| `parse` | HTTP adapter | Request-body parsing. |
| `handler` | HTTP adapter | Route-handler execution. |
| `serialize` | HTTP adapter | Response JSON encoding. |
| `auth` | Dispatcher | Identity / session resolution — the prime suspect for unexplained data-API overhead. |
| `db` | SQL driver | Total SQL time across the request; `desc` is the **query count** (folded from knex's per-query events, attributed to the originating request via `AsyncLocalStorage` so it is correct under concurrency). The basic header carries no SQL text; individual **parametrized** statements appear only in the admin-only `X-OS-Debug-Timing: json` detail payload. |
| `hooks` | ObjectQL engine | Total business-hook execution time; `desc` is the hook count. |
| `meta` | REST `/meta` routes | Total metadata-read time across the request; `desc` is the **read count** (`meta;dur=0.7;desc="1 reads"`). |

`db` and `meta` are on every timed response, even one that ran no SQL or read no
metadata: such a response carries them as zero members (`db;dur=0;desc="0 queries"`,
`meta;dur=0;desc="0 reads"`). A missing member therefore means the response was
not timed at all, never that nothing was spent there.

Each phase is recorded through a request-scoped collector that is a no-op when
the mode is off, so every one of them costs nothing on the normal path. The
`db` / `hooks` aggregates fold high-frequency events into a single member via
`countServerTiming` (below) rather than emitting one member per event.

### Recording your own phases

Timing is collected through a request-scoped `AsyncLocalStorage` collector, so
any code on the request's async call chain can add a phase without threading a
request object through every layer. The free functions are cheap no-ops when
the feature is off, so they are safe to leave in place permanently:

```ts
import { measureServerTiming } from '@objectstack/observability';

const rows = await measureServerTiming('db', () => engine.find(query), 'Primary query');
// → adds `db;dur=<ms>;desc="Primary query"` to the response when perf-tuning is on.
```

`startServerTiming(name)` (returns an `end()` callback) and
`recordServerTiming(name, dur)` are also available for manual instrumentation.
For a phase that fires many times per request (per query, per hook), use
`countServerTiming(name, dur, unit)` — it folds every call into one aggregate
member `name;dur=<sum>;desc="<count> <unit>"` instead of flooding the header:

```ts
import { countServerTiming } from '@objectstack/observability';

// each call adds to the running total + count for `db`
countServerTiming('db', queryMs, 'queries'); // → db;dur=<sum>;desc="<n> queries"
```

## Go-live checklist

- [ ] `metrics` adapter configured and `/metrics` (Prometheus) or OTel
      exporter wired.
- [ ] Verified `http_requests_total{status="2xx"}` increments under load.
- [ ] Verified `http_requests_total{status="5xx"}` increments when an
      endpoint deliberately throws.
- [ ] Verified `http_request_duration_ms` histogram has non-empty buckets.
- [ ] If a `cache_*` panel or alert is wired: confirmed at least one cache
      consumer is armed (an auth `rate_limit_*` setting, a dispatcher or
      endpoint `rateLimit` budget, or the SMS OTP path). Otherwise a flat
      `cache_lookups_total` is the expected reading, not a fault to chase.
- [ ] `errorReporter` adapter configured and at least one synthetic 5xx
      reaches your APM dashboard.
- [ ] Verified 4xx does **not** flood the APM.
- [ ] Log records include `requestId` field; cross-checked one against the
      response `X-Request-Id` header.
- [ ] Alerts wired: error rate (`http_requests_total{status=~"5.."}` — **not**
      the retired `http_request_errors_total`, #9834), p95 latency per route.
- [ ] (Optional) `Server-Timing` verified in DevTools with global mode
      (`serverTiming: true` / `OS_PERF_TIMING=1`) on, confirmed **absent** for a
      normal request, confirmed the per-request `X-OS-Debug-Timing: 1` header
      returns timing **only** to an admin/service caller, and confirmed
      `X-OS-Debug-Timing: json` returns the `X-OS-Debug-Timing-Detail` payload
      **only** to an admin (never to an ordinary caller, even under global mode).
