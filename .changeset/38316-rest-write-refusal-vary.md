---
"@objectstack/rest": patch
---

Clause-②: no
Metadata-protocol: none

A `/data` create, update, delete or query refusal that carries a `userMessage` now sends `Vary: Accept-Language`, as the `/data` reads and the runtime dispatcher already did. A shared cache in front of the REST `/data` routes can no longer hand one caller's refusal sentence, in its language, to a caller asking in another. Status, code and body are unchanged.
