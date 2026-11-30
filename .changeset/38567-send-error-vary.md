---
'@objectstack/types': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

`sendError` now says `Vary: Accept-Language` when the nested error envelope it writes carries a `userMessage`, so every REST door that re-sends a classified, localized refusal through it says its answer varies by language: Change Owner (single and bulk, including the missing record's localized `404 RECORD_NOT_FOUND`), the recycle bin, the packages routes and the analytics batch (whose house-envelope wrapper now forwards headers to the response). Before, a shared cache in front of these doors could serve one caller's localized sentence to a caller asking in another language. The status, code and body are unchanged; the header is added in the multi-value form the hosts append, so a `Vary` another layer sets keeps its tokens. A refusal with no `userMessage` gets no `Vary`.

`EnvelopeResponse` gains an optional `header(name, value)` member, the shape `IHttpResponse.header` already has; a response object without it still satisfies the interface and simply gets no header.
