# @objectstack/hono

## 19.2.0

### Patch Changes

- 2a8516c: fix(http): every request has one id, and a settings change or reset records it
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A setting changed or reset over HTTP never recorded which request did it:
  `request_id` on `sys_setting_audit` and `sys_platform_setting_audit` stayed
  empty, and the `config_change` row of `sys_audit_log` carried no `requestId`.
  The request had no id to record, because only the runtime dispatcher's own
  routes got one.
  
  - `@objectstack/plugin-hono-server` now makes the id, once per request, for
    every route it serves. Every answer carries `X-Request-Id` (the settings and
    data APIs, raw mounts, refusals and 404s included), and a handler or a
    middleware reads it as `req.requestId`. An app built with `createHonoApp`
    (`@objectstack/hono`) answers `X-Request-Id` by the same rule, always on that
    header. A request that passes both keeps one id, except on a runtime whose
    request headers cannot be written, where the outer one's id is answered.
  - Both settings audits record that id, and so does the log line of a settings
    route that fails with a 5xx.
  - `IHttpRequest.requestId` and `IHttpServer.configureRequestId` are new and
    optional in `@objectstack/spec/contracts`. A transport that implements
    neither is served as before: the dispatcher makes ids for its own routes.
  - `observability.requestIdHeader` and `observability.generateRequestId` now
    apply to every route of the main server, not only to the dispatcher's.
  
  Which ids are accepted does not change: a caller's `X-Request-Id` up to 200
  characters, and what a custom `generateRequestId` returns. In
  `sys_setting_audit` and `sys_platform_setting_audit` the audit row keeps a
  valid request id of up to 128 characters, or none.
  
  A handler that reads the `x-request-id` request header now finds the id of the
  request there, also when the caller sent none or an invalid one. A
  `generateRequestId` that throws no longer fails the request, and a
  `requestIdHeader` that is no valid header name falls back to `X-Request-Id` and
  is logged once at the start.
- Updated dependencies [3aeb26d]
- Updated dependencies [87dad36]
- Updated dependencies [2a8516c]
- Updated dependencies [404eae1]
- Updated dependencies [8c1dfcb]
- Updated dependencies [2a5112e]
- Updated dependencies [63a5c22]
- Updated dependencies [d960e5f]
- Updated dependencies [4f30195]
- Updated dependencies [e1bcb2f]
- Updated dependencies [ff843bd]
- Updated dependencies [479b934]
- Updated dependencies [8048c27]
- Updated dependencies [01c9835]
- Updated dependencies [2a37b2e]
- Updated dependencies [5fe871a]
- Updated dependencies [1241145]
- Updated dependencies [fa9bcef]
- Updated dependencies [0dba0fb]
- Updated dependencies [0c0f484]
- Updated dependencies [00da482]
- Updated dependencies [558c373]
- Updated dependencies [2d9df1c]
- Updated dependencies [774578e]
- Updated dependencies [9e695fb]
- Updated dependencies [c254a68]
- Updated dependencies [4eba238]
- Updated dependencies [fc92fa5]
- Updated dependencies [7791a05]
- Updated dependencies [30a1b49]
- Updated dependencies [7548772]
- Updated dependencies [43bc4f3]
- Updated dependencies [60618ea]
- Updated dependencies [b3a08cb]
- Updated dependencies [fdbb6d1]
- Updated dependencies [c69b5c7]
- Updated dependencies [b7ad9a0]
- Updated dependencies [a3f0ded]
- Updated dependencies [d346cb3]
- Updated dependencies [14ccb4f]
- Updated dependencies [76050a4]
- Updated dependencies [45bc6f2]
- Updated dependencies [edbb3a9]
- Updated dependencies [ef16051]
  - @objectstack/types@19.2.0
  - @objectstack/runtime@19.2.0
  - @objectstack/plugin-hono-server@19.2.0

## 19.1.0

### Minor Changes

