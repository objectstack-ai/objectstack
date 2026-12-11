---
'@objectstack/service-automation': patch
---

refactor(automation): the flow slots live in one module

Clause-②: no
Metadata-protocol: none

Internal refactor. The `(package, name)` slot table and the records kept beside it (the shared-slot trigger declines already said, where each moved key went, the loader's readers and the defaults they answered, the flow and connector name resolvers and the boot's holder seal) now live in one flow slot module each engine builds, together with the slot, holder and name-resolution members that read them. The engine no longer builds a per-engine host for them, so `engine.ts` only wires its modules together. Each engine still keeps its own slots. Every public `AutomationEngine` member keeps its signature and answers as before. The published declaration of `AutomationEngine` changes only in its private members.
