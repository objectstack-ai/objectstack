---
'@objectstack/skills': patch
---

docs(skills): the data skill says what bounds an update or delete made on a person's behalf

Clause-②: no
Metadata-protocol: none

`objectstack-data` (`rules/relationships.md`) said that on a detail declaring `writeRequiresMasterRead: true`, an update or delete made on someone's behalf still reaches only the rows that person created. That is no longer so. It now says that such a write is bounded by that person's own rights, not by who created the row: an AI assistant changes and deletes the detail rows its person may change and delete, and no other. Both the assistant and its person must still be able to read the parent. The expected answer of one eval case that repeated the old sentence says the same.

Nothing an author can write changes, and the file keeps its length.
