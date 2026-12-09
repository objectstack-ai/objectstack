---
'@objectstack/service-automation': patch
---

refactor(automation): flow evaluation reads one collaborators holder

Clause-②: no
Metadata-protocol: none

Internal refactor. The engine's logger and the readers a host attaches after the engine is built (named functions, object schemas, user grants, the record lookup expander, the organization's default currency and language, and the `i18n` service) now live in one holder each engine builds and hands to every part of the engine that reads one. The bodies that build a run's context and variables, evaluate conditions and value envelopes, render flow text and terminal messages and resolve a named function now live in one evaluation module over that holder. Each engine still keeps its own readers. Every public `AutomationEngine` member keeps its signature and answers as before. The published declaration of `AutomationEngine` changes only in its private members.
