---
'@objectstack/skills': patch
---

docs(skills): the objectstack-ai skill teaches a knowledge source's document unit, `source.documentBy`

Clause-②: no
Metadata-protocol: none

`skills/objectstack-ai/SKILL.md`, Knowledge Sources: the key table lists `source.documentBy`, the single-valued `lookup` / `master_detail` field, listed in `metadataFields`, that links each indexed record to its parent record. One rule is added beside the corpus rules: an app that cuts its own passages writes each one as a child record and indexes the child object with `split: { strategy: 'whole' }` and `documentBy`. The index stays one record = one document, and `documentBy` is the unit a `granularity: 'record'` search counts in `topK` and groups by when no `groupBy` is sent.
The file's token ceiling moves from 7247 to 7401: one restating clause of the same file is deleted first, and the row moves by the measured remainder.
