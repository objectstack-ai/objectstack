---
'@objectstack/metadata-core': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

fix(knowledge): on a deployment with no knowledge service, duplicating a package that holds a knowledge source copies the source unserved

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: an administrator of a self-hosted deployment that runs no knowledge service (its stack neither declares `requires: ['knowledge']` nor ships a `knowledgeSources` entry, and its host mounts no `KnowledgeServicePlugin`), duplicating a package that holds a knowledge source, for example an app installed from the marketplace.

- **Before**: `POST /packages/:id/duplicate` answered `503 SERVICE_UNAVAILABLE` for the whole package, naming the source and telling the caller to add `requires: ['knowledge']` to the stack and restart. Nothing was copied.
- **Now**: the package is duplicated. The copy carries the knowledge source, and nothing loads, builds, embeds or searches it, as nothing does for the source it was copied from. Once an operator mounts the knowledge service and it is enabled, both are served. The boot's log names the sources that are not served, with the fix; the duplicate's answer has no new field.
- **Still asked**: the caller needs `manage_knowledge_sources` beside `manage_metadata`. The knowledge service's own verdict on a source is not asked on such a deployment, because no service is there to give it: whether the caller may themselves search what the source indexes, whether its `adapter` names a mounted store, and whether its `source.retrieval.mode` is one the store runs. The copy lists the fields the package's source lists, and every search asks the searcher's own gates.
- **Unchanged**: an author's save of a knowledge source there (`PUT /meta/knowledge_source/:name`, the MCP draft save, and `POST /packages/:id/move-in` of a package-less source) is still refused `503` with the same remedy. A knowledge service that is registered and serves no instance for the request's environment, or cannot be resolved, still refuses the duplicate. Where a knowledge service answers, each source a duplicate copies is still admitted for the caller.

`authoredKnowledgeSourceRefusal` (`@objectstack/metadata-core`) answers `undefined` for `door: 'duplicate'` when `resolveKnowledgeService` answers nothing; its signature and its doors (`save`, `duplicate`) are unchanged. A host whose own dispatcher deps carry no `classifyServiceOrLoud` cannot tell "no knowledge service" from "registered, with no instance for this environment", so there a duplicate is copied in both cases; the platform's dispatcher tells them apart and still refuses the second. The upgrade-guide entry `knowledge-source-save-refused-without-knowledge-service` no longer lists the package duplicate in its surface. Decided in ADR-0161 K8, the dated note of 2026-12-03.
