---
'@objectstack/service-knowledge': patch
---

fix(service-knowledge): a host-mounted knowledge service with no embedder answers a search 503 naming the settings to save

Clause-②: no
Metadata-protocol: none

When a host mounts `KnowledgeServicePlugin` itself and no embedder is configured, the plugin registers a stand-in embedder. Its refusal now carries ADR-0112 `SERVICE_UNAVAILABLE` (503), the code the held path already answers, on both of its uses: reading `dimensions` and `embed()`. A search on such a host is refused 503 with the stand-in's own sentence, which names the `ai.embedder_*` settings to save under Settings → AI & Embedder and the restart. Before, a store that embeds inside `search` was refused 503 under a platform sentence that named no remedy, so a missing setting read as an outage; a store whose `embedding` descriptor reads the embedder's dimensions threw an error with no code at all while the search was planned. No error code, settings key or contract member is added.
