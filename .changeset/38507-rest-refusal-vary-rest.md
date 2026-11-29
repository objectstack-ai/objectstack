---
'@objectstack/rest': patch
'@objectstack/types': patch
---

Clause-②: no
Metadata-protocol: none

A refusal carrying a `userMessage` now says it varies by `Accept-Language` on four more REST routes: the record field projection (`GET /data/:object/:id/field-access`), the record page (`POST /data/:object/:id/page`), the global search (`GET /search`) and the public form submit (`POST /forms/:slug/submit`). The status, code and body are unchanged; the header is added in the multi-value form the hosts append, so a `Vary` another layer sets keeps its tokens. Before, a shared cache in front of these routes could serve one caller's localized sentence (the localized `404 RECORD_NOT_FOUND`, a hook refusal's own message) to a caller asking in another language. The API-key credential refusal on `sys_api_key` writes carries no `userMessage` and is unchanged. In `@objectstack/types`, the `answerVariesByLanguage` docblock now names these exits among the ones that ask it.
