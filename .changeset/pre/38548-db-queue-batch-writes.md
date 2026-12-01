---
'@objectstack/service-queue': patch
---

perf(service-queue): the database queue claims and settles a batch with set writes

Clause-②: no
Metadata-protocol: none

A queue consumed with `subscribeBatch` on the database adapter used to cost two single-row writes per message: one claim write and one settling write. It now claims each batch with one compare-and-set write over the selected ids, and marks the completed messages done with one write (one per attempt count when retried messages are mixed in). Draining 50,000 messages on a local SQLite store went from 100,000 queue writes to 1,000, and from about 64 s to about 8 s; on a remote store the saving is a network round trip per write.

The claim now matches the rows' unclaimed state as well as their ids. Before, two nodes draining the same batch queue could both claim a message they had both read as pending, and both ran it. Now the second node's write matches nothing and each message is handled once.

A failed message still settles alone: it keeps its own error, its own backoff and its own dead letter. A settling write for a message whose lease was lost while the handler ran no longer overwrites the state its new holder gave it. Per-message queues (`subscribe`) are unchanged.
