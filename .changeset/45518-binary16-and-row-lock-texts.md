---
'@objectstack/spec': patch
---

docs(spec): the comment on `lockRows` lists every read the engine locks rows for

Clause-②: no
Metadata-protocol: none

The comment on `DriverCapabilities.lockRows` named one of the engine's own reads that ask a driver to lock rows: the read a predicate delete makes before it walks a cascade. The engine sends the request for more reads than that one. The comment now lists them: a caller's held read, the delete that walks a cascade, a predicate update or delete of several rows on an object with `after*` hooks, an update that stores an expression, an update with `increment`, and `updateEach`. It says what each does on a driver without the bit, and names the platform's own callers that send the request to a driver directly. The comments on `DriverOptions.lockRows` and on the capability list point to that list.

Only comments change. The schema, its descriptions and the behaviour are the same, and a driver needs no change.
