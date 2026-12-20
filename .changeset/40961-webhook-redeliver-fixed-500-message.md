---
'@objectstack/plugin-webhooks': patch
---

fix(plugin-webhooks): the redeliver door's 500 answer carries a fixed message, never the thrown error's text

Clause-②: no
Metadata-protocol: none

`POST /api/v1/webhooks/redeliver` answered a failure that reached no answer with `500 INTERNAL_ERROR` and the thrown error's own message, which could carry internal detail (a driver error, a connection string). It now answers a fixed sentence, as the test-send door already does, and the cause goes only to the server log (`[webhook-outbox] redeliver failed`). The 404 and 409 refusals are unchanged. A client that branches on `error.code` sees no change.
