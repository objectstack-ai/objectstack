---
'@objectstack/knowledge-turso': patch
---

perf(knowledge-turso): knowledge searches on one libSQL store no longer wait for each other

Clause-②: no
Metadata-protocol: none

Who sees it: anyone asking an AI question in an environment whose knowledge source is on the Turso (libSQL) store, most of all on a remote Turso database, where each statement is a network round trip.

- **Searches run beside each other.** Until now every call on one store client went through a single queue, so two searches the assistant issued in one round, or two people asking at once, ran one after the other. Reads (searches, the index-status read, document listings) now run concurrently, at most 4 at a time per client, so a burst does not open unbounded requests.
- **Writes still run alone.** A record sync, a build step, a generation switch, a source drop, the store's start-up and a table's one-time keyword-index creation each wait for the reads in flight and run with nothing else beside them. A write that is waiting is not overtaken by reads that arrive after it.
- **Answers do not change.** A search whose index is switched while it embeds its question is searched again, as before. The `[knowledge] search timing` line still reports `ms.queue_wait`, which is now time spent waiting for a write (or for a free read slot), not for another search.
