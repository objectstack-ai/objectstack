---
'@objectstack/plugin-approvals': patch
---

plugin-approvals: the approval service's engine reads are typed against `EngineQueryOptions`

Clause-②: no
Metadata-protocol: none

The four engine `find` calls in the approval service that passed their options as `any` (the manager lookup, the out-of-office delegation lookup, the live-record re-read and the request list) now declare them as `EngineQueryOptions`, so the compiler refuses an options key the engine does not read. Typing only: the emitted JavaScript and type declarations are unchanged, and no behaviour changes.
