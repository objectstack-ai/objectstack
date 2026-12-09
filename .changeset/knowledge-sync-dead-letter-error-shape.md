---
'@objectstack/service-knowledge': patch
---

fix(knowledge): a knowledge sync dead letter keeps the error's class, code and status, never the provider's message

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator reading the `knowledge-record-sync` queue's messages (`sys_job_queue`, or `listFailed`).

- **Before:** a failed record sync handed the queue the embedding provider's or the store's own error, so the message's `last_error`, on each retried attempt and on the dead letter, held that error's text.
- **Now:** the queue gets the same sentence the source's sync state already keeps: the record id (cut to 128 characters), the attempts, and the error's class, `code` and HTTP status. The error's own text is logged on the node that ran the sync, at `warn` for an attempt the queue retries and at `error` for the last one, as before. Retries, backoff, the dead letter and the failure count are unchanged.
