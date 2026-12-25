---
'@objectstack/rest': patch
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
---

Clause-②: no
Metadata-protocol: none

An import job that is cancelled right after it was accepted stays cancelled when the cancel reaches another server than the one running it (objectstack#44963). The running server's first write of the job no longer overwrites the cancel, so the import stops at its next checkpoint instead of running to its end.

The descriptions of a job's `documents` and of `document_counts` now say which endings of a job carry the counts.
