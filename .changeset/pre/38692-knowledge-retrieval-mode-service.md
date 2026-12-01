---
'@objectstack/service-knowledge': patch
'@objectstack/spec': patch
---

feat(service-knowledge): the knowledge service reads a source's retrieval mode

A search of a knowledge source now runs in its effective retrieval mode: the
mode the source declares (`source.retrieval.mode`), else its store's default
(`capabilities.retrieval.default`). The mode is handed to the store on every
search and logged at `debug` with where it came from; it is not in what a
search answers the caller. `index_status` carries each source's `retrieval`
(the mode, its origin, the store's modes, a refusal) and each mounted store's
modes.

A source that declares a mode its store does not run is never searched
another way. It is refused at its save (`400 VALIDATION_ERROR`, listing the
modes the store runs), at registration in code (`registerSource`) when its
store is already registered,
once after boot at `error` (`reportUnsupportedRetrieval`), and on every search,
where it is listed in `refused` with `SERVICE_UNAVAILABLE` (503). It still
builds and syncs its index: a published item (a package install, the stack's
`knowledgeSources`) meets no save and is registered and indexed as usual, and
the boot's reading and every search refuse it. A store that reports no modes (knowledge-memory)
takes only a source that leaves the mode out.

Clause-②: no
Metadata-protocol: none
