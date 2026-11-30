---
'@objectstack/service-knowledge': patch
'@objectstack/spec': patch
---

refactor(service-knowledge): `KnowledgeService` keeps its members and forwards each to the module that owns its concern

Clause-②: no
Metadata-protocol: none

An internal move with no behaviour change. The bodies of `KnowledgeService` now live in five modules beside it (adapters and sources; build, index state and reconcile; record sync; search; save admission and scoping), and each member of the class forwards to its body in one call. Every member keeps its name, signature and docblock, so the package's public declaration is unchanged and nothing is added to or removed from the package entry. The published bundle's code moves between chunks; the published declaration file loses only the comments of private members and lists its declarations in another order.

`@objectstack/spec`'s `knowledge_source` liveness ledger cites each body at the module that now holds it.
