---
'@objectstack/hono': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

feat(hono): `createHonoApp` gains the same inbound rate-limit lane as the main server

Clause-②: yes (widening)
Metadata-protocol: none

`createHonoApp` takes an optional `rateLimit` option in the shape `createDispatcherPlugin({ rateLimit })` takes, the budget as `server.security.rateLimit` declares it:

```ts
const app = createHonoApp({
  kernel,
  rateLimit: { budget: { enabled: true, windowMs: 60_000, maxRequests: 300 }, trustProxy: false },
});
```

Armed, it installs the main server's limiter on the app: a caller over budget is answered `429 RATE_LIMIT_EXCEEDED` with `Retry-After`, after CORS (the answer carries the CORS headers) and before every route the app registers, `/auth/*` included; `OPTIONS` is never metered. Callers are keyed by principal, else by the peer `transportPeerAddress` reports; counts live in the kernel `cache` service when one is registered. An armed budget the limiter cannot honour, a missing `budget` or a malformed trusted-network form of `trustProxy` (armed budget or not, as `createDispatcherPlugin` refuses it) makes `createHonoApp` throw. Without the option, or with `budget.enabled` not `true`, nothing is installed, as before.

`@objectstack/runtime` exports `createKernelInboundRateLimitMiddleware`, the one composition of that limiter over a kernel's services, which the dispatcher plugin now uses too, and `readTrustProxy` with its `ClientAddressTrust` type, the one reader of `server.trustProxy`; `rateLimit.trustProxy` is typed `ClientAddressTrust` on both doors. The dispatcher's warning for a budget on a kernel with no `http.server` names the `createHonoApp` option as the remedy. The `server.security.rateLimit` description names the option.
