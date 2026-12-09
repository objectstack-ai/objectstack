---
'@objectstack/service-knowledge': patch
---

fix(knowledge): a knowledge sync dead letter keeps the error's class, code and status, never the provider's message

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator reading the `knowledge-record-sync` queue's messages (`sys_job_queue`, or `listFailed`).

- The error the queue stores for a failed record sync (its `last_error`, on each attempt the worker ran and on the dead letter such an attempt leaves) names the record id (cut to 128 characters), the attempts, and the error's class, `code` and HTTP status, never the error's own text. On the last attempt it is the same sentence the source's sync state keeps; on an earlier attempt it has the same shape and says the queue retries it.
- The error's own text is logged on the node that ran the sync: at `error` on the last attempt, a line that is unchanged, and at `warn` on an attempt the queue retries, a line that is new on the batch path. Retries, backoff, the dead letter and the failure count are unchanged.
- Upgrading: the shape applies to attempts run after the upgrade. A `knowledge-record-sync` message stored before the upgrade keeps its earlier stored error until the operator purges or replays that queue's dead letters (`purgeFailed` or `replay`), or a completed reconcile of the source removes them; a message that failed and later succeeded keeps its earlier stored error until the queue's retention for completed messages removes it.
