---
'@objectstack/service-knowledge': minor
'@objectstack/objectql': patch
---

feat(service-knowledge): index_status and rebuild say when the knowledge service is held

Clause-②: yes (widening)
Metadata-protocol: none

While the boot read a knowledge service the runtime composed as not enabled (no embedder, or the deployment's store not mounted), the `knowledge` settings actions say so. `index_status` answers each source's index as the new state `held` (not due) without asking its store, adds `enablement` — `state: 'not-enabled'`, the `reason` naming each missing half and its remedy, `embedder` / `store` for the missing halves, and `heldSources` — and its message leads with the reason and the held count. `rebuild` is refused (`ok: false`, which the settings door answers 400) with the service's own sentence: "Rebuild of source 'X' is refused: … To enable it, save an embedder provider, then restart." `os knowledge status` and `os knowledge rebuild` print both. A service a host mounts itself, and an enabled one, answer exactly as before.

The boot line of a deployment that holds `knowledge_source` items and runs no knowledge service now names the embedder step its save refusal already names: declare `requires: ['knowledge']`, restart, then save an embedder provider and restart again.
