---
'@objectstack/skills': patch
---

docs(skills): the objectstack-ai skill teaches a knowledge source's document unit, `source.documentBy`, and that a mounted knowledge service is held until it is enabled

Clause-②: no
Metadata-protocol: none

`skills/objectstack-ai/SKILL.md`, Knowledge Sources: the key table lists `source.documentBy`, the single-valued `lookup` / `master_detail` field, listed in `metadataFields`, that links each indexed record to its parent record; setting the key rebuilds nothing, and listing the parent field in `metadataFields` for the first time rebuilds the source in place. One rule is added beside the corpus rules: an app that cuts its own passages writes each one as a child record and indexes the child object with `split: { strategy: 'whole' }` and `documentBy`. The index stays one record = one document, and `documentBy` is the unit a `granularity: 'record'` search counts in `topK` and groups by when no `groupBy` is sent.
The same section no longer reads as "a shipped source is searchable". A shipped item mounts the knowledge service, and the service is held until an embedder provider is saved, the deployment's store is mounted and the server restarts. Held sources are listed and never built or searched: `search_knowledge` is not offered, a search or a run-time save answers `503 SERVICE_UNAVAILABLE` naming the missing half, `os knowledge status` prints the state and why, and `os knowledge rebuild` exits 1 with it. Where an app ships no source, the remedy for a refused run-time save now includes saving an embedder provider and the restart after it.
The file's token ceiling moves from 7247 to 7499: restating clauses of the same file are deleted first, and the row moves by the measured remainder.