- 63e4a8c: feat(spec)!: `server.trustProxy` names the trusted proxy networks; the bare `true` form is refused at boot, and a trusted range wider than `/8` (IPv4) or `/7` (IPv6) is refused
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none — no skill under `skills/**` teaches `server.trustProxy`; `content/docs/deployment/production-readiness.mdx`, `content/docs/permissions/authentication.mdx`, `content/docs/ui/forms.mdx`, `content/docs/protocol/kernel/http-protocol.mdx` and `docs/HARDENING.md` drop the `true` form in this change and say it is refused at boot; all but `content/docs/ui/forms.mdx` also state the trusted-range floor.
  Ruling-ref: maintainer decision of 2026-12-13 (04:36Z, the security seat's project thread), 「全按推荐,19.x 拒收」: `true` is refused within the 19 line, not at the next major; and maintainer decision of 2026-12-14 (06:27Z): a trusted range is no wider than `/8` for IPv4, under an IPv6 floor that keeps `fc00::/7`, `fe80::/10` and `::1` accepted (`/7` chosen).
  
  <!-- adr-0087: registered trust-proxy-true-refused, trust-proxy-range-floor -->
  
  **BREAKING** accept-set narrowing: `server.trustProxy` takes `false` (the default) or the trusted-network form `{ networks, header }`. The bare `true` is refused. No switch restores it.
  
  **This reverses a published timing.** 19.0.0's notes said `true` would be refused at boot "from the next major". By the maintainer's decision it is refused in this 19 minor instead, so a `^19` range meets the refusal on a routine update.
  
  - **Where it is refused.** `os validate` and `defineStack` refuse `server.trustProxy: true` at the key, with a sentence naming the trusted-network form. At boot, `readTrustProxy` (`@objectstack/plugin-auth/client-address`) refuses it, so a host handing `true` to `AuthPlugin`'s `trustProxy` option, to `createDispatcherPlugin`'s `rateLimit.trustProxy` or to `createHonoApp`'s `rateLimit.trustProxy`, does not start. `objectstack serve` no longer registers the dispatcher inside a catch, so the refusal fails the boot there too, where the server previously started with no dispatcher.
  - **FROM → TO.** FROM: `server: { trustProxy: true }`. TO: `server: { trustProxy: { networks: ['10.20.0.0/28'] } }`, listing the addresses or CIDR ranges of the reverse proxies the deployment runs (add `header: 'x-real-ip'` when they set that header instead of `X-Forwarded-For`). A deployment with no reverse proxy deletes the key.
  - **Types and exports.** `ClientAddressTrust` is `false | TrustedProxyNetworks`. `LEGACY_TRUST_PROXY_WARNING` is removed from `@objectstack/plugin-auth/client-address`, with the `warn` option of `resolveClientAddress` and of the runtime's `resolveRateLimitKey`: nothing is left for them to say.
    - A `true` handed directly to `resolveClientAddress` or `resolveRateLimitKey`, without `readTrustProxy`, is not refused: it is read as believing no forwarded header, the connection's own peer address.
  - **A trusted range is no wider than the floor.** This narrows 19.0.0's trusted-network form, which accepted any prefix length (1–32 for IPv4, 1–128 for IPv6). In that form, a range wider than `/8` (IPv4) or `/7` (IPv6) is refused, by `os validate` and `defineStack` at the entry and by `readTrustProxy` at boot; an IPv4-mapped IPv6 range (`::ffff:10.0.0.0/8`) takes the IPv4 rule, and a mapped range with a prefix length past 32 is refused as naming no range. A bare address, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`, `fe80::/10` and `::1` are accepted. FROM: a wider range. TO: the proxies' own addresses or the ranges they sit in, each within the floor. `os migrate meta --from 19.0` lists the entry `trust-proxy-range-floor`; there is no mechanical rewrite.
  - **Unchanged.** `false`, an absent key and every trusted-network form within the floor read as before.
  - **`@objectstack/hono` runtime support, stated.** Its README and package description say what is tested: Node is supported; Bun and Deno are untested; Cloudflare Workers and Vercel Edge are not supported by this package. The per-runtime `transportPeerAddress` table stays, as guidance for a host, not as a support statement. The statement changes no code.
  - **Upgrading with an IP allow-list set.** Clear `allowed_ip_ranges` before upgrading a deployment that declares `true`, write the trusted-network form naming every proxy, check the address the server establishes (the client-address read of the auth settings), then set the allow-list again: a form that leaves out a proxy makes the allow-list judge that proxy's address.
  
  Fix: replace `trustProxy: true` with `trustProxy: { networks: [...] }` naming your proxies, or delete it. `os migrate meta --from N.m`, given the release the app is on (for example `--from 19.0`, or `--from 18` from the 18 line), lists the entry `trust-proxy-true-refused`; there is no mechanical rewrite, because only the operator knows the proxies' addresses.

### Patch Changes

- 7608045: docs(hono): the README's "Embed into an existing Hono app" example now serves the API
  
  Clause-②: no
  Metadata-protocol: none
  
  The README embedded ObjectStack into an existing Hono app with `app.use('/api/*', objectStackMiddleware(kernel))`. That middleware only puts the kernel on the request context and answers no request, so an app copied from the example answered 404 to every API call. The example now mounts the app `createHonoApp` builds with `app.route('/', createHonoApp({ kernel, prefix: '/api' }))`, after any middleware of your own, and the Key Exports table describes `objectStackMiddleware` as what it is. The same correction is made to the per-class rate-limit recipe in `docs/HARDENING.md`. No code changes.
- e5cc244: fix(rest,runtime,client): an environment that is still starting answers the same retry signal at every door
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  A host that throws `{ statusCode: 503, retryAfterSeconds: 15 }` while an environment is still starting used to reach callers as a plain `503`, or as a `500` at some routes, with nothing to say that waiting would help. The answer is now a `503` whose body carries `retryable: true`, `retryStrategy: 'retry_after'` and `retryAfterSeconds`, with the same number in the standard `Retry-After` header. The fields sit beside `code`: at the top level of the flat `/data` envelope, inside `error` in the nested one.
  
  These fields on a `503` mean the request was not executed, so a write may be sent again too. That is the producer's promise: do not throw this shape from code that may already have written something. A `503` for a store that cannot be read carries none of the fields, as before, and there is no new error code.
  
  `ApiErrorSchema` declares the three fields as optional, with no default; `retryAfterSeconds` is a whole number above zero. A body that already used one of these names with another kind of value used to parse with the key dropped, and now fails to parse. `@objectstack/client` errors carry `retryable` and `retryAfterSeconds` from either envelope. Nothing to migrate.
- 2a46fdf: fix(deps): hono moves to ^4.13.26, and the Console is built with es-toolkit 1.53.1, the releases that fix two public advisories
  
  Clause-②: no
  Metadata-protocol: none
  
  `hono` 4.13.26 fixes GHSA-fchq-xxfc-3c5m: its AWS Lambda adapters put the `Host` header into the request URL without a check. No ObjectStack package imports those adapters, so a deployment on the Node server was not exposed. A host that mounts `@objectstack/hono` behind an Application Load Balancer through `hono/aws-lambda` should run `hono` 4.13.26 or later. The declared ranges move so that a downstream install lands on the fixed release too. The `@objectstack/hono` peer range on `hono` stays `^4.12.8`.
  
  `es-toolkit` 1.53.1 fixes GHSA-mc5p-3gj7-h877 in its `template` function. The Console reaches `es-toolkit` through its chart and diagram libraries, and neither of them calls `template`.
- b642f36: Clause-②: no
  Metadata-protocol: none
  
  fix(hono): every door into the auth service carries the transport peer
  
  `createHonoApp` reads the connecting peer with one reader: the host's
  `transportPeerAddress` when it supplied one, else the Node socket. The
  `/auth/*` mount already handed that peer to the auth service. The dispatcher
  catch-all (`${prefix}/*`) and the mount's dispatcher fallback now hand the
  dispatcher the same peer, as `IHttpRequest.remoteAddress` on the request,
  which is where its `/auth` domain and its identity step read it. With no peer
  reported the request carries none. No new option; no change for a host that
  reads no peer.
- b9f0b6e: feat(hono): `createHonoApp` takes a host-supplied transport peer reader
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `createHonoApp` gains a `transportPeerAddress` option: a function that returns the connecting peer's address for a request. A host on a runtime without a Node socket (Bun, Deno, Cloudflare Workers, Vercel and other edge runtimes) supplies the transport peer here, in code, typically from its runtime's Hono `getConnInfo` helper:
  
  ```ts
  import { getConnInfo } from 'hono/deno';
  
  const app = createHonoApp({ kernel, transportPeerAddress: (c) => getConnInfo(c).remote.address });
  ```
  
  Supplied, it is the only source of the peer this app hands the auth service. An answer that is not a non-empty string, or a throw, means "no peer"; a value that is not a function makes `createHonoApp` throw. Unset, the peer is the Node socket, read exactly as before, so a Node host changes nothing. The package README maps each runtime to its helper.
- 4b50c2e: feat(hono): `createHonoApp` gains the same inbound rate-limit lane as the main server
  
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
- Updated dependencies [3342d36]
- Updated dependencies [f2a3ef3]
- Updated dependencies [101585b]
- Updated dependencies [a173a3c]
- Updated dependencies [3c36c35]
- Updated dependencies [9558a2c]
- Updated dependencies [2586315]
- Updated dependencies [3c0db9d]
- Updated dependencies [c75cc19]
- Updated dependencies [65a3ada]
- Updated dependencies [f5090f7]
- Updated dependencies [262f3d2]
- Updated dependencies [20a0f20]
- Updated dependencies [8aa4747]
- Updated dependencies [2080339]
- Updated dependencies [9fd2f02]
- Updated dependencies [cacbc0f]
- Updated dependencies [35b28d6]
- Updated dependencies [bf52b7a]
- Updated dependencies [52311bb]
- Updated dependencies [465d011]
- Updated dependencies [e4763ed]
- Updated dependencies [e3095d5]
- Updated dependencies [d1e10d1]
- Updated dependencies [61864b9]
- Updated dependencies [df9fddd]
- Updated dependencies [1555f9c]
- Updated dependencies [36d4659]
- Updated dependencies [b2ba440]
- Updated dependencies [896a77f]
- Updated dependencies [23997ba]
- Updated dependencies [83697e6]
- Updated dependencies [0302b6c]
- Updated dependencies [2f0afd3]
- Updated dependencies [3918944]
- Updated dependencies [6ac6bc0]
- Updated dependencies [a2a26ab]
- Updated dependencies [4d8be2c]
- Updated dependencies [a509018]
- Updated dependencies [b9e6c45]
- Updated dependencies [91158f3]
- Updated dependencies [5ea6c4c]
- Updated dependencies [5e170d4]
- Updated dependencies [577b3b0]
- Updated dependencies [c40cc3d]
- Updated dependencies [0d58aee]
- Updated dependencies [bb3f4c3]
- Updated dependencies [7df350d]
- Updated dependencies [8ad74a9]
- Updated dependencies [c596704]
- Updated dependencies [c4ade50]
- Updated dependencies [1e587b6]
- Updated dependencies [774f1f8]
- Updated dependencies [aae9bdb]
- Updated dependencies [9e0685d]
- Updated dependencies [d7aa411]
- Updated dependencies [9619945]
- Updated dependencies [5d5271b]
- Updated dependencies [dfadfc2]
- Updated dependencies [092fcd5]
- Updated dependencies [78eeb8f]
- Updated dependencies [7a7d3b2]
- Updated dependencies [18bd119]
- Updated dependencies [d7f7290]
- Updated dependencies [3403d33]
- Updated dependencies [2849019]
- Updated dependencies [cb8da87]
- Updated dependencies [d802299]
- Updated dependencies [da69403]
- Updated dependencies [f12bc7b]
- Updated dependencies [4c89bcd]
- Updated dependencies [4502342]
- Updated dependencies [91337af]
- Updated dependencies [5db01f4]
- Updated dependencies [1acd044]
- Updated dependencies [8f98dda]
- Updated dependencies [17500a7]
- Updated dependencies [3cec4b3]
- Updated dependencies [a03b7e8]
- Updated dependencies [6a80e41]
- Updated dependencies [0dcfc43]
- Updated dependencies [b595f37]
- Updated dependencies [8674aba]
- Updated dependencies [e7d9e67]
- Updated dependencies [e1f47ae]
- Updated dependencies [8036882]
- Updated dependencies [f887ed7]
- Updated dependencies [e0cb389]
- Updated dependencies [0d137ee]
- Updated dependencies [1f1b2db]
- Updated dependencies [64108f3]
- Updated dependencies [bc20a7d]
- Updated dependencies [b31aa29]
- Updated dependencies [bb80438]
- Updated dependencies [b31205a]
- Updated dependencies [1c32ef5]
- Updated dependencies [ada6154]
- Updated dependencies [69ac64e]
- Updated dependencies [6ebf7ec]
- Updated dependencies [a0a5ba3]
- Updated dependencies [4b8ffc9]
- Updated dependencies [1e6c3e8]
- Updated dependencies [e5cc244]
- Updated dependencies [cc0f275]
- Updated dependencies [c028a68]
- Updated dependencies [c986559]
- Updated dependencies [acf5afc]
- Updated dependencies [f0f18a8]
- Updated dependencies [1bfdf93]
- Updated dependencies [e4f4935]
- Updated dependencies [4f8503d]
- Updated dependencies [71704b6]
- Updated dependencies [af74c0e]
- Updated dependencies [87ff483]
- Updated dependencies [502e36c]
- Updated dependencies [01c0ba0]
- Updated dependencies [0855a71]
- Updated dependencies [0498a31]
- Updated dependencies [75061c3]
- Updated dependencies [0f8e0ca]
- Updated dependencies [273dd8e]
- Updated dependencies [94840c9]
- Updated dependencies [c040c39]
- Updated dependencies [ffb6be5]
- Updated dependencies [791d80c]
- Updated dependencies [9890078]
- Updated dependencies [e21a7a8]
- Updated dependencies [822c535]
- Updated dependencies [61343a3]
- Updated dependencies [383c7f2]
- Updated dependencies [3dcc5fc]
- Updated dependencies [8981e05]
- Updated dependencies [502fe49]
- Updated dependencies [94b3081]
- Updated dependencies [1106e5b]
- Updated dependencies [b6976f8]
- Updated dependencies [ed5d1b5]
- Updated dependencies [c23098c]
- Updated dependencies [c2e58b6]
- Updated dependencies [87c4dab]
- Updated dependencies [fc0f669]
- Updated dependencies [90b2f7c]
- Updated dependencies [9e9f40b]
- Updated dependencies [6fc662d]
- Updated dependencies [2051878]
- Updated dependencies [5379f01]
- Updated dependencies [2ccfb14]
- Updated dependencies [0b5944f]
- Updated dependencies [09ad21f]
- Updated dependencies [4b5af49]
- Updated dependencies [37e9738]
- Updated dependencies [993031a]
- Updated dependencies [93afcf2]
- Updated dependencies [a19eb90]
- Updated dependencies [6dc38fb]
- Updated dependencies [0b65c35]
- Updated dependencies [9822696]
- Updated dependencies [12ae40f]
- Updated dependencies [b689ef7]
- Updated dependencies [4ed816a]
- Updated dependencies [1ad747f]
- Updated dependencies [3666405]
- Updated dependencies [dcefe50]
- Updated dependencies [53d74a3]
- Updated dependencies [a0a380c]
- Updated dependencies [afdbeac]
- Updated dependencies [3ebd94c]
- Updated dependencies [be3fde5]
- Updated dependencies [8b513a1]
- Updated dependencies [d5bed1b]
- Updated dependencies [bca8268]
- Updated dependencies [9a8401c]
- Updated dependencies [4a5e3c4]
- Updated dependencies [21c4f11]
- Updated dependencies [f413c43]
- Updated dependencies [b8ab7bb]
- Updated dependencies [6968906]
- Updated dependencies [b508016]
- Updated dependencies [68bd55e]
- Updated dependencies [397ffff]
- Updated dependencies [2a46fdf]
- Updated dependencies [1567efd]
- Updated dependencies [62fad27]
- Updated dependencies [dc8ac5f]
- Updated dependencies [150a8f1]
- Updated dependencies [0dd1b6e]
- Updated dependencies [4daaa26]
- Updated dependencies [1c5f574]
- Updated dependencies [3213bdd]
- Updated dependencies [b156524]
- Updated dependencies [8a31f1f]
- Updated dependencies [ab7c0ab]
- Updated dependencies [f8dbcfd]
- Updated dependencies [663dbca]
- Updated dependencies [49b8efb]
- Updated dependencies [eb6a1f1]
- Updated dependencies [fa213c7]
- Updated dependencies [8b51bd5]
- Updated dependencies [524d99e]
- Updated dependencies [cac5fed]
- Updated dependencies [c79f946]
- Updated dependencies [ffabac8]
- Updated dependencies [28fd4bc]
- Updated dependencies [40cbb80]
- Updated dependencies [96a4e1c]
- Updated dependencies [39f8cd5]
- Updated dependencies [02f5977]
- Updated dependencies [8b34a70]
- Updated dependencies [e2e9bd3]
- Updated dependencies [d1d4aea]
- Updated dependencies [df72c1b]
- Updated dependencies [490bf6f]
- Updated dependencies [dcbc9a6]
- Updated dependencies [89dffad]
- Updated dependencies [3775622]
- Updated dependencies [c99b1c3]
- Updated dependencies [c0a96ed]
- Updated dependencies [a775911]
- Updated dependencies [3bebc0f]
- Updated dependencies [3357a24]
- Updated dependencies [8f637fe]
- Updated dependencies [35d0ed2]
- Updated dependencies [617d557]
- Updated dependencies [7e78a4d]
- Updated dependencies [bf6ae59]
- Updated dependencies [f0c3a97]
- Updated dependencies [8365b9f]
- Updated dependencies [bc14365]
- Updated dependencies [4b50c2e]
- Updated dependencies [67f673c]
- Updated dependencies [27342ed]
- Updated dependencies [e46e723]
- Updated dependencies [40bbd9b]
- Updated dependencies [b26f06f]
- Updated dependencies [3af3191]
- Updated dependencies [58cd18d]
- Updated dependencies [33e8b13]
- Updated dependencies [2c126c1]
- Updated dependencies [ebb175a]
- Updated dependencies [adcf39b]
- Updated dependencies [cdaafd2]
- Updated dependencies [ce32b01]
- Updated dependencies [c8f29ed]
- Updated dependencies [a85c9ff]
- Updated dependencies [43e8d62]
- Updated dependencies [7ec651c]
- Updated dependencies [160f4db]
- Updated dependencies [38391a9]
- Updated dependencies [ca6b61b]
- Updated dependencies [9e5e5c4]
- Updated dependencies [53a5e3e]
- Updated dependencies [08128a2]
- Updated dependencies [6f97086]
- Updated dependencies [89315ce]
- Updated dependencies [ba0d567]
- Updated dependencies [1cc1eb5]
- Updated dependencies [15428bd]
- Updated dependencies [d5a63a5]
- Updated dependencies [c2eeb93]
- Updated dependencies [b0396a2]
- Updated dependencies [d29f99d]
- Updated dependencies [fe2471e]
- Updated dependencies [b046d89]
- Updated dependencies [15428bd]
- Updated dependencies [63e4a8c]
  - @objectstack/runtime@19.1.0
  - @objectstack/plugin-hono-server@19.1.0
  - @objectstack/types@19.1.0

## 19.0.0

### Patch Changes

- c2436f0: fix(hono): authenticated answers are private to the caller
  
  Clause-②: yes
  Metadata-protocol: none
  
  An answer under the API namespace to a request that carries a credential (`Cookie`, `Authorization`, `X-Api-Key`, `X-Admin-Session-Token`) is now sent with `Cache-Control: private, no-store`, and its `Vary` names `Cookie` and `Authorization` (plus any other credential header the request carried) merged with the values it already had. Error answers to such a request carry the same policy. A route that set its own private policy (`private, …` or `no-store`, such as the metadata reads' `private, no-cache`) keeps it, a replaced policy keeps its `no-transform` (`private, no-store, no-transform`), a route that declares its answer `public` is left as it is, a `304` is left as sent, and anonymous answers and paths outside the API namespace are unchanged. Both HTTP doors install it: `HonoHttpServer` and `createHonoApp`.
  
  The API namespace is `/api` plus each door's configured mount points: `createHonoApp`'s `prefix`; on `HonoServerPlugin`, its `restConfig.api.basePath` / `apiPath` and the auth service's base path. A deployment that moves the REST plugin's base or the dispatcher's `prefix` outside `/api` names that base to `HonoServerPlugin` as well, or calls `HonoHttpServer.addApiNamespace(base)`.
  
  `@objectstack/plugin-hono-server` exports the lane as `installCredentialedAnswerCache(app, { prefix? })`, which returns its `ApiNamespaceReach`, with `CREDENTIALED_ANSWER_CACHE_CONTROL`, `CREDENTIAL_REQUEST_HEADERS` and `CREDENTIAL_VARY_HEADERS`; `HonoHttpServer` gains `addApiNamespace(prefix)`.
- 98099ea: fix: an error answer whose body carries a `userMessage` sends `Vary: Accept-Language`
  
  Clause-②: yes (widening) — `@objectstack/types` gains the exports `LOCALIZED_ANSWER_VARY` and `answerVariesByLanguage`
  Metadata-protocol: none
  
  A refusal's `userMessage` is written in the caller's language: the request's `Accept-Language` first, then the workspace default. The by-id read `GET /api/v1/data/:object/:id` answers a missing or unreadable record with `404 RECORD_NOT_FOUND` and such a sentence, and a `404` is cacheable by default. The answer did not say it depends on the request's language, so a cache could hand one caller's language to another.
  
  Every exit that renders a refusal body now adds `Accept-Language` to `Vary` when that body carries a `userMessage`, whatever the status:
  
  - **`@objectstack/rest`.** The `/data` read routes (`GET /data/:object` and `GET /data/:object/:id`).
  - **`@objectstack/hono`.** `createHonoApp`'s two catch arms, for a declared throw.
  - **`@objectstack/runtime`.** The dispatcher plugin's exit for a throw that leaves `dispatch()`.
  
  The token is appended, so a `Vary` another layer writes (`Origin`, `Accept-Encoding`) keeps its tokens. A refusal without a `userMessage` is unchanged. `@objectstack/types` exports the one predicate the three exits ask, `answerVariesByLanguage(body)`, which reads the flat body and the nested ADR-0112 body alike, and the header token `LOCALIZED_ANSWER_VARY`. Nothing to migrate.
- bd46e3d: fix(runtime,hono): an error answer a dispatcher domain returns with a `userMessage` says it varies by `Accept-Language`
  
  Clause-②: no
  Metadata-protocol: none
  
  An error answer whose body carries a `userMessage` is in the caller's language, so it now carries `Vary: Accept-Language`, as the thrown refusals already do. This covers the answers a dispatcher domain catches and composes itself: `HttpDispatcher.errorFromThrown`, a `deps.error` call carrying a `userMessage` (the automation resume and trigger doors' `FLOW_FAILED`), the `/actions` door, and the dispatch foot's marked `PERMISSION_DENIED`. Both exits that send such an answer ask the body: `@objectstack/runtime`'s dispatcher plugin and `@objectstack/hono`'s `createHonoApp`. The token is appended, so a `Vary` that CORS, compression or the route writes keeps its own tokens. Status codes, error codes and bodies are unchanged, and an answer with no `userMessage` gets no new header.
- Updated dependencies [1a55571]
- Updated dependencies [c2436f0]
- Updated dependencies [8236d9b]
- Updated dependencies [9abc732]
- Updated dependencies [4c2d8d7]
- Updated dependencies [a998964]
- Updated dependencies [f3028c5]
- Updated dependencies [cceb5c6]
- Updated dependencies [d558de0]
- Updated dependencies [4ffe9d3]
- Updated dependencies [f796089]
- Updated dependencies [2d33205]
- Updated dependencies [78f3ab2]
- Updated dependencies [3c038eb]
- Updated dependencies [4d5cfa9]
- Updated dependencies [5ecf937]
- Updated dependencies [96faf44]
- Updated dependencies [961f474]
- Updated dependencies [8596c80]
- Updated dependencies [cf4d9b2]
- Updated dependencies [ec227fc]
- Updated dependencies [8856afc]
- Updated dependencies [65b67be]
- Updated dependencies [1caee8c]
- Updated dependencies [dbb2f68]
- Updated dependencies [467b13b]
- Updated dependencies [53c9575]
- Updated dependencies [fcbebf2]
- Updated dependencies [ea58563]
- Updated dependencies [7c122ff]
- Updated dependencies [fe19096]
- Updated dependencies [81f2ff8]
- Updated dependencies [c4d6acc]
- Updated dependencies [c261a7c]
- Updated dependencies [81c68b3]
- Updated dependencies [ddceb22]
- Updated dependencies [d463c46]
- Updated dependencies [ac43336]
- Updated dependencies [a3ee862]
- Updated dependencies [58b513a]
- Updated dependencies [3f568c1]
- Updated dependencies [573a376]
- Updated dependencies [cbc06ff]
- Updated dependencies [70f454a]
- Updated dependencies [8644ce7]
- Updated dependencies [e343ab7]
- Updated dependencies [8aecf6d]
- Updated dependencies [b1c41e5]
- Updated dependencies [021524c]
- Updated dependencies [129e637]
- Updated dependencies [76eea0f]
- Updated dependencies [6cfb782]
- Updated dependencies [84b1e0c]
- Updated dependencies [51b67f1]
- Updated dependencies [9c57bd2]
- Updated dependencies [adb65d1]
- Updated dependencies [f42afe7]
- Updated dependencies [2a6f26a]
- Updated dependencies [ddd5941]
- Updated dependencies [b7dee0e]
- Updated dependencies [7e9c50c]
- Updated dependencies [f131c83]
- Updated dependencies [ebac615]
- Updated dependencies [d58bf7a]
- Updated dependencies [dbe0716]
- Updated dependencies [bebc2cf]
- Updated dependencies [8d60333]
- Updated dependencies [c279520]
- Updated dependencies [712df42]
- Updated dependencies [be61425]
- Updated dependencies [6b7b305]
- Updated dependencies [1bc265f]
- Updated dependencies [92b4167]
- Updated dependencies [14badad]
- Updated dependencies [54dc93a]
- Updated dependencies [5e1d58a]
- Updated dependencies [440574f]
- Updated dependencies [b620c4b]
- Updated dependencies [98099ea]
- Updated dependencies [9609c13]
- Updated dependencies [da08375]
- Updated dependencies [32dc5d8]
- Updated dependencies [ecd10e9]
- Updated dependencies [93fa911]
- Updated dependencies [898b056]
- Updated dependencies [887f4de]
- Updated dependencies [bd46e3d]
- Updated dependencies [c665d05]
- Updated dependencies [d95948d]
- Updated dependencies [a549983]
- Updated dependencies [923c406]
- Updated dependencies [6c5a317]
- Updated dependencies [f5f77c8]
- Updated dependencies [0771cdd]
- Updated dependencies [d89d3e2]
- Updated dependencies [c35318c]
- Updated dependencies [1dccbb1]
- Updated dependencies [b993a58]
- Updated dependencies [e542b7b]
- Updated dependencies [a5e71ae]
- Updated dependencies [2d6102c]
- Updated dependencies [4b57756]
- Updated dependencies [670bc89]
- Updated dependencies [0fff9ae]
- Updated dependencies [270d160]
- Updated dependencies [3c3a154]
- Updated dependencies [4a3b532]
- Updated dependencies [7814822]
- Updated dependencies [cef9a80]
- Updated dependencies [93a189f]
- Updated dependencies [c99c8a5]
- Updated dependencies [bb2c500]
- Updated dependencies [c8bfac1]
- Updated dependencies [259cc46]
- Updated dependencies [259cc46]
- Updated dependencies [d412014]
- Updated dependencies [28d9947]
- Updated dependencies [c24c527]
- Updated dependencies [1d3472c]
- Updated dependencies [e090bdd]
- Updated dependencies [c0847eb]
- Updated dependencies [03e32b3]
- Updated dependencies [5a6c3bf]
- Updated dependencies [77cffda]
- Updated dependencies [c448c61]
- Updated dependencies [a071255]
- Updated dependencies [9fd31c7]
- Updated dependencies [5d8d69d]
- Updated dependencies [c8bb9a5]
- Updated dependencies [793e077]
- Updated dependencies [f72f335]
- Updated dependencies [425f170]
- Updated dependencies [c059e60]
- Updated dependencies [92b9906]
- Updated dependencies [560b558]
- Updated dependencies [595e9cb]
- Updated dependencies [64b278e]
- Updated dependencies [d2bc1ff]
- Updated dependencies [d5be690]
  - @objectstack/runtime@19.0.0
  - @objectstack/plugin-hono-server@19.0.0
  - @objectstack/types@19.0.0

## 18.6.0

### Patch Changes

- Updated dependencies [1f923d7]
- Updated dependencies [afba96e]
- Updated dependencies [66f6638]
- Updated dependencies [2068e03]
- Updated dependencies [f7b2d02]
- Updated dependencies [60fca0f]
- Updated dependencies [d6b1c2e]
- Updated dependencies [2539ad9]
- Updated dependencies [d10f652]
- Updated dependencies [6cc3f97]
- Updated dependencies [0e2e4f5]
- Updated dependencies [162fe54]
- Updated dependencies [6fb3d0c]
- Updated dependencies [89d5a41]
- Updated dependencies [c4c0794]
- Updated dependencies [227ae36]
- Updated dependencies [11e0441]
- Updated dependencies [c77f8ca]
- Updated dependencies [1a30a17]
- Updated dependencies [d0348cf]
- Updated dependencies [4fb8790]
- Updated dependencies [62d9d0d]
- Updated dependencies [e61af97]
- Updated dependencies [99bd220]
- Updated dependencies [583bbf3]
- Updated dependencies [9cf74ae]
- Updated dependencies [4771d66]
- Updated dependencies [6c1f9b3]
- Updated dependencies [aa0fde3]
- Updated dependencies [46991d0]
- Updated dependencies [743308b]
- Updated dependencies [0ad377c]
- Updated dependencies [8319820]
- Updated dependencies [0593356]
- Updated dependencies [e735892]
- Updated dependencies [6eceb46]
  - @objectstack/runtime@18.6.0
  - @objectstack/plugin-hono-server@18.6.0
  - @objectstack/types@18.6.0

## 18.5.0

### Patch Changes

- 895ace4: docs(plugin-hono-server, hono): say which `304` answers carry `Vary: Accept-Encoding`, and that the hosted door leaves compression to the platform or CDN (#32565, #32536)
  
  Clause-②: no
  Metadata-protocol: none
  
  No runtime behaviour changes; the READMEs both packages ship now say what the server does.
  
  - `@objectstack/plugin-hono-server`: the README said every `304` for a compressible response carries `Vary: Accept-Encoding`. The server decides from the answer it sends, not from the `200` the `304` stands for, so a `304` carries that `Vary` only when it carries a compressible `Content-Type` of its own. A dispatcher answer written with `res.json()` does; a bare `304` with only `ETag` and `Cache-Control` (the Console's static files answer one) does not. A cache refreshing a stored answer from a `304` keeps the stored `Vary`, so no cached answer is wrong. A new test pins both shapes.
  - `@objectstack/hono`: `createHonoApp`, the hosted door for edge runtimes, does not compress responses and sends no `Vary: Accept-Encoding`. Compression there is the job of the platform or CDN in front of the app, as ruled on #32155 (ruling Y′). The README now says so, and asks operators to check that their host compresses and keeps the `ETag` unchanged.
- d4fbb4d: fix(deps)!: hono moves to ^4.13.16 and @hono/node-server to ^2.1.6, the releases that fix seven public advisories; a request path holding a backslash is answered 400
  
  Clause-②: yes (narrowing) — `@hono/node-server` 2.1.6 answers `400 Bad Request` to a request whose path (the part before `?`) holds a backslash, before any route runs. Up to 2.1.5 the backslash was rewritten to `/` and the request reached the route that path names. A backslash after `?` is query data and answers as before. One more edge moves in the same transport: a streamed response whose body stream errors within its first two reads used to be sent as a truncated `200`, and is now a `500` (`text/plain`) with the socket closed. Of ours, only a raw stream passthrough (the AI and MCP stream results) can meet it; the SSE path and the adapter's stream writer never error their stream. No other status, header, body or error text of ours moves; the request-body limit (`413 PAYLOAD_TOO_LARGE`) answers as before.
  Metadata-protocol: none
  Skills-docs: none — no skill under `skills/**` and no page under `content/docs/**` teaches request-path spelling at the HTTP door; the moved answer is the transport refusing a malformed request line.
  
  <!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value, metadata type, stored row or export is added, removed, renamed or re-shaped. What moves is the Node transport refusing a request line whose path holds a backslash, so there is nothing for an author or an operator to migrate. -->
  
  **BREAKING** for a client that sends a backslash inside a URL path, such as `GET /api/v1/data\account`: the Node server now answers `400 Bad Request` where it used to route the request as `/api/v1/data/account`. Browsers and WHATWG-URL clients (`fetch`, undici) already turn a backslash into `/` before sending; other clients, `curl` among them, send it as written and meet this. Send the path with `/`.
  
  The fixed advisories: `hono` GHSA-3gg2-335m-rxc6, GHSA-46wx-v44x-9hh2, GHSA-4h7h-rv7c-7m2v, GHSA-4m76-xfj5-7975 and GHSA-h7mg-cq63-vhpq (fixed in 4.13.16); `@hono/node-server` GHSA-jpvv-r467-5p4w and GHSA-qv5m-9pm6-hqp3 (fixed in 2.1.6). The declared ranges move so that a downstream install, which never sees this workspace's overrides, lands on the fixed releases too. The `@objectstack/hono` peer range on `hono` stays `^4.12.8`.
- 67274ac: fix(plugin-hono-server, hono)!: a request body over the server's limit is answered 413 PAYLOAD_TOO_LARGE and is not read past the limit
  
  Clause-②: yes (narrowing) — a JSON, form or other body over 10 MiB that both HTTP doors read today is answered `413 PAYLOAD_TOO_LARGE`, unread past the limit, unless an operator raises the limit. The published surface also widens: `HonoPluginOptions.maxRequestBodyBytes`, `createHonoApp`'s `maxRequestBodyBytes` option, `HonoHttpServer.setMaxRequestBodyBytes()` / `getMaxRequestBodyBytes()`, the `OS_HTTP_MAX_BODY_BYTES` environment variable, and the `body-limit` exports of `@objectstack/plugin-hono-server`.
  Metadata-protocol: none
  Skills-docs: follow-up owed — content/docs/api/error-catalog.mdx (the `VALIDATION_ERROR` callout) and content/docs/protocol/kernel/error-handling.mdx (the 413 row) list the causes of `413 PAYLOAD_TOO_LARGE` and do not yet name a request body over the server's limit, nor `maxRequestBodyBytes` / `OS_HTTP_MAX_BODY_BYTES`; no file under `skills/**` teaches a request-body limit.
  
  <!-- adr-0087: not-required (no-migration-prescription) no metadata an author writes changes and no stored row is rewritten: the limit bounds what the HTTP doors read from a request, and an operator raises it with an option or an environment variable -->
  
  **BREAKING** for a client that sends a JSON, form or other request body over 10 MiB to a data, API or auth route: that request is now answered `413 PAYLOAD_TOO_LARGE` instead of being read.
  
  - **Who moves.** The operator of a deployment whose clients send bodies that large. Raise the limit: `maxRequestBodyBytes` (in bytes) on `HonoServerPlugin` or `createHonoApp`, `HonoHttpServer.setMaxRequestBodyBytes()` on an embedded adapter, or the `OS_HTTP_MAX_BODY_BYTES` environment variable. Or send the content as a file through a storage upload door, which keeps its own limit.
  - **File uploads** through the storage doors (the presigned raw PUT, the chunk PUT and the upload link, one file or several) see no change: they stay bounded by `max_upload_mb`.
  
  Both HTTP doors, the self-hosted server (`@objectstack/plugin-hono-server`) and `createHonoApp` (`@objectstack/hono`), now hold one request-body limit, 10 MiB by default. A request that declares a `Content-Length` over the limit is not read at all. A body with no declared length is counted while it is read, and reading stops once it passes the limit. In both cases the request is answered `413` with the registered code `PAYLOAD_TOO_LARGE`. A body of exactly the limit is read as before. The limit covers every reader of the body, not only the doors' own JSON and form parsing: routes mounted on the raw Hono app, and requests the doors forward whole to the auth service or to a domain, read through it as well. A route that never reads the body still reads nothing.
  
  To change the limit, set `maxRequestBodyBytes` (in bytes) on `HonoServerPlugin`, call `HonoHttpServer.setMaxRequestBodyBytes()` on an embedded adapter, or pass `maxRequestBodyBytes` to `createHonoApp`. Without an option, the `OS_HTTP_MAX_BODY_BYTES` environment variable sets it. A value that is not a positive whole number of bytes fails the boot instead of serving with no limit or the wrong one.
  
  Upload doors keep their own limit. The storage byte doors (the presigned raw PUT, the chunk PUT and the upload-link PUT) read the raw bytes through `IHttpRequest.rawBody()`, which still serves the whole body, so a file is bounded by the storage `max_upload_mb` setting exactly as before, even when that is larger than the request-body limit.
  
  The upload link's several-file form is bounded by that door's own form limit (each file within `max_upload_mb`, times the files the link takes, plus the form's framing), not by the request-body limit. A route that is refused `req.body` for size and then reads `rawBody()` takes the read over under its own bound, and its own answer stands.
- e540baf: fix: a deployed runtime tells search engines not to index its API and Console
  
  Clause-②: yes (widening) — new export `installApiNoindex` from `@objectstack/plugin-hono-server`, which `createHonoApp` (`@objectstack/hono`) now installs; every answer under `/api/` and `/_console/` gains an `X-Robots-Tag: noindex, nofollow` header (the public form page `/_console/f/<slug>` excepted), Console documents gain a `<meta name="robots" content="noindex, nofollow">` tag, and `GET /robots.txt`, which answered 404 on a Console-serving runtime that defines none, now answers a default file. Nothing that was served before is refused.
  Metadata-protocol: none
  
  Search engines were crawling runtime surfaces of deployed ObjectStack instances: Console sign-in pages, the anonymous `GET /api/v1/runtime/config` door, auth routes. They are app and API surfaces, not content, and every self-hosted deployment had the same exposure.
  
  - **API.** `HonoHttpServer` (`@objectstack/plugin-hono-server`) adds `X-Robots-Tag: noindex, nofollow` to every answer under `/api` — data, metadata, auth, error envelopes and the unmatched-request 404. A route that sets its own `X-Robots-Tag` keeps it. `createHonoApp` (`@objectstack/hono`) installs the same lane, exported as `installApiNoindex`, so both HTTP doors answer the same headers.
  - **Console.** The Console static plugin (`os serve`, `os start`, `os dev`) adds the same header to every answer under `/_console/` and writes the robots meta tag into each Console document, except on the public form page `/_console/f/<slug>`, which stays indexable. A Console build that already ships a robots meta tag keeps its own.
  - **robots.txt.** With the Console mounted, `GET /robots.txt` answers a default that disallows `/api/` and `/_console/` and allows the public form surface (`/forms/`, `/_console/f/`, `/_console/assets/` and the anonymous form door `/api/v1/forms/`). It answers only when nothing else serves the path, so an app's own `robots.txt` route, static mount or fallback wins whichever registered first.
- Updated dependencies [322ded7]
- Updated dependencies [66919b6]
- Updated dependencies [28a2f0f]
- Updated dependencies [895ace4]
- Updated dependencies [d635599]
- Updated dependencies [548f8ff]
- Updated dependencies [6718884]
- Updated dependencies [d3ceb1d]
- Updated dependencies [834d5f5]
- Updated dependencies [5e250a6]
- Updated dependencies [b22be27]
- Updated dependencies [c05c0c7]
- Updated dependencies [5ea8ce5]
- Updated dependencies [0c2aeb9]
- Updated dependencies [1f8ce6e]
- Updated dependencies [a752057]
- Updated dependencies [1bed853]
- Updated dependencies [633d8c4]
- Updated dependencies [d4fbb4d]
- Updated dependencies [09da8c7]
- Updated dependencies [53f5a4c]
- Updated dependencies [218b012]
- Updated dependencies [467ec26]
- Updated dependencies [8f9eb3d]
- Updated dependencies [e3f0cfd]
- Updated dependencies [67725f1]
- Updated dependencies [06b5669]
- Updated dependencies [c43bffd]
- Updated dependencies [ea67b26]
- Updated dependencies [dd291b8]
- Updated dependencies [1e358cc]
- Updated dependencies [3eac63a]
- Updated dependencies [67274ac]
- Updated dependencies [e540baf]
  - @objectstack/runtime@18.5.0
  - @objectstack/plugin-hono-server@18.5.0
  - @objectstack/types@18.5.0

## 18.4.0

### Patch Changes

- f714b0a: The `/auth/config` arm hands the incoming request to the auth service's `getPublicConfig()`, as plugin-auth's own `/config` route does, so a host's organization-create choices (`features.organizationEditions`) come back in the language the request asked for.
  
  Clause-②: no
  Metadata-protocol: none
- 19f9053: feat(plugin-auth)!: `auth.handleRequest` answers the plugin's whole `/api/v1/auth/*` surface, behind the same mount-layer checks as the self-hosted mount
  
  Clause-②: yes (narrowing) — a host that forwards to `AuthManager.handleRequest`, and the runtime dispatcher's `/auth` domain, now run the mount-layer checks (the IP allow-list, the one-account-per-request rule, the organization IP list and the platform-admin wrappers), so a request admitted today can be refused: for example `403 IP_NOT_ALLOWED` when `allowed_ip_ranges` is set and neither a transport peer nor a trusted proxy (`server.trustProxy`) is declared. The published surface also widens: `handleRequest` answers every objectstack-mount route, `AuthManager` gains `handleVendorRequest`, `ownsVendorRoute` and `bindRouteSurface`, `ownsRoute` answers `true` for more routes, and `OneTimeTokenHandoffServing.server` accepts `null`.
  Metadata-protocol: none
  Skills-docs: follow-up owed — content/docs/kernel/contracts/auth-service.mdx (its `handleRequest` section does not yet say that a forwarding host gains the whole surface and the mount-layer checks, nor name the optional transport argument); no file under `skills/**` teaches `auth.handleRequest`, `allowed_ip_ranges` or `trustProxy`.
  
  <!-- adr-0087: not-required (no-migration-prescription) no metadata an author writes changes and no stored row is rewritten: requests forwarded to the auth service are judged by the checks the self-hosted mount already applies -->
  
  **BREAKING** for a host that forwards auth requests to `auth.handleRequest` (a multi-tenant host, the `@objectstack/hono` embed, the dispatcher's `/auth` domain) on a deployment that sets `allowed_ip_ranges` or relies on the request reaching better-auth unjudged: those requests now pass the mount-layer checks first, and a request whose client address cannot be established is refused while an allow-list is set.
  
  - **Who moves.** The forwarding host. The fix is one line: pass the transport's peer as `handleRequest`'s second argument, `handleRequest(request, { remoteAddress })`, or declare `server.trustProxy` when the host sits behind a proxy that sets `X-Forwarded-For`. The `@objectstack/hono` embed and the dispatcher's `/auth` domain already pass the peer they have.
  - **Self-hosted deployments** serving the auth routes from their own HTTP server see no change in which requests are admitted.
  
  `AuthPlugin` now runs its auth route registration twice: on the composed HTTP server's app, as before (`registerRoutes`), and once more in `init()` on a private route table it binds to the `auth` service. `AuthManager.handleRequest` answers every request under `basePath` through that table, so a host that forwards its auth path to the service (a multi-tenant host, the `@objectstack/hono` embed, the dispatcher's `/auth` domain) serves exactly the routes the self-hosted mount serves. Both tables come from one registration function, and the private one leaves out only the root-path discovery documents, which a host serves itself. Self-hosted deployments serve the same routes in the same order.
  
  What a host that forwards to `handleRequest` gets:
  
  - Every objectstack-mount route: `/config`, `/bootstrap-status`, the `/admin/*` doors, `/authorized-clients`, the service-account doors and the rest of the `objectstack` rows in the route ledger, where it used to get better-auth's 404.
  - The mount-layer checks, for every host: the ADR-0069 D5 IP allow-list, the agent forward credential (ADR-0090 D10), the organization IP list at the mount, the one-account-per-request rule and the platform-admin wrappers. They judge the client address by the platform's trust rule, from the transport it passes: `handleRequest(request, { remoteAddress })`. The `@objectstack/hono` embed now passes the peer `@hono/node-server` reports, and the dispatcher's `/auth` domain passes the request's `remoteAddress`.
  - Errors from the auth surface reach the host as a rejection of `handleRequest`; the host turns them into its own error body.
  - The mobile sign-in hand-off answers a signed-out page navigation with 401: the private table declares that it serves no sign-in page (`OneTimeTokenHandoffServing.server` accepts `null` for that).
  
  Also:
  
  - A route's internal failure is answered with a generic message (`Internal server error`); the error itself goes to the server log. This holds on the self-hosted mount too.
  - `AuthManager.handleVendorRequest` is better-auth's handler alone, the entry every in-process re-dispatch uses, and `AuthManager.ownsVendorRoute` asks better-auth's router alone. `AuthManager.ownsRoute` also answers `true` for a route the plugin mounts itself, judged by method and path, so a host that yields a disclaimed 404 keeps an objectstack route's own 404.
  - A manager with no bound table (constructed on its own), and any path outside `basePath`, still go straight to better-auth.
  - `@objectstack/plugin-auth` declares `hono` among its `dependencies` (it was a development dependency).
  - `IAuthService.handleRequest`'s description now says an implementation answers its whole auth route surface there. Its shape is unchanged.
- Updated dependencies [7d0b47c]
- Updated dependencies [c17719d]
- Updated dependencies [b90a6f7]
- Updated dependencies [486b0a9]
- Updated dependencies [769adff]
- Updated dependencies [82142ed]
- Updated dependencies [3b8c724]
- Updated dependencies [665db00]
- Updated dependencies [59bcd22]
- Updated dependencies [fc869c2]
- Updated dependencies [fd749a4]
- Updated dependencies [9d939c5]
- Updated dependencies [a545a04]
- Updated dependencies [8589756]
- Updated dependencies [8cc709d]
- Updated dependencies [a7b8876]
- Updated dependencies [f7afab8]
- Updated dependencies [7b80724]
- Updated dependencies [1de7def]
- Updated dependencies [38d416f]
- Updated dependencies [9052337]
- Updated dependencies [7569fb5]
- Updated dependencies [da3c742]
- Updated dependencies [60dac8b]
- Updated dependencies [704efef]
- Updated dependencies [78eb352]
- Updated dependencies [b48490e]
- Updated dependencies [293a85b]
- Updated dependencies [d9f8f7f]
- Updated dependencies [57675a2]
- Updated dependencies [4c31821]
- Updated dependencies [4bf30da]
- Updated dependencies [fd3ab0a]
- Updated dependencies [7fe019f]
- Updated dependencies [4363945]
- Updated dependencies [f4b4c8a]
- Updated dependencies [db50231]
- Updated dependencies [0e1311d]
- Updated dependencies [1f029a7]
- Updated dependencies [39aa3f6]
- Updated dependencies [b6e6545]
- Updated dependencies [4d165ac]
- Updated dependencies [22ee4c4]
- Updated dependencies [c0fb794]
- Updated dependencies [34a30e8]
- Updated dependencies [41106b5]
- Updated dependencies [00205e1]
- Updated dependencies [698e8d4]
- Updated dependencies [1cd0e01]
- Updated dependencies [f2abd47]
- Updated dependencies [2b3e3eb]
- Updated dependencies [ca3629f]
- Updated dependencies [da1a01a]
- Updated dependencies [6dd196d]
- Updated dependencies [d834a36]
- Updated dependencies [a74856d]
- Updated dependencies [b96b875]
- Updated dependencies [aab20c1]
- Updated dependencies [351c22c]
- Updated dependencies [e55347d]
- Updated dependencies [5f84ef0]
- Updated dependencies [5a8dbc7]
- Updated dependencies [fb94249]
- Updated dependencies [074a014]
- Updated dependencies [26d30d7]
- Updated dependencies [a15b544]
- Updated dependencies [64b46fe]
- Updated dependencies [f00fb1b]
- Updated dependencies [c655af8]
- Updated dependencies [99992dd]
- Updated dependencies [4b23a46]
- Updated dependencies [7ac0479]
- Updated dependencies [9526041]
- Updated dependencies [84aabea]
- Updated dependencies [b96d492]
- Updated dependencies [91d88ec]
- Updated dependencies [9bff554]
- Updated dependencies [88282a7]
- Updated dependencies [be75078]
- Updated dependencies [0bc0774]
- Updated dependencies [1e474e3]
- Updated dependencies [0763bf6]
- Updated dependencies [3dee601]
- Updated dependencies [3191e00]
- Updated dependencies [5192297]
- Updated dependencies [326453e]
- Updated dependencies [6d6f86b]
- Updated dependencies [b3a5554]
- Updated dependencies [90106d6]
- Updated dependencies [8420864]
- Updated dependencies [36f0c6a]
- Updated dependencies [3c1b8c7]
- Updated dependencies [d8a2f0d]
- Updated dependencies [7d82b2d]
- Updated dependencies [1a17e96]
- Updated dependencies [3452dec]
- Updated dependencies [35929be]
- Updated dependencies [ee9ad83]
- Updated dependencies [ade13d3]
- Updated dependencies [ca1ddc3]
- Updated dependencies [28a1527]
- Updated dependencies [8004529]
- Updated dependencies [2d04cd2]
- Updated dependencies [0f7389c]
- Updated dependencies [6739719]
- Updated dependencies [04127cc]
- Updated dependencies [19f9053]
- Updated dependencies [b3d2f4b]
- Updated dependencies [d0fbe11]
- Updated dependencies [6aa658a]
- Updated dependencies [8941669]
- Updated dependencies [3631d11]
- Updated dependencies [cbf6956]
- Updated dependencies [904dab2]
- Updated dependencies [766a5df]
- Updated dependencies [e1dac19]
- Updated dependencies [24bc259]
- Updated dependencies [e542831]
- Updated dependencies [3299873]
- Updated dependencies [7d13a33]
- Updated dependencies [4cd48e2]
- Updated dependencies [30dcd8a]
- Updated dependencies [e06d04f]
- Updated dependencies [33bad96]
- Updated dependencies [43a51b5]
- Updated dependencies [c8c76f8]
- Updated dependencies [8304b08]
- Updated dependencies [4123865]
- Updated dependencies [eb92a48]
- Updated dependencies [adb2b89]
  - @objectstack/runtime@18.4.0
  - @objectstack/plugin-hono-server@18.4.0
  - @objectstack/types@18.4.0

## 18.3.0

### Patch Changes

- 481ade6: fix(runtime)!: a same-origin `type: 'api'` action is dispatched through the action doors, so its packaged-action switch holds (#27506)
  
  Clause-②: no (narrowing) — no key, accepted value or export of `@objectstack/spec` changes. Two published runtime surfaces narrow for their consumers: `POST /actions/_activation/:object/:action` now refuses (409) to flip an off-origin `type: 'api'` action it accepted and recorded before, and the `headers` member of `@objectstack/runtime`'s `HttpDispatcherResult.response` is widened from `string` values to `string | string[]`, which a reader that assigned a value to a `string` no longer compiles against. An api action that reaches `POST /actions/:object/:action` or MCP `run_action` now passes the doors' gates (the sign-in floor, `requiredPermissions`, the activation switch, the param contract, the subject-row load) before its target runs, where the console's direct fetch passed none of them.
  Metadata-protocol: none
  <!-- adr-0087: not-required (no-migration-prescription) nothing an author writes is retired, renamed or re-shaped: no metadata key, accepted value or stored row moves, and `objectstack migrate meta` has nothing to rewrite. What narrows is a door's answer (409 where a flip of an off-origin api action used to be recorded) and a published TypeScript member's value type (`HttpDispatcherResult.response.headers`, widened to `string | string[]`), whose affected party is a code consumer reached by its own compiler, not a metadata upgrader; the member's declaration is neither a Zod projection nor referenced by any `packages/spec` surface. No ADR-0087 id is named or touched (not registered or already-registered), the packages publish (not unpublished), the widened member was concretely typed at base (not type-surface-only), and no export is retired (not runtime-export-retired). -->
  Skills-docs: `content/docs/ui/actions.mdx` (the `type` table and the "Call it over REST" dispatch table) now state the same-origin forward and the off-origin refusal; no file under `skills/**` teaches that an api action is refused by the doors or invisible to MCP (`skills/objectstack-ui/rules/actions.md` shows an api action only as a declaration), so no skill line changes.
  
  Switching off a `type: 'api'` packaged action in the ADR-0126 §8 ledger did not stop it: the console fetched the action's `target` directly, the `/actions` door answered 400 for the type, and the MCP `run_action` bridge refused it outright — so "Ban User switched off" still banned, and an agent could not do what a human click could. Ruled on #27506 (option C, in three steps; this is the server step, ADR text in #27610, the console in #27611):
  
  - **Same-origin api actions are server-dispatched.** `POST /api/v1/actions/:object/:action` and MCP `run_action` accept a `type: 'api'` action whose `target` is a path on this origin. The door runs every gate it already runs, then **forwards the request in-process** to the declared target (`IHttpServer.getRawApp()`'s request injector) with the caller's own credentials (`Authorization`, `Cookie`, the admin-session recovery header, tenant and proxy headers, the proxy headers carried as the caller sent them for the target's own `server.trustProxy` rule to judge) and the body the declaration assembles by the console's own rules — `recordIdParam` / `recordIdField` from the subject row (refused by name when the row cannot supply it), `bodyShape.wrap`, the `outputs.*` fold, `organizationId` for an `/api/v1/auth/` target, `bodyExtra` merged last, `method` (no body on `DELETE`), `${param.*}` / `${ctx.recordId}` / `${ctx.user.id}` / `${ctx.org.id}` / `{field}` in the path. The forwarded URL is `http://<Host header><path>`, the URL the direct request has at this process; a caller-sent `X-Forwarded-Host` / `X-Forwarded-Proto` never chooses it. The target still authorizes the caller itself (ADR-0066 D4); its status and JSON body are the door's answer (its `data` unwrapped, as the console's direct fetch handed `result.data`), and a credential rotation it emits is relayed: over REST every `Set-Cookie` line plus `set-auth-token` / `set-admin-session-token`, so `impersonate_user` works through the door on both the cookie and the bearer lane; over MCP **only the bearer pair** — no `Set-Cookie` line enters a tool result, because the MCP door admits cookie sessions and a tool result is JSON text whatever receives it can read. A disabled api action answers **409 `ACTION_DISABLED`** and the target is never called; a forwarded request that lands back on an action door is refused (400), as is a `${ctx.selection.*}` target token or a `{{page.<var>}}` body token the server cannot resolve (400, naming it; any other `{{…}}` is the author's literal text); a target that answers 2xx with a non-JSON body is refused **502** naming its content-type (the console's direct fetch read such an answer as `{}`); a kernel with no in-process request path answers 503 and does not send the caller around the door.
  - **Off-origin api actions stay browser-only, and cannot be switched.** A `target` on another host is still refused by both doors (400, naming the origin), MCP does not list it, and `POST /actions/_activation/:object/:action` refuses to flip it (**409**) with the reason — a ledger row nothing would consult is not recorded.
  - **MCP lists same-origin api actions** on the same terms as every other action (`ai.exposed`, the caller's permissions, no `sys_*` object).
  - **`HttpDispatcherResult.response.headers`** accepts a `string[]` value, emitted as one header line per element; the Hono server plugin's route `res.header` and the published `@objectstack/hono` adapter's `toResponse` (its `response` arm and both `stream` arms) append an array instead of comma-joining it (the only correct spelling for `Set-Cookie`).
  
  **BREAKING** at two published runtime surfaces (`@objectstack/runtime`).
  
  - **The activation write door, `POST /api/v1/actions/_activation/:object/:action`.** *Before:* flipping a `type: 'api'` action whose `target` is on another origin was accepted and recorded as a ledger row, which nothing ever consulted — the switch read as set and did nothing. *Now:* that request is refused `409` (`error.code` `RESOURCE_CONFLICT`) with a message naming the origin and saying why (the browser calls that origin directly and this server never sees the request), and no row is written. Same-origin api actions, and every other action type, flip exactly as before. *Who sees it:* a Setup caller or script that switched an off-origin api action off and read the 2xx as "stopped". *The remedy:* none at the door — move the action's `target` onto this origin (a path starting with `/`) to make it switchable, or remove the action from the app; a script that treated the 2xx as success now reads the 409 reason.
  - **The type `HttpDispatcherResult.response.headers`** (`packages/runtime/src/http-dispatcher.ts`). *Before:* `Record<string, string>`. *Now:* `Record<string, string | string[]>`; an array is one header line per element, and the `/actions` door emits one for `Set-Cookie`. *Who sees it:* an adapter or host outside this repository that reads the member and hands each value to a `string`-typed header setter (`error TS2345`). *The remedy, one line:* branch on `Array.isArray(value)` and emit each element as its own header line (Hono: `c.header(name, line, { append: true })`; Fetch `Headers`: `headers.append(name, line)`); joining the array with `, ` is NOT equivalent for `Set-Cookie`. The two in-repo adapters (`@objectstack/plugin-hono-server`, `@objectstack/hono`) ship that change in this release.
- Updated dependencies [a9f654e]
- Updated dependencies [b49b752]
- Updated dependencies [b3f7344]
- Updated dependencies [a98693d]
- Updated dependencies [8c0306f]
- Updated dependencies [031d97a]
- Updated dependencies [0c47e87]
- Updated dependencies [e01edb2]
- Updated dependencies [4f93696]
- Updated dependencies [96e7a43]
- Updated dependencies [e1ab32e]
- Updated dependencies [5aad4e0]
- Updated dependencies [67cf0b1]
- Updated dependencies [e46e25c]
- Updated dependencies [045cfa4]
- Updated dependencies [685d9f3]
- Updated dependencies [d4ff1a0]
- Updated dependencies [10f27b6]
- Updated dependencies [efdf11a]
- Updated dependencies [1ed3360]
- Updated dependencies [7735d1d]
- Updated dependencies [33ab543]
- Updated dependencies [e0aed00]
- Updated dependencies [481ade6]
- Updated dependencies [21c4bdd]
- Updated dependencies [db44327]
- Updated dependencies [2fc3861]
- Updated dependencies [bc496bf]
- Updated dependencies [47c3e12]
- Updated dependencies [03cc871]
- Updated dependencies [e8cdf4e]
- Updated dependencies [d3b0a40]
- Updated dependencies [ed8b237]
- Updated dependencies [3e0fd7a]
- Updated dependencies [0a52b7d]
- Updated dependencies [4793aa4]
- Updated dependencies [95f545e]
- Updated dependencies [3a054cb]
- Updated dependencies [c4390f7]
- Updated dependencies [00c9a0b]
- Updated dependencies [b6db369]
- Updated dependencies [7e3822c]
- Updated dependencies [645534d]
- Updated dependencies [d70e94a]
- Updated dependencies [50646f0]
- Updated dependencies [7d846b5]
- Updated dependencies [7abe151]
- Updated dependencies [3238750]
- Updated dependencies [df34d37]
- Updated dependencies [f23e051]
- Updated dependencies [776c1d8]
- Updated dependencies [744ad0a]
- Updated dependencies [a00f335]
- Updated dependencies [125ad06]
- Updated dependencies [8771726]
- Updated dependencies [4a7b99f]
- Updated dependencies [9eaa209]
- Updated dependencies [cd065d3]
- Updated dependencies [d3fdd46]
- Updated dependencies [a8d2fd7]
- Updated dependencies [0ecc2c4]
- Updated dependencies [eeec88d]
- Updated dependencies [519089e]
- Updated dependencies [58cb05d]
- Updated dependencies [12333ba]
- Updated dependencies [5e706e7]
- Updated dependencies [3944d2e]
- Updated dependencies [4d278c9]
- Updated dependencies [d94dd3a]
- Updated dependencies [6e11a92]
- Updated dependencies [0c1829a]
- Updated dependencies [28ef35e]
- Updated dependencies [0c6b7b8]
- Updated dependencies [1617b7f]
- Updated dependencies [fc28644]
- Updated dependencies [8196881]
- Updated dependencies [8d208a4]
- Updated dependencies [b95a856]
- Updated dependencies [2081a5e]
- Updated dependencies [0b99747]
- Updated dependencies [153869d]
- Updated dependencies [ec0316e]
- Updated dependencies [d0df873]
- Updated dependencies [97ca257]
- Updated dependencies [b3d1415]
- Updated dependencies [d9885f5]
- Updated dependencies [af8448f]
- Updated dependencies [93153f0]
- Updated dependencies [f6a04e3]
- Updated dependencies [dfbe34d]
- Updated dependencies [c347d22]
- Updated dependencies [85f7a0d]
- Updated dependencies [7b55ea9]
- Updated dependencies [e7d3ada]
- Updated dependencies [40eab63]
- Updated dependencies [e756782]
- Updated dependencies [399df5b]
- Updated dependencies [9bdfe37]
- Updated dependencies [c9c6828]
- Updated dependencies [81cd9eb]
- Updated dependencies [2da42e7]
- Updated dependencies [fd43dc2]
- Updated dependencies [a6a369e]
- Updated dependencies [33ee9aa]
- Updated dependencies [c9636f1]
- Updated dependencies [42ff86f]
- Updated dependencies [dde5df4]
- Updated dependencies [b64980a]
- Updated dependencies [2bfdc42]
- Updated dependencies [b388cfe]
- Updated dependencies [64646ae]
- Updated dependencies [04b1402]
- Updated dependencies [79bf748]
- Updated dependencies [b48eeb1]
- Updated dependencies [f1c1ca5]
- Updated dependencies [790d9cf]
  - @objectstack/runtime@18.3.0
  - @objectstack/types@18.3.0
  - @objectstack/plugin-hono-server@18.3.0

## 18.2.0

### Patch Changes

- f4860da: Clause-②: no
  Metadata-protocol: none
  
  `@objectstack/cli`, `@objectstack/hono` and `@objectstack/plugin-dev` now depend on the other `@objectstack/*` packages at exactly their own release version, not at a caret range. Twenty-one dependencies were published as `^<version>`: eight of the CLI's (`core`, `driver-memory`, `driver-mongodb`, `driver-sql`, `driver-sqlite-wasm`, `objectql`, `observability`, `runtime`), the Hono adapter's `runtime`, and twelve of `plugin-dev`'s (`account`, `driver-memory`, `objectql`, `plugin-auth`, `plugin-hono-server`, `plugin-security`, `rest`, `runtime`, `service-i18n`, `service-realtime`, `service-storage`, `setup`).
  
  Every `@objectstack/*` package is released together on one version, so the range bought nothing. What it did was let an app that pins exact `@objectstack/*` versions still install a newer release of these packages, and of everything they depend on, through the CLI, which mixes two releases in one tree. They are now published exact, like the other `@objectstack/*` dependencies of these three packages.
  
  If you pinned exact versions and added `overrides` to hold these packages at your version, you can remove those overrides once you are on this release. Peer dependencies keep their caret ranges.
- 8061f33: chore(packages): publishing metadata — per-format types in `exports`, declared `sideEffects`, and a README for the 18 published packages without one
  
  Clause-②: no
  Metadata-protocol: none
  
  Measured on a fresh `origin/main` build of all 73 published packages outside `ui/`, each staged as `npm pack` would ship it, with publint 0.3.25 and @arethetypeswrong/cli 0.18.5. Before: 73 of 73 packages carried at least one publint message and 48 carried an attw problem. After: 3 packages carry a publint message and 16 carry an attw problem, each remaining class needing a change this one deliberately does not make — an export-map shape change, or a dual-build fix in `@objectstack/core`.
  
  - **Types per module format.** On 38 manifests one `types` entry served both formats, so a TypeScript consumer importing the ESM build was handed the CJS declarations — every one of attw's 38 `FalseCJS`. Each `{types, import, require}` entry becomes `{import: {types, default}, require: {types, default}}` pointing at the declaration file the same tsup run already emits for that format. No subpath is added or removed, and no JavaScript target moves. `@objectstack/core` keeps its single `types` entry: its `.d.ts` and `.d.cts` declare the same classes with private members, so serving them per format gives a consumer that reaches `core` through both resolution modes two incompatible `ObjectKernel` types, which is `@objectstack/plugin-dev`'s declaration build (it awaits `import('@objectstack/objectql')` inside a CommonJS build). Its `FalseESM` therefore stays, measured and unfixed here.
  - **`sideEffects` on the 72 manifests that declared none**, read per package rather than set in bulk: `@objectstack/service-cluster-redis` registers its `redis` cluster driver at module load and `create-objectstack`'s bin reaches its program through a bare import, so both declare their entry files side-effectful; everything else is `false`.
  - **`publishConfig: { access: 'public' }`** on the 17 that had none, the value the other 56 already declare.
  - **`type`** on the 39 that shipped `.js` without declaring a format — every `.js` under their `dist/` was read first and is CommonJS, which is what the absent field already meant — **`engines.node >= 22.0.0`** on the 22 that had no `engines`, and **`repository.url`** as the full `git+https://` git URL on 71.
  - **A README for 18 published packages that had none**: one paragraph, the first import a reader writes, and a link to the package's docs page. They are the pages npm renders, and for these 18 npm rendered nothing.
- Updated dependencies [48e84a9]
- Updated dependencies [0dc4b5d]
- Updated dependencies [65145d3]
- Updated dependencies [f1ddace]
- Updated dependencies [7cd2ebf]
- Updated dependencies [073f08b]
- Updated dependencies [bb85f5f]
- Updated dependencies [f00e8d5]
- Updated dependencies [2163e80]
- Updated dependencies [1ac2bb5]
- Updated dependencies [69fa23d]
- Updated dependencies [3446d43]
- Updated dependencies [9ca36b1]
- Updated dependencies [e12d3f3]
- Updated dependencies [c8cb510]
- Updated dependencies [1ee1d1b]
- Updated dependencies [3821ec8]
- Updated dependencies [1af2cea]
- Updated dependencies [8061f33]
- Updated dependencies [1d3ad39]
- Updated dependencies [3b480e0]
- Updated dependencies [af13616]
  - @objectstack/types@18.2.0
  - @objectstack/runtime@18.2.0
  - @objectstack/plugin-hono-server@18.2.0

## 18.1.0

### Minor Changes

- 02e6d73: fix(cors)!: every CORS door reads one admission rule; a loopback origin beside a list is admitted on a development boot only; an all-host pattern is refused with credentials, as `'*'` is
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) a narrowing of CORS admission at three doors plus a boot refusal of one more configuration class: no authorable metadata key, spelling, type or stored shape moves, so `objectstack migrate meta` has nothing to rewrite. The remedy is a deployment variable or the door's own origin option, which no ledger entry can derive. The other categories are closed on facts: the packages publish (not unpublished); no ADR-0087 id covers these doors (not already-registered); and the change is an admission verdict, not an interface, a type or an export retirement (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  **BREAKING** — an admission narrowing at three doors, shipped as `minor` under the launch-window convention for accept-set narrowings. The governing text is `docs/HARDENING.md` § CORS: never `'*'` with credentials, and an explicit origin list. It finishes what the `HonoServerPlugin` default change that `18.0.0` shipped (#24738) began.
  
  - **One rule.** `@objectstack/plugin-hono-server` exports `resolveCorsAdmission`, and both transport doors read it: `HonoServerPlugin` (the server `os serve`, `os dev` and `os start` mount) and `@objectstack/hono`'s `createHonoApp`. One configuration now gets one answer at both. That one rule shared by two published doors is why the public surface grows: `resolveCorsAdmission` with its types `CorsAdmission`, `CorsAdmissionInput` and `CorsAdmissionDoor`, `isAllHostOriginPattern`, `OriginMatcherOptions`, and an optional second parameter on `createOriginMatcher`.
  - **`createHonoApp`, before.** With no origin list (no `cors.origin` option and no `OS_CORS_ORIGIN`), every origin was admitted for credentialed cross-origin requests, and a configured `'*'` with credentials on was accepted the same way. **Now** it answers as `HonoServerPlugin` does: no list admits no cross-origin caller (a loopback origin excepted, on a development boot), and `'*'` with credentials on is refused when the app is created.
  - **`createHonoApp`'s `cors.origin` as one comma-separated string, before.** A `cors.origin` written as one comma-separated string of exact origins (`'https://a.example.com,https://b.example.com'`) admitted no origin. **Now** each listed origin is admitted, as `OS_CORS_ORIGIN` written the same way already was: a widening only toward what the operator listed, which the option's TSDoc already promised ("Comma-separated string or array").
  - **Loopback beside a list, before.** A configured list also admitted every loopback origin (`localhost`, `127.0.0.1`, `[::1]`, any port), in every mode, at both doors that used the pattern matcher. **Now** that happens on a development boot only (`NODE_ENV` exactly `development`, read through `isDevelopmentBoot` from `@objectstack/core`). Elsewhere a list admits what it names; a list that names `http://localhost:*` still admits it. One door gains on a development boot: `createHonoApp` with a list of exact origins never admitted a loopback origin, and now does there, as `HonoServerPlugin` already did. `matchOriginPattern` now matches the pattern and nothing else, and `createOriginMatcher` takes an optional `{ developmentBoot }`, read from `NODE_ENV` when the matcher is created if it is not passed, so a consumer that applies the matcher outside the Hono pipeline answers as the doors do on the same boot.
  - **All-host patterns, before.** Only a literal `'*'` was refused with credentials. **Now** a pattern whose host part is the bare `*` (`https://*`, `*://*`, `http://*:*`; `isAllHostOriginPattern`) is refused with credentials at both transport doors exactly as `'*'` is, and the message names the entry.
  - **Auth's trusted origins, before.** `@objectstack/plugin-auth` tested the whole `OS_CORS_ORIGIN` value against `'*'` and then split it, so a `'*'` entry among real origins, or an all-host pattern, entered better-auth's trusted origins. **Now** each entry is judged on its own, and an entry that admits every host never enters the trusted set.
  - **Unchanged.** Same-origin requests need no CORS answer. An exact origin or a pattern that names part of the host (`https://*.example.com`) is admitted as before, credentials included; the one exception is the comma-separated `cors.origin` string above, which now admits what it lists. `'*'` with credentials off is still served. `cors: false` and `OS_CORS_ENABLED=false` still disable the middleware. Headers, methods and max-age are unchanged. `OS_TRUSTED_ORIGINS` still admits nothing to CORS.
  
  **What an operator does.** A host composing `createHonoApp` for a cross-origin front-end names its origins, in `OS_CORS_ORIGIN` or the `cors.origin` option. A deployment that reached the server from a loopback origin outside development names that origin in its list. A list holding `'*'` or an all-host pattern while credentials are on either names its origins or sets `OS_CORS_CREDENTIALS=false`.

### Patch Changes

- Updated dependencies [94842ba]
- Updated dependencies [0091d84]
- Updated dependencies [02e6d73]
- Updated dependencies [4cef6e2]
- Updated dependencies [9cfc575]
- Updated dependencies [a1e51d6]
- Updated dependencies [fb7501b]
- Updated dependencies [258f4e6]
- Updated dependencies [882372d]
- Updated dependencies [eee2f0d]
- Updated dependencies [c898bd8]
- Updated dependencies [2b7c331]
- Updated dependencies [915e940]
- Updated dependencies [35d942e]
  - @objectstack/runtime@18.1.0
  - @objectstack/plugin-hono-server@18.1.0
  - @objectstack/types@18.1.0

## 18.0.0

### Minor Changes

- 5cfd866: feat(sharing): a share-link password can be sent in the `X-Share-Password` header whatever its characters, under a declared encoding (`X-Share-Password-Encoding: utf-8`)
  
  Clause-②: yes (widening)
  
  - **What was missing.** A browser cannot put a character above U+00FF in a request header (`Headers` throws a `TypeError` before the request leaves), and it strips leading and trailing spaces. `createLink` accepts any password, so a link whose password has a CJK character or an emoji could not be opened through the header.
  - **What is now accepted.** A new companion request header, `X-Share-Password-Encoding`, declares how `X-Share-Password` is encoded. Its one value is `utf-8`, compared case-insensitively. Under it, `X-Share-Password` carries the password's UTF-8 bytes percent-encoded, as `encodeURIComponent(password)` produces them, and both public routes (`GET /api/v1/share-links/:token/resolve` and `/:token/messages`) decode it on both mounts: the sharing plugin's routes and the runtime dispatcher's `/share-links` domain. Both read the pair through one helper, `readSharePasswordHeader`, exported from `@objectstack/types` with the header-name constants.
  - **Unchanged.** Without `X-Share-Password-Encoding`, `X-Share-Password` is read raw, exactly as before, so every value a client sends today resolves as it did. That includes a Latin-1 password and a raw password containing `%`; the server never percent-decodes a value nobody declared encoded. The `?password=` query parameter is still read first, and when it is present the header pair is not read.
  - **What is refused.** `X-Share-Password-Encoding` naming any other value, or a password header that is not percent-encoded UTF-8 under `utf-8` (a `%` without two hex digits, octets that are not well-formed UTF-8, a character outside visible ASCII), answers `400 VALIDATION_FAILED` before the token is looked up. It is never compared raw instead. The message names the headers and the rule, never the presented value.
  - **Response headers.** Both public routes now answer `Vary: X-Share-Password, X-Share-Password-Encoding`, still beside `Cache-Control: no-store`.
  - **Cross-origin clients.** `X-Share-Password-Encoding` is in the default CORS preflight allow-list (`DEFAULT_CORS_ALLOW_HEADERS` in `@objectstack/plugin-hono-server`, which the `@objectstack/hono` adapter also applies). A deployment that passes its own `allowHeaders` must add `X-Share-Password-Encoding` beside `X-Share-Password` to let a cross-origin client send an encoded password.
- cb9841a: fix(hono,runtime)!: `createHonoApp` hands the dispatcher a repeated query name as an array, so the dispatcher's arity rules refuse it instead of answering its last value; `/packages` refuses a repeated `keepData` or `overwrite`
  
  `@objectstack/hono`'s `createHonoApp` catch-all built the dispatcher's query by copying `URLSearchParams` into an object, so a name sent twice reached `HttpDispatcher.dispatch()` as its LAST value and the first was dropped without a word. Every arity rule the dispatcher declares was therefore unreachable on a `createHonoApp` host: `GET /meta/app/crm?package=a&package=b` was answered `200` for package `b`, where the same request through `@objectstack/plugin-hono-server` is refused. The catch-all now reads the query the way `@objectstack/plugin-hono-server` does: a name sent once is the string it always was, a repeated name is the array of its values, and the object is built without dynamic property writes, so a `__proto__` name is an ordinary own key.
  
  Two `/packages` write flags read a repeat as absent, and are now refused before the registry or the protocol is touched, as `enabled` and `version` already are. `DELETE /packages/:id?keepData=true&keepData=true` dropped the package's object tables, because the protocol keeps storage only for `keepData === true`, and was answered `200`. `POST /packages?overwrite=true&overwrite=true` answered `409` "already exists" for a package one `overwrite=true` replaces. Both doors were reached that way through `@objectstack/plugin-hono-server`, whose adapter already keeps repeats, and would have been through `createHonoApp` from this change.
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling or stored shape is added, removed, renamed or re-shaped, and no exported declaration is added, removed or narrowed (the adapter's query reader and the domain's flag guard are both module-private). No stored row or package source changes, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is a query accept set: on a `createHonoApp` host every dispatcher read point that refuses a repeated single-valued name now sees the repeat and refuses it, and on every host `DELETE /packages/:id` and `POST /packages` refuse a repeated `keepData` and `overwrite`. One malformed input widens: on a `createHonoApp` host, a query pair with an empty name is no longer refused, matching `@objectstack/plugin-hono-server`. The remedy is in the request a caller sends, never a rewrite of a package source or a stored row. The other categories are closed on facts: both packages publish (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and nothing exported is removed or narrowed (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  What changes for you: send each single-valued query name once. On a `createHonoApp` host, a request that repeats one is now refused `400` in the dispatcher's envelope, `{ success: false, error: { code, message } }`, with the code and sentence the same request gets through `@objectstack/plugin-hono-server` (`VALIDATION_ERROR`, "The "NAME" query parameter was supplied N times…"; `INVALID_FILTER` on the `/data` filter slot), where it used to be answered with the last value. On every host, `DELETE /packages/:id` refuses a repeated `keepData` and `POST /packages` a repeated `overwrite`, with that same `VALIDATION_ERROR` and sentence. A name sent once is answered as before; genuinely multi-valued names such as `select` and `expand` now reach the dispatcher as the array they are. One malformed input moves the other way, to match `@objectstack/plugin-hono-server`: a query pair with an EMPTY name (`?=x`) is no longer handed to the dispatcher, so a door with a closed parameter set reads it as absent where it used to refuse it as an unknown parameter `""`. The `@objectstack/client` SDK sends each single-valued name once, and the Console's package delete sends `keepData` once.
- e1cefa5: fix(hono): `createHonoApp` answers an escaped throw that declares an ADR-0112 envelope as that envelope, not as `500 INTERNAL_ERROR` (#23365)
  
  `@objectstack/hono`'s `createHonoApp` has two catch arms: the auth mount's, and
  the `${prefix}/*` catch-all's around `HttpDispatcher.dispatch()`. Both answered
  an escaped throw from its `statusCode` alone, so a producer that declared
  `status` and a registered `code` lost both on this host. A `GET`, `PATCH` or
  `DELETE` of `/data/:object/:id` for an id that names no row answered
  `500 INTERNAL_ERROR` where the standalone REST server answers
  `404 RECORD_NOT_FOUND`. The `/data` version refusals answered `500` too (a stale
  `If-Match`'s `409 CONCURRENT_UPDATE`, and `If-Match: ""`'s
  `400 VALIDATION_FAILED`), and so did an authorization-store outage
  (`AuthzStoreUnavailableError`, `503 SERVICE_UNAVAILABLE`).
  
  **What changed.** Both arms now answer a throw that carries **both** a declared
  ADR-0112 status (a key of `HttpStatusErrorCodeMap`) **and** a code registered in
  `ErrorCode` as that envelope. The recognition is `declaredEnvelopeForThrow`, the
  rule `@objectstack/plugin-hono-server`'s direct-mount routes have used since
  #16545, so the two Hono doors answer one throw alike by construction: the same
  two conditions, the same 5xx disclosure filter (`looksLikeInternalErrorLeak`),
  and `details` and `userMessage` forwarded only when the producer declared them.
  
  The rule's other limbs come with it, as they did on the direct-mount door. A
  validation-shaped throw answers `400 VALIDATION_FAILED` with its `fields[]`. A
  driver fault the engine has already classified keeps its `500` and now carries
  the code it declared instead of `INTERNAL_ERROR`. Measured: `GET /data/:object`
  over an object whose table is missing answers `500 DATABASE_ERROR`, with the
  same message as before.
  
  **What did NOT change**, pinned in the same PR through a real `createHonoApp`
  over the real dispatcher and protocol (`packages/qa/http-conformance`):
  
  - a throw that is **not** such an envelope answers what it answered before. A
    bare `Error` is still `500 INTERNAL_ERROR` carrying `code` and `message`, with
    no `cause` in the body, and a throw that declares `statusCode` with no
    registered code keeps that status;
  - ⛔ no error code is minted and no ledger row is added.
  
  `@objectstack/plugin-hono-server` gains one export, `declaredEnvelopeForThrow`,
  which was module-private. `createHonoApp` imports it rather than restating the
  rule. Its behaviour is unchanged.
  
  Earlier entries say a `createHonoApp` host still renders the `/data` version
  refusals as `500`. This change ends that: they are answered `409` and `400` as
  declared.
  
  The `409 CONCURRENT_UPDATE` this host now answers carries `currentVersion` and
  `currentRecord` in `error.details`, the two fields the standalone REST server's
  `409` carries; `currentRecord` is the row as the caller reads it.
  
  Clause-②: yes (widening)
- 75ced06: fix(hono)!: `createHonoApp` refuses a declared JSON body that does not parse with `400 INVALID_REQUEST` when the dispatched domain reads it, instead of dispatching it as `{}`
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, object definition or stored shape is added, removed, renamed or re-shaped, no stored row is rewritten or deleted, and no exported declaration is added, removed or narrowed, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is the accept set of the `createHonoApp` catch-all and its `/auth/*` fallback for one input: a body declared as JSON that does not parse, which used to be dispatched as `{}` and is now refused when a domain reads it. The remedy is in the requests a client sends, never a rewrite of a package source or a stored row. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and nothing exported is removed or narrowed (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  The `${prefix}/*` catch-all handed `dispatch()` `{}` for a body that did not parse, and the data domain read that as an empty query or an empty update: a truncated `POST /data/OBJECT/query` answered every row the caller could read, and a truncated `PATCH` answered `200` for an update that changed nothing.
  
  What changes for an integrator, on a host that serves `createHonoApp`:
  
  - A `POST`, `PUT` or `PATCH` body sent as `application/json` (matched case-insensitively) that is not blank and does not parse, to a domain that reads the parsed body (the data, metadata and every other domain that takes `body`): FROM that domain's answer for `{}`, TO `400` with `{ "success": false, "error": { "code": "INVALID_REQUEST", "message": "The request body could not be parsed as JSON (it was sent as application/json). It was refused rather than read as an empty body: send a well-formed JSON document, or no body at all." } }`. The domain acts on nothing past its read of the body, and the dispatcher's own gates still answer first. This is the same status and body `@objectstack/plugin-hono-server` answers for the same request.
  - The same applies to the `/auth/*` legacy fallback that runs when no auth service is registered, for every method it hands a body (all but `GET` and `HEAD`).
  
  **Remedy, in one line.** Send a JSON body as well-formed JSON with `Content-Type: application/json`, or send no body.
  
  **Unchanged.**
  
  - An empty or whitespace-only JSON body is dispatched as `{}` (an empty query), as before.
  - A body that does not declare JSON is read as before: parsed when it is JSON, `{}` when it is not.
  - The request handed on beside the body still arrives unread, in every case. A domain that forwards it and reads its own bytes answers exactly as before, a malformed JSON body included: `/webhooks/redeliver` and the inbound automation hooks give their own refusal after their own sign-in or signature check, and the `/approvals/act` form `POST` reads its form.
  - The catch-all dispatches `GET`, `HEAD` and `DELETE` with no body, and the `/auth/*` fallback hands `GET` and `HEAD` `{}`, as before.
- 76d9dca: fix(hono)!: `createHonoApp` reads a dispatched body by `@objectstack/plugin-hono-server`'s rule, so a JSON body sent as `text/plain`, or any other body that declares neither JSON nor a form, is refused `400 INVALID_REQUEST` when the dispatched domain reads it, instead of being parsed or dispatched as `{}`
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, object definition or stored shape is added, removed, renamed or re-shaped, no stored row is rewritten or deleted, and no exported declaration is added, removed or narrowed, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is the accept set of the `createHonoApp` catch-all and its `/auth/*` fallback for bodies that declare neither JSON nor a form, which used to be parsed as JSON whatever they declared or dispatched as `{}`, and are now refused when a domain reads them. The remedy is in the requests a client sends, never a rewrite of a package source or a stored row. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and nothing exported is removed or narrowed (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  The `${prefix}/*` catch-all and the `/auth/*` legacy fallback parsed every body as JSON whatever its `Content-Type`, and handed `dispatch()` `{}` for any body that did not parse. So the two Hono doors answered one request two ways: `@objectstack/plugin-hono-server` (`objectstack dev`, `os serve`) refused a valid query body sent as `text/plain`, and this door honoured it; a garbled body that did not declare JSON reached the data domain here as `{}`, the empty query, and read every row the caller could read.
  
  What changes for an integrator, on a host that serves `createHonoApp`, for a `POST`, `PUT` or `PATCH` body read by a domain that reads the parsed body (the data, metadata and every other domain that takes `body`), and on the `/auth/*` legacy fallback for every method it hands a body (all but `GET` and `HEAD`):
  
  - A JSON body sent as `text/plain`, or as any media type other than JSON or a form: FROM parsed and honoured, TO `400` with `{ "success": false, "error": { "code": "INVALID_REQUEST", "message": "The request body was sent as text/plain, which this server does not read into a request body. It was refused rather than read as an empty body: send it as application/json." } }`, the message naming the media type that was sent.
  - Any other body that declares neither JSON nor a form (`text/plain`, `application/octet-stream`, a `+json` suffix type such as `application/merge-patch+json`, or no `Content-Type` at all), when the request declares a body (`Content-Length` other than `0`, or `Transfer-Encoding`): FROM `{}`, TO the same refusal ("sent with no Content-Type" when there is none).
  - A `multipart/form-data` or `application/x-www-form-urlencoded` body: FROM `{}`, TO its parsed fields, as `plugin-hono-server` hands them (Hono's `parseBody`: the last value of a repeated name). A form that does not parse: TO the refusal "The request body could not be parsed as form data (it was sent as multipart/form-data). It was refused rather than read as an empty body."
  
  The domain acts on nothing past its read of the body, and the dispatcher's own gates still answer first. Each answer is the status and body `@objectstack/plugin-hono-server` gives the same request. This replaces the earlier `createHonoApp` entry's statement that a body that does not declare JSON is read as before.
  
  **Remedy, in one line.** Send a JSON body with `Content-Type: application/json`, or send no body.
  
  **Unchanged.**
  
  - A body sent as `application/json` (matched case-insensitively) is parsed when well-formed, `{}` when blank or whitespace-only, and refused when it does not parse, as before.
  - A request that declares no body is dispatched as `{}`, whatever its media type.
  - The request handed on beside the body still arrives unread, in every case. A domain that forwards it and reads its own bytes answers exactly as before, whatever the body declares: `/webhooks/redeliver` and the inbound automation hooks give their own refusal after their own sign-in or signature check, and the `/approvals/act` form `POST` reads its form.
  - The catch-all dispatches `GET`, `HEAD` and `DELETE` with no body, and the `/auth/*` fallback hands `GET` and `HEAD` `{}`, as before.

### Patch Changes

- 26aa999: fix(runtime,hono): approval e-mail links work on a kernel with no raw HTTP app — the dispatcher serves `/approvals/act`, and the Hono catch-all no longer consumes request bodies
  
  Clause-②: no
  
  On a self-hosted server, `@objectstack/plugin-approvals` serves the ADR-0043 action page (the approve / reject link in an approval e-mail or IM message) by mounting `GET` and `POST /api/v1/approvals/act` on the raw Hono app. A hosted tenant kernel has no raw app, so on that shape the path answered `404 ROUTE_NOT_FOUND` and every action link was dead.
  
  **`@objectstack/runtime`.** `HttpDispatcher` now serves exactly `/approvals/act` (no sub-paths) for `GET`, `HEAD` and `POST`. It forwards the request, unread, to the request kernel's `approvals` service (`IApprovalService.handleActionPage`) and returns that `Response` as it is.
  
  - `HEAD` answers as the self-hosted mount does: the `GET` page's status and headers, with no body. It renders and never decides.
  - No `approvals` service registered, or one without `handleActionPage`: `501 NOT_IMPLEMENTED`, naming which. Never `ROUTE_NOT_FOUND`.
  - A member that throws: a sanitised `500 INTERNAL_ERROR`, with the original error in the server log. The same answer, logged, when a transport hands over a `POST` whose body was already read, instead of an "invalid link" page for a live link.
  - The token is the only credential, as on the self-hosted mount. The project-membership gate now skips the exact act path (unscoped or `/environments/:id`-scoped), so a signed-in caller who is not a member of the environment reaches the page like an anonymous one instead of getting `403 PROJECT_MEMBERSHIP_REQUIRED`. Every other path, `/approvals/act/...` and `/approvals/requests/...` included, is checked as before.
  
  **`@objectstack/hono`.** The `createHonoApp` catch-all (and the `/auth/*` fallback) read the JSON body with `c.req.json()`, which consumed the raw request for every `Content-Type`. A domain that forwarded the request got it empty. The body is now parsed from a clone, so `context.request` reaches the dispatcher unread, byte for byte. The parsed `body` the domains receive is unchanged for every input: JSON values as parsed, and `{}` for an empty, form, text or invalid body. The cost is that a request body is buffered twice for the life of the request.
  
  Nothing changes on a self-hosted server: the plugin's raw-app mount still serves the path there and never reaches the dispatcher.
- 19c554d: fix(plugin-hono-server): a `409 CONCURRENT_UPDATE` answered by either Hono door carries `currentVersion`, as the standalone REST server's does (#23531)
  
  A stale `If-Match` (or `expectedVersion`) on `PATCH` or `DELETE /data/:object/:id` is refused by the protocol with `409 CONCURRENT_UPDATE`. The standalone REST server's answer carries the server's `currentVersion`, which `wire-format.mdx` documents and a conflict dialog needs: it is the token "Overwrite anyway" sends back as the next `If-Match`. The two Hono doors answered the same refusal without it. They are `@objectstack/hono`'s `createHonoApp`, which answered it `500 INTERNAL_ERROR` (the `@objectstack/hono` entry for #23365 makes it a `409`), and a route mounted on `@objectstack/plugin-hono-server`'s `HonoHttpServer`, which answered it with `code` and `message` only.
  
  - FROM `{"success":false,"error":{"code":"CONCURRENT_UPDATE","message":"…"}}` on a `HonoHttpServer` route, and `500` `{"success":false,"error":{"code":"INTERNAL_ERROR","message":"…"}}` on `createHonoApp`
  - TO `{"success":false,"error":{"code":"CONCURRENT_UPDATE","message":"…","details":{"currentVersion":"…","currentRecord":{…}}}}`
  
  The field rides `error.details`, the wrapped envelope's declared context slot. `@objectstack/client` reads a wrapped body's context from there, so `err.details.currentVersion` now carries it on these hosts too. It is read from the classification the REST server applies (`structuredCodeAnswer` in `@objectstack/types`), so it appears only when the conflict stated it. On a `HonoHttpServer` route, status, `code` and `message` are unchanged; on `createHonoApp` they are the `409` the `@objectstack/hono` entry for #23365 states. No other answer changes.
  
  `currentRecord` rides beside it, as on the REST server: the row as the caller reads it, which the protocol re-reads under the caller's own context on a version mismatch (#23586).
  
  Nothing changes in `@objectstack/hono`'s own code: `createHonoApp` renders through `declaredEnvelopeForThrow` from `@objectstack/plugin-hono-server`.
  
  Clause-②: no
- 5bb9a83: fix(plugin-hono-server): a `409 CONCURRENT_UPDATE` answered by either Hono door carries `currentRecord` as well, the caller's own read of the row, as the standalone REST server's does (#23531)
  
  The two Hono doors are `@objectstack/hono`'s `createHonoApp` and a route mounted on `@objectstack/plugin-hono-server`'s `HonoHttpServer`. Their answer to a stale `If-Match` (or `expectedVersion`) on `PATCH` or `DELETE /data/:object/:id` carried neither field: the route answered it with `code` and `message` only, and `createHonoApp` answered it `500 INTERNAL_ERROR`, which the `@objectstack/hono` entry for #23365 makes a `409`. On a version mismatch the protocol now re-reads the row under the caller's own context (#23586), so the record holds only what the caller may read, and these doors forward it beside the server's `currentVersion`.
  
  - FROM `{"success":false,"error":{"code":"CONCURRENT_UPDATE","message":"…"}}` on a `HonoHttpServer` route, and `500` `{"success":false,"error":{"code":"INTERNAL_ERROR","message":"…"}}` on `createHonoApp`
  - TO `{"success":false,"error":{"code":"CONCURRENT_UPDATE","message":"…","details":{"currentVersion":"…","currentRecord":{…}}}}`
  
  `currentRecord` is the row as the caller reads it. A field the caller's field-level rules hide is absent from it, and a row the caller's row-level rules hide answers `404 RECORD_NOT_FOUND` with neither field, as the REST server answers. It is read from the classification the REST server applies (`structuredCodeAnswer` in `@objectstack/types`), so it appears only when the conflict stated it, and `@objectstack/client` reads it as `err.details.currentRecord` on these hosts. On a `HonoHttpServer` route, status, `code` and `message` are unchanged; on `createHonoApp` they are the `409` the `@objectstack/hono` entry for #23365 states. No other answer changes.
  
  Nothing changes in `@objectstack/hono`'s own code: `createHonoApp` renders through `declaredEnvelopeForThrow` from `@objectstack/plugin-hono-server`.
  
  Clause-②: no
- fa6a608: fix(hono): `createHonoApp`'s catch arms withhold a driver diagnostic from an undeclared `500` instead of shipping it to the client (#23532)
  
  Clause-②: no
  
  `@objectstack/hono`'s `createHonoApp` has two catch arms: the auth mount's, and the `${prefix}/*` catch-all's around `HttpDispatcher.dispatch()`. A throw that does not declare an ADR-0112 envelope is answered from its own `message`, and that message was shipped unread. A driver diagnostic therefore reached the client verbatim: on a host whose object `ghost` was registered but whose table was never synced, `POST /api/v1/data/ghost` answered `500 INTERNAL_ERROR` with the message `insert into [statement and bound values redacted] - no such table: ghost`, naming the SQLite error and the physical table.
  
  **What changed.** Before it ships that message, the arm now asks `looksLikeInternalErrorLeak` (`@objectstack/types`), as every other door that emits a thrown message already does: `HttpDispatcher.error`, the REST registrars, `@objectstack/plugin-hono-server`'s direct-mount routes and this adapter's own `/auth/config` arm. When the answer is a `5xx` and the message looks like a driver or SQL dump, the message is replaced by the same text those doors use, `Internal server error`. The status and the `code` are unchanged.
  
  **What did NOT change:**
  
  - a `5xx` whose message does not look like a dump keeps it: a bare `new Error('boom')` is still `500 INTERNAL_ERROR` with the message `boom`;
  - a `4xx` keeps its message, as on the other doors, because a `4xx` message is an answer meant for the caller;
  - a throw that declares an ADR-0112 envelope is answered as declared, as before.
- 9822b05: fix(hono): on a `createHonoApp` host a `HEAD` is answered as its `GET` (no body), as the standalone server answers it; `HEAD /api/v1/mcp/skill` no longer answers `405` with `Allow: GET`
  
  Clause-②: no
  
  `createHonoApp`'s `${prefix}/*` catch-all handed the dispatcher the request's raw verb. Hono answers a `HEAD` from the `GET` route, but the verb still read `HEAD`, and the dispatcher's domains decide by comparing it with `GET`, so a `HEAD` was not answered as its `GET` on this host. Measured: `HEAD /api/v1/mcp/skill` answered `405 METHOD_NOT_ALLOWED` with `Allow: GET`; `/health`, `/ready` and the scoped root `/environments/:id` answered `404 ROUTE_NOT_FOUND`; signed in, `/analytics/meta` answered `404` and `/ai/agents` `501`; anonymous, the public `/share-links/:token/resolve` answered `401` where `GET` answers `501`. With an auth service, `HEAD /auth/config` answered `404` (it was forwarded to better-auth instead of answered as the `GET`).
  
  - **`@objectstack/hono`.** The catch-all now dispatches a `HEAD` as `GET`, and the `/auth/config` branch answers a `HEAD` as its `GET`. Every dispatcher route answers `HEAD` with its `GET` answer's status and headers, and Hono drops the body. A path that serves no `GET` keeps its `GET` answer for `HEAD` (its `405` and `Allow`, or `401` to an anonymous caller). The standalone server (`HonoServerPlugin` with the dispatcher plugin) already answered `HEAD` this way. Only the verb changes: a domain that forwards the request (the `/mcp` transport, the `/approvals/act` page) is still handed the client's `HEAD` request.
  - **`@objectstack/runtime`.** The `/approvals/act` domain decides whether a request is a `HEAD` from the forwarded request's own method, not from the dispatcher's verb. So a `HEAD` still reaches the approvals member as a `GET` and is answered with no body.
- 1ef0ee8: fix(hono): on a `createHonoApp` host, `GET /api/v1/mcp/skill` answers the raw markdown with one `Content-Type: text/markdown; charset=utf-8` and `Cache-Control: no-store`, as the standalone server does
  
  Clause-②: no
  
  - **What a caller got.** The skill is served as a single string event on the dispatcher's `result` stream channel. The adapter's stream writer framed every event outside a Vercel data stream as `data: <JSON>`, so the body was an SSE frame of a JSON-encoded string (`data: "---\nname: …"`), not markdown. It also set its own `Content-Type` and `Cache-Control` beside the domain's, so the answer carried `text/markdown; charset=utf-8, text/markdown; charset=utf-8` and `no-cache, no-store` (on a socket: two `Content-Type` lines and two `Cache-Control` lines).
  - **What it answers now.** A string event is written as given, in every stream mode, and a header the producer sets replaces the adapter's default of the same name, whatever its case. Object events are still one `data:` frame each (one JSON line in a Vercel data stream), and a stream that sets no headers still gets `text/event-stream`, `no-cache` and `keep-alive`.
  - **Unchanged:** the AI chat streams, which reach the same writer as pre-encoded Vercel data stream frames or as object parts, and every other route.
- Updated dependencies [191e043]
- Updated dependencies [c395405]
- Updated dependencies [12d1476]
- Updated dependencies [3b8e2b1]
- Updated dependencies [41edf73]
- Updated dependencies [014863d]
- Updated dependencies [f7005cb]
- Updated dependencies [9b2953d]
- Updated dependencies [3230d66]
- Updated dependencies [f7546a4]
- Updated dependencies [25e16ab]
- Updated dependencies [fec87e7]
- Updated dependencies [34dba5a]
- Updated dependencies [67b669e]
- Updated dependencies [45e206e]
- Updated dependencies [cd3d391]
- Updated dependencies [95a8435]
- Updated dependencies [9e9e6f9]
- Updated dependencies [4806b18]
- Updated dependencies [1802315]
- Updated dependencies [06cc45d]
- Updated dependencies [7895671]
- Updated dependencies [b389e43]
- Updated dependencies [240890c]
- Updated dependencies [1fb274e]
- Updated dependencies [5cfd866]
- Updated dependencies [a543e24]
- Updated dependencies [d0bb78e]
- Updated dependencies [8f2e808]
- Updated dependencies [3aa0c7b]
- Updated dependencies [fbcbcf1]
- Updated dependencies [f4069c5]
- Updated dependencies [a45d5d8]
- Updated dependencies [ca135dc]
- Updated dependencies [746637e]
- Updated dependencies [db9cf80]
- Updated dependencies [c572fe2]
- Updated dependencies [b53b949]
- Updated dependencies [faf6348]
- Updated dependencies [0fea05f]
- Updated dependencies [26aa999]
- Updated dependencies [cb3bb93]
- Updated dependencies [5081090]
- Updated dependencies [ec7c7e0]
- Updated dependencies [6d5191e]
- Updated dependencies [8558668]
- Updated dependencies [fe58bbc]
- Updated dependencies [51f36e7]
- Updated dependencies [20028df]
- Updated dependencies [8bc7836]
- Updated dependencies [117817e]
- Updated dependencies [0cbfb7c]
- Updated dependencies [7f2f081]
- Updated dependencies [4267484]
- Updated dependencies [c5b43b6]
- Updated dependencies [6662e3f]
- Updated dependencies [0aef788]
- Updated dependencies [8c10776]
- Updated dependencies [8024e12]
- Updated dependencies [a3d47c2]
- Updated dependencies [21c8644]
- Updated dependencies [d4aaeaf]
- Updated dependencies [3c1a046]
- Updated dependencies [917b1a0]
- Updated dependencies [d9d7edd]
- Updated dependencies [d45d0e9]
- Updated dependencies [cb9841a]
- Updated dependencies [8ed3786]
- Updated dependencies [584e737]
- Updated dependencies [37510aa]
- Updated dependencies [01d5034]
- Updated dependencies [f24574a]
- Updated dependencies [430e5f5]
- Updated dependencies [5d3018d]
- Updated dependencies [3d231ba]
- Updated dependencies [0f05907]
- Updated dependencies [28e294f]
- Updated dependencies [b1e9280]
- Updated dependencies [e1cefa5]
- Updated dependencies [1d79556]
- Updated dependencies [c980d11]
- Updated dependencies [0ecac96]
- Updated dependencies [dd29bbe]
- Updated dependencies [daafae6]
- Updated dependencies [650933e]
- Updated dependencies [cac0be8]
- Updated dependencies [1f3ac4f]
- Updated dependencies [70d4c06]
- Updated dependencies [9fcea20]
- Updated dependencies [19c554d]
- Updated dependencies [5bb9a83]
- Updated dependencies [c263588]
- Updated dependencies [ee0e115]
- Updated dependencies [7c6b7f4]
- Updated dependencies [4feb2d0]
- Updated dependencies [f7cd580]
- Updated dependencies [c9810dd]
- Updated dependencies [cd86e41]
- Updated dependencies [395ca21]
- Updated dependencies [9e0945c]
- Updated dependencies [7428da0]
- Updated dependencies [6ee483c]
- Updated dependencies [b55be42]
- Updated dependencies [f7a5ebe]
- Updated dependencies [9d4fb3c]
- Updated dependencies [c5cf546]
- Updated dependencies [34b740f]
- Updated dependencies [ae4dfaf]
- Updated dependencies [2e15620]
- Updated dependencies [0cb45e9]
- Updated dependencies [605aa01]
- Updated dependencies [9e797a8]
- Updated dependencies [75ced06]
- Updated dependencies [66d2757]
- Updated dependencies [6e43b7b]
- Updated dependencies [6dede7a]
- Updated dependencies [727091c]
- Updated dependencies [62f959d]
- Updated dependencies [f792290]
- Updated dependencies [eda6f14]
- Updated dependencies [d702b18]
- Updated dependencies [a06f0d4]
- Updated dependencies [5a9a80b]
- Updated dependencies [8eccf51]
- Updated dependencies [1bf5f6e]
- Updated dependencies [58a2faa]
- Updated dependencies [2bcd406]
- Updated dependencies [e74ec56]
- Updated dependencies [af284b0]
- Updated dependencies [cbfa5e4]
- Updated dependencies [9822b05]
- Updated dependencies [889bf12]
- Updated dependencies [7a8733f]
- Updated dependencies [1e001c7]
- Updated dependencies [d79dc48]
- Updated dependencies [51ad8e4]
- Updated dependencies [c4526a7]
- Updated dependencies [fa26308]
- Updated dependencies [6868514]
- Updated dependencies [2a1e48a]
- Updated dependencies [2ec6827]
- Updated dependencies [964a237]
- Updated dependencies [cdf3777]
  - @objectstack/runtime@18.0.0
  - @objectstack/types@18.0.0
  - @objectstack/plugin-hono-server@18.0.0

## 18.0.0-next.5

### Patch Changes

- Updated dependencies [8ed3786]
- Updated dependencies [fa26308]
- Updated dependencies [2ec6827]
- Updated dependencies [964a237]
  - @objectstack/plugin-hono-server@18.0.0-next.5
  - @objectstack/runtime@18.0.0-next.5
  - @objectstack/types@18.0.0-next.5

## 18.0.0-next.4

### Patch Changes

- 9822b05: fix(hono): on a `createHonoApp` host a `HEAD` is answered as its `GET` (no body), as the standalone server answers it; `HEAD /api/v1/mcp/skill` no longer answers `405` with `Allow: GET`
  
  Clause-②: no
  
  `createHonoApp`'s `${prefix}/*` catch-all handed the dispatcher the request's raw verb. Hono answers a `HEAD` from the `GET` route, but the verb still read `HEAD`, and the dispatcher's domains decide by comparing it with `GET`, so a `HEAD` was not answered as its `GET` on this host. Measured: `HEAD /api/v1/mcp/skill` answered `405 METHOD_NOT_ALLOWED` with `Allow: GET`; `/health`, `/ready` and the scoped root `/environments/:id` answered `404 ROUTE_NOT_FOUND`; signed in, `/analytics/meta` answered `404` and `/ai/agents` `501`; anonymous, the public `/share-links/:token/resolve` answered `401` where `GET` answers `501`. With an auth service, `HEAD /auth/config` answered `404` (it was forwarded to better-auth instead of answered as the `GET`).
  
  - **`@objectstack/hono`.** The catch-all now dispatches a `HEAD` as `GET`, and the `/auth/config` branch answers a `HEAD` as its `GET`. Every dispatcher route answers `HEAD` with its `GET` answer's status and headers, and Hono drops the body. A path that serves no `GET` keeps its `GET` answer for `HEAD` (its `405` and `Allow`, or `401` to an anonymous caller). The standalone server (`HonoServerPlugin` with the dispatcher plugin) already answered `HEAD` this way. Only the verb changes: a domain that forwards the request (the `/mcp` transport, the `/approvals/act` page) is still handed the client's `HEAD` request.
  - **`@objectstack/runtime`.** The `/approvals/act` domain decides whether a request is a `HEAD` from the forwarded request's own method, not from the dispatcher's verb. So a `HEAD` still reaches the approvals member as a `GET` and is answered with no body.
- 1ef0ee8: fix(hono): on a `createHonoApp` host, `GET /api/v1/mcp/skill` answers the raw markdown with one `Content-Type: text/markdown; charset=utf-8` and `Cache-Control: no-store`, as the standalone server does
  
  Clause-②: no
  
  - **What a caller got.** The skill is served as a single string event on the dispatcher's `result` stream channel. The adapter's stream writer framed every event outside a Vercel data stream as `data: <JSON>`, so the body was an SSE frame of a JSON-encoded string (`data: "---\nname: …"`), not markdown. It also set its own `Content-Type` and `Cache-Control` beside the domain's, so the answer carried `text/markdown; charset=utf-8, text/markdown; charset=utf-8` and `no-cache, no-store` (on a socket: two `Content-Type` lines and two `Cache-Control` lines).
  - **What it answers now.** A string event is written as given, in every stream mode, and a header the producer sets replaces the adapter's default of the same name, whatever its case. Object events are still one `data:` frame each (one JSON line in a Vercel data stream), and a stream that sets no headers still gets `text/event-stream`, `no-cache` and `keep-alive`.
  - **Unchanged:** the AI chat streams, which reach the same writer as pre-encoded Vercel data stream frames or as object parts, and every other route.
- Updated dependencies [6e43b7b]
- Updated dependencies [727091c]
- Updated dependencies [f792290]
- Updated dependencies [eda6f14]
- Updated dependencies [d702b18]
- Updated dependencies [a06f0d4]
- Updated dependencies [5a9a80b]
- Updated dependencies [8eccf51]
- Updated dependencies [1bf5f6e]
- Updated dependencies [58a2faa]
- Updated dependencies [2bcd406]
- Updated dependencies [e74ec56]
- Updated dependencies [af284b0]
- Updated dependencies [cbfa5e4]
- Updated dependencies [9822b05]
- Updated dependencies [889bf12]
- Updated dependencies [7a8733f]
- Updated dependencies [1e001c7]
- Updated dependencies [d79dc48]
- Updated dependencies [51ad8e4]
- Updated dependencies [c4526a7]
- Updated dependencies [6868514]
- Updated dependencies [2a1e48a]
  - @objectstack/runtime@18.0.0-next.4
  - @objectstack/plugin-hono-server@18.0.0-next.4
  - @objectstack/types@18.0.0-next.4

## 18.0.0-next.3

### Minor Changes

- 75ced06: fix(hono)!: `createHonoApp` refuses a declared JSON body that does not parse with `400 INVALID_REQUEST` when the dispatched domain reads it, instead of dispatching it as `{}`
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, object definition or stored shape is added, removed, renamed or re-shaped, no stored row is rewritten or deleted, and no exported declaration is added, removed or narrowed, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is the accept set of the `createHonoApp` catch-all and its `/auth/*` fallback for one input: a body declared as JSON that does not parse, which used to be dispatched as `{}` and is now refused when a domain reads it. The remedy is in the requests a client sends, never a rewrite of a package source or a stored row. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and nothing exported is removed or narrowed (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  The `${prefix}/*` catch-all handed `dispatch()` `{}` for a body that did not parse, and the data domain read that as an empty query or an empty update: a truncated `POST /data/OBJECT/query` answered every row the caller could read, and a truncated `PATCH` answered `200` for an update that changed nothing.
  
  What changes for an integrator, on a host that serves `createHonoApp`:
  
  - A `POST`, `PUT` or `PATCH` body sent as `application/json` (matched case-insensitively) that is not blank and does not parse, to a domain that reads the parsed body (the data, metadata and every other domain that takes `body`): FROM that domain's answer for `{}`, TO `400` with `{ "success": false, "error": { "code": "INVALID_REQUEST", "message": "The request body could not be parsed as JSON (it was sent as application/json). It was refused rather than read as an empty body: send a well-formed JSON document, or no body at all." } }`. The domain acts on nothing past its read of the body, and the dispatcher's own gates still answer first. This is the same status and body `@objectstack/plugin-hono-server` answers for the same request.
  - The same applies to the `/auth/*` legacy fallback that runs when no auth service is registered, for every method it hands a body (all but `GET` and `HEAD`).
  
  **Remedy, in one line.** Send a JSON body as well-formed JSON with `Content-Type: application/json`, or send no body.
  
  **Unchanged.**
  
  - An empty or whitespace-only JSON body is dispatched as `{}` (an empty query), as before.
  - A body that does not declare JSON is read as before: parsed when it is JSON, `{}` when it is not.
  - The request handed on beside the body still arrives unread, in every case. A domain that forwards it and reads its own bytes answers exactly as before, a malformed JSON body included: `/webhooks/redeliver` and the inbound automation hooks give their own refusal after their own sign-in or signature check, and the `/approvals/act` form `POST` reads its form.
  - The catch-all dispatches `GET`, `HEAD` and `DELETE` with no body, and the `/auth/*` fallback hands `GET` and `HEAD` `{}`, as before.
- 76d9dca: fix(hono)!: `createHonoApp` reads a dispatched body by `@objectstack/plugin-hono-server`'s rule, so a JSON body sent as `text/plain`, or any other body that declares neither JSON nor a form, is refused `400 INVALID_REQUEST` when the dispatched domain reads it, instead of being parsed or dispatched as `{}`
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, object definition or stored shape is added, removed, renamed or re-shaped, no stored row is rewritten or deleted, and no exported declaration is added, removed or narrowed, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is the accept set of the `createHonoApp` catch-all and its `/auth/*` fallback for bodies that declare neither JSON nor a form, which used to be parsed as JSON whatever they declared or dispatched as `{}`, and are now refused when a domain reads them. The remedy is in the requests a client sends, never a rewrite of a package source or a stored row. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and nothing exported is removed or narrowed (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  The `${prefix}/*` catch-all and the `/auth/*` legacy fallback parsed every body as JSON whatever its `Content-Type`, and handed `dispatch()` `{}` for any body that did not parse. So the two Hono doors answered one request two ways: `@objectstack/plugin-hono-server` (`objectstack dev`, `os serve`) refused a valid query body sent as `text/plain`, and this door honoured it; a garbled body that did not declare JSON reached the data domain here as `{}`, the empty query, and read every row the caller could read.
  
  What changes for an integrator, on a host that serves `createHonoApp`, for a `POST`, `PUT` or `PATCH` body read by a domain that reads the parsed body (the data, metadata and every other domain that takes `body`), and on the `/auth/*` legacy fallback for every method it hands a body (all but `GET` and `HEAD`):
  
  - A JSON body sent as `text/plain`, or as any media type other than JSON or a form: FROM parsed and honoured, TO `400` with `{ "success": false, "error": { "code": "INVALID_REQUEST", "message": "The request body was sent as text/plain, which this server does not read into a request body. It was refused rather than read as an empty body: send it as application/json." } }`, the message naming the media type that was sent.
  - Any other body that declares neither JSON nor a form (`text/plain`, `application/octet-stream`, a `+json` suffix type such as `application/merge-patch+json`, or no `Content-Type` at all), when the request declares a body (`Content-Length` other than `0`, or `Transfer-Encoding`): FROM `{}`, TO the same refusal ("sent with no Content-Type" when there is none).
  - A `multipart/form-data` or `application/x-www-form-urlencoded` body: FROM `{}`, TO its parsed fields, as `plugin-hono-server` hands them (Hono's `parseBody`: the last value of a repeated name). A form that does not parse: TO the refusal "The request body could not be parsed as form data (it was sent as multipart/form-data). It was refused rather than read as an empty body."
  
  The domain acts on nothing past its read of the body, and the dispatcher's own gates still answer first. Each answer is the status and body `@objectstack/plugin-hono-server` gives the same request. This replaces the earlier `createHonoApp` entry's statement that a body that does not declare JSON is read as before.
  
  **Remedy, in one line.** Send a JSON body with `Content-Type: application/json`, or send no body.
  
  **Unchanged.**
  
  - A body sent as `application/json` (matched case-insensitively) is parsed when well-formed, `{}` when blank or whitespace-only, and refused when it does not parse, as before.
  - A request that declares no body is dispatched as `{}`, whatever its media type.
  - The request handed on beside the body still arrives unread, in every case. A domain that forwards it and reads its own bytes answers exactly as before, whatever the body declares: `/webhooks/redeliver` and the inbound automation hooks give their own refusal after their own sign-in or signature check, and the `/approvals/act` form `POST` reads its form.
  - The catch-all dispatches `GET`, `HEAD` and `DELETE` with no body, and the `/auth/*` fallback hands `GET` and `HEAD` `{}`, as before.

### Patch Changes

- Updated dependencies [9fcea20]
- Updated dependencies [ee0e115]
- Updated dependencies [7428da0]
- Updated dependencies [b55be42]
- Updated dependencies [f7a5ebe]
- Updated dependencies [9d4fb3c]
- Updated dependencies [c5cf546]
- Updated dependencies [34b740f]
- Updated dependencies [ae4dfaf]
- Updated dependencies [2e15620]
- Updated dependencies [0cb45e9]
- Updated dependencies [605aa01]
- Updated dependencies [9e797a8]
- Updated dependencies [75ced06]
- Updated dependencies [66d2757]
- Updated dependencies [6dede7a]
- Updated dependencies [62f959d]
- Updated dependencies [cdf3777]
  - @objectstack/runtime@18.0.0-next.3
  - @objectstack/plugin-hono-server@18.0.0-next.3
  - @objectstack/types@18.0.0-next.3

## 18.0.0-next.2

### Minor Changes

- cb9841a: fix(hono,runtime)!: `createHonoApp` hands the dispatcher a repeated query name as an array, so the dispatcher's arity rules refuse it instead of answering its last value; `/packages` refuses a repeated `keepData` or `overwrite`
  
  `@objectstack/hono`'s `createHonoApp` catch-all built the dispatcher's query by copying `URLSearchParams` into an object, so a name sent twice reached `HttpDispatcher.dispatch()` as its LAST value and the first was dropped without a word. Every arity rule the dispatcher declares was therefore unreachable on a `createHonoApp` host: `GET /meta/app/crm?package=a&package=b` was answered `200` for package `b`, where the same request through `@objectstack/plugin-hono-server` is refused. The catch-all now reads the query the way `@objectstack/plugin-hono-server` does: a name sent once is the string it always was, a repeated name is the array of its values, and the object is built without dynamic property writes, so a `__proto__` name is an ordinary own key.
  
  Two `/packages` write flags read a repeat as absent, and are now refused before the registry or the protocol is touched, as `enabled` and `version` already are. `DELETE /packages/:id?keepData=true&keepData=true` dropped the package's object tables, because the protocol keeps storage only for `keepData === true`, and was answered `200`. `POST /packages?overwrite=true&overwrite=true` answered `409` "already exists" for a package one `overwrite=true` replaces. Both doors were reached that way through `@objectstack/plugin-hono-server`, whose adapter already keeps repeats, and would have been through `createHonoApp` from this change.
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling or stored shape is added, removed, renamed or re-shaped, and no exported declaration is added, removed or narrowed (the adapter's query reader and the domain's flag guard are both module-private). No stored row or package source changes, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is a query accept set: on a `createHonoApp` host every dispatcher read point that refuses a repeated single-valued name now sees the repeat and refuses it, and on every host `DELETE /packages/:id` and `POST /packages` refuse a repeated `keepData` and `overwrite`. One malformed input widens: on a `createHonoApp` host, a query pair with an empty name is no longer refused, matching `@objectstack/plugin-hono-server`. The remedy is in the request a caller sends, never a rewrite of a package source or a stored row. The other categories are closed on facts: both packages publish (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and nothing exported is removed or narrowed (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  What changes for you: send each single-valued query name once. On a `createHonoApp` host, a request that repeats one is now refused `400` in the dispatcher's envelope, `{ success: false, error: { code, message } }`, with the code and sentence the same request gets through `@objectstack/plugin-hono-server` (`VALIDATION_ERROR`, "The "NAME" query parameter was supplied N times…"; `INVALID_FILTER` on the `/data` filter slot), where it used to be answered with the last value. On every host, `DELETE /packages/:id` refuses a repeated `keepData` and `POST /packages` a repeated `overwrite`, with that same `VALIDATION_ERROR` and sentence. A name sent once is answered as before; genuinely multi-valued names such as `select` and `expand` now reach the dispatcher as the array they are. One malformed input moves the other way, to match `@objectstack/plugin-hono-server`: a query pair with an EMPTY name (`?=x`) is no longer handed to the dispatcher, so a door with a closed parameter set reads it as absent where it used to refuse it as an unknown parameter `""`. The `@objectstack/client` SDK sends each single-valued name once, and the Console's package delete sends `keepData` once.
- e1cefa5: fix(hono): `createHonoApp` answers an escaped throw that declares an ADR-0112 envelope as that envelope, not as `500 INTERNAL_ERROR` (#23365)
  
  `@objectstack/hono`'s `createHonoApp` has two catch arms: the auth mount's, and
  the `${prefix}/*` catch-all's around `HttpDispatcher.dispatch()`. Both answered
  an escaped throw from its `statusCode` alone, so a producer that declared
  `status` and a registered `code` lost both on this host. A `GET`, `PATCH` or
  `DELETE` of `/data/:object/:id` for an id that names no row answered
  `500 INTERNAL_ERROR` where the standalone REST server answers
  `404 RECORD_NOT_FOUND`. The `/data` version refusals answered `500` too (a stale
  `If-Match`'s `409 CONCURRENT_UPDATE`, and `If-Match: ""`'s
  `400 VALIDATION_FAILED`), and so did an authorization-store outage
  (`AuthzStoreUnavailableError`, `503 SERVICE_UNAVAILABLE`).
  
  **What changed.** Both arms now answer a throw that carries **both** a declared
  ADR-0112 status (a key of `HttpStatusErrorCodeMap`) **and** a code registered in
  `ErrorCode` as that envelope. The recognition is `declaredEnvelopeForThrow`, the
  rule `@objectstack/plugin-hono-server`'s direct-mount routes have used since
  #16545, so the two Hono doors answer one throw alike by construction: the same
  two conditions, the same 5xx disclosure filter (`looksLikeInternalErrorLeak`),
  and `details` and `userMessage` forwarded only when the producer declared them.
  
  The rule's other limbs come with it, as they did on the direct-mount door. A
  validation-shaped throw answers `400 VALIDATION_FAILED` with its `fields[]`. A
  driver fault the engine has already classified keeps its `500` and now carries
  the code it declared instead of `INTERNAL_ERROR`. Measured: `GET /data/:object`
  over an object whose table is missing answers `500 DATABASE_ERROR`, with the
  same message as before.
  
  **What did NOT change**, pinned in the same PR through a real `createHonoApp`
  over the real dispatcher and protocol (`packages/qa/http-conformance`):
  
  - a throw that is **not** such an envelope answers what it answered before. A
    bare `Error` is still `500 INTERNAL_ERROR` carrying `code` and `message`, with
    no `cause` in the body, and a throw that declares `statusCode` with no
    registered code keeps that status;
  - ⛔ no error code is minted and no ledger row is added.
  
  `@objectstack/plugin-hono-server` gains one export, `declaredEnvelopeForThrow`,
  which was module-private. `createHonoApp` imports it rather than restating the
  rule. Its behaviour is unchanged.
  
  Earlier entries say a `createHonoApp` host still renders the `/data` version
  refusals as `500`. This change ends that: they are answered `409` and `400` as
  declared.
  
  The `409 CONCURRENT_UPDATE` this host now answers carries `currentVersion` and
  `currentRecord` in `error.details`, the two fields the standalone REST server's
  `409` carries; `currentRecord` is the row as the caller reads it.
  
  Clause-②: yes (widening)

### Patch Changes

- 19c554d: fix(plugin-hono-server): a `409 CONCURRENT_UPDATE` answered by either Hono door carries `currentVersion`, as the standalone REST server's does (#23531)
  
  A stale `If-Match` (or `expectedVersion`) on `PATCH` or `DELETE /data/:object/:id` is refused by the protocol with `409 CONCURRENT_UPDATE`. The standalone REST server's answer carries the server's `currentVersion`, which `wire-format.mdx` documents and a conflict dialog needs: it is the token "Overwrite anyway" sends back as the next `If-Match`. The two Hono doors answered the same refusal without it. They are `@objectstack/hono`'s `createHonoApp`, which answered it `500 INTERNAL_ERROR` (the `@objectstack/hono` entry for #23365 makes it a `409`), and a route mounted on `@objectstack/plugin-hono-server`'s `HonoHttpServer`, which answered it with `code` and `message` only.
  
  - FROM `{"success":false,"error":{"code":"CONCURRENT_UPDATE","message":"…"}}` on a `HonoHttpServer` route, and `500` `{"success":false,"error":{"code":"INTERNAL_ERROR","message":"…"}}` on `createHonoApp`
  - TO `{"success":false,"error":{"code":"CONCURRENT_UPDATE","message":"…","details":{"currentVersion":"…","currentRecord":{…}}}}`
  
  The field rides `error.details`, the wrapped envelope's declared context slot. `@objectstack/client` reads a wrapped body's context from there, so `err.details.currentVersion` now carries it on these hosts too. It is read from the classification the REST server applies (`structuredCodeAnswer` in `@objectstack/types`), so it appears only when the conflict stated it. On a `HonoHttpServer` route, status, `code` and `message` are unchanged; on `createHonoApp` they are the `409` the `@objectstack/hono` entry for #23365 states. No other answer changes.
  
  `currentRecord` rides beside it, as on the REST server: the row as the caller reads it, which the protocol re-reads under the caller's own context on a version mismatch (#23586).
  
  Nothing changes in `@objectstack/hono`'s own code: `createHonoApp` renders through `declaredEnvelopeForThrow` from `@objectstack/plugin-hono-server`.
  
  Clause-②: no
- 5bb9a83: fix(plugin-hono-server): a `409 CONCURRENT_UPDATE` answered by either Hono door carries `currentRecord` as well, the caller's own read of the row, as the standalone REST server's does (#23531)
  
  The two Hono doors are `@objectstack/hono`'s `createHonoApp` and a route mounted on `@objectstack/plugin-hono-server`'s `HonoHttpServer`. Their answer to a stale `If-Match` (or `expectedVersion`) on `PATCH` or `DELETE /data/:object/:id` carried neither field: the route answered it with `code` and `message` only, and `createHonoApp` answered it `500 INTERNAL_ERROR`, which the `@objectstack/hono` entry for #23365 makes a `409`. On a version mismatch the protocol now re-reads the row under the caller's own context (#23586), so the record holds only what the caller may read, and these doors forward it beside the server's `currentVersion`.
  
  - FROM `{"success":false,"error":{"code":"CONCURRENT_UPDATE","message":"…"}}` on a `HonoHttpServer` route, and `500` `{"success":false,"error":{"code":"INTERNAL_ERROR","message":"…"}}` on `createHonoApp`
  - TO `{"success":false,"error":{"code":"CONCURRENT_UPDATE","message":"…","details":{"currentVersion":"…","currentRecord":{…}}}}`
  
  `currentRecord` is the row as the caller reads it. A field the caller's field-level rules hide is absent from it, and a row the caller's row-level rules hide answers `404 RECORD_NOT_FOUND` with neither field, as the REST server answers. It is read from the classification the REST server applies (`structuredCodeAnswer` in `@objectstack/types`), so it appears only when the conflict stated it, and `@objectstack/client` reads it as `err.details.currentRecord` on these hosts. On a `HonoHttpServer` route, status, `code` and `message` are unchanged; on `createHonoApp` they are the `409` the `@objectstack/hono` entry for #23365 states. No other answer changes.
  
  Nothing changes in `@objectstack/hono`'s own code: `createHonoApp` renders through `declaredEnvelopeForThrow` from `@objectstack/plugin-hono-server`.
  
  Clause-②: no
- fa6a608: fix(hono): `createHonoApp`'s catch arms withhold a driver diagnostic from an undeclared `500` instead of shipping it to the client (#23532)
  
  Clause-②: no
  
  `@objectstack/hono`'s `createHonoApp` has two catch arms: the auth mount's, and the `${prefix}/*` catch-all's around `HttpDispatcher.dispatch()`. A throw that does not declare an ADR-0112 envelope is answered from its own `message`, and that message was shipped unread. A driver diagnostic therefore reached the client verbatim: on a host whose object `ghost` was registered but whose table was never synced, `POST /api/v1/data/ghost` answered `500 INTERNAL_ERROR` with the message `insert into [statement and bound values redacted] - no such table: ghost`, naming the SQLite error and the physical table.
  
  **What changed.** Before it ships that message, the arm now asks `looksLikeInternalErrorLeak` (`@objectstack/types`), as every other door that emits a thrown message already does: `HttpDispatcher.error`, the REST registrars, `@objectstack/plugin-hono-server`'s direct-mount routes and this adapter's own `/auth/config` arm. When the answer is a `5xx` and the message looks like a driver or SQL dump, the message is replaced by the same text those doors use, `Internal server error`. The status and the `code` are unchanged.
  
  **What did NOT change:**
  
  - a `5xx` whose message does not look like a dump keeps it: a bare `new Error('boom')` is still `500 INTERNAL_ERROR` with the message `boom`;
  - a `4xx` keeps its message, as on the other doors, because a `4xx` message is an answer meant for the caller;
  - a throw that declares an ADR-0112 envelope is answered as declared, as before.
- Updated dependencies [cb9841a]
- Updated dependencies [584e737]
- Updated dependencies [3d231ba]
- Updated dependencies [0f05907]
- Updated dependencies [b1e9280]
- Updated dependencies [e1cefa5]
- Updated dependencies [1d79556]
- Updated dependencies [c980d11]
- Updated dependencies [0ecac96]
- Updated dependencies [dd29bbe]
- Updated dependencies [daafae6]
- Updated dependencies [650933e]
- Updated dependencies [cac0be8]
- Updated dependencies [1f3ac4f]
- Updated dependencies [70d4c06]
- Updated dependencies [19c554d]
- Updated dependencies [5bb9a83]
- Updated dependencies [c263588]
- Updated dependencies [7c6b7f4]
- Updated dependencies [4feb2d0]
- Updated dependencies [f7cd580]
- Updated dependencies [c9810dd]
- Updated dependencies [cd86e41]
- Updated dependencies [395ca21]
- Updated dependencies [9e0945c]
- Updated dependencies [6ee483c]
  - @objectstack/runtime@18.0.0-next.2
  - @objectstack/plugin-hono-server@18.0.0-next.2
  - @objectstack/types@18.0.0-next.2

## 18.0.0-next.1

### Patch Changes

- Updated dependencies [8024e12]
- Updated dependencies [d4aaeaf]
- Updated dependencies [3c1a046]
- Updated dependencies [917b1a0]
- Updated dependencies [d9d7edd]
- Updated dependencies [d45d0e9]
- Updated dependencies [37510aa]
- Updated dependencies [01d5034]
- Updated dependencies [f24574a]
- Updated dependencies [430e5f5]
- Updated dependencies [5d3018d]
- Updated dependencies [28e294f]
  - @objectstack/runtime@18.0.0-next.1
  - @objectstack/types@18.0.0-next.1
  - @objectstack/plugin-hono-server@18.0.0-next.1

## 18.0.0-next.0

### Minor Changes

- 5cfd866: feat(sharing): a share-link password can be sent in the `X-Share-Password` header whatever its characters, under a declared encoding (`X-Share-Password-Encoding: utf-8`)
  
  Clause-②: yes (widening)
  
  - **What was missing.** A browser cannot put a character above U+00FF in a request header (`Headers` throws a `TypeError` before the request leaves), and it strips leading and trailing spaces. `createLink` accepts any password, so a link whose password has a CJK character or an emoji could not be opened through the header.
  - **What is now accepted.** A new companion request header, `X-Share-Password-Encoding`, declares how `X-Share-Password` is encoded. Its one value is `utf-8`, compared case-insensitively. Under it, `X-Share-Password` carries the password's UTF-8 bytes percent-encoded, as `encodeURIComponent(password)` produces them, and both public routes (`GET /api/v1/share-links/:token/resolve` and `/:token/messages`) decode it on both mounts: the sharing plugin's routes and the runtime dispatcher's `/share-links` domain. Both read the pair through one helper, `readSharePasswordHeader`, exported from `@objectstack/types` with the header-name constants.
  - **Unchanged.** Without `X-Share-Password-Encoding`, `X-Share-Password` is read raw, exactly as before, so every value a client sends today resolves as it did. That includes a Latin-1 password and a raw password containing `%`; the server never percent-decodes a value nobody declared encoded. The `?password=` query parameter is still read first, and when it is present the header pair is not read.
  - **What is refused.** `X-Share-Password-Encoding` naming any other value, or a password header that is not percent-encoded UTF-8 under `utf-8` (a `%` without two hex digits, octets that are not well-formed UTF-8, a character outside visible ASCII), answers `400 VALIDATION_FAILED` before the token is looked up. It is never compared raw instead. The message names the headers and the rule, never the presented value.
  - **Response headers.** Both public routes now answer `Vary: X-Share-Password, X-Share-Password-Encoding`, still beside `Cache-Control: no-store`.
  - **Cross-origin clients.** `X-Share-Password-Encoding` is in the default CORS preflight allow-list (`DEFAULT_CORS_ALLOW_HEADERS` in `@objectstack/plugin-hono-server`, which the `@objectstack/hono` adapter also applies). A deployment that passes its own `allowHeaders` must add `X-Share-Password-Encoding` beside `X-Share-Password` to let a cross-origin client send an encoded password.

### Patch Changes

- 26aa999: fix(runtime,hono): approval e-mail links work on a kernel with no raw HTTP app — the dispatcher serves `/approvals/act`, and the Hono catch-all no longer consumes request bodies
  
  Clause-②: no
  
  On a self-hosted server, `@objectstack/plugin-approvals` serves the ADR-0043 action page (the approve / reject link in an approval e-mail or IM message) by mounting `GET` and `POST /api/v1/approvals/act` on the raw Hono app. A hosted tenant kernel has no raw app, so on that shape the path answered `404 ROUTE_NOT_FOUND` and every action link was dead.
  
  **`@objectstack/runtime`.** `HttpDispatcher` now serves exactly `/approvals/act` (no sub-paths) for `GET`, `HEAD` and `POST`. It forwards the request, unread, to the request kernel's `approvals` service (`IApprovalService.handleActionPage`) and returns that `Response` as it is.
  
  - `HEAD` answers as the self-hosted mount does: the `GET` page's status and headers, with no body. It renders and never decides.
  - No `approvals` service registered, or one without `handleActionPage`: `501 NOT_IMPLEMENTED`, naming which. Never `ROUTE_NOT_FOUND`.
  - A member that throws: a sanitised `500 INTERNAL_ERROR`, with the original error in the server log. The same answer, logged, when a transport hands over a `POST` whose body was already read, instead of an "invalid link" page for a live link.
  - The token is the only credential, as on the self-hosted mount. The project-membership gate now skips the exact act path (unscoped or `/environments/:id`-scoped), so a signed-in caller who is not a member of the environment reaches the page like an anonymous one instead of getting `403 PROJECT_MEMBERSHIP_REQUIRED`. Every other path, `/approvals/act/...` and `/approvals/requests/...` included, is checked as before.
  
  **`@objectstack/hono`.** The `createHonoApp` catch-all (and the `/auth/*` fallback) read the JSON body with `c.req.json()`, which consumed the raw request for every `Content-Type`. A domain that forwarded the request got it empty. The body is now parsed from a clone, so `context.request` reaches the dispatcher unread, byte for byte. The parsed `body` the domains receive is unchanged for every input: JSON values as parsed, and `{}` for an empty, form, text or invalid body. The cost is that a request body is buffered twice for the life of the request.
  
  Nothing changes on a self-hosted server: the plugin's raw-app mount still serves the path there and never reaches the dispatcher.
- Updated dependencies [fec87e7]
- Updated dependencies [34dba5a]
- Updated dependencies [67b669e]
- Updated dependencies [45e206e]
- Updated dependencies [cd3d391]
- Updated dependencies [95a8435]
- Updated dependencies [9e9e6f9]
- Updated dependencies [4806b18]
- Updated dependencies [1802315]
- Updated dependencies [06cc45d]
- Updated dependencies [7895671]
- Updated dependencies [b389e43]
- Updated dependencies [240890c]
- Updated dependencies [1fb274e]
- Updated dependencies [5cfd866]
- Updated dependencies [a543e24]
- Updated dependencies [d0bb78e]
- Updated dependencies [8f2e808]
- Updated dependencies [3aa0c7b]
- Updated dependencies [fbcbcf1]
- Updated dependencies [f4069c5]
- Updated dependencies [a45d5d8]
- Updated dependencies [ca135dc]
- Updated dependencies [746637e]
- Updated dependencies [db9cf80]
- Updated dependencies [c572fe2]
- Updated dependencies [b53b949]
- Updated dependencies [faf6348]
- Updated dependencies [0fea05f]
- Updated dependencies [26aa999]
- Updated dependencies [cb3bb93]
- Updated dependencies [5081090]
- Updated dependencies [ec7c7e0]
- Updated dependencies [6d5191e]
- Updated dependencies [8558668]
- Updated dependencies [fe58bbc]
- Updated dependencies [51f36e7]
- Updated dependencies [20028df]
- Updated dependencies [8bc7836]
- Updated dependencies [117817e]
- Updated dependencies [0cbfb7c]
- Updated dependencies [7f2f081]
- Updated dependencies [4267484]
- Updated dependencies [c5b43b6]
- Updated dependencies [6662e3f]
- Updated dependencies [0aef788]
- Updated dependencies [8c10776]
- Updated dependencies [a3d47c2]
- Updated dependencies [21c8644]
  - @objectstack/runtime@18.0.0-next.0
  - @objectstack/types@18.0.0-next.0
  - @objectstack/plugin-hono-server@18.0.0-next.0

## 17.7.0

### Patch Changes

- f5b8e29: Share-link passwords follow the platform's credential rules (#21839).
  
  - **The stored hash never leaves the server.** The share-link mint response (`POST /api/v1/share-links`, and `ShareLinkService.createLink`'s return value) no longer carries `password_hash`. The list and the redemption result are projected the same way. A client that reads a link's password state keeps reading it from the redemption route's `NEEDS_PASSWORD` answer, as before.
  - **The stored form is the platform's slow password hash.** New passwords are hashed with scrypt at the parameters account passwords use, instead of one salted SHA-256. Links minted before this release keep working: a stored password in a legacy form still verifies, and it is re-hashed into the new form on its first successful redemption. Every comparison is constant-time. A deployment that injects its own `hashPassword` / `verifyPassword` pair is unaffected, and its stored forms are left alone.
  - **The password travels in a header.** Both public share-link routes (`GET /api/v1/share-links/:token/resolve` and `/:token/messages`) accept the `x-share-password` request header, the preferred form, because a header is not part of the request URL. The `?password=` query parameter is still accepted for compatibility, so current consoles keep working until they move to the header. `/messages` accepted only the query parameter on this mount before.
  - **Cross-origin clients can send the header.** `X-Share-Password` is in the default CORS preflight allow-list (`DEFAULT_CORS_ALLOW_HEADERS` in `@objectstack/plugin-hono-server`, which the `@objectstack/hono` adapter also applies). A deployment that passes its own `allowHeaders` is unchanged; add the header to that list to let a cross-origin client use it.
  - **Public share-link answers are not cached.** Both public routes answer with `Cache-Control: no-store` and `Vary: X-Share-Password` on every outcome, on both mounts (the sharing plugin's routes and the runtime dispatcher's `/share-links` domain). The authenticated create, list and revoke routes are unchanged.
  - **Hashing works in WebContainer.** On StackBlitz WebContainer, where `node:crypto.scrypt` is incomplete, the password is hashed with the pure-JS scrypt from `@noble/hashes` (now a dependency of `@objectstack/plugin-sharing`, as it already is of `@objectstack/plugin-auth`), at the same parameters and in the same stored form. A hash made on either runtime verifies on the other.
- Updated dependencies [909229e]
- Updated dependencies [96a9719]
- Updated dependencies [748b240]
- Updated dependencies [50e1c65]
- Updated dependencies [1fd5664]
- Updated dependencies [1d0600b]
- Updated dependencies [6d728b8]
- Updated dependencies [b206403]
- Updated dependencies [85e29b8]
- Updated dependencies [2f837a5]
- Updated dependencies [abe8f28]
- Updated dependencies [6c5697d]
- Updated dependencies [9a4182a]
- Updated dependencies [bd70706]
- Updated dependencies [aa0d4b9]
- Updated dependencies [5d0e4e2]
- Updated dependencies [045b946]
- Updated dependencies [316be32]
- Updated dependencies [6946f2f]
- Updated dependencies [83e2fee]
- Updated dependencies [309224d]
- Updated dependencies [e83c9f6]
- Updated dependencies [025008a]
- Updated dependencies [75ddcd1]
- Updated dependencies [a0176ef]
- Updated dependencies [149153c]
- Updated dependencies [088428f]
- Updated dependencies [f5b8e29]
- Updated dependencies [e6dc7a2]
- Updated dependencies [faf8dce]
- Updated dependencies [131b937]
- Updated dependencies [753e7a1]
- Updated dependencies [80f9f7e]
  - @objectstack/runtime@17.7.0
  - @objectstack/types@17.7.0
  - @objectstack/plugin-hono-server@17.7.0

## 17.6.0

### Patch Changes

- Updated dependencies [5a23096]
- Updated dependencies [c96beb2]
- Updated dependencies [3f45b6c]
- Updated dependencies [96e7244]
- Updated dependencies [4b45afa]
- Updated dependencies [c8111a5]
- Updated dependencies [b9087d7]
- Updated dependencies [7c5a311]
- Updated dependencies [49d2a24]
- Updated dependencies [76bd58f]
- Updated dependencies [cb4c31d]
- Updated dependencies [8368f1c]
- Updated dependencies [514001a]
- Updated dependencies [70dae53]
- Updated dependencies [f20f669]
- Updated dependencies [2bddb19]
- Updated dependencies [7a606a9]
- Updated dependencies [f3b16fc]
- Updated dependencies [454bbb6]
- Updated dependencies [01e78dc]
- Updated dependencies [a186aea]
- Updated dependencies [00f045d]
  - @objectstack/runtime@17.6.0
  - @objectstack/types@17.6.0
  - @objectstack/plugin-hono-server@17.6.0

## 17.5.0

### Patch Changes

- Updated dependencies [7f62536]
- Updated dependencies [7d0f911]
- Updated dependencies [fdeeea0]
- Updated dependencies [3c48234]
- Updated dependencies [08b213e]
- Updated dependencies [89a652b]
- Updated dependencies [4af758d]
- Updated dependencies [bdb247d]
- Updated dependencies [cea85fd]
- Updated dependencies [1a25f4a]
- Updated dependencies [182bbde]
- Updated dependencies [75237a9]
- Updated dependencies [310760d]
- Updated dependencies [2b6a207]
- Updated dependencies [2b08a72]
- Updated dependencies [758ac40]
- Updated dependencies [156792e]
- Updated dependencies [99fcb4a]
- Updated dependencies [74832b6]
- Updated dependencies [c17ff70]
- Updated dependencies [74327d3]
- Updated dependencies [2cac363]
- Updated dependencies [fc91239]
- Updated dependencies [0318faf]
- Updated dependencies [4fef271]
- Updated dependencies [a484966]
- Updated dependencies [2767af8]
- Updated dependencies [215840f]
- Updated dependencies [13d5294]
- Updated dependencies [c02fa12]
- Updated dependencies [0b4022b]
- Updated dependencies [0862063]
- Updated dependencies [f9977c1]
- Updated dependencies [3875ae6]
- Updated dependencies [95fb417]
- Updated dependencies [3fd3a4f]
- Updated dependencies [90ff10a]
- Updated dependencies [b7b6cdd]
- Updated dependencies [a9fb83e]
- Updated dependencies [b81da66]
- Updated dependencies [fa00ebf]
- Updated dependencies [2bcd5cf]
- Updated dependencies [cc40033]
- Updated dependencies [95f729a]
- Updated dependencies [5049a3c]
- Updated dependencies [5c7aa46]
- Updated dependencies [45f428d]
- Updated dependencies [9449512]
- Updated dependencies [d1c01ff]
- Updated dependencies [76ddab7]
- Updated dependencies [ea4d164]
- Updated dependencies [c3ebe4a]
- Updated dependencies [0a56d3b]
- Updated dependencies [cefe068]
- Updated dependencies [288fe9c]
- Updated dependencies [e77a23f]
- Updated dependencies [6e3462d]
- Updated dependencies [331a1a2]
- Updated dependencies [e6965dd]
- Updated dependencies [5a95b0e]
- Updated dependencies [ca31ff6]
- Updated dependencies [0ced0aa]
- Updated dependencies [777d0c2]
- Updated dependencies [f04be62]
- Updated dependencies [4280055]
- Updated dependencies [de1a611]
  - @objectstack/types@17.5.0
  - @objectstack/runtime@17.5.0
  - @objectstack/plugin-hono-server@17.5.0

## 17.4.0

### Minor Changes

- cfb64a6: `createHonoApp` mounts the auth surface where the auth service actually serves, and refuses a prefix it cannot serve it under.
  
  The documented embed did not reach better-auth at all. `createHonoApp` mounted `/auth/*` under its own `prefix` (default `/api`) while `AuthPlugin` configures better-auth with `basePath: '/api/v1/auth'`, so the two never intersected. The forwarded request could only 404, that 404 fell through to the terminal dispatcher catch-all, and the caller got a `200` with an empty body. Measured on a real kernel with `AuthPlugin`, driving `createHonoApp({ kernel })` with both defaults untouched:
  
  ```
  POST /api/auth/sign-in/email   (valid shape, wrong password)  ->  200  {}
  GET  /api/auth/get-session                                    ->  200  {}
  POST /api/auth/sign-up/email                                  ->  200  {}
  ```
  
  A failed sign-in answering `200 {}` is the silent-success shape: a client that reads `res.ok` sends the user into an authenticated view with no session. The same boot now answers, through the same embed:
  
  ```
  POST /api/v1/auth/sign-in/email  (wrong password)  ->  401  {"message":"Invalid email or password","code":"INVALID_EMAIL_OR_PASSWORD"}
  GET  /api/v1/auth/get-session                      ->  200  null
  POST /api/v1/auth/delete-user                      ->  401  {"message":"Unauthorized","code":"UNAUTHORIZED"}
  ```
  
  **Neither default moves.** `prefix` still defaults to `/api` and the auth `basePath` still defaults to `/api/v1/auth`. What changed is which of the two decides the mount:
  
  - **`@objectstack/hono`** — the `/auth/*` mount is derived from the auth service's configured `basePath`, read at app-construction time, rather than from `prefix`. An auth service that does not expose its base path keeps the previous `${prefix}/auth` mount, so a custom or older auth service is unaffected.
  - **`@objectstack/hono`** — a `prefix` the auth base path is not inside now **refuses at construction**, naming both values and every one-line fix that actually constructs: move the app up to the base path's own parent namespace, or configure better-auth down under the prefix (carrying the leading slash the prefix may itself be missing). ⛔ A direction with no working answer is not offered rather than offered wrongly — a single-segment base has no usable parent prefix, because `''` falls back to `/api` and `'/'` mounts every other route of the app under `//`. Previously that composition served auth outside the namespace the host asked for while `${prefix}/auth/*` answered `200 {}`. This is the one behaviour that can stop an app booting: a deployment passing, say, `prefix: '/custom'` alongside the default auth base path was already not serving auth, and now says so instead of failing silently.
  - **`@objectstack/plugin-auth`** — `AuthManager.getBasePath()` is new and public: the configured base path in its one normalised spelling (a leading slash added when absent, trailing slashes stripped), which is the spelling an HTTP adapter can mount on. ⛔ **Purely additive — no configured `basePath` changes anything this package does.** better-auth is still handed the configured string verbatim, and the route-ownership walk still normalises its own copy; that copy now reads this accessor instead of repeating the expression. ⛔ It is **not** the string better-auth receives, and it is **not** the single definition of the value. `getAuthIssuer()` and `getMcpResourceUrl()` still derive their own copies and are deliberately unchanged: they are the OAuth `iss` this AS advertises and the RFC 8707 resource identifier a token's `aud` is matched against, both compared by exact string by relying parties, so retiring their copies moves published identifiers and is not a tidy-up that belongs on this card (filed as #16399). Normalising the string handed to better-auth is that same move seen from the other side — it shifts the access-token `iss` off `getAuthIssuer()`, and this manager's own `verifyMcpAccessToken` then rejects every MCP token the deployment mints. Measured on a real `client_credentials` token, and not done.

### Patch Changes

- 1c00b01: The Hono adapter's `/auth/*` mount yields only a 404 that disclaims ownership
  
  `createHonoApp`'s `${prefix}/auth/*` mount forwards every request under it to the
  kernel's `auth` service and, since #4117, hands the request on to the rest of the
  chain when that service answers 404 — which is what keeps `/auth/me/permissions`
  and `/auth/me/localization` reachable through the gated `dispatch()`. The yield
  had only the status to go on, so it could not tell "I do not serve this path"
  from "I serve it and the answer is 404".
  
  Measured on a real boot through this adapter (a real kernel with `AuthPlugin`,
  `prefix: '/api/v1'`), `GET /api/v1/auth/delete-user/callback?token=…&callbackURL=…`
  answered `404 {"message":"Not found","code":"NOT_FOUND"}` from better-auth and
  `200 {}` on the wire. `plugin-auth`'s route ledger carries that route under its
  `disabled` disposition precisely because it is published and answers 404, so the
  ledger's recorded answer was true of the auth service and false on this adapter's
  wire. Nothing had to be composed in for that: the `${prefix}/*` dispatcher
  catch-all this same function registers is terminal and answers `200 {}` for paths
  under `/auth/`.
  
  The mount now asks the auth service whether its own router serves the path, via
  an optional `ownsRoute(request)` — the seam `AuthManager` grew in the plugin-side
  fix for the same defect — and yields only when it does not. Every answer that is
  not a literal `true` (no such method, a throw, anything else) means yield, so a
  service predating the method behaves exactly as before and a failure to decide
  can never cost the ordering-independent surface.
  
  ⛔ The mount is unchanged and still claims `${prefix}/auth/*`; 401/403 were never
  yielded and still are not. What narrowed is only which 404 may be handed on.
- fc0a783: `createHonoApp` no longer discards the status and body of a dispatcher result that is already a `Response` — it hands the object on unchanged.
  
  `HttpDispatcherResult.result` is declared for direct response objects ("For flexible return types or direct response objects (Response/NextResponse)"), and the runtime really puts one there: the `/auth` domain returns whatever the auth service answered as `{ handled: true, result: response }`. The adapter's `toResponse` had no arm for that. It tested `result.type` for the `redirect` and `stream` descriptors, a `Response` spells neither, and the fall-through was `c.json(res, 200)` — so the real status was replaced by a literal `200` and the real body by `JSON.stringify` of a `Response`, which is `{}` because a `Response` has no own enumerable properties.
  
  Measured on a real boot through this adapter (a real kernel, the real dispatcher, `prefix: '/api/v1'`), an auth service answering an honest 404 on a path it does not serve:
  
  ```
  GET /api/v1/auth/me/permissions
    the door answered : 404 {"message":"Not found","code":"NOT_FOUND"}
    the caller read   : 200 {}
  ```
  
  A discarded status is not a missing answer, it is a wrong one that reads as success: `res.ok`, `status === 200` and "nothing threw" all report a refusal, a 404 or a 500 as a completed operation, and a fail-closed guard written as `if (!data) return false` does not fire on `{}` because `{}` is truthy. Callers embedding this adapter now see the status and the body the door actually produced, along with its headers, and a non-JSON body arrives byte-identical instead of being re-serialized.
  
  The check is `instanceof Response` and nothing else: the `redirect` and `stream` descriptor arms, the plain-object rendering after them, and the separate `response` arm all behave exactly as before.
- Updated dependencies [429ec1e]
- Updated dependencies [233222e]
- Updated dependencies [e9fcd6b]
- Updated dependencies [98191d2]
- Updated dependencies [f1a1028]
- Updated dependencies [c1eafe6]
- Updated dependencies [68437d4]
- Updated dependencies [44c849c]
- Updated dependencies [68f8f77]
- Updated dependencies [6491463]
- Updated dependencies [da1cffb]
- Updated dependencies [ce8bfc9]
- Updated dependencies [bca21f7]
- Updated dependencies [2c753fe]
- Updated dependencies [fa85759]
- Updated dependencies [5f7fa1d]
- Updated dependencies [088f761]
- Updated dependencies [3e560da]
- Updated dependencies [6615a02]
- Updated dependencies [cf9bda4]
- Updated dependencies [f2f6684]
- Updated dependencies [ac6213e]
- Updated dependencies [4db3c61]
- Updated dependencies [92b5d7f]
- Updated dependencies [8a12067]
- Updated dependencies [de75e40]
- Updated dependencies [e9fcd6b]
- Updated dependencies [401e50a]
- Updated dependencies [b834b48]
- Updated dependencies [ee32e1c]
- Updated dependencies [4b0508e]
- Updated dependencies [b31ebfe]
- Updated dependencies [4c0b22b]
- Updated dependencies [8744de9]
- Updated dependencies [c5d6803]
- Updated dependencies [f7db8f4]
- Updated dependencies [1ecee3e]
- Updated dependencies [3d3f60e]
  - @objectstack/runtime@17.4.0
  - @objectstack/plugin-hono-server@17.4.0
  - @objectstack/types@17.4.0

## 17.3.0

### Patch Changes

- Updated dependencies [387e231]
- Updated dependencies [f19475c]
- Updated dependencies [1dcb995]
- Updated dependencies [655b106]
- Updated dependencies [101ad2c]
- Updated dependencies [39d625f]
- Updated dependencies [3171324]
- Updated dependencies [7ef0268]
- Updated dependencies [4bd6faa]
- Updated dependencies [6a180e4]
- Updated dependencies [fe3d74f]
- Updated dependencies [266436a]
- Updated dependencies [803eaab]
- Updated dependencies [23843d3]
- Updated dependencies [73ad0bb]
- Updated dependencies [dc7c226]
- Updated dependencies [e755295]
- Updated dependencies [a81aa9d]
- Updated dependencies [c54d4d3]
- Updated dependencies [d2b2381]
- Updated dependencies [0783d7b]
- Updated dependencies [a21d2a9]
- Updated dependencies [67ceb9a]
- Updated dependencies [56c093c]
- Updated dependencies [e7191ce]
- Updated dependencies [e7dfb1d]
- Updated dependencies [b6d3d76]
- Updated dependencies [1524927]
- Updated dependencies [34ce8e7]
- Updated dependencies [8542bd4]
- Updated dependencies [2af5eac]
- Updated dependencies [bfe13c8]
- Updated dependencies [0fb3044]
- Updated dependencies [963e2f1]
- Updated dependencies [22e5236]
- Updated dependencies [e5ce2ed]
- Updated dependencies [066dd3b]
- Updated dependencies [3800e42]
- Updated dependencies [c68c670]
- Updated dependencies [090f230]
- Updated dependencies [2cf5a96]
- Updated dependencies [15eb2c9]
- Updated dependencies [dd999ce]
- Updated dependencies [63f3b43]
- Updated dependencies [8ce628a]
- Updated dependencies [fb5fbb8]
- Updated dependencies [ad54eb3]
- Updated dependencies [6a571d3]
- Updated dependencies [878aa2e]
- Updated dependencies [df657d9]
- Updated dependencies [9c7d9d4]
- Updated dependencies [7986d97]
- Updated dependencies [469cbc9]
- Updated dependencies [e6ac0c6]
- Updated dependencies [84199cb]
- Updated dependencies [735f5c7]
- Updated dependencies [dc75ba8]
- Updated dependencies [db8c288]
- Updated dependencies [0e5fe7f]
- Updated dependencies [add4360]
- Updated dependencies [20293d6]
- Updated dependencies [9981f31]
- Updated dependencies [a23603e]
- Updated dependencies [87ad30c]
- Updated dependencies [9735662]
- Updated dependencies [4d5b4f8]
  - @objectstack/runtime@17.3.0
  - @objectstack/types@17.3.0
  - @objectstack/plugin-hono-server@17.3.0

## 17.2.0

### Patch Changes

- 145ba75: docs: repair the dead repo-relative targets in four published READMEs (#10813)
  
  A published README ships inside the npm tarball, so a dead relative link in one
  is shipped to every reader who installs the package. Nine of them were measured
  across four packages, and nothing read them: `check:published-readme-links`
  checked docs-site URLs, `check:published-readme-exports` checked fenced import
  lines, and the lychee lane never sees `packages/**/README.md`.
  
  `@objectstack/runtime` carried six dead targets. Each was traced to where the
  content actually went rather than deleted:
  
  - `MINI_KERNEL_GUIDE.md`, `MINI_KERNEL_ARCHITECTURE.md` and
    `MINI_KERNEL_IMPLEMENTATION.md` were deleted from the repo root in January as
    "redundant markdown files" (d709ecce68 — 14 files, 5051 deletions, nothing
    added). The kernel reference they described is the docs site now, so the
    Documentation section is the same footer eight sibling READMEs already use.
  - `examples/host/` was renamed to `examples/app-host`, then `apps/server`, then
    `apps/objectos`, and finally split out to `objectstack-ai/cloud`. In-repo, an
    HTTP server in front of the runtime is `@objectstack/plugin-hono-server` plus
    the `@objectstack/hono` adapter, so the bullet points there.
  - `examples/msw-react-crud/` became `examples/app-react-crud`, then
    `apps/console`, and now ships as `@object-ui/console` from another repo.
  - `test-mini-kernel.ts` was a root-level scratch script; this package's suite is
    179 test files under `src/`.
  - The section also ended on a truncated bullet with an unterminated backtick
    (`` - `packages/runtime/src/ ``), which is now a real pointer to that suite.
  
  The other three packages: `@objectstack/hono` and `@objectstack/service-package`
  still spelled `@objectstack/driver-sql` as `../../plugins/driver-sql`, stale
  since the driver moved to `packages/drivers/` (#5618). `@objectstack/plugin-security`
  and `@objectstack/service-package` linked three packages that are in no directory
  of this repo (`plugin-org-scoping`, `service-tenant`, `service-marketplace`);
  those links are dropped and the names kept as code spans, which is the spelling
  those same files already use for a package they cannot point at in-tree. Whether
  those three packages exist at all is a separate question, filed separately.
- Updated dependencies [128684d]
- Updated dependencies [222d06f]
- Updated dependencies [d806081]
- Updated dependencies [98ea344]
- Updated dependencies [b03a880]
- Updated dependencies [46d34ab]
- Updated dependencies [914c413]
- Updated dependencies [5b39785]
- Updated dependencies [67630c4]
- Updated dependencies [047ac86]
- Updated dependencies [a79bd35]
- Updated dependencies [145ba75]
- Updated dependencies [13a6cb4]
- Updated dependencies [9f483d9]
  - @objectstack/runtime@17.2.0
  - @objectstack/plugin-hono-server@17.2.0
  - @objectstack/types@17.2.0

## 17.1.0

### Minor Changes

- 4e52147: feat(adapters): the hono adapter's two discovery bodies join the response envelope (#9436)
  
  <!-- adr-0087: not-required (no-migration-prescription) Additive wire change:
  `GET {prefix}` and `GET {prefix}/discovery` gain `success: true` beside the
  existing `data` key — nothing authorable and no key is renamed, retired or
  removed, so there is no conversion to register. Every measured reader
  (`@objectstack/client` `connect()`'s `body.data || body`, the QA http-adapter's
  `'routes' in body` discriminator, objectui's `typeof body.success === 'boolean'
  && 'data' in body` unwrap) resolves the new shape to the same document. -->
  
  `GET {prefix}` and `GET {prefix}/discovery` answered `{ data: <discovery> }`
  with no `success` flag — one key short of the declared `BaseResponseSchema`
  envelope. They now answer `{ success: true, data: <discovery> }`.
  
  Maintainer ruling on #9436 (2026-08-18, option A), deliberately not inheriting
  #9389's pre-auth exemption: these bodies are read by SDKs, codegen and AI
  clients — the envelope's core constituency — rather than by our own shells,
  and the migration is one key. Readers that unwrapped `body.data` keep working
  unchanged; envelope-aware readers that discriminate on `success` now unwrap
  this mount correctly.
- 88e1bac: fix(api): the plugin-mounted Hono error paths answer the declared envelope — six refusal bodies stop speaking the pre-#3675 dialect (#9364)
  
  Six hand-built refusal bodies on plugin-mounted Hono routes departed from
  `BaseResponseSchema`. They were invisible to every check in the repo until
  #9267 added the gate's third surface, which discovers these routes by parsing
  rather than by filename. This converts the **error-path** half of what that
  first run measured; the bare pre-auth discovery payloads it also found are a
  separate wire ruling (#9389) and are untouched here.
  
  **If you branch on these bodies, this is the change.** Every one of them was
  readable only by reaching for a key the contract does not declare, so no
  consumer that followed `ApiErrorSchema` was reading them successfully in the
  first place — `body.error.message` read `undefined` on all six.
  
  `@objectstack/plugin-hono-server` — the adapter's own refusals, the answer any
  host using it as its transport gets for an unmatched request or a handler that
  produced nothing:
  
  | status | was | now |
  |:--|:--|:--|
  | 404 unmatched path | `{ error: 'Not found' }` | `{ success: false, error: { code: 'ENDPOINT_NOT_FOUND', message: 'Not found' } }` |
  | 405 method mismatch | `{ error, code, message, method, path, allowed }` | `{ success: false, error: { code: 'METHOD_NOT_ALLOWED', message, details: { method, path, allowed } } }` |
  | 500 handler wrote nothing | `{ error: 'No response from handler' }` | `{ success: false, error: { code: 'INTERNAL_ERROR', message: 'No response from handler' } }` |
  | 500 fallback threw | `{ error: 'Fallback handler failed' }` | `{ success: false, error: { code: 'INTERNAL_ERROR', message: 'Fallback handler failed' } }` |
  
  The 405 is the sharpest of the four: it already carried a real semantic code,
  but placed it BESIDE `error` rather than inside it, so `body.error.code` read
  `undefined` while `body.code` worked — the #7035 dialect. Its `code` **value**
  is unchanged (`METHOD_NOT_ALLOWED`, a `StandardErrorCode` member); only its
  position moved, along with the three context keys, which are now
  `error.details` — the slot `ApiErrorSchema` declares for exactly that. The
  `Allow` header is unchanged and remains the primary channel for it.
  
  `@objectstack/hono` — the shared `errorJson` helper wrote the HTTP **status**
  into `error.code`, so every refusal from this mount shipped `error.code: 404`
  or `500` where `ApiErrorSchema.code` declares a closed STRING vocabulary
  (ADR-0112 D3/D4). It now derives the standard member for the status through
  `resolveThrownHttpError` (`@objectstack/types`) — the one rule the REST and
  dispatcher doors already read for this question, so this third door does not
  become a fourth dialect. A 404 from this mount now carries
  `error.code: 'RESOURCE_NOT_FOUND'`; the numeric status stays where it is
  authoritative, on the response line.
  
  `@objectstack/cli` — the unbound-hostname 404 from `os serve`'s
  `OS_ROOT_DOMAIN` guard answered
  `{ error: 'environment_not_found', message, hostname }`: a bare-string error
  with two stray top-level keys, and a lowercase code where error codes are
  `SCREAMING_SNAKE`. It is now
  `{ success: false, error: { code: 'ENVIRONMENT_NOT_FOUND', message, details: { hostname } } }`.
  The `Accept: text/html` branch still serves the styled 404 page, unchanged.
  
  **The cross-adapter reference implementation moved with it.**
  `@objectstack/http-conformance`'s zero-dependency `NodeHttpServer` mirrors the
  adapter's unmatched-request bodies byte-for-byte on purpose — the whole point
  of that package is proving the transport port is free of framework-isms, and
  `fallback-seam.conformance.test.ts` runs the same cases against both. Leaving
  it behind would have made "both adapters agree" false in the suite that exists
  to assert it.
  
  Every converted body is judged by `scripts/check-route-envelope.mjs`, whose
  per-file counters for these three modules go to zero and are banked as
  conformant. The literals are deliberately written INLINE at each `c.json(...)`
  call rather than hoisted into shared constants: the gate reads the object
  literal, and an identifier reads to it as a relayed body it must not police —
  hoisting would have zeroed the counters by hiding the bodies from the scanner
  instead of by conforming them.

### Patch Changes

- Updated dependencies [2f65b1b]
- Updated dependencies [ca2e020]
- Updated dependencies [e43d63a]
- Updated dependencies [e374b4d]
- Updated dependencies [a433122]
- Updated dependencies [bc6434b]
- Updated dependencies [96f397a]
- Updated dependencies [9aa8890]
- Updated dependencies [48032c9]
- Updated dependencies [7c9c1dd]
- Updated dependencies [6a51704]
- Updated dependencies [2d0af57]
- Updated dependencies [c1731d0]
- Updated dependencies [c766ec3]
- Updated dependencies [7337f30]
- Updated dependencies [c8e85fc]
- Updated dependencies [3d61924]
- Updated dependencies [5244fd7]
- Updated dependencies [b2789ad]
- Updated dependencies [27a567d]
- Updated dependencies [6aceca9]
- Updated dependencies [79c46da]
- Updated dependencies [1e050a5]
- Updated dependencies [152bff8]
- Updated dependencies [7ff3975]
- Updated dependencies [20067c5]
- Updated dependencies [e783e16]
- Updated dependencies [4fc4a3c]
- Updated dependencies [17854cb]
- Updated dependencies [09b880b]
- Updated dependencies [88e1bac]
- Updated dependencies [7fc01db]
- Updated dependencies [c86799f]
- Updated dependencies [5989b0d]
- Updated dependencies [19db5fa]
- Updated dependencies [2b9d33a]
- Updated dependencies [ad217b1]
- Updated dependencies [593c4bf]
- Updated dependencies [bbbfcfc]
  - @objectstack/types@17.1.0
  - @objectstack/runtime@17.1.0
  - @objectstack/plugin-hono-server@17.1.0

## 17.0.0

### Minor Changes

- f5a4ef0: refactor!: ADR-0112 batch 2 — sweep the lowercase error-code emitters (#4003)

  Continues #3841 per ADR-0112. Batch 1 (#3988) settled the vocabulary and closed
  the set; this batch moves the emitters that still spoke lowercase `snake_case`
  onto it.

  **Wire-visible change.** Error codes on these surfaces change spelling. Generic
  conditions collapse onto the standard catalog rather than keeping a synonym:
  `unauthorized`/`unauthenticated` → `UNAUTHENTICATED`, `forbidden` →
  `PERMISSION_DENIED`, `not_found` → `RESOURCE_NOT_FOUND`, `internal` →
  `INTERNAL_ERROR`, `unavailable` → `SERVICE_UNAVAILABLE`, `not_supported` →
  `NOT_IMPLEMENTED`, `bad_request` → `INVALID_REQUEST`. Domain conditions get codes
  registered in `ERROR_CODE_LEDGER` (`MARKETPLACE_STORAGE_FAILED`,
  `PLUGIN_MANIFEST_INVALID`, `ITEM_LOCKED`, `DELIVERY_NOT_ELIGIBLE`, …). Swept:
  `cloud-connection`, `plugin-auth`, `hono`, `metadata-protocol`, `rest`,
  `service-messaging`, `service-automation`, `trigger-api`.

  Branch on `error.code` values rather than pattern-matching their case: the
  console's fix for the same rename (objectui#2977) reads codes case-insensitively
  for exactly this reason, and that is the pattern to copy in your own consumers if
  you support servers on both sides of the change.

  **Four routes stop putting a code in the message slot.** The webhook redeliver
  route, the API-trigger webhook, and two `rest` routes answered
  `{ success: false, error: '<code>', message }` — the code occupying `error`, the
  declared object envelope nowhere. They now emit `error: { code, message }`, and
  three API-trigger branches gained a message they never had. Clients reading
  `body.error` as a string on those routes must read `body.error.code`.

  **`ConnectorErrorCategory` / `ConnectorRetryStrategy`** (ADR-0112 D9a):
  `@objectstack/spec` exported two mutually incompatible `ErrorCategory` types and
  two `RetryStrategy` types. The connector-side pair is renamed; importers of the
  `integration` subpath update the name. Side effect: the api-side `ErrorCategory`
  and `RetryStrategy` now appear in the generated API reference at all — the name
  collision had been silently dropping them.

  **`OAUTH_REGISTER_FAILED` replaces an unbounded code source.** The OAuth client
  registration route put better-auth's arbitrary `body.error` string straight into
  `error.code`. The code is now ours and the upstream discriminator moved to
  `details.upstreamError`.

  **Not swept, deliberately.** `sys_metadata_audit.code` keeps its lowercase values
  (ADR-0112 D6b): it is persisted audit history, and the same column holds
  non-error outcomes (`ok`, `lock_override`). Diagnostics records that ship inside a
  200 keep theirs (D6c), as do field-level codes (D6, #3977) and the CLI's
  `--json` output contract.

  A `check:error-code-casing` CI guard now fails on a new lowercase literal in a
  code position, since the ledger's casing rule can only police codes that someone
  registers.

- 4be9d99: fix(runtime,hono,plugin-dev): retire the dispatcher's `/storage` bridge — it never spoke the storage contract (#4087)

  `POST /api/v1/storage/upload` and `GET /api/v1/storage/file/:id` were a
  dispatcher-side bridge to the `file-storage` service slot, written against a
  service shape that does not exist:

  - **Upload** called the contract's `upload(key, data, options?)` as
    `upload(file, { request })` — the parsed file object landed in the `key`
    slot and `{ request }` in `data`. That is a `TypeError` against every
    implementation in the repo (`S3StorageAdapter`, `LocalStorageAdapter`,
    `SwappableStorageService`, plugin-dev's in-memory one), not a
    near-miss: `Buffer.from({}) → ERR_INVALID_ARG_TYPE`, or an object used as
    an S3 object key / `path.join` segment.
  - **Download** branched on `result.url` / `result.redirect` / `result.stream`
    / `result.mimeType` while the contract's `download(key)` resolves a
    `Buffer`, so every branch fell through and the route answered a
    JSON-serialized Buffer.

  Both routes are removed, along with `HttpDispatcher.handleStorage()`, the
  `/storage` domain registration, the dispatcher-plugin mounts and the two route
  ledger rows.

  **Migration.** There is nothing to migrate off in practice — neither route
  could complete a request. (They were reachable: `service-storage` mounts
  `/storage/upload/presigned`, not `/storage/upload`, so nothing shadowed them.
  They simply had no caller — no SDK method builds those URLs.)
  `/api/v1/storage` is `@objectstack/service-storage`'s surface and always was
  the working one:

  - Upload — FROM `POST /api/v1/storage/upload` TO the presigned protocol
    (`POST /storage/upload/presigned` → direct `PUT` to the returned URL →
    `POST /storage/upload/complete`), or `client.storage.upload(file)`, which
    runs all three steps.
  - Download — FROM `GET /api/v1/storage/file/:id` TO
    `GET /storage/files/:fileId/url` (`client.storage.getDownloadUrl(fileId)`)
    for a signed URL, or `GET /storage/files/:fileId` for a stable browser URL
    that 302s to it.

  Install `@objectstack/service-storage` to get those routes; without it
  `/api/v1/storage` now has no handler, which is the same answer every other
  uninstalled capability gives.

  Two follow-on corrections keep `declared === enforced`:

  - `@objectstack/hono` no longer mounts `app.all('<prefix>/storage/*')`. That
    wildcard claimed the whole `/storage` subtree for the two dead routes, so
    every other path under it — service-storage's protocol above all — got the
    bridge's own 404 rather than falling through. Storage is ordinary catch-all
    traffic now.
  - Discovery keeps gating `routes.storage` on `isServiceServeable` — the shared
    `handlerReady` predicate #4058 step 2 introduced — and plugin-dev's in-memory
    implementation now self-declares `handlerReady: false`. #4058 deliberately
    left that one serving because the `/storage` bridge was still there to serve
    it; with the bridge retired nothing routes HTTP to that slot, so `false` is
    the honest value — the position `realtime` has held since ADR-0076 D12. The
    implementation keeps working for in-process callers; it is simply no longer
    advertised as a reachable HTTP capability.

### Patch Changes

- 554ff92: fix(adapters/hono): the auth wildcard yields paths the auth service does not own (#4117)

  `app.all('${prefix}/auth/*')` claimed a whole namespace and was **terminal**: it
  returned the auth service's response unconditionally, including better-auth's 404
  for a path it does not implement, and the legacy `handleAuth` bridge's own
  `handled: false` 404. That is the #4088 shape, found by #4116's enumeration after
  manual greps had missed it.

  A 404 from better-auth, or `handled: false` from the dispatcher, now means "not
  this mount's path" and the handler yields. The predicate is the dispatcher's own
  `handled` flag wherever one exists — an explicit ownership answer beats inferring
  one from a status; only the better-auth hand-off lacks such a flag, and there the
  404 is the signal, as in #4092.

  **What changes on the wire.** An unowned path under `${prefix}/auth/*` used to get
  a 404 built by this mount. It now continues to the `${prefix}/*` dispatcher
  catch-all and gets a real, gate-carrying `dispatch()` attempt, so a domain handler
  registered for such a path becomes reachable — this adapter's actual extension
  mechanism. When nothing anywhere claims the path the reply is still the same
  enveloped `{ success: false, error: { message: 'Not Found', code: 404 } }`. Paths
  the auth service does own are untouched, and a 401/403 from it is never treated as
  a disclaimer of ownership.

  No configuration changes and no new routes.

- 9f060e5: chore(deps)!: better-auth 1.7.0-rc.2 (account identity restructuring) + the
  production-dependency batch from #3517

  **better-auth 1.7.0-rc.1 → 1.7.0-rc.2** across the family (`better-auth`,
  `@better-auth/core`, `@better-auth/oauth-provider`, `@better-auth/sso`, and the
  adapter/telemetry overrides). `@better-auth/scim` deliberately stays on
  1.7.0-rc.1 — rc.2 replaces its whole model (code-defined connections; the
  `scimProvider` model and the generate-token endpoint are gone), which is a
  feature migration, not a version bump. Its peer range accepts rc.2 core, and the
  advisory that forced the original pin (GHSA-j8v8-g9cx-5qf4) is still fixed.

  **BREAKING — account identity.** better-auth renamed `account.accountId` to
  `account.providerAccountId` and added a REQUIRED `account.issuer`; sign-in now
  resolves accounts by `(issuer, providerAccountId)`.

  - FROM `fields: { accountId: 'account_id' }` → TO
    `fields: { issuer: 'issuer', providerAccountId: 'account_id' }`. The provider
    account id keeps its `account_id` column — only the better-auth-side name
    moved — and `sys_account` gains an `issuer` column.
  - FROM `internalAdapter.createAccount({ providerId, accountId, … })` → TO
    `createAccount({ providerId, issuer, providerAccountId, … })`. A local
    password account carries the issuer better-auth mints for itself,
    `local:credential`.
  - FROM `client.auth.accounts.unlink({ providerId, accountId })` → TO
    `unlink({ accountId })`, where `accountId` is now the account ROW id (the `id`
    from `accounts.list()`), matching better-auth's narrowed body.
    `accounts.list()` returns `issuer` + `providerAccountId` in place of
    `accountId`.

  **Existing deployments:** rows written before 1.7 have no issuer and are
  invisible to sign-in until stamped. The auth plugin now runs an idempotent
  boot-time backfill that stamps what it can derive — `local:credential` for
  password accounts, `local:oauth:<providerId>` for configured social providers,
  and the registered IdP's real `iss` from `sys_sso_provider` for federated ones.
  Accounts from a federated IdP that is no longer registered cannot be derived;
  they are logged with their provider id and row count rather than guessed, and
  those users cannot sign in through that provider until the row is stamped with
  the IdP's issuer or removed so a fresh login re-links it.

  **Also required by 1.7:** `SecondaryStorage` gained two mandatory methods, both
  now implemented over the kernel cache service — `getAndDelete` (single-use
  verification values) and `increment` (fixed-window rate-limit counter;
  `rateLimit.storage: 'secondary-storage'` throws at boot without it).

  The rest of #3517's production-dependency batch rides along: `@oclif/core`
  4.13.0, `@hono/node-server` 2.0.12, `hono` 4.12.32, `tar` 7.5.22, `jose` 6.2.4,
  `pinyin-pro` 3.28.2, plus the private docs app's fumadocs/next/react bumps.

- 2e836de: chore(packaging): CHANGELOG.md ships in every npm tarball (#4261)

  The AGENTS.md post-task checklist requires breaking changesets to carry their
  FROM → TO migration because "this text ships to consumers as `CHANGELOG.md`
  inside the npm package and is what an upgrading agent greps after the tombstone
  error." That delivery path was severed for 68 of the 69 publishable packages:
  npm packs `package.json` / `README*` / `LICENSE*` unconditionally but — unlike
  older npm versions — not `CHANGELOG.md`, and the canonical
  `"files": ["dist", "README.md"]` whitelist never named it. Measured on npm
  10.9.7: `npm pack --dry-run` on `@objectstack/types` shipped 3 files while its
  70KB `CHANGELOG.md` stayed behind. Only `@objectstack/spec` listed it
  explicitly.

  The tombstone-error scenario is precisely the one where the repo is out of
  reach — the upgrading agent has `node_modules` and nothing else — so the
  migration text has to ride in the tarball. Every publishable package now
  declares `CHANGELOG.md` in `files`, and the canonical whitelist is
  `["dist", "README.md", "CHANGELOG.md"]`.

  The other half is the gate: `check:published-files` gains a fifth invariant,
  COMPLETE — a whitelist that fails to cover `CHANGELOG.md` fails the
  always-required lint job, so the next package cannot silently sever the path
  again. `@objectstack/spec`'s per-package EXTRA_ENTRIES exemption dissolves
  into the canonical set.

  Consumer-visible change: one more file per install (the package's changelog,
  e.g. 70.8KB for `@objectstack/types`), and `grep -r "removed key"
node_modules/@objectstack/*/CHANGELOG.md` now finds the migration it was
  promised.

- cbedd62: fix(runtime,hono): close the remaining raw-driver-message exits on the HTTP boundary (#3867 follow-up)

  #3867 sanitised `dispatcher-plugin`'s `errorResponseBase`. That covers errors
  **thrown** out of `dispatch()` — but not the ones it **returns**. A
  `{handled: true, response}` result goes to `sendResult`, never through that
  catch, and those bodies are built by `HttpDispatcher.error()`, which passed the
  message through verbatim. Sweeping the boundary for the same defect class (the
  follow-up #3867 called for) turned up two more live exits:

  **`HttpDispatcher.error()`** — the single construction point for every returned
  error response. Reachable with a raw driver message today through
  `errorFromThrown` (`/meta` save, `/packages` install) and the MCP transport's
  `deps.error(err?.message, 500)`. Pinned by a test that drives
  `PUT /meta/:type/:name` with a throwing `protocol.saveMetaItem`: without the
  guard the response body is the driver's `insert into \`sys_team\` … UNIQUE
  constraint failed: sys_team.id`, naming a physical table and column.

  **`@objectstack/hono`'s auth-config route** — a 500 built from a caught
  error with `message: err.message`. The auth service reads from the database, so
  that message can carry a driver dump.

  Both apply the same `looksLikeInternalErrorLeak` predicate #3867 put in
  `@objectstack/types`, and both are scoped to **5xx** for the same reason: a 4xx
  message is a deliberate business/validation answer (`Path must be
/actions/:object/:action`, a hook's own `throw`, a `saveMetaItem` field error)
  and must reach the caller intact. Structured `details` — the semantic `code` and
  per-field `issues` the Studio maps back to inputs — is never touched, so a
  sanitised 500 still carries everything a client can act on.

  Diagnostics are unaffected: callers that threw still hand the original error to
  `errorReporter` via `__obsRecordedError`, and every 5xx is logged server-side.

  Audited in the same pass and deliberately left alone: the inline error bodies in
  the `ai` / `mcp` domains (static literal strings, no interpolated error text) and
  `plugin-hono-server`'s 403s (4xx, deliberate messages). With this change every
  dynamic message on both dispatcher exits and the REST data routes goes through
  one predicate.

- c2d9098: feat(rest/protocol): extend droppedFields write-observability to the bulk paths + client SDK (#3455)

  Follow-up to #3448 (#3431 D2): the single-write PATCH/POST `/data` paths already
  surface LEGALLY-stripped write fields (static `readonly` #2948 / `readonlyWhen`
  #3042 / #3043 create ingress) as `droppedFields`. The **bulk** write paths did
  not — the same strips happened silently on every batched row — and the typed
  client warning + CORS mirror were deferred. This closes those out.

  **Bulk passthrough (metadata-protocol).**

  - `updateManyData` and `batchData` (update/upsert rows) now register a per-row
    `onFieldsDropped` collector and attach the events to that row's result.
  - `createManyData` diffs each supplied row against its #3043-stripped form and
    returns an **aggregated** top-level `droppedFields` (one event per
    object/reason with the union of field names) — its `{ records, count }`
    response has no per-row slot, and the insert-time strip is static-`readonly`
    only, so it is schema-uniform across rows and the aggregate is faithful.
  - `insertManyData` keeps per-row precision, attaching `droppedFields` to each
    outcome.
  - **Correctness fix bundled in:** `updateManyData` and `batchData` never threaded
    the caller's execution `context` to the engine — bulk writes ran context-less,
    so RLS/FLS and `readonlyWhen` evaluated without the caller's principal, and the
    batch create-ingress strip was hard-coded to a non-system context. All engine
    calls in both methods now run under the resolved `context`.

  **Contract (spec).** `BatchOperationResultSchema` gains an optional per-row
  `droppedFields` (covers `updateMany` + `batch`, which alias
  `BatchUpdateResponseSchema`); `CreateManyDataResponseSchema` gains the optional
  aggregated `droppedFields`. Both are omit-when-empty, so existing clients are
  unaffected. `X-ObjectStack-Dropped-Fields` is deliberately **not** emitted for
  batches — one response header cannot express per-row drops, so the per-row body
  field is the canonical bulk channel.

  **Typed client warnings (@objectstack/client).** `CreateDataResult` /
  `UpdateDataResult` gain `droppedFields?: DroppedFieldsEvent[]`, giving the body
  channel a type instead of an untyped property.

  **CORS (@objectstack/hono, @objectstack/plugin-hono-server).**
  `x-objectstack-dropped-fields` is added to the default `Access-Control-Expose-Headers`
  allow-list (kept in lockstep across both Hono CORS sites) so a cross-origin
  browser can read the single-write drop header. The body `droppedFields` remains
  the primary, cross-origin-safe surface — this is a convenience mirror.

  **GraphQL — not applicable (documented).** #3455 lists a GraphQL mutation item,
  but GraphQL has no runtime: `kernel.graphql` is unassigned everywhere and
  `handleGraphQL` returns `501`, and discovery never advertises `/graphql`. There
  is no schema generator or mutation resolver to expose a typed payload field on,
  so there is nothing to wire until a GraphQL engine lands — at which point the
  protocol-layer `droppedFields` is already present and only the GraphQL schema
  projection would remain.

- 2053714: fix(hono,plugin-hono-server,runtime): one CORS source and one registry key — the last derivable copies from the #3786 sweep

  Re-ran the sweep across all 72 packages. The earlier pass globbed `packages/*/src`,
  which is one level deep, so it missed everything under `packages/plugins/` and
  `packages/adapters/` — the "sweep is basically clean" report was based on an
  incomplete scan.

  **A stale CORS default, on the one description callers actually read.**
  `HonoCorsOptions.allowHeaders`' TSDoc promised
  `['Content-Type', 'Authorization', 'X-Requested-With']` "which is sufficient for
  cookie and bearer-token auth". The real default carries three more:
  `X-Tenant-ID` and `X-Environment-Id` (multi-tenant routing) and `If-Match` (the
  OCC token on record PATCHes, objectui#2572). Sizing a custom `allowHeaders`
  against that sentence drops all three and every cross-origin save fails with
  "Failed to fetch".

  The instructive part: **three** Hono CORS sites each carried their own copy of
  the defaults under "keep in sync" comments, and the copies all agreed. What
  drifted was the _doc_ — the only description with no counterpart to be diffed
  against, and the only one a caller reads.

  Both defaults are now single constants, `DEFAULT_CORS_ALLOW_HEADERS` and
  `DEFAULT_CORS_EXPOSE_HEADERS`, exported from `@objectstack/plugin-hono-server`
  and imported by the adapter (which already depends on it — no new edge). The
  TSDoc links them rather than restating, and documents an asymmetry it never
  mentioned: `allowHeaders` REPLACES the default, `exposeHeaders` MERGES with it.

  `hono-plugin.test.ts` stopped stubbing `./adapter` wholesale and keeps the real
  constants via `importOriginal` — it asserts exact header lists, so a mocked copy
  would make the test agree with itself rather than with what ships. Verified:
  removing `If-Match` from the constant fails `should allow If-Match by default`,
  by name.

  **A third copy, in the public protocol docs.** `content/docs/protocol/kernel/
http-protocol.mdx` advertised `Access-Control-Allow-Headers: Authorization,
Content-Type` — two of the six — and methods missing `PUT` and `HEAD`, with no
  mention of the exposed headers at all. That is the copy an integrator builds a
  client against: reading it, you would not know `If-Match` is permitted (so you
  would not attempt OCC) or that `set-auth-token` is readable (so a rotated
  session would look like a bug). Corrected, with the three non-obvious allowed
  headers and the two exposed ones explained, and a pointer to the constants as
  the source of truth.

  **A hand-copied service-registry key.** `runtime`'s share-links domain resolved
  `'shareLinks'` as a string literal, copied from `SHARE_LINK_SERVICE` — whose own
  doc-comment says "keep in sync with the SharingPlugin registration". It now
  imports the constant. A drifted copy resolves nothing, so every share link
  answers 501 "Sharing is not configured for this environment" on an environment
  where it is configured perfectly well.

  **Plus a duplicate ledger entry**, which is the same defect one level up:
  `check-generated.ts` carried two `NO_GENERATOR` entries for
  `check:strictness-ledger`, because #4203 and #4252 each added one without seeing
  the other. Functionally harmless (the ledger is read into a `Set`) but it leaves
  two comments telling overlapping versions of the same story. #4203's is kept —
  it is the more complete account and it is the PR that fixed the underlying
  problem.

  Checked and deliberately left alone: `ApprovalStatus` (5 values) and
  `ApprovalActionKind` (12 values) versus their `plugin-approvals` selects — diffed
  verbatim, no drift today, still hand-copied across a package boundary.

- Updated dependencies [bc35e00]
- Updated dependencies [430dcc2]
- Updated dependencies [690ccf2]
- Updated dependencies [6e141bc]
- Updated dependencies [9fe9c1d]
- Updated dependencies [da5d1b4]
- Updated dependencies [30536e3]
- Updated dependencies [48fcf70]
- Updated dependencies [0ecc656]
- Updated dependencies [a4e2684]
- Updated dependencies [739f496]
- Updated dependencies [0c90ece]
- Updated dependencies [195ad76]
- Updated dependencies [c2bbd97]
- Updated dependencies [698cbc2]
- Updated dependencies [af5a224]
- Updated dependencies [879ea13]
- Updated dependencies [ffb003c]
- Updated dependencies [32ccb23]
- Updated dependencies [f5a4ef0]
- Updated dependencies [a8940e4]
- Updated dependencies [28ad90e]
- Updated dependencies [6fa1827]
- Updated dependencies [0e79785]
- Updated dependencies [7e7a605]
- Updated dependencies [05154a1]
- Updated dependencies [6877e9a]
- Updated dependencies [0f12193]
- Updated dependencies [0bab8bb]
- Updated dependencies [840ee4b]
- Updated dependencies [9b6fe7c]
- Updated dependencies [64cd010]
- Updated dependencies [3c8cfd1]
- Updated dependencies [ad4af62]
- Updated dependencies [29c6c9d]
- Updated dependencies [97b0798]
- Updated dependencies [2826d1e]
- Updated dependencies [116c0d9]
- Updated dependencies [9f747ee]
- Updated dependencies [c546c89]
- Updated dependencies [57a3bb3]
- Updated dependencies [627e65a]
- Updated dependencies [4c5df00]
- Updated dependencies [b16dcb4]
- Updated dependencies [22df871]
- Updated dependencies [51fb081]
- Updated dependencies [9c82146]
- Updated dependencies [9f5cc79]
- Updated dependencies [9f060e5]
- Updated dependencies [f7d80f4]
- Updated dependencies [fce14ab]
- Updated dependencies [43ca399]
- Updated dependencies [2e836de]
- Updated dependencies [7309c81]
- Updated dependencies [d3f2ff6]
- Updated dependencies [b7550d6]
- Updated dependencies [0164f40]
- Updated dependencies [e295ad1]
- Updated dependencies [41dcda3]
- Updated dependencies [4ff8abf]
- Updated dependencies [545d931]
- Updated dependencies [121852d]
- Updated dependencies [e38db3d]
- Updated dependencies [a225ef5]
- Updated dependencies [48c110e]
- Updated dependencies [87aca93]
- Updated dependencies [63b33e6]
- Updated dependencies [c9d254a]
- Updated dependencies [ff17642]
- Updated dependencies [c3bcb42]
- Updated dependencies [19e3e6e]
- Updated dependencies [eda599e]
- Updated dependencies [c20b875]
- Updated dependencies [7bf3d1c]
- Updated dependencies [2a37694]
- Updated dependencies [4dc14cc]
- Updated dependencies [b3de0dd]
- Updated dependencies [20bc357]
- Updated dependencies [0373d52]
- Updated dependencies [2a2a9fb]
- Updated dependencies [4f30943]
- Updated dependencies [db9c331]
- Updated dependencies [86a71d1]
- Updated dependencies [77022a9]
- Updated dependencies [d5c75e2]
- Updated dependencies [03d26f7]
- Updated dependencies [217b791]
- Updated dependencies [bb192c4]
- Updated dependencies [fd8521f]
- Updated dependencies [35b36f2]
- Updated dependencies [86e6f6c]
- Updated dependencies [cbedd62]
- Updated dependencies [19aaf4b]
- Updated dependencies [0e4a7fb]
- Updated dependencies [98e7cc7]
- Updated dependencies [4cf7c61]
- Updated dependencies [76682cb]
- Updated dependencies [32d3800]
- Updated dependencies [e2798fa]
- Updated dependencies [3c628ce]
- Updated dependencies [347f460]
- Updated dependencies [c2d9098]
- Updated dependencies [18b8eaa]
- Updated dependencies [ac471a0]
- Updated dependencies [8a341a4]
- Updated dependencies [78adc2e]
- Updated dependencies [81e2744]
- Updated dependencies [277eb36]
- Updated dependencies [41e605e]
- Updated dependencies [2649ccb]
- Updated dependencies [a70cd0a]
- Updated dependencies [9613396]
- Updated dependencies [b5f9397]
- Updated dependencies [f598aa8]
- Updated dependencies [82da264]
- Updated dependencies [f586f1a]
- Updated dependencies [4ed7ed4]
- Updated dependencies [385c4b0]
- Updated dependencies [eb4204b]
- Updated dependencies [c8d6f6e]
- Updated dependencies [08f93bc]
- Updated dependencies [d9cac60]
- Updated dependencies [45dc446]
- Updated dependencies [dfa8bad]
- Updated dependencies [d4720ca]
- Updated dependencies [43ff598]
- Updated dependencies [1fe436d]
- Updated dependencies [7cdbcbb]
- Updated dependencies [e5a4d26]
- Updated dependencies [839982e]
- Updated dependencies [623e555]
- Updated dependencies [0e96e46]
- Updated dependencies [7674859]
- Updated dependencies [db59e9c]
- Updated dependencies [b25a116]
- Updated dependencies [02dc076]
- Updated dependencies [f985b3f]
- Updated dependencies [1d4756e]
- Updated dependencies [720c5ad]
- Updated dependencies [518ca7a]
- Updated dependencies [41642b0]
- Updated dependencies [55dbbba]
- Updated dependencies [394b7a1]
- Updated dependencies [9881074]
- Updated dependencies [af05400]
- Updated dependencies [c51ffa5]
- Updated dependencies [fa48973]
- Updated dependencies [cf7c694]
- Updated dependencies [507b92a]
- Updated dependencies [6146b67]
- Updated dependencies [99b4392]
- Updated dependencies [591f675]
- Updated dependencies [0045682]
- Updated dependencies [8aacf94]
- Updated dependencies [73648ba]
- Updated dependencies [a954634]
- Updated dependencies [7180ed5]
- Updated dependencies [33a5ff4]
- Updated dependencies [39eb01b]
- Updated dependencies [071d0dc]
- Updated dependencies [8fbed3b]
- Updated dependencies [083c414]
- Updated dependencies [030125b]
- Updated dependencies [7ce02eb]
- Updated dependencies [1203bb2]
- Updated dependencies [caf144a]
- Updated dependencies [8f1851e]
- Updated dependencies [b4b2c7d]
- Updated dependencies [b295e4b]
- Updated dependencies [61ea810]
- Updated dependencies [91eddca]
- Updated dependencies [d13004a]
- Updated dependencies [be7360c]
- Updated dependencies [7dbf4c3]
- Updated dependencies [2ddba89]
- Updated dependencies [ef7845a]
- Updated dependencies [9b2d720]
- Updated dependencies [95ef5c0]
- Updated dependencies [1fa224a]
- Updated dependencies [8e08bc3]
- Updated dependencies [91cefb8]
- Updated dependencies [a1b61e0]
- Updated dependencies [2cb6d3c]
- Updated dependencies [3ba8d77]
- Updated dependencies [3d5f726]
- Updated dependencies [0e043d8]
- Updated dependencies [70a1ce1]
- Updated dependencies [93f267f]
- Updated dependencies [a3cb9c8]
- Updated dependencies [4be9d99]
- Updated dependencies [8dcc0f5]
- Updated dependencies [0848bea]
- Updated dependencies [5b08389]
- Updated dependencies [48d5a1c]
- Updated dependencies [cc3555e]
- Updated dependencies [f8fe47e]
- Updated dependencies [a2266a6]
- Updated dependencies [5c13368]
- Updated dependencies [3216344]
- Updated dependencies [f5bfac8]
- Updated dependencies [6163393]
- Updated dependencies [688e9df]
- Updated dependencies [8f124a7]
- Updated dependencies [21ca1d5]
- Updated dependencies [03b11e8]
- Updated dependencies [0cd08d5]
- Updated dependencies [8891f93]
- Updated dependencies [6155c3c]
- Updated dependencies [d729a31]
- Updated dependencies [b30963d]
- Updated dependencies [cb8322e]
- Updated dependencies [1d5dc46]
- Updated dependencies [d13f627]
- Updated dependencies [5a84d41]
- Updated dependencies [86d2e5e]
- Updated dependencies [810a3a2]
- Updated dependencies [627b188]
- Updated dependencies [9981c1d]
- Updated dependencies [d60968c]
- Updated dependencies [857a6cf]
- Updated dependencies [1e38158]
- Updated dependencies [65a3a84]
- Updated dependencies [0996899]
- Updated dependencies [de6daa5]
- Updated dependencies [378d8b1]
- Updated dependencies [d5749d7]
- Updated dependencies [ae490ef]
- Updated dependencies [bca935b]
- Updated dependencies [d92c72d]
- Updated dependencies [c54c822]
- Updated dependencies [8dcc0f5]
- Updated dependencies [75b9e51]
- Updated dependencies [cca11e9]
- Updated dependencies [cfb549d]
- Updated dependencies [77a77fd]
- Updated dependencies [d82f8c0]
- Updated dependencies [e231abb]
- Updated dependencies [ee264b2]
- Updated dependencies [2053714]
- Updated dependencies [7309c81]
- Updated dependencies [5aaa6fc]
- Updated dependencies [dca5bd3]
- Updated dependencies [ecf0bef]
- Updated dependencies [68f5ecc]
- Updated dependencies [43fc039]
- Updated dependencies [694c350]
- Updated dependencies [aac90a5]
- Updated dependencies [bd5fc38]
- Updated dependencies [129b378]
- Updated dependencies [88f9d94]
- Updated dependencies [83c161f]
- Updated dependencies [d8c4957]
- Updated dependencies [b9f930b]
- Updated dependencies [ea90179]
- Updated dependencies [89be40c]
- Updated dependencies [dadb43f]
  - @objectstack/runtime@17.0.0
  - @objectstack/types@17.0.0
  - @objectstack/plugin-hono-server@17.0.0

## 17.0.0-rc.6

### Patch Changes

- Updated dependencies [97b0798]
- Updated dependencies [4c5df00]
- Updated dependencies [f7d80f4]
- Updated dependencies [121852d]
- Updated dependencies [2a2a9fb]
- Updated dependencies [86e6f6c]
- Updated dependencies [e2798fa]
- Updated dependencies [82da264]
- Updated dependencies [f586f1a]
- Updated dependencies [c8d6f6e]
- Updated dependencies [1fe436d]
- Updated dependencies [7cdbcbb]
- Updated dependencies [db59e9c]
- Updated dependencies [c51ffa5]
- Updated dependencies [6146b67]
- Updated dependencies [73648ba]
- Updated dependencies [a954634]
- Updated dependencies [8fbed3b]
- Updated dependencies [b295e4b]
- Updated dependencies [1fa224a]
- Updated dependencies [91cefb8]
- Updated dependencies [0e043d8]
- Updated dependencies [f8fe47e]
- Updated dependencies [6155c3c]
- Updated dependencies [d13f627]
- Updated dependencies [0996899]
- Updated dependencies [378d8b1]
- Updated dependencies [cca11e9]
- Updated dependencies [cfb549d]
- Updated dependencies [68f5ecc]
- Updated dependencies [bd5fc38]
- Updated dependencies [129b378]
- Updated dependencies [88f9d94]
  - @objectstack/runtime@17.0.0-rc.6
  - @objectstack/plugin-hono-server@17.0.0-rc.6
  - @objectstack/types@17.0.0-rc.6

## 17.0.0-rc.5

### Patch Changes

- @objectstack/plugin-hono-server@17.0.0-rc.5
- @objectstack/runtime@17.0.0-rc.5
- @objectstack/types@17.0.0-rc.5

## 17.0.0-rc.4

### Patch Changes

- Updated dependencies [9fe9c1d]
- Updated dependencies [da5d1b4]
- Updated dependencies [739f496]
- Updated dependencies [28ad90e]
- Updated dependencies [64cd010]
- Updated dependencies [29c6c9d]
- Updated dependencies [9f747ee]
- Updated dependencies [43ca399]
- Updated dependencies [eda599e]
- Updated dependencies [7bf3d1c]
- Updated dependencies [db9c331]
- Updated dependencies [77022a9]
- Updated dependencies [217b791]
- Updated dependencies [fd8521f]
- Updated dependencies [18b8eaa]
- Updated dependencies [78adc2e]
- Updated dependencies [81e2744]
- Updated dependencies [277eb36]
- Updated dependencies [41e605e]
- Updated dependencies [2649ccb]
- Updated dependencies [a70cd0a]
- Updated dependencies [08f93bc]
- Updated dependencies [d9cac60]
- Updated dependencies [dfa8bad]
- Updated dependencies [02dc076]
- Updated dependencies [55dbbba]
- Updated dependencies [1203bb2]
- Updated dependencies [caf144a]
- Updated dependencies [2ddba89]
- Updated dependencies [ef7845a]
- Updated dependencies [0cd08d5]
- Updated dependencies [ae490ef]
- Updated dependencies [5aaa6fc]
- Updated dependencies [dca5bd3]
- Updated dependencies [aac90a5]
  - @objectstack/runtime@17.0.0-rc.4
  - @objectstack/types@17.0.0-rc.4
  - @objectstack/plugin-hono-server@17.0.0-rc.4

## 17.0.0-rc.2

### Patch Changes

- Updated dependencies [430dcc2]
- Updated dependencies [7e7a605]
- Updated dependencies [2826d1e]
- Updated dependencies [63b33e6]
- Updated dependencies [ff17642]
- Updated dependencies [20bc357]
- Updated dependencies [ac471a0]
- Updated dependencies [eb4204b]
- Updated dependencies [0e96e46]
- Updated dependencies [b25a116]
- Updated dependencies [8aacf94]
- Updated dependencies [071d0dc]
- Updated dependencies [0848bea]
- Updated dependencies [5a84d41]
- Updated dependencies [ea90179]
- Updated dependencies [dadb43f]
  - @objectstack/runtime@17.0.0-rc.2
  - @objectstack/types@17.0.0-rc.2
  - @objectstack/plugin-hono-server@17.0.0-rc.2

## 17.0.0-rc.1

### Minor Changes

- f5a4ef0: refactor!: ADR-0112 batch 2 — sweep the lowercase error-code emitters (#4003)

  Continues #3841 per ADR-0112. Batch 1 (#3988) settled the vocabulary and closed
  the set; this batch moves the emitters that still spoke lowercase `snake_case`
  onto it.

  **Wire-visible change.** Error codes on these surfaces change spelling. Generic
  conditions collapse onto the standard catalog rather than keeping a synonym:
  `unauthorized`/`unauthenticated` → `UNAUTHENTICATED`, `forbidden` →
  `PERMISSION_DENIED`, `not_found` → `RESOURCE_NOT_FOUND`, `internal` →
  `INTERNAL_ERROR`, `unavailable` → `SERVICE_UNAVAILABLE`, `not_supported` →
  `NOT_IMPLEMENTED`, `bad_request` → `INVALID_REQUEST`. Domain conditions get codes
  registered in `ERROR_CODE_LEDGER` (`MARKETPLACE_STORAGE_FAILED`,
  `PLUGIN_MANIFEST_INVALID`, `ITEM_LOCKED`, `DELIVERY_NOT_ELIGIBLE`, …). Swept:
  `cloud-connection`, `plugin-auth`, `hono`, `metadata-protocol`, `rest`,
  `service-messaging`, `service-automation`, `trigger-api`.

  Branch on `error.code` values rather than pattern-matching their case: the
  console's fix for the same rename (objectui#2977) reads codes case-insensitively
  for exactly this reason, and that is the pattern to copy in your own consumers if
  you support servers on both sides of the change.

  **Four routes stop putting a code in the message slot.** The webhook redeliver
  route, the API-trigger webhook, and two `rest` routes answered
  `{ success: false, error: '<code>', message }` — the code occupying `error`, the
  declared object envelope nowhere. They now emit `error: { code, message }`, and
  three API-trigger branches gained a message they never had. Clients reading
  `body.error` as a string on those routes must read `body.error.code`.

  **`ConnectorErrorCategory` / `ConnectorRetryStrategy`** (ADR-0112 D9a):
  `@objectstack/spec` exported two mutually incompatible `ErrorCategory` types and
  two `RetryStrategy` types. The connector-side pair is renamed; importers of the
  `integration` subpath update the name. Side effect: the api-side `ErrorCategory`
  and `RetryStrategy` now appear in the generated API reference at all — the name
  collision had been silently dropping them.

  **`OAUTH_REGISTER_FAILED` replaces an unbounded code source.** The OAuth client
  registration route put better-auth's arbitrary `body.error` string straight into
  `error.code`. The code is now ours and the upstream discriminator moved to
  `details.upstreamError`.

  **Not swept, deliberately.** `sys_metadata_audit.code` keeps its lowercase values
  (ADR-0112 D6b): it is persisted audit history, and the same column holds
  non-error outcomes (`ok`, `lock_override`). Diagnostics records that ship inside a
  200 keep theirs (D6c), as do field-level codes (D6, #3977) and the CLI's
  `--json` output contract.

  A `check:error-code-casing` CI guard now fails on a new lowercase literal in a
  code position, since the ledger's casing rule can only police codes that someone
  registers.

- 4be9d99: fix(runtime,hono,plugin-dev): retire the dispatcher's `/storage` bridge — it never spoke the storage contract (#4087)

  `POST /api/v1/storage/upload` and `GET /api/v1/storage/file/:id` were a
  dispatcher-side bridge to the `file-storage` service slot, written against a
  service shape that does not exist:

  - **Upload** called the contract's `upload(key, data, options?)` as
    `upload(file, { request })` — the parsed file object landed in the `key`
    slot and `{ request }` in `data`. That is a `TypeError` against every
    implementation in the repo (`S3StorageAdapter`, `LocalStorageAdapter`,
    `SwappableStorageService`, plugin-dev's in-memory one), not a
    near-miss: `Buffer.from({}) → ERR_INVALID_ARG_TYPE`, or an object used as
    an S3 object key / `path.join` segment.
  - **Download** branched on `result.url` / `result.redirect` / `result.stream`
    / `result.mimeType` while the contract's `download(key)` resolves a
    `Buffer`, so every branch fell through and the route answered a
    JSON-serialized Buffer.

  Both routes are removed, along with `HttpDispatcher.handleStorage()`, the
  `/storage` domain registration, the dispatcher-plugin mounts and the two route
  ledger rows.

  **Migration.** There is nothing to migrate off in practice — neither route
  could complete a request. (They were reachable: `service-storage` mounts
  `/storage/upload/presigned`, not `/storage/upload`, so nothing shadowed them.
  They simply had no caller — no SDK method builds those URLs.)
  `/api/v1/storage` is `@objectstack/service-storage`'s surface and always was
  the working one:

  - Upload — FROM `POST /api/v1/storage/upload` TO the presigned protocol
    (`POST /storage/upload/presigned` → direct `PUT` to the returned URL →
    `POST /storage/upload/complete`), or `client.storage.upload(file)`, which
    runs all three steps.
  - Download — FROM `GET /api/v1/storage/file/:id` TO
    `GET /storage/files/:fileId/url` (`client.storage.getDownloadUrl(fileId)`)
    for a signed URL, or `GET /storage/files/:fileId` for a stable browser URL
    that 302s to it.

  Install `@objectstack/service-storage` to get those routes; without it
  `/api/v1/storage` now has no handler, which is the same answer every other
  uninstalled capability gives.

  Two follow-on corrections keep `declared === enforced`:

  - `@objectstack/hono` no longer mounts `app.all('<prefix>/storage/*')`. That
    wildcard claimed the whole `/storage` subtree for the two dead routes, so
    every other path under it — service-storage's protocol above all — got the
    bridge's own 404 rather than falling through. Storage is ordinary catch-all
    traffic now.
  - Discovery keeps gating `routes.storage` on `isServiceServeable` — the shared
    `handlerReady` predicate #4058 step 2 introduced — and plugin-dev's in-memory
    implementation now self-declares `handlerReady: false`. #4058 deliberately
    left that one serving because the `/storage` bridge was still there to serve
    it; with the bridge retired nothing routes HTTP to that slot, so `false` is
    the honest value — the position `realtime` has held since ADR-0076 D12. The
    implementation keeps working for in-process callers; it is simply no longer
    advertised as a reachable HTTP capability.

### Patch Changes

- 554ff92: fix(adapters/hono): the auth wildcard yields paths the auth service does not own (#4117)

  `app.all('${prefix}/auth/*')` claimed a whole namespace and was **terminal**: it
  returned the auth service's response unconditionally, including better-auth's 404
  for a path it does not implement, and the legacy `handleAuth` bridge's own
  `handled: false` 404. That is the #4088 shape, found by #4116's enumeration after
  manual greps had missed it.

  A 404 from better-auth, or `handled: false` from the dispatcher, now means "not
  this mount's path" and the handler yields. The predicate is the dispatcher's own
  `handled` flag wherever one exists — an explicit ownership answer beats inferring
  one from a status; only the better-auth hand-off lacks such a flag, and there the
  404 is the signal, as in #4092.

  **What changes on the wire.** An unowned path under `${prefix}/auth/*` used to get
  a 404 built by this mount. It now continues to the `${prefix}/*` dispatcher
  catch-all and gets a real, gate-carrying `dispatch()` attempt, so a domain handler
  registered for such a path becomes reachable — this adapter's actual extension
  mechanism. When nothing anywhere claims the path the reply is still the same
  enveloped `{ success: false, error: { message: 'Not Found', code: 404 } }`. Paths
  the auth service does own are untouched, and a 401/403 from it is never treated as
  a disclaimer of ownership.

  No configuration changes and no new routes.

- 2e836de: chore(packaging): CHANGELOG.md ships in every npm tarball (#4261)

  The AGENTS.md post-task checklist requires breaking changesets to carry their
  FROM → TO migration because "this text ships to consumers as `CHANGELOG.md`
  inside the npm package and is what an upgrading agent greps after the tombstone
  error." That delivery path was severed for 68 of the 69 publishable packages:
  npm packs `package.json` / `README*` / `LICENSE*` unconditionally but — unlike
  older npm versions — not `CHANGELOG.md`, and the canonical
  `"files": ["dist", "README.md"]` whitelist never named it. Measured on npm
  10.9.7: `npm pack --dry-run` on `@objectstack/types` shipped 3 files while its
  70KB `CHANGELOG.md` stayed behind. Only `@objectstack/spec` listed it
  explicitly.

  The tombstone-error scenario is precisely the one where the repo is out of
  reach — the upgrading agent has `node_modules` and nothing else — so the
  migration text has to ride in the tarball. Every publishable package now
  declares `CHANGELOG.md` in `files`, and the canonical whitelist is
  `["dist", "README.md", "CHANGELOG.md"]`.

  The other half is the gate: `check:published-files` gains a fifth invariant,
  COMPLETE — a whitelist that fails to cover `CHANGELOG.md` fails the
  always-required lint job, so the next package cannot silently sever the path
  again. `@objectstack/spec`'s per-package EXTRA_ENTRIES exemption dissolves
  into the canonical set.

  Consumer-visible change: one more file per install (the package's changelog,
  e.g. 70.8KB for `@objectstack/types`), and `grep -r "removed key"
node_modules/@objectstack/*/CHANGELOG.md` now finds the migration it was
  promised.

- 2053714: fix(hono,plugin-hono-server,runtime): one CORS source and one registry key — the last derivable copies from the #3786 sweep

  Re-ran the sweep across all 72 packages. The earlier pass globbed `packages/*/src`,
  which is one level deep, so it missed everything under `packages/plugins/` and
  `packages/adapters/` — the "sweep is basically clean" report was based on an
  incomplete scan.

  **A stale CORS default, on the one description callers actually read.**
  `HonoCorsOptions.allowHeaders`' TSDoc promised
  `['Content-Type', 'Authorization', 'X-Requested-With']` "which is sufficient for
  cookie and bearer-token auth". The real default carries three more:
  `X-Tenant-ID` and `X-Environment-Id` (multi-tenant routing) and `If-Match` (the
  OCC token on record PATCHes, objectui#2572). Sizing a custom `allowHeaders`
  against that sentence drops all three and every cross-origin save fails with
  "Failed to fetch".

  The instructive part: **three** Hono CORS sites each carried their own copy of
  the defaults under "keep in sync" comments, and the copies all agreed. What
  drifted was the _doc_ — the only description with no counterpart to be diffed
  against, and the only one a caller reads.

  Both defaults are now single constants, `DEFAULT_CORS_ALLOW_HEADERS` and
  `DEFAULT_CORS_EXPOSE_HEADERS`, exported from `@objectstack/plugin-hono-server`
  and imported by the adapter (which already depends on it — no new edge). The
  TSDoc links them rather than restating, and documents an asymmetry it never
  mentioned: `allowHeaders` REPLACES the default, `exposeHeaders` MERGES with it.

  `hono-plugin.test.ts` stopped stubbing `./adapter` wholesale and keeps the real
  constants via `importOriginal` — it asserts exact header lists, so a mocked copy
  would make the test agree with itself rather than with what ships. Verified:
  removing `If-Match` from the constant fails `should allow If-Match by default`,
  by name.

  **A third copy, in the public protocol docs.** `content/docs/protocol/kernel/
http-protocol.mdx` advertised `Access-Control-Allow-Headers: Authorization,
Content-Type` — two of the six — and methods missing `PUT` and `HEAD`, with no
  mention of the exposed headers at all. That is the copy an integrator builds a
  client against: reading it, you would not know `If-Match` is permitted (so you
  would not attempt OCC) or that `set-auth-token` is readable (so a rotated
  session would look like a bug). Corrected, with the three non-obvious allowed
  headers and the two exposed ones explained, and a pointer to the constants as
  the source of truth.

  **A hand-copied service-registry key.** `runtime`'s share-links domain resolved
  `'shareLinks'` as a string literal, copied from `SHARE_LINK_SERVICE` — whose own
  doc-comment says "keep in sync with the SharingPlugin registration". It now
  imports the constant. A drifted copy resolves nothing, so every share link
  answers 501 "Sharing is not configured for this environment" on an environment
  where it is configured perfectly well.

  **Plus a duplicate ledger entry**, which is the same defect one level up:
  `check-generated.ts` carried two `NO_GENERATOR` entries for
  `check:strictness-ledger`, because #4203 and #4252 each added one without seeing
  the other. Functionally harmless (the ledger is read into a `Set`) but it leaves
  two comments telling overlapping versions of the same story. #4203's is kept —
  it is the more complete account and it is the PR that fixed the underlying
  problem.

  Checked and deliberately left alone: `ApprovalStatus` (5 values) and
  `ApprovalActionKind` (12 values) versus their `plugin-approvals` selects — diffed
  verbatim, no drift today, still hand-copied across a package boundary.

- Updated dependencies [bc35e00]
- Updated dependencies [6e141bc]
- Updated dependencies [48fcf70]
- Updated dependencies [0ecc656]
- Updated dependencies [a4e2684]
- Updated dependencies [0c90ece]
- Updated dependencies [195ad76]
- Updated dependencies [c2bbd97]
- Updated dependencies [698cbc2]
- Updated dependencies [ffb003c]
- Updated dependencies [32ccb23]
- Updated dependencies [f5a4ef0]
- Updated dependencies [6fa1827]
- Updated dependencies [05154a1]
- Updated dependencies [0f12193]
- Updated dependencies [9b6fe7c]
- Updated dependencies [fce14ab]
- Updated dependencies [2e836de]
- Updated dependencies [7309c81]
- Updated dependencies [41dcda3]
- Updated dependencies [545d931]
- Updated dependencies [a225ef5]
- Updated dependencies [c9d254a]
- Updated dependencies [c3bcb42]
- Updated dependencies [c20b875]
- Updated dependencies [2a37694]
- Updated dependencies [4dc14cc]
- Updated dependencies [0373d52]
- Updated dependencies [4f30943]
- Updated dependencies [86a71d1]
- Updated dependencies [d5c75e2]
- Updated dependencies [03d26f7]
- Updated dependencies [bb192c4]
- Updated dependencies [98e7cc7]
- Updated dependencies [4cf7c61]
- Updated dependencies [3c628ce]
- Updated dependencies [347f460]
- Updated dependencies [8a341a4]
- Updated dependencies [b5f9397]
- Updated dependencies [385c4b0]
- Updated dependencies [45dc446]
- Updated dependencies [d4720ca]
- Updated dependencies [43ff598]
- Updated dependencies [e5a4d26]
- Updated dependencies [839982e]
- Updated dependencies [623e555]
- Updated dependencies [f985b3f]
- Updated dependencies [9881074]
- Updated dependencies [507b92a]
- Updated dependencies [99b4392]
- Updated dependencies [33a5ff4]
- Updated dependencies [39eb01b]
- Updated dependencies [7ce02eb]
- Updated dependencies [d13004a]
- Updated dependencies [be7360c]
- Updated dependencies [a1b61e0]
- Updated dependencies [2cb6d3c]
- Updated dependencies [3ba8d77]
- Updated dependencies [a3cb9c8]
- Updated dependencies [4be9d99]
- Updated dependencies [8dcc0f5]
- Updated dependencies [5b08389]
- Updated dependencies [a2266a6]
- Updated dependencies [5c13368]
- Updated dependencies [1d5dc46]
- Updated dependencies [627b188]
- Updated dependencies [857a6cf]
- Updated dependencies [1e38158]
- Updated dependencies [65a3a84]
- Updated dependencies [de6daa5]
- Updated dependencies [d5749d7]
- Updated dependencies [bca935b]
- Updated dependencies [d92c72d]
- Updated dependencies [c54c822]
- Updated dependencies [8dcc0f5]
- Updated dependencies [75b9e51]
- Updated dependencies [77a77fd]
- Updated dependencies [d82f8c0]
- Updated dependencies [2053714]
- Updated dependencies [7309c81]
- Updated dependencies [43fc039]
  - @objectstack/runtime@17.0.0-rc.1
  - @objectstack/plugin-hono-server@17.0.0-rc.1
  - @objectstack/types@17.0.0-rc.1

## 17.0.0-rc.0

### Patch Changes

- 9f060e5: chore(deps)!: better-auth 1.7.0-rc.2 (account identity restructuring) + the
  production-dependency batch from #3517

  **better-auth 1.7.0-rc.1 → 1.7.0-rc.2** across the family (`better-auth`,
  `@better-auth/core`, `@better-auth/oauth-provider`, `@better-auth/sso`, and the
  adapter/telemetry overrides). `@better-auth/scim` deliberately stays on
  1.7.0-rc.1 — rc.2 replaces its whole model (code-defined connections; the
  `scimProvider` model and the generate-token endpoint are gone), which is a
  feature migration, not a version bump. Its peer range accepts rc.2 core, and the
  advisory that forced the original pin (GHSA-j8v8-g9cx-5qf4) is still fixed.

  **BREAKING — account identity.** better-auth renamed `account.accountId` to
  `account.providerAccountId` and added a REQUIRED `account.issuer`; sign-in now
  resolves accounts by `(issuer, providerAccountId)`.

  - FROM `fields: { accountId: 'account_id' }` → TO
    `fields: { issuer: 'issuer', providerAccountId: 'account_id' }`. The provider
    account id keeps its `account_id` column — only the better-auth-side name
    moved — and `sys_account` gains an `issuer` column.
  - FROM `internalAdapter.createAccount({ providerId, accountId, … })` → TO
    `createAccount({ providerId, issuer, providerAccountId, … })`. A local
    password account carries the issuer better-auth mints for itself,
    `local:credential`.
  - FROM `client.auth.accounts.unlink({ providerId, accountId })` → TO
    `unlink({ accountId })`, where `accountId` is now the account ROW id (the `id`
    from `accounts.list()`), matching better-auth's narrowed body.
    `accounts.list()` returns `issuer` + `providerAccountId` in place of
    `accountId`.

  **Existing deployments:** rows written before 1.7 have no issuer and are
  invisible to sign-in until stamped. The auth plugin now runs an idempotent
  boot-time backfill that stamps what it can derive — `local:credential` for
  password accounts, `local:oauth:<providerId>` for configured social providers,
  and the registered IdP's real `iss` from `sys_sso_provider` for federated ones.
  Accounts from a federated IdP that is no longer registered cannot be derived;
  they are logged with their provider id and row count rather than guessed, and
  those users cannot sign in through that provider until the row is stamped with
  the IdP's issuer or removed so a fresh login re-links it.

  **Also required by 1.7:** `SecondaryStorage` gained two mandatory methods, both
  now implemented over the kernel cache service — `getAndDelete` (single-use
  verification values) and `increment` (fixed-window rate-limit counter;
  `rateLimit.storage: 'secondary-storage'` throws at boot without it).

  The rest of #3517's production-dependency batch rides along: `@oclif/core`
  4.13.0, `@hono/node-server` 2.0.12, `hono` 4.12.32, `tar` 7.5.22, `jose` 6.2.4,
  `pinyin-pro` 3.28.2, plus the private docs app's fumadocs/next/react bumps.

- cbedd62: fix(runtime,hono): close the remaining raw-driver-message exits on the HTTP boundary (#3867 follow-up)

  #3867 sanitised `dispatcher-plugin`'s `errorResponseBase`. That covers errors
  **thrown** out of `dispatch()` — but not the ones it **returns**. A
  `{handled: true, response}` result goes to `sendResult`, never through that
  catch, and those bodies are built by `HttpDispatcher.error()`, which passed the
  message through verbatim. Sweeping the boundary for the same defect class (the
  follow-up #3867 called for) turned up two more live exits:

  **`HttpDispatcher.error()`** — the single construction point for every returned
  error response. Reachable with a raw driver message today through
  `errorFromThrown` (`/meta` save, `/packages` install) and the MCP transport's
  `deps.error(err?.message, 500)`. Pinned by a test that drives
  `PUT /meta/:type/:name` with a throwing `protocol.saveMetaItem`: without the
  guard the response body is the driver's `insert into \`sys_team\` … UNIQUE
  constraint failed: sys_team.id`, naming a physical table and column.

  **`@objectstack/hono`'s auth-config route** — a 500 built from a caught
  error with `message: err.message`. The auth service reads from the database, so
  that message can carry a driver dump.

  Both apply the same `looksLikeInternalErrorLeak` predicate #3867 put in
  `@objectstack/types`, and both are scoped to **5xx** for the same reason: a 4xx
  message is a deliberate business/validation answer (`Path must be
/actions/:object/:action`, a hook's own `throw`, a `saveMetaItem` field error)
  and must reach the caller intact. Structured `details` — the semantic `code` and
  per-field `issues` the Studio maps back to inputs — is never touched, so a
  sanitised 500 still carries everything a client can act on.

  Diagnostics are unaffected: callers that threw still hand the original error to
  `errorReporter` via `__obsRecordedError`, and every 5xx is logged server-side.

  Audited in the same pass and deliberately left alone: the inline error bodies in
  the `ai` / `mcp` domains (static literal strings, no interpolated error text) and
  `plugin-hono-server`'s 403s (4xx, deliberate messages). With this change every
  dynamic message on both dispatcher exits and the REST data routes goes through
  one predicate.

- c2d9098: feat(rest/protocol): extend droppedFields write-observability to the bulk paths + client SDK (#3455)

  Follow-up to #3448 (#3431 D2): the single-write PATCH/POST `/data` paths already
  surface LEGALLY-stripped write fields (static `readonly` #2948 / `readonlyWhen`
  #3042 / #3043 create ingress) as `droppedFields`. The **bulk** write paths did
  not — the same strips happened silently on every batched row — and the typed
  client warning + CORS mirror were deferred. This closes those out.

  **Bulk passthrough (metadata-protocol).**

  - `updateManyData` and `batchData` (update/upsert rows) now register a per-row
    `onFieldsDropped` collector and attach the events to that row's result.
  - `createManyData` diffs each supplied row against its #3043-stripped form and
    returns an **aggregated** top-level `droppedFields` (one event per
    object/reason with the union of field names) — its `{ records, count }`
    response has no per-row slot, and the insert-time strip is static-`readonly`
    only, so it is schema-uniform across rows and the aggregate is faithful.
  - `insertManyData` keeps per-row precision, attaching `droppedFields` to each
    outcome.
  - **Correctness fix bundled in:** `updateManyData` and `batchData` never threaded
    the caller's execution `context` to the engine — bulk writes ran context-less,
    so RLS/FLS and `readonlyWhen` evaluated without the caller's principal, and the
    batch create-ingress strip was hard-coded to a non-system context. All engine
    calls in both methods now run under the resolved `context`.

  **Contract (spec).** `BatchOperationResultSchema` gains an optional per-row
  `droppedFields` (covers `updateMany` + `batch`, which alias
  `BatchUpdateResponseSchema`); `CreateManyDataResponseSchema` gains the optional
  aggregated `droppedFields`. Both are omit-when-empty, so existing clients are
  unaffected. `X-ObjectStack-Dropped-Fields` is deliberately **not** emitted for
  batches — one response header cannot express per-row drops, so the per-row body
  field is the canonical bulk channel.

  **Typed client warnings (@objectstack/client).** `CreateDataResult` /
  `UpdateDataResult` gain `droppedFields?: DroppedFieldsEvent[]`, giving the body
  channel a type instead of an untyped property.

  **CORS (@objectstack/hono, @objectstack/plugin-hono-server).**
  `x-objectstack-dropped-fields` is added to the default `Access-Control-Expose-Headers`
  allow-list (kept in lockstep across both Hono CORS sites) so a cross-origin
  browser can read the single-write drop header. The body `droppedFields` remains
  the primary, cross-origin-safe surface — this is a convenience mirror.

  **GraphQL — not applicable (documented).** #3455 lists a GraphQL mutation item,
  but GraphQL has no runtime: `kernel.graphql` is unassigned everywhere and
  `handleGraphQL` returns `501`, and discovery never advertises `/graphql`. There
  is no schema generator or mutation resolver to expose a typed payload field on,
  so there is nothing to wire until a GraphQL engine lands — at which point the
  protocol-layer `droppedFields` is already present and only the GraphQL schema
  projection would remain.

- Updated dependencies [af5a224]
- Updated dependencies [879ea13]
- Updated dependencies [6877e9a]
- Updated dependencies [0bab8bb]
- Updated dependencies [840ee4b]
- Updated dependencies [3c8cfd1]
- Updated dependencies [ad4af62]
- Updated dependencies [57a3bb3]
- Updated dependencies [9f060e5]
- Updated dependencies [d3f2ff6]
- Updated dependencies [b7550d6]
- Updated dependencies [0164f40]
- Updated dependencies [e295ad1]
- Updated dependencies [48c110e]
- Updated dependencies [87aca93]
- Updated dependencies [19e3e6e]
- Updated dependencies [cbedd62]
- Updated dependencies [32d3800]
- Updated dependencies [c2d9098]
- Updated dependencies [9613396]
- Updated dependencies [4ed7ed4]
- Updated dependencies [1d4756e]
- Updated dependencies [720c5ad]
- Updated dependencies [41642b0]
- Updated dependencies [394b7a1]
- Updated dependencies [0045682]
- Updated dependencies [7180ed5]
- Updated dependencies [083c414]
- Updated dependencies [030125b]
- Updated dependencies [8e08bc3]
- Updated dependencies [3d5f726]
- Updated dependencies [70a1ce1]
- Updated dependencies [93f267f]
- Updated dependencies [48d5a1c]
- Updated dependencies [3216344]
- Updated dependencies [f5bfac8]
- Updated dependencies [6163393]
- Updated dependencies [688e9df]
- Updated dependencies [8f124a7]
- Updated dependencies [21ca1d5]
- Updated dependencies [03b11e8]
- Updated dependencies [8891f93]
- Updated dependencies [d729a31]
- Updated dependencies [cb8322e]
- Updated dependencies [810a3a2]
- Updated dependencies [9981c1d]
- Updated dependencies [d60968c]
- Updated dependencies [e231abb]
- Updated dependencies [83c161f]
- Updated dependencies [d8c4957]
  - @objectstack/runtime@17.0.0-rc.0
  - @objectstack/types@17.0.0-rc.0
  - @objectstack/plugin-hono-server@17.0.0-rc.0

## 16.1.0

### Patch Changes

- Updated dependencies [818e6a3]
  - @objectstack/plugin-hono-server@16.1.0
  - @objectstack/runtime@16.1.0
  - @objectstack/types@16.1.0

## 16.0.0

### Patch Changes

- Updated dependencies [b39c65d]
- Updated dependencies [22013aa]
- Updated dependencies [fdc244e]
- Updated dependencies [bfa3c3f]
- Updated dependencies [2ea08ee]
- Updated dependencies [d1d1c40]
- Updated dependencies [ee0a499]
- Updated dependencies [62a2117]
- Updated dependencies [83e8f7d]
- Updated dependencies [efbcfe1]
- Updated dependencies [2049b6a]
- Updated dependencies [6c270a6]
- Updated dependencies [92f5f19]
- Updated dependencies [a2d6555]
- Updated dependencies [3a6310c]
- Updated dependencies [32899e6]
- Updated dependencies [515f11a]
- Updated dependencies [4174a07]
- Updated dependencies [ce468c8]
  - @objectstack/runtime@16.0.0
  - @objectstack/plugin-hono-server@16.0.0
  - @objectstack/types@16.0.0

## 16.0.0-rc.1

### Patch Changes

- Updated dependencies [bfa3c3f]
- Updated dependencies [ee0a499]
- Updated dependencies [62a2117]
  - @objectstack/plugin-hono-server@16.0.0-rc.1
  - @objectstack/runtime@16.0.0-rc.1
  - @objectstack/types@16.0.0-rc.1

## 16.0.0-rc.0

### Patch Changes

- Updated dependencies [b39c65d]
- Updated dependencies [22013aa]
- Updated dependencies [fdc244e]
- Updated dependencies [2ea08ee]
- Updated dependencies [d1d1c40]
- Updated dependencies [83e8f7d]
- Updated dependencies [efbcfe1]
- Updated dependencies [2049b6a]
- Updated dependencies [6c270a6]
- Updated dependencies [92f5f19]
- Updated dependencies [a2d6555]
- Updated dependencies [3a6310c]
- Updated dependencies [32899e6]
- Updated dependencies [515f11a]
- Updated dependencies [4174a07]
- Updated dependencies [ce468c8]
  - @objectstack/runtime@16.0.0-rc.0
  - @objectstack/plugin-hono-server@16.0.0-rc.0
  - @objectstack/types@16.0.0-rc.0

## 15.1.1

### Patch Changes

- @objectstack/runtime@15.1.1
- @objectstack/types@15.1.1
- @objectstack/plugin-hono-server@15.1.1

## 15.1.0

### Patch Changes

- f531a26: CORS default `allowHeaders` now includes `If-Match`. The REST record update
  accepts the OCC token as an `If-Match` header (objectui's record-level inline
  edit sends it on every save), but the preflight allow-list omitted it — so on
  any split-origin deployment (console dev server against a backend on another
  origin) the browser failed the preflight and every inline-edit save died with
  "Failed to fetch". Found live while dogfooding objectui#2572; same
  split-origin failure class as the #2548 Bearer fixes. Explicit user-supplied
  `allowHeaders` still win unchanged.
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [627f225]
- Updated dependencies [f531a26]
  - @objectstack/runtime@15.1.0
  - @objectstack/plugin-hono-server@15.1.0
  - @objectstack/types@15.1.0

## 15.0.0

### Patch Changes

- Updated dependencies [e62c233]
  - @objectstack/runtime@15.0.0
  - @objectstack/plugin-hono-server@15.0.0
  - @objectstack/types@15.0.0

## 14.8.0

### Patch Changes

- @objectstack/plugin-hono-server@14.8.0
- @objectstack/runtime@14.8.0
- @objectstack/types@14.8.0

## 14.7.0

### Patch Changes

- Updated dependencies [824a395]
  - @objectstack/types@14.7.0
  - @objectstack/plugin-hono-server@14.7.0
  - @objectstack/runtime@14.7.0

## 14.6.0

### Patch Changes

- @objectstack/plugin-hono-server@14.6.0
- @objectstack/runtime@14.6.0
- @objectstack/types@14.6.0

## 14.5.0

### Patch Changes

- Updated dependencies [5f43f88]
- Updated dependencies [261aff5]
- Updated dependencies [d79ca07]
- Updated dependencies [6da03ee]
  - @objectstack/runtime@14.5.0
  - @objectstack/plugin-hono-server@14.5.0
  - @objectstack/types@14.5.0

## 14.4.0

### Patch Changes

- @objectstack/plugin-hono-server@14.4.0
- @objectstack/runtime@14.4.0
- @objectstack/types@14.4.0

## 14.3.0

### Patch Changes

- @objectstack/runtime@14.3.0
- @objectstack/plugin-hono-server@14.3.0
- @objectstack/types@14.3.0

## 14.2.0

### Patch Changes

- Updated dependencies [ac8f029]
  - @objectstack/plugin-hono-server@14.2.0
  - @objectstack/runtime@14.2.0
  - @objectstack/types@14.2.0

## 14.1.0

### Patch Changes

- @objectstack/plugin-hono-server@14.1.0
- @objectstack/runtime@14.1.0
- @objectstack/types@14.1.0

## 14.0.0

### Patch Changes

- Updated dependencies [57b8fe0]
- Updated dependencies [bc26360]
- Updated dependencies [bd39dc5]
  - @objectstack/runtime@14.0.0
  - @objectstack/plugin-hono-server@14.0.0
  - @objectstack/types@14.0.0

## 13.0.0

### Patch Changes

- Updated dependencies [6d83431]
- Updated dependencies [01917c2]
- Updated dependencies [b1081b8]
- Updated dependencies [57b89b4]
- Updated dependencies [5be00c3]
  - @objectstack/runtime@13.0.0
  - @objectstack/plugin-hono-server@13.0.0
  - @objectstack/types@13.0.0

## 12.6.0

### Patch Changes

- Updated dependencies [b5a87eb]
  - @objectstack/runtime@12.6.0
  - @objectstack/plugin-hono-server@12.6.0
  - @objectstack/types@12.6.0

## 12.5.0

### Patch Changes

- @objectstack/plugin-hono-server@12.5.0
- @objectstack/runtime@12.5.0
- @objectstack/types@12.5.0

## 12.4.0

### Patch Changes

- Updated dependencies [1dd5dfd]
  - @objectstack/runtime@12.4.0
  - @objectstack/plugin-hono-server@12.4.0
  - @objectstack/types@12.4.0

## 12.3.0

### Patch Changes

- @objectstack/runtime@12.3.0
- @objectstack/plugin-hono-server@12.3.0
- @objectstack/types@12.3.0

## 12.2.0

### Patch Changes

- Updated dependencies [4f5b791]
  - @objectstack/runtime@12.2.0
  - @objectstack/plugin-hono-server@12.2.0
  - @objectstack/types@12.2.0

## 12.1.0

### Patch Changes

- Updated dependencies [497bda8]
  - @objectstack/runtime@12.1.0
  - @objectstack/plugin-hono-server@12.1.0
  - @objectstack/types@12.1.0

## 12.0.0

### Patch Changes

- Updated dependencies [9693a36]
- Updated dependencies [2d567cb]
- Updated dependencies [e3498fb]
  - @objectstack/runtime@12.0.0
  - @objectstack/plugin-hono-server@12.0.0
  - @objectstack/types@12.0.0

## 11.10.0

### Patch Changes

- @objectstack/plugin-hono-server@11.10.0
- @objectstack/runtime@11.10.0
- @objectstack/types@11.10.0

## 11.9.0

### Patch Changes

- Updated dependencies [852bc8e]
  - @objectstack/runtime@11.9.0
  - @objectstack/plugin-hono-server@11.9.0
  - @objectstack/types@11.9.0

## 11.8.0

### Patch Changes

- @objectstack/runtime@11.8.0
- @objectstack/types@11.8.0
- @objectstack/plugin-hono-server@11.8.0

## 11.7.0

### Patch Changes

- @objectstack/plugin-hono-server@11.7.0
- @objectstack/runtime@11.7.0
- @objectstack/types@11.7.0

## 11.6.0

### Patch Changes

- @objectstack/types@11.6.0
- @objectstack/runtime@11.6.0
- @objectstack/plugin-hono-server@11.6.0

## 11.5.0

### Patch Changes

- @objectstack/plugin-hono-server@11.5.0
- @objectstack/runtime@11.5.0
- @objectstack/types@11.5.0

## 11.4.0

### Patch Changes

- @objectstack/plugin-hono-server@11.4.0
- @objectstack/runtime@11.4.0
- @objectstack/types@11.4.0

## 11.3.0

### Patch Changes

- @objectstack/plugin-hono-server@11.3.0
- @objectstack/runtime@11.3.0
- @objectstack/types@11.3.0

## 11.2.0

### Patch Changes

- @objectstack/plugin-hono-server@11.2.0
- @objectstack/runtime@11.2.0
- @objectstack/types@11.2.0

## 11.1.0

### Patch Changes

- Updated dependencies [e011d42]
- Updated dependencies [dc2990f]
- Updated dependencies [fdb41c0]
- Updated dependencies [7087cfe]
- Updated dependencies [69ae136]
  - @objectstack/runtime@11.1.0
  - @objectstack/plugin-hono-server@11.1.0
  - @objectstack/types@11.1.0

## 11.0.0

### Patch Changes

- Updated dependencies [4d99a5c]
- Updated dependencies [61d441f]
- Updated dependencies [c224e18]
- Updated dependencies [6c4fbd9]
- Updated dependencies [795b6d1]
- Updated dependencies [aa33b02]
  - @objectstack/runtime@11.0.0
  - @objectstack/types@11.0.0
  - @objectstack/plugin-hono-server@11.0.0

## 10.3.0

### Patch Changes

- Updated dependencies [8cf4f7c]
- Updated dependencies [f2063f3]
  - @objectstack/runtime@10.3.0
  - @objectstack/types@10.3.0
  - @objectstack/plugin-hono-server@10.3.0

## 10.2.0

### Patch Changes

- @objectstack/plugin-hono-server@10.2.0
- @objectstack/runtime@10.2.0
- @objectstack/types@10.2.0

## 10.1.0

### Patch Changes

- Updated dependencies [ac79f16]
- Updated dependencies [94d2161]
  - @objectstack/runtime@10.1.0
  - @objectstack/plugin-hono-server@10.1.0
  - @objectstack/types@10.1.0

## 10.0.0

### Patch Changes

- Updated dependencies [e16f2a8]
- Updated dependencies [47d978a]
- Updated dependencies [220ce5b]
- Updated dependencies [00c32f2]
  - @objectstack/runtime@10.0.0
  - @objectstack/plugin-hono-server@10.0.0
  - @objectstack/types@10.0.0

## 9.11.0

### Patch Changes

- Updated dependencies [2afb612]
  - @objectstack/runtime@9.11.0
  - @objectstack/plugin-hono-server@9.11.0
  - @objectstack/types@9.11.0

## 9.10.0

### Patch Changes

- Updated dependencies [1f88fd9]
- Updated dependencies [e2b5324]
  - @objectstack/runtime@9.10.0
  - @objectstack/plugin-hono-server@9.10.0
  - @objectstack/types@9.10.0

## 9.9.1

### Patch Changes

- @objectstack/types@9.9.1
- @objectstack/runtime@9.9.1
- @objectstack/plugin-hono-server@9.9.1

## 9.9.0

### Patch Changes

- Updated dependencies [11af299]
- Updated dependencies [83fd318]
- Updated dependencies [9afeb2d]
  - @objectstack/runtime@9.9.0
  - @objectstack/plugin-hono-server@9.9.0
  - @objectstack/types@9.9.0

## 9.8.0

### Patch Changes

- @objectstack/runtime@9.8.0
- @objectstack/plugin-hono-server@9.8.0
- @objectstack/types@9.8.0

## 9.7.0

### Patch Changes

- @objectstack/runtime@9.7.0
- @objectstack/types@9.7.0
- @objectstack/plugin-hono-server@9.7.0

## 9.6.0

### Patch Changes

- Updated dependencies [71578f2]
  - @objectstack/runtime@9.6.0
  - @objectstack/plugin-hono-server@9.6.0
  - @objectstack/types@9.6.0

## 9.5.1

### Patch Changes

- @objectstack/plugin-hono-server@9.5.1
- @objectstack/runtime@9.5.1
- @objectstack/types@9.5.1

## 9.5.0

### Patch Changes

- @objectstack/plugin-hono-server@9.5.0
- @objectstack/runtime@9.5.0
- @objectstack/types@9.5.0

## 9.4.0

### Patch Changes

- Updated dependencies [0856476]
  - @objectstack/runtime@9.4.0
  - @objectstack/plugin-hono-server@9.4.0
  - @objectstack/types@9.4.0

## 9.3.0

### Patch Changes

- Updated dependencies [1ada658]
  - @objectstack/runtime@9.3.0
  - @objectstack/plugin-hono-server@9.3.0
  - @objectstack/types@9.3.0

## 9.2.0

### Patch Changes

- @objectstack/plugin-hono-server@9.2.0
- @objectstack/runtime@9.2.0
- @objectstack/types@9.2.0

## 9.1.0

### Patch Changes

- @objectstack/plugin-hono-server@9.1.0
- @objectstack/runtime@9.1.0
- @objectstack/types@9.1.0

## 9.0.1

### Patch Changes

- @objectstack/plugin-hono-server@9.0.1
- @objectstack/runtime@9.0.1
- @objectstack/types@9.0.1

## 9.0.0

### Patch Changes

- @objectstack/plugin-hono-server@9.0.0
- @objectstack/runtime@9.0.0
- @objectstack/types@9.0.0

## 8.0.1

### Patch Changes

- @objectstack/types@8.0.1
- @objectstack/runtime@8.0.1
- @objectstack/plugin-hono-server@8.0.1

## 8.0.0

### Patch Changes

- e15c845: feat(hono): re-export the `Hono` type from `@objectstack/hono`

  Downstream apps that consume `createHonoApp()` only need the `Hono` type to
  annotate the returned app. They can now `import type { Hono } from '@objectstack/hono'`
  instead of adding their own `hono` dependency, which guarantees a single
  `hono` across a `link:`/cross-package boundary (no duplicate-package
  type-identity errors, no version-pin alignment). `hono` remains a normal
  runtime dependency of this package, so standalone usage is unaffected.

- Updated dependencies [f68be58]
- Updated dependencies [93f97b2]
- Updated dependencies [bc0d85b]
- Updated dependencies [2537e28]
- Updated dependencies [0ec7717]
- Updated dependencies [c262301]
  - @objectstack/runtime@8.0.0
  - @objectstack/plugin-hono-server@8.0.0
  - @objectstack/types@8.0.0

## 7.9.0

### Patch Changes

- Updated dependencies [ac1fc4c]
- Updated dependencies [ac1fc4c]
  - @objectstack/runtime@7.9.0
  - @objectstack/types@7.9.0
  - @objectstack/plugin-hono-server@7.9.0

## 7.8.0

### Patch Changes

- Updated dependencies [a75823a]
- Updated dependencies [4fbb86a]
- Updated dependencies [e631f1e]
- Updated dependencies [424ab26]
  - @objectstack/runtime@7.8.0
  - @objectstack/plugin-hono-server@7.8.0
  - @objectstack/types@7.8.0

## 7.7.0

### Patch Changes

- @objectstack/plugin-hono-server@7.7.0
- @objectstack/runtime@7.7.0
- @objectstack/types@7.7.0

## 7.6.0

### Patch Changes

- 3377e38: fix(release): stop the fixed-group major cascade caused by internal `@objectstack/*` peerDependencies.

  These packages declared workspace peerDependencies on other framework packages
  in the changesets `fixed` group. Inside a fixed group, changesets rewrites those
  peer ranges on every release and treats a peer-range change as breaking → major,
  which cascaded to **all 69 packages → 8.0.0** on _any_ minor changeset. Required
  internal peers are now regular `dependencies`; optional ones move to
  `devDependencies` (kept for in-workspace tests, no longer a published peer edge).
  Releases now bump correctly (patch/minor) instead of a spurious major.

- Updated dependencies [8e539cc]
  - @objectstack/runtime@7.6.0
  - @objectstack/plugin-hono-server@7.6.0
  - @objectstack/types@7.6.0

## 7.5.0

### Patch Changes

- @objectstack/types@7.5.0
- @objectstack/plugin-hono-server@7.5.0

## 7.4.1

### Patch Changes

- @objectstack/types@7.4.1
- @objectstack/plugin-hono-server@7.4.1

## 7.4.0

### Patch Changes

- @objectstack/plugin-hono-server@7.4.0
- @objectstack/types@7.4.0

## 7.3.0

### Patch Changes

- @objectstack/plugin-hono-server@7.3.0
- @objectstack/types@7.3.0

## 7.2.1

### Patch Changes

- 9096dfe: **`OS_` env-var prefix migration** (issue #1382).

  All ObjectStack-owned environment variables now use the `OS_` prefix. Legacy
  names still work for one release and emit a one-shot deprecation warning via
  the new `readEnvWithDeprecation()` helper in `@objectstack/types`.

  **Renamed (with legacy fallback):**

  | New                       | Legacy (deprecated)                                    |
  | :------------------------ | :----------------------------------------------------- |
  | `OS_AUTH_SECRET`          | `AUTH_SECRET`, `BETTER_AUTH_SECRET`                    |
  | `OS_AUTH_URL`             | `AUTH_BASE_URL`, `BETTER_AUTH_URL`, `OS_AUTH_BASE_URL` |
  | `OS_PORT`                 | `PORT`                                                 |
  | `OS_DATABASE_URL`         | `DATABASE_URL`                                         |
  | `OS_ROOT_DOMAIN`          | `ROOT_DOMAIN`                                          |
  | `OS_MULTI_ORG_ENABLED`    | `OS_MULTI_TENANT`                                      |
  | `OS_CORS_ENABLED`         | `CORS_ENABLED`                                         |
  | `OS_CORS_ORIGIN`          | `CORS_ORIGIN`                                          |
  | `OS_CORS_CREDENTIALS`     | `CORS_CREDENTIALS`                                     |
  | `OS_CORS_MAX_AGE`         | `CORS_MAX_AGE`                                         |
  | `OS_AI_MODEL`             | `AI_MODEL`                                             |
  | `OS_MCP_SERVER_ENABLED`   | `MCP_SERVER_ENABLED`                                   |
  | `OS_MCP_SERVER_NAME`      | `MCP_SERVER_NAME`                                      |
  | `OS_MCP_SERVER_TRANSPORT` | `MCP_SERVER_TRANSPORT`                                 |
  | `OS_NODE_ID`              | `OBJECTSTACK_NODE_ID`                                  |
  | `OS_METADATA_WRITABLE`    | `OBJECTSTACK_METADATA_WRITABLE`                        |
  | `OS_DEV_CRYPTO_KEY`       | `OBJECTSTACK_DEV_CRYPTO_KEY`                           |
  | `OS_HOME`                 | `OBJECTSTACK_HOME`                                     |

  **Migration:** rename in your `.env`. Legacy names continue to work this
  release and will be removed in a future major. Industry-standard names
  (`NODE_ENV`, `HOME`, `OPENAI_API_KEY`, `TURSO_*`, OAuth
  `*_CLIENT_ID/SECRET`, `RESEND_API_KEY`, `POSTMARK_TOKEN`,
  `AI_GATEWAY_*`, `SMTP_*`) are NOT renamed.

- Updated dependencies [9096dfe]
  - @objectstack/types@7.2.1
  - @objectstack/plugin-hono-server@7.2.1

## 7.2.0

### Patch Changes

- @objectstack/plugin-hono-server@7.2.0

## 7.1.0

### Patch Changes

- @objectstack/plugin-hono-server@7.1.0

## 7.0.0

### Patch Changes

- Updated dependencies [dc72172]
- Updated dependencies [3a630b6]
  - @objectstack/runtime@7.0.0
  - @objectstack/plugin-hono-server@7.0.0

## 6.9.0

### Patch Changes

- @objectstack/plugin-hono-server@6.9.0

## 6.8.1

### Patch Changes

- @objectstack/plugin-hono-server@6.8.1

## 6.8.0

### Patch Changes

- @objectstack/plugin-hono-server@6.8.0

## 6.7.1

### Patch Changes

- @objectstack/plugin-hono-server@6.7.1

## 6.7.0

### Patch Changes

- @objectstack/plugin-hono-server@6.7.0

## 6.6.0

### Patch Changes

- @objectstack/plugin-hono-server@6.6.0

## 6.5.1

### Patch Changes

- @objectstack/plugin-hono-server@6.5.1

## 6.5.0

### Patch Changes

- @objectstack/plugin-hono-server@6.5.0

## 6.4.0

### Patch Changes

- @objectstack/plugin-hono-server@6.4.0

## 6.3.0

### Patch Changes

- @objectstack/plugin-hono-server@6.3.0

## 6.2.0

### Patch Changes

- @objectstack/plugin-hono-server@6.2.0

## 6.1.1

### Patch Changes

- @objectstack/plugin-hono-server@6.1.1

## 6.1.0

### Patch Changes

- @objectstack/plugin-hono-server@6.1.0

## 6.0.0

### Patch Changes

- Updated dependencies [944f187]
  - @objectstack/runtime@6.0.0
  - @objectstack/plugin-hono-server@6.0.0

## 5.2.0

### Patch Changes

- Updated dependencies [b806f58]
  - @objectstack/plugin-hono-server@5.2.0

## 5.1.0

### Patch Changes

- @objectstack/plugin-hono-server@5.1.0

## 5.0.0

### Patch Changes

- Updated dependencies [5e9dcb4]
- Updated dependencies [96ad4df]
- Updated dependencies [df18ae9]
  - @objectstack/runtime@5.0.0
  - @objectstack/plugin-hono-server@5.0.0

## 4.2.0

### Patch Changes

- @objectstack/plugin-hono-server@4.2.0

## 4.1.1

### Patch Changes

- @objectstack/plugin-hono-server@4.1.1

## 4.1.0

### Patch Changes

- @objectstack/plugin-hono-server@4.1.0

## 4.0.5

### Patch Changes

- 15e0df6: chore: unify all package versions to a single patch release
- Updated dependencies [15e0df6]
  - @objectstack/plugin-hono-server@4.0.5

## 4.0.4

### Patch Changes

- @objectstack/runtime@4.0.4

## 4.0.3

### Patch Changes

- @objectstack/runtime@4.0.3

## 4.0.2

### Patch Changes

- 5f659e9: fix ai
  - @objectstack/runtime@4.0.2

## 4.0.0

### Patch Changes

- f08ffc3: Fix discovery API endpoint routing and protocol consistency.

  **Discovery route standardization:**

  - All adapters (Express, Fastify, Hono, NestJS, Next.js, Nuxt, SvelteKit) now mount the discovery endpoint at `{prefix}/discovery` instead of `{prefix}` root.
  - `.well-known/objectstack` redirects now point to `{prefix}/discovery`.
  - Client `connect()` fallback URL changed from `/api/v1` to `/api/v1/discovery`.
  - Runtime dispatcher handles both `/discovery` (standard) and `/` (legacy) for backward compatibility.

  **Schema & route alignment:**

  - Added `storage` (service: `file-storage`) and `feed` (service: `data`) routes to `DEFAULT_DISPATCHER_ROUTES`.
  - Added `feed` and `discovery` fields to `ApiRoutesSchema`.
  - Unified `GetDiscoveryResponseSchema` with `DiscoverySchema` as single source of truth.
  - Client `getRoute('feed')` fallback updated from `/api/v1/data` to `/api/v1/feed`.

  **Type safety:**

  - Extracted `ApiRouteType` from `ApiRoutes` keys for type-safe client route resolution.
  - Removed `as any` type casting in client route access.

- Updated dependencies [f08ffc3]
- Updated dependencies [e0b0a78]
  - @objectstack/runtime@4.0.0

## 3.3.1

### Patch Changes

- @objectstack/runtime@3.3.1

## 3.3.0

### Patch Changes

- @objectstack/runtime@3.3.0

## 3.2.9

### Patch Changes

- @objectstack/runtime@3.2.9

## 3.2.8

### Patch Changes

- @objectstack/runtime@3.2.8

## 3.2.8

### Patch Changes

- fix: unified catch-all dispatch pattern — `createHonoApp()` now delegates all non-framework-specific routes to `HttpDispatcher.dispatch()`, automatically supporting packages, analytics, automation, i18n, ui, openapi, custom endpoints, and any future routes
- fix: resolves 404 errors for `/api/v1/meta` and `/api/v1/packages` after Vercel deployment
- Only auth (service check), storage (formData), GraphQL (raw result), and discovery (response wrapper) remain as explicit routes
- Added comprehensive tests for the catch-all dispatch pattern

## 3.2.7

### Patch Changes

- @objectstack/runtime@3.2.7

## 3.2.6

### Patch Changes

- @objectstack/runtime@3.2.6

## 3.2.5

### Patch Changes

- @objectstack/runtime@3.2.5

## 3.2.4

### Patch Changes

- @objectstack/runtime@3.2.4

## 3.2.3

### Patch Changes

- @objectstack/runtime@3.2.3

## 3.2.2

### Patch Changes

- @objectstack/runtime@3.2.2

## 3.2.1

### Patch Changes

- @objectstack/runtime@3.2.1

## 3.2.0

### Patch Changes

- @objectstack/runtime@3.2.0

## 3.1.1

### Patch Changes

- @objectstack/runtime@3.1.1

## 3.1.0

### Patch Changes

- @objectstack/runtime@3.1.0

## 3.0.11

### Patch Changes

- @objectstack/runtime@3.0.11

## 3.0.10

### Patch Changes

- @objectstack/runtime@3.0.10

## 3.0.9

### Patch Changes

- @objectstack/runtime@3.0.9

## 3.0.8

### Patch Changes

- @objectstack/runtime@3.0.8

## 3.0.7

### Patch Changes

- @objectstack/runtime@3.0.7

## 3.0.6

### Patch Changes

- @objectstack/runtime@3.0.6

## 3.0.5

### Patch Changes

- @objectstack/runtime@3.0.5

## 3.0.4

### Patch Changes

- @objectstack/runtime@3.0.4

## 3.0.3

### Patch Changes

- c7267f6: Patch release for maintenance updates and improvements.
- Updated dependencies [c7267f6]
  - @objectstack/runtime@3.0.3

## 3.0.2

### Patch Changes

- @objectstack/runtime@3.0.2

## 3.0.1

### Patch Changes

- @objectstack/runtime@3.0.1

## 3.0.0

### Major Changes

- Release v3.0.0 — unified version bump for all ObjectStack packages.

### Patch Changes

- Updated dependencies
  - @objectstack/runtime@3.0.0

## 2.0.7

### Patch Changes

- @objectstack/runtime@2.0.7

## 2.0.6

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/runtime@2.0.6

## 2.0.5

### Patch Changes

- @objectstack/runtime@2.0.5

## 2.0.4

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/runtime@2.0.4

## 2.0.3

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/runtime@2.0.3

## 2.0.2

### Patch Changes

- @objectstack/runtime@2.0.2

## 2.0.1

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/runtime@2.0.1

## 2.0.0

### Patch Changes

- @objectstack/runtime@2.0.0

## 1.0.12

### Patch Changes

- Updated dependencies
  - @objectstack/runtime@1.0.12

## 1.0.11

### Patch Changes

- @objectstack/runtime@1.0.11

## 1.0.10

### Patch Changes

- @objectstack/runtime@1.0.10

## 1.0.9

### Patch Changes

- @objectstack/runtime@1.0.9

## 1.0.8

### Patch Changes

- 8f2a3a2: fix: standardize discovery endpoint response to include 'data' wrapper
  - @objectstack/runtime@1.0.8

## 1.0.7

### Patch Changes

- Updated dependencies [ebdf787]
  - @objectstack/runtime@1.0.7

## 1.0.6

### Patch Changes

- @objectstack/runtime@1.0.6

## 1.0.5

### Patch Changes

- b1d24bd: refactor: migrate build system from tsc to tsup for faster builds
  - Replaced `tsc` with `tsup` (using esbuild) across all packages
  - Added shared `tsup.config.ts` in workspace root
  - Added `tsup` as workspace dev dependency
  - significantly improved build performance
- Updated dependencies [b1d24bd]
- Updated dependencies [877b864]
  - @objectstack/runtime@1.0.5

## 1.0.4

### Patch Changes

- @objectstack/runtime@1.0.4

## 1.0.3

### Patch Changes

- Updated dependencies [fb2eabd]
  - @objectstack/runtime@1.0.3

## 1.0.2

### Patch Changes

- 109fc5b: Unified patch release to align all package versions.
- Updated dependencies [a0a6c85]
- Updated dependencies [109fc5b]
  - @objectstack/runtime@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies
  - @objectstack/runtime@1.0.1

## 1.0.0

### Patch Changes

- Updated dependencies
  - @objectstack/runtime@1.0.0
