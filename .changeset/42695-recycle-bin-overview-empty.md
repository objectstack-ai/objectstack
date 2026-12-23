---
"@objectstack/objectql": patch
---

fix(objectql): the recycle bin overview no longer checks every object before it finds the bin empty

Clause-②: no
Metadata-protocol: none

`ObjectQL.listRecycleBinOverview`, behind `GET /api/v1/data/recycle-bin` and Setup's Recycle bin page, asked `admit` about every object whose bin the caller manages, one at a time, before it read the bin. At the REST door each ask is a metadata read, so an administrator's empty bin cost time in proportion to the number of objects in the environment. The overview now counts the entries first and asks `admit` only about the objects that have some; an empty bin asks nothing and reads no entries.

The answer is the same: an object whose API does not offer `restore` is still left out of the counts and the entries.
