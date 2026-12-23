---
'@objectstack/lint': patch
---

fix(lint): an object save that adds a lookup is no longer refused because the parent it points at already stores a field group naming a hidden related list

Clause-②: no
Metadata-protocol: none

A save of an object through the metadata write door (Studio's object form, a REST `/meta` author, an MCP author) no longer fails with `related-list-group-not-body` on another object's stored `fieldGroups[].relatedList` when that group already named a list it could not place before the save. The finding's sentence lists the lookups the group names, so adding, hiding or showing one of them on the child changed its wording, and the door read the stored group as a new problem of this save. The door now compares that finding by the group and the name it writes, not by the listed lookups.

A save that makes a group unplaceable when it could be placed before is still refused, and so is such a group written on the saved object itself. The sentence shown to the author is the same. Nothing an author can write changes.
