---
'@objectstack/lint': patch
---

fix(lint): an object save that adds a lookup to a parent whose stored related list names nothing is no longer refused for that old entry

Clause-②: no
Metadata-protocol: none

A save of an object through the metadata write door (Studio's object form, a REST `/meta` author, an MCP author) that adds a lookup or a record pointer to another object no longer fails with `related-list-ref-unknown` on that other object's stored `relatedLists` or `fieldGroups[].relatedList` entry, when the entry already named no inbound relationship before the save. The finding's sentence lists the parent's inbound relationships, so the new lookup changed its wording, and the door read the stored entry as a new problem of this save. The door now compares that finding without the listed relationships.

A save that makes another object's entry stop resolving is still refused, and so is a dangling entry the saved object writes itself. Nothing an author can write changes.
