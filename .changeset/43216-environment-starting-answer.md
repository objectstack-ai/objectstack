---
'@objectstack/spec': minor
'@objectstack/types': patch
'@objectstack/rest': patch
'@objectstack/runtime': patch
'@objectstack/plugin-hono-server': patch
'@objectstack/hono': patch
'@objectstack/client': patch
---

fix(rest,runtime,client): an environment that is still starting answers the same retry signal at every door

Clause-②: yes (widening)
Metadata-protocol: added

A host that throws `{ statusCode: 503, retryAfterSeconds: 15 }` while an environment is still starting used to reach callers as a plain `503`, or as a `500` at some routes, with nothing to say that waiting would help. The answer is now a `503` whose body carries `retryable: true`, `retryStrategy: 'retry_after'` and `retryAfterSeconds`, with the same number in the standard `Retry-After` header. The fields sit beside `code`: at the top level of the flat `/data` envelope, inside `error` in the nested one.

These fields on a `503` mean the request was not executed, so a write may be sent again too. That is the producer's promise: do not throw this shape from code that may already have written something. A `503` for a store that cannot be read carries none of the fields, as before, and there is no new error code.

`ApiErrorSchema` declares the three fields as optional, with no default. `@objectstack/client` errors carry `retryable` and `retryAfterSeconds` from either envelope. Nothing to migrate.
