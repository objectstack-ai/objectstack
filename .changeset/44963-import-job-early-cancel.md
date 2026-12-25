---
'@objectstack/rest': patch
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
---

Clause-②: no
Metadata-protocol: none

An import job that is cancelled right after it was accepted stays cancelled when the cancel reaches another server than the one running it (objectstack#44963). The running server reads the job before it starts it, so a job that was cancelled by then imports no row; before, it ran to its end. A cancel that comes later also stops the import of a person who may not read import jobs: at its next checkpoint, after at most 200 rows more.

The descriptions of a job's `documents` and of `document_counts` now say which endings of a job carry the counts.
