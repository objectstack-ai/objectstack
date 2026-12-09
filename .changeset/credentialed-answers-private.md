---
'@objectstack/plugin-hono-server': patch
'@objectstack/hono': patch
---

fix(hono): authenticated answers are private to the caller

Clause-②: yes
Metadata-protocol: none

An answer under the API namespace to a request that carries a credential (`Cookie`, `Authorization`, `X-Api-Key`, `X-Admin-Session-Token`) is now sent with `Cache-Control: private, no-store`, and its `Vary` names `Cookie` and `Authorization` (plus any other credential header the request carried) merged with the values it already had. Error answers to such a request carry the same policy. A route that set its own private policy (`private, …` or `no-store`, such as the metadata reads' `private, no-cache`) keeps it, a replaced policy keeps its `no-transform` (`private, no-store, no-transform`), a route that declares its answer `public` is left as it is, a `304` is left as sent, and anonymous answers and paths outside the API namespace are unchanged. Both HTTP doors install it: `HonoHttpServer` and `createHonoApp`.

The API namespace is `/api` plus each door's configured mount points: `createHonoApp`'s `prefix`; on `HonoServerPlugin`, its `restConfig.api.basePath` / `apiPath` and the auth service's base path. A deployment that moves the REST plugin's base or the dispatcher's `prefix` outside `/api` names that base to `HonoServerPlugin` as well, or calls `HonoHttpServer.addApiNamespace(base)`.

`@objectstack/plugin-hono-server` exports the lane as `installCredentialedAnswerCache(app, { prefix? })`, which returns its `ApiNamespaceReach`, with `CREDENTIALED_ANSWER_CACHE_CONTROL`, `CREDENTIAL_REQUEST_HEADERS` and `CREDENTIAL_VARY_HEADERS`; `HonoHttpServer` gains `addApiNamespace(prefix)`.
