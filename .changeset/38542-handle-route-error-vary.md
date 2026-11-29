---
'@objectstack/rest': patch
---

Clause-②: no
Metadata-protocol: none

A refusal carrying a `userMessage` now says it varies by `Accept-Language` on every REST route that answers its errors through the shared route error exit: the metadata reads and writes, the batch and bulk writes (`/batch`, `createMany`, `updateMany`, `deleteMany`), the data actions (clone, import, export), the approval, ownership-change and UI routes. The status, code and body are unchanged; the header is added in the multi-value form the hosts append, so a `Vary` another layer sets keeps its tokens. Before, a shared cache in front of these routes could serve one caller's localized sentence (the localized `404 RECORD_NOT_FOUND`, a hook refusal's own message) to a caller asking in another language. A refusal with no `userMessage` gets no `Vary` from this exit.
