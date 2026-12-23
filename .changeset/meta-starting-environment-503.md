---
'@objectstack/rest': patch
---

fix(rest): a `/meta` request made while the environment is starting answers 503, not 401

Clause-②: no
Metadata-protocol: none

A host whose environment kernel is still starting rejects with an error that declares its own 503. The REST server dropped that error and read the request as anonymous, so a person with a valid session was told that they are not signed in (`401 UNAUTHENTICATED`) on every `/meta` route and on `POST /packages/publish`, while `/data` answered 503 for the same moment. Those routes now answer the declared 5xx too. No other REST route answers 401 at that moment either: a route whose own error handler answers every failure as 500 (approvals, record shares, sharing rules, email, security explain) answers that 500. A request whose caller was checked and has no session still answers 401, and so does any fault that declares no 5xx.
