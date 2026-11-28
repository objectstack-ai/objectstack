---
'@objectstack/service-knowledge': patch
'@objectstack/platform-objects': patch
'@objectstack/spec': patch
'@objectstack/cli': patch
'@objectstack/plugin-audit': patch
---

feat(service-knowledge): each source's sync state is one durable record, the same on every node

Clause-②: yes (widening) — a new system object `sys_knowledge_sync_state` and its Setup entry, new `@objectstack/service-knowledge` exports (the store, its types, `KnowledgeIndexStatusBuild`, the Setup entry), new `index_status` members (`build.counts`, `failures`, `syncStateError`, `queue`) and the build status `interrupted`, and one more object in plugin-audit's exclusion roster; nothing a caller read before is removed
Metadata-protocol: none

Each knowledge source now has one row in the new system object `sys_knowledge_sync_state` (declared in `@objectstack/platform-objects/system`, listed in the spec's platform object names, registered by `KnowledgeServicePlugin` with its manifest). The row holds the source (name, package, adapter, object), its last build (who started it, how it ended, its start and end times, its counts and one platform sentence) and its record syncs that failed and are not yet repaired (how many, first and last time, one sentence naming the record, the attempts and the kind of error). It never holds a field value or a provider's own error text.

- Every node reads and writes the same row, so `index_status`, `os knowledge status` and Setup answer the same whichever node is asked, and a restart forgets nothing. A build that did not run is not written.
- A build writes its start, its counts at most every ten seconds, and its end, for every trigger. A build left `running` by a node that stopped is closed `interrupted` by the next boot (only while its build lease is free) or by the next node that takes the lease.
- Each dead-lettered record sync adds one failure; a sync that succeeds on a retry adds nothing. The first failure of a source asks for one reconcile of it after the quiet period. A completed reconcile clears the failures recorded before its walk and removes their dead letters; failures during the walk stay.
- `index_status` answers each source's `build` from the row: `counts` (pages, rows read, written, unchanged, purged, cannot be indexed) beside the members it carried before, `sourceId`, `progress` and `result` (both deprecated in favour of `counts`), filled from the same row; the status vocabulary adds `interrupted`. It also answers `failures`, and the queue's pending count under `queue`. A composition with no durable record (no manifest service or no data engine) answers this node's build record, as before.
- The `rebuild` action answers once the build holds the source's lease and its start is recorded. A build that did not start still answers `ok`, as before, with `build.status` `not-run` and the reason in the message.
- Setup gets a **Knowledge Sync Status** entry beside the Knowledge settings, for accounts with `manage_platform_settings`. The object is engine-owned with `get`/`list` only: no data door writes it.
- `os knowledge status` prints the last build, the failed syncs and the queue's pending count without the per-node caveat. `os knowledge rebuild` follows the build through the durable record and no longer infers its end from the index state; a rebuild the server did not start (`not-run`) now exits 1 at once, with or without `--no-wait`. On the `memory` adapter the index stays per process, which the command says when the build ends.
- `@objectstack/plugin-audit` leaves `sys_knowledge_sync_state` out of `sys_audit_log` and `sys_activity`, beside `sys_job_queue` and `sys_job_run`: the service's writes to a source's row (its start, progress every ten seconds, end, failures, clears) write no ledger or activity row.
- `@objectstack/service-knowledge` now depends on `@objectstack/platform-objects` at runtime (it was a dev dependency).

Nothing to migrate: the table is created by schema sync, and the first build or failure fills it.
