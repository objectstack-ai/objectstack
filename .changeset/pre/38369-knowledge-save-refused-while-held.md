---
'@objectstack/service-knowledge': minor
'@objectstack/metadata-core': patch
'@objectstack/spec': patch
---

feat(service-knowledge)!: an author's knowledge source save is refused while the knowledge service is not enabled

Clause-②: no (narrowing) — a save door that answered 200 while the service was held now refuses with 503 naming each missing half; no key added
Metadata-protocol: narrowed

<!-- adr-0087: registered knowledge-source-save-refused-while-knowledge-service-not-enabled -->

**BREAKING** for an author saving a `knowledge_source` on a self-hosted deployment whose knowledge service the runtime mounts (the stack declares `requires: ['knowledge']` or ships a `knowledgeSources` entry) and which, at boot, has no embedder or no deployment knowledge store mounted. Such a save used to be accepted while every source was held (ADR-0161 K8, the dated note on item 12): kept, listed, and never built, synced or searched. It is now refused where it is made, naming the half that is missing.

- **`@objectstack/service-knowledge`.** While the boot read the service as not enabled, `KnowledgeService.admitAuthoredSource` refuses an author's save `503` with code `SERVICE_UNAVAILABLE`, ahead of every other gate. With no embedder the remedy is "save an embedder provider, restart, then save the source" (a provider saved without its key names that cause beside it); where the deployment's store is not mounted it says so, that the boot's log names the reason, and "mount the deployment's knowledge store, restart, then save the source"; with both missing it names both. Every door that saves one answers it: `PUT /meta/knowledge_source/:name` on both transports, the MCP `save_metadata_draft` tool, and `POST /packages/:id/move-in` of a package-less source. Nothing is written. The package duplicate (`door: 'duplicate'`) is not refused for it, and the engine's own write (a package install, a seed, a migration) is admitted, so a shipped source still installs and is held.
- **`@objectstack/metadata-core`.** On a deployment that runs no knowledge service, the save's refusal now also says to save an embedder provider after the restart that mounts the service, and to restart again, before saving the source: the service `requires: ['knowledge']` mounts serves only once an embedder is configured. The package duplicate's sentence is unchanged.
- **`@objectstack/spec`.** The upgrade guide carries the `knowledge-source-save-refused-while-knowledge-service-not-enabled` entry.

Unchanged: a knowledge service a host mounts itself (`KnowledgeServicePlugin` in `plugins[]`, no `runtimeComposed`) and a deployment with both halves admit a save as before; stored sources are not rewritten or refused.

## FROM → TO

- An author's source save refused because no embedder is configured → save an embedder provider on the AI settings page (or register an `embedder` service from a plugin), restart, then save the source.
- Refused because the deployment's knowledge store is not mounted → mount the store the boot log names, restart, then save the source.
- Refused because the deployment runs no knowledge service → add `requires: ['knowledge']`, restart, save an embedder provider, restart again, then save the source.
