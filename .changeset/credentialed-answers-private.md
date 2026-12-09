---
'@objectstack/plugin-hono-server': patch
'@objectstack/hono': patch
---

fix(hono): authenticated answers are private to the caller

Clause-②: yes
Metadata-protocol: none

An answer under `/api` to a request that carries a credential (`Cookie`, `Authorization`, `X-Api-Key`, `X-Admin-Session-Token`) is now sent with `Cache-Control: private, no-store`, and its `Vary` names `Cookie` and `Authorization` (plus any other credential header the request carried) merged with the values it already had. Error answers to such a request carry the same policy. A route that set its own private policy (`private, …` or `no-store`, such as the metadata reads' `private, no-cache`) keeps it, a route that declares its answer `public` is left as it is, a `304` is left as sent, and anonymous answers and paths outside `/api` are unchanged. Both HTTP doors install it: `HonoHttpServer` and `createHonoApp`.

`@objectstack/plugin-hono-server` exports the lane as `installCredentialedAnswerCache(app, { prefix? })`, with `CREDENTIALED_ANSWER_CACHE_CONTROL`, `CREDENTIAL_REQUEST_HEADERS` and `CREDENTIAL_VARY_HEADERS`.
