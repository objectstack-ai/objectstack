---
'@objectstack/skills': patch
---

docs(skills): the data skill says what bounds an update or delete made on a person's behalf

Clause-②: no
Metadata-protocol: none

`objectstack-data` (`rules/relationships.md`) said that on a detail declaring `writeRequiresMasterRead: true`, an update or delete made on someone's behalf still reaches only the rows that person created. That is no longer so. It now says that such a write needs both users' own rights, and that the rights of the person it is made for do not depend on who created the row: an AI assistant changes and deletes the detail rows its person may change and delete, and no other. Whoever acts for the person keeps a limit of their own where their permission sets carry one. Both must still be able to read the parent. The expected answer of one eval case that repeated the old sentence says the same.

Nothing an author can write changes, and the file stays within its size ceiling.
